import React, { useEffect, useState, useRef, memo } from 'react';
import { PerfProfiler } from '@/shared/utils/perfDebug';
import { useAppStore } from "@/app/store";
import { reportService } from "@/features/reports/services/reportService";
import { calculateCurrentDailyStreak, isDailyGoalMet, toUtcDay } from "@/shared/utils/streaks";
import { Footprints, Flame, Sparkles, ChevronRight, Activity, TrendingDown, TrendingUp, Plus, Droplet, Wheat, Dna, Star } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useCalculatedProfile } from "@/shared/hooks/useCalculatedProfile";
import { WelcomeMessage } from "@/features/dashboard/components/WelcomeMessage";
import { StreakAtRiskBanner } from "@/features/dashboard/components/StreakAtRiskBanner";
import { SubscriptionExpiryBanner } from "@/features/dashboard/components/SubscriptionExpiryBanner";
import { subscriptionService } from "@/features/pricing/services/subscriptionService";
import { PlanChip } from "@/features/dashboard/components/PlanChip";
import { useAuthSession } from "@/router/useAuthSession";
import { useDailyNutrition } from "@/features/nutrition/hooks/useDailyNutrition";
import { getKolkataDateString } from "@/shared/utils/timezone";
import { mealService } from "@/features/nutrition/services/mealService";
import { useNetworkConnectivity } from "@/shared/hooks/useNetworkConnectivity";
import { motion } from "motion/react";
import { useNavigate } from "react-router-dom";
import { getMealSuggestions } from "@/features/nutrition/utils/mealSuggestionEngine";
import { useMemo } from "react";

import { DashboardSkeleton } from "@/shared/components/Skeletons";
import { useMealLogLauncher } from '@/shared/contexts/MealLogLauncherProvider';

const AnimatedNumber = memo(function AnimatedNumber({
  value,
  duration = 800,
}: {
  value: number;
  duration?: number;
}) {
  const [displayValue, setDisplayValue] = useState(0);
  const elementRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let observer: IntersectionObserver;
    let animationFrameId: number;
    let start: number | null = null;
    let lastUpdate = 0;

    const update = (time: number) => {
      if (!start) start = time;
      const elapsed = time - start;
      
      if (time - lastUpdate > 32 || elapsed >= duration) {
        lastUpdate = time;
        const progress = Math.min(elapsed / duration, 1);
        const ease = 1 - Math.pow(1 - progress, 4);
        const nextValue = Math.round(ease * value);
        setDisplayValue(prev => (prev !== nextValue ? nextValue : prev));
      }

      if (elapsed < duration) {
        animationFrameId = requestAnimationFrame(update);
      }
    };

    const startAnimation = () => {
      start = null;
      lastUpdate = 0;
      animationFrameId = requestAnimationFrame(update);
    };

    if (elementRef.current) {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries[0].isIntersecting) {
            startAnimation();
            observer.disconnect();
          }
        },
        { threshold: 0.1 }
      );
      observer.observe(elementRef.current);
    }

    return () => {
      if (animationFrameId) cancelAnimationFrame(animationFrameId);
      if (observer) observer.disconnect();
    };
  }, [value, duration]);

  return <span ref={elementRef}>{displayValue}</span>;
});


export function DashboardPage() {
  const { session } = useAuthSession();
  const { open } = useMealLogLauncher();
  const { data: metrics = [] } = useQuery({ queryKey: ["dailyMetrics"], queryFn: () => reportService.getDailyMetrics() });
  const currentStreak = calculateCurrentDailyStreak(metrics);
  
  const navigate = useNavigate();
  const { data: subscription } = useQuery({
    queryKey: ['subscription'],
    queryFn: () => subscriptionService.getSubscriptionStatus(),
  });

  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const now = new Date();
  const {
    meals: todaysMeals,
    isMealsLoading,
    isMealsError,
    refetchMeals,
    isProfileLoading: isLoading,
    profileData,
    proteinTarget,
    dailyTargetKcal,
    fatTarget,
    carbsTarget,
    eatenKcal,
    eatenProtein,
    eatenFat,
    eatenCarbs,
    remainingKcal,
    remainingProtein,
    calPct,
    proPct,
    fatPct,
    carbPct,
    completionScore,
    isOnline
  } = useDailyNutrition(getKolkataDateString(now));

  const name = profileData?.name || "User";
  const weightKg = profileData?.weightKg || 0;
  const currentBf = profileData?.currentBodyFatPct || 0;
  const targetBf = profileData?.targetBodyFatPct || 0;

  // Smart Suggestion Engine
  const milestone = Math.floor(eatenKcal / (dailyTargetKcal / 3 || 1));
  const suggestions = useMemo(() => {
    return getMealSuggestions({
      kcal: Math.max(0, remainingKcal),
      protein: Math.max(0, remainingProtein),
      carbs: Math.max(0, (carbsTarget || 0) - eatenCarbs),
      fat: Math.max(0, (fatTarget || 0) - eatenFat)
    }, milestone, profileData?.dietaryPreference);
  }, [remainingKcal, remainingProtein, carbsTarget, eatenCarbs, fatTarget, eatenFat, milestone, profileData?.dietaryPreference]);

  if (isLoading || isMealsLoading) {
    if (!isOnline) {
      return (
        <div className="min-h-[100dvh] bg-[#0A0A0A] flex flex-col items-center justify-center px-6 text-center">
          <Activity className="w-12 h-12 text-[rgba(255,255,255,0.2)] mb-4" />
          <h2 className="text-[18px] font-semibold text-white mb-2">You're offline</h2>
          <p className="text-[14px] text-[rgba(255,255,255,0.6)]">
            Please connect to the internet to load your dashboard for the first time.
          </p>
        </div>
      );
    }
    return <DashboardSkeleton />;
  }

  const dateString = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

const ringCircumference = 2 * Math.PI * 42;
  const ringOffset = ringCircumference - calPct * ringCircumference;
  
  const scoreCircumference = 2 * Math.PI * 26;
  const scoreOffset = scoreCircumference - (completionScore / 100) * scoreCircumference;

  return (
    <PerfProfiler id="DashboardPage">
      <>
      <div className="page-enter px-4 pb-[calc(80px+env(safe-area-inset-bottom))] pt-6 space-y-4">
        
        {/* Header */}
        <div className="flex justify-between items-start gap-2 mb-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-[clamp(18px,5vw,22px)] font-semibold tracking-tight text-white leading-tight whitespace-nowrap">
              Ready, {name.split(' ')[0]}!
            </h2>
            <div className="text-[clamp(12px,3.5vw,14px)] font-medium text-[rgba(235,235,245,0.5)] mt-0.5 flex items-center gap-2 whitespace-nowrap">
              {dateString}
              {!isOnline && (
                <span className="text-[10px] bg-[rgba(255,255,255,0.1)] text-white px-2 py-0.5 rounded-full font-bold uppercase tracking-wider shrink-0">
                  Offline Mode
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <PlanChip />
            <div className="flex items-center gap-1 bg-[rgba(255,255,255,0.05)] px-2 py-1 rounded-full border border-[rgba(255,255,255,0.05)] shadow-sm">
              <Flame size={14} className={currentStreak > 0 ? "text-[#FF4D1C]" : "text-[rgba(235,235,245,0.3)]"} strokeWidth={2.5} />
              <span className="text-[clamp(13px,4vw,15px)] font-bold text-white leading-none tabular-nums">{currentStreak}</span>
            </div>
          </div>
        </div>

        <WelcomeMessage />
        <SubscriptionExpiryBanner
          userId={session?.user?.id}
          currentPeriodEnd={subscription?.currentPeriodEnd ?? null}
          isEndingSoon={
            subscription?.hasAccess === true &&
            (subscription?.accessType === 'one_time' ||
              subscription?.status === 'cancelled')
          }
          hasJustEnded={
            subscription?.hasAccess === false &&
            subscription?.status === 'expired'
          }
        />

        {isMealsError && isOnline ? (
          <div className="rounded-[24px] border border-red-500/30 bg-red-500/10 p-5 flex flex-col items-center justify-center text-center backdrop-blur-xl">
            <div className="text-red-400 font-medium mb-3">Unable to sync data</div>
            <button onClick={() => refetchMeals()} className="px-5 py-2.5 rounded-full bg-red-500/20 text-red-400 font-bold text-sm tracking-wide">
              Try Again
            </button>
          </div>
        ) : (
          <>
            {/* Calories Hero */}
            <motion.div 
              whileHover={{ scale: 1.01 }} whileTap={{ scale: 0.98 }}
              onClick={() => navigate('/calorie')}
              className="rounded-[24px] p-6 bg-[rgba(255,255,255,0.03)] border border-[rgba(255,255,255,0.05)] shadow-sm backdrop-blur-xl cursor-pointer"
            >
              <div className="flex justify-between items-center mb-5">
                <div className="text-[12px] font-semibold text-[rgba(235,235,245,0.5)] uppercase tracking-widest">Calories</div>
                <ChevronRight size={16} className="text-[rgba(235,235,245,0.4)]" />
              </div>
              
              <div className="flex items-baseline gap-1 mb-6">
                <span className="text-[36px] font-bold text-white tracking-tighter leading-none"><AnimatedNumber value={eatenKcal} duration={1000} /></span>
                <span className="text-[20px] font-semibold text-[rgba(235,235,245,0.4)]">/ {dailyTargetKcal}</span>
                <span className="text-[13px] font-medium text-[rgba(235,235,245,0.4)] ml-1 uppercase tracking-widest">kcal</span>
              </div>

              <div className="flex items-center gap-6">
                <div className="relative flex items-center justify-center w-[100px] h-[100px] shrink-0">
                  <svg width="100" height="100" viewBox="0 0 100 100" className="transform -rotate-90">
                    <circle cx="50" cy="50" r="42" fill="transparent" stroke="rgba(255,255,255,0.05)" strokeWidth="10" />
                    <circle cx="50" cy="50" r="42" fill="transparent" stroke="#D4FF00" strokeWidth="10" strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      style={{ strokeDashoffset: mounted ? ringOffset : ringCircumference, transition: "stroke-dashoffset 1s cubic-bezier(0.34,1.56,0.64,1) 0.2s" }}
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <div className="text-[22px] font-bold text-white tracking-tighter leading-none">
                      {Math.round((calPct) * 100)}%
                    </div>
                  </div>
                </div>
                
                <div className="flex flex-col">
                  <div className="flex items-baseline gap-1 mb-1">
                    <span className="text-[24px] font-bold text-white tracking-tight leading-none"><AnimatedNumber value={remainingKcal > 0 ? remainingKcal : 0} duration={800} /></span>
                    <span className="text-[14px] font-medium text-white/60">kcal</span>
                  </div>
                  <div className="text-[14px] font-medium text-white/50 mb-3">Remaining</div>
                  <div className="flex items-center gap-1.5">
                    <Flame size={14} className={remainingKcal >= 0 ? "text-[#D4FF00]" : "text-[#FF4D1C]"} />
                    <span className={`text-[12px] font-bold tracking-wide uppercase ${remainingKcal >= 0 ? 'text-[#D4FF00]' : 'text-[#FF4D1C]'}`}>{remainingKcal >= 0 ? 'On track' : 'Over limit'}</span>
                  </div>
                </div>
              </div>
            </motion.div>

            {/* Macronutrients */}
            <motion.div 
              whileHover={{ scale: 1.01 }} whileTap={{ scale: 0.98 }}
              className="rounded-[24px] p-6 bg-[rgba(255,255,255,0.03)] border border-[rgba(255,255,255,0.05)] shadow-sm backdrop-blur-xl"
            >
              <div className="flex justify-between items-center mb-7">
                <div className="text-[12px] font-semibold text-[rgba(235,235,245,0.5)] uppercase tracking-widest">Macronutrients</div>
                <div className="text-[12px] font-bold text-[#D4FF00] flex items-center gap-1 cursor-pointer tracking-wide" onClick={() => navigate('/protein')}>
                  Details <ChevronRight size={14} />
                </div>
              </div>

              <div className="flex flex-col gap-7">
                {/* Protein */}
                <div>
                  <div className="flex justify-between items-center mb-3">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-[12px] bg-[rgba(55,138,221,0.1)] flex items-center justify-center">
                         <Dna size={16} className="text-[#378ADD]" />
                      </div>
                      <span className="text-[15px] font-bold text-white tracking-tight">Protein</span>
                    </div>
                    <div className="text-[15px] font-bold tracking-tight">
                      <span className="text-white">{eatenProtein}</span>
                      <span className="text-[rgba(235,235,245,0.4)]"> / {proteinTarget}g</span>
                    </div>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[rgba(255,255,255,0.05)] overflow-hidden shadow-inner">
                    <div className="h-full bg-[#378ADD] rounded-full" style={{ width: mounted ? `${proPct * 100}%` : '0%', transition: "width 1s cubic-bezier(0.34,1.56,0.64,1) 0.3s" }} />
                  </div>
                </div>

                {/* Fat */}
                <div>
                  <div className="flex justify-between items-center mb-3">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-[12px] bg-[rgba(255,255,255,0.1)] flex items-center justify-center">
                         <Droplet size={16} className="text-white" />
                      </div>
                      <span className="text-[15px] font-bold text-white tracking-tight">Fat</span>
                    </div>
                    <div className="text-[15px] font-bold tracking-tight">
                      <span className="text-white">{eatenFat}</span>
                      <span className="text-[rgba(235,235,245,0.4)]"> / {fatTarget}g</span>
                    </div>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[rgba(255,255,255,0.05)] overflow-hidden shadow-inner">
                    <div className="h-full bg-white rounded-full" style={{ width: mounted ? `${fatPct * 100}%` : '0%', transition: "width 1s cubic-bezier(0.34,1.56,0.64,1) 0.4s" }} />
                  </div>
                </div>

                {/* Carbs */}
                <div>
                  <div className="flex justify-between items-center mb-3">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-[12px] bg-[rgba(255,255,255,0.1)] flex items-center justify-center">
                         <Wheat size={16} className="text-white" />
                      </div>
                      <span className="text-[15px] font-bold text-white tracking-tight">Carbs</span>
                    </div>
                    <div className="text-[15px] font-bold tracking-tight">
                      <span className="text-white">{eatenCarbs}</span>
                      <span className="text-[rgba(235,235,245,0.4)]"> / {carbsTarget}g</span>
                    </div>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[rgba(255,255,255,0.05)] overflow-hidden shadow-inner">
                    <div className="h-full bg-white rounded-full" style={{ width: mounted ? `${carbPct * 100}%` : '0%', transition: "width 1s cubic-bezier(0.34,1.56,0.64,1) 0.5s" }} />
                  </div>
                </div>
              </div>
            </motion.div>

            {/* Weight Progress & Daily Score Row */}
            <div className="grid grid-cols-2 gap-4">
              {/* Weight Progress */}
              <motion.div 
                whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.98 }}
                onClick={() => navigate('/progress')}
                className="rounded-[24px] p-5 bg-[rgba(255,255,255,0.03)] border border-[rgba(255,255,255,0.05)] shadow-sm backdrop-blur-xl cursor-pointer flex flex-col justify-start h-[140px]"
              >
                <div className="flex justify-between items-start mb-2">
                  <div className="text-[11px] font-bold text-[rgba(235,235,245,0.5)] tracking-widest uppercase">Weight</div>
                  <Activity size={16} className="text-[#378ADD]" />
                </div>
                <div className="mt-2">
                  <div className="flex items-baseline gap-1">
                    <span className="text-[24px] font-bold tracking-tighter text-white leading-none">
                      {weightKg > 0 ? weightKg : '--'}
                    </span>
                    <span className="text-[14px] font-semibold text-[rgba(235,235,245,0.4)]">kg</span>
                  </div>
                </div>
              </motion.div>

              {/* Daily Score (Square) */}
              <motion.div 
                whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.98 }} 
                className="rounded-[24px] p-5 bg-[rgba(255,255,255,0.03)] border border-[rgba(255,255,255,0.05)] shadow-sm backdrop-blur-xl flex flex-col justify-between h-[140px]"
              >
                 <div className="flex justify-between items-start mb-2">
                    <div className="text-[11px] font-bold text-[rgba(235,235,245,0.5)] tracking-widest uppercase">Daily Score</div>
                    <Star size={16} className="text-[#D4FF00]" />
                 </div>
                 <div>
                    <div className="flex items-baseline gap-1 mb-1">
                      <span className="text-[28px] font-bold tracking-tighter text-white leading-none">
                        <AnimatedNumber value={completionScore} duration={1000} />
                      </span>
                      <span className="text-[14px] font-semibold text-[rgba(235,235,245,0.4)]">/ 100</span>
                    </div>
                    <div className="text-[12px] font-medium text-[rgba(235,235,245,0.5)] tracking-tight">
                      {completionScore > 80 ? "Great job! Keep going." : "Stay focused."}
                    </div>
                 </div>
              </motion.div>
            </div>

            {/* Smart Meal Suggestion */}
            <motion.div 
              whileHover={{ scale: 1.01 }} whileTap={{ scale: 0.98 }}
              onClick={() => navigate('/meals')}
              className="rounded-[24px] p-5 bg-[rgba(255,255,255,0.03)] border border-[rgba(255,255,255,0.05)] shadow-sm backdrop-blur-xl cursor-pointer flex flex-col justify-between relative overflow-hidden"
            >
              <div className="flex justify-between items-start mb-3 z-10">
                <div className="flex items-center gap-2">
                  <Sparkles size={16} className="text-[#D4FF00]" />
                  <span className="text-[11px] font-bold text-[rgba(235,235,245,0.5)] tracking-widest uppercase">Smart Suggestion</span>
                </div>
                <ChevronRight size={16} className="text-[rgba(235,235,245,0.4)]" />
              </div>
              
              {suggestions.length > 0 ? (
                <div className="z-10">
                  <div className="text-[16px] font-bold text-white tracking-tight leading-snug mb-3 pr-12">
                    {suggestions[0].name}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <span className="bg-[rgba(255,77,28,0.1)] text-[#FF4D1C] px-2.5 py-1 rounded-md text-[11px] font-bold">{suggestions[0].kcal} kcal</span>
                    <span className="bg-[rgba(55,138,221,0.1)] text-[#378ADD] px-2.5 py-1 rounded-md text-[11px] font-bold">{suggestions[0].protein}g Pro</span>
                    <span className="bg-[rgba(212,255,0,0.1)] text-[#D4FF00] px-2.5 py-1 rounded-md text-[11px] font-bold">{suggestions[0].carbs}g Carb</span>
                    <span className="bg-[rgba(255,255,255,0.1)] text-white px-2.5 py-1 rounded-md text-[11px] font-bold">{suggestions[0].fat}g Fat</span>
                  </div>
                </div>
              ) : (
                 <div className="text-[14px] font-medium text-zinc-400 z-10">You've hit your target for today!</div>
              )}

              {/* Decorative background glow */}
              <div className="absolute -bottom-8 -right-8 w-32 h-32 bg-[#D4FF00]/10 blur-3xl rounded-full z-0 pointer-events-none" />

              <div className="absolute bottom-5 right-5 w-10 h-10 bg-white rounded-full flex items-center justify-center shadow-[0_8px_32px_rgba(255,255,255,0.15)] z-10">
                <Plus size={20} strokeWidth={2.5} color="#000" />
              </div>
            </motion.div>
          </>
        )}

        
      </div>

      {/* FLOATING LOG BUTTON — sibling of the page-enter div, so position:fixed
          anchors to the viewport (not the transformed page-enter ancestor).
          Stays pinned while the page scrolls. */}
      <div
        className="fixed z-40 right-4 md:right-6 bottom-[calc(env(safe-area-inset-bottom,0px)+96px)] md:bottom-6"
        style={{ pointerEvents: 'auto' }}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            open();
          }}
          aria-label="Log a meal"
          style={{
            height: '52px',
            minWidth: '108px',
            padding: '0 20px 0 16px',
            borderRadius: '26px',
            background: '#FFFFFF',
            color: '#0A0A0A',
            border: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            cursor: 'pointer',
            boxShadow: '0 8px 28px rgba(0,0,0,0.4), 0 2px 8px rgba(0,0,0,0.3)',
            fontFamily: 'inherit',
            fontSize: '15px',
            fontWeight: 700,
            letterSpacing: '-0.01em',
            transition: 'transform 0.15s ease, box-shadow 0.15s ease',
            flexShrink: 0,
            WebkitTapHighlightColor: 'transparent',
          }}
          onPointerDown={(e) => { e.currentTarget.style.transform = 'scale(0.94)'; }}
          onPointerUp={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
          onPointerLeave={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
        >
          <Plus size={20} color="#0A0A0A" strokeWidth={2.5} />
          <span>Log</span>
        </button>
      </div>
      </>
    </PerfProfiler>
  );
}