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
  it('exposes Gym and the existing menu items, without a separate Workouts entry', () => {
    renderAt('/dashboard');
    expect(screen.getByLabelText('Gym')).toHaveAttribute('href', '/gym');
    expect(screen.queryByLabelText('Workouts')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Dashboard')).toHaveAttribute('href', '/dashboard');
    expect(screen.getByLabelText('Meals')).toHaveAttribute('href', '/meals');
    expect(screen.getByLabelText('Reports')).toHaveAttribute('href', '/reports');
  });

  it('marks Gym active on nested gym routes', () => {
    renderAt('/gym/abc-123');
    expect(screen.getByLabelText('Gym')).toHaveAttribute('aria-current', 'page');
  });

  it('marks Gym active on /gym/workouts (Workouts is part of Gym)', () => {
    renderAt('/gym/workouts');
    expect(screen.getByLabelText('Gym')).toHaveAttribute('aria-current', 'page');
  });
});