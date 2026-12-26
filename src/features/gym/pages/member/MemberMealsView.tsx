import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Sunrise,
  Sun,
  Moon,
  Coffee,
  Utensils,
  Lock,
} from 'lucide-react';
import {
  gymOwnerService,
  type GymMember,
  type MemberActivityRow,
} from '../../services/gymOwnerService';
import { MealSlotRow, formatMacro } from '@/features/nutrition/components/MealSlotRow';
import {
  getKolkataDateString,
  kolkataDateStringToUtcMidnight,
  shiftKolkataDateString,
} from '@/shared/utils/timezone';
import { haptics } from '@/shared/utils/haptics';
import { useNetworkConnectivity } from '@/shared/hooks/useNetworkConnectivity';
import { EmptyState, SkeletonRows, StatCard } from '../../components/ui';
import '../../styles/gymOwner.css';

interface MemberMealsViewProps {
  gymId: string;
  member: GymMember;
}

const SLOTS = [
  { id: 'breakfast', label: 'Breakfast', timeRange: '6 am – 12 pm', icon: <Sunrise size={20} /> },
  { id: 'lunch', label: 'Lunch', timeRange: '12 pm – 6 pm', icon: <Sun size={20} /> },
  { id: 'dinner', label: 'Dinner', timeRange: '6 pm – 10 pm', icon: <Moon size={20} /> },
  { id: 'snack', label: 'Snack', timeRange: 'Anytime', icon: <Coffee size={20} /> },
] as const;

export function MemberMealsView({ gymId, member }: MemberMealsViewProps) {
  const isOnline = useNetworkConnectivity();
  const today = getKolkataDateString();
  const [selectedDate, setSelectedDate] = useState(today);

  const dayBounds = useMemo(
    () => ({
      sinceIso: kolkataDateStringToUtcMidnight(selectedDate).toISOString(),
      untilIso: kolkataDateStringToUtcMidnight(
        shiftKolkataDateString(selectedDate, 1),
      ).toISOString(),
    }),
    [selectedDate],
  );
  const query = useQuery({
    queryKey: ['gymMemberMeals', gymId, member.userId, selectedDate],
    queryFn: () =>
      gymOwnerService.getMemberActivity(
        gymId,
        member.userId,
        dayBounds.sinceIso,
        dayBounds.untilIso,
      ),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const result = query.data;
  const rows: MemberActivityRow[] = result?.ok ? result.data ?? [] : [];

  const rowsBySlot = useMemo(() => {
    const grouped: Record<string, MemberActivityRow[]> = {
      breakfast: [],
      lunch: [],
      dinner: [],
      snack: [],
    };
    for (const row of rows) {
      const slot = (row.mealSlot ?? '').toLowerCase();
      const bucket = ['breakfast', 'lunch', 'dinner'].includes(slot)
        ? slot
        : 'snack';
      grouped[bucket].push(row);
    }
    return grouped;
  }, [rows]);

  const firstRow = rows[0];
  const targetKcal = firstRow?.targetKcal ?? 0;
  const targetProtein = firstRow?.proteinTarget ?? 0;
  const targetCarbs = firstRow?.carbsTarget ?? 0;
  const targetFat = firstRow?.fatTarget ?? 0;

  const hasTargets = targetKcal > 0;

  const eatenKcal = Math.round(rows.reduce((s, r) => s + r.calories, 0));
  const eatenProtein =
    Math.round(rows.reduce((s, r) => s + r.protein, 0) * 10) / 10;
  const eatenCarbs =
    Math.round(rows.reduce((s, r) => s + r.carbs, 0) * 10) / 10;
  const eatenFat = Math.round(rows.reduce((s, r) => s + r.fat, 0) * 10) / 10;

  const remainingKcal = targetKcal - eatenKcal;
  const remainingProtein = targetProtein - eatenProtein;

  const calPct = targetKcal > 0 ? Math.min(eatenKcal / targetKcal, 1) : 0;
  const proPct = targetProtein > 0 ? Math.min(eatenProtein / targetProtein, 1) : 0;

  const isToday = selectedDate === today;

  const handlePrevDay = () => {
    haptics.tap();
    setSelectedDate(shiftKolkataDateString(selectedDate, -1));
  };

  const handleNextDay = () => {
    if (isToday) return;
    haptics.tap();
    setSelectedDate(shiftKolkataDateString(selectedDate, 1));
  };

  return (
    <div className="gym-stack">
      <header className="gym-meals-header">
        <h2 className="gym-title">Meal Log</h2>
        <div className="gym-date-nav" role="group" aria-label="Select day">
          <button
            type="button"
            onClick={handlePrevDay}
            className="gym-date-nav-btn"
            aria-label="Previous Day"
          >
            <ChevronLeft size={18} />
          </button>
          <span className="gym-date-nav-label">
            {formatDateLabel(selectedDate)}
          </span>
          <button
            type="button"
            onClick={handleNextDay}
            disabled={isToday}
            className="gym-date-nav-btn"
            aria-label="Next Day"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </header>

      {query.isLoading ? (
        <SkeletonRows count={3} />
      ) : query.error ? (
        <ErrorBlock
          title="Couldn't load meals"
          body={isOnline ? 'Try again in a moment.' : 'You are offline.'}
          onRetry={() => query.refetch()}
        />
      ) : result && !result.ok ? (
        result.errorCode === 'member_not_shareable' ? (
          <RevokedBlock memberName={member.name} />
        ) : (
          <ErrorBlock
            title="Meals unavailable"
            body={result.error ?? 'Could not load meals.'}
            onRetry={() => query.refetch()}
          />
        )
      ) : (
        <>
          {rows.length > 0 && (
            <section className="gym-glass gym-stack">
              <div className="gym-label">Daily Summary</div>

              {hasTargets ? (
                <RemainingStatus
                  remainingKcal={remainingKcal}
                  targetKcal={targetKcal}
                  remainingProtein={remainingProtein}
                />
              ) : (
                <p className="gym-caption">No targets set</p>
              )}

              {hasTargets && (
                <>
                  <ProgressBar
                    label="Calories"
                    value={eatenKcal}
                    target={targetKcal}
                    color={
                      eatenKcal > targetKcal ? '#FF4D1C' : '#D4FF00'
                    }
                    percent={calPct}
                  />
                  <ProgressBar
                    label="Protein"
                    value={eatenProtein}
                    target={targetProtein}
                    color="#378ADD"
                    unit="g"
                    percent={proPct}
                  />
                </>
              )}

              <div className="gym-stat-grid">
                <StatCard
                  label="Kcal"
                  value={
                    <span style={{ color: '#FF4D1C' }}>
                      {formatMacro(eatenKcal)}
                    </span>
                  }
                />
                <StatCard
                  label="Protein"
                  value={
                    <span style={{ color: '#378ADD' }}>
                      {formatMacro(eatenProtein)}
                    </span>
                  }
                />
                <StatCard
                  label="Fat"
                  value={`${formatMacro(eatenFat)}g`}
                />
                <StatCard
                  label="Carbs"
                  value={`${formatMacro(eatenCarbs)}g`}
                />
              </div>
            </section>
          )}

          <div>
            <div
              className="gym-label"
              style={{ padding: '0 4px', marginBottom: 12 }}
            >
              Meal Log
            </div>

            {rows.length === 0 ? (
              <EmptyState
                icon={<Utensils size={20} />}
                title="No meals logged on this day"
                body={`Navigate to another day to see ${
                  member.name ?? 'this member'
                }'s meals.`}
              />
            ) : (
              SLOTS.map((slot) => (
                <MealSlotRow
                  key={slot.id}
                  slot={slot.id}
                  icon={slot.icon}
                  label={slot.label}
                  timeRange={slot.timeRange}
                  meals={rowsBySlot[slot.id].map((r) => ({
                    id: r.mealId,
                    meal_text: r.mealText,
                    calories: r.calories,
                    protein: r.protein,
                    fat: r.fat,
                    carbs: r.carbs,
                    fiber: r.fiber,
                    meal_time: r.mealTime,
                    meal_source: 'owner_read_only' as any,
                  }))}
                  readOnly
                />
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ── Helper components ──────────────────────────────────────────────────── */

function RemainingStatus({
  remainingKcal,
  targetKcal,
  remainingProtein,
}: {
  remainingKcal: number;
  targetKcal: number;
  remainingProtein: number;
}) {
  const color =
    remainingKcal > 0
      ? remainingKcal / targetKcal > 0.2
        ? '#D4FF00'
        : remainingKcal / targetKcal > 0.05
        ? '#FFB347'
        : '#FF4D1C'
      : '#FF4D1C';

  return (
    <div className="gym-meals-status">
      <span className="gym-meals-status-main" style={{ color }}>
        {remainingKcal > 0
          ? `${formatMacro(remainingKcal)} kcal`
          : `Over budget by ${formatMacro(Math.abs(remainingKcal))} kcal`}
      </span>
      {remainingProtein <= 0 ? (
        <span className="gym-caption">Protein target met</span>
      ) : (
        <span className="gym-caption">
          {formatMacro(remainingProtein)}g protein left today
        </span>
      )}
    </div>
  );
}

function ProgressBar({
  label,
  value,
  target,
  color,
  unit = '',
  percent,
}: {
  label: string;
  value: number;
  target: number;
  color: string;
  unit?: string;
  percent: number;
}) {
  return (
    <div className="gym-meals-progress">
      <div className="gym-meals-progress-head">
        <span className="gym-caption">{label}</span>
        <span className="gym-meals-progress-value">
          {formatMacro(value)}
          {unit}
          <span className="gym-meals-progress-target">
            {' '}
            / {formatMacro(target)}
            {unit}
          </span>
        </span>
      </div>
      <div className="gym-meter" aria-hidden="true">
        <div
          className="gym-meter-fill"
          style={{ width: `${percent * 100}%`, background: color }}
        />
      </div>
    </div>
  );
}

function ErrorBlock({
  title,
  body,
  onRetry,
}: {
  title: string;
  body: string;
  onRetry: () => void;
}) {
  return (
    <div className="gym-glass">
      <div className="gym-error">
        <div className="gym-error-icon">
          <AlertTriangle size={18} />
        </div>
        <div className="gym-empty-title">{title}</div>
        <div className="gym-empty-body">{body}</div>
        <button
          type="button"
          onClick={onRetry}
          className="gym-secondary-btn mt-1"
        >
          Try again
        </button>
      </div>
    </div>
  );
}

function RevokedBlock({ memberName }: { memberName: string | null }) {
  return (
    <div className="gym-glass">
      <div className="gym-locked">
        <div className="gym-locked-icon">
          <Lock size={20} />
        </div>
        <div className="gym-empty-title">Sharing was turned off</div>
        <div className="gym-empty-body">
          {memberName ?? 'This member'} has revoked gym sharing. Meals are no
          longer visible. If they re-enable sharing from their Profile, data
          will appear here again.
        </div>
      </div>
    </div>
  );
}

/* ── Helpers ─────────────────────────────────────────────────────────────── */

function formatDateLabel(dateStr: string): string {
  const today = getKolkataDateString();
  const yesterday = shiftKolkataDateString(today, -1);
  if (dateStr === today) return 'Today';
  if (dateStr === yesterday) return 'Yesterday';
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}