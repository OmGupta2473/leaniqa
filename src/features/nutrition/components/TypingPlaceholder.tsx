import { useEffect, useState } from 'react';

interface TypingPlaceholderProps {
  /** Examples cycled through. Must be non-empty when visible. */
  examples: readonly string[];
  /** Parent-controlled: hide while loading, hide once user types. */
  visible: boolean;
  /** Milliseconds per character while typing. */
  typingSpeedMs?: number;
  /** Milliseconds per character while deleting (faster than typing). */
  deletingSpeedMs?: number;
  /** How long the full example is held before deleting. */
  holdMs?: number;
  /** Pause between one example finishing deletion and the next starting. */
  betweenMs?: number;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

/**
 * Character-by-character typing + backspace placeholder.
 *
 * Rendered as an absolutely-positioned overlay inside a `relative` input
 * wrapper. `pointer-events-none` so clicks pass through to the input.
 * `aria-hidden` because the input's `aria-label` already conveys its
 * purpose — the animation is decorative guidance for sighted users.
 */
export function TypingPlaceholder({
  examples,
  visible,
  typingSpeedMs = 55,
  deletingSpeedMs = 22,
  holdMs = 2100,
  betweenMs = 400,
}: TypingPlaceholderProps) {
  const [text, setText] = useState('');
  const [phase, setPhase] = useState<'typing' | 'deleting'>('typing');
  const [index, setIndex] = useState(0);
  const reduced = usePrefersReducedMotion();

  // When visibility flips on (modal opens, or user clears input), reset so
  // the animation restarts from a clean state every time.
  useEffect(() => {
    if (!visible) return;
    setText('');
    setPhase('typing');
    setIndex(0);
  }, [visible]);

  useEffect(() => {
    if (!visible) return;

    // Reduced-motion users get one static example, no animation.
    if (reduced) {
      setText(examples[0] ?? '');
      return;
    }

    const target = examples[index] ?? '';

    if (phase === 'typing') {
      if (text === target) {
        const t = window.setTimeout(() => setPhase('deleting'), holdMs);
        return () => window.clearTimeout(t);
      }
      const t = window.setTimeout(() => {
        setText(target.slice(0, text.length + 1));
      }, typingSpeedMs);
      return () => window.clearTimeout(t);
    }

    // Deleting phase.
    if (text === '') {
      const t = window.setTimeout(() => {
        setIndex((i) => (i + 1) % examples.length);
        setPhase('typing');
      }, betweenMs);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => {
      setText(text.slice(0, -1));
    }, deletingSpeedMs);
    return () => window.clearTimeout(t);
  }, [
    text,
    phase,
    index,
    visible,
    examples,
    typingSpeedMs,
    deletingSpeedMs,
    holdMs,
    betweenMs,
    reduced,
  ]);

  if (!visible) return null;

  return (
    <span aria-hidden="true">
      {text}
      <span className="typing-cursor" />
    </span>
  );
}