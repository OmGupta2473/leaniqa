import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { promoService } from '@/features/profile/services/promoService';
import { subscriptionService } from '../services/subscriptionService';

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function daysBetween(later: string, earlier: number): number {
  const ms = new Date(later).getTime() - earlier;
  return Math.max(0, Math.floor(ms / 86_400_000));
}

/**
 * Combined subscription + promo entitlement card. Renders only when the
 * user has an active promo redemption. Uses the stored breakdown fields
 * (base_entitlement_end, stacked_days, stacked_on_source) so the arithmetic
 * is always truthful and auditable.
 */
export function SubscriptionBreakdownCard() {
  const { data: sub } = useQuery({
    queryKey: ['subscription'],
    queryFn: () => subscriptionService.getSubscriptionStatus(),
  });
  const { data: promo } = useQuery({
    queryKey: ['promoRedemption'],
    queryFn: () => promoService.getRedemption(),
  });

  if (!promo || !promo.membershipUntil) return null;
  if (new Date(promo.membershipUntil) <= new Date()) return null;

  const hasPaid =
    sub &&
    (sub.effectiveStatus === 'sub_active' ||
      sub.effectiveStatus === 'cancelled_but_active' ||
      sub.effectiveStatus === 'one_time_active');

  // ── Promo only ──
  if (!hasPaid) {
    return (
      <div className="mb-[clamp(1.5rem,4dvh,2.5rem)] rounded-2xl border border-[#D4FF00]/30 bg-[#D4FF00]/[0.04] p-[clamp(1rem,2.5dvh,1.5rem)]">
        <div className="flex items-start gap-3">
          <div
            className="w-2.5 h-2.5 rounded-full mt-2 shrink-0"
            style={{ background: '#D4FF00', boxShadow: '0 0 8px #D4FF00' }}
          />
          <div className="flex-1 min-w-0">
            <div className="text-[15px] font-semibold text-white">
              Gym promo
              <span className="text-zinc-500 font-normal">
                {' · '}{promo.gymName}
              </span>
            </div>
            <div className="text-[13px] text-zinc-400 mt-0.5">
              +{promo.stackedDays} days · active until{' '}
              <span className="text-zinc-200">
                {formatDate(promo.membershipUntil)}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── Paid + promo ──
  const planLabel =
    sub?.plan === 'premium'
      ? 'Premium'
      : sub?.plan === 'discipline'
        ? 'Discipline'
        : 'Paid';

  const paidEnd = sub?.currentPeriodEnd ?? sub?.effectivePeriodEnd ?? null;
  const remainingPaidDays = paidEnd ? daysBetween(paidEnd, Date.now()) : 0;
  const totalDays = remainingPaidDays + promo.stackedDays;

  return (
    <div className="mb-[clamp(1.5rem,4dvh,2.5rem)] rounded-2xl border border-zinc-800/60 bg-zinc-900/40 p-[clamp(1rem,2.5dvh,1.5rem)]">
      <div className="text-[11px] font-bold uppercase tracking-widest text-zinc-500 mb-3">
        Your subscription
      </div>

      {/* Line 1 — paid plan */}
      <div className="flex items-start gap-3">
        <div
          className="w-2.5 h-2.5 rounded-full mt-2 shrink-0"
          style={{ background: '#D4FF00' }}
        />
        <div className="flex-1 min-w-0">
          <div className="text-[14px] font-semibold text-white">
            {planLabel}
            <span className="text-zinc-400 font-normal">
              {paidEnd ? ` · active until ${formatDate(paidEnd)}` : ''}
            </span>
          </div>
          <div className="text-[12px] text-zinc-500 mt-0.5">
            {remainingPaidDays} {remainingPaidDays === 1 ? 'day' : 'days'} left
          </div>
        </div>
      </div>

      {/* Line 2 — gym promo add-on */}
      <div className="flex items-start gap-3 mt-4 pt-4 border-t border-zinc-800/60">
        <div
          className="w-2.5 h-2.5 rounded-full mt-2 shrink-0"
          style={{ background: '#D4FF00', boxShadow: '0 0 8px #D4FF00' }}
        />
        <div className="flex-1 min-w-0">
          <div className="text-[14px] font-semibold text-white">
            Gym promo
            <span className="text-zinc-400 font-normal">
              {' · '}+{promo.stackedDays} days
            </span>
          </div>
          <div className="text-[12px] text-zinc-500 mt-0.5">
            From {promo.gymName}
          </div>
        </div>
      </div>

      {/* Summary */}
      <div className="mt-4 pt-4 border-t border-zinc-800/60">
        <div className="flex items-center justify-between text-[13px] text-zinc-300">
          <span>Total access until</span>
          <span className="text-white font-semibold">
            {formatDate(promo.membershipUntil)}
          </span>
        </div>
        <div className="text-[12px] text-zinc-500 mt-2 flex items-center gap-1">
          <Check size={12} className="text-[#D4FF00]" />
          {remainingPaidDays} days {planLabel} + {promo.stackedDays} days Gym
          promo = {totalDays} days
        </div>
      </div>
    </div>
  );
}