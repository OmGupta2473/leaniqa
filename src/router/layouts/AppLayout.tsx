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

export function AppLayout({ children }: AppLayoutProps) {
  const isKeyboardOpen = useKeyboardOpen();
  const keyboardOffset = useVisualViewport();
  const location = useLocation();

  return (
    <PerfProfiler id="AppLayout">
    <MealLogLauncherProvider>
    <div className="flex w-full min-h-screen bg-[var(--color-bg-base)]">
      {/* ── Desktop/tablet sidebar ── */}
      <aside className="hidden md:block w-[240px] flex-shrink-0">
        <Sidebar />
      </aside>

      {/* ── Main content ── */}
      <main className="flex-1 flex flex-col min-w-0 max-w-full relative">
        {location.pathname !== '/onboarding' && location.pathname !== '/science' && <Header />}
        {children || (
          <div 
            className="app-scroll flex-1 overflow-y-auto scroll-smooth flex flex-col relative" 
            style={{ 
              overscrollBehaviorY: 'contain',
              paddingBottom: isKeyboardOpen 
                ? `${Math.max(keyboardOffset, 100)}px` 
                : (location.pathname !== '/onboarding' && location.pathname !== '/science' ? 'calc(100px + env(safe-area-inset-bottom))' : '0px')
            }}
          >
            <div className="flex flex-col flex-1 w-full">
              <Outlet />
            </div>
          </div>
        )}

        {/* ── Mobile bottom nav ── */}
        {!isKeyboardOpen && location.pathname !== '/onboarding' && location.pathname !== '/science' && (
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

