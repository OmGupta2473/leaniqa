import React from 'react';
import { PerfProfiler } from '@/shared/utils/perfDebug';
import {
  LayoutDashboard,
  MessageSquare,
  FileBarChart,
  Dumbbell,
  Plus,
} from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useHasCompletedOnboarding } from '@/shared/hooks/useHasCompletedOnboarding';
import { motion } from 'motion/react';
import { haptics } from '@/shared/utils/haptics';
import { preloadRoute } from '@/router/preload';
import { useMealLogLauncher } from '@/shared/contexts/MealLogLauncherProvider';

const navItems = [
  { id: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { id: '/meals', icon: MessageSquare, label: 'Meals' },
  { id: '/gym', icon: Dumbbell, label: 'Gym' },
  { id: '/reports', icon: FileBarChart, label: 'Reports' },
];

export function BottomNav() {
  const { hasCompletedOnboarding } = useHasCompletedOnboarding();
  const { open, isOpen } = useMealLogLauncher();

  return (
    <PerfProfiler id="BottomNav">
      <nav
        aria-label="Bottom Navigation"
        className="w-full flex justify-center px-5 pointer-events-none fixed bottom-0 z-50"
        style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 12px)' }}
      >
        <div className="flex items-center justify-between w-full max-w-[400px] pointer-events-auto">
          <div
            className="flex flex-1 items-center gap-1 rounded-full p-1"
            style={{
              background: 'rgba(30, 30, 32, 0.6)',
              backdropFilter: 'blur(24px) saturate(180%) brightness(110%)',
              WebkitBackdropFilter: 'blur(24px) saturate(180%) brightness(110%)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              boxShadow:
                '0 8px 32px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.12), inset 0 -1px 0 rgba(255,255,255,0.04)',
            }}
          >
            {navItems.map((item) => (
              <NavLink
                key={item.id}
                to={item.id}
                onMouseEnter={() => preloadRoute(item.id)}
                onFocus={() => preloadRoute(item.id)}
                onTouchStart={() => preloadRoute(item.id)}
                aria-label={item.label}
                title={item.label}
                onClick={(e) => {
                  if (!hasCompletedOnboarding) e.preventDefault();
                  else haptics.tap();
                }}
                className="relative flex h-12 flex-1 flex-col items-center justify-center gap-1 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[#D4FF00]"
                style={{ textDecoration: 'none', WebkitTapHighlightColor: 'transparent' }}
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <motion.div
                        layoutId="bottomnav-indicator"
                        className="absolute inset-0 rounded-full"
                        style={{ background: 'rgba(60, 60, 65, 0.9)' }}
                        transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                      />
                    )}
                    <item.icon
                      className={`relative z-10 h-6 w-6 ${
                        isActive ? 'text-white' : 'text-zinc-400'
                      }`}
                      strokeWidth={isActive ? 2.2 : 1.8}
                    />
                    <span
                      className={`relative z-10 text-[11px] font-medium tracking-tight ${
                        isActive ? 'text-white' : 'text-zinc-400'
                      }`}
                    >
                      {item.label}
                    </span>
                  </>
                )}
              </NavLink>
            ))}
          </div>

          <motion.div whileTap={{ scale: 0.94 }} className="shrink-0">
            <button
              type="button"
              onClick={() => {
                if (!hasCompletedOnboarding) return;
                haptics.tap();
                open();
              }}
              aria-label="Log meal"
              title="Log meal"
              aria-haspopup="dialog"
              aria-expanded={isOpen}
              className="flex h-14 w-14 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white ml-3 -translate-y-1.5"
              style={{
                WebkitTapHighlightColor: 'transparent',
                background: '#D4FF00',
                boxShadow:
                  '0 8px 32px rgba(0,0,0,0.5), 0 0 24px rgba(212,255,0,0.35)',
              }}
            >
              <Plus className="h-7 w-7 text-[#0A0A0A]" strokeWidth={2.5} />
            </button>
          </motion.div>
        </div>
      </nav>
    </PerfProfiler>
  );
}
