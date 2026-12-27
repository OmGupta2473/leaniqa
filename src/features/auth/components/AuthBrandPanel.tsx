import { Logo } from '@/shared/components/Logo';
import { BookOpen, Sparkles, Trophy } from 'lucide-react';

const VALUE_PROPS = [
  { Icon: BookOpen, text: 'Curated Indian food KB — recipe-derived macros' },
  { Icon: Sparkles, text: 'AI parsing — describe any meal in plain language' },
  { Icon: Trophy, text: 'Streaks and reports — shared with your gym' },
] as const;

/**
 * Desktop-only brand panel for the login split-screen. Hidden below `lg`
 * — the mobile form has its own compact brand mark in AuthPage.
 */
export function AuthBrandPanel() {
  return (
    <aside
      aria-label="About LeanIQA"
      className="hidden lg:flex lg:flex-1 relative overflow-hidden flex-col p-12 xl:p-16 border-r border-[rgba(255,255,255,0.06)]"
    >
      {/* Ambient orbs — decorative, desktop only */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <div className="absolute -top-[15%] -left-[15%] w-[560px] h-[560px] rounded-full bg-[#D4FF00] opacity-[0.05] blur-[140px]" />
        <div className="absolute -bottom-[15%] -right-[15%] w-[560px] h-[560px] rounded-full bg-[#378ADD] opacity-[0.06] blur-[140px]" />
      </div>

      {/* Brand mark */}
      <div className="relative z-10 flex items-center gap-3">
        <Logo className="w-10 h-10" />
        <span className="text-[20px] font-semibold tracking-tight text-white">LeanIQA</span>
      </div>

      {/* Value proposition */}
      <div className="relative z-10 flex-1 flex flex-col justify-center max-w-[440px] py-12">
        <h2 className="text-[36px] xl:text-[44px] font-semibold tracking-tight leading-[1.08] text-white mb-5">
          Track Indian meals.
          <br />
          Hit your macros.
        </h2>
        <p className="text-[15px] text-white/55 leading-relaxed mb-8">
          Built for Indian kitchens. Log your dal, roti, sabzi, biryani — get
          accurate macros from a curated knowledge base, or describe a meal
          and let AI do the math.
        </p>
        <ul className="space-y-3.5">
          {VALUE_PROPS.map(({ Icon, text }) => (
            <li key={text} className="flex items-center gap-3 text-[14px] text-white/70">
              <Icon className="w-4 h-4 text-[#D4FF00] shrink-0" strokeWidth={2.5} />
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Legal */}
      <div className="relative z-10 text-[12px] text-white/30">
        © {new Date().getFullYear()} LeanIQA. All rights reserved.
      </div>
    </aside>
  );
}