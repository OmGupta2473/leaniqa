import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronLeft, Lock, RefreshCw } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { gymOwnerService, type GymMember } from '../services/gymOwnerService';
import { useMemberWorkouts } from '@/features/workouts/hooks/useMemberWorkouts';
import { WeekStrip } from '@/features/workouts/components/WeekStrip';
import { DayWorkout } from '@/features/workouts/components/DayWorkout';
import {
  getWorkoutWeekDays,
  getWorkoutWeekStart,
} from '@/features/workouts/utils/weekDates';
import { getKolkataDateString } from '@/shared/utils/timezone';
import type {
  GymWorkoutExerciseRow,
  GymWorkoutSessionRow,
} from '@/features/workouts/services/workoutService';
import type {
  WorkoutEquipment,
  WorkoutMuscle,
  WorkoutMuscleGroup,
  WorkoutSession,
} from '@/features/workouts/types';
import '../styles/gymOwner.css';
import '@/features/workouts/styles/workouts.css';

export function GymOwnerWorkoutMirrorPage() {
  const navigate = useNavigate();
  const { gymId = '', memberId = '' } = useParams<{
    gymId: string;
    memberId: string;
  }>();
  const today = getKolkataDateString();
  const [selectedDate, setSelectedDate] = useState(today);

  const detail = useQuery({
    queryKey: ['gym', 'member-detail-workouts', gymId, memberId],
    queryFn: () => gymOwnerService.getMemberDetail(gymId, memberId),
    enabled: !!gymId && !!memberId,
    // No auto-refetch: every RPC call writes an audit row.
    staleTime: 300_000,
    gcTime: 600_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const detailResult = detail.data;
  const member: GymMember | null =
    detailResult?.ok && detailResult.data ? detailResult.data : null;
  const notGymOwner =
    detailResult?.ok === false && detailResult.errorCode === 'not_gym_owner';
  const gymPausedByDetail =
    detailResult?.ok === false &&
    (detailResult.errorCode === 'gym_paused' ||
      detailResult.errorCode === 'subscription_required');
  const detailError =
    detail.isError ||
    (detailResult?.ok === false && !gymPausedByDetail && !notGymOwner);

  const joinDate = member?.redeemedAt
    ? getKolkataDateString(new Date(member.redeemedAt))
    : '1970-01-01';
  const weekStart = getWorkoutWeekStart(selectedDate);
  const weekDays = getWorkoutWeekDays(weekStart);
  const joinWeekStart = getWorkoutWeekStart(joinDate);
  const fromDate = weekDays[0] < joinDate ? joinDate : weekDays[0];
  const toDate = weekDays[6] > today ? today : weekDays[6];

  const canFetchWorkouts =
    !!member && member.shareWorkouts === true && member.isActive === true;

  const workouts = useMemberWorkouts(gymId, memberId, fromDate, toDate, {
    enabled: canFetchWorkouts,
  });

  const workoutsResult = workouts.data;
  const workoutsErrorCode =
    workoutsResult?.ok === false ? workoutsResult.errorCode : undefined;

  const displayName =
    member?.name && member.shareName !== false ? member.name : 'this member';
  const isRefreshing = detail.isFetching || workouts.isFetching;

  const handleRefresh = () => {
    void detail.refetch();
    if (canFetchWorkouts) void workouts.refetch();
  };

  if (notGymOwner) {
    return <Navigate to={`/gym/${gymId}`} replace />;
  }

  const goToMember = () =>
    navigate(`/gym/${gymId}/member/${memberId}`, { replace: false });

  // ─── Render helpers ────────────────────────────────────────────────

  const renderLocked = (
    title: string,
    body: string,
    icon: React.ReactNode = <Lock size={20} aria-hidden="true" />,
  ) => (
    <div className="wk-empty wk-locked" role="status">
      <div className="wk-empty-icon" aria-hidden="true">
        {icon}
      </div>
      <h2>{title}</h2>
      <p>{body}</p>
    </div>
  );

  const renderContent = () => {
    if (detail.isLoading) {
      return (
        <div className="wk-loading" aria-label="Loading member" aria-busy="true">
          <div className="wk-skeleton wk-skeleton-summary" />
          <div className="wk-skeleton wk-skeleton-card" />
        </div>
      );
    }

    if (detailError) {
      return (
        <div className="wk-error" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>Couldn&#39;t load workouts.</strong>
            <p>Try again.</p>
          </div>
          <button type="button" onClick={() => void detail.refetch()}>
            Try again
          </button>
        </div>
      );
    }

    if (gymPausedByDetail || workoutsErrorCode === 'gym_paused') {
      return renderLocked(
        'This gym is paused.',
        'Reactivate billing to view member data.',
      );
    }

    if (detailResult?.ok && detailResult.data === null) {
      return renderLocked(
        'Member unavailable.',
        'This membership may have ended or the member is no longer part of your gym.',
      );
    }

    if (!member) return null;

    if (member.shareWorkouts !== true || workoutsErrorCode === 'member_not_sharing') {
      return renderLocked(
        `${displayName} hasn\u2019t shared workout progress with your gym.`,
        'Workout sharing is only visible when the member enables it.',
      );
    }

    if (member.isActive !== true) {
      return renderLocked(
        `Workout sharing is unavailable while ${displayName}\u2019s plan is inactive.`,
        'It will become available again after the member renews an eligible plan.',
      );
    }

    if (workouts.isError || (workoutsResult && workoutsResult.ok === false)) {
      return (
        <div className="wk-error" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>Couldn&#39;t load workouts.</strong>
            <p>
              {workoutsResult && workoutsResult.ok === false
                ? workoutsResult.message ?? 'Try again.'
                : 'Try again.'}
            </p>
          </div>
          <button type="button" onClick={() => void workouts.refetch()}>
            Try again
          </button>
        </div>
      );
    }

    const sessions: GymWorkoutSessionRow[] =
      workoutsResult?.ok && workoutsResult.data ? workoutsResult.data : [];
    const workoutSessions: WorkoutSession[] = sessions.map((session) => ({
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
      workoutSessions.find((s) => s.workout_date === selectedDate) ?? null;
    const loggedDates = workoutSessions.map((s) => s.workout_date);

    if (selectedDate < joinDate) {
      return (
        <div className="wk-empty wk-locked" role="status">
          <p>
            No data before {formatDisplayDate(joinDate)}. {displayName} joined
            your gym on this date.
          </p>
        </div>
      );
    }

    return (
      <div className="wk-day-workout">
        <WeekStrip
          weekStart={weekStart}
          selectedDate={selectedDate}
          today={today}
          loggedDates={loggedDates}
          canGoPrevious={weekStart > joinWeekStart}
          canGoNext={weekDays[6] < today}
          onPreviousWeek={() =>
            setSelectedDate(shiftWeek(weekStart, -1))
          }
          onNextWeek={() => setSelectedDate(shiftWeek(weekStart, 1))}
          onThisWeek={() => setSelectedDate(today)}
          onSelectDate={setSelectedDate}
        />
        <DayWorkout
          workoutDate={selectedDate}
          session={selectedSession}
          lastTimes={undefined}
          loading={workouts.isLoading}
          error={null}
          offline={false}
          highlightedExerciseId={null}
          readOnly
          onRetry={() => void workouts.refetch()}
          onAddExercise={() => undefined}
          onEditSet={() => undefined}
          onAddSet={() => undefined}
          onRemoveExercise={() => undefined}
        />
      </div>
    );
  };

  return (
    <MotionConfig reducedMotion="user">
      <main className="wk-page wk-mirror-page">
        <div className="wk-page-shell">
          <header className="wk-mirror-header">
            <div className="wk-mirror-top-row">
              <button
                type="button"
                className="wk-icon-button"
                aria-label="Back to member"
                onClick={goToMember}
              >
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="wk-icon-button"
                aria-label="Refresh member workouts"
                onClick={handleRefresh}
                disabled={isRefreshing}
                aria-busy={isRefreshing}
              >
                <RefreshCw size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="wk-mirror-title-row">
              <h1 className="wk-mirror-title">
                Viewing {displayName}&#39;s workouts
              </h1>
              <span className="wk-view-only-badge">View only</span>
            </div>
          </header>
          {renderContent()}
          <p className="wk-mirror-footnote">
            Every time you open this member&#39;s data, an entry is written to the
            access log. Members can revoke sharing from their Profile at any time.
          </p>
        </div>
      </main>
    </MotionConfig>
  );
}

function shiftWeek(weekStart: string, direction: -1 | 1): string {
  const [y, m, d] = weekStart.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + direction * 7));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function formatDisplayDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}