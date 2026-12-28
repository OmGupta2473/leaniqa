import type {
  WorkoutEquipment,
  WorkoutExerciseDefinition,
  WorkoutMuscleGroup,
} from '../types';

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

export function exerciseSearchRank(
  exercise: WorkoutExerciseDefinition,
  query: string,
): number {
  const normalized = normalize(query);
  if (!normalized) return 0;

  const fields = [
    exercise.name,
    ...exercise.aliases,
    exercise.muscle,
    exercise.muscle_group,
    exercise.equipment,
  ].map(normalize);

  let best = 100;
  for (const field of fields) {
    if (field.startsWith(normalized)) best = Math.min(best, 0);
    else {
      const words = field.split(/[\s_-]+/);
      if (words.some((word) => word.startsWith(normalized))) {
        best = Math.min(best, 1);
      } else if (field.includes(normalized)) {
        best = Math.min(best, 2);
      }
    }
  }
  return best;
}

export function filterAndRankExercises(
  exercises: WorkoutExerciseDefinition[],
  query: string,
  muscleGroup: 'all' | WorkoutMuscleGroup,
  equipment: 'any' | WorkoutEquipment,
): WorkoutExerciseDefinition[] {
  return exercises
    .filter((exercise) =>
      muscleGroup === 'all' ? true : exercise.muscle_group === muscleGroup,
    )
    .filter((exercise) =>
      equipment === 'any' ? true : exercise.equipment === equipment,
    )
    .map((exercise) => ({ exercise, rank: exerciseSearchRank(exercise, query) }))
    .filter(({ rank }) => normalize(query) === '' || rank < 100)
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.exercise.name.localeCompare(b.exercise.name);
    })
    .map(({ exercise }) => exercise);
}
