import { memo } from 'react';
import { MoreVertical, Plus } from 'lucide-react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { springTap, transitionFadeSlide } from '@/features/reports/components/motion';
import type { WorkoutExercise, WorkoutSet } from '../types';
import type { WorkoutLastTime } from '../services/workoutService';
import { MuscleDiagram } from './MuscleDiagram';
import { SetRow } from './SetRow';

export interface ExerciseCardProps {
  exercise: WorkoutExercise;
  position: number;
  lastTime?: WorkoutLastTime | null;
  readOnly?: boolean;
  highlighted?: boolean;
  index?: number;
  onEditSet: (exercise: WorkoutExercise, set: WorkoutSet) => void;
  onAddSet: (exercise: WorkoutExercise) => void;
  onRemoveExercise: (exercise: WorkoutExercise) => void;
}

function ExerciseCardImpl({
  exercise,
  position,
  lastTime,
  readOnly = false,
  highlighted = false,
  index = 0,
  onEditSet,
  onAddSet,
  onRemoveExercise,
}: ExerciseCardProps) {
  const rankedSets = exercise.sets
    .slice()
    .sort((a, b) => a.set_number - b.set_number);
  const nextSetNumber =
    rankedSets.length > 0
      ? rankedSets[rankedSets.length - 1].set_number + 1
      : 1;

  // Bug 15: "Last time" shows the first set of the last session.
  const lastTimeFirst = lastTime?.sets[0] ?? null;

  return (
    <MotionConfig reducedMotion="user">
      <motion.article
        className={`wk-exercise-card${highlighted ? ' is-highlighted' : ''}`}
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          ...transitionFadeSlide,
          delay: Math.min(index, 7) * 0.05,
        }}
      >
        <header className="wk-exercise-header">
          <MuscleDiagram
            muscle={exercise.exercise.muscle}
            secondary={exercise.exercise.secondary_muscles}
            size={64}
            height={80}
          />
          <div className="wk-exercise-title">
            <span>
              Exercise {position} : {exercise.exercise.name}
            </span>
          </div>
          {!readOnly && (
            <button
              type="button"
              className="wk-icon-button wk-exercise-menu"
              aria-label={`Remove ${exercise.exercise.name}`}
              onClick={() => onRemoveExercise(exercise)}
            >
              <MoreVertical size={18} aria-hidden="true" />
            </button>
          )}
        </header>

        <div className="wk-set-list">
          <AnimatePresence initial={false}>
            {rankedSets.map((set, index) => (
              <motion.div
                key={set.id || set.client_token || `${set.set_number}`}
                layout
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18, ease: [0.4, 0, 0.2, 1] }}
              >
                <SetRow
                  rank={index + 1}
                  set={set}
                  readOnly={readOnly}
                  onEdit={(selected) => onEditSet(exercise, selected)}
                />
              </motion.div>
            ))}
          </AnimatePresence>
          {!readOnly && (
            <div className="wk-next-set">
              <span>Set {rankedSets.length + 1} :</span>
              <motion.button
                type="button"
                className="wk-add-set"
                onClick={() => onAddSet(exercise)}
                whileTap={{ scale: 0.97 }}
                transition={springTap}
              >
                <Plus size={16} aria-hidden="true" />
                Add weight and reps
              </motion.button>
            </div>
          )}
        </div>

        {lastTimeFirst && (
          <p className="wk-last-time">
            Last time:{' '}
            {lastTimeFirst.weightKg.toLocaleString('en-IN', {
              maximumFractionDigits: 1,
            })}{' '}
            kg x {lastTimeFirst.reps}
          </p>
        )}
        <span className="wk-next-set-number" aria-hidden="true">
          {nextSetNumber}
        </span>
      </motion.article>
    </MotionConfig>
  );
}

export const ExerciseCard = memo(ExerciseCardImpl);