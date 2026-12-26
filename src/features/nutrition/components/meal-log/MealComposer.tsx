import { forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { motion } from 'motion/react';
import { TypingPlaceholder } from '@/features/nutrition/components/TypingPlaceholder';
import { MEAL_EXAMPLES } from '@/features/nutrition/hooks/useMealLogMachine';
import { SPRING } from '@/shared/motion/tokens';

const MIN_ROWS = 2;
const MAX_ROWS = 6;
const LINE_HEIGHT = 26; // 18px font * ~1.45

export interface MealComposerProps {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  loading: boolean;
  disabled?: boolean;
  slotSelected: boolean;
  isTouchDevice: boolean;
  ariaLabel?: string;
  placeholderExamples?: readonly string[];
}

export const MealComposer = forwardRef<HTMLTextAreaElement, MealComposerProps>(
  function MealComposer(
    {
      value,
      onChange,
      onSend,
      loading,
      disabled = false,
      slotSelected,
      isTouchDevice,
      ariaLabel = 'Meal description',
      placeholderExamples = MEAL_EXAMPLES,
    },
    ref,
  ) {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);
    const [focused, setFocused] = useState(false);

    const setRefs = useCallback(
      (el: HTMLTextAreaElement | null) => {
        innerRef.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) (ref as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
      },
      [ref],
    );

    // Auto-grow between MIN_ROWS and MAX_ROWS.
    useEffect(() => {
      const el = innerRef.current;
      if (!el) return;
      el.style.height = 'auto';
      const min = LINE_HEIGHT * MIN_ROWS;
      const max = LINE_HEIGHT * MAX_ROWS;
      const next = Math.min(Math.max(el.scrollHeight, min), max);
      el.style.height = `${next}px`;
      el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
    }, [value]);

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key !== 'Enter') return;
      if (isTouchDevice) return;
      if (e.shiftKey) return;
      e.preventDefault();
      if (!loading && !disabled && slotSelected && value.trim()) onSend();
    };

    const buttonDisabled =
      loading || disabled || !slotSelected || value.trim().length === 0;

    return (
      <div className="meal-composer-card" data-focused={focused ? 'true' : 'false'}>
        <div className="meal-composer-inner">
          <div className="relative">
            <textarea
              ref={setRefs}
              aria-label={ariaLabel}
              className="meal-composer-textarea"
              rows={MIN_ROWS}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={handleKeyDown}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              disabled={!slotSelected}
            />
            {slotSelected && value.length === 0 && !loading && (
              <div
                className="pointer-events-none absolute inset-0 select-none px-0.5 pt-[2px] text-[18px] leading-[26px] tracking-[-0.01em] text-[rgba(255,255,255,0.28)]"
                aria-hidden="true"
              >
                <TypingPlaceholder examples={placeholderExamples} visible />
              </div>
            )}
          </div>

          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="hidden text-[11px] font-medium text-[rgba(255,255,255,0.32)] sm:inline">
              {isTouchDevice ? 'Tap Send to log' : 'Enter to send · Shift+Enter for a new line'}
            </span>
            <motion.button
              type="button"
              whileHover={buttonDisabled ? undefined : { scale: 1.03 }}
              whileTap={buttonDisabled ? undefined : { scale: 0.97 }}
              transition={SPRING.snappy}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                if (!buttonDisabled) onSend();
              }}
              disabled={buttonDisabled}
              aria-label="Send meal description"
              className="meal-composer-send"
            >
              {loading ? (
                <>
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  <span>Calculating…</span>
                </>
              ) : (
                <>
                  <span>Send</span>
                  <ArrowRight size={17} strokeWidth={2.5} aria-hidden="true" />
                </>
              )}
            </motion.button>
          </div>
        </div>
      </div>
    );
  },
);