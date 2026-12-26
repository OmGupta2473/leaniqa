import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Lock,
  Calendar,
  Activity,
  Target,
  Zap,
  Droplet,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  gymOwnerService,
  type GymMember,
  type MemberWeeklyReportRow,
} from '../../services/gymOwnerService';
import { computeMacroBalance } from '../../utils/macroBalance';
import { getKolkataDateString } from '@/shared/utils/timezone';
import { getWeekStart, getWeekEnd, shiftWeek } from '@/shared/utils/weekKey';
import { haptics } from '@/shared/utils/haptics';
import { useNetworkConnectivity } from '@/shared/hooks/useNetworkConnectivity';
import { EmptyState, SkeletonRows, StatCard } from '../../components/ui';
import '../../styles/gymOwner.css';

interface MemberWeeklyViewProps {
  gymId: string;
  member: GymMember;
}

export function MemberWeeklyView({ gymId, member }: MemberWeeklyViewProps) {
  const isOnline = useNetworkConnectivity();
  const today = getKolkataDateString();
  const currentWeekStart = getWeekStart(today);
  const [selectedWeekStart, setSelectedWeekStart] = useState(currentWeekStart);

  const weekEnd = getWeekEnd(selectedWeekStart);

  const query = useQuery({
    queryKey: ['gymMemberReports', gymId, member.userId, selectedWeekStart],
    queryFn: () =>
      gymOwnerService.getMemberWeeklyReports(
        gymId,
        member.userId,
        selectedWeekStart,
        weekEnd,
      ),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const result = query.data;
  const rows: MemberWeeklyReportRow[] = result?.ok ? result.data ?? [] : [];
  const report = rows[0];

  const isCurrentWeek = selectedWeekStart === currentWeekStart;

  const handlePrevWeek = () => {
    haptics.tap();
    setSelectedWeekStart(shiftWeek(selectedWeekStart, -1));
  };

  const handleNextWeek = () => {
    if (isCurrentWeek) return;
    haptics.tap();
    setSelectedWeekStart(shiftWeek(selectedWeekStart, 1));
  };

  return (
    <div className="gym-stack">
      <header className="gym-meals-header">
        <h2 className="gym-title">Weekly Report</h2>
        <p className="gym-caption">{getWeekLabel(selectedWeekStart)}</p>
        <div className="gym-date-nav" role="group" aria-label="Select week">
          <button
            type="button"
            onClick={handlePrevWeek}
            className="gym-date-nav-btn"
            aria-label="Previous Week"
          >
            <ChevronLeft size={18} />
          </button>
          <span className="gym-date-nav-label">
            {isCurrentWeek ? 'This Week' : 'Past Week'}
          </span>
          <button
            type="button"
            onClick={handleNextWeek}
            disabled={isCurrentWeek}
            className="gym-date-nav-btn"
            aria-label="Next Week"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </header>

      {query.isLoading ? (
        <SkeletonRows count={3} />
      ) : query.error ? (
        <ErrorBlock
          title="Couldn't load reports"
          body={isOnline ? 'Try again in a moment.' : 'You are offline.'}
          onRetry={() => query.refetch()}
        />
      ) : result && !result.ok ? (
        result.errorCode === 'member_not_shareable' ? (
          <RevokedBlock memberName={member.name} />
        ) : (
          <ErrorBlock
            title="Reports unavailable"
            body={result.error ?? 'Could not load reports.'}
            onRetry={() => query.refetch()}
          />
        )
      ) : !report ? (
        <div className="gym-glass">
          <EmptyState
            icon={<Calendar size={20} />}
            title="No weekly report"
            body="Weekly reports are generated after the member logs meals for at least three days in a week."
          />
        </div>
      ) : (
        <>
          {/* Hero score card */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          >
            <section className="gym-glass">
              <div className="gym-weekly-hero">
                <ScoreRing score={report.weeklyScore} />
                <div className="gym-weekly-hero-body">
                  <div className="gym-label">Weekly Score</div>
                  <p className="gym-weekly-hero-desc">
                    {report.weeklyScore >= 80
                      ? 'Excellent consistency this week.'
                      : report.weeklyScore >= 60
                      ? 'Solid effort, some room to tighten up.'
                      : 'A tough week, but every logged day counts.'}
                  </p>
                  <div className="gym-weekly-chips">
                    <span className="gym-pill gym-pill-active">
                      {report.daysWithMeals} / 7 days logged
                    </span>
                    <span className="gym-pill gym-pill-active">
                      {report.confidence} confidence
                    </span>
                  </div>
                </div>
              </div>
            </section>
          </motion.div>

          {/* Quick stats grid */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.5,
              ease: [0.16, 1, 0.3, 1],
              delay: 0.1,
            }}
          >
            <div className="gym-stat-grid">
              <StatCard
                label="Avg Calories"
                value={Math.round(report.avgCalories).toLocaleString()}
                caption="kcal"
                icon={<Activity size={16} className="text-[#FF4D1C]" />}
              />
              <StatCard
                label="Avg Protein"
                value={(report.avgProteinG ?? 0).toFixed(1)}
                caption="grams"
                icon={<Target size={16} className="text-[#378ADD]" />}
              />
              <StatCard
                label="Avg Carbs"
                value={(report.avgCarbsG ?? 0).toFixed(1)}
                caption="grams"
                icon={<Zap size={16} className="text-[#D4FF00]" />}
              />
              <StatCard
                label="Avg Fat"
                value={(report.avgFatG ?? 0).toFixed(1)}
                caption="grams"
                icon={<Droplet size={16} className="text-[#FFB020]" />}
              />
            </div>
          </motion.div>

          {/* Macro balance */}
          {(() => {
            const balance = computeMacroBalance(
              report.avgProteinG ?? 0,
              report.avgCarbsG ?? 0,
              report.avgFatG ?? 0,
            );
            if (!balance) return null;
            return (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.5,
                  ease: [0.16, 1, 0.3, 1],
                  delay: 0.15,
                }}
              >
                <section className="gym-glass">
                  <div
                    className="gym-label"
                    style={{ marginBottom: 12 }}
                  >
                    Macro balance — Share of calories from protein · carbs · fat
                  </div>
                  <div className="gym-macro-bar" aria-hidden="true">
                    <div
                      className="gym-macro-bar-segment"
                      style={{
                        width: `${balance.proteinPct}%`,
                        background: '#378ADD',
                      }}
                    />
                    <div
                      className="gym-macro-bar-segment"
                      style={{
                        width: `${balance.carbsPct}%`,
                        background: '#D4FF00',
                      }}
                    />
                    <div
                      className="gym-macro-bar-segment"
                      style={{
                        width: `${balance.fatPct}%`,
                        background: '#FFB020',
                      }}
                    />
                  </div>
                  <div className="gym-macro-legend">
                    <div className="gym-macro-legend-item">
                      <span className="gym-macro-legend-label">Protein</span>
                      <span className="gym-macro-legend-value">
                        {balance.proteinPct}%
                      </span>
                      <span className="gym-macro-legend-sub">
                        {(report.avgProteinG ?? 0).toFixed(0)} g
                      </span>
                    </div>
                    <div className="gym-macro-legend-item">
                      <span className="gym-macro-legend-label">Carbs</span>
                      <span className="gym-macro-legend-value">
                        {balance.carbsPct}%
                      </span>
                      <span className="gym-macro-legend-sub">
                        {(report.avgCarbsG ?? 0).toFixed(0)} g
                      </span>
                    </div>
                    <div className="gym-macro-legend-item">
                      <span className="gym-macro-legend-label">Fat</span>
                      <span className="gym-macro-legend-value">
                        {balance.fatPct}%
                      </span>
                      <span className="gym-macro-legend-sub">
                        {(report.avgFatG ?? 0).toFixed(0)} g
                      </span>
                    </div>
                  </div>
                </section>
              </motion.div>
            );
          })()}

          {/* Placeholder */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.5,
              ease: [0.16, 1, 0.3, 1],
              delay: 0.2,
            }}
          >
            <div className="gym-glass">
              <EmptyState
                icon={<Calendar size={20} />}
                title="Full weekly view coming soon"
                body="Trend charts, day timeline, comparison strips, and coach summaries will be available in a future update."
              />
            </div>
          </motion.div>
        </>
      )}
    </div>
  );
}

/* ── Helper components ──────────────────────────────────────────────────── */

function ScoreRing({ score }: { score: number }) {
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (score / 100) * circumference;

  return (
    <div className="gym-score-ring">
      <svg
        width="100"
        height="100"
        viewBox="0 0 100 100"
        className="transform -rotate-90"
      >
        <circle
          cx="50"
          cy="50"
          r={radius}
          fill="transparent"
          stroke="rgba(255,255,255,0.05)"
          strokeWidth="10"
        />
        <motion.circle
          cx="50"
          cy="50"
          r={radius}
          fill="transparent"
          stroke="#D4FF00"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={{ strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: 1.2, ease: [0.16, 1, 0.3, 1] }}
        />
      </svg>
      <div className="gym-score-ring-value">{score}</div>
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
          {memberName ?? 'This member'} has revoked gym sharing. Reports are no
          longer visible. If they re-enable sharing from their Profile, data
          will appear here again.
        </div>
      </div>
    </div>
  );
}

/* ── Helpers ─────────────────────────────────────────────────────────────── */

function getWeekLabel(weekStart: string): string {
  const startParts = weekStart.split('-').map(Number);
  const endDate = new Date(
    Date.UTC(startParts[0], startParts[1] - 1, startParts[2]),
  );
  endDate.setUTCDate(endDate.getUTCDate() + 6);

  const startMonth = endDate.toLocaleDateString('en-US', {
    month: 'short',
    timeZone: 'UTC',
  });
  const endMonth = endDate.toLocaleDateString('en-US', {
    month: 'short',
    timeZone: 'UTC',
  });

  const startStr = `${startMonth} ${startParts[2]}`;
  const endStr = `${endMonth} ${endDate.getUTCDate()}`;
  const year = endDate.getUTCFullYear();

  return `${startStr} – ${endStr}, ${year}`;
}