import { motion, AnimatePresence } from 'motion/react';
import { AlertTriangle, Check, CheckCircle2, UserRound, X } from 'lucide-react';
import { EmptyState, SkeletonRows } from './ui';

export interface RequestRow {
  request_id: string;
  requester_name: string;
  requested_at: string;
}

export function RequestsPanel({
  requests,
  isLoading,
  errorMessage,
  onRetry,
  onApprove,
  onReject,
  isDeciding,
}: {
  requests: RequestRow[];
  isLoading: boolean;
  errorMessage: string | null;
  onRetry: () => void;
  onApprove: (requestId: string) => void;
  onReject: (requestId: string) => void;
  isDeciding: boolean;
}) {
  return (
    <section className="gym-glass gym-stack">
      <header>
        <h2 className="gym-card-title">Join requests</h2>
        <p className="gym-caption">Review requests before access begins.</p>
      </header>

      {isLoading ? (
        <SkeletonRows count={3} />
      ) : errorMessage ? (
        <div className="gym-error" role="alert">
          <div className="gym-error-icon">
            <AlertTriangle size={18} />
          </div>
          <div className="gym-empty-body">{errorMessage}</div>
          <button
            type="button"
            className="gym-secondary-btn"
            onClick={onRetry}
          >
            Try again
          </button>
        </div>
      ) : requests.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 size={20} />}
          title="All caught up"
          body="New membership requests will appear here."
        />
      ) : (
        <AnimatePresence initial={false}>
          {requests.map((r) => (
            <motion.div
              key={r.request_id}
              layout
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.2 }}
              className="gym-request-row"
            >
              <span className="gym-member-avatar" aria-hidden="true">
                <UserRound size={19} />
              </span>
              <div className="gym-request-body">
                <strong className="gym-row-title">{r.requester_name}</strong>
                <small className="gym-caption">
                  Requested{' '}
                  {new Date(r.requested_at).toLocaleDateString('en-IN')}
                </small>
              </div>
              <div className="gym-request-actions">
                <button
                  type="button"
                  className="gym-primary-btn gym-request-btn"
                  onClick={() => onApprove(r.request_id)}
                  aria-label="Approve request"
                  disabled={isDeciding}
                >
                  <Check size={18} />
                </button>
                <button
                  type="button"
                  className="gym-secondary-btn gym-request-btn"
                  onClick={() => onReject(r.request_id)}
                  aria-label="Reject request"
                  disabled={isDeciding}
                >
                  <X size={18} />
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      )}
    </section>
  );
}