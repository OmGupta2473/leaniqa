import { Gift, Check, X } from 'lucide-react';
import { ENTITLEMENTS, type PlanId } from '../entitlements';

interface PromoAccessBannerProps {
  /** Effective plan for FEATURES (the promo tier). Almost always 'premium'. */
  plan: PlanId;
  /** Scrolls to the plan cards so the user can pick a paid plan. */
  onUpgrade: () => void;
}

/**
 * Shown on /pricing when the user's only access is a gym promo code.
 * Makes the paid-tier → owner-privilege distinction explicit: promo users get
 * premium FEATURES (parses, history, meal sharing) but cannot create or manage
 * a gym. The CTA is never disabled — the paid plans below are the actual
 * purchase path, and this banner is the entry point.
 */
export function PromoAccessBanner({ plan, onUpgrade }: PromoAccessBannerProps) {
  const entitlements = ENTITLEMENTS[plan];
  const historyLabel =
    entitlements.historyDays === null
      ? 'Unlimited detailed history'
      : `${entitlements.historyDays} days of history`;

  const included: string[] = [
    `${entitlements.aiParsesPerDay} AI meal parses per day`,
    historyLabel,
    'Meal sharing with your gym',
  ];

  const notIncluded: string[] = [
    'Creating or managing a gym',
    'Generating gym promo codes',
  ];

  return (
    <div className="mb-[clamp(1.5rem,4dvh,2.5rem)] rounded-2xl border border-[#D4FF00]/30 bg-[#D4FF00]/[0.04] p-[clamp(1rem,2.5dvh,1.5rem)]">
      <div className="flex items-start gap-3 mb-4">
        <div
          className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
          style={{
            background:
              'radial-gradient(circle at 30% 30%, rgba(212,255,0,0.28), rgba(212,255,0,0.06))',
            border: '1px solid rgba(212,255,0,0.28)',
          }}
        >
          <Gift size={18} className="text-[#D4FF00]" />
        </div>
        <div className="min-w-0">
          <div className="text-[clamp(0.95rem,2.4dvh,1.1rem)] font-semibold text-white">
            Subscribed via gym promo
          </div>
          <div className="text-[clamp(0.72rem,1.85dvh,0.85rem)] text-zinc-400 mt-0.5 leading-snug">
            You have {plan === 'premium' ? 'Premium' : 'Discipline'} features
            through a gym code. Owner features require a paid plan.
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-widest text-zinc-500 mb-2">
            Included
          </div>
          <ul className="space-y-1.5">
            {included.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <Check size={14} className="text-[#D4FF00] shrink-0 mt-0.5" />
                <span className="text-[13px] text-zinc-300 leading-snug">
                  {item}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <div className="text-[11px] font-bold uppercase tracking-widest text-zinc-500 mb-2">
            Not included
          </div>
          <ul className="space-y-1.5">
            {notIncluded.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <X size={14} className="text-[#FF5C4D] shrink-0 mt-0.5" />
                <span className="text-[13px] text-zinc-400 leading-snug">
                  {item}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <button
        type="button"
        onClick={onUpgrade}
        className="w-full py-3 rounded-full bg-[#D4FF00] text-black font-semibold text-[14px] min-h-[44px] hover:bg-[#C8F200] transition-colors"
      >
        Upgrade to a paid plan
      </button>
    </div>
  );
}