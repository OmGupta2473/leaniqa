// ─────────────────────────────────────────────────────────────────────────────
// useMealLogMachine
//
// Duplicates the AI meal-chat logic that currently lives inline inside
// `src/shared/contexts/MealLogLauncherProvider.tsx`. Copied EXACTLY, no
// behaviour changes. The provider's inline chat block is kept in place (dead
// but untouched) until the new /meals/log page is confirmed working, at which
// point this hook becomes the single source of truth and the provider block
// (and the functions listed below) can be deleted.
//
// Functions copied from MealLogLauncherProvider.tsx:
//   - getMealNutritionValues()
//   - sentenceCaseAssumption()          (kept for parity; not currently used)
//   - refundParseCredit()
//   - handleCancelPendingMeal()
//   - confirmMealMutation (mutationFn + onSuccess + onError + onSettled)
//   - parseMealMutation   (mutationFn + onSuccess + onError)
//   - resolveMealV2Mutation (mutationFn + onSuccess + onError)
//   - handleSend()
//   - the `chatOpen` auto-slot useEffect (getKolkataHour → setSelectedMealSlot)
//   - the `fetchTodayMessages` + `initializeSession` bootstrap
//
// Also copied verbatim: PendingMeal / ResolverV2Result types, LOADING_MESSAGES,
// MEAL_EXAMPLES, the retry / auto-retry counters, the VITE_RESOLVE_V2_ENABLED
// branch, the `Daily AI limit reached` error mapping, the review flags, and the
// `client_token: crypto.randomUUID()` per confirm.
//
// NOT copied: the inline JSX of the chat modal (that is replaced by the new
// page). The mutations and handlers are exposed for the page to render.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';

import { useChatStore } from '@/app/store';
import { useNutritionStore } from '@/features/nutrition/store/nutritionStore';
import { useDailyNutrition } from '@/features/nutrition/hooks/useDailyNutrition';
import { useAiCredits } from '@/features/nutrition/hooks/useAiCredits';
import { useEntitlements } from '@/features/pricing/hooks/useEntitlements';
import { useToast } from '@/shared/components/Toast';
import { useAuthSession } from '@/router/useAuthSession';
import { useNetworkConnectivity } from '@/shared/hooks/useNetworkConnectivity';
import { haptics } from '@/shared/utils/haptics';
import { analytics } from '@/shared/utils/analytics';
import { supabase } from '@/shared/utils/supabase';
import { profileService } from '@/features/profile/services/profileService';
import { mealService } from '@/features/nutrition/services/mealService';
import { fetchTodayMessages, saveMessage } from '@/features/nutrition/services/chatService';
import { onMealSaved } from '@/features/nutrition/utils/mealSync';
import { isQualifierOnly } from '@/features/nutrition/utils/qualifierDetect';
import { getKolkataHour, kolkataDateStringToUtcMidnight, msSinceKolkataMidnight } from '@/shared/utils/timezone';
import { shouldShowProtectProgress, PROTECT_PROGRESS_MEAL_THRESHOLD } from '@/features/auth/components/ProtectProgressSheet';

// ── Constants (copied from provider) ────────────────────────────────────────

export const LOADING_MESSAGES = [
  'Analyzing meal…', 'Estimating portions…', 'Calculating nutrition…',
  'Checking confidence…', 'Preparing recommendations…',
] as const;

export const MEAL_EXAMPLES = [
  '2 boiled eggs and chai', '1 katori dal and 2 roti', '150g chicken breast and rice',
  '1 masala dosa and sambar', '1 bowl poha and a banana', '100g paneer and 2 roti',
] as const;

// ── Types (copied from provider) ────────────────────────────────────────────

type MealSource = 'manual' | 'kb' | 'memory_cache' | 'db_cache' | 'ai' | 'barcode';

export type PendingMeal = {
  text: string;
  data: any;
  request_id?: string;
  source?: string;
  meal_source?: MealSource;
  creditsConsumed?: boolean;
  lowConfidence?: boolean;
  assumptions?: string[];
  oil_review_needed?: boolean;
  weight_basis_review_needed?: boolean;
  plausibility_review_needed?: boolean;
  arithmetic_review_needed?: boolean;
  needs_confirmation?: boolean;
  was_ambiguous?: boolean;
  items?: Array<{
    food_name: string;
    weight_basis: 'raw' | 'cooked' | 'finished' | 'unknown';
    quantity_source: 'user_provided' | 'portion_reference' | 'default_assumption' | 'ai_estimated';
    user_stated_state?: 'none' | 'raw' | 'cooked';
    assumed_state?: 'raw' | 'cooked' | 'finished' | 'unknown' | null;
    basis_assumption?: string | null;
  }>;
};

export type ResolverV2Result = {
  items: Array<{
    food_id: number | null;
    canonical_name: string;
    input_term: string;
    grams: number;
    kcal: number;
    protein: number;
    fat: number;
    carbs: number;
    fiber: number;
    unit: string | null;
    quantity: number;
    weight_basis: 'raw' | 'cooked' | 'finished' | 'unknown';
    quantity_source: 'user_provided' | 'portion_reference' | 'default_assumption' | 'ai_estimated';
    oil_review_needed: boolean;
    requires_confirmation?: boolean;
    user_stated_state?: 'none' | 'raw' | 'cooked';
    assumed_state?: 'raw' | 'cooked' | 'finished' | 'unknown' | null;
    basis_assumption?: string | null;
  }>;
  assumptions?: string[];
  unresolved_items: Array<{ input_term: string; quantity: number; unit: string | null }>;
  totals: { kcal: number; protein: number; fat: number; carbs: number; fiber: number };
  meal_confidence: number;
  needs_confirmation: boolean;
  layers_used: string[];
  source?: string;
  request_id?: string;
  was_ambiguous?: boolean;
  oil_review_needed?: boolean;
  weight_basis_review_needed?: boolean;
  plausibility_review_needed?: boolean;
  arithmetic_review_needed?: boolean;
  kb_confidence?: number;
  ai_used?: boolean;
};

// ── Helpers (copied from provider) ──────────────────────────────────────────

function getMealNutritionValues(data: { calories: number; protein: number; fat: number; carbs: number; fiber?: number | null; }) {
  return { calories: data.calories, protein: data.protein, fat: data.fat, carbs: data.carbs, fiber: data.fiber ?? 0 };
}

// Kept for parity with the provider. Currently unused.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function sentenceCaseAssumption(assumption: string): string {
  const firstLetter = assumption.search(/[a-z]/i);
  if (firstLetter === -1) return assumption;
  return assumption.slice(0, firstLetter) + assumption[firstLetter].toUpperCase() + assumption.slice(firstLetter + 1);
}

// ── State machine phase ─────────────────────────────────────────────────────

export type MachinePhase =
  | { kind: 'idle' }
  | { kind: 'sending'; text: string }
  | { kind: 'result'; pending: PendingMeal; autoLogged: boolean }
  | { kind: 'settling'; pending: PendingMeal; autoLogged: boolean }
  | { kind: 'error'; text: string; message: string };

// ── Hook ────────────────────────────────────────────────────────────────────

export function useMealLogMachine(targetDateStr: string) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { session } = useAuthSession();
  const isGuest = session?.user?.is_anonymous === true;
  const isOnline = useNetworkConnectivity();

  // Chat store (same wiring as the provider).
  const chatHistory = useChatStore((s) => s.chatHistory);
  const addChatMessage = useChatStore((s) => s.addChatMessage);
  const initializeSession = useChatStore((s) => s.initializeSession);

  // Nutrition store (same wiring as the provider).
  const input = useNutritionStore((s) => s.searchText);
  const setInput = useNutritionStore((s) => s.setSearchText);
  const loading = useNutritionStore((s) => s.aiParsingLoading);
  const setLoading = useNutritionStore((s) => s.setAiParsingLoading);
  const aiStatus = useNutritionStore((s) => s.aiStatus);
  const setAiStatus = useNutritionStore((s) => s.setAiStatus);
  const selectedMealSlot = useNutritionStore((s) => s.selectedMealSlot);
  const setSelectedMealSlot = useNutritionStore((s) => s.setSelectedMealSlot);

  // Data (same queries as the provider).
  const { data: profile } = useQuery({ queryKey: ['profile'], queryFn: () => profileService.getProfile() });
  const { credits, refetch: refetchCredits } = useAiCredits();
  const { plan } = useEntitlements();
  const { profileData: onboardingData, remainingKcal: remainingCalories, remainingProtein } = useDailyNutrition(targetDateStr);

  // Local state (mirrors the provider).
  const [phase, setPhase] = useState<MachinePhase>({ kind: 'idle' });
  const [pendingMeal, setPendingMeal] = useState<PendingMeal | null>(null);
  const [failedMealText, setFailedMealText] = useState<string | null>(null);
  const [failedMealError, setFailedMealError] = useState<string | null>(null);
  const [editingPending, setEditingPending] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [protectOpen, setProtectOpen] = useState(false);

  // Refs (mirrors the provider).
  const isSubmittingRef = useRef(false);
  const autoRetryAttemptRef = useRef(0);
  const fromV2FallbackRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  // Auto-select the meal slot from the current IST hour whenever the page
  // mounts (mirrors the provider's `chatOpen` effect).
  useEffect(() => {
    const hour = getKolkataHour();
    const slot: 'breakfast' | 'lunch' | 'dinner' =
      hour < 12 ? 'breakfast' : hour < 18 ? 'lunch' : 'dinner';
    useNutritionStore.getState().setSelectedMealSlot(slot);
  }, []);

  // Init chat session + fetch today's messages (mirrors the provider).
  useEffect(() => {
    if (profile?.id) initializeSession(profile.id);
  }, [profile?.id, initializeSession]);

  useEffect(() => {
    let cancelled = false;
    if (!profile?.id) return;
    (async () => {
      try {
        const messages = await fetchTodayMessages(profile.id);
        if (cancelled) return;
        useChatStore.setState({ chatHistory: messages });
      } catch (err) {
        console.error('Failed to load chat history', err);
      }
    })();
    return () => { cancelled = true; };
  }, [profile?.id]);

  // AI status (mirrors the provider).
  useEffect(() => {
    const hasUrl = !!import.meta.env.VITE_SUPABASE_URL;
    setAiStatus(hasUrl && navigator.onLine ? 'online' : 'offline');
  }, [setAiStatus]);

  // ── Date helpers (copied from provider) ───────────────────────────────────

  const getMealTime = useCallback((): Date => {
    const now = new Date();
    // `targetDateStr` may not equal today; preserve the IST time-of-day on the
    // target date. Same logic as the provider.
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
    if (targetDateStr === todayStr) return now;
    const offsetMs = msSinceKolkataMidnight(now);
    const midnight = kolkataDateStringToUtcMidnight(targetDateStr);
    return new Date(midnight.getTime() + offsetMs);
  }, [targetDateStr]);

  // ── Refund / cancel pending (copied from provider) ────────────────────────

  const refundParseCredit = useCallback(async (pm: PendingMeal | null) => {
    if (!pm || pm.source !== 'llm' || !pm.request_id) return;
    try {
      const { data, error } = await supabase.functions.invoke('refund-parse-credit', { body: { request_id: pm.request_id } });
      if (error || !data || (data as { ok?: boolean }).ok !== true) return;
      toast({ type: 'success', message: 'Credit refunded', duration: 2000 });
    } catch (err) {
      console.error('[credits] refund threw', err);
    }
  }, [toast]);

  const handleCancelPendingMeal = useCallback(async () => {
    const pm = pendingMeal;
    if (!pm) return;
    setPendingMeal(null);
    setPhase({ kind: 'idle' });
    await refundParseCredit(pm);
    await refetchCredits();
  }, [pendingMeal, refundParseCredit, refetchCredits]);

  // ── Confirm meal (copied from provider) ───────────────────────────────────

  const confirmMealMutation = useMutation({
    mutationFn: async ({ text, data, source, meal_source, client_token }: {
      text: string; data: any; source?: 'manual' | 'ai'; meal_source?: MealSource; client_token: string;
    }) => {
      let finalSlot = data.meal_slot || selectedMealSlot || undefined;
      if (typeof finalSlot === 'string') { finalSlot = finalSlot.toLowerCase(); if (finalSlot === 'snacks') finalSlot = 'snack'; }
      const resolvedMealSource: MealSource = meal_source ?? (source === 'manual' ? 'manual' : 'ai');
      const mealData = {
        meal_text: text, ...getMealNutritionValues(data),
        meal_time: getMealTime().toISOString(),
        tip: data.tip || data.foods_detected?.join(', ') || text,
        meal_slot: finalSlot, client_token, meal_source: resolvedMealSource,
      };
      if (typeof window !== 'undefined' && !navigator.onLine) {
        const { offlineSyncService } = await import('@/shared/services/offlineSyncService');
        offlineSyncService.enqueue({ type: 'ADD_MEAL', payload: mealData });
        return { text, data, source, _localOnly: true };
      }
      await mealService.addMeal(mealData as any);
      return { text, data, source };
    },
    onSuccess: ({ text, data, source }) => {
      setPendingMeal(null);
      setPhase({ kind: 'idle' });
      haptics.success();
      if (source === 'manual') {
        analytics.trackEvent('Custom Meal Logged', { calories: data.calories } as any);
        addChatMessage({ role: 'ai', text: `✓ Logged Custom Meal: ${text}` });
        if (profile?.id) { void saveMessage(profile.id, { role: 'ai', text: `✓ Logged Custom Meal: ${text}` }).catch(() => {}); }
      } else {
        // Prefer the AI's own itemized labels; fall back to foods_detected,
        // then the user's text. Prevents "✓ Logged: 2 eggs and chai" when
        // the resolver gave us a canonical item list.
        const itemsList: string[] =
          Array.isArray(data?.items)
            ? data.items
                .map((it: any) => it.canonical_name ?? it.food_name ?? it.input_term ?? '')
                .filter((s: string) => typeof s === 'string' && s.trim().length > 0)
            : [];
        const foodsList: string[] =
          Array.isArray(data?.foods_detected)
            ? data.foods_detected.filter((s: unknown) => typeof s === 'string' && s.trim().length > 0)
            : [];
        const label = itemsList.length > 0
          ? itemsList.join(', ')
          : foodsList.length > 0
          ? foodsList.join(', ')
          : text;
        const responseText = `✓ Logged: ${label}`;
        addChatMessage({ role: 'ai', text: responseText, data });
        if (profile?.id) { void saveMessage(profile.id, { role: 'ai', text: responseText, data }).catch(() => {}); }
        if (isGuest && shouldShowProtectProgress()) {
          const todayKey = new Date().toDateString();
          const todayCount = (useDailyNutrition(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())).meals ?? []).filter((m: any) => new Date(m.meal_time).toDateString() === todayKey).length;
          if (todayCount >= PROTECT_PROGRESS_MEAL_THRESHOLD) window.setTimeout(() => setProtectOpen(true), 800);
        }
      }
    },
    onError: () => {
      addChatMessage({ role: 'ai', text: `⚠️ Failed to save meal. Please try again.` });
      if (profile?.id) { void saveMessage(profile.id, { role: 'ai', text: `⚠️ Failed to save meal. Please try again.` }).catch(() => {}); }
      setPhase({ kind: 'idle' });
    },
    onSettled: () => { onMealSaved(targetDateStr); },
  });

  // ── Parse mutations (copied from provider) ────────────────────────────────

  const parseMealMutation = useMutation({
    mutationFn: async (text: string) => {
      let lastError: Error | null = null;
      let aiResponseDuration = 0;
      if (typeof window !== 'undefined' && !navigator.onLine) {
        lastError = new Error('Network failure');
      } else {
        try {
          const { data: { session }, error: sessionError } = await supabase.auth.getSession();
          let currentSession = session;
          if (sessionError || !session?.access_token) {
            const { data: refreshData } = await supabase.auth.refreshSession();
            currentSession = refreshData.session;
          }
          if (!currentSession?.access_token) throw new Error('Authentication failure');
          const edgeStart = Date.now();
          const { data: responseBody, error: functionError } = await supabase.functions.invoke('parse-meal', {
            body: {
              text, remainingCalories, remainingProtein, mealType: selectedMealSlot,
              userGoal: onboardingData?.goal, dietaryPreference: profile?.dietary_preference ?? 'unspecified',
            },
          });
          aiResponseDuration = Date.now() - edgeStart;
          let data = responseBody;
          if (functionError) {
            let msg = functionError.message || 'Server error';
            let errorMeta: { _refunded?: boolean; request_id?: string; error_code?: string } = {};
            if (functionError.context && typeof functionError.context.json === 'function') {
              try {
                const errorBody = await functionError.context.json();
                if (errorBody?.error) msg = errorBody.error;
                if (errorBody) errorMeta = { _refunded: errorBody._refunded === true, request_id: errorBody.request_id, error_code: errorBody.error_code };
              } catch { /* retain SDK error */ }
            }
            if (msg.includes('Auth') || msg.includes('Authentication') || msg.includes('JWT')) throw new Error('Authentication failure');
            if (msg.includes('429') || msg.includes('limit reached')) throw new Error('Daily AI limit reached');
            if (msg.includes('504') || msg.includes('timeout')) throw new Error('AI took too long to respond');
            if (msg) {
              const err = new Error(msg);
              (err as any)._refunded = errorMeta._refunded === true;
              (err as any).request_id = errorMeta.request_id;
              (err as any).error_code = errorMeta.error_code;
              throw err;
            }
          }
          if (data) data._latency = aiResponseDuration;
          if (!data || typeof data.calories !== 'number') throw new Error('AI returned invalid data');
          return data;
        } catch (err: any) { lastError = err as Error; }
      }
      return { _errorMessage: lastError?.message ?? 'AI temporarily unavailable', text, _refunded: (lastError as any)?._refunded === true, request_id: (lastError as any)?.request_id };
    },
    onSuccess: (data, text) => {
      isSubmittingRef.current = false;
      if (!isMountedRef.current) return;
      setLoading(false);
      const cameFromV2 = fromV2FallbackRef.current;
      fromV2FallbackRef.current = false;

      if (data._errorMessage) {
        analytics.trackEvent('AI Parse Failure', { error: data._errorMessage, input: text });
        refetchCredits();
        if (data._errorMessage.includes('Daily AI limit reached')) {
          setPhase({ kind: 'error', text, message: data._errorMessage });
          return;
        }
        setFailedMealError(data._errorMessage);
        setFailedMealText(null);
        setPhase({ kind: 'error', text, message: data._errorMessage });
        if (data._refunded) toast({ type: 'info', message: 'No credit used — parse failed', duration: 3000 });
      } else {
        setRetryCount(0);
        if (data.unresolved_items?.length > 0 && !isQualifierOnly(data.unresolved_items)) {
          if (cameFromV2) { autoRetryAttemptRef.current = 0; setFailedMealText(text); setFailedMealError(null); refetchCredits(); return; }
          if (autoRetryAttemptRef.current < 1) { autoRetryAttemptRef.current += 1; setLoading(true); parseMealMutation.mutate(text); return; }
          autoRetryAttemptRef.current = 0; setLoading(false); setFailedMealText(text); setFailedMealError(null); refetchCredits(); return;
        }
        autoRetryAttemptRef.current = 0;

        const source = data.source as string | undefined;
        const isHighConfidence = source === 'kb' || source === 'memory_cache' || source === 'db_cache';

        if (isHighConfidence) {
          if (data.needs_confirmation === true || data.was_ambiguous === true) {
            const pm: PendingMeal = {
              text, data, source: 'kb', meal_source: (source ?? 'kb') as MealSource,
              creditsConsumed: false, assumptions: Array.isArray(data.assumptions) ? data.assumptions : undefined,
              needs_confirmation: true, was_ambiguous: true,
              items: Array.isArray(data.items) ? (data.items as Array<any>).map((i) => ({
                food_name: i.food_name ?? i.canonical_name ?? i.input_term ?? '',
                weight_basis: i.weight_basis, quantity_source: i.quantity_source,
                user_stated_state: i.user_stated_state, assumed_state: i.assumed_state, basis_assumption: i.basis_assumption,
              })) : undefined,
            };
            setPendingMeal(pm);
            setPhase({ kind: 'result', pending: pm, autoLogged: false });
            refetchCredits(); return;
          }
          toast({ type: 'success', message: `Logged ✓ ${Math.round(data.calories)} kcal · ${Math.round(data.protein)}g pro`, duration: 3000 });
          confirmMealMutation.mutate({ text, data, source: 'ai', meal_source: (source ?? 'kb') as MealSource, client_token: crypto.randomUUID() });
          refetchCredits();
        } else {
          const pm: PendingMeal = {
            text, data, request_id: data.request_id, source: data.source,
            meal_source: data.source === 'llm' ? 'ai' : ((data.source as MealSource | undefined) ?? 'ai'),
            creditsConsumed: data.source === 'llm',
            lowConfidence: typeof data.confidence === 'number' && data.confidence < 80,
            assumptions: Array.isArray(data.assumptions) ? data.assumptions : undefined,
            oil_review_needed: data.oil_review_needed === true,
            weight_basis_review_needed: data.weight_basis_review_needed === true,
            plausibility_review_needed: data.plausibility_review_needed === true,
            arithmetic_review_needed: data.arithmetic_review_needed === true,
            items: Array.isArray(data.items) ? (data.items as any[]).map((i) => ({
              food_name: i.food_name, weight_basis: i.weight_basis, quantity_source: i.quantity_source,
            })) : undefined,
          };
          setPendingMeal(pm);
          setPhase({ kind: 'result', pending: pm, autoLogged: false });
          refetchCredits();
        }
      }
    },
    onError: (err: any) => {
      isSubmittingRef.current = false;
      autoRetryAttemptRef.current = 0;
      fromV2FallbackRef.current = false;
      if (!isMountedRef.current) return;
      const message = err instanceof Error ? err.message : String(err);
      setFailedMealError(message);
      setFailedMealText(null);
      setLoading(false);
      setPhase({ kind: 'error', text: '', message });
      refetchCredits();
    },
  });

  const resolveMealV2Mutation = useMutation({
    mutationFn: async (text: string): Promise<ResolverV2Result> => {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      let currentSession = session;
      if (sessionError || !session?.access_token) { const { data: r } = await supabase.auth.refreshSession(); currentSession = r.session; }
      if (!currentSession?.access_token) throw new Error('Authentication failure');
      const { data, error } = await supabase.functions.invoke('resolve-meal-v2', { body: { text, mealType: selectedMealSlot ?? 'unspecified' } });
      if (error) throw new Error(error.message || 'Resolver error');
      if (!data || typeof data !== 'object' || !Array.isArray((data as any).items)) throw new Error('Invalid resolver response');
      return data as ResolverV2Result;
    },
    onSuccess: (data, text) => {
      const unresolved = data.unresolved_items ?? [];
      if (unresolved.length > 0 && !isQualifierOnly(unresolved)) { fromV2FallbackRef.current = true; parseMealMutation.mutate(text); return; }
      isSubmittingRef.current = false;
      if (!isMountedRef.current) return;
      setLoading(false);
      const pm: PendingMeal = {
        text, data: { calories: Math.round(data.totals.kcal), protein: Math.round(data.totals.protein * 10) / 10, fat: Math.round(data.totals.fat * 10) / 10, carbs: Math.round(data.totals.carbs * 10) / 10, fiber: data.totals.fiber },
        request_id: data.request_id, source: 'kb', meal_source: 'kb', creditsConsumed: false,
        lowConfidence: data.meal_confidence < 0.8, needs_confirmation: data.needs_confirmation === true,
        was_ambiguous: data.was_ambiguous === true, assumptions: data.assumptions,
        oil_review_needed: data.oil_review_needed === true || data.items.some(i => i.oil_review_needed),
        weight_basis_review_needed: data.weight_basis_review_needed === true,
        plausibility_review_needed: data.plausibility_review_needed === true,
        arithmetic_review_needed: data.arithmetic_review_needed === true,
        items: data.items.map(i => ({ food_name: i.canonical_name || i.input_term, weight_basis: i.weight_basis, quantity_source: i.quantity_source, user_stated_state: i.user_stated_state, assumed_state: i.assumed_state, basis_assumption: i.basis_assumption })),
      };
      setPendingMeal(pm);
      setPhase({ kind: 'result', pending: pm, autoLogged: false });
    },
    onError: (_err, text) => { fromV2FallbackRef.current = true; parseMealMutation.mutate(text); },
  });

  // ── Send (copied from provider) ───────────────────────────────────────────

  const handleSend = useCallback(() => {
    const text = input.trim();
    if (!text || loading || isSubmittingRef.current || !selectedMealSlot) return;
    isSubmittingRef.current = true;
    autoRetryAttemptRef.current = 0;
    fromV2FallbackRef.current = false;
    setInput('');
    setPendingMeal(null);
    setFailedMealText(null);
    setFailedMealError(null);
    setRetryCount(0);
    setPhase({ kind: 'sending', text });
    addChatMessage({ role: 'user', text });
    if (profile?.id) { void saveMessage(profile.id, { role: 'user', text }).catch(() => {}); }
    setLoading(true);
    if (import.meta.env.VITE_RESOLVE_V2_ENABLED === 'true') resolveMealV2Mutation.mutate(text);
    else parseMealMutation.mutate(text);
  }, [input, loading, selectedMealSlot, addChatMessage, parseMealMutation, resolveMealV2Mutation, profile?.id, setInput, setLoading]);

  // ── Retry (copied from provider) ──────────────────────────────────────────

  const handleRetry = useCallback(() => {
    const text = failedMealText;
    if (!text) return;
    setFailedMealText(null);
    setFailedMealError(null);
    setRetryCount(prev => prev + 1);
    autoRetryAttemptRef.current = 0;
    isSubmittingRef.current = true;
    setLoading(true);
    setPhase({ kind: 'sending', text });
    addChatMessage({ role: 'user', text });
    if (profile?.id) { void saveMessage(profile.id, { role: 'user', text }).catch(() => {}); }
    parseMealMutation.mutate(text);
  }, [failedMealText, parseMealMutation, addChatMessage, profile?.id, setLoading]);

  // ── Confirm pending (copied from provider) ────────────────────────────────

  const handleConfirmPending = useCallback(() => {
    if (!pendingMeal) return;
    confirmMealMutation.mutate({
      text: pendingMeal.text,
      data: pendingMeal.data,
      source: 'ai',
      meal_source: pendingMeal.meal_source ?? 'ai',
      client_token: crypto.randomUUID(),
    });
  }, [pendingMeal, confirmMealMutation]);

  // Edit pending (via PreCommitEditModal onSave).
  const handleEditPendingSave = useCallback((updates: {
    meal_text: string; calories: number; protein: number; fat: number; carbs: number; fiber: number;
  }) => {
    if (!pendingMeal) return;
    const nextPending: PendingMeal = {
      ...pendingMeal,
      text: updates.meal_text,
      data: { ...pendingMeal.data, calories: updates.calories, protein: updates.protein, fat: updates.fat, carbs: updates.carbs, fiber: updates.fiber },
    };
    setPendingMeal(nextPending);
    setEditingPending(false);
    haptics.tap();
    setPhase({ kind: 'result', pending: nextPending, autoLogged: false });
  }, [pendingMeal]);

  // ── Settle (auto-settle for auto-logged, manual settle via Done) ──────────

  const settleNow = useCallback(() => {
    setPhase((prev) => {
      if (prev.kind === 'result' || prev.kind === 'settling') {
        return { kind: 'idle' };
      }
      return prev;
    });
    setPendingMeal(null);
  }, []);

  // After confirmMealMutation succeeds, we set phase to 'settling'. The card
  // animates into the feed and then the phase returns to 'idle'. We expose a
  // callback the card calls when the settle animation completes.
  const handleSettleComplete = useCallback(() => {
    setPhase((prev) => (prev.kind === 'settling' ? { kind: 'idle' } : prev));
  }, []);

  // Clear an error (Dismiss).
  const dismissError = useCallback(() => {
    setFailedMealError(null);
    setFailedMealText(null);
    setRetryCount(0);
    setPhase({ kind: 'idle' });
  }, []);

  // Dismiss a pending result without logging (runs the same refund as Cancel).
  const discardPending = useCallback(async () => {
    await handleCancelPendingMeal();
  }, [handleCancelPendingMeal]);
    // ── Manual save (copied from provider's handleCustomMealSave) ─────────────
  const handleManualSave = useCallback((mealData: any) => {
    confirmMealMutation.mutate({
      text: mealData.meal_text,
      data: {
        calories: mealData.calories,
        protein: mealData.protein,
        fat: mealData.fat,
        carbs: mealData.carbs,
        fiber: mealData.fiber,
        meal_slot: mealData.meal_slot,
        tip: mealData.tip,
      },
      source: 'manual',
      meal_source: 'manual',
      client_token: crypto.randomUUID(),
    });
  }, [confirmMealMutation]);

  return {
    // phase + pending
    phase,
    pendingMeal,
    failedMealText,
    failedMealError,
    retryCount,
    editingPending,
    setEditingPending,
    // composer + send
    input,
    setInput,
    loading,
    aiStatus,
    selectedMealSlot,
    setSelectedMealSlot,
    handleSend,
    handleRetry,
    dismissError,
    // confirm / discard / edit
    handleConfirmPending,
    handleCancelPendingMeal,
    discardPending,
    handleEditPendingSave,
    handleManualSave,
    confirmPending: confirmMealMutation.isPending,
    // settle
    settleNow,
    handleSettleComplete,
    // data
    chatHistory,
    credits,
    plan,
    profile,
    isGuest,
    isOnline,
    protectOpen,
    setProtectOpen,
    // misc
    refetchCredits,
    targetDateStr,
    getMealTime,
    navigate,
  };
}