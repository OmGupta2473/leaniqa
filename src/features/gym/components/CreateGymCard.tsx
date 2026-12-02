import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, ChevronRight, AlertTriangle } from 'lucide-react';
import { BottomSheet } from '@/shared/components/BottomSheet';
import { useToast } from '@/shared/components/Toast';
import { haptics } from '@/shared/utils/haptics';
import { useEntitlements } from '@/features/pricing/hooks/useEntitlements';
import { gymOwnerService, type OwnedGym } from '../services/gymOwnerService';

const GYMS_KEY = ['gymOwned'] as const;

/**
 * Mirrors the current_user_has_paid_tier() allow-list on the client side so
 * the Profile card picks the right CTA. The server is the real gate; a drift
 * here only affects which UI is shown and would surface as 'not_subscribed'
 * on submit. 'promo_active' (grandfathered free user) is explicitly excluded
 * — a gym code never grants owner rights.
 */
/**
 * Allow-list mirrors current_user_has_paid_tier() in the DB. Kept in sync
 * intentionally — the backend is the real gate; a drift here only changes
 * which UI is shown and would surface as 'not_subscribed' on submit.
 * promo_active IS eligible now (any active premium access grants owner
 * rights). beta_active is intentionally excluded (product decision).
 */
/**
 * Allow-list mirrors current_user_has_paid_tier() in the DB. Kept in sync
 * intentionally — the backend is the real gate; a drift here only changes
 * which UI is shown and would surface as 'not_subscribed' on submit.
 *
 * promo_active is EXPLICITLY excluded: gym-code premium grants premium
 * FEATURES (parses/history) but NOT owner privileges — otherwise anyone with
 * a 1-month code could spin up a gym (exploit). beta_active is allowed.
 *
 * Fail-closed: a future grant reason not in this set is treated as ineligible.
 */
const ELIGIBLE_REASONS = new Set([
  'sub_active',
  'cancelled_but_active',
  'one_time_active',
  'beta_active',
]);

function isEligibleToCreateGym(
  plan: string,
  hasAccess: boolean,
  accessReason: string,
): boolean {
  return (
    hasAccess === true &&
    (plan === 'discipline' || plan === 'premium') &&
    ELIGIBLE_REASONS.has(accessReason)
  );
}

export function CreateGymCard() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { plan, hasAccess, accessReason, isLoading: entLoading, isError: entError } = useEntitlements();
  const [sheetOpen, setSheetOpen] = useState(false);

  const gymsQuery = useQuery({
    queryKey: GYMS_KEY,
    queryFn: () => gymOwnerService.listOwnedGyms(),
  });
  const gyms: OwnedGym[] = gymsQuery.data ?? [];

  const sectionClass =
    'rounded-2xl border border-zinc-800/60 bg-zinc-900/40 p-[clamp(0.75rem,2dvh,1.25rem)]';
  const eyebrowClass =
    'text-[clamp(0.65rem,1.7dvh,0.78rem)] uppercase tracking-wider text-zinc-500 mb-[clamp(0.5rem,1.4dvh,0.75rem)]';

  // 1. Loading — never falls through to "free"
  if (entLoading || gymsQuery.isLoading) {
    return (
      <section className={sectionClass}>
        <div className={eyebrowClass}>Your gym</div>
        <div className="h-4 w-32 rounded bg-zinc-800/60 animate-pulse motion-reduce:animate-none" />
      </section>
    );
  }

  // 2. Error — never falls through to "free"
  if (entError || gymsQuery.isError) {
    return (
      <section className={sectionClass}>
        <div className={eyebrowClass}>Your gym</div>
        <div className="flex items-start gap-2 text-[13px] text-zinc-400 mb-3">
          <AlertTriangle size={14} className="mt-0.5 shrink-0 text-[#FFB347]" />
          <span>Couldn&apos;t load gym status.</span>
        </div>
        <button
          type="button"
          onClick={() => {
            queryClient.invalidateQueries({ queryKey: ['subscription'] });
            queryClient.invalidateQueries({ queryKey: GYMS_KEY });
          }}
          className="text-[13px] font-semibold text-[#D4FF00] hover:underline min-h-[36px]"
        >
          Retry
        </button>
      </section>
    );
  }

  // 3. Already owns a gym (creator or co-owner) — manage path
  if (gyms.length > 0) {
    const primary = gyms[0];
    return (
      <section className="rounded-2xl border border-[#D4FF00]/30 bg-[#D4FF00]/[0.04] p-[clamp(0.75rem,2dvh,1.25rem)]">
        <div className={eyebrowClass}>Your gym</div>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[clamp(0.9rem,2.3dvh,1.05rem)] font-semibold text-white truncate">
              {primary.name}
            </div>
            <div className="text-[clamp(0.7rem,1.8dvh,0.82rem)] text-zinc-400 mt-1">
              {gyms.length > 1 ? `${gyms.length} gyms · manage codes and members` : 'Manage codes and members'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              haptics.tap();
              navigate('/gym');
            }}
            className="shrink-0 flex items-center gap-1 rounded-full bg-[#D4FF00] text-black font-semibold text-[13px] px-3 py-2 min-h-[40px]"
          >
            Manage <ChevronRight size={14} />
          </button>
        </div>
      </section>
    );
  }

  // Three ineligible cases share the "state 5" slot:
  //   eligible         → state 4: opens the create-gym sheet
  //   promo_active     → state 5a: upsell specific to gym-code premium
  //   free / expired   → state 5b: generic upgrade-to-subscribe
  const eligible = isEligibleToCreateGym(plan, hasAccess, accessReason);
  const isPromoOnly = !eligible && accessReason === 'promo_active';

  const handleCreated = (gym: { id: string; name: string }) => {
    // Invalidate ALL queries on success so useIsGymOwner (whose cache key we
    // do not assume) refetches before GymOwnerRoute renders /gym. The cost is
    // a single refetch round of ['subscription'], ['gymOwned'], etc. on a
    // one-time event — acceptable, and safer than guessing the key.
    queryClient.invalidateQueries();
    setSheetOpen(false);
    haptics.success();
    toast({ type: 'success', message: `${gym.name} created.`, duration: 3000 });
    navigate('/gym');
  };

  return (
    <>
      <section className={sectionClass}>
        <div className={eyebrowClass}>Your gym</div>

        <div className="flex items-start gap-3">
          <div
            className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
            style={{
              background:
                'radial-gradient(circle at 30% 30%, rgba(212,255,0,0.28), rgba(212,255,0,0.06))',
              border: '1px solid rgba(212,255,0,0.28)',
            }}
          >
            <Building2 size={18} className="text-[#D4FF00]" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[clamp(0.9rem,2.3dvh,1.05rem)] font-semibold text-white leading-tight">
              {eligible || isPromoOnly ? 'Create your gym' : 'Bring your gym to LeanIQA'}
            </div>
            <div className="text-[clamp(0.72rem,1.85dvh,0.85rem)] text-zinc-400 leading-snug mt-0.5">
              {eligible
                ? 'Create a gym, generate codes, and give members a month of premium.'
                : isPromoOnly
                  ? 'Upgrade to Discipline or Premium to create a gym.'
                  : 'Subscribe to create a gym and invite members.'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            haptics.tap();
            if (!eligible) {
              navigate('/pricing');
              return;
            }
            setSheetOpen(true);
          }}
          className="mt-4 w-full h-11 rounded-full bg-[#D4FF00] text-black font-semibold text-[14px] min-h-[44px]"
        >
          {eligible
            ? 'Create your gym'
            : isPromoOnly
              ? 'See plans'
              : 'Upgrade to create a gym'}
        </button>
      </section>

      <CreateGymSheet
        isOpen={sheetOpen}
        onClose={() => setSheetOpen(false)}
        onCreated={handleCreated}
      />
    </>
  );
}

function CreateGymSheet({
  isOpen,
  onClose,
  onCreated,
}: {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (gym: { id: string; name: string }) => void;
}) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => gymOwnerService.createGym(name.trim()),
    onSuccess: (result) => {
      if (result.ok && result.data) {
        setName('');
        setError(null);
        onCreated(result.data);
        return;
      }
      switch (result.errorCode) {
        case 'invalid_gym_name':
          setError(result.error ?? 'Gym name must be between 1 and 120 characters.');
          return;
        case 'not_subscribed':
          // Stale state (card said "Create", backend says no) or subscription
          // changed while the sheet was open. Route to /pricing with copy that
          // makes the paid-tier requirement clear, matching the state-5a card.
          toast({
            type: 'error',
            message: 'Upgrade to Discipline or Premium to create a gym.',
            duration: 4000,
          });
          onClose();
          navigate('/pricing');
          return;
        case 'already_owner':
          // Card should be in state 3; state drifted (stale cache). Refresh.
          queryClient.invalidateQueries({ queryKey: GYMS_KEY });
          onClose();
          return;
        case 'email_required':
          setError(
            result.error ?? 'Link an email to your account to create a gym.',
          );
          return;
        default:
          setError(result.error ?? 'Could not create gym. Please try again.');
      }
    },
    onError: () => setError('Could not create gym. Please try again.'),
  });

  const trimmed = name.trim();
  const canSubmit = trimmed.length >= 1 && trimmed.length <= 120 && !mutation.isPending;

  return (
    <BottomSheet isOpen={isOpen} onClose={onClose} maxHeight="auto">
      <div className="px-5 pt-4 pb-6">
        <h2 className="text-[18px] font-semibold text-white mb-1">Create your gym</h2>
        <p className="text-[13px] text-zinc-400 mb-4">
          Give your gym a name. You can generate member codes right after.
        </p>

        <label
          htmlFor="gym-name-input"
          className="text-[13px] font-medium text-zinc-400 mb-1.5 block"
        >
          Gym name
        </label>
        <input
          id="gym-name-input"
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          placeholder="e.g. Iron Temple, Pune"
          maxLength={120}
          disabled={mutation.isPending}
          className="w-full bg-zinc-900/60 border border-zinc-800 rounded-xl px-4 py-3 text-[15px] text-white placeholder:text-zinc-600 focus:border-[#D4FF00] outline-none transition-colors min-h-[44px]"
        />

        {error && (
          <div
            role="alert"
            className="mt-2 flex items-start gap-2 rounded-xl border border-[rgba(255,92,77,0.3)] bg-[rgba(255,92,77,0.08)] px-3 py-2.5 text-[12.5px] text-[#FF5C4D]"
          >
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex gap-2 mt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={mutation.isPending}
            className="flex-1 h-11 rounded-full border border-zinc-800 text-zinc-300 font-medium text-[14px] min-h-[44px] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => mutation.mutate()}
            disabled={!canSubmit}
            className="flex-1 h-11 rounded-full bg-[#D4FF00] text-black font-semibold text-[14px] min-h-[44px] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {mutation.isPending ? 'Creating…' : 'Create'}
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}