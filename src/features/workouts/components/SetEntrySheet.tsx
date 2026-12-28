import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { BottomSheet } from '@/shared/components/BottomSheet';
import { ScalePicker } from '@/shared/components/ScalePicker';
import type { WorkoutSet } from '../types';
import type { WorkoutLastTime } from '../services/workoutService';

export interface SetEntrySheetProps {
  isOpen: boolean;
  exerciseName: string;
  setNumber: number;
  editSet?: WorkoutSet | null;
  previousSetToday?: WorkoutSet | null;
  lastTime?: WorkoutLastTime | null;
  onClose: () => void;
  onSave: (weightKg: number, reps: number) => Promise<void> | void;
  onDelete?: () => Promise<void> | void;
}

export function SetEntrySheet({
  isOpen,
  exerciseName,
  setNumber,
  editSet,
  previousSetToday,
  lastTime,
  onClose,
  onSave,
  onDelete,
}: SetEntrySheetProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Bug 15: fallback chain.
  // editSet → previousSetToday → same setNumber from last session →
  // last set of that session → 20 kg x 10.
  const lastTimeDefault = (() => {
    if (!lastTime || lastTime.sets.length === 0) return null;
    return (
      lastTime.sets.find((s) => s.setNumber === setNumber) ??
      lastTime.sets[lastTime.sets.length - 1]
    );
  })();

  const initialWeightKg =
    editSet?.weight_kg ??
    previousSetToday?.weight_kg ??
    lastTimeDefault?.weightKg ??
    20;
  const initialReps =
    editSet?.reps ??
    previousSetToday?.reps ??
    lastTimeDefault?.reps ??
    10;

  const [weightHalfKg, setWeightHalfKg] = useState(Math.round(initialWeightKg * 2));
  const [reps, setReps] = useState(initialReps);

  useEffect(() => {
    if (!isOpen) return;
    setWeightHalfKg(Math.round(initialWeightKg * 2));
    setReps(initialReps);
    setSubmitting(false);
    setError(null);
    window.setTimeout(() => closeButtonRef.current?.focus(), 0);
  }, [isOpen, initialWeightKg, initialReps]);

  const weightKg = weightHalfKg / 2;
  const title = editSet ? `Edit set ${setNumber}` : `Set ${setNumber}`;

  const source = editSet ?? previousSetToday ?? lastTimeDefault;

  const handleSave = async () => {
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await onSave(weightKg, reps);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!onDelete || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await onDelete();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete. Try again.');
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <MotionConfig reducedMotion="user">
      <BottomSheet
        isOpen={isOpen}
        onClose={onClose}
        maxHeight="82dvh"
        manageFocus
        labelledBy="wk-set-sheet-title"
      >
        <div className="wk-set-sheet">
          <header className="wk-sheet-header">
            <div>
              <span className="wk-sheet-label">Exercise set</span>
              <h2 id="wk-set-sheet-title" className="wk-sheet-title">
                {title}
              </h2>
              <p className="wk-sheet-exercise">{exerciseName}</p>
            </div>
            <button
              ref={closeButtonRef}
              type="button"
              className="wk-icon-button"
              aria-label="Close set entry"
              onClick={onClose}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>

          <div className="wk-picker-grid">
            <section>
              <div className="wk-picker-label">Weight</div>
              <ScalePicker
                value={weightHalfKg}
                min={0}
                max={600}
                step={1}
                onChange={setWeightHalfKg}
                formatLabel={(value) =>
                  `${(value / 2).toLocaleString('en-IN', { maximumFractionDigits: 1 })} kg`
                }
                formatTick={(value) => String(value / 2)}
                label="Weight in kilograms"
              />
            </section>
            <section>
              <div className="wk-picker-label">Reps</div>
              <ScalePicker
                value={reps}
                min={1}
                max={50}
                step={1}
                onChange={setReps}
                formatLabel={(value) => `${value}`}
                formatSubLabel={() => 'reps'}
                label="Repetitions"
              />
            </section>
          </div>

          {source && (
            <p className="wk-sheet-default">
              {editSet
                ? 'Editing the existing set.'
                : previousSetToday
                  ? 'Using the previous set from today.'
                  : lastTimeDefault
                    ? `Using set ${lastTimeDefault.setNumber} from your last session.`
                    : 'Ready to log.'}
            </p>
          )}
          {error && (
            <div className="wk-error wk-set-error" role="alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}


          <div className="wk-sheet-actions">
            {editSet && onDelete && (
              <button
                type="button"
                className="wk-delete-button"
                onClick={handleDelete}
                disabled={submitting}
                aria-busy={submitting}
              >
                <Trash2 size={18} aria-hidden="true" />
                Delete
              </button>
            )}
            <button
              type="button"
              className="wk-primary-button"
              onClick={handleSave}
              disabled={submitting}
              aria-busy={submitting}
            >
              {submitting ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </BottomSheet>
    </MotionConfig>
  );
}