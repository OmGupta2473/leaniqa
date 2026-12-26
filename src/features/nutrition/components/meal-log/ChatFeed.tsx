import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Loader2 } from 'lucide-react';
import { ChatTurn } from './ChatTurn';
import { MacroResultCard } from './MacroResultCard';
import { LOADING_MESSAGES } from '@/features/nutrition/hooks/useMealLogMachine';
import { EASE_OUT } from '@/shared/motion/tokens';
import type { ChatMessage } from '@/app/store/chatStore';
import type { MachinePhase } from '@/features/nutrition/hooks/useMealLogMachine';

function AiAvatar({ pulsing = false }: { pulsing?: boolean }) {
    return (
        <motion.div
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.35, ease: [...EASE_OUT] }}
            className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center overflow-hidden bg-[rgba(10,10,12,0.65)] ring-1 ring-[rgba(212,255,0,0.30)] ${pulsing ? 'ai-avatar-pulse' : ''}`}
            aria-hidden="true"
        >
            <img src="/LQ-64.png" alt="" className="w-full h-full object-contain" loading="eager" draggable={false} style={{ padding: 2 }} />
        </motion.div>
    );
}

function LoadingStatusMessage() {
    const [index, setIndex] = React.useState(0);
    React.useEffect(() => {
        const t = setInterval(() => setIndex((prev) => (prev + 1) % LOADING_MESSAGES.length), 1500);
        return () => clearInterval(t);
    }, []);
    return (
        <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex w-full items-start justify-start gap-2"
        >
            <AiAvatar pulsing />
            <div className="max-w-[85%] rounded-[24px] rounded-tl-sm border-[0.5px] border-[rgba(255,255,255,0.05)] bg-[rgba(255,255,255,0.02)] p-[10px_14px] text-[13px] text-[rgba(255,255,255,0.85)] flex items-center gap-[8px]">
                <Loader2 size={16} className="animate-spin text-[#D4FF00]" />
                <motion.span
                    key={index}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    className="inline-block"
                >
                    {LOADING_MESSAGES[index]}
                </motion.span>
            </div>
        </motion.div>
    );
}

export interface ChatFeedProps {
    chatHistory: ChatMessage[];
    phase: MachinePhase;
    loading: boolean;
    onConfirm: () => void;
    onCancel: () => void;
    onEdit: () => void;
    confirmPending: boolean;
    retryCount: number;
    onRetry: () => void;
    onDismissError: () => void;
    failedMealText: string | null;
    failedMealError: string | null;
    header?: React.ReactNode;
}

const BOTTOM_EPSILON = 48;
const FOLLOW_WINDOW_MS = 900;

export const ChatFeed = forwardRef<HTMLDivElement, ChatFeedProps>(function ChatFeed(
    {
        chatHistory,
        phase,
        loading,
        onConfirm,
        onCancel,
        onEdit,
        confirmPending,
        retryCount,
        onRetry,
        onDismissError,
        failedMealText,
        failedMealError,
        header,
    },
    ref,
) {
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    /** The turns wrapper — the only subtree that should trigger auto-scroll.
     *  Header (tabs, credit pill) mutations are deliberately ignored so a
     *  meal-time tab tap never yanks the feed to the bottom. */
    const turnsRef = useRef<HTMLDivElement | null>(null);
    const wasAtBottomRef = useRef(true);
    const followUntilRef = useRef(0);
    const followRafRef = useRef<number | null>(null);
    const followActiveRef = useRef(false);

    const isAtBottom = useCallback((): boolean => {
        const el = scrollRef.current;
        if (!el) return true;
        const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
        return distance <= BOTTOM_EPSILON;
    }, []);

    const scrollToRealBottom = useCallback(() => {
        const el = scrollRef.current;
        const content = contentRef.current;
        if (!el || !content) return;
        const last = content.lastElementChild as HTMLElement | null;
        let target = el.scrollHeight;
        if (last) {
            const containerRect = el.getBoundingClientRect();
            const lastRect = last.getBoundingClientRect();
            const visualBottom = lastRect.bottom - containerRect.top + el.scrollTop;
            target = Math.max(target, visualBottom);
        }
        el.scrollTop = Math.max(0, target - el.clientHeight);
    }, []);

    const openFollowWindow = useCallback(() => {
        followUntilRef.current = performance.now() + FOLLOW_WINDOW_MS;
        followActiveRef.current = true;
        if (followRafRef.current != null) return;
        const tick = () => {
            const now = performance.now();
            if (now >= followUntilRef.current) {
                followRafRef.current = null;
                followActiveRef.current = false;
                wasAtBottomRef.current = isAtBottom();
                return;
            }
            scrollToRealBottom();
            followRafRef.current = requestAnimationFrame(tick);
        };
        followRafRef.current = requestAnimationFrame(tick);
    }, [scrollToRealBottom, isAtBottom]);

    useImperativeHandle(ref, () => scrollRef.current as HTMLDivElement, []);

    // Trigger + follow on every meaningful chat-content change.
    // NOTE: selectedMealSlot is NOT a dep — a tab tap must not scroll.
    useEffect(() => {
        if (wasAtBottomRef.current) {
            scrollToRealBottom();
            openFollowWindow();
        }
    }, [
        chatHistory.length,
        loading,
        phase.kind,
        failedMealError,
        failedMealText,
        retryCount,
        scrollToRealBottom,
        openFollowWindow,
    ]);

    // Track scroll position so the gate stays honest as the user reads.
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const onScroll = () => {
            if (followActiveRef.current) return;
            wasAtBottomRef.current = isAtBottom();
        };
        el.addEventListener('scroll', onScroll, { passive: true });
        return () => el.removeEventListener('scroll', onScroll);
    }, [isAtBottom]);

    // Content-size changes — ONLY on the turns wrapper (hero card rise/settle,
    // loading text swap, count-ups, image loads). Header size changes are not
    // observed.
    useEffect(() => {
        const turns = turnsRef.current;
        if (!turns || typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(() => {
            if (wasAtBottomRef.current) {
                scrollToRealBottom();
                openFollowWindow();
            }
        });
        ro.observe(turns);
        return () => ro.disconnect();
    }, [scrollToRealBottom, openFollowWindow]);

    // Viewport-size changes (keyboard open/close, orientation).
    useEffect(() => {
        const el = scrollRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(() => {
            if (wasAtBottomRef.current) scrollToRealBottom();
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, [scrollToRealBottom]);

    // DOM mutations — ONLY inside the turns wrapper. Tab pill mount/unmount and
    // credit-pill text updates live in the header, outside turnsRef → ignored.
    useEffect(() => {
        const turns = turnsRef.current;
        if (!turns || typeof MutationObserver === 'undefined') return;
        const mo = new MutationObserver(() => {
            if (wasAtBottomRef.current) {
                scrollToRealBottom();
                openFollowWindow();
            }
        });
        mo.observe(turns, { childList: true, subtree: true, characterData: true });
        return () => mo.disconnect();
    }, [scrollToRealBottom, openFollowWindow]);

    // Cleanup the follow rAF on unmount.
    useEffect(() => {
        return () => {
            if (followRafRef.current != null) cancelAnimationFrame(followRafRef.current);
        };
    }, []);

    // Initial pin on mount.
    useEffect(() => {
        scrollToRealBottom();
        openFollowWindow();
    }, [scrollToRealBottom, openFollowWindow]);

    const chat = chatHistory.length > 0
        ? chatHistory
        : [{ role: 'ai' as const, text: "What did you eat? I'll calculate the macros and give you coaching advice.", weekKey: '' }];

    return (
        <div
            ref={scrollRef}
            className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden"
            style={{
                overscrollBehavior: 'contain',
                WebkitOverflowScrolling: 'touch',
                touchAction: 'pan-y',
                overflowAnchor: 'none',
            }}
        >
            <div ref={contentRef} className="flex flex-col">
                {header && (
                    <div className="sticky top-0 z-10 flex flex-col gap-2 bg-[#0A0A0A]/90 px-4 pt-2 pb-2 backdrop-blur-xl">
                        {header}
                    </div>
                )}

                {/* turnsRef — the ONLY subtree whose mutations/resizes trigger scroll. */}
                <div ref={turnsRef} className="flex flex-col gap-2 px-4 py-2.5">
                    <AnimatePresence initial={false}>
                        {chat.map((msg, i) => (
                            <ChatTurn key={`${i}-${msg.text.slice(0, 8)}`} message={msg} index={i} />
                        ))}

                        {loading && <LoadingStatusMessage key="loading" />}

                        {phase.kind === 'result' && !phase.autoLogged && (
                            <div key="result" className="self-stretch">
                                <MacroResultCard
                                    pending={phase.pending}
                                    onConfirm={onConfirm}
                                    onCancel={onCancel}
                                    onEdit={onEdit}
                                    confirmPending={confirmPending}
                                />
                            </div>
                        )}

                        {failedMealError && !loading && (
                            <motion.div
                                key="error"
                                initial={{ opacity: 0, y: 8 }}
                                animate={{ opacity: 1, y: 0 }}
                                className="max-w-[90%] self-start rounded-[24px] rounded-tl-sm border-[0.5px] border-[rgba(255,77,28,0.2)] bg-[rgba(255,77,28,0.05)] p-[12px_16px] text-[14px] text-[rgba(255,255,255,0.85)]"
                            >
                                <div className="mb-3"><strong>Error:</strong> {failedMealError}</div>
                                <button
                                    type="button"
                                    onClick={onDismissError}
                                    className="w-full rounded-[12px] bg-[rgba(255,255,255,0.05)] px-4 py-2 text-[13px] font-bold text-white"
                                >
                                    Dismiss
                                </button>
                            </motion.div>
                        )}

                        {failedMealText && !loading && (
                            <motion.div
                                key="failed-text"
                                initial={{ opacity: 0, y: 8 }}
                                animate={{ opacity: 1, y: 0 }}
                                className="max-w-[90%] self-start rounded-[24px] rounded-tl-sm border-[0.5px] border-[rgba(255,77,28,0.2)] bg-[rgba(255,77,28,0.05)] p-[12px_16px] text-[14px] text-[rgba(255,255,255,0.85)]"
                            >
                                {retryCount >= 2 ? (
                                    <>
                                        <div className="mb-3">AI is currently unable to identify this meal confidently. Please try entering a more descriptive meal.</div>
                                        <button
                                            type="button"
                                            onClick={onDismissError}
                                            className="w-full rounded-[12px] bg-[rgba(255,255,255,0.05)] px-4 py-2 text-[13px] font-bold text-white"
                                        >
                                            Dismiss
                                        </button>
                                    </>
                                ) : (
                                    <>
                                        <div className="mb-3">We couldn't confidently identify this meal. Nothing has been logged. Please try again.</div>
                                        <button
                                            type="button"
                                            onClick={onRetry}
                                            className="w-full rounded-[12px] bg-[#FF4D1C] px-4 py-2 text-[13px] font-bold text-white"
                                        >
                                            Retry
                                        </button>
                                    </>
                                )}
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>

                <div style={{ height: 'calc(env(safe-area-inset-bottom, 0px) + 12px)' }} aria-hidden="true" />
            </div>
        </div>
    );
});