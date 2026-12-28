// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddExerciseSheet } from './AddExerciseSheet';
import { FilterChips } from './FilterChips';
import { ExerciseRow } from './ExerciseRow';
import type { WorkoutExerciseDefinition } from '../types';

const exercise: WorkoutExerciseDefinition = {
  id: 'exercise-1',
  slug: 'flat-barbell-bench-press',
  name: 'Flat Barbell Bench Press',
  muscle: 'mid_chest',
  muscle_group: 'chest',
  secondary_muscles: ['upper_chest', 'front_delts', 'triceps'],
  equipment: 'barbell',
  is_unilateral: false,
  aliases: ['Bench Press'],
  created_by: null,
  created_at: '',
};

afterEach(() => cleanup());

describe('C3 exercise sheet', () => {
  it('renders reference-style search, chips and exercise rows', () => {
    render(
      <AddExerciseSheet
        isOpen
        exercises={[exercise]}
        onClose={() => undefined}
        onAdd={() => undefined}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Add exercises' })).toBeTruthy();
    expect(screen.getByPlaceholderText('Search exercise, muscle or equipment')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Chest' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Barbell' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Flat Barbell Bench Press/ })).toBeTruthy();
  });

  it('filters by muscle and equipment', () => {
    const onMuscle = vi.fn();
    const onEquipment = vi.fn();
    render(
      <FilterChips
        muscleGroup="all"
        equipment="any"
        onMuscleGroupChange={onMuscle}
        onEquipmentChange={onEquipment}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Chest' }));
    fireEvent.click(screen.getByRole('button', { name: 'Barbell' }));
    expect(onMuscle).toHaveBeenCalledWith('chest');
    expect(onEquipment).toHaveBeenCalledWith('barbell');
  });

  it('shows Chest - Barbell copy and closes by adding a row', () => {
    const onSelect = vi.fn();
    render(<ExerciseRow exercise={exercise} onSelect={onSelect} />);
    const row = screen.getByRole('button', { name: /Flat Barbell Bench Press/ });
    expect(row.textContent).toContain('Chest - Barbell');
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith(exercise);
  });

  it('closes and dispatches duplicate for an existing exercise', () => {
    const onClose = vi.fn();
    const onAdd = vi.fn();
    const duplicateListener = vi.fn();
    window.addEventListener('lean-iqa-workout-duplicate', duplicateListener);

    render(
      <AddExerciseSheet
        isOpen
        exercises={[exercise]}
        existingExerciseIds={[exercise.id]}
        onClose={onClose}
        onAdd={onAdd}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: /Flat Barbell Bench Press/ }),
    );

    expect(onClose).toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
    expect(duplicateListener).toHaveBeenCalled();
    window.removeEventListener('lean-iqa-workout-duplicate', duplicateListener);
  });

  it('shows loading and empty states', () => {
    const loading = render(
      <AddExerciseSheet
        isOpen
        exercises={[]}
        loading
        onClose={() => undefined}
        onAdd={() => undefined}
      />,
    );
    expect(screen.getByLabelText('Loading exercise library')).toBeTruthy();
    loading.unmount();

    render(
      <AddExerciseSheet
        isOpen
        exercises={[]}
        onClose={() => undefined}
        onAdd={() => undefined}
      />,
    );
    expect(screen.getByText('No exercises match')).toBeTruthy();
  });
});
