import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BottomSheet } from '@/shared/components/BottomSheet';
import { useToast } from '@/shared/components/Toast';
import { haptics } from '@/shared/utils/haptics';
import { gymOwnerService } from '../../services/gymOwnerService';

export function NewCodeSheet({
  isOpen,
  gymId,
  onClose,
}: {
  isOpen: boolean;
  gymId: string;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [inlineError, setInlineError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => gymOwnerService.generatePromoCode(gymId),
    onSuccess: (result) => {
      if (!result.ok || !result.data) {
        setInlineError(result.error ?? 'Could not create the code.');
        return;
      }
      haptics.success();
      toast({
        type: 'success',
        message: `Code ${result.data.code} created.`,
        duration: 3000,
      });
      queryClient.invalidateQueries({ queryKey: ['gymCodes', gymId] });
      setInlineError(null);
      onClose();
    },
    onError: () => setInlineError('Could not create the code. Please try again.'),
  });

  const handleSubmit = () => {
    if (mutation.isPending) return;
    setInlineError(null);
    mutation.mutate();
  };

  return (
    <BottomSheet isOpen={isOpen} onClose={onClose} maxHeight="auto">
      <div className="px-5 pt-4 pb-6">
        <h2 className="gym-card-title mb-1">New promo code</h2>
        <p className="gym-caption mb-4">
          Generates one month of free premium for up to five members. Members
          redeem it from their Profile.
        </p>

        <div className="gym-row-pills mb-5">
          <span className="gym-pill gym-pill-active">30 days premium</span>
          <span className="gym-pill gym-pill-ended">5 members per code</span>
        </div>

        {inlineError && (
          <div role="alert" className="gym-field-error mb-3">
            {inlineError}
          </div>
        )}

        <div className="flex gap-2 mt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={mutation.isPending}
            className="gym-secondary-btn flex-1"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={mutation.isPending}
            className="gym-primary-btn flex-1"
          >
            {mutation.isPending ? 'Creating…' : 'Create code'}
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}