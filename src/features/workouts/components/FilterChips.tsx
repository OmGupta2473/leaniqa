import type { WorkoutEquipment, WorkoutMuscleGroup } from '../types';

export interface FilterChipsProps {
  muscleGroup: 'all' | WorkoutMuscleGroup;
  equipment: 'any' | WorkoutEquipment;
  onMuscleGroupChange: (value: 'all' | WorkoutMuscleGroup) => void;
  onEquipmentChange: (value: 'any' | WorkoutEquipment) => void;
}

const muscleLabels: Array<['all' | WorkoutMuscleGroup, string]> = [
  ['all', 'All'],
  ['chest', 'Chest'],
  ['back', 'Back'],
  ['shoulders', 'Shoulders'],
  ['arms', 'Arms'],
  ['abs', 'Abs'],
  ['legs', 'Legs'],
  ['glutes', 'Glutes'],
  ['calves', 'Calves'],
];

const equipmentLabels: Array<['any' | WorkoutEquipment, string]> = [
  ['any', 'Any equipment'],
  ['barbell', 'Barbell'],
  ['dumbbell', 'Dumbbell'],
  ['cable', 'Cable'],
  ['machine', 'Machine'],
  ['smith', 'Smith'],
  ['bodyweight', 'Bodyweight'],
  ['other', 'Other'],
];

export function FilterChips({
  muscleGroup,
  equipment,
  onMuscleGroupChange,
  onEquipmentChange,
}: FilterChipsProps) {
  return (
    <div className="wk-filter-block">
      <div className="wk-filter-row" aria-label="Muscle group filters">
        {muscleLabels.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={`wk-filter-chip${muscleGroup === value ? ' is-active' : ''}`}
            aria-pressed={muscleGroup === value}
            onClick={() => onMuscleGroupChange(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="wk-filter-row" aria-label="Equipment filters">
        {equipmentLabels.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={`wk-filter-chip${equipment === value ? ' is-active' : ''}`}
            aria-pressed={equipment === value}
            onClick={() => onEquipmentChange(value)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
