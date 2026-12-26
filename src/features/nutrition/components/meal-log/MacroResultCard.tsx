import { useEffect, useRef, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import { Check, Pencil, X, AlertTriangle } from 'lucide-react';
import { cn } from '@/shared/utils/utils';
import { SPRING } from '@/shared/motion/tokens';
import { AmbiguityIndicator } from '@/features/nutrition/components/AmbiguityIndicator';
import type { PendingMeal } from '@/features/nutrition/hooks/useMealLogMachine';

export interface MacroResultCardProps {
  pending: PendingMeal;
  onConfirm: () => void;
  onCancel: () => void;
  onEdit: () => void;
  confirmPending: boolean;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

function useCountUp(to: number, durationMs: number, enabled: boolean): number {
  const [value, setValue] = useState(enabled ? 0 : to);
  const rafRef = useRef<number | null>(null);
  const startRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) {
      setValue(to);
      return;
    }
    startRef.current = performance.now();
    setValue(0);
    const tick = (now: number) => {
      const t = Math.min(1, (now - (startRef.current ?? now)) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setValue(Math.round(to * eased));
      if (t < 1) rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, [to, durationMs, enabled]);

  return value;
}

export function MacroResultCard({
  pending,
  onConfirm,
  onCancel,
  onEdit,
  confirmPending,
}: MacroResultCardProps) {
  const reduced = usePrefersReducedMotion();
  const kcal = Math.round(pending.data?.calories ?? 0);
  const protein = Math.round((pending.data?.protein ?? 0) * 10) / 10;
  const fat = Math.round((pending.data?.fat ?? 0) * 10) / 10;
  const carbs = Math.round((pending.data?.carbs ?? 0) * 10) / 10;
  const fiber = pending.data?.fiber != null ? Math.round(pending.data.fiber * 10) / 10 : null;

  const displayKcal = useCountUp(kcal, 900, !reduced);

  const showReview =
    pending.lowConfidence ||
    pending.needs_confirmation ||
    pending.was_ambiguous ||
    pending.oil_review_needed ||
    pending.weight_basis_review_needed ||
    pending.plausibility_review_needed ||
    pending.arithmetic_review_needed;

  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        layoutId={`meal-result-${pending.text}`}
        initial={reduced ? { opacity: 0 } : { opacity: 0, y: 48, scale: 0.96 }}
        animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
        exit={reduced ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.98 }}
        transition={reduced ? { duration: 0.15 } : SPRING.sheet}
        className="w-full rounded-[24px] border border-[rgba(255,255,255,0.08)] bg-[rgba(22,22,24,0.97)] p-5 shadow-[0_24px_64px_-24px_rgba(0,0,0,0.8)] backdrop-blur-2xl"
        role="region"
        aria-label="Estimated nutrition"
        aria-live="polite"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[rgba(255,255,255,0.45)]">
              Estimated
            </div>
            <div className="mt-1 text-[15px] font-semibold text-white leading-snug break-words">
              {pending.text}
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel and refund"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[rgba(255,255,255,0.06)] text-[rgba(255,255,255,0.6)] hover:bg-[rgba(255,255,255,0.1)] hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        {/* Big calories */}
        <div className="mt-4 flex items-baseline gap-2">
          <span className="text-[44px] font-bold tabular-nums leading-none tracking-tight text-white">
            {reduced ? kcal : displayKcal}
          </span>
          <span className="text-[14px] font-medium text-[rgba(255,255,255,0.5)]">kcal</span>
        </div>

        {/* Macro chips */}
        <div className="mt-3 flex flex-wrap gap-2">
          <span className="text-[11px] badge-lime px-2.5 py-1 rounded-full font-bold uppercase tracking-wider">{protein}g pro</span>
          <span className="text-[11px] bg-[rgba(255,255,255,0.1)] text-[rgba(235,235,245,0.7)] px-2.5 py-1 rounded-full font-semibold">{carbs}g carb</span>
          <span className="text-[11px] bg-[rgba(255,255,255,0.1)] text-[rgba(235,235,245,0.7)] px-2.5 py-1 rounded-full font-semibold">{fat}g fat</span>
          {fiber != null && (
            <span className="text-[11px] bg-[rgba(255,255,255,0.1)] text-[rgba(235,235,245,0.7)] px-2.5 py-1 rounded-full font-semibold">{fiber}g fiber</span>
          )}
        </div>

        {/* Items */}
        {Array.isArray(pending.data?.items) && pending.data.items.length > 0 && (
          <ul className="mt-4 space-y-1.5">
            {pending.data.items.slice(0, 6).map((it: any, i: number) => (
              <li key={i} className="flex items-center justify-between gap-2 text-[13px] text-[rgba(255,255,255,0.75)]">
                <span className="min-w-0 truncate">{it.canonical_name ?? it.food_name ?? it.input_term ?? 'Item'}</span>
                <span className="shrink-0 tabular-nums text-[rgba(255,255,255,0.5)]">
                  {Math.round(it.kcal ?? 0)} kcal
                </span>
              </li>
            ))}
          </ul>
        )}

        {/* Assumptions */}
        {Array.isArray(pending.assumptions) && pending.assumptions.length > 0 && (
          <div className="mt-4 rounded-xl border border-[rgba(255,255,255,0.06)] bg-[rgba(255,255,255,0.02)] p-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[rgba(255,255,255,0.45)]">
              Assumptions
            </div>
            <ul className="mt-1.5 space-y-1">
              {pending.assumptions.map((a, i) => (
                <li key={i} className="text-[12.5px] leading-snug text-[rgba(255,255,255,0.65)]">• {a}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Ambiguity / review */}
        {pending.was_ambiguous && (
          <div className="mt-3">
            <AmbiguityIndicator wasAmbiguous />
          </div>
        )}
        {showReview && !pending.was_ambiguous && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-[rgba(255,179,71,0.25)] bg-[rgba(255,179,71,0.08)] p-3 text-[12px] leading-relaxed text-[#FFB347]">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>
              {pending.needs_confirmation
                ? 'Please confirm the estimate before logging.'
                : 'Low confidence — review the estimate before logging.'}
            </span>
          </div>
        )}

        {/* Actions */}
        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            onClick={onConfirm}
            disabled={confirmPending}
            className={cn(
              'flex h-12 w-full items-center justify-center gap-2 rounded-full text-[14.5px] font-bold',
              confirmPending
                ? 'bg-[rgba(212,255,0,0.3)] text-[rgba(10,10,10,0.6)]'
                : 'bg-[#D4FF00] text-black active:scale-[0.98]',
            )}
          >
            <Check size={16} strokeWidth={2.5} />
            {confirmPending ? 'Logging…' : 'Confirm'}
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onEdit}
              disabled={confirmPending}
              className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full bg-[rgba(255,255,255,0.06)] text-[13px] font-semibold text-white hover:bg-[rgba(255,255,255,0.1)]"
            >
              <Pencil size={13} /> Edit estimate
            </button>
            <button
              type="button"
              onClick={onCancel}
              disabled={confirmPending}
              className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full bg-[rgba(255,255,255,0.06)] text-[13px] font-semibold text-[rgba(255,255,255,0.7)] hover:bg-[rgba(255,255,255,0.1)]"
            >
              Cancel
            </button>
          </div>
        </div>
      </motion.div>
    </MotionConfig>
  );
}