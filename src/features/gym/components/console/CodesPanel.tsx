import { useCallback, useMemo, useState } from 'react';
import { Plus, KeyRound } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/shared/components/Toast';
import { haptics } from '@/shared/utils/haptics';
import { devLog } from '@/shared/utils/logger';
import { CodeCard } from './CodeCard';
import { ConsoleEmpty, ConsoleError, ConsoleSkeletonRows } from './ConsolePrimitives';
import type { PromoCodeRow, GymTeamMember } from '../../services/gymOwnerService';
import type { GymRole } from '../../hooks/useGymRole';
import { gymOwnerService } from '../../services/gymOwnerService';

export function CodesPanel({
  gymId,
  codes,
  isLoading,
  error,
  onRetry,
  onGenerate,
  paused,
  role,
  team,
}: {
  gymId: string;
  codes: PromoCodeRow[];
  isLoading: boolean;
  error: Error | null;
  onRetry: () => void;
  onGenerate: () => void;
  paused: boolean;
  role: GymRole | undefined;
  team: GymTeamMember[];
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const coowner = team.find((t) => t.role === 'coowner');

  const createInviteMutation = useMutation({
    mutationFn: () => gymOwnerService.createCoOwnerInvite(gymId),
    onSuccess: (res) => {
      if (res.ok && res.data) {
        setInviteCode(res.data.code);
        toast({ type: 'success', message: 'Invite code generated.' });
      } else {
        toast({ type: 'error', message: res.error ?? 'Could not generate invite.' });
      }
    },
  });

  const revokeInviteMutation = useMutation({
    mutationFn: () => gymOwnerService.revokeCoOwnerInvite(gymId),
    onSuccess: () => setInviteCode(null),
  });

  const removeCoOwnerMutation = useMutation({
    mutationFn: () => gymOwnerService.removeCoOwner(gymId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['gymTeam', gymId] });
      toast({ type: 'success', message: 'Co-owner removed.' });
    },
  });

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

      {role === 'owner' && (
        <div className="gym-glass mt-4">
          <div className="gym-label mb-3">Co-owner</div>
          {!coowner ? (
            !inviteCode ? (
              <div>
                <p className="gym-caption mb-3">Invite someone to co-manage this gym.</p>
                <button
                  type="button"
                  onClick={() => createInviteMutation.mutate()}
                  disabled={createInviteMutation.isPending || paused}
                  className="gym-primary-btn w-full"
                >
                  {createInviteMutation.isPending ? 'Generating...' : 'Generate invite code'}
                </button>
              </div>
            ) : (
              <div>
                <div className="gym-caption mb-2">Share this code. It expires in 7 days and can only be used once.</div>
                <div className="flex items-center gap-2">
                  <code className="gym-mono bg-zinc-800 px-4 py-2 rounded-xl text-white flex-1 text-lg tracking-wider text-center">{inviteCode}</code>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(inviteCode);
                      haptics.tap();
                    }}
                    className="gym-secondary-btn"
                  >
                    Copy
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => revokeInviteMutation.mutate()}
                  className="gym-secondary-btn w-full mt-3 text-red-400"
                >
                  Revoke invite
                </button>
              </div>
            )
          ) : (
            <div className="flex items-center justify-between">
              <div>
                <div className="text-white font-medium">{coowner.name}</div>
                <div className="gym-caption">Active co-owner</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Remove this co-owner?')) removeCoOwnerMutation.mutate();
                }}
                className="text-red-400 text-sm font-medium"
              >
                Remove
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}