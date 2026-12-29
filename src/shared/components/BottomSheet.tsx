import { ReactNode, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';

import { useScrollLock } from '@/shared/hooks/useScrollLock';
import { slideUpVariants } from '@/features/reports/components/motion';

interface BottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  children: ReactNode;
  maxHeight?: string;
  manageFocus?: boolean;
  labelledBy?: string;
  contentScroll?: boolean;
}

export function BottomSheet({
  isOpen,
  onClose,
  children,
  maxHeight = '90dvh',
  manageFocus = false,
  labelledBy,
  contentScroll = true,
}: BottomSheetProps) {
  useScrollLock(isOpen);
  const sheetContentRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isOpen && sheetContentRef.current) {
      sheetContentRef.current.scrollTop = 0;
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !manageFocus) return;

    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const panel = panelRef.current;
    // Bug B: move focus to the panel (tabIndex -1) — never an input — so the
    // mobile keyboard doesn't auto-open in sheets with a search field.
    // Skip when focus is already inside (e.g. the sheet is re-rendering).
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      openerRef.current?.focus();
    };
  }, [isOpen, onClose, manageFocus]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          ref={panelRef}
          role={manageFocus ? 'dialog' : undefined}
          aria-modal={manageFocus ? true : undefined}
          aria-labelledby={manageFocus ? labelledBy : undefined}
          tabIndex={manageFocus ? -1 : undefined}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.55)',
            zIndex: 100,
            display: 'flex',
            alignItems: 'center',
            padding: 'env(safe-area-inset-top) 16px env(safe-area-inset-bottom) 16px',
            ...(manageFocus ? { outline: 'none' } : null),
          }}
          onClick={onClose}
        >
          <motion.div
            variants={slideUpVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '480px',
              margin: '0 auto',
              background: 'rgba(22,22,24,0.90)',
              backdropFilter: 'blur(48px) saturate(180%)',
              WebkitBackdropFilter: 'blur(48px) saturate(180%)',
              borderRadius: '24px',
              border: '0.5px solid rgba(255,255,255,0.08)',
              maxHeight,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 24px 64px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.06)',
            }}
          >
            <div
              style={{
                width: '32px',
                height: '3.5px',
                background: 'rgba(255,255,255,0.18)',
                borderRadius: '99px',
                margin: '8px auto 0',
                display: 'block',
                flexShrink: 0,
              }}
            />
            <div
              ref={sheetContentRef}
              style={{ overflowY: contentScroll === false ? 'hidden' : 'auto',paddingBottom: '16px',...(contentScroll === false
                  ? { display: 'flex', flexDirection: 'column', minHeight: 0 }
                  : null), }}
            >
              {children}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}