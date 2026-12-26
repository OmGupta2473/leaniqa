import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'motion/react';
import {
  X, Sun, Sunrise, Moon, Coffee, AlertTriangle, Loader2, Lightbulb,
  ArrowRight, Pencil, ChevronLeft, ChevronRight,
} from 'lucide-react';

import { MealLogActionSheet } from '@/features/nutrition/components/MealLogActionSheet';
import { CustomMealModal } from '@/features/nutrition/components/CustomMealModal';
import { AiLimitNudge } from '@/features/nutrition/components/AiLimitNudge';
import { BarcodeScannerModal } from '@/features/nutrition/components/BarcodeScannerModal';
import { PreCommitEditModal } from '@/features/nutrition/components/PreCommitEditModal';
import { TypingPlaceholder } from '@/features/nutrition/components/TypingPlaceholder';
import { AmbiguityIndicator } from '@/features/nutrition/components/AmbiguityIndicator';
import { ProtectProgressSheet, shouldShowProtectProgress, PROTECT_PROGRESS_MEAL_THRESHOLD } from '@/features/auth/components/ProtectProgressSheet';

import { useChatStore } from '@/app/store';
import { useNutritionStore } from '@/features/nutrition/store/nutritionStore';
import { useDailyNutrition } from '@/features/nutrition/hooks/useDailyNutrition';
import { useAiCredits } from '@/features/nutrition/hooks/useAiCredits';
import { useEntitlements } from '@/features/pricing/hooks/useEntitlements';
import { useToast } from '@/shared/components/Toast';
import { useAuthSession } from '@/router/useAuthSession';
import { useNetworkConnectivity } from '@/shared/hooks/useNetworkConnectivity';
import { useScrollLock } from '@/shared/hooks/useScrollLock';
import { useVisualViewport, useKeyboardOpen } from '@/shared/hooks/useVisualViewport';
import { haptics } from '@/shared/utils/haptics';
import { analytics } from '@/shared/utils/analytics';
import { devLog } from '@/shared/utils/logger';
import { cn } from '@/shared/utils/utils';
import { supabase } from '@/shared/utils/supabase';
import { profileService } from '@/features/profile/services/profileService';
import { mealService } from '@/features/nutrition/services/mealService';
import { fetchTodayMessages, saveMessage } from '@/features/nutrition/services/chatService';
import { onMealSaved } from '@/features/nutrition/utils/mealSync';
import { isQualifierOnly } from '@/features/nutrition/utils/qualifierDetect';
import { getKolkataDateString, getKolkataHour, kolkataDateStringToUtcMidnight, msSinceKolkataMidnight } from '@/shared/utils/timezone';

// ── Constants ─────────────────────────────────────────────────────────────

const LOADING_MESSAGES = [
  'Analyzing meal…', 'Estimating portions…', 'Calculating nutrition…',
  'Checking confidence…', 'Preparing recommendations…',
];

const MEAL_EXAMPLES = [
  '2 boiled eggs and chai', '1 katori dal and 2 roti', '150g chicken breast and rice',
  '1 masala dosa and sambar', '1 bowl poha and a banana', '100g paneer and 2 roti',
] as const;

// ── Types ─────────────────────────────────────────────────────────────────

export type LogIntent = 'chat' | 'photo' | 'barcode' | 'custom';

type MealSource = 'manual' | 'kb' | 'memory_cache' | 'db_cache' | 'ai' | 'barcode';

type PendingMeal = {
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

type ResolverV2Result = {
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

interface MealLogLauncherContextType {
  isOpen: boolean;
  open: () => void;
  openForDate: (dateStr: string) => void;
  close: () => void;
}

const MealLogLauncherContext = createContext<MealLogLauncherContextType | null>(null);

// ── Helpers ───────────────────────────────────────────────────────────────

function getMealNutritionValues(data: { calories: number; protein: number; fat: number; carbs: number; fiber?: number | null; }) {
  return { calories: data.calories, protein: data.protein, fat: data.fat, carbs: data.carbs, fiber: data.fiber ?? 0 };
}

function sentenceCaseAssumption(assumption: string): string {
  const firstLetter = assumption.search(/[a-z]/i);
  if (firstLetter === -1) return assumption;
  return assumption.slice(0, firstLetter) + assumption[firstLetter].toUpperCase() + assumption.slice(firstLetter + 1);
}

async function contributeBarcode(barcode: string, meal: { meal_text: string; calories: number; protein: number; fat: number; carbs: number; fiber?: number }, servingSizeGrams: number): Promise<void> {
  try {
    const { data, error } = await supabase.functions.invoke('lookup-barcode', {
      body: {
        action: 'contribute', barcode, product_name: meal.meal_text,
        serving_size_g: servingSizeGrams,
        nutrition_per_serving: { kcal: meal.calories, protein: meal.protein, fat: meal.fat, carbs: meal.carbs, fiber: meal.fiber ?? 0 },
      },
    });
    if (error || !data || (data as { ok?: boolean }).ok !== true) return;
    if (((data as { persisted?: number }).persisted ?? null) !== 1) return;
    analytics.trackEvent('Barcode Manual Contribution', { barcode });
  } catch (err) {
    console.warn('[barcode] contribute threw', err);
  }
}

function AiAvatar({ pulsing = false }: { pulsing?: boolean }) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.85 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        'shrink-0 w-8 h-8 rounded-full flex items-center justify-center overflow-hidden',
        'bg-[rgba(10,10,12,0.65)] ring-1 ring-[rgba(212,255,0,0.30)]',
        'shadow-[0_0_10px_rgba(212,255,0,0.10)]',
        pulsing && 'ai-avatar-pulse',
      )}
      aria-hidden="true"
    >
      <img src="/LQ-64.png" alt="" className="w-full h-full object-contain" loading="eager" draggable={false} style={{ padding: 2 }} />
    </motion.div>
  );
}

function LoadingStatusMessage() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setIndex(prev => (prev + 1) % LOADING_MESSAGES.length), 1500);
    return () => clearInterval(t);
  }, []);
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex w-full justify-start items-start gap-2">
      <AiAvatar pulsing />
      <div className="bg-[rgba(255,255,255,0.02)] border-[0.5px] border-[rgba(255,255,255,0.05)] text-[rgba(255,255,255,0.85)] rounded-[24px] rounded-tl-sm max-w-[85%] p-[10px_14px] flex items-center gap-[8px] text-[13px]">
        <Loader2 size={16} className="animate-spin text-[#D4FF00]" />
        <motion.span key={index} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} className="inline-block">
          {LOADING_MESSAGES[index]}
        </motion.span>
      </div>
    </motion.div>
  );
}

// ── Provider ──────────────────────────────────────────────────────────────

export function MealLogLauncherProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { session } = useAuthSession();
  const isGuest = session?.user?.is_anonymous === true;
  const isOnline = useNetworkConnectivity();

  // Modal open state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [protectOpen, setProtectOpen] = useState(false);

  // Target date for the meal being logged (defaults to today)
  const [targetDateStr, setTargetDateStr] = useState(() => getKolkataDateString());

  // Chat modal state
  const [pendingMeal, setPendingMeal] = useState<PendingMeal | null>(null);
  const [failedMealText, setFailedMealText] = useState<string | null>(null);
  const [failedMealError, setFailedMealError] = useState<string | null>(null);
  const [editingPending, setEditingPending] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  // Barcode state
  const [pendingBarcode, setPendingBarcode] = useState<string | null>(null);
  const pendingBarcodeRef = useRef<string | null>(null);

  // Custom meal state
  const [pendingCustomMealName, setPendingCustomMealName] = useState('');
  const [pendingCustomMealReason, setPendingCustomMealReason] = useState<'ai_limit' | null>(null);

  // Refs
  const isSubmittingRef = useRef(false);
  const autoRetryAttemptRef = useRef(0);
  const fromV2FallbackRef = useRef(false);
  const chatRef = useRef<HTMLDivElement>(null);

  // Data
  const { data: profile } = useQuery({ queryKey: ['profile'], queryFn: () => profileService.getProfile() });
  const { credits, refetch: refetchCredits } = useAiCredits();
  const { plan } = useEntitlements();
  const { profileData: onboardingData, remainingKcal: remainingCalories, remainingProtein } = useDailyNutrition(targetDateStr);

  useVisualViewport();
  const isKeyboardOpen = useKeyboardOpen();

  // Track the visible viewport height and top offset directly. `useVisualViewport`
  // writes --vvh / --keyboard-inset to :root, but the modal is rendered via portal
  // and can be painted before the CSS variable reflects the first keyboard resize.
  // Keeping the values in local state guarantees the overlay height follows the
  // keyboard on both iOS Safari (visualViewport shrinks, window doesn't) and
  // Android Chrome (interactive-widget=resizes-content).
  const [vvHeight, setVvHeight] = useState<number>(() =>
    typeof window !== 'undefined'
      ? (window.visualViewport?.height ?? window.innerHeight)
      : 0,
  );
  const [vvOffsetTop, setVvOffsetTop] = useState<number>(() =>
    typeof window !== 'undefined' ? (window.visualViewport?.offsetTop ?? 0) : 0,
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    const update = () => {
      setVvHeight(vv?.height ?? window.innerHeight);
      setVvOffsetTop(vv?.offsetTop ?? 0);
    };
    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  // Auto-select the meal slot from the current IST hour whenever the chat modal
  // opens. This is the behaviour the old MealLoggerPage had — it was dropped
  // when the modal moved into the provider.
  //
  // Uses `useNutritionStore.getState()` (module-level import) rather than the
  // destructured `setSelectedMealSlot` const: those hooks are declared later
  // in this component, so referencing the const here would hit the TDZ
  // ("Cannot access 'setSelectedMealSlot' before initialization"). Zustand
  // setters are stable references, so `chatOpen` is the only dep needed.
  useEffect(() => {
    if (!chatOpen) return;
    const hour = getKolkataHour();
    const slot: 'breakfast' | 'lunch' | 'dinner' =
      hour < 12 ? 'breakfast' : hour < 18 ? 'lunch' : 'dinner';
    useNutritionStore.getState().setSelectedMealSlot(slot);
  }, [chatOpen]);

  useScrollLock(chatOpen);

  // Chat store
  const chatHistory = useChatStore(s => s.chatHistory);
  const addChatMessage = useChatStore(s => s.addChatMessage);
  const clearOldChats = useChatStore(s => s.clearOldChats);
  const initializeSession = useChatStore(s => s.initializeSession);

  // Nutrition store
  const input = useNutritionStore(s => s.searchText);
  const setInput = useNutritionStore(s => s.setSearchText);
  const loading = useNutritionStore(s => s.aiParsingLoading);
  const setLoading = useNutritionStore(s => s.setAiParsingLoading);
  const aiStatus = useNutritionStore(s => s.aiStatus);
  const setAiStatus = useNutritionStore(s => s.setAiStatus);
  const selectedMealSlot = useNutritionStore(s => s.selectedMealSlot);
  const setSelectedMealSlot = useNutritionStore(s => s.setSelectedMealSlot);

  // Init chat session
  useEffect(() => {
    if (profile?.id) initializeSession(profile.id);
  }, [profile?.id, initializeSession]);

  // Fetch today's chat history
  useEffect(() => {
    let cancelled = false;
    if (!profile?.id) return;
    (async () => {
      try {
        const messages = await fetchTodayMessages(profile.id);
        if (cancelled) return;
        useChatStore.setState({ chatHistory: messages });
      } catch (err) { console.error('Failed to load chat history', err); }
    })();
    return () => { cancelled = true; };
  }, [profile?.id]);

  // Update aiStatus
  useEffect(() => {
    const hasUrl = !!import.meta.env.VITE_SUPABASE_URL;
    setAiStatus(hasUrl && navigator.onLine ? 'online' : 'offline');
  }, [setAiStatus]);

  // Escape closes chat modal
  useEffect(() => {
    if (!chatOpen) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setChatOpen(false); };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [chatOpen]);

  // Scroll chat to bottom on open / message / pending meal / keyboard
  useEffect(() => {
    if (!chatOpen || !chatRef.current) return;
    requestAnimationFrame(() => { if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight; });
  }, [chatOpen]);

  const prevChatLenRef = useRef(0);
  useEffect(() => {
    if (!chatOpen || !chatRef.current) return;
    if (chatHistory.length <= prevChatLenRef.current) { prevChatLenRef.current = chatHistory.length; return; }
    prevChatLenRef.current = chatHistory.length;
    chatRef.current.scrollTop = chatRef.current.scrollHeight;
  }, [chatHistory.length, chatOpen]);

  const prevPendingMealRef = useRef<PendingMeal | null>(null);
  useEffect(() => {
    if (!chatOpen || !chatRef.current) { prevPendingMealRef.current = pendingMeal; return; }
    const wasNull = prevPendingMealRef.current === null;
    const nowNotNull = pendingMeal !== null;
    prevPendingMealRef.current = pendingMeal;
    if (!((wasNull && nowNotNull) || failedMealError !== null || failedMealText !== null)) return;
    requestAnimationFrame(() => { if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight; });
  }, [pendingMeal, failedMealError, failedMealText, chatOpen]);

  useEffect(() => {
    if (!chatOpen || !isKeyboardOpen || !chatRef.current) return;
    requestAnimationFrame(() => { if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight; });
  }, [isKeyboardOpen, chatOpen]);

  // ── Open/close ──────────────────────────────────────────────────────────

  const close = useCallback(() => setSheetOpen(false), []);

  const open = useCallback(() => {
    setTargetDateStr(getKolkataDateString());
    setSheetOpen(true);
  }, []);

  const openForDate = useCallback((dateStr: string) => {
    setTargetDateStr(dateStr);
    setSheetOpen(true);
  }, []);

const handleSheetOption = useCallback((intent: LogIntent) => {
  // Sheet already closed itself and waited 250ms before calling this.
  // ── DEPRECATED: the AI meal chat now lives on the full-screen /meals/log route.
  // The inline chat modal below (guarded by `chatOpen`) is kept in place until
  // the new page is confirmed working. Delete this provider's chat block +
  // state + handlers + `AiAvatar` + `LoadingStatusMessage` + `parseMealMutation`
  // + `resolveMealV2Mutation` + `confirmMealMutation` + `handleSend` + the
  // `chatOpen` auto-slot effect + `useScrollLock(chatOpen)` + `chatRef` scroll
  // effects + `refundParseCredit` + `handleCancelPendingMeal` + the
  // `fetchTodayMessages` effect when the new /meals/log page is verified.
  if (intent === 'chat') navigate(`/meals/log?date=${targetDateStr}`);
  else if (intent === 'barcode') setBarcodeOpen(true);
  else if (intent === 'custom') setCustomOpen(true);
  else if (intent === 'photo') navigate('/meals/photo');
}, [navigate, targetDateStr]);

  // ── Date helpers ────────────────────────────────────────────────────────

  const dateKeyStr = targetDateStr;

  const getMealTime = (): Date => {
    const now = new Date();
    if (targetDateStr === getKolkataDateString(now)) return now;
    const offsetMs = msSinceKolkataMidnight(now);
    const midnight = kolkataDateStringToUtcMidnight(targetDateStr);
    return new Date(midnight.getTime() + offsetMs);
  };

  // ── Refund / cancel pending ─────────────────────────────────────────────

  const refundParseCredit = useCallback(async (pm: PendingMeal | null) => {
    if (!pm || pm.source !== 'llm' || !pm.request_id) return;
    try {
      const { data, error } = await supabase.functions.invoke('refund-parse-credit', { body: { request_id: pm.request_id } });
      if (error || !data || (data as { ok?: boolean }).ok !== true) return;
      toast({ type: 'success', message: 'Credit refunded', duration: 2000 });
    } catch (err) { console.error('[credits] refund threw', err); }
  }, [toast]);

  const handleCancelPendingMeal = useCallback(async () => {
    const pm = pendingMeal;
    if (!pm) return;
    setPendingMeal(null);
    await refundParseCredit(pm);
    await refetchCredits();
  }, [pendingMeal, refundParseCredit, refetchCredits]);

  // ── Confirm meal ────────────────────────────────────────────────────────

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
      haptics.success();
      if (source === 'manual') {
        analytics.trackEvent('Custom Meal Logged', { calories: data.calories } as any);
        setCustomOpen(false);
        addChatMessage({ role: 'ai', text: `✓ Logged Custom Meal: ${text}` });
        if (profile?.id) { void saveMessage(profile.id, { role: 'ai', text: `✓ Logged Custom Meal: ${text}` }).catch(() => {}); }
      } else {
        const foodsDetected = Array.isArray(data?.foods_detected) && data.foods_detected.length > 0 ? data.foods_detected.join(', ') : text;
        const responseText = `✓ Logged: ${foodsDetected}`;
        addChatMessage({ role: 'ai', text: responseText, data });
        if (profile?.id) { void saveMessage(profile.id, { role: 'ai', text: responseText, data }).catch(() => {}); }
        if (isGuest && shouldShowProtectProgress()) {
          const todayKey = new Date().toDateString();
          const todayCount = (useDailyNutrition(getKolkataDateString()).meals ?? []).filter((m: any) => new Date(m.meal_time).toDateString() === todayKey).length;
          if (todayCount >= PROTECT_PROGRESS_MEAL_THRESHOLD) window.setTimeout(() => setProtectOpen(true), 800);
        }
      }
    },
    onError: () => {
      addChatMessage({ role: 'ai', text: `⚠️ Failed to save meal. Please try again.` });
      if (profile?.id) { void saveMessage(profile.id, { role: 'ai', text: `⚠️ Failed to save meal. Please try again.` }).catch(() => {}); }
    },
    onSettled: () => { onMealSaved(dateKeyStr); },
  });

  // ── Parse mutations ─────────────────────────────────────────────────────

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
              } catch {}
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
      setLoading(false);
      const cameFromV2 = fromV2FallbackRef.current;
      fromV2FallbackRef.current = false;

      if (data._errorMessage) {
        analytics.trackEvent('AI Parse Failure', { error: data._errorMessage, input: text });
        refetchCredits();
        if (data._errorMessage.includes('Daily AI limit reached')) {
          setChatOpen(false);
          window.setTimeout(() => { setPendingCustomMealName(text); setPendingCustomMealReason('ai_limit'); setCustomOpen(true); }, 300);
          return;
        }
        setFailedMealError(data._errorMessage);
        setFailedMealText(null);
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
            setPendingMeal({
              text, data, source: 'kb', meal_source: (source ?? 'kb') as MealSource,
              creditsConsumed: false, assumptions: Array.isArray(data.assumptions) ? data.assumptions : undefined,
              needs_confirmation: true, was_ambiguous: true,
              items: Array.isArray(data.items) ? (data.items as Array<any>).map((i) => ({
                food_name: i.food_name ?? i.canonical_name ?? i.input_term ?? '',
                weight_basis: i.weight_basis, quantity_source: i.quantity_source,
                user_stated_state: i.user_stated_state, assumed_state: i.assumed_state, basis_assumption: i.basis_assumption,
              })) : undefined,
            });
            refetchCredits(); return;
          }
          toast({ type: 'success', message: `Logged ✓ ${Math.round(data.calories)} kcal · ${Math.round(data.protein)}g pro`, duration: 3000 });
          confirmMealMutation.mutate({ text, data, source: 'ai', meal_source: (source ?? 'kb') as MealSource, client_token: crypto.randomUUID() });
          refetchCredits();
        } else {
          setPendingMeal({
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
          });
          refetchCredits();
        }
      }
    },
    onError: (err: any) => {
      isSubmittingRef.current = false;
      autoRetryAttemptRef.current = 0;
      fromV2FallbackRef.current = false;
      setFailedMealError(err instanceof Error ? err.message : String(err));
      setFailedMealText(null);
      setLoading(false);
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
      setLoading(false);
      setPendingMeal({
        text, data: { calories: Math.round(data.totals.kcal), protein: Math.round(data.totals.protein * 10) / 10, fat: Math.round(data.totals.fat * 10) / 10, carbs: Math.round(data.totals.carbs * 10) / 10, fiber: data.totals.fiber },
        request_id: data.request_id, source: 'kb', meal_source: 'kb', creditsConsumed: false,
        lowConfidence: data.meal_confidence < 0.8, needs_confirmation: data.needs_confirmation === true,
        was_ambiguous: data.was_ambiguous === true, assumptions: data.assumptions,
        oil_review_needed: data.oil_review_needed === true || data.items.some(i => i.oil_review_needed),
        weight_basis_review_needed: data.weight_basis_review_needed === true,
        plausibility_review_needed: data.plausibility_review_needed === true,
        arithmetic_review_needed: data.arithmetic_review_needed === true,
        items: data.items.map(i => ({ food_name: i.canonical_name || i.input_term, weight_basis: i.weight_basis, quantity_source: i.quantity_source, user_stated_state: i.user_stated_state, assumed_state: i.assumed_state, basis_assumption: i.basis_assumption })),
      });
    },
    onError: (_err, text) => { fromV2FallbackRef.current = true; parseMealMutation.mutate(text); },
  });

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
    addChatMessage({ role: 'user', text });
    if (profile?.id) { void saveMessage(profile.id, { role: 'user', text }).catch(() => {}); }
    setLoading(true);
    if (import.meta.env.VITE_RESOLVE_V2_ENABLED === 'true') resolveMealV2Mutation.mutate(text);
    else parseMealMutation.mutate(text);
  }, [input, loading, selectedMealSlot, addChatMessage, parseMealMutation, resolveMealV2Mutation, profile?.id, setInput, setLoading]);

  // ── Barcode + custom handlers ───────────────────────────────────────────

  const handleBarcodeSave = (payload: { text: string; calories: number; protein: number; fat: number; carbs: number; fiber: number }) => {
    confirmMealMutation.mutate({ text: payload.text, data: { calories: payload.calories, protein: payload.protein, fat: payload.fat, carbs: payload.carbs, fiber: payload.fiber }, source: 'manual', meal_source: 'barcode', client_token: crypto.randomUUID() });
  };

  const handleScannerClosed = useCallback(() => {
    if (pendingBarcodeRef.current) { pendingBarcodeRef.current = null; setCustomOpen(true); }
  }, []);

  const handleCustomMealSave = (mealData: any, meta?: { barcode?: string; servingSizeGrams?: number }) => {
    const isBarcodeContribution = !!(meta?.barcode && meta.servingSizeGrams && meta.servingSizeGrams > 0);
    confirmMealMutation.mutate({
      text: mealData.meal_text,
      data: { calories: mealData.calories, protein: mealData.protein, fat: mealData.fat, carbs: mealData.carbs, fiber: mealData.fiber, meal_slot: mealData.meal_slot, tip: mealData.tip },
      source: 'manual',
      meal_source: isBarcodeContribution ? 'barcode' : 'manual',
      client_token: crypto.randomUUID(),
    });
    if (isBarcodeContribution) void contributeBarcode(meta!.barcode!, { meal_text: mealData.meal_text, calories: mealData.calories, protein: mealData.protein, fat: mealData.fat, carbs: mealData.carbs, fiber: mealData.fiber }, meta!.servingSizeGrams!);
  };

  // ── Chat derived ────────────────────────────────────────────────────────

  const chat = chatHistory.length > 0 ? chatHistory : [{ role: 'ai' as const, text: "What did you eat? I'll calculate the macros and give you coaching advice." }];

  // ── Context value ───────────────────────────────────────────────────────

  const ctxValue: MealLogLauncherContextType = {
    isOpen: sheetOpen,
    open,
    openForDate,
    close,
  };

  return (
    <MealLogLauncherContext.Provider value={ctxValue}>
      {children}

      <MealLogActionSheet
        isOpen={sheetOpen}
        onClose={close}
        onPhoto={() => handleSheetOption('photo')}
        onType={() => handleSheetOption('chat')}
        onBarcode={() => handleSheetOption('barcode')}
        onCustom={() => handleSheetOption('custom')}
      />

      {/* ── CHAT MODAL ── */}
      {createPortal(
        <AnimatePresence>
          {chatOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              style={{
                position: 'fixed',
                top: vvOffsetTop,
                left: 0,
                right: 0,
                height: vvHeight || '100dvh',
                background: 'rgba(0,0,0,0.7)',
                zIndex: 100,
                display: 'flex',
                alignItems: 'stretch',
                flexDirection: 'column',
              }}
              onClick={() => setChatOpen(false)}
            >
              <motion.div
                initial={{ y: '100%' }}
                animate={{ y: 0 }}
                exit={{ y: '100%' }}
                transition={{ type: 'spring', damping: 28, stiffness: 300 }}
                onClick={e => e.stopPropagation()}
                className="meal-modal-content"
                style={{ height: '100%', maxHeight: '100%', width: '100%', marginBottom: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
              >
                {/* Header */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 16px 4px', borderBottom: '0.5px solid rgba(255,255,255,0.08)', flexShrink: 0 }}>
                  <div style={{ minWidth: 0, paddingRight: '12px' }}>
                    <div style={{ fontSize: '16px', fontWeight: 700, lineHeight: 1.2, color: 'white', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Log a meal</div>
                    {!isKeyboardOpen && (
                      <div style={{ fontSize: '11px', color: 'rgba(235,235,245,0.45)', marginTop: '1px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Type naturally, I handle the rest</div>
                    )}
                  </div>
                  <button aria-label="Close modal" onClick={() => setChatOpen(false)} style={{ minWidth: '44px', minHeight: '44px', width: '44px', height: '44px', borderRadius: '50%', background: 'rgba(255,255,255,0.1)', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: 'white', flexShrink: 0 }}>
                    <X size={16} />
                  </button>
                </div>

                {/* Slot selector */}
                <div className="px-4 pt-2" style={{ flexShrink: 0 }}>
                  <div className="bg-[rgba(255,255,255,0.02)] rounded-[24px] p-1 flex gap-1 relative">
                    {([['breakfast', Sunrise, 'Breakfast', '6 AM - 12 PM'], ['lunch', Sun, 'Lunch', '12 PM - 6 PM'], ['dinner', Moon, 'Dinner', '6 PM - 10 PM'], ['snack', Coffee, 'Snack', 'Anytime']] as const).map(([slot, Icon, label, time]) => {
                      const isActive = selectedMealSlot === slot;
                      return (
                        <div key={slot} onClick={() => setSelectedMealSlot(slot as any)} className={cn('flex-1 flex flex-col items-center py-1 rounded-[20px] cursor-pointer transition-colors duration-200 relative z-10', isActive ? 'text-white font-medium' : 'text-[rgba(255,255,255,0.4)] bg-transparent')}>
                          {isActive && <motion.div layoutId="slotActive" className="absolute inset-0 bg-[rgba(255,255,255,0.1)] rounded-[24px] -z-10" transition={{ type: 'spring', stiffness: 400, damping: 30 }} />}
                          <Icon size={14} className="mb-1" />
                          <div className="text-[13px]">{label}</div>
                          <div className="text-[9px] text-[rgba(255,255,255,0.32)] font-normal">{time}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* AI status */}
                <div className="px-4 pt-1 flex items-center justify-center" style={{ flexShrink: 0 }}>
                  {aiStatus === 'offline' && (
                    <div className="flex items-center gap-2 text-[13px] text-[rgba(235,235,245,0.5)]">
                      <div className="w-1.5 h-1.5 rounded-full bg-[rgba(255,255,255,0.25)]" />
                      <span>AI Offline — Using Database</span>
                    </div>
                  )}
                  {aiStatus === 'online' && (
                    <div className="flex flex-col items-center gap-0.5 text-[13px] text-[rgba(235,235,245,0.5)]">
                      <div className="flex items-center gap-2">
                        <div className="w-1.5 h-1.5 rounded-full bg-[#D4FF00] shadow-[0_0_6px_#D4FF00] animate-pulse-glow" />
                        <span>AI Active</span>
                        {credits && (
                          <div className="flex items-center gap-1 text-[11px] font-medium text-[rgba(255,255,255,0.45)]">
                            <span className={cn('tabular-nums', credits.remaining === 0 && 'text-[#FF4D1C]', credits.remaining > 0 && credits.remaining <= 3 && 'text-[#D4FF00]')}>{credits.remaining}</span>
                            <span>/ {credits.limit} AI Credits</span>
                          </div>
                        )}
                      </div>
                      {!isKeyboardOpen && <span className="text-[9px] text-[rgba(255,255,255,0.3)] tracking-tight">Used only for AI parsing · KB is unlimited</span>}
                    </div>
                  )}
                </div>

                {credits && (
                  <div className="px-4 pt-2" style={{ flexShrink: 0 }}>
                    <AiLimitNudge
                      remaining={credits.remaining}
                      plan={plan}
                      onOpenCustomMeal={() => {
                        setPendingCustomMealName(input.trim());
                        setPendingCustomMealReason(null);
                        setChatOpen(false);
                        setTimeout(() => setCustomOpen(true), 300);
                      }}
                    />
                  </div>
                )}

                {/* Chat list */}
                <div ref={chatRef} style={{ flex: '1 1 0%', minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', WebkitOverflowScrolling: 'touch', padding: '10px 16px', display: 'flex', flexDirection: 'column', gap: '8px' } as React.CSSProperties}>
                  <AnimatePresence>
                    {chat.map((msg, i) => {
                      const isUser = msg.role === 'user';
                      return (
                        <motion.div key={i} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }} className={cn('flex w-full gap-2', isUser ? 'justify-end' : 'justify-start items-start')}>
                          {!isUser && <AiAvatar />}
                          <div className={cn('p-[10px_14px] text-[13px] leading-snug relative', isUser ? 'bg-[rgba(212,255,0,0.12)] border-[0.5px] border-[rgba(212,255,0,0.2)] text-white rounded-[20px] rounded-tr-sm max-w-[85%]' : 'bg-[rgba(255,255,255,0.02)] border-[0.5px] border-[rgba(255,255,255,0.05)] text-[rgba(255,255,255,0.85)] rounded-[20px] rounded-tl-sm max-w-[85%]')}>
                            <div className="whitespace-pre-wrap">{msg.text}</div>
                            {msg.data && (
                              <div className="flex gap-[6px] flex-wrap mt-[8px]">
                                <span className="text-[10px] bg-[rgba(255,77,28,0.12)] text-[#FF4D1C] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">~{msg.data.calories} kcal</span>
                                <span className="text-[10px] badge-lime px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">{msg.data.protein}g pro</span>
                                <span className="text-[10px] bg-[rgba(255,255,255,0.1)] text-[rgba(235,235,245,0.6)] px-2 py-0.5 rounded-full font-semibold">{msg.data.fat}g fat</span>
                                <span className="text-[10px] bg-[rgba(255,255,255,0.1)] text-[rgba(235,235,245,0.6)] px-2 py-0.5 rounded-full font-semibold">{msg.data.carbs}g carb</span>
                              </div>
                            )}
                          </div>
                        </motion.div>
                      );
                    })}
                    {loading && <LoadingStatusMessage />}
                    {pendingMeal && !loading && (
                      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="bg-[rgba(255,255,255,0.02)] border-[0.5px] border-[rgba(255,255,255,0.05)] text-[rgba(255,255,255,0.85)] rounded-[24px] rounded-tl-sm max-w-[90%] self-start p-[12px_16px] text-[14px] leading-relaxed">
                        <div className="font-semibold text-white mb-2">Here is the estimated nutrition. Would you like to log this?</div>
                        {pendingMeal.was_ambiguous && <AmbiguityIndicator wasAmbiguous={true} />}
                        <div className="flex gap-[6px] flex-wrap mb-[12px]">
                          <span className="text-[10px] bg-[rgba(255,77,28,0.12)] text-[#FF4D1C] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">~{pendingMeal.data.calories} kcal</span>
                          <span className="text-[10px] badge-lime px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">{pendingMeal.data.protein}g pro</span>
                          <span className="text-[10px] bg-[rgba(255,255,255,0.1)] text-[rgba(235,235,245,0.6)] px-2 py-0.5 rounded-full font-semibold">{pendingMeal.data.fat}g fat</span>
                          <span className="text-[10px] bg-[rgba(255,255,255,0.1)] text-[rgba(235,235,245,0.6)] px-2 py-0.5 rounded-full font-semibold">{pendingMeal.data.carbs}g carb</span>
                        </div>
                        <div className="flex gap-2">
                          <button onClick={() => confirmMealMutation.mutate({ text: pendingMeal.text, data: pendingMeal.data, source: 'ai', meal_source: pendingMeal.meal_source ?? 'ai', client_token: crypto.randomUUID() })} disabled={confirmMealMutation.isPending} className="flex-1 bg-[#D4FF00] text-black font-bold py-2 rounded-[12px] text-[13px]">
                            {confirmMealMutation.isPending ? 'Logging...' : 'Confirm'}
                          </button>
                          <button onClick={handleCancelPendingMeal} disabled={confirmMealMutation.isPending} className="flex-1 bg-[rgba(255,255,255,0.05)] text-white font-bold py-2 rounded-[12px] text-[13px]">Cancel</button>
                        </div>
                        <button type="button" onClick={() => setEditingPending(true)} disabled={confirmMealMutation.isPending} className="mt-2 flex w-full items-center justify-center gap-1.5 text-[12px] font-medium text-[rgba(255,255,255,0.45)] disabled:opacity-40">
                          <Pencil size={12} /> Edit estimate
                        </button>
                      </motion.div>
                    )}
                    {failedMealError && !loading && (
                      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="bg-[rgba(255,77,28,0.05)] border-[0.5px] border-[rgba(255,77,28,0.2)] text-[rgba(255,255,255,0.85)] rounded-[24px] rounded-tl-sm max-w-[90%] self-start p-[12px_16px] text-[14px]">
                        <div className="mb-3"><strong>Error:</strong> {failedMealError}</div>
                        <button onClick={() => { setFailedMealError(null); setFailedMealText(null); setRetryCount(0); }} className="bg-[rgba(255,255,255,0.05)] text-white font-bold py-2 px-4 rounded-[12px] text-[13px] w-full">Dismiss</button>
                      </motion.div>
                    )}
                    {failedMealText && !loading && (
                      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="bg-[rgba(255,77,28,0.05)] border-[0.5px] border-[rgba(255,77,28,0.2)] text-[rgba(255,255,255,0.85)] rounded-[24px] rounded-tl-sm max-w-[90%] self-start p-[12px_16px] text-[14px]">
                        {retryCount >= 2 ? (
                          <>
                            <div className="mb-3">AI is currently unable to identify this meal confidently. Please try entering a more descriptive meal.</div>
                            <button onClick={() => { setFailedMealText(null); setFailedMealError(null); setRetryCount(0); }} className="bg-[rgba(255,255,255,0.05)] text-white font-bold py-2 px-4 rounded-[12px] text-[13px] w-full">Dismiss</button>
                          </>
                        ) : (
                          <>
                            <div className="mb-3">We couldn't confidently identify this meal. Nothing has been logged. Please try again.</div>
                            <button onClick={() => { const text = failedMealText; setFailedMealText(null); setRetryCount(prev => prev + 1); autoRetryAttemptRef.current = 0; setLoading(true); parseMealMutation.mutate(text); }} className="bg-[#FF4D1C] text-white font-bold py-2 px-4 rounded-[12px] text-[13px] w-full">Retry</button>
                          </>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Composer */}
                <div className="glass-strong border-t border-[rgba(255,255,255,0.06)] px-4 py-2" style={{ flexShrink: 0, paddingBottom: isKeyboardOpen ? '8px' : 'calc(8px + env(safe-area-inset-bottom, 0px))' }}>
                  <div className="flex gap-3 items-center">
                    <div className="relative flex-1">
                      <input aria-label="Meal description" className="input-apple w-full text-[16px] placeholder:text-[rgba(255,255,255,0.3)] bg-[rgba(255,255,255,0.03)]" style={{ borderRadius: '16px', border: '0.5px solid rgba(255,255,255,0.15)', padding: '16px 18px' }} type="text" value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleSend()} onFocus={() => { requestAnimationFrame(() => { if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight; }); }} disabled={!selectedMealSlot} />
                      {selectedMealSlot && input.length === 0 && !loading && (
                        <div className="absolute inset-0 flex items-center px-[18px] text-[16px] text-[rgba(255,255,255,0.35)] pointer-events-none select-none" aria-hidden="true">
                          <TypingPlaceholder examples={MEAL_EXAMPLES} visible={true} />
                        </div>
                      )}
                    </div>
                    <motion.button whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.92 }} onPointerDown={(e) => e.preventDefault()} onClick={() => handleSend()} disabled={loading || !selectedMealSlot || !input.trim()} className="w-[52px] h-[52px] rounded-full flex items-center justify-center shrink-0 transition-colors" style={{ background: loading || !selectedMealSlot || !input.trim() ? 'rgba(212,255,0,0.3)' : '#D4FF00' }}>
                      {loading ? <Loader2 size={22} className="animate-spin text-black" /> : <ArrowRight size={22} strokeWidth={2.5} color="#0A0A0A" />}
                    </motion.button>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      <BarcodeScannerModal
        isOpen={barcodeOpen}
        onClose={() => setBarcodeOpen(false)}
        onConfirm={handleBarcodeSave}
        onManualAdd={(barcode) => { setPendingBarcode(barcode); pendingBarcodeRef.current = barcode; }}
        onExitComplete={handleScannerClosed}
      />

      <CustomMealModal
        isOpen={customOpen}
        onClose={() => { setCustomOpen(false); setPendingBarcode(null); pendingBarcodeRef.current = null; setPendingCustomMealName(''); setPendingCustomMealReason(null); }}
        onSave={handleCustomMealSave}
        defaultSlot={selectedMealSlot || undefined}
        initialBarcode={pendingBarcode ?? undefined}
        initialName={pendingCustomMealName || undefined}
        limitReachedBanner={pendingCustomMealReason === 'ai_limit'}
      />

      <PreCommitEditModal
        isOpen={editingPending && !!pendingMeal}
        onClose={() => setEditingPending(false)}
        initial={pendingMeal ? { meal_text: pendingMeal.text, calories: pendingMeal.data?.calories ?? 0, protein: pendingMeal.data?.protein ?? 0, fat: pendingMeal.data?.fat ?? 0, carbs: pendingMeal.data?.carbs ?? 0, fiber: pendingMeal.data?.fiber } : null}
        onSave={(updates) => {
          if (!pendingMeal) return;
          setPendingMeal({ ...pendingMeal, text: updates.meal_text, data: { ...pendingMeal.data, calories: updates.calories, protein: updates.protein, fat: updates.fat, carbs: updates.carbs, fiber: updates.fiber } });
          setEditingPending(false);
          haptics.tap();
          confirmMealMutation.mutate({ text: updates.meal_text, data: { ...pendingMeal.data, calories: updates.calories, protein: updates.protein, fat: updates.fat, carbs: updates.carbs, fiber: updates.fiber }, source: 'ai', meal_source: pendingMeal.meal_source ?? 'ai', client_token: crypto.randomUUID() });
        }}
      />

      <ProtectProgressSheet isOpen={protectOpen} onClose={() => setProtectOpen(false)} />
    </MealLogLauncherContext.Provider>
  );
}

export function useMealLogLauncher() {
  const ctx = useContext(MealLogLauncherContext);
  if (!ctx) throw new Error('useMealLogLauncher must be used within MealLogLauncherProvider');
  return ctx;
}
