// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const m = vi.hoisted(() => ({
  hapticsTap: vi.fn(),
  preloadRoute: vi.fn(),
  scrollTo: vi.fn(),
}));

vi.mock('@/shared/utils/haptics', () => ({
  haptics: { tap: m.hapticsTap },
}));

vi.mock('@/router/preload', () => ({
  preloadRoute: m.preloadRoute,
}));

vi.mock('@/shared/hooks/useHasCompletedOnboarding', () => ({
  useHasCompletedOnboarding: () => ({ hasCompletedOnboarding: true }),
}));

vi.mock('@/shared/utils/perfDebug', () => ({
  PerfProfiler: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { BottomNav } from './BottomNav';
import { useAppStore } from '@/app/store';
import { useChatStore } from '@/app/store';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <BottomNav />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  m.scrollTo.mockReset();
  useAppStore.setState({ activeModal: null });
  useChatStore.setState({ chatHistory: [], userId: null, dateKey: null });
  // jsdom's window.scrollTo is a no-op stub by default.
  window.scrollTo = m.scrollTo as unknown as typeof window.scrollTo;
});

afterEach(() => {
  cleanup();
});

describe('BottomNav — nav + behaviour', () => {
  it('scrolls to top and does NOT open the chat modal when already on /meals', () => {
    renderAt('/meals');
    const plus = screen.getByLabelText('Log meal');
    fireEvent.click(plus);
    expect(m.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    expect(useAppStore.getState().activeModal).toBeNull();
    expect(useChatStore.getState().chatHistory).toHaveLength(0);
  });

  it('fires haptics.tap() on nav + press', () => {
    renderAt('/dashboard');
    const plus = screen.getByLabelText('Log meal');
    fireEvent.click(plus);
    expect(m.hapticsTap).toHaveBeenCalledTimes(1);
  });

  it('does NOT scroll when navigating from a different route (NavLink will route)', () => {
    renderAt('/dashboard');
    const plus = screen.getByLabelText('Log meal');
    fireEvent.click(plus);
    // scrollTo is only for the already-on-/meals case.
    expect(m.scrollTo).not.toHaveBeenCalled();
    // Never touches modal state regardless of route.
    expect(useAppStore.getState().activeModal).toBeNull();
  });
});