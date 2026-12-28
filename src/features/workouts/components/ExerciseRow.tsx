import { Check } from 'lucide-react';
import type { WorkoutExerciseDefinition } from '../types';
import { MuscleDiagram } from './MuscleDiagram';

export interface ExerciseRowProps {
  exercise: WorkoutExerciseDefinition;
  selected?: boolean;
  onSelect: (exercise: WorkoutExerciseDefinition) => void;
}

export function ExerciseRow({
  exercise,
  selected = false,
  onSelect,
}: ExerciseRowProps) {
  const equipmentLabel =
    exercise.equipment === 'barbell'
      ? 'Barbell'
      : exercise.equipment === 'dumbbell'
        ? 'Dumbbell'
        : exercise.equipment === 'bodyweight'
          ? 'Bodyweight'
          : `${exercise.equipment.charAt(0).toUpperCase()}${exercise.equipment.slice(1)}`;
  const groupLabel =
    exercise.muscle_group === 'chest'
      ? 'Chest'
      : `${exercise.muscle_group.charAt(0).toUpperCase()}${exercise.muscle_group.slice(1)}`;

  return (
    <button
      type="button"
      className={`wk-exercise-row${selected ? ' is-selected' : ''}`}
      aria-pressed={selected}
      onClick={() => onSelect(exercise)}
    >
      <span className="wk-exercise-row-icon" aria-hidden="true">
        <MuscleDiagram
          muscle={exercise.muscle}
          secondary={exercise.secondary_muscles}
          size={52}
          height={72}
        />
      </span>
      <span className="wk-exercise-row-copy">
        <strong>{exercise.name}</strong>
        <small>{groupLabel} - {equipmentLabel}</small>
      </span>
      {selected ? (
        <span className="wk-exercise-row-check" aria-label="Selected">
          <Check size={16} aria-hidden="true" />
        </span>
      ) : (
        <span className="wk-exercise-row-empty" aria-hidden="true" />
      )}
    </button>
  );
}
