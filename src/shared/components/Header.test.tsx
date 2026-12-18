// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const m = vi.hoisted(() => ({
  hapticsTap: vi.fn(),
}));

vi.mock('@/shared/utils/haptics', () => ({ haptics: { tap: m.hapticsTap } }));
vi.mock('@/shared/utils/perfDebug', () => ({ PerfProfiler: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/shared/utils/utils', () => ({ useNetworkStatus: () => ({ isOnline: true }) }));
vi.mock('@/features/auth/services/authService', () => ({ authService: { logout: vi.fn() } }));
vi.mock('@/shared/hooks/useHasCompletedOnboarding', () => ({ useHasCompletedOnboarding: () => ({ profile: { name: 'Test' }, hasCompletedOnboarding: true }) }));
vi.mock('@/features/awards/store/awardStore', () => ({ useAwardStore: () => false }));
vi.mock('@/shared/utils/supabase', () => ({ 
  supabase: { 
    auth: { 
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }) 
    } 
  } 
}));
vi.mock('@/shared/components/Logo', () => ({ Logo: () => <div data-testid="logo" /> }));

import { Header } from './Header';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Header />
    </MemoryRouter>
  );
}

afterEach(() => cleanup());

describe('Header', () => {
  it('renders Progress link before Trophy link', () => {
    renderAt('/dashboard');
    const progress = screen.getByTitle('Progress');
    const trophy = screen.getByTitle('Awards Hall');
    
    expect(progress).toBeInTheDocument();
    expect(trophy).toBeInTheDocument();
    
    // Verify order (Progress comes before Trophy in the DOM)
    expect(progress.compareDocumentPosition(trophy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('highlights Progress when on /progress', () => {
    renderAt('/progress');
    const progressIcon = screen.getByTitle('Progress').querySelector('svg');
    expect(progressIcon).toHaveClass('text-[#D4FF00]');
  });
});