// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  getMemberDetail: vi.fn(),
  getMemberWorkouts: vi.fn(),
}));

vi.mock('../services/gymOwnerService', () => ({
  gymOwnerService: { getMemberDetail: m.getMemberDetail },
}));
vi.mock('@/features/workouts/services/workoutService', () => ({
  workoutService: { getMemberWorkouts: m.getMemberWorkouts },
}));

import { GymOwnerWorkoutMirrorPage } from './GymOwnerWorkoutMirrorPage';

function renderPage(path = '/gym/g1/member/m1/workouts') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/gym/:gymId/member/:memberId/workouts"
            element={<GymOwnerWorkoutMirrorPage />}
          />
          <Route path="/gym/:gymId" element={<div>console</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  m.getMemberDetail.mockReset();
  m.getMemberWorkouts.mockReset();
  m.getMemberWorkouts.mockResolvedValue({ ok: true, data: [] });
});

afterEach(() => cleanup());

describe('GymOwnerWorkoutMirrorPage', () => {
  it('shows header + view-only badge for a consented, active member', async () => {
    m.getMemberDetail.mockResolvedValue({
      ok: true,
      data: {
        userId: 'm1',
        name: 'Om Gupta',
        shareName: true,
        redeemedAt: new Date().toISOString(),
        membershipUntil: new Date(Date.now() + 86_400_000).toISOString(),
        shareMealData: true,
        shareWorkouts: true,
        consentGrantedAt: null,
        consentRevokedAt: null,
        isActive: true,
        hasMealAccess: true,
      },
    });
    renderPage();
    expect(
      await screen.findByRole('heading', { name: /Viewing Om Gupta/i }),
    ).toBeTruthy();
    expect(screen.getByText('View only')).toBeTruthy();
    await waitFor(() => expect(m.getMemberWorkouts).toHaveBeenCalled());
  });

  it('locked copy for not-shared; does not call the workouts RPC', async () => {
    m.getMemberDetail.mockResolvedValue({
      ok: true,
      data: {
        userId: 'm1',
        name: 'Om Gupta',
        shareName: true,
        redeemedAt: new Date().toISOString(),
        membershipUntil: new Date(Date.now() + 86_400_000).toISOString(),
        shareMealData: true,
        shareWorkouts: false,
        consentGrantedAt: null,
        consentRevokedAt: null,
        isActive: true,
        hasMealAccess: true,
      },
    });
    renderPage();
    expect(
      await screen.findByText(/hasn’t shared workout progress with your gym/i),
    ).toBeTruthy();
    expect(m.getMemberWorkouts).not.toHaveBeenCalled();
  });

  it('locked copy for plan inactive; does not call the workouts RPC', async () => {
    m.getMemberDetail.mockResolvedValue({
      ok: true,
      data: {
        userId: 'm1',
        name: 'Om Gupta',
        shareName: true,
        redeemedAt: new Date().toISOString(),
        membershipUntil: new Date(Date.now() - 86_400_000).toISOString(),
        shareMealData: true,
        shareWorkouts: true,
        consentGrantedAt: null,
        consentRevokedAt: null,
        isActive: false,
        hasMealAccess: false,
      },
    });
    renderPage();
    expect(
      await screen.findByText(/plan is inactive/i),
    ).toBeTruthy();
    expect(m.getMemberWorkouts).not.toHaveBeenCalled();
  });

  // Defensive: if get_gym_member_detail says share_workouts=true but
  // get_member_workouts refuses with 'member_not_sharing' (server-side
  // lock, e.g. consent revoked between the two calls), the page must
  // still render the locked copy — not the unlocked shell.
  it('falls back to locked copy when get_member_workouts returns member_not_sharing', async () => {
    m.getMemberDetail.mockResolvedValue({
      ok: true,
      data: {
        userId: 'm1',
        name: 'Om Gupta',
        shareName: true,
        redeemedAt: new Date().toISOString(),
        membershipUntil: new Date(Date.now() + 86_400_000).toISOString(),
        shareMealData: true,
        shareWorkouts: true,
        consentGrantedAt: null,
        consentRevokedAt: null,
        isActive: true,
        hasMealAccess: true,
      },
    });
    m.getMemberWorkouts.mockResolvedValueOnce({
      ok: false,
      errorCode: 'member_not_sharing',
      message: 'Member has not shared workouts.',
    });
    renderPage();
    // Substring matcher — avoids the U+2019 apostrophe entirely so the
    // test is immune to copy/paste mojibake. The message text is unique to
    // the locked state, so this is unambiguous.
    expect(
      await screen.findByText(/shared workout progress with your gym/i),
    ).toBeTruthy();
  });
});