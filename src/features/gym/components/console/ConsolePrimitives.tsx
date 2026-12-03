import { AlertTriangle } from 'lucide-react';

export function ConsoleError({
  title,
  body,
  onRetry,
}: {
  title: string;
  body: string;
  onRetry: () => void;
}) {
  return (
    <div className="gym-glass">
      <div className="gym-error">
        <div className="gym-error-icon">
          <AlertTriangle size={18} />
        </div>
        <div className="gym-empty-title">{title}</div>
        <div className="gym-empty-body">{body}</div>
        <button type="button" onClick={onRetry} className="gym-secondary-btn mt-1">
          Try again
        </button>
      </div>
    </div>
  );
}

export function ConsoleEmpty({
  icon,
  title,
  body,
  cta,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  cta?: React.ReactNode;
}) {
  return (
    <div className="gym-glass">
      <div className="gym-empty">
        <div className="gym-empty-icon">{icon}</div>
        <div className="gym-empty-title">{title}</div>
        <div className="gym-empty-body">{body}</div>
        {cta && <div className="mt-1">{cta}</div>}
      </div>
    </div>
  );
}

export function ConsoleSkeletonRows({ count = 3 }: { count?: number }) {
  return (
    <div className="gym-glass" aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="gym-row" aria-hidden="true">
          <div className="gym-row-main">
            <div className="gym-skeleton" style={{ height: 16, width: '60%' }} />
            <div className="gym-skeleton mt-1" style={{ height: 12, width: '40%' }} />
          </div>
          <div className="gym-skeleton" style={{ height: 24, width: 44, borderRadius: 12 }} />
        </div>
      ))}
    </div>
  );
}