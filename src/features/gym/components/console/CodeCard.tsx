import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, ToggleLeft, ToggleRight } from 'lucide-react';
import { useToast } from '@/shared/components/Toast';
import { haptics } from '@/shared/utils/haptics';
import { gymOwnerService, type PromoCodeRow } from '../../services/gymOwnerService';

type CodeState = 'live' | 'full' | 'inactive';

function deriveState(code: PromoCodeRow): CodeState {
  if (!code.active) return 'inactive';
  const isFull =
    code.maxRedemptions !== null && code.currentRedemptions >= code.maxRedemptions;
  return isFull ? 'full' : 'live';
}

const STATE_LABEL: Record<CodeState, string> = {
  live: 'Live',
  full: 'Full',
  inactive: 'Inactive',
};

const STATE_CLASS: Record<CodeState, string> = {
  live: 'gym-pill gym-pill-active',
  full: 'gym-pill gym-pill-full',
  inactive: 'gym-pill gym-pill-ended',
};

export function CodeCard({
  code,
  gymId,
  copied,
  onCopy,
  paused,
}: {
  code: PromoCodeRow;
  gymId: string;
  copied: boolean;
  onCopy: () => void;
  paused: boolean;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const toggleMutation = useMutation({
    mutationFn: (active: boolean) => gymOwnerService.togglePromoCode(code.id, active),
    onMutate: async (active) => {
      await queryClient.cancelQueries({ queryKey: ['gymCodes', gymId] });
      const prev = queryClient.getQueryData<PromoCodeRow[]>(['gymCodes', gymId]);
      queryClient.setQueryData<PromoCodeRow[]>(['gymCodes', gymId], (old) =>
        old?.map((c) => (c.id === code.id ? { ...c, active } : c)),
      );
      return { prev };
    },
    onSuccess: (result, _vars, ctx) => {
      if (!result.ok) {
        if (ctx?.prev) queryClient.setQueryData(['gymCodes', gymId], ctx.prev);
        toast({ type: 'error', message: result.error ?? 'Could not update code.' });
        return;
      }
      haptics.tap();
      toast({
        type: 'success',
        message: result.data?.active ? 'Code activated.' : 'Code deactivated.',
        duration: 2500,
      });
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['gymCodes', gymId], ctx.prev);
      toast({ type: 'error', message: 'Could not update code.' });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['gymCodes', gymId] });
    },
  });

  const state = deriveState(code);
  const capacityPct =
    code.maxRedemptions && code.maxRedemptions > 0
      ? Math.min(1, code.currentRedemptions / code.maxRedemptions)
      : 0;

  return (
    <div className="gym-row">
      <div className="gym-row-main">
        <div className="gym-row-title gym-mono">{code.code}</div>
        <div className="gym-row-pills">
          <span className={STATE_CLASS[state]}>{STATE_LABEL[state]}</span>
          <span className="gym-pill gym-pill-ended">{code.durationDays}d</span>
        </div>
        <div className="gym-meter mt-2" aria-hidden="true">
          <div className="gym-meter-fill" style={{ width: `${capacityPct * 100}%` }} />
        </div>
        <div className="gym-caption mt-1">
          {code.currentRedemptions}
          {code.maxRedemptions !== null ? ` / ${code.maxRedemptions}` : ''} used
        </div>
      </div>
      <div className="gym-row-end">
        <button
          type="button"
          onClick={() => toggleMutation.mutate(!code.active)}
          disabled={toggleMutation.isPending || paused}
          aria-label={code.active ? 'Deactivate code' : 'Activate code'}
          className="gym-copy-btn"
        >
          {code.active ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}
        </button>
        <button
          type="button"
          onClick={onCopy}
          aria-label={copied ? 'Copied' : `Copy code ${code.code}`}
          data-copied={copied ? 'true' : 'false'}
          className="gym-copy-btn"
        >
          {copied ? <Check size={16} /> : <Copy size={16} />}
        </button>
      </div>
    </div>
  );
}