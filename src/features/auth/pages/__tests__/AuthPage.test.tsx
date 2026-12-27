// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const m = vi.hoisted(() => ({
  signInWithOtp: vi.fn(),
  signInWithOAuth: vi.fn(),
  signInAnonymously: vi.fn(),
  toast: vi.fn(),
  hapticsSuccess: vi.fn(),
}));

vi.mock('@/shared/utils/supabase', () => ({
  supabase: {
    auth: {
      signInWithOtp: m.signInWithOtp,
      signInWithOAuth: m.signInWithOAuth,
      signInAnonymously: m.signInAnonymously,
    },
  },
}));
vi.mock('@/shared/components/Toast', () => ({
  useToast: () => ({ toast: m.toast }),
}));
vi.mock('@/shared/utils/haptics', () => ({
  haptics: { success: m.hapticsSuccess },
}));
vi.mock('@marsidev/react-turnstile', () => ({
  Turnstile: () => null,
}));
vi.mock('@/shared/components/Logo', () => ({
  Logo: () => <div data-testid="logo" />,
}));

import { AuthPage } from '../AuthPage';

function renderPage(initialUrl = '/login') {
  return render(
    <MemoryRouter initialEntries={[initialUrl]}>
      <AuthPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  m.signInWithOtp.mockResolvedValue({ error: null });
  m.signInWithOAuth.mockResolvedValue({ error: null });
});
afterEach(cleanup);

describe('AuthPage', () => {
  it('renders the sign-in heading and Google button', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: /sign in/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /continue with google/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();
  });

  it('Google button triggers OAuth sign-in', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /continue with google/i }));
    expect(m.signInWithOAuth).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'google' }),
    );
  });

  it('email submit calls signInWithOtp with the entered email', () => {
    renderPage();
    const input = screen.getByLabelText(/email address/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'test@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /continue with email/i }));
    expect(m.signInWithOtp).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'test@example.com' }),
    );
  });

  it('shows error banner when error_code is in the URL', () => {
    renderPage('/login?error_code=email_exists');
    expect(screen.getByRole('alert')).toHaveTextContent(/already registered/i);
  });

  it('guest button is disabled until Turnstile token is set', () => {
    renderPage();
    const guestBtn = screen.getByRole('button', { name: /continue as guest/i });
    expect(guestBtn).toBeDisabled();
  });
});