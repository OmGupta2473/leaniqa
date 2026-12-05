import { useCallback, useMemo, useState } from 'react';
import { Plus, KeyRound } from 'lucide-react';
import { useToast } from '@/shared/components/Toast';
import { haptics } from '@/shared/utils/haptics';
import { devLog } from '@/shared/utils/logger';
import { CodeCard } from './CodeCard';
import { ConsoleEmpty, ConsoleError, ConsoleSkeletonRows } from './ConsolePrimitives';
import type { PromoCodeRow } from '../../services/gymOwnerService';

export function CodesPanel({
  gymId,
  codes,
  isLoading,
  error,
  onRetry,
  onGenerate,
  paused,
}: {
  gymId: string;
  codes: PromoCodeRow[];
  isLoading: boolean;
  error: Error | null;
  onRetry: () => void;
  onGenerate: () => void;
  paused: boolean;
}) {
  const { toast } = useToast();
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const liveCount = useMemo(
    () =>
      codes.filter(
        (c) =>
          c.active &&
          (c.maxRedemptions === null || c.currentRedemptions < c.maxRedemptions),
      ).length,
    [codes],
  );
  const canGenerate = liveCount < 2;

  const handleCopy = useCallback(
    (code: string) => {
      if (typeof navigator === 'undefined' || !navigator.clipboard) {
        toast({
          type: 'warning',
          message: 'Copy is not available here. Select the code manually.',
        });
        return;
      }
      navigator.clipboard
        .writeText(code)
        .then(() => {
          setCopiedCode(code);
          haptics.tap();
          window.setTimeout(() => setCopiedCode(null), 1500);
        })
        .catch((err) => {
          devLog('[gymOwner] clipboard write failed', err);
          toast({
            type: 'error',
            message: 'Could not copy. Long-press the code to select it.',
          });
        });
    },
    [toast],
  );

  if (isLoading) return <ConsoleSkeletonRows count={2} />;
  if (error) {
    return (
      <ConsoleError title="Couldn't load codes" body="Try again in a moment." onRetry={onRetry} />
    );
  }
  if (codes.length === 0) {
    return (
      <ConsoleEmpty
        icon={<KeyRound size={18} />}
        title="No codes yet"
        body="Generate your first promo code to give members a month of premium."
        cta={
          <button
            type="button"
            onClick={onGenerate}
            disabled={paused}
            className="gym-primary-btn"
          >
            <Plus size={14} strokeWidth={2.5} />
            Generate code
          </button>
        }
      />
    );
  }

  return (
    <div className="gym-stack">
      <div className="flex items-center justify-between">
        <div className="gym-label">Codes</div>
        <button
          type="button"
          onClick={onGenerate}
          disabled={!canGenerate || paused}
          className="gym-primary-btn"
        >
          <Plus size={14} strokeWidth={2.5} />
          New code
        </button>
      </div>
      {paused && (
        <p className="gym-caption">
          Your plan has ended. Upgrade to Discipline or above to generate codes.
        </p>
      )}
      {!paused && !canGenerate && (
        <p className="gym-caption">
          2 active codes. One must fill up or be turned off before generating another.
        </p>
      )}
      <div className="gym-glass">
        {codes.map((c) => (
          <CodeCard
            key={c.id}
            code={c}
            gymId={gymId}
            copied={copiedCode === c.code}
            onCopy={() => handleCopy(c.code)}
            paused={paused}
          />
        ))}
      </div>
    </div>
  );
}