import { Logo } from "@/shared/components/Logo";
import React from 'react';
import { PerfProfiler } from '@/shared/utils/perfDebug';
import { authService } from '@/features/auth/services/authService';
import { useAppStore } from '@/app/store';
import { useNetworkStatus } from '@/shared/utils/utils';
import { WifiOff, ChevronLeft, Trophy, TrendingUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useHasCompletedOnboarding } from '@/shared/hooks/useHasCompletedOnboarding';
import { motion } from 'motion/react';
import { useAwardStore } from '@/features/awards/store/awardStore';
import { supabase } from '@/shared/utils/supabase';
import { haptics } from '@/shared/utils/haptics';

export function Header() {
  const { isOnline } = useNetworkStatus();
  const [session, setSession] = useState(null);
  const navigate = useNavigate();
  const location = useLocation();
  const hasNewAwards = useAwardStore((state) => state.hasUnseenAwards);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session as any);
    });
  }, []);

  const { profile, hasCompletedOnboarding } = useHasCompletedOnboarding();
  
  // Show back button on sub-pages
  const showBack = false;

  return (
    <motion.div 
      initial={{ y: -8, opacity: 0 }} 
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.4, ease: [0.16,1,0.3,1] }}
      className="px-5 flex items-center justify-between shrink-0 z-50 w-full"
      style={{
        height: '52px',
        background: 'rgba(8,8,9,0.88)',
        backdropFilter: 'blur(32px)',
        WebkitBackdropFilter: 'blur(32px)',
        borderBottom: '0.5px solid rgba(255,255,255,0.06)'
      }}
    >
      <div className="flex items-center gap-3">
        {showBack && (
          <button aria-label="Go back" 
            onClick={() => navigate(-1)}
            className="flex items-center justify-center cursor-pointer border-none bg-transparent p-0 transition-colors duration-150 ease-in-out"
            style={{
              width: '44px',
              height: '44px',
              color: 'rgba(255,255,255,0.6)',
            }}
            onMouseEnter={(e) => e.currentTarget.style.color = '#fff'}
            onMouseLeave={(e) => e.currentTarget.style.color = 'rgba(255,255,255,0.6)'}
          >
            <ChevronLeft size={24} />
          </button>
        )}
        
        <div className="flex items-center gap-2 cursor-pointer transition-opacity hover:opacity-80" onClick={() => navigate('/dashboard')}>
          <Logo className="w-8 h-8 drop-shadow-[0_8px_32px_rgba(0,0,0,0.15)]" />
          <span 
            className="font-semibold"
            style={{
              fontSize: '16px',
              letterSpacing: '-0.4px',
              color: 'rgba(255,255,255,0.92)'
            }}
          >
            LeanIQA
          </span>
        </div>

        {!isOnline && (
          <div className="bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-[10px] py-[2px] px-2 rounded-full flex items-center gap-1">
            <WifiOff size={10} /> Offline
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        {hasCompletedOnboarding === false && (
          <button
            onClick={() => authService.logout()}
            className="text-[12px] cursor-pointer min-h-[44px] min-w-[44px] bg-transparent border-none transition-colors"
            style={{ color: 'rgba(255,255,255,0.55)' }}
            onMouseEnter={(e) => e.currentTarget.style.color = '#FF4D1C'}
            onMouseLeave={(e) => e.currentTarget.style.color = 'rgba(255,255,255,0.55)'}
          >
            Logout
          </button>
        )}
        <div 
          className="relative flex items-center justify-center"
          onClick={() => {
            if (hasCompletedOnboarding !== false) {
              haptics.tap();
              navigate('/progress');
            }
          }}
          style={{ 
            opacity: hasCompletedOnboarding === false ? 0.5 : 1, 
            cursor: hasCompletedOnboarding === false ? 'not-allowed' : 'pointer',
            width: '32px',
            height: '32px'
          }}
          title="Progress"
        >
          <TrendingUp size={18} className="text-[#D4FF00]" />
        </div>
        <div 
          className="relative flex items-center justify-center"
          onClick={() => {
            if (hasCompletedOnboarding !== false) navigate('/awards');
          }}
          style={{ 
            opacity: hasCompletedOnboarding === false ? 0.5 : 1, 
            cursor: hasCompletedOnboarding === false ? 'not-allowed' : 'pointer',
            width: '32px',
            height: '32px'
          }}
          title="Awards Hall"
        >
          <Trophy size={18} className="text-[#D4FF00]" />
          {hasNewAwards && (
            <div 
              style={{
                position: 'absolute',
                top: '4px',
                right: '4px',
                width: '6px',
                height: '6px',
                borderRadius: '99px',
                background: '#FF4D1C',
                border: '1px solid rgba(8,8,9,0.88)'
              }}
            />
          )}
        </div>
        <div 
          className="rounded-full flex items-center justify-center text-[12px] font-medium select-none"
          onClick={() => {
            if (hasCompletedOnboarding !== false) navigate('/profile');
          }}
          style={{ 
            cursor: hasCompletedOnboarding === false ? 'not-allowed' : 'pointer',
            background: 'rgba(212,255,0,0.12)',
            color: '#D4FF00',
            width: '32px',
            height: '32px',
            WebkitUserSelect: 'none',
            userSelect: 'none'
          }}
        >
          {profile?.name ? profile.name.substring(0, 2).toUpperCase() : 'ME'}
        </div>
      </div>
    </motion.div>
  );
}
