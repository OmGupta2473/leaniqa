import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { ChevronLeft } from 'lucide-react';
import { useMealLogMachine } from '@/features/nutrition/hooks/useMealLogMachine';
import { MealTimeTabs } from '@/features/nutrition/components/meal-log/MealTimeTabs';
import { MealComposer } from '@/features/nutrition/components/meal-log/MealComposer';
import { ChatFeed } from '@/features/nutrition/components/meal-log/ChatFeed';
import { AiLimitNudge } from '@/features/nutrition/components/AiLimitNudge';
import { PreCommitEditModal } from '@/features/nutrition/components/PreCommitEditModal';
import { CustomMealModal } from '@/features/nutrition/components/CustomMealModal';
import { ProtectProgressSheet } from '@/features/auth/components/ProtectProgressSheet';
import { useVisualViewport, useKeyboardOpen } from '@/shared/hooks/useVisualViewport';
import { getKolkataDateString } from '@/shared/utils/timezone';
import { ConfirmSheet } from '@/features/gym/components/ui';

type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack';

function useIsTouchDevice(): boolean {
  const [isTouch, setIsTouch] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(pointer: coarse)');
    setIsTouch(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setIsTouch(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return isTouch;
}

export function MealLogPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const dateParam = searchParams.get('date');
  const targetDateStr =
    dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : getKolkataDateString();

  const {
    phase,
    pendingMeal,
    failedMealText,
    failedMealError,
    retryCount,
    editingPending,
    setEditingPending,
    input,
    setInput,
    loading,
    aiStatus,
    selectedMealSlot,
    setSelectedMealSlot,
    handleSend,
    handleRetry,
    dismissError,
    handleConfirmPending,
    handleCancelPendingMeal,
    discardPending,
    handleEditPendingSave,
    handleManualSave,
    confirmPending,
    chatHistory,
    credits,
    plan,
    protectOpen,
    setProtectOpen,
  } = useMealLogMachine(targetDateStr);

  const isTouchDevice = useIsTouchDevice();
  const isKeyboardOpen = useKeyboardOpen();
  useVisualViewport();

  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualInitialName, setManualInitialName] = useState('');
  const [manualLimitBanner, setManualLimitBanner] = useState(false);

  useEffect(() => {
    if (isTouchDevice) return;
    if (phase.kind === 'idle' && !loading) {
      const t = window.setTimeout(() => composerRef.current?.focus(), 120);
      return () => window.clearTimeout(t);
    }
  }, [phase.kind, loading, isTouchDevice]);

  useEffect(() => {
    if (phase.kind !== 'error') return;
    if (!phase.message.includes('Daily AI limit reached')) return;
    setManualInitialName(phase.text);
    setManualLimitBanner(true);
    setManualOpen(true);
    setInput('');
  }, [phase, setInput]);

  useEffect(() => {
    if (phase.kind !== 'error') return;
    if (phase.message.includes('Daily AI limit reached')) return;
    if (!input.trim() && phase.text) setInput(phase.text);
  }, [phase, input, setInput]);

  const hasPendingEstimate =
    pendingMeal != null && phase.kind === 'result' && !phase.autoLogged;

  const handleBack = useCallback(() => {
    if (hasPendingEstimate) {
      setLeaveOpen(true);
      return;
    }
    if (window.history.length > 1) navigate(-1);
    else navigate('/meals');
  }, [hasPendingEstimate, navigate]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (leaveOpen) { setLeaveOpen(false); return; }
        handleBack();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleBack, leaveOpen]);

  useEffect(() => {
    if (!hasPendingEstimate) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasPendingEstimate]);

  const onLeaveDiscard = useCallback(async () => {
    setLeaveOpen(false);
    await discardPending();
    if (window.history.length > 1) navigate(-1);
    else navigate('/meals');
  }, [discardPending, navigate]);

  const effectiveSlot = (selectedMealSlot ?? null) as MealSlot | null;

  const remaining = credits?.remaining ?? null;
  const creditTone =
    remaining == null ? 'muted' : remaining === 0 ? 'coral' : remaining <= 3 ? 'lime' : 'muted';

  // Tabs + credit pill + nudge live INSIDE the scroll area (top of the feed),
  // so the feed gets the entire area below the composer to scroll in.
  const feedHeader = (
    <>
      <MealTimeTabs value={effectiveSlot} onChange={(slot) => setSelectedMealSlot(slot)} />
      <div className="flex items-center justify-center pt-1">
        {aiStatus === 'offline' ? (
          <span className="meal-credit-pill">
            <span className="meal-credit-pill-dot" aria-hidden="true" />
            Using KB
          </span>
        ) : credits ? (
          <span
            className="meal-credit-pill"
            data-tone={creditTone}
            aria-label={`${credits.remaining} of ${credits.limit} AI credits remaining`}
          >
            <span className="meal-credit-pill-dot" aria-hidden="true" />
            {credits.remaining}
            <span style={{ opacity: 0.6 }}>/</span>
            {credits.limit} credits
          </span>
        ) : null}
      </div>
      {credits && credits.remaining <= 1 && (
        <AiLimitNudge
          remaining={credits.remaining}
          plan={plan}
          onOpenCustomMeal={() => {
            setManualInitialName(input.trim());
            setManualLimitBanner(false);
            setManualOpen(true);
          }}
        />
      )}
    </>
  );

  return (
    <MotionConfig reducedMotion="user">
      <main
        className="meal-log-canvas flex h-[100dvh] flex-col overflow-hidden text-white"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        {/* Centered column: header + composer + feed */}
        <div className="mx-auto flex min-h-0 w-full max-w-[720px] flex-1 flex-col">
          {/* Sticky top bar */}
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[rgba(255,255,255,0.08)] px-4 py-2.5">
            <button
              type="button"
              onClick={handleBack}
              aria-label="Back"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-[rgba(255,255,255,0.06)] text-white hover:bg-[rgba(255,255,255,0.1)]"
            >
              <ChevronLeft size={18} />
            </button>
            <div className="min-w-0 text-center">
              <div className="text-[16px] font-bold leading-tight">Log a meal</div>
              {!isKeyboardOpen && (
                <div className="mt-[1px] truncate text-[11px] text-[rgba(235,235,245,0.45)]">
                  Type naturally, I handle the rest
                </div>
              )}
            </div>
            <div className="h-11 w-11" aria-hidden="true" />
          </header>

          {/* Composer card — pinned at the top, shrink-0 */}
          <div className="shrink-0 px-4 pt-4 pb-3">
            <MealComposer
              ref={composerRef}
              value={input}
              onChange={setInput}
              onSend={handleSend}
              loading={loading}
              slotSelected={!!selectedMealSlot}
              isTouchDevice={isTouchDevice}
            />
          </div>

          {/* Feed wrapper — this is the critical part:
              flex flex-col + min-h-0 + flex-1 so ChatFeed's `flex-1 min-h-0
              overflow-y-auto` actually has a bounded height to scroll inside. */}
          <div className="flex min-h-0 flex-1 flex-col">
            <ChatFeed
              chatHistory={chatHistory}
              phase={phase}
              loading={loading}
              onConfirm={handleConfirmPending}
              onCancel={handleCancelPendingMeal}
              onEdit={() => setEditingPending(true)}
              confirmPending={confirmPending}
              retryCount={retryCount}
              onRetry={handleRetry}
              onDismissError={dismissError}
              failedMealText={failedMealText}
              failedMealError={failedMealError}
              header={feedHeader}
            />
          </div>
        </div>

        {/* PreCommitEditModal — same usage as the provider */}
        <PreCommitEditModal
          isOpen={editingPending && !!pendingMeal}
          onClose={() => setEditingPending(false)}
          initial={
            pendingMeal
              ? {
                  meal_text: pendingMeal.text,
                  calories: pendingMeal.data?.calories ?? 0,
                  protein: pendingMeal.data?.protein ?? 0,
                  fat: pendingMeal.data?.fat ?? 0,
                  carbs: pendingMeal.data?.carbs ?? 0,
                  fiber: pendingMeal.data?.fiber,
                }
              : null
          }
          onSave={handleEditPendingSave}
        />

        <CustomMealModal
          isOpen={manualOpen}
          onClose={() => {
            setManualOpen(false);
            setManualInitialName('');
            setManualLimitBanner(false);
          }}
          onSave={(mealData) => {
            handleManualSave(mealData);
            setManualOpen(false);
            setManualInitialName('');
            setManualLimitBanner(false);
          }}
          defaultSlot={selectedMealSlot || undefined}
          initialName={manualInitialName || undefined}
          limitReachedBanner={manualLimitBanner}
        />

        <ProtectProgressSheet
          isOpen={protectOpen}
          onClose={() => setProtectOpen(false)}
        />

        <ConfirmSheet
          isOpen={leaveOpen}
          onClose={() => setLeaveOpen(false)}
          title="You have an unconfirmed estimate"
          body="Confirm it, discard it (refunds the AI credit), or stay on this page."
          confirmLabel="Confirm"
          cancelLabel="Stay"
          onConfirm={() => {
            handleConfirmPending();
            setLeaveOpen(false);
          }}
          isLoading={confirmPending}
          tone="default"
        />
        {leaveOpen && (
          <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[120] flex justify-center p-4 pb-[calc(env(safe-area-inset-bottom)+16px)]">
            <button
              type="button"
              onClick={onLeaveDiscard}
              className="pointer-events-auto rounded-full bg-[rgba(255,77,28,0.15)] px-4 py-2 text-[13px] font-semibold text-[#FF4D1C] ring-1 ring-[rgba(255,77,28,0.35)]"
            >
              Discard & refund credit
            </button>
          </div>
        )}
      </main>
    </MotionConfig>
  );
}