import { useEffect, useState } from 'react';
import { AlertTriangle, Plus, WifiOff } from 'lucide-react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { queryClient } from '@/app/query/queryClient';
import type { WorkoutSession } from '../types';
import type { WorkoutLastTime } from '../services/workoutService';
import { ExerciseCard } from './ExerciseCard';
import { WorkoutSummary } from './WorkoutSummary';
import { calculateWorkoutSummary } from '../utils/volume';
import '../styles/workouts.css';

export interface DayWorkoutProps {
  workoutDate: string;
  session: WorkoutSession | null;
  lastTimes?: Record<string, WorkoutLastTime | null>;
  loading?: boolean;
  error?: string | null;
  offline?: boolean;
  highlightedExerciseId?: string | null;
  readOnly?: boolean;
  onRetry: () => void;
  onRefetchDay?: (workoutDate: string) => void;
  onAddExercise: () => void;
  onEditSet: (exerciseId: string, setId: string) => void;
  onAddSet: (exerciseId: string) => void;
  onRemoveExercise: (exerciseId: string) => void;
}

export function DayWorkout({
  workoutDate,
  session,
  lastTimes = {},
  loading = false,
  error = null,
  offline = false,
  highlightedExerciseId = null,
  readOnly = true,
  onRetry,
  onRefetchDay,
  onAddExercise,
  onEditSet,
  onAddSet,
  onRemoveExercise,
}: DayWorkoutProps) {
  const [droppedMessage, setDroppedMessage] = useState('');

  useEffect(() => {
    const handleDropped = (event: Event) => {
      const detail = (event as CustomEvent<{
        message?: string;
        workout_date?: string;
      }>).detail;
      setDroppedMessage(detail?.message || 'That workout change could not be saved.');
      if (
        !detail?.workout_date ||
        detail.workout_date === workoutDate
      ) {
        if (onRefetchDay) onRefetchDay(workoutDate);
      }
      void queryClient.invalidateQueries({
        predicate: (query) =>
          Array.isArray(query.queryKey) &&
          query.queryKey[0] === 'workouts',
      });
    };
    window.addEventListener('lean-iqa-offline-action-dropped', handleDropped);
    return () =>
      window.removeEventListener('lean-iqa-offline-action-dropped', handleDropped);
  }, [workoutDate, onRefetchDay]);

  return (
    <MotionConfig reducedMotion="user">
      <section className="wk-day-workout" aria-busy={loading}>
        {offline && (
          <div className="wk-offline" role="status">
            <WifiOff size={16} aria-hidden="true" />
            Offline — changes will sync when you reconnect
          </div>
        )}
        {droppedMessage && (
          <div className="wk-error" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{droppedMessage}</span>
            <button type="button" onClick={onRetry}>Retry</button>
          </div>
        )}
        {loading && (
          <div className="wk-loading" aria-label="Loading workout">
            <div className="wk-skeleton wk-skeleton-summary" />
            <div className="wk-skeleton wk-skeleton-card" />
          </div>
        )}
        {!loading && error && (
          <div className="wk-error" role="alert">
            <AlertTriangle size={18} aria-hidden="true" />
            <div>
              <strong>Couldn't load this workout</strong>
              <p>{error}</p>
            </div>
            <button type="button" onClick={onRetry}>Try again</button>
          </div>
        )}
        {!loading && !error && (!session || session.exercises.length === 0) && (
          <div className="wk-empty">
            {readOnly ? (
              <p>No workout logged on this day.</p>
            ) : (
              <>
                <div className="wk-empty-icon" aria-hidden="true">
                  <Plus size={20} />
                </div>
                <h2>No workout logged</h2>
                <p>Add an exercise to start this workout.</p>
                <button type="button" className="wk-primary-button" onClick={onAddExercise}>
                  <Plus size={18} aria-hidden="true" />
                  Add exercise
                </button>
              </>
            )}
          </div>
        )}
        {!loading && !error && session && session.exercises.length > 0 && (
          <AnimatePresence mode="wait">
            <motion.div
              key={workoutDate}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16, ease: [0.4, 0, 0.2, 1] }}
              className="wk-day-loaded"
            >
              <WorkoutSummary summary={calculateWorkoutSummary([session])} />
              {session.exercises
                .slice()
                .sort((a, b) => a.position - b.position)
                .map((exercise, index) => (
                  <ExerciseCard
                    key={exercise.id}
                    exercise={exercise}
                    position={index + 1}
                    index={index}
                    highlighted={highlightedExerciseId === exercise.exercise_id}
                    lastTime={lastTimes[exercise.exercise_id]}
                    readOnly={readOnly}
                    onEditSet={(selectedExercise, set) =>
                      onEditSet(selectedExercise.exercise_id, set.id)}
                    onAddSet={(selectedExercise) =>
                      onAddSet(selectedExercise.exercise_id)}
                    onRemoveExercise={(selectedExercise) =>
                      onRemoveExercise(selectedExercise.exercise_id)}
                  />
                ))}
              {!readOnly && (
                <button type="button" className="wk-secondary-button" onClick={onAddExercise}>
                  <Plus size={18} aria-hidden="true" />
                  Add another exercise
                </button>
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </section>
    </MotionConfig>
  );
}
