import React from 'react';
import { PerfProfiler } from '@/shared/utils/perfDebug';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from '@/shared/components/Sidebar';
import { BottomNav } from '@/shared/components/BottomNav';
import { Header } from '@/shared/components/Header';
import { ReactNode } from 'react';
import { useKeyboardOpen, useVisualViewport } from '@/shared/hooks/useVisualViewport';
import { MealLogLauncherProvider } from '@/shared/contexts/MealLogLauncherProvider';

interface AppLayoutProps {
  children?: ReactNode;
}

const HIDE_CHROME_PATHS = ['/onboarding', '/science', '/meals/log'];

function isChromeHidden(pathname: string): boolean {
  return HIDE_CHROME_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function AppLayout({ children }: AppLayoutProps) {
  const isKeyboardOpen = useKeyboardOpen();
  const keyboardOffset = useVisualViewport();
  const location = useLocation();
  const chromeHidden = isChromeHidden(location.pathname);

  return (
    <PerfProfiler id="AppLayout">
      <MealLogLauncherProvider>
        <div className="flex w-full min-h-screen bg-[var(--color-bg-base)]">
          {/* ── Desktop/tablet sidebar ── */}
          {!chromeHidden && (
            <aside className="hidden md:block w-[240px] flex-shrink-0">
              <Sidebar />
            </aside>
          )}

          {/* ── Main content ── */}
          <main className="flex-1 flex flex-col min-w-0 max-w-full relative">
            {!chromeHidden && <Header />}
            {children || (
              <div
                className="app-scroll flex-1 overflow-y-auto scroll-smooth flex flex-col relative"
                style={{
                  overscrollBehaviorY: 'contain',
                  paddingBottom: chromeHidden
                    ? '0px'
                    : isKeyboardOpen
                    ? `${Math.max(keyboardOffset, 100)}px`
                    : 'calc(100px + env(safe-area-inset-bottom))',
                }}
              >
                <div className="flex flex-col flex-1 w-full">
                  <Outlet />
                </div>
              </div>
            )}

            {/* ── Mobile bottom nav ── */}
            {!chromeHidden && !isKeyboardOpen && (
              <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50">
                <BottomNav />
              </nav>
            )}
          </main>
        </div>
      </MealLogLauncherProvider>
    </PerfProfiler>
  );
}