import { ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { useScrollLock } from '@/shared/hooks/useScrollLock';
import { springTap } from '@/features/reports/components/motion';
import { cn } from '@/shared/utils/utils';

/* ── Segmented tabs ─────────────────────────────────────────────────── */

export interface SegmentedTabItem<T extends string> {
  id: T;
  label: string;
}

export function SegmentedTabs<T extends string>({
  tabs,
  active,
  onChange,
  ariaLabel,
  layoutId = 'segmented-tab-pill',
}: {
  tabs: SegmentedTabItem<T>[];
  active: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
  layoutId?: string;
}) {
  return (
    <div role="tablist" aria-label={ariaLabel} className="gym-segmented-tabs">
      {tabs.map((tab) => {
        const isActive = active === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className="gym-segmented-tab"
            data-active={isActive}
          >
            {isActive && (
              <motion.span
                layoutId={layoutId}
                className="gym-segmented-tab-pill"
                transition={springTap}
              />
            )}
            <span className="gym-segmented-tab-label">{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ── Section card ───────────────────────────────────────────────────── */

export function SectionCard({
  children,
  title,
  caption,
  action,
  className,
}: {
  children: ReactNode;
  title?: string;
  caption?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('gym-glass gym-stack', className)}>
      {(title || caption || action) && (
        <header className="gym-section-head">
          <div className="gym-section-head-text">
            {title && <h2 className="gym-card-title">{title}</h2>}
            {caption && <p className="gym-caption">{caption}</p>}
          </div>
          {action && <div className="gym-section-head-action">{action}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/* ── Stat card ──────────────────────────────────────────────────────── */

export function StatCard({
  label,
  value,
  caption,
  icon,
}: {
  label: string;
  value: ReactNode;
  caption?: string;
  icon?: ReactNode;
}) {
  return (
    <div className="gym-stat-card">
      <div className="gym-stat-card-head">
        <span className="gym-stat-card-label">{label}</span>
        {icon && (
          <span className="gym-stat-card-icon" aria-hidden="true">
            {icon}
          </span>
        )}
      </div>
      <div className="gym-stat-card-value">{value}</div>
      {caption && <div className="gym-stat-card-caption">{caption}</div>}
    </div>
  );
}

/* ── Empty state ────────────────────────────────────────────────────── */

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon?: ReactNode;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="gym-empty-state">
      {icon && (
        <div className="gym-empty-state-icon" aria-hidden="true">
          {icon}
        </div>
      )}
      <h3 className="gym-empty-state-title">{title}</h3>
      <p className="gym-empty-state-body">{body}</p>
      {action && <div className="gym-empty-state-action">{action}</div>}
    </div>
  );
}

/* ── Skeleton ───────────────────────────────────────────────────────── */

export function Skeleton({
  width,
  height,
  radius,
  className,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  className?: string;
}) {
  return (
    <div
      className={cn('gym-skeleton', className)}
      style={{ width, height, borderRadius: radius }}
      aria-hidden="true"
    />
  );
}

export function SkeletonRows({ count = 3 }: { count?: number }) {
  return (
    <div role="status" aria-label="Loading" aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="gym-skeleton-row" aria-hidden="true">
          <Skeleton width={44} height={44} radius={14} />
          <div className="gym-skeleton-row-lines">
            <Skeleton width="60%" height={14} />
            <Skeleton width="40%" height={12} />
          </div>
        </div>
      ))}
    </div>
  );
}

/* ── Status chip ────────────────────────────────────────────────────── */

export type StatusChipTone =
  | 'active'
  | 'paused'
  | 'pending'
  | 'expired'
  | 'neutral'
  | 'info';

export function StatusChip({
  tone,
  children,
  icon,
}: {
  tone: StatusChipTone;
  children: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <span className={cn('gym-status-chip', `gym-status-chip-${tone}`)}>
      {icon && (
        <span className="gym-status-chip-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      {children}
    </span>
  );
}

/* ── Confirm sheet (bottom sheet on mobile, centered modal on desktop) */

export function ConfirmSheet({
  isOpen,
  onClose,
  title,
  body,
  confirmLabel,
  cancelLabel = 'Cancel',
  onConfirm,
  isLoading = false,
  tone = 'danger',
}: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  isLoading?: boolean;
  tone?: 'danger' | 'default';
}) {
  useScrollLock(isOpen);
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 640px)');
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className={cn('gym-confirm-backdrop', isDesktop && 'is-desktop')}
          onClick={onClose}
        >
          <motion.div
            initial={
              isDesktop ? { opacity: 0, scale: 0.96 } : { opacity: 0, y: '100%' }
            }
            animate={
              isDesktop ? { opacity: 1, scale: 1 } : { opacity: 1, y: 0 }
            }
            exit={
              isDesktop ? { opacity: 0, scale: 0.96 } : { opacity: 0, y: '100%' }
            }
            transition={
              isDesktop
                ? { duration: 0.25, ease: [0.16, 1, 0.3, 1] }
                : { type: 'spring', stiffness: 320, damping: 32, mass: 0.9 }
            }
            className="gym-confirm-surface"
            onClick={(e) => e.stopPropagation()}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="gym-confirm-title"
            aria-describedby="gym-confirm-body"
          >
            <h2 id="gym-confirm-title" className="gym-card-title">
              {title}
            </h2>
            <p id="gym-confirm-body" className="gym-caption">
              {body}
            </p>
            <div className="gym-confirm-actions">
              <button
                type="button"
                onClick={onClose}
                disabled={isLoading}
                className="gym-secondary-btn"
              >
                {cancelLabel}
              </button>
              <button
                type="button"
                onClick={onConfirm}
                disabled={isLoading}
                className={
                  tone === 'danger' ? 'gym-danger-btn' : 'gym-primary-btn'
                }
                aria-busy={isLoading || undefined}
              >
                {isLoading ? 'Working…' : confirmLabel}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}