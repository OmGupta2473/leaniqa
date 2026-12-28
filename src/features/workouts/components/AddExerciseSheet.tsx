import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { BottomSheet } from '@/shared/components/BottomSheet';
import type {
  WorkoutEquipment,
  WorkoutExerciseDefinition,
  WorkoutMuscleGroup,
} from '../types';
import { filterAndRankExercises } from '../utils/filterExercises';
import { FilterChips } from './FilterChips';
import { ExerciseRow } from './ExerciseRow';

export interface AddExerciseSheetProps {
  isOpen: boolean;
  exercises: WorkoutExerciseDefinition[];
  recentExerciseIds?: readonly string[];
  existingExerciseIds?: readonly string[];
  onClose: () => void;
  onAdd: (exercise: WorkoutExerciseDefinition) => void;
  onClearFilters?: () => void;
  loading?: boolean;
  error?: string | null;
  offline?: boolean;
  onRetryLibrary?: () => void;
}

export function AddExerciseSheet({
  isOpen,
  exercises,
  recentExerciseIds = [],
  existingExerciseIds = [],
  onClose,
  onAdd,
  onClearFilters,
  loading = false,
  error = null,
  offline = false,
  onRetryLibrary,
}: AddExerciseSheetProps) {
  const [query, setQuery] = useState('');
  const [muscleGroup, setMuscleGroup] = useState<'all' | WorkoutMuscleGroup>('all');
  const [equipment, setEquipment] = useState<'any' | WorkoutEquipment>('any');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setSelectedId(null);
      return;
    }
    setSelectedId(null);
    // Delay focus so the sheet slide-in settles first; the input is not
    // auto-focused by BottomSheet (bug B), so this is the only focus move.
    const t = window.setTimeout(() => searchRef.current?.focus(), 120);
    return () => window.clearTimeout(t);
  }, [isOpen]);

  const filtered = useMemo(
    () => filterAndRankExercises(exercises, query, muscleGroup, equipment),
    [exercises, query, muscleGroup, equipment],
  );

  const visible =
    query.trim() === '' && muscleGroup === 'all' && equipment === 'any'
      ? [
          ...recentExerciseIds
            .map((id) => exercises.find((exercise) => exercise.id === id))
            .filter((exercise): exercise is WorkoutExerciseDefinition => !!exercise),
          ...exercises
            .filter((exercise) => !recentExerciseIds.includes(exercise.id))
            .slice(0, 8),
        ].slice(0, 16)
      : filtered;

  const clearFilters = () => {
    setQuery('');
    setMuscleGroup('all');
    setEquipment('any');
    setSelectedId(null);
    onClearFilters?.();
  };

  return (
    <MotionConfig reducedMotion="user">
      <BottomSheet
        isOpen={isOpen}
        onClose={onClose}
        maxHeight="82dvh"
        manageFocus
        labelledBy="wk-add-exercise-title"
        contentScroll={false}
      >
        <div className="wk-add-sheet">
          <header className="wk-add-sheet-header">
            <h2 id="wk-add-exercise-title">Add exercises</h2>
            <button
              type="button"
              className="wk-icon-button"
              aria-label="Close add exercises"
              onClick={onClose}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>

          <label className="wk-search" htmlFor="wk-exercise-search">
            <Search size={18} aria-hidden="true" />
            <input
              ref={searchRef}
              id="wk-exercise-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search exercise, muscle or equipment"
              aria-label="Search exercises"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
            />
            {query.length > 0 && (
              <button
                type="button"
                className="wk-search-clear"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </label>

          <FilterChips
            muscleGroup={muscleGroup}
            equipment={equipment}
            onMuscleGroupChange={setMuscleGroup}
            onEquipmentChange={setEquipment}
          />

          {offline && (
            <div className="wk-offline" role="status">
              <span>Offline — the exercise library may be from cache</span>
            </div>
          )}

          {loading ? (
            <div className="wk-add-loading" aria-label="Loading exercise library" aria-busy="true">
              <div className="wk-skeleton wk-skeleton-row" />
              <div className="wk-skeleton wk-skeleton-row" />
              <div className="wk-skeleton wk-skeleton-row" />
            </div>
          ) : error ? (
            <div className="wk-error" role="alert">
              <strong>Couldn't load exercises</strong>
              <p>{error}</p>
              <button type="button" onClick={onRetryLibrary}>
                Try again
              </button>
            </div>
          ) : visible.length === 0 ? (
            <div className="wk-empty wk-add-empty">
              <h3>No exercises match</h3>
              <p>Try another search or clear the filters.</p>
              <button type="button" className="wk-secondary-button" onClick={clearFilters}>
                Clear filters
              </button>
            </div>
          ) : (
            <div className="wk-exercise-library">
              <div className="wk-exercise-library-title">
                <span>{query.trim() === '' ? 'Recent' : 'Exercise library'}</span>
                <span className="wk-exercise-count">{visible.length}</span>
              </div>
              <div className="wk-exercise-list">
                {visible.map((exercise) => (
                  <ExerciseRow
                    key={exercise.id}
                    exercise={exercise}
                    selected={selectedId === exercise.id}
                    onSelect={(selected) => {
                      if (existingExerciseIds.includes(selected.id)) {
                        setSelectedId(selected.id);
                        onClose();
                        window.dispatchEvent(
                          new CustomEvent('lean-iqa-workout-duplicate', {
                            detail: { exerciseId: selected.id },
                          }),
                        );
                        return;
                      }
                      setSelectedId(selected.id);
                      onAdd(selected);
                    }}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </BottomSheet>
    </MotionConfig>
  );
}