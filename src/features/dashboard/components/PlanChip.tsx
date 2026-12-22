import { useNavigate } from 'react-router-dom';
import { Zap } from 'lucide-react';
import { useEntitlements } from '@/features/pricing/hooks/useEntitlements';
import { useAiCredits } from '@/features/nutrition/hooks/useAiCredits';

const PLAN_LABEL: Record<'discipline' | 'premium', string> = {
  discipline: 'Discipline',
  premium: 'Premium',
};

/**
 * Compact plan chip for the dashboard header. Only renders for paid users.
 * Shows the plan name and remaining AI parses for today. Tappable to /pricing.
 */
export function PlanChip() {
  const navigate = useNavigate();
  const { plan } = useEntitlements();
  const { credits } = useAiCredits();

  if (plan === 'free') return null;
  if (!credits) return null;

  const label = PLAN_LABEL[plan];

  return (
    <button
      type="button"
      onClick={() => navigate('/pricing')}
      className="flex items-center gap-1 rounded-md border border-[#D4FF00]/25 bg-[#D4FF00]/10 px-1.5 py-1 transition-colors hover:bg-[#D4FF00]/15 active:scale-95 whitespace-nowrap shrink-0"
      aria-label={`${label} plan. ${credits.remaining} of ${credits.limit} AI credits left today. Leaniqa Knowledge Base parsing is unlimited.`}
      title={`${credits.remaining} of ${credits.limit} AI credits left today. KB parsing is unlimited.`}
    >
      <Zap size={10} className="text-[#D4FF00] shrink-0" strokeWidth={2.5} />
      <span className="text-[clamp(10px,2.7vw,11px)] font-semibold text-[#D4FF00] tracking-tight leading-none">
        {label}
      </span>
      <span className="text-[clamp(10px,2.7vw,11px)] text-[rgba(212,255,0,0.7)] tabular-nums leading-none">
        <span className="hidden min-[360px]:inline">· AI </span>
        <span className="min-[360px]:hidden">· </span>
        {credits.remaining}/{credits.limit}
      </span>
    </button>
  );
}