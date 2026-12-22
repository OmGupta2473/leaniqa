// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const m = vi.hoisted(() => ({
  hapticsTap: vi.fn(),
  preloadRoute: vi.fn(),
  openMock: vi.fn(),
}));

vi.mock('@/shared/utils/haptics', () => ({ haptics: { tap: m.hapticsTap } }));
vi.mock('@/router/preload', () => ({ preloadRoute: m.preloadRoute }));
vi.mock('@/shared/hooks/useHasCompletedOnboarding', () => ({
  useHasCompletedOnboarding: () => ({ hasCompletedOnboarding: true }),
}));
vi.mock('@/shared/utils/perfDebug', () => ({
  PerfProfiler: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/shared/contexts/MealLogLauncherProvider', () => ({
  useMealLogLauncher: () => ({ open: m.openMock, isOpen: false }),
}));

import { BottomNav } from './BottomNav';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <BottomNav />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => cleanup());

describe('BottomNav', () => {
  it('shows Dashboard, Meals, Gym, Reports tabs', () => {
    renderAt('/dashboard');
    expect(screen.getByLabelText('Dashboard')).toBeInTheDocument();
    expect(screen.getByLabelText('Meals')).toBeInTheDocument();
    expect(screen.getByLabelText('Gym')).toBeInTheDocument();
    expect(screen.getByLabelText('Reports')).toBeInTheDocument();
    expect(screen.queryByLabelText('Progress')).not.toBeInTheDocument();
  });

  it('Meals tab links to /meals', () => {
    renderAt('/dashboard');
    expect(screen.getByLabelText('Meals')).toHaveAttribute('href', '/meals');
  });

  it('+ opens the meal sheet and does not navigate', () => {
    renderAt('/dashboard');
    const plus = screen.getByLabelText('Log meal');
    expect(plus.tagName).toBe('BUTTON');
    expect(plus).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(plus);
    expect(m.openMock).toHaveBeenCalledTimes(1);
  });
});
