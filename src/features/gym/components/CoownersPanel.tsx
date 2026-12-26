import { useState } from 'react';
import { Check, Copy, KeyRound, Share2, X } from 'lucide-react';
import { EmptyState, SkeletonRows } from './ui';

export interface CoOwnerCodeRow {
  id: string;
  code: string | null;
  status: 'unused' | 'used' | 'revoked';
  redeemedByUserId: string | null;
  redeemedByName: string | null;
}

const MAX_ACTIVE = 5;

export function CoownersPanel({
  codes,
  isLoading,
  errorMessage,
  onRetry,
  onRevokeCode,
  onRequestRemoveCoowner,
  onCreateCode,
  isCreating,
  isRevoking,
  isRemoving,
  onSetNotice,
}: {
  codes: CoOwnerCodeRow[];
  isLoading: boolean;
  errorMessage: string | null;
  onRetry: () => void;
  onRevokeCode: (codeId: string) => void;
  onRequestRemoveCoowner: (userId: string, displayName: string) => void;
  onCreateCode: () => void;
  isCreating: boolean;
  isRevoking: boolean;
  isRemoving: boolean;
  onSetNotice: (message: string) => void;
}) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const unusedCount = codes.filter((c) => c.status === 'unused').length;
  const canCreate = unusedCount < MAX_ACTIVE;
  const usagePct = Math.min(100, (unusedCount / MAX_ACTIVE) * 100);

  const handleCopy = (code: string, id: string) => {
    void navigator.clipboard.writeText(code);
    onSetNotice('Co-owner code copied.');
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1500);
  };

  const handleShare = (code: string) => {
    if (typeof navigator !== 'undefined' && navigator.share) {
      void navigator.share({
        title: 'Join as co-owner',
        text: `Use this co-owner code: ${code}`,
      });
    } else {
      void navigator.clipboard.writeText(code);
      onSetNotice('Sharing is unavailable; code copied.');
    }
  };

  return (
    <section className="gym-glass gym-stack">
      <header>
        <h2 className="gym-card-title">Co-owners</h2>
        <p className="gym-caption">
          Create up to five unused, single-use codes. Used codes keep their
          co-owner.
        </p>
      </header>

      <div className="gym-usage-meter">
        <div className="gym-usage-meter-row">
          <span className="gym-caption">
            {unusedCount} of {MAX_ACTIVE} active codes
          </span>
        </div>
        <div className="gym-meter" aria-hidden="true">
          <div
            className="gym-meter-fill"
            style={{ width: `${usagePct}%` }}
          />
        </div>
      </div>

      {isLoading ? (
        <SkeletonRows count={2} />
      ) : errorMessage ? (
        <div className="gym-error" role="alert">
          {errorMessage}
          <button
            type="button"
            className="gym-secondary-btn"
            onClick={onRetry}
          >
            Try again
          </button>
        </div>
      ) : codes.length === 0 ? (
        <EmptyState
          icon={<KeyRound size={20} />}
          title="No co-owner codes yet"
          body="Create a code when you are ready to invite someone."
        />
      ) : (
        codes.map((code) => {
          const person = code.redeemedByUserId;
          const isUnused = code.status === 'unused' && !!code.code;
          const isUsed = code.status === 'used' && !!person;
          return (
            <div className="gym-row" key={code.id}>
              <span className="gym-row-main">
                <strong className="gym-row-title">
                  {code.status === 'used'
                    ? `Used by ${code.redeemedByName ?? 'Member'}`
                    : code.status === 'unused'
                    ? 'Unused code'
                    : 'Revoked code'}
                </strong>
                {code.code && <code className="gym-code">{code.code}</code>}
              </span>
              {isUnused && (
                <div className="gym-row-end gym-coowner-actions">
                  <button
                    type="button"
                    className="gym-secondary-btn"
                    aria-label="Copy co-owner code"
                    onClick={() => handleCopy(code.code!, code.id)}
                  >
                    {copiedId === code.id ? (
                      <>
                        <Check size={14} /> Copied
                      </>
                    ) : (
                      <>
                        <Copy size={14} /> Copy
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="gym-secondary-btn"
                    aria-label="Share co-owner code"
                    onClick={() => handleShare(code.code!)}
                  >
                    <Share2 size={14} /> Share
                  </button>
                  <button
                    type="button"
                    className="gym-secondary-btn"
                    onClick={() => onRevokeCode(code.id)}
                    disabled={isRevoking}
                  >
                    <X size={14} /> Revoke
                  </button>
                </div>
              )}
              {isUsed && (
                <button
                  type="button"
                  className="gym-secondary-btn"
                  onClick={() =>
                    onRequestRemoveCoowner(
                      person!,
                      code.redeemedByName ?? 'Member'
                    )
                  }
                  disabled={isRemoving}
                >
                  Remove co-owner
                </button>
              )}
            </div>
          );
        })
      )}

      <button
        type="button"
        className="gym-primary-btn"
        onClick={onCreateCode}
        disabled={isCreating || !canCreate}
      >
        {isCreating ? 'Creating code…' : 'Create co-owner code'}
      </button>
    </section>
  );
}