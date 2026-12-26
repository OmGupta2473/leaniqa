// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const m = vi.hoisted(() => ({
  upsertProfile: vi.fn(),
  upsertGoal: vi.fn(),
  syncCurrentWeekReport: vi.fn(),
  hapticsSuccess: vi.fn(),
}));

vi.mock('@/features/profile/services/profileService', () => ({
  profileService: { upsertProfile: m.upsertProfile, upsertGoal: m.upsertGoal },
}));
vi.mock('@/features/reports/utils/syncCurrentWeek', () => ({
  syncCurrentWeekReport: m.syncCurrentWeekReport,
}));
vi.mock('@/shared/utils/haptics', () => ({
  haptics: { success: m.hapticsSuccess },
}));

import { EditProfileModal } from '../EditProfileModal';

// jsdom lacks Element.prototype.scrollTo; ScalePicker's useEffect setTimeout
// calls it → uncaught error. Polyfill before any render.
if (typeof Element !== 'undefined' && typeof (Element.prototype as unknown as { scrollTo?: unknown }).scrollTo !== 'function') {
  (Element.prototype as unknown as { scrollTo: () => void }).scrollTo = () => {};
}

const BASE_PROFILE = {
  name: 'Test', age: 30, gender: 'Male', height: 180, weight: 80,
  activity_level: 'Moderate', maintenance_kcal: 2759,
  protein_target: 112, fat_target: 56, carbs_target: 179, target_kcal: 2152,
  dietary_preference: 'veg',
};

const BASE_GOAL = { goal_type: 'cut', cut_pace: 22 };

function renderModal(profile: any, goal: any = BASE_GOAL) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <EditProfileModal isOpen={true} onClose={vi.fn()} profileData={profile} goalData={goal} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  m.upsertProfile.mockResolvedValue({});
  m.upsertGoal.mockResolvedValue({});
});
afterEach(cleanup);

describe('EditProfileModal — macros_customized respect (Commit 2)', () => {
  it('T-EPM-1: macros_customized=true → save does not touch protein/fat/carbs/target_kcal', async () => {
    renderModal({ ...BASE_PROFILE, macros_customized: true, protein_target: 120, fat_target: 50, carbs_target: 200, target_kcal: 1700 });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(m.upsertProfile).toHaveBeenCalled());
    const payload = m.upsertProfile.mock.calls[0][0];
    expect(payload.protein_target).toBeUndefined();
    expect(payload.fat_target).toBeUndefined();
    expect(payload.carbs_target).toBeUndefined();
    expect(payload.target_kcal).toBeUndefined();
    // Body stats still update
    expect(payload.age).toBe(30);
    expect(payload.weight).toBe(80);
    expect(payload.maintenance_kcal).toBeDefined();
  });

  it('T-EPM-2: macros_customized=true → goal upsert only updates deficit_kcal', async () => {
    renderModal({ ...BASE_PROFILE, macros_customized: true, target_kcal: 1700 });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(m.upsertGoal).toHaveBeenCalled());
    const goalPayload = m.upsertGoal.mock.calls[0][0];
    expect(goalPayload.cut_pace).toBeUndefined();
    expect(typeof goalPayload.deficit_kcal).toBe('number');
  });

  it('T-EPM-3: macros_customized=false → save writes protein/fat/carbs + target_kcal', async () => {
    renderModal({ ...BASE_PROFILE, macros_customized: false });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(m.upsertProfile).toHaveBeenCalled());
    const payload = m.upsertProfile.mock.calls[0][0];
    expect(payload.protein_target).toBeDefined();
    expect(payload.fat_target).toBeDefined();
    expect(payload.carbs_target).toBeDefined();
    expect(payload.target_kcal).toBeDefined();
  });
});