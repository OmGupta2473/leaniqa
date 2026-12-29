import { useEffect, useMemo, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Plus, AlertTriangle, WifiOff, X, ArrowLeft } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { useNetworkConnectivity } from '@/shared/hooks/useNetworkConnectivity';
import { BottomSheet } from '@/shared/components/BottomSheet';
import { getKolkataDateString } from '@/shared/utils/timezone';
import { useExerciseLibrary } from '../hooks/useExerciseLibrary';
import { useWorkoutDay } from '../hooks/useWorkoutDay';
import { useWorkoutMutations } from '../hooks/useWorkoutMutations';
import { useLastWorkoutTimes } from '../hooks/useLastWorkoutTimes';
import { useRecentExerciseIds } from '../hooks/useRecentExerciseIds';
import {
  getWorkoutWeekDays,
  getWorkoutWeekStart,
  isFutureWorkoutDate,
} from '../utils/weekDates';
import { WeekStrip } from '../components/WeekStrip';
import { DayWorkout } from '../components/DayWorkout';
import { AddExerciseSheet } from '../components/AddExerciseSheet';
import { SetEntrySheet } from '../components/SetEntrySheet';
import type { WorkoutExercise, WorkoutSet } from '../types';
import '../styles/workouts.css';

export function WorkoutProgressPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const today = getKolkataDateString();
  const requestedDate = searchParams.get('date');
  const selectedDate =
    requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) && !isFutureWorkoutDate(requestedDate)
      ? requestedDate
      : today;
  const weekStart = getWorkoutWeekStart(selectedDate);
  const isOnline = useNetworkConnectivity();
  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const [setSheetOpen, setSetSheetOpen] = useState(false);
  const [selectedExercise, setSelectedExercise] = useState<WorkoutExercise | null>(null);
  const [selectedSet, setSelectedSet] = useState<WorkoutSet | null>(null);
  const [highlightedExerciseId, setHighlightedExerciseId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkoutExercise | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const week = useWorkoutDay(weekStart, selectedDate);
  const library = useExerciseLibrary();
  const mutations = useWorkoutMutations(weekStart);
  const exerciseIds = useMemo(
    () => week.day?.exercises.map((exercise) => exercise.exercise_id) ?? [],
    [week.day],
  );
  const lastTimes = useLastWorkoutTimes(exerciseIds, selectedDate);
  const recentExercises = useRecentExerciseIds(8);

  useEffect(() => {
    const handleDuplicate = (event: Event) => {
      const detail = (event as CustomEvent<{ exerciseId?: string }>).detail;
      if (!detail?.exerciseId) return;
      setAddSheetOpen(false);
      setHighlightedExerciseId(detail.exerciseId);
      window.setTimeout(() => setHighlightedExerciseId(null), 1800);
    };
    window.addEventListener('lean-iqa-workout-duplicate', handleDuplicate);
    return () =>
      window.removeEventListener('lean-iqa-workout-duplicate', handleDuplicate);
  }, []);

  const selectDate = (date: string) => {
    setSearchParams({ date });
  };

  const shiftWeek = (direction: -1 | 1) => {
    const [year, month, day] = weekStart.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    date.setUTCDate(date.getUTCDate() + direction * 7);
    const nextWeekStart = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    setSearchParams({ date: getWorkoutWeekDays(nextWeekStart)[0] });
  };

  const existingExerciseIds = week.day?.exercises.map(
    (exercise) => exercise.exercise_id,
  ) ?? [];

  const openAddSet = (exercise: WorkoutExercise) => {
    setSelectedExercise(exercise);
    setSelectedSet(null);
    setSetSheetOpen(true);
  };

  const openEditSet = (exercise: WorkoutExercise, set: WorkoutSet) => {
    setSelectedExercise(exercise);
    setSelectedSet(set);
    setSetSheetOpen(true);
  };

  const previousSetToday =
    selectedExercise?.sets
      .slice()
      .sort((a, b) => b.set_number - a.set_number)[0] ?? null;

  const loggedDates =
    week.data?.filter((session) => session.exercises.length > 0)
      .map((session) => session.workout_date) ?? [];

  const canGoNext =
    getWorkoutWeekDays(weekStart)[6] < today;

  const confirmDeleteExercise = async () => {
    if (!deleteTarget || isDeleting) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await mutations.removeExercise(selectedDate, deleteTarget.exercise_id);
      setDeleteTarget(null);
    } catch (error) {
      setDeleteError(
        error instanceof Error ? error.message : 'Could not delete exercise.',
      );
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <main className="wk-page">
        <div className="wk-page-shell">
          <Link to="/gym" className="wk-back-link" aria-label="Back to Gym">
            <ArrowLeft size={18} aria-hidden="true" />
            <span>Gym</span>
          </Link>
          <header className="wk-page-header">
            <p className="wk-page-label">WORKOUT</p>
            <h1>Workout Progress</h1>
          </header>

          {!isOnline && (
            <div className="wk-offline" role="status">
              <WifiOff size={16} aria-hidden="true" />
              Offline — cached workouts are shown when available
            </div>
          )}

          <WeekStrip
            weekStart={weekStart}
            selectedDate={selectedDate}
            today={today}
            loggedDates={loggedDates}
            canGoPrevious
            canGoNext={canGoNext}
            onPreviousWeek={() => shiftWeek(-1)}
            onNextWeek={() => shiftWeek(1)}
            onThisWeek={() => selectDate(today)}
            onSelectDate={selectDate}
          />

          <DayWorkout
            workoutDate={selectedDate}
            session={week.day}
            readOnly={false}
            lastTimes={lastTimes.data}
            loading={week.isLoading}
            error={week.isError ? 'Could not load this workout.' : null}
            offline={!isOnline}
            highlightedExerciseId={highlightedExerciseId}
            onRetry={() => void week.refetch()}
            onRefetchDay={() => void week.refetch()}
            onAddExercise={() => setAddSheetOpen(true)}
            onEditSet={(_exerciseId, setId) => {
              const exercise = week.day?.exercises.find((item) =>
                item.sets.some((set) => set.id === setId),
              );
              const set = exercise?.sets.find((item) => item.id === setId);
              if (exercise && set) openEditSet(exercise, set);
            }}
            onAddSet={(exerciseId) => {
              const exercise = week.day?.exercises.find(
                (item) => item.exercise_id === exerciseId,
              );
              if (exercise) openAddSet(exercise);
            }}
            onRemoveExercise={(exerciseId) => {
              const exercise = week.day?.exercises.find(
                (item) => item.exercise_id === exerciseId,
              );
              if (exercise) {
                setDeleteError(null);
                setDeleteTarget(exercise);
              }
            }}
          />
        </div>

        <AddExerciseSheet
          isOpen={addSheetOpen}
          exercises={library.data ?? []}
          recentExerciseIds={recentExercises.data ?? []}
          existingExerciseIds={existingExerciseIds}
          onClose={() => setAddSheetOpen(false)}
          onAdd={async (exercise) => {
            if (existingExerciseIds.includes(exercise.id)) {
              setAddSheetOpen(false);
              setHighlightedExerciseId(exercise.id);
              window.setTimeout(() => setHighlightedExerciseId(null), 1800);
              return;
            }
            setAddSheetOpen(false);
            await mutations.addExercise(selectedDate, exercise.id);
          }}
          loading={library.isLoading}
          error={library.isError ? 'Could not load the exercise library.' : null}
          offline={!isOnline}
          onRetryLibrary={() => void library.refetch()}
        />

        {selectedExercise && (
          <SetEntrySheet
            isOpen={setSheetOpen}
            exerciseName={selectedExercise.exercise.name}
            setNumber={
              selectedSet?.set_number ??
              (selectedExercise.sets.length > 0
                ? Math.max(...selectedExercise.sets.map((set) => set.set_number)) + 1
                : 1)
            }
            editSet={selectedSet}
            previousSetToday={previousSetToday}
            lastTime={
              lastTimes.data?.[selectedExercise.exercise_id] ?? null
            }
            onClose={() => setSetSheetOpen(false)}
            onSave={async (weightKg, reps) => {
              if (selectedSet) {
                await mutations.editSet({
                  workoutDate: selectedDate,
                  exerciseId: selectedExercise.exercise_id,
                  set: selectedSet,
                  weightKg,
                  reps,
                });
              } else {
                await mutations.addSet({
                  workoutDate: selectedDate,
                  exerciseId: selectedExercise.exercise_id,
                  weightKg,
                  reps,
                });
              }
              setSetSheetOpen(false);
            }}
            onDelete={
              selectedSet
                ? async () => {
                  await mutations.deleteSet({
                    workoutDate: selectedDate,
                    exerciseId: selectedExercise.exercise_id,
                    set: selectedSet,
                  });
                  setSetSheetOpen(false);
                }
                : undefined
            }
          />
        )}

        <BottomSheet
          isOpen={!!deleteTarget}
          onClose={() => {
            if (!isDeleting) {
              setDeleteTarget(null);
              setDeleteError(null);
            }
          }}
          maxHeight="60dvh"
          manageFocus
          labelledBy="wk-delete-title"
        >
          {deleteTarget && (
            <div className="wk-set-sheet wk-delete-sheet">
              <header className="wk-sheet-header">
                <div>
                  <span className="wk-sheet-label">Delete exercise</span>
                  <h2 id="wk-delete-title" className="wk-sheet-title">
                    Delete {deleteTarget.exercise.name}?
                  </h2>
                  <p className="wk-sheet-exercise">
                    Its {deleteTarget.sets.length}{' '}
                    {deleteTarget.sets.length === 1 ? 'set' : 'sets'} will be
                    removed from this day.
                  </p>
                </div>
                <button
                  type="button"
                  className="wk-icon-button"
                  aria-label="Close delete dialog"
                  onClick={() => {
                    if (!isDeleting) {
                      setDeleteTarget(null);
                      setDeleteError(null);
                    }
                  }}
                  disabled={isDeleting}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </header>
              {deleteError && (
                <div className="wk-error wk-set-error" role="alert">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>{deleteError}</span>
                </div>
              )}
              <div className="wk-sheet-actions">
                <button
                  type="button"
                  className="wk-secondary-button"
                  onClick={() => {
                    setDeleteTarget(null);
                    setDeleteError(null);
                  }}
                  disabled={isDeleting}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="wk-delete-button"
                  onClick={confirmDeleteExercise}
                  disabled={isDeleting}
                  aria-busy={isDeleting}
                >
                  {isDeleting ? 'Deleting…' : 'Delete'}
                </button>
              </div>
            </div>
          )}
        </BottomSheet>

        {highlightedExerciseId && (
          <span className="wk-duplicate-focus" aria-live="polite">
            This exercise is already in your workout.
          </span>
        )}
      </main>
    </MotionConfig>
  );
}
