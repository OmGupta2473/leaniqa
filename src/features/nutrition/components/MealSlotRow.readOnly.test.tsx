// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { MealSlotRow } from './MealSlotRow';

vi.mock('@/shared/components/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

describe('MealSlotRow gym-owner read-only mode', () => {
  it('renders no edit/delete controls and does not invoke write callbacks', () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const onDropMeal = vi.fn();
    const meal = {
      id: 'meal-1', meal_text: 'Oats and fruit', calories: 350,
      protein: 18, fat: 9, carbs: 48, meal_time: '2026-12-22T04:00:00Z',
    };

    render(
      <MealSlotRow
        readOnly
        slot="breakfast"
        icon={<span aria-hidden="true">B</span>}
        label="Breakfast"
        timeRange="6 am – 12 pm"
        meals={[meal]}
        onEdit={onEdit}
        onDelete={onDelete}
        onDropMeal={onDropMeal}
      />,
    );

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Breakfast'));
    const mealText = screen.getByText('Oats and fruit');
    expect(mealText.closest('button')).toBeNull();
    fireEvent.click(mealText);
    fireEvent.dragStart(mealText, { dataTransfer: { setData: vi.fn(), effectAllowed: '' } });
    fireEvent.drop(mealText, { dataTransfer: { getData: vi.fn(() => 'meal-1') } });

    expect(onEdit).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
    expect(onDropMeal).not.toHaveBeenCalled();
  });
});
