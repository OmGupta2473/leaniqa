// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const m = vi.hoisted(() => ({
  preloadRoute: vi.fn(),
  logout: vi.fn(),
}));

vi.mock('@/router/preload', () => ({ preloadRoute: m.preloadRoute }));
vi.mock('@/features/auth/services/authService', () => ({
  authService: { logout: m.logout },
}));
vi.mock('@/shared/hooks/useHasCompletedOnboarding', () => ({
  useHasCompletedOnboarding: () => ({ hasCompletedOnboarding: true }),
}));

import { Sidebar } from './Sidebar';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Sidebar />
    </MemoryRouter>,
  );
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => cleanup());

describe('Sidebar', () => {
  it('exposes Gym and Workouts entries alongside the existing menu items', () => {
    renderAt('/dashboard');
    expect(screen.getByLabelText('Gym')).toHaveAttribute('href', '/gym');
    expect(screen.getByLabelText('Workouts')).toHaveAttribute('href', '/workouts');
    // Sanity: the pre-existing items still render.
    expect(screen.getByLabelText('Dashboard')).toHaveAttribute('href', '/dashboard');
    expect(screen.getByLabelText('Meals')).toHaveAttribute('href', '/meals');
    expect(screen.getByLabelText('Reports')).toHaveAttribute('href', '/reports');
  });

  it('marks Gym active on nested gym routes', () => {
    renderAt('/gym/abc-123');
    expect(screen.getByLabelText('Gym')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByLabelText('Workouts')).not.toHaveAttribute('aria-current', 'page');
  });

  it('marks Workouts active on nested workout routes', () => {
    renderAt('/workouts/2026-12-28');
    expect(screen.getByLabelText('Workouts')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByLabelText('Gym')).not.toHaveAttribute('aria-current', 'page');
  });

  it('does not mark Workouts active while on /gym', () => {
    renderAt('/gym');
    expect(screen.getByLabelText('Workouts')).not.toHaveAttribute('aria-current', 'page');
    expect(screen.getByLabelText('Gym')).toHaveAttribute('aria-current', 'page');
  });
});