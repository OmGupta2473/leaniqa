import { Dumbbell } from 'lucide-react';
import type { WorkoutSet } from '../types';

export interface SetRowProps {
  rank: number;
  set: WorkoutSet;
  onEdit?: (set: WorkoutSet) => void;
  readOnly?: boolean;
}

export function SetRow({ rank, set, onEdit, readOnly = false }: SetRowProps) {
  if (readOnly) {
    return (
      <div className="wk-set-row" aria-label={`Set ${rank}, ${set.weight_kg} kilograms by ${set.reps} reps`}>
        <span className="wk-set-icon" aria-hidden="true"><Dumbbell size={16} /></span>
        <span className="wk-set-copy">Set {rank} : {set.weight_kg.toLocaleString('en-IN', { maximumFractionDigits: 1 })} kg x {set.reps} reps</span>
      </div>
    );
  }
  return (
    <button
      type="button"
      className="wk-set-row"
      onClick={() => onEdit(set)}
      aria-label={`Edit set ${rank}, ${set.weight_kg} kilograms by ${set.reps} reps`}
    >
      <span className="wk-set-icon" aria-hidden="true">
        <Dumbbell size={16} />
      </span>
      <span className="wk-set-copy">
        Set {rank} : {set.weight_kg.toLocaleString('en-IN', { maximumFractionDigits: 1 })} kg x {set.reps} reps
      </span>
    </button>
  );
}
