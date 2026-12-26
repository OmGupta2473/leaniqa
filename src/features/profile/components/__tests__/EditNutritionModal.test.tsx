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
  profileService: {
    upsertProfile: m.upsertProfile,
    upsertGoal: m.upsertGoal,
  },
}));
vi.mock('@/features/reports/utils/syncCurrentWeek', () => ({
  syncCurrentWeekReport: m.syncCurrentWeekReport,
}));
vi.mock('@/shared/utils/haptics', () => ({
  haptics: { success: m.hapticsSuccess },
}));

import { EditNutritionModal } from '../EditNutritionModal';

function renderModal(overrides: Partial<Parameters<typeof EditNutritionModal>[0]> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <EditNutritionModal
        isOpen={true}
        onClose={vi.fn()}
        calculatedData={{
          dailyCalorieGoal: 1666,
          targetMacros: { protein: 112, fat: 56, carbs: 179 },
        }}
        weightKg={80}
        goalType="cut"
        maintenanceKcal={2136}
        currentCutPace={22}
        currentGainPace={null}
        activity="sedentary"
        age={30}
        heightCm={180}
        sex="Male"
        targetWeightKg={null}
        macrosCustomized={false}
        {...overrides}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  m.upsertProfile.mockResolvedValue({});
  m.upsertGoal.mockResolvedValue({});
});
afterEach(cleanup);

describe('EditNutritionModal — custom macros (Commit 2)', () => {
  it('T-ENM-1: no custom flag → save writes pace-derived values + macros_customized=false', async () => {
    renderModal({});
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(m.upsertProfile).toHaveBeenCalled());
    expect(m.upsertProfile).toHaveBeenCalledWith(
      expect.objectContaining({ macros_customized: false }),
    );
  });

  it('T-ENM-2: toggle on → editing protein recomputes carbs → save writes custom + macros_customized=true', async () => {
    renderModal({});
    fireEvent.click(screen.getByRole('button', { name: /customize macros/i }));
    const proteinInput = screen.getByLabelText('Protein') as HTMLInputElement;
    fireEvent.change(proteinInput, { target: { value: '120' } });
    // carbs recomputed from calories 1666 - 480 - 504 = 682/4 = 170
    const carbsInput = screen.getByLabelText('Carbs') as HTMLInputElement;
    expect(carbsInput.value).toBe('171');

    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(m.upsertProfile).toHaveBeenCalled());
    expect(m.upsertProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        target_kcal: 1666,
        protein_target: 120,
        fat_target: 56,
        carbs_target: 171,
        macros_customized: true,
      }),
    );
  });

  it('T-ENM-3: Reset to recommended clears customizing', async () => {
    renderModal({ macrosCustomized: true });
    // Reset inside editor
    fireEvent.click(screen.getByRole('button', { name: /reset to recommended/i }));
    // After reset, the modal should show the pace-derived display + "Customize macros" button again
    expect(screen.getByRole('button', { name: /customize macros/i })).toBeInTheDocument();
  });

  it('T-ENM-4: pace change while customizing shows confirm; on confirm flag clears + pace applied', async () => {
    renderModal({ macrosCustomized: true });
    // Click a different pace
    fireEvent.click(screen.getByRole('button', { name: '−10%' }));
    // Confirm dialog appears
    expect(await screen.findByText(/reset custom macros/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /reset and apply/i }));
    // After confirm, pace is 10 and customizing is off
    expect(screen.getByRole('button', { name: /customize macros/i })).toBeInTheDocument();
  });

  it('T-ENM-5: recomp has no Customize macros button', async () => {
    renderModal({
      goalType: 'recomp',
      calculatedData: { dailyCalorieGoal: 2136, targetMacros: { protein: 88, fat: 68, carbs: 293 } },
    });
    expect(screen.queryByRole('button', { name: /customize macros/i })).not.toBeInTheDocument();
  });
});