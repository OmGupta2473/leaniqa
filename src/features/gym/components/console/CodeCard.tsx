import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, ToggleLeft, ToggleRight } from 'lucide-react';
import { useToast } from '@/shared/components/Toast';
import { haptics } from '@/shared/utils/haptics';
import { gymOwnerService, type PromoCodeRow } from '../../services/gymOwnerService';

export function CodeCard({
  code,
  gymId,
  copied,
  onCopy,
}: {
  code: PromoCodeRow;
  gymId: string;
  copied: boolean;
  onCopy: () => void;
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

  const exhausted =
    code.maxRedemptions !== null && code.currentRedemptions >= code.maxRedemptions;
  const capacityPct =
    code.maxRedemptions && code.maxRedemptions > 0
      ? Math.min(1, code.currentRedemptions / code.maxRedemptions)
      : 0;

  return (
    <div className="gym-row">
      <div className="gym-row-main">
        <div className="gym-row-title gym-mono">{code.code}</div>
        <div className="gym-row-pills">
          <span
            className={
              code.active && !exhausted ? 'gym-pill gym-pill-active' : 'gym-pill gym-pill-ended'
            }
          >
            {!code.active ? 'Inactive' : exhausted ? 'Exhausted' : 'Active'}
          </span>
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
          disabled={toggleMutation.isPending}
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