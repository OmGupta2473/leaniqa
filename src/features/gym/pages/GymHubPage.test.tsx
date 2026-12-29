// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkoutSession } from '@/features/workouts/types';

const m = vi.hoisted(() => ({
  owned: vi.fn(),
  state: vi.fn(),
  canJoin: vi.fn(),
  getWorkoutWeek: vi.fn(),
}));

vi.mock('../services/gymService', () => ({
  gymService: { owned: m.owned, state: m.state, canJoin: m.canJoin },
}));

vi.mock('@/features/workouts/services/workoutService', () => ({
  workoutService: { getWorkoutWeek: m.getWorkoutWeek },
}));

import { GymHubPage } from './GymHubPage';

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <GymHubPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  m.owned.mockReset();
  m.state.mockReset();
  m.canJoin.mockReset();
  m.getWorkoutWeek.mockReset();
  m.owned.mockResolvedValue({ ok: true, data: [] });
  m.state.mockResolvedValue({ ok: true, data: [] });
  m.canJoin.mockResolvedValue({ ok: true, data: false });
  m.getWorkoutWeek.mockResolvedValue([]);
});

afterEach(() => cleanup());

describe('GymHubPage — Workout hero', () => {
  it('renders the hero at the top for every user state', async () => {
    renderPage();
    expect(
      await screen.findByRole('heading', { name: 'Track Workout Progress' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /open workouts/i }),
    ).toHaveAttribute('href', '/gym/workouts');
  });

  it('shows the empty status when no workout logged today', async () => {
    renderPage();
    expect(await screen.findByText('No workout logged today.')).toBeTruthy();
  });

  it('shows counts when a workout is logged today', async () => {
    m.getWorkoutWeek.mockResolvedValue([
      {
        id: 'session-1', user_id: 'u1', workout_date: new Date().toISOString().slice(0, 10),
        notes: null, created_at: '', updated_at: '',
        exercises: [
          {
            id: 'we-1', session_id: 'session-1', user_id: 'u1', exercise_id: 'ex-1',
            position: 1, created_at: '',
            exercise: {
              id: 'ex-1', slug: 's', name: 'S', muscle: 'quads', muscle_group: 'legs',
              secondary_muscles: [], equipment: 'barbell', is_unilateral: false,
              aliases: [], created_by: null, created_at: '',
            },
            sets: [
              { id: 's1', workout_exercise_id: 'we-1', user_id: 'u1', set_number: 1, weight_kg: 40, reps: 5, client_token: null, created_at: '', updated_at: '' },
              { id: 's2', workout_exercise_id: 'we-1', user_id: 'u1', set_number: 2, weight_kg: 50, reps: 5, client_token: null, created_at: '', updated_at: '' },
            ],
          },
        ],
      } satisfies WorkoutSession,
    ]);
    renderPage();
    expect(await screen.findByText(/1 exercise · 2 sets logged today/)).toBeTruthy();
  });

  it('renders exactly one /workouts link (the hero CTA) — no duplicate entries', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Track Workout Progress' });
    await waitFor(() => expect(m.owned).toHaveBeenCalled());
    await waitFor(() => expect(m.state).toHaveBeenCalled());
    const workoutLinks = screen
      .getAllByRole('link')
      .filter((el) => el.getAttribute('href') === '/gym/workouts');
    expect(workoutLinks).toHaveLength(1);
  });
});