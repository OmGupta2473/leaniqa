// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// jsdom does not implement window.matchMedia. Several components
// (ConfirmSheet from @/features/gym/components/ui, and any responsive
// hooks keyed on media queries) call matchMedia on mount. Stub it here so
// the /meals/log page can mount in tests without touching production code.
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},     // legacy Safari
      removeListener: () => {},  // legacy Safari
      dispatchEvent: () => false,
    }),
  });
}
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

// ═══════════════════════════════════════════════════════════════════════════
// Hoisted mocks — same as before
// ═══════════════════════════════════════════════════════════════════════════
const m = vi.hoisted(() => ({
  invoke: vi.fn(),
  getSession: vi.fn(),
  refreshSession: vi.fn(),
  getUserId: vi.fn(),
  toast: vi.fn(),
  refetchCredits: vi.fn(),
  creditsOverride: { value: { used: 0, limit: 25, remaining: 25 } },
}));

vi.mock('@/shared/utils/supabase', () => ({ supabase: { auth: { getSession: m.getSession, refreshSession: m.refreshSession }, functions: { invoke: m.invoke }, from: vi.fn() } }));
vi.mock('@/features/auth/services/authService', () => ({ authService: { getUserId: m.getUserId } }));
vi.mock('@/router/useAuthSession', () => ({ useAuthSession: () => ({ session: { user: { id: 'test-user', is_anonymous: false } }, loading: false }) }));
vi.mock('@/shared/hooks/useCalculatedProfile', () => ({ useCalculatedProfile: () => ({ profileData: { name: 'Test', age: 30, weightKg: 80, targetWeightKg: 75, currentBodyFatPct: 20, targetBodyFatPct: 15, dailyCalorieGoal: 2000, targetMacros: { protein: 150, fat: 60, carbs: 200 }, proteinMid: 150, dietaryPreference: 'veg' }, profile: null, goal: null, hasCompletedOnboarding: true, isLoading: false }) }));
vi.mock('@/features/nutrition/hooks/useAiCredits', () => ({ useAiCredits: () => ({ credits: m.creditsOverride.value, isLoading: false, refetch: m.refetchCredits }) }));
vi.mock('@/features/nutrition/hooks/useDailyNutrition', () => ({ useDailyNutrition: () => ({ meals: [], isMealsLoading: false, isMealsError: false, refetchMeals: vi.fn(), isProfileLoading: false, proteinTarget: 150, dailyTargetKcal: 2000, fatTarget: 60, carbsTarget: 200, eatenKcal: 0, eatenProtein: 0, eatenFat: 0, eatenCarbs: 0, remainingKcal: 2000, remainingProtein: 150, remaining: { calories: 2000, protein: 150, fat: 60, carbs: 200 }, calPct: 0, proPct: 0, fatPct: 0, carbPct: 0, completionScore: 0, isOnline: true }) }));
vi.mock('@/shared/hooks/useNetworkConnectivity', () => ({ useNetworkConnectivity: () => true }));
vi.mock('@/shared/hooks/useVisualViewport', () => ({ useVisualViewport: () => 0, useKeyboardOpen: () => false }));
vi.mock('@/shared/components/Toast', () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock('@/features/nutrition/utils/mealSync', () => ({ onMealSaved: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/features/profile/services/profileService', () => ({ profileService: { getProfile: vi.fn().mockResolvedValue({ id: 'test-user', dietary_preference: 'veg' }), getGoal: vi.fn().mockResolvedValue({ goal_type: 'cut' }) } }));
vi.mock('@/features/reports/services/complianceService', () => ({ complianceService: { recalculateDayScore: vi.fn(), updateTodayScore: vi.fn() } }));
vi.mock('@/features/reports/services/reportService', () => ({ reportService: { getDailyMetrics: vi.fn().mockResolvedValue([]) } }));
vi.mock('@/features/pricing/hooks/useEntitlements', () => ({ useEntitlements: () => ({ plan: 'premium', entitlements: { aiParsesPerDay: 25, historyDays: null, weeklyReports: 'full', macroBalance: true, coachSummary: 'full', exports: true, projections: 'advanced' } }) }));
vi.mock('@/features/nutrition/services/mealService', () => ({ mealService: { addMeal: vi.fn().mockResolvedValue({ id: 'meal-1' }), getFirstMealDate: vi.fn().mockResolvedValue(null), deleteMeal: vi.fn(), updateMeal: vi.fn() } }));
vi.mock('@/features/nutrition/services/chatService', () => ({ fetchTodayMessages: vi.fn().mockResolvedValue([]), saveMessage: vi.fn().mockResolvedValue(undefined) }));

import { MealLoggerPage } from '../MealLoggerPage';
import { MealLogPage } from '../MealLogPage';
import { MealLogLauncherProvider } from '@/shared/contexts/MealLogLauncherProvider';
import { useNutritionStore } from '@/features/nutrition/store/nutritionStore';
import { useChatStore } from '@/app/store/chatStore';
import { mealService } from '@/features/nutrition/services/mealService';

// ═══════════════════════════════════════════════════════════════════════════
// Router helpers
// ═══════════════════════════════════════════════════════════════════════════
function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

// Renders the launcher at /meals (the old page) with a probe route at
// /meals/log so we can assert that "Type meal" navigates there. Provider stays
// mounted across the route change — matches the AppLayout behaviour.
function renderLauncherWithProbe() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/meals']}>
        <MealLogLauncherProvider>
          <Routes>
            <Route path="/meals" element={<MealLoggerPage />} />
            <Route path="/meals/log" element={<LocationProbe />} />
          </Routes>
        </MealLogLauncherProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// Renders the /meals/log route directly (MealLogPage). Used for all
// parse / confirm / refund / credits / KB-auto-log tests.
function renderLogPage(dateStr = '2026-12-26') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/meals/log?date=${dateStr}`]}>
        <Routes>
          <Route path="/meals/log" element={<MealLogPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// Composer interaction helper
// ═══════════════════════════════════════════════════════════════════════════
// MealComposer.tsx: textarea has aria-label="Meal description"; Enter sends
// (desktop, no Shift). If Enter ever doesn't fire (e.g. slotSelected flips
// false, or the composer becomes touch-style), fall back to the Send button
// which has aria-label="Send meal description".
async function typeAndSendMeal(text: string) {
  const input = (await screen.findByLabelText('Meal description')) as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
  // If the textarea still has the text after a tick, the Enter send was
  // blocked (e.g. slotSelected false) — click the Send button instead.
  await new Promise((r) => setTimeout(r, 0));
  if (input.value === text) {
    const sendBtn = screen.getByRole('button', { name: /send meal description/i });
    fireEvent.click(sendBtn);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  m.getSession.mockResolvedValue({ data: { session: { access_token: 'tok', user: { id: 'test-user' } } }, error: null });
  m.getUserId.mockResolvedValue('test-user');
  m.creditsOverride.value = { used: 0, limit: 25, remaining: 25 };
  useNutritionStore.setState({ searchText: '', aiParsingLoading: false, aiStatus: 'online', selectedMealSlot: 'lunch' });
  useChatStore.setState({ chatHistory: [], userId: null, dateKey: null });
});

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

// ═══════════════════════════════════════════════════════════════════════════
// Tests
// ═══════════════════════════════════════════════════════════════════════════
describe('MealLoggerPage — 5.1.6', () => {
  it('T-5.1.6-0: tapping "Type meal" navigates to /meals/log with a date param', async () => {
    renderLauncherWithProbe();
    fireEvent.click(screen.getByLabelText('Log a meal'));
    await waitFor(() => expect(screen.getByText('Choose how you want to log')).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText(/Type meal/));
    await waitFor(() => {
      const loc = screen.getByTestId('location').textContent ?? '';
      expect(loc).toMatch(/^\/meals\/log\?date=\d{4}-\d{2}-\d{2}$/);
    });
  });

  it('T-5.1.6-1: v2 partial resolution falls through to parse-meal; no auto-retry', async () => {
    m.invoke.mockImplementation((name: string) => {
      if (name === 'resolve-meal-v2') return Promise.resolve({ data: { items: [{ food_id: 1, canonical_name: 'roti', input_term: 'roti', grams: 80, kcal: 238, protein: 8.8, fat: 4, carbs: 40.8, fiber: 3.9, unit: null, quantity: 2, weight_basis: 'unknown', quantity_source: 'user_provided', oil_review_needed: false }], unresolved_items: [{ input_term: 'sabzi', quantity: 1, unit: null }], totals: { kcal: 238, protein: 8.8, fat: 4, carbs: 40.8, fiber: 3.9 }, meal_confidence: 0.5, needs_confirmation: true, layers_used: ['exact', 'ambiguous'], source: 'v2_kb_primary' }, error: null });
      if (name === 'parse-meal') return Promise.resolve({ data: { calories: 300, protein: 15, fat: 8, carbs: 40, confidence: 50, foods_detected: ['roti', 'sabzi'], source: 'llm', request_id: 'req-1', unresolved_items: [{ input_term: 'sabzi' }] }, error: null });
      return Promise.resolve({ data: null, error: { message: `unexpected invoke(${name})` } });
    });
    renderLogPage();
    await typeAndSendMeal('2 roti and sabzi');
    await waitFor(() => { expect(m.invoke).toHaveBeenCalledWith('resolve-meal-v2', expect.anything()); expect(m.invoke).toHaveBeenCalledWith('parse-meal', expect.anything()); });
    const parseMealCalls = m.invoke.mock.calls.filter((c: any) => c[0] === 'parse-meal');
    expect(parseMealCalls).toHaveLength(1);
    await waitFor(() => expect(screen.getByText(/couldn't confidently identify/i)).toBeInTheDocument());
  });

  it('T-5.1.6-2: v2 transport error falls through to parse-meal; no auto-retry', async () => {
    m.invoke.mockImplementation((name: string) => {
      if (name === 'resolve-meal-v2') return Promise.resolve({ data: null, error: { message: 'transport down' } });
      if (name === 'parse-meal') return Promise.resolve({ data: { calories: 300, protein: 15, fat: 8, carbs: 40, confidence: 50, foods_detected: ['roti', 'sabzi'], source: 'llm', request_id: 'req-1', unresolved_items: [{ input_term: 'sabzi' }] }, error: null });
      return Promise.resolve({ data: null, error: { message: `unexpected invoke(${name})` } });
    });
    renderLogPage();
    await typeAndSendMeal('2 roti and sabzi');
    await waitFor(() => { expect(m.invoke).toHaveBeenCalledWith('resolve-meal-v2', expect.anything()); expect(m.invoke).toHaveBeenCalledWith('parse-meal', expect.anything()); });
    const parseMealCalls = m.invoke.mock.calls.filter((c: any) => c[0] === 'parse-meal');
    expect(parseMealCalls).toHaveLength(1);
    await waitFor(() => expect(screen.getByText(/couldn't confidently identify/i)).toBeInTheDocument());
  });

  it('T-5.1.6-3: v1 control path preserves auto-retry', async () => {
    vi.stubEnv('VITE_RESOLVE_V2_ENABLED', 'false');
    m.invoke.mockImplementation((name: string) => {
      if (name === 'parse-meal') return Promise.resolve({ data: { calories: 300, protein: 15, fat: 8, carbs: 40, confidence: 50, foods_detected: ['roti', 'sabzi'], source: 'llm', request_id: 'req-1', unresolved_items: [{ input_term: 'sabzi' }] }, error: null });
      return Promise.resolve({ data: null, error: { message: `unexpected invoke(${name})` } });
    });
    renderLogPage();
    await typeAndSendMeal('2 roti and sabzi');
    await waitFor(() => { const c = m.invoke.mock.calls.filter((c: any) => c[0] === 'parse-meal'); expect(c).toHaveLength(2); }, { timeout: 3000 });
    expect(m.invoke.mock.calls.find((c: any) => c[0] === 'resolve-meal-v2')).toBeUndefined();
    await waitFor(() => expect(screen.getByText(/couldn't confidently identify/i)).toBeInTheDocument());
  });

  it('T-5.1.6-4: 429 daily limit redirects to CustomMealModal with pre-fill + banner', async () => {
    vi.stubEnv('VITE_RESOLVE_V2_ENABLED', 'false');
    m.creditsOverride.value = { used: 25, limit: 25, remaining: 0 };
    m.invoke.mockImplementation((name: string) => {
      if (name === 'parse-meal') return Promise.resolve({ data: null, error: { message: 'Daily AI limit reached', context: { json: async () => ({ error: 'Daily AI limit reached', error_code: 'daily_limit' }) } } });
      return Promise.resolve({ data: null, error: { message: `unexpected invoke(${name})` } });
    });
    renderLogPage();
    await typeAndSendMeal('2 roti and sabzi');
    await waitFor(() => expect(screen.getByRole('dialog', { name: /create custom meal/i })).toBeInTheDocument(), { timeout: 2000 });
    await waitFor(() => { const n = screen.getByPlaceholderText('e.g. Chicken Salad') as HTMLInputElement; expect(n.value).toBe('2 roti and sabzi'); });
    expect(screen.getByText(/log it manually below/i)).toBeInTheDocument();
  });

  it('T-5.1.6-5: AiLimitNudge "Log manually" pre-fills CustomMealModal without banner', async () => {
    m.creditsOverride.value = { used: 24, limit: 25, remaining: 1 };
    renderLogPage();
    const input = (await screen.findByLabelText('Meal description')) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'chicken salad' } });
    fireEvent.click(screen.getByRole('button', { name: /log manually/i }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: /create custom meal/i })).toBeInTheDocument(), { timeout: 2000 });
    await waitFor(() => { const n = screen.getByPlaceholderText('e.g. Chicken Salad') as HTMLInputElement; expect(n.value).toBe('chicken salad'); });
    expect(screen.queryByText(/log it manually below/i)).not.toBeInTheDocument();
  });

  it('T-5.1.6-6: KB-source parse auto-logs without showing the pending-meal card', async () => {
    vi.stubEnv('VITE_RESOLVE_V2_ENABLED', 'false');
    m.invoke.mockImplementation((name: string) => {
      if (name === 'parse-meal') return Promise.resolve({ data: { calories: 350, protein: 15, fat: 8, carbs: 45, fiber: 2, confidence: 95, foods_detected: ['2 roti', '1 katori dal'], source: 'kb', request_id: 'req-kb' }, error: null });
      return Promise.resolve({ data: null, error: { message: `unexpected invoke(${name})` } });
    });
    renderLogPage();
    await typeAndSendMeal('2 roti and 1 katori dal');
    await waitFor(() => expect(vi.mocked(mealService.addMeal)).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(screen.queryByText(/Here is the estimated nutrition/i)).not.toBeInTheDocument();
    expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success', message: expect.stringContaining('Logged ✓') }));
  });
});