import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuthSession } from '@/router/useAuthSession';
import { motion, MotionConfig, AnimatePresence } from 'motion/react';
import { AlertTriangle, ChevronLeft, Lock } from 'lucide-react';
import { gymOwnerService, type GymMember } from '../services/gymOwnerService';
import { StatusPill } from '../components/console/StatusPill';
import { useNetworkConnectivity } from '@/shared/hooks/useNetworkConnectivity';
import { haptics } from '@/shared/utils/haptics';
import { RefreshCw } from 'lucide-react';
import { transitionFadeSlide } from '@/features/reports/components/motion';
import { MemberMealsView } from './member/MemberMealsView';
import { MemberWeeklyView } from './member/MemberWeeklyView';
import { WeekStrip } from '@/features/workouts/components/WeekStrip';
import { DayWorkout } from '@/features/workouts/components/DayWorkout';
import { useMemberWorkouts } from '@/features/workouts/hooks/useMemberWorkouts';
import { getKolkataDateString } from '@/shared/utils/timezone';
import {
  getWorkoutWeekDays,
  getWorkoutWeekStart,
} from '@/features/workouts/utils/weekDates';
import { shiftKolkataDateString } from '@/shared/utils/timezone';
import type {
  GymWorkoutSessionRow,
  GymWorkoutExerciseRow,
} from '@/features/workouts/services/workoutService';
import type { WorkoutSession } from '@/features/workouts/types';
import type {
  WorkoutMuscle,
  WorkoutMuscleGroup,
  WorkoutEquipment,
} from '@/features/workouts/types';
import { getOwnerWorkoutViewState } from '../utils/ownerWorkoutView';
import {
  SectionCard,
  SegmentedTabs,
  Skeleton,
  SkeletonRows,
  type SegmentedTabItem,
} from '../components/ui';
import '../styles/gymOwner.css';

type Tab = 'meals' | 'reports' | 'workouts';

const TAB_ITEMS: SegmentedTabItem<Tab>[] = [
  { id: 'meals', label: 'Meals' },
  { id: 'reports', label: 'Reports' },
  { id: 'workouts', label: 'Workouts' },
];

export function GymOwnerMemberDetailPage() {
  const navigate = useNavigate();
  const { gymId, memberId } = useParams<{ gymId: string; memberId: string }>();
  const isOnline = useNetworkConnectivity();
  const [tab, setTab] = useState<Tab>('meals');
  const [workoutDate, setWorkoutDate] = useState(getKolkataDateString());
  const { session } = useAuthSession();

  // Self-guard: if the caller tries to open their own member detail page,
  // bounce to /meals. Admin views of "self" don't make sense here — that's
  // what the Meals page is for.
  if (session?.user?.id && memberId && session.user.id === memberId) {
    navigate('/meals', { replace: true });
    return null;
  }

  const detailQuery = useQuery({
    queryKey: ['gymMemberDetail', gymId, memberId],
    queryFn: () => gymOwnerService.getMemberDetail(gymId!, memberId!),
    enabled: !!gymId && !!memberId,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const memberResult = detailQuery.data;
  const member: GymMember | null =
    memberResult?.ok && memberResult.data ? memberResult.data : null;
  const hasAccess = member?.hasMealAccess === true;
  const workoutWeekStart = getWorkoutWeekStart(workoutDate);
  const workoutWeekDays = getWorkoutWeekDays(workoutWeekStart);
  const joinDate = member?.redeemedAt
    ? getKolkataDateString(new Date(member.redeemedAt))
    : '1970-01-01';
  const workoutFrom =
    workoutWeekDays[0] < joinDate ? joinDate : workoutWeekDays[0];
  const workoutToday = getKolkataDateString();
  const workoutTo =
    workoutWeekDays[6] > workoutToday ? workoutToday : workoutWeekDays[6];
  const memberWorkouts = useMemberWorkouts(
    gymId ?? '',
    memberId ?? '',
    workoutFrom,
    workoutTo,
  );

  if (!gymId || !memberId) {
    return (
      <PageShell onBack={() => navigate('/gym')}>
        <ErrorBlock
          title="Invalid link"
          body="This member link is missing an ID."
          onRetry={() => navigate('/gym')}
          retryLabel="Back to gym"
        />
      </PageShell>
    );
  }

  if (detailQuery.isLoading) {
    return <DetailSkeleton onBack={() => navigate(`/gym?gym=${gymId}`)} />;
  }

  if (memberResult && !memberResult.ok) {
    const isPaused = memberResult.errorCode === 'subscription_required';
    return (
      <PageShell onBack={() => navigate(`/gym?gym=${gymId}`)}>
        <ErrorBlock
          title={isPaused ? 'Gym paused' : "Couldn't load member"}
          body={
            memberResult.error ??
            (isOnline ? 'Try again in a moment.' : 'You are offline.')
          }
          onRetry={
            isPaused
              ? () => navigate('/pricing')
              : () => detailQuery.refetch()
          }
          retryLabel={isPaused ? 'Upgrade to continue' : 'Try again'}
        />
      </PageShell>
    );
  }

  if (!member) {
    return (
      <PageShell onBack={() => navigate(`/gym?gym=${gymId}`)}>
        <ErrorBlock
          title="Member not found"
          body="This member is not part of your gym."
          onRetry={() => navigate(`/gym?gym=${gymId}`)}
          retryLabel="Back to gym"
        />
      </PageShell>
    );
  }

  const displayName = member.name ?? member.userId.slice(0, 8);

  return (
    <MotionConfig reducedMotion="user">
      <PageShell onBack={() => navigate(`/gym?gym=${gymId}`)}>
        <header>
          <h1 className="gym-title">{displayName}</h1>
          <div className="gym-row-pills mt-2">
            <StatusPill membershipUntil={member.membershipUntil} />
            {member.shareMealData && (
              <span className="gym-pill gym-pill-share">Sharing enabled</span>
            )}
            {!member.hasMealAccess && (
              <span className="gym-pill gym-pill-ended">
                <Lock size={10} strokeWidth={2.5} /> No data access
              </span>
            )}
          </div>
          <p className="gym-caption mt-2">
            Member until {formatDate(member.membershipUntil)}
            {' · '}
            Joined {formatDate(member.redeemedAt)}
          </p>
        </header>

        {tab !== 'workouts' && !hasAccess ? (
          <LockedState member={member} />
        ) : (
          <>
            <SegmentedTabs
              tabs={TAB_ITEMS}
              active={tab}
              onChange={(next) => {
                haptics.tap();
                setTab(next);
              }}
              ariaLabel="Member data"
              layoutId="gym-member-detail-tab-pill"
            />

            <AnimatePresence mode="wait">
              {tab === 'meals' ? (
                <motion.div
                  key="meals"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
                >
                  <MemberMealsView gymId={gymId} member={member} />
                </motion.div>
              ) : tab === 'reports' ? (
                <motion.div
                  key="reports"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
                >
                  <MemberWeeklyView gymId={gymId} member={member} />
                </motion.div>
              ) : (
                <motion.div
                  key="workouts"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
                >
                  <MemberWorkoutsView
                    gymId={gymId}
                    member={member}
                    selectedDate={workoutDate}
                    weekStart={workoutWeekStart}
                    today={workoutToday}
                    joinDate={joinDate}
                    result={memberWorkouts.data}
                    loading={memberWorkouts.isLoading || memberWorkouts.isFetching}
                    error={
                      memberWorkouts.isError
                        ? 'Could not load workouts.'
                        : memberWorkouts.data && !memberWorkouts.data.ok
                          ? memberWorkouts.data.errorCode === 'gym_paused'
                            ? 'Gym paused'
                            : memberWorkouts.data.errorCode === 'member_not_sharing'
                              ? 'Member has not shared workout data'
                              : memberWorkouts.data.message ?? 'Could not load workouts.'
                          : null
                    }
                    onSelectDate={setWorkoutDate}
                    onPreviousWeek={() => {
                      const date = workoutWeekDays[0];
                      setWorkoutDate(shiftKolkataDateString(date, -7));
                    }}
                    onNextWeek={() => {
                      const date = workoutWeekDays[6];
                      setWorkoutDate(shiftKolkataDateString(date, 1));
                    }}
                    onRetry={() => void memberWorkouts.refetch()}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </>
        )}

        <p className="gym-caption mt-2">
          Every time you open this member's data, an entry is written to the
          access log. Members can revoke sharing from their Profile at any time.
        </p>
      </PageShell>
    </MotionConfig>
  );
}

/* ── Member workouts read-only view ─────────────────────────────────────── */

function MemberWorkoutsView({
  gymId,
  member,
  selectedDate,
  weekStart,
  today,
  joinDate,
  result,
  loading,
  error,
  onSelectDate,
  onPreviousWeek,
  onNextWeek,
  onRetry,
}: {
  gymId: string;
  member: GymMember;
  selectedDate: string;
  weekStart: string;
  today: string;
  joinDate: string;
  result:
    | { ok: true; data?: GymWorkoutSessionRow[]; errorCode?: string }
    | { ok: false; errorCode?: string; message?: string }
    | undefined;
  loading: boolean;
  error: string | null;
  onSelectDate: (date: string) => void;
  onPreviousWeek: () => void;
  onNextWeek: () => void;
  onRetry: () => void;
}) {
  const viewState = getOwnerWorkoutViewState({
    shareWorkouts: member.shareWorkouts,
    isActive: member.isActive,
    planActive: member.isActive,
    errorCode:
      result && !result.ok
        ? result.errorCode
        : undefined,
  });
  if (viewState === 'paused') {
    return (
      <SectionCard>
        <div className="gym-error" role="alert">
          <div className="gym-empty-title">Gym paused</div>
          <div className="gym-empty-body">Workout data is hidden while this gym is paused.</div>
        </div>
      </SectionCard>
    );
  }
    // Bug 7: distinct "before they joined" state, separate from "no logs".
  if (selectedDate < joinDate) {
    return (
      <SectionCard>
        <div className="gym-locked">
          <div className="gym-empty-title">Before they joined</div>
          <div className="gym-empty-body">
            This member joined on {joinDate}. Workouts logged after that date
            will show here.
          </div>
        </div>
      </SectionCard>
    );
  }
  if (viewState === 'not_shared') {
    return (
      <SectionCard>
        <div className="gym-locked">
          <div className="gym-locked-icon"><Lock size={20} /></div>
          <div className="gym-empty-title">Member has not shared workout data</div>
          <div className="gym-empty-body">Workout sharing is only visible when the member enables it.</div>
        </div>
      </SectionCard>
    );
  }
  if (viewState === 'plan_inactive') {
    return (
      <SectionCard>
        <div className="gym-locked">
          <div className="gym-locked-icon"><Lock size={20} /></div>
          <div className="gym-empty-title">Member access has ended</div>
        </div>
      </SectionCard>
    );
  }
  if (result && !result.ok) {
    if (result.errorCode === 'member_not_sharing') {
      return (
        <SectionCard>
          <div className="gym-empty-title">Member has not shared workout data</div>
        </SectionCard>
      );
    }
  }

  const workoutSessions: WorkoutSession[] = (result?.ok ? result.data ?? [] : [])
    .map((session) => ({
      id: session.sessionId,
      user_id: member.userId,
      workout_date: session.workoutDate,
      notes: null,
      created_at: '',
      updated_at: '',
      exercises: session.exercises.map((exercise: GymWorkoutExerciseRow, index) => ({
        id: exercise.workoutExerciseId,
        session_id: session.sessionId,
        user_id: member.userId,
        exercise_id: exercise.exerciseId,
        position: exercise.position ?? index + 1,
        created_at: '',
        exercise: {
          id: exercise.exerciseId,
          slug: exercise.slug,
          name: exercise.name,
          muscle: exercise.muscle as WorkoutMuscle,
          muscle_group: exercise.muscleGroup as WorkoutMuscleGroup,
          secondary_muscles: exercise.secondaryMuscles as WorkoutMuscle[],
          equipment: exercise.equipment as WorkoutEquipment,
          is_unilateral: exercise.isUnilateral,
          aliases: [],
          created_by: null,
          created_at: '',
        },
        sets: exercise.sets.map((set) => ({
          id: set.setId,
          workout_exercise_id: exercise.workoutExerciseId,
          user_id: member.userId,
          set_number: set.setNumber,
          weight_kg: set.weightKg,
          reps: set.reps,
          client_token: null,
          created_at: set.setCreatedAt,
          updated_at: set.setCreatedAt,
        })),
      })),
    }));
  const selectedSession =
    workoutSessions.find((session) => session.workout_date === selectedDate) ?? null;
  const loggedDates = workoutSessions.map((session) => session.workout_date);

  return (
    <div className="wk-owner-workouts">
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
        <button
          type="button"
          className="gym-secondary-btn"
          onClick={onRetry}
          disabled={loading}
          aria-busy={loading}
        >
          <RefreshCw size={14} aria-hidden="true" />
          <span style={{ marginLeft: 6 }}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </span>
        </button>
      </div>
      <WeekStrip
        weekStart={weekStart}
        selectedDate={selectedDate}
        today={today}
        loggedDates={loggedDates}
        canGoPrevious={getWorkoutWeekDays(weekStart)[0] >= joinDate}
        canGoNext={getWorkoutWeekDays(weekStart)[6] < today}
        onPreviousWeek={onPreviousWeek}
        onNextWeek={onNextWeek}
        onThisWeek={() => onSelectDate(today)}
        onSelectDate={onSelectDate}
      />
      <DayWorkout
        workoutDate={selectedDate}
        session={selectedSession}
        loading={loading}
        error={error && error !== 'Gym paused' ? error : null}
        readOnly
        onRetry={onRetry}
        onAddExercise={() => undefined}
        onEditSet={() => undefined}
        onAddSet={() => undefined}
        onRemoveExercise={() => undefined}
      />
    </div>
  );
}

/* ── Locked state ────────────────────────────────────────────────────────── */

function LockedState({ member }: { member: GymMember }) {
  const reason =
    !member.isActive && !member.shareMealData
      ? 'access_ended_and_no_consent'
      : !member.isActive
        ? 'access_ended'
        : 'no_consent';

  const title =
    reason === 'no_consent'
      ? 'Member has not consented'
      : 'Member access has ended';

  const body =
    reason === 'no_consent'
      ? 'You can see this member redeemed a code, but meal data is only visible when they enable gym sharing from their Profile.'
      : reason === 'access_ended'
        ? `This member's gym access ended on ${formatDate(member.membershipUntil)}. Meal data is not available.`
        : `This member's gym access ended on ${formatDate(member.membershipUntil)} and they have not consented to share meal data.`;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={transitionFadeSlide}
    >
      <SectionCard>
        <div className="gym-locked">
          <div className="gym-locked-icon">
            <Lock size={20} />
          </div>
          <div className="gym-empty-title">{title}</div>
          <div className="gym-empty-body">{body}</div>
          {reason === 'no_consent' && (
            <p className="gym-caption">
              Ask them to open Profile → Gym membership → Gym sharing and turn
              it on.
            </p>
          )}
        </div>
      </SectionCard>
    </motion.div>
  );
}

/* ── Shell + error / skeleton blocks ─────────────────────────────────────── */

function PageShell({
  children,
  onBack,
}: {
  children: React.ReactNode;
  onBack: () => void;
}) {
  return (
    <main className="gym-page page-enter min-h-[100dvh] px-4 pb-28 pt-6">
      <div className="mx-auto w-full max-w-[640px] gym-stack">
        <div className="gym-console-sticky-top-row">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to gym"
            className="gym-back-icon"
          >
            <ChevronLeft size={18} />
          </button>
          <div className="gym-label">Member</div>
          <span className="gym-back-icon" aria-hidden="true" />
        </div>
        {children}
      </div>
    </main>
  );
}

function ErrorBlock({
  title,
  body,
  onRetry,
  retryLabel = 'Try again',
}: {
  title: string;
  body: string;
  onRetry: () => void;
  retryLabel?: string;
}) {
  return (
    <SectionCard>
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
          {retryLabel}
        </button>
      </div>
    </SectionCard>
  );
}

function DetailSkeleton({ onBack }: { onBack: () => void }) {
  return (
    <MotionConfig reducedMotion="user">
      <PageShell onBack={onBack}>
        <div>
          <Skeleton width={120} height={28} radius={6} />
          <div style={{ marginTop: 8 }}>
            <Skeleton width={220} height={14} />
          </div>
        </div>
        <Skeleton height={44} radius={9999} />
        <SkeletonRows count={3} />
      </PageShell>
    </MotionConfig>
  );
}

/* ── Helpers ─────────────────────────────────────────────────────────────── */

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}