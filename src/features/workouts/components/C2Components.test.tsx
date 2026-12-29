// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WeekStrip } from './WeekStrip';
import { SetRow } from './SetRow';
import { ExerciseCard } from './ExerciseCard';
import { SetEntrySheet } from './SetEntrySheet';
import { DayWorkout } from './DayWorkout';
import type { WorkoutExercise, WorkoutSet } from '../types';

const exercise: WorkoutExercise = {
  id: 'workout-exercise-1',
  session_id: 'session-1',
  user_id: 'user-1',
  exercise_id: 'exercise-1',
  position: 1,
  created_at: '',
  exercise: {
    id: 'exercise-1',
    slug: 'flat-barbell-bench-press',
    name: 'Flat Barbell Bench Press',
    muscle: 'mid_chest',
    muscle_group: 'chest',
    secondary_muscles: ['upper_chest', 'front_delts'],
    equipment: 'barbell',
    is_unilateral: false,
    aliases: [],
    created_by: null,
    created_at: '',
  },
  sets: [{
    id: 'set-1',
    workout_exercise_id: 'workout-exercise-1',
    user_id: 'user-1',
    set_number: 1,
    weight_kg: 40,
    reps: 8,
    client_token: '11111111-1111-4111-8111-111111111111',
    created_at: '',
    updated_at: '',
  }],
};

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('C2 workout components', () => {
  it('renders Monday-Sunday dates and disables future days', () => {
    const onSelect = vi.fn();
    render(
      <WeekStrip
        weekStart="2026-12-28"
        selectedDate="2026-12-28"
        today="2026-12-28"
        loggedDates={['2026-12-28']}
        onPreviousWeek={() => undefined}
        onNextWeek={() => undefined}
        onThisWeek={() => undefined}
        onSelectDate={onSelect}
      />,
    );
    expect(screen.getAllByRole('tab')).toHaveLength(7);
    expect(screen.getByRole('tab', { name: 'Mon 28' }).getAttribute('aria-selected')).toBe('true');
    expect((screen.getByRole('tab', { name: 'Sun 03' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('renders set copy in the written spec format', () => {
    render(<SetRow rank={1} set={exercise.sets[0]} readOnly={false} onEdit={() => undefined} />);
    expect(screen.getByRole('button', { name: /Edit set 1/i }).textContent).toContain(
      'Set 1 : 40 kg x 8 reps',
    );
  });

  it('renders exercise header and next empty set', () => {
    render(
      <ExerciseCard
        exercise={exercise}
        position={1}
        readOnly={false}
        lastTime={{
          exerciseId: 'exercise-1',
          workoutDate: '2026-12-21',
          sets: [{ setNumber: 1, weightKg: 40, reps: 8 }],
        }}
        onEditSet={() => undefined}
        onAddSet={() => undefined}
        onRemoveExercise={() => undefined}
      />,
    );
    expect(screen.getByText(/Exercise 1 : Flat Barbell Bench Press/)).toBeTruthy();
    expect(screen.getByText(/Set 2 :/)).toBeTruthy();
    expect(screen.getByText(/Last time: 40 kg x 8/)).toBeTruthy();
    expect(screen.getByLabelText('Delete exercise')).toBeTruthy();
  });

  it('renders read-only exercise rows without mutation controls or Last time', () => {
    render(
      <ExerciseCard
        exercise={exercise}
        position={1}
        readOnly
        lastTime={null}
        onEditSet={() => undefined}
        onAddSet={() => undefined}
        onRemoveExercise={() => undefined}
      />,
    );
    expect(screen.queryByLabelText('Delete exercise')).toBeNull();
    expect(screen.queryByText(/Add weight and reps/)).toBeNull();
    expect(screen.queryByText(/Last time:/)).toBeNull();
  });

  it('uses half-kilogram units and 1-50 reps in set entry', () => {
    const onSave = vi.fn();
    render(
      <SetEntrySheet
        isOpen
        exerciseName="Flat Barbell Bench Press"
        setNumber={2}
        previousSetToday={exercise.sets[0]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    expect(screen.getByText('40 kg')).toBeTruthy();
    expect(screen.getAllByText('8').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith(40, 8);
  });

  it('renders delete for edit mode', () => {
    render(
      <SetEntrySheet
        isOpen
        exerciseName="Flat Barbell Bench Press"
        setNumber={1}
        editSet={exercise.sets[0]}
        onClose={() => undefined}
        onSave={() => undefined}
        onDelete={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('handles empty, loading, error and offline states', () => {
    const { rerender } = render(
      <DayWorkout
        workoutDate="2026-12-28"
        session={null}
        readOnly={false}
        loading
        onRetry={() => undefined}
        onAddExercise={() => undefined}
        onEditSet={() => undefined}
        onAddSet={() => undefined}
        onRemoveExercise={() => undefined}
      />,
    );
    expect(screen.getByLabelText('Loading workout')).toBeTruthy();

    rerender(
      <DayWorkout
        workoutDate="2026-12-28"
        session={null}
        readOnly={false}
        offline
        onRetry={() => undefined}
        onAddExercise={() => undefined}
        onEditSet={() => undefined}
        onAddSet={() => undefined}
        onRemoveExercise={() => undefined}
      />,
    );
    expect(screen.getByText(/Offline/)).toBeTruthy();
    expect(screen.getByText('No workout logged')).toBeTruthy();

    rerender(
      <DayWorkout
        workoutDate="2026-12-28"
        session={null}
        error="Could not load"
        onRetry={() => undefined}
        onAddExercise={() => undefined}
        onEditSet={() => undefined}
        onAddSet={() => undefined}
        onRemoveExercise={() => undefined}
      />,
    );
    expect(screen.getByText("Couldn't load this workout")).toBeTruthy();
  });

  it('refetches and shows a message on offline action drop', () => {
    const onRetry = vi.fn();
    const onRefetchDay = vi.fn();
    render(
      <DayWorkout
        workoutDate="2026-12-28"
        session={{ id: 'session-1', user_id: 'user-1', workout_date: '2026-12-28', notes: null, created_at: '', updated_at: '', exercises: [] }}
        onRetry={onRetry}
        onRefetchDay={onRefetchDay}
        onAddExercise={() => undefined}
        onEditSet={() => undefined}
        onAddSet={() => undefined}
        onRemoveExercise={() => undefined}
      />,
    );
    act(() => {
      window.dispatchEvent(new CustomEvent('lean-iqa-offline-action-dropped', {
        detail: { message: 'Set limit reached', workout_date: '2026-12-28' },
      }));
    });
    expect(screen.getByText('Set limit reached')).toBeTruthy();
    expect(onRefetchDay).toHaveBeenCalledWith('2026-12-28');
  });
});
