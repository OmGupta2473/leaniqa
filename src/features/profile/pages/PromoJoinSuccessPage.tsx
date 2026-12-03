import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { motion } from 'motion/react';
import { PartyPopper, Check } from 'lucide-react';
import { promoService } from '../services/promoService';
import { haptics } from '@/shared/utils/haptics';

interface GymJoinedState {
  gymName: string;
  membershipUntil: string;
  baseEntitlementEnd: string;
  stackedDays: number;
  stackedOnSource: 'paid' | 'promo' | 'none';
  redeemedAt: string;
}

const BENEFITS = [
  '25 AI meal parses per day',
  'Unlimited detailed meal history',
  'Meal sharing with your gym',
];

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Post-redeem celebration. Receives gymName / membershipUntil / redeemedAt
 * via location.state from PromoRedemptionSection. Falls back to fetching
 * the current redemption on reload (deep-link / refresh safe). Redirects
 * to /profile when neither is available.
 *
 * Visual language mirrors SubscriptionSuccessPage (same glow ring, same
 * benefit list style, same CTA weight) so the two "you got premium"
 * experiences feel like one family.
 */
export function PromoJoinSuccessPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [redemption, setRedemption] = useState<GymJoinedState | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fromState = location.state as GymJoinedState | null;
    if (
      fromState?.gymName &&
      fromState.membershipUntil &&
      fromState.redeemedAt &&
      typeof fromState.stackedDays === 'number'
    ) {
      setRedemption(fromState);
      setLoading(false);
      haptics.success();
      return;
    }

    // Fallback: fetch the redemption (covers refresh, deep-link). The live
    // redemption row carries the same fields (base_entitlement_end,
    // stacked_days, stacked_on_source).
    let cancelled = false;
    promoService.getRedemption().then((r) => {
      if (cancelled) return;
      if (r) {
        setRedemption({
          gymName: r.gymName,
          membershipUntil: r.membershipUntil,
          baseEntitlementEnd: r.baseEntitlementEnd,
          stackedDays: r.stackedDays,
          stackedOnSource: r.stackedOnSource,
          redeemedAt: r.redeemedAt,
        });
        haptics.success();
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [location.state]);

  useEffect(() => {
    if (!loading && !redemption) {
      navigate('/profile', { replace: true });
    }
  }, [loading, redemption, navigate]);

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-[#0A0A0A] flex items-center justify-center">
        <div className="w-10 h-10 rounded-full border-2 border-[#D4FF00]/30 border-t-[#D4FF00] animate-spin" />
      </div>
    );
  }

  if (!redemption) return null;

  return (
    <div className="min-h-[100dvh] bg-[#0A0A0A] text-white flex items-center justify-center px-5 py-12">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        className="flex flex-col items-center text-center max-w-md w-full"
      >
        <motion.div
          initial={{ scale: 0.6, rotate: -12, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 18, delay: 0.1 }}
          className="relative w-28 h-28 rounded-full flex items-center justify-center mb-6"
          style={{
            background:
              'radial-gradient(circle at 30% 30%, rgba(212,255,0,0.35), rgba(212,255,0,0.08))',
            border: '1px solid rgba(212,255,0,0.5)',
            boxShadow: '0 0 60px rgba(212,255,0,0.35)',
          }}
        >
          <PartyPopper size={48} className="text-[#D4FF00]" strokeWidth={2} />
        </motion.div>

        <motion.h1
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.25 }}
          className="text-[26px] font-bold tracking-tight mb-3"
        >
          You&apos;ve joined {redemption.gymName}!
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.32 }}
          className="text-[15px] text-zinc-400 leading-relaxed mb-8"
        >
          You now have 1 month of Premium.
        </motion.p>

        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4 }}
          className="w-full rounded-2xl border border-zinc-800/60 bg-zinc-900/40 p-5 mb-6 text-left"
        >
          <div className="text-[11px] font-bold uppercase tracking-widest text-[#D4FF00] mb-4">
            You&apos;ve unlocked
          </div>
          <ul className="space-y-2.5">
            {BENEFITS.map((b) => (
              <li key={b} className="flex items-start gap-3">
                <Check
                  size={16}
                  className="text-[#D4FF00] shrink-0 mt-0.5"
                  strokeWidth={2.5}
                />
                <span className="text-[14px] text-zinc-200 leading-snug">
                  {b}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-5 pt-4 border-t border-zinc-800/60 space-y-1.5">
            {redemption.stackedOnSource === 'paid' && (
              <div className="text-[12px] text-zinc-400">
                {redemption.stackedDays} days gym promo added on top of your
                paid plan ending{' '}
                <span className="text-zinc-200">
                  {formatDate(redemption.baseEntitlementEnd)}
                </span>
              </div>
            )}
            <div className="text-[12px] text-zinc-500">
              Member until{' '}
              <span className="text-zinc-200 font-medium">
                {formatDate(redemption.membershipUntil)}
              </span>
              {' · '}
              Member since{' '}
              <span className="text-zinc-300">
                {formatDate(redemption.redeemedAt)}
              </span>
            </div>
          </div>
        </motion.div>

        <motion.button
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.5 }}
          type="button"
          onClick={() => navigate('/dashboard', { replace: true })}
          className="w-full bg-[#D4FF00] text-black py-4 rounded-full font-semibold text-[15px] active:scale-95 transition-transform min-h-[52px] shadow-[0_0_30px_rgba(212,255,0,0.25)] mb-3"
        >
          Start using LeanIQA
        </motion.button>

        <motion.button
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.55 }}
          type="button"
          onClick={() => navigate('/pricing')}
          className="text-[14px] font-medium text-zinc-300 hover:text-white transition-colors min-h-[44px] px-4"
        >
          View plan
        </motion.button>
      </motion.div>
    </div>
  );
}