import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { motion, MotionConfig } from 'motion/react';
import { Plus, Sunrise, Sun, Moon, Coffee, Lightbulb, Lock, ChevronLeft, ChevronRight, AlertTriangle } from 'lucide-react';
import { useDailyNutrition } from '@/features/nutrition/hooks/useDailyNutrition';
import { useAiCredits } from '@/features/nutrition/hooks/useAiCredits';
import { useEntitlements } from '@/features/pricing/hooks/useEntitlements';
import { useToast } from '@/shared/components/Toast';
import { useNetworkConnectivity } from '@/shared/hooks/useNetworkConnectivity';
import { useMealLogLauncher } from '@/shared/contexts/MealLogLauncherProvider';
import { EmptyState } from '@/shared/components/EmptyState';
import { MealLoggerSkeleton } from '@/shared/components/Skeletons';
import { MealSlotRow, formatMacro } from '../components/MealSlotRow';
import { EditMealModal } from '../components/EditMealModal';
import { LogCalendar } from '../components/LogCalendar';
import { mealService } from '../services/mealService';
import { profileService } from '@/features/profile/services/profileService';
import { reportService } from '@/features/reports/services/reportService';
import { onMealSaved } from '@/features/nutrition/utils/mealSync';
import { classifyDay, type GoalType, type MetricStatus } from '@/shared/utils/dayStatus';
import { getKolkataDateString, shiftKolkataDateString, kolkataDateStringToUtcMidnight } from '@/shared/utils/timezone';
import { haptics } from '@/shared/utils/haptics';
import { cn } from '@/shared/utils/utils';
import { DbMealLog } from '@/shared/types/supabase';
import { gymService, type GymMemberMealContext } from '@/features/gym/services/gymService';

export interface GymOwnerViewer {
  gymId: string;
  memberId: string;
  joinedAt: string;
}

interface MealLoggerPageProps {
  viewerMode?: 'member' | 'gym-owner';
  gymViewer?: GymOwnerViewer;
}

export function MealLoggerPage({ viewerMode = 'member', gymViewer }: MealLoggerPageProps) {
  const readOnly = viewerMode === 'gym-owner' && !!gymViewer;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const isOnline = useNetworkConnectivity();
  const { openForDate } = useMealLogLauncher();
  const { credits } = useAiCredits(!readOnly);
  const { entitlements, plan } = useEntitlements(!readOnly);
  const [selectedDateStr, setSelectedDateStr] = useState<string>(() => getKolkataDateString());
  const [editingMeal, setEditingMeal] = useState<(DbMealLog & { id: string }) | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);

  const memberContextQuery = useQuery({
    queryKey: ['gym', 'meal-context', gymViewer?.gymId, gymViewer?.memberId],
    queryFn: async () => {
      const result = await gymService.mealContext(gymViewer!.gymId, gymViewer!.memberId);
      if (!result.ok) throw new Error(result.message);
      return result.data[0] ?? null;
    },
    enabled: readOnly,
  });
  const memberContext = memberContextQuery.data as GymMemberMealContext | null | undefined;
  const profileQuery = useQuery({ queryKey: ['profile'], queryFn: () => profileService.getProfile(), enabled: !readOnly });
  const goalQuery = useQuery({ queryKey: ['goal'], queryFn: () => profileService.getGoal(), enabled: !readOnly });
  const firstMealDateQuery = useQuery({ queryKey: ['firstMealDate'], queryFn: () => mealService.getFirstMealDate(), enabled: !readOnly });
  const dailyMetricsQuery = useQuery({ queryKey: ['dailyMetrics'], queryFn: () => reportService.getDailyMetrics(), enabled: !readOnly });
  const profile = profileQuery.data;
  const goal = goalQuery.data;
  const viewerJoinDate = gymViewer ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(gymViewer.joinedAt)) : getKolkataDateString();
  const firstMealDate = readOnly ? memberContext?.first_meal_date ?? viewerJoinDate : firstMealDateQuery.data;
  const memberDailyMetrics = useQuery({
    queryKey: ['gym', 'member-daily-metrics', gymViewer?.gymId, gymViewer?.memberId],
    queryFn: async () => {
      const result = await gymService.dailyMetrics(gymViewer!.gymId, gymViewer!.memberId, viewerJoinDate, getKolkataDateString());
      if (!result.ok) throw new Error(result.message);
      return result.data;
    },
    enabled: readOnly && !!memberContext,
  });
  const dailyMetrics = readOnly ? memberDailyMetrics.data ?? [] : dailyMetricsQuery.data ?? [];

  const todayStr = getKolkataDateString();
  const {
    meals, isMealsLoading: isLoading, isMealsError, refetchMeals, eatenKcal, eatenProtein, eatenFat, eatenCarbs,
    proteinTarget, dailyTargetKcal, fatTarget, carbsTarget, remaining, calPct, proPct,
  } = useDailyNutrition(selectedDateStr, readOnly ? {
    queryKey: ['gym', 'member-meal-page-items', gymViewer!.gymId, gymViewer!.memberId],
    enabled: !!memberContext,
    profileData: {
      dailyCalorieGoal: memberContext?.target_kcal ?? 0,
      targetMacros: {
        protein: memberContext?.protein_target ?? 0,
        carbs: memberContext?.carbs_target ?? 0,
        fat: memberContext?.fat_target ?? 0,
      },
    },
    getMeals: async (dateStr) => {
      const result = await gymService.mealPageItems(
        gymViewer!.gymId,
        gymViewer!.memberId,
        kolkataDateStringToUtcMidnight(dateStr).toISOString(),
        kolkataDateStringToUtcMidnight(shiftKolkataDateString(dateStr, 1)).toISOString(),
      );
      if (!result.ok) throw new Error(result.message);
      return result.data;
    },
  } : undefined);

  const baseFloorDate = readOnly ? viewerJoinDate : firstMealDate ?? (profile?.created_at ? getKolkataDateString(new Date(profile.created_at)) : todayStr);
  const entitlementFloorDate = readOnly || entitlements.historyDays == null ? null : shiftKolkataDateString(todayStr, -(entitlements.historyDays - 1));
  const lockFloorDate = entitlementFloorDate ? shiftKolkataDateString(entitlementFloorDate, -1) : null;
  const floorDate = entitlementFloorDate && entitlementFloorDate > baseFloorDate ? entitlementFloorDate : baseFloorDate;
  const isLockedDay = !readOnly && entitlementFloorDate != null && selectedDateStr < entitlementFloorDate && selectedDateStr >= (lockFloorDate ?? entitlementFloorDate);

  const goalType: GoalType = (readOnly ? memberContext?.goal_type ?? 'cut' : goal?.goal_type ?? 'cut') as GoalType;
  const isViewingToday = selectedDateStr === todayStr;
  const todayStatus: MetricStatus | null = isViewingToday && dailyTargetKcal > 0
    ? classifyDay(goalType, { actual_calories: eatenKcal, target_calories: dailyTargetKcal, actual_protein: eatenProtein, target_protein: proteinTarget })
    : null;

  const dateKeyStr = selectedDateStr;
  const isToday = (s: string) => s === getKolkataDateString();
  const isYesterday = (s: string) => s === shiftKolkataDateString(getKolkataDateString(), -1);
  const isAtOrBeforeFloor = (s: string) => lockFloorDate != null ? s <= lockFloorDate : s <= floorDate;
  const formatDateLabel = (s: string) => {
    if (isToday(s)) return 'Today';
    if (isYesterday(s)) return 'Yesterday';
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };

  const breakfastMeals = meals.filter((m: any) => m.meal_slot?.toLowerCase() === 'breakfast');
  const lunchMeals = meals.filter((m: any) => m.meal_slot?.toLowerCase() === 'lunch');
  const dinnerMeals = meals.filter((m: any) => m.meal_slot?.toLowerCase() === 'dinner');
  const snackMeals = meals.filter((m: any) => { const s = m.meal_slot?.toLowerCase(); return !s || s === 'snack' || s === 'snacks' || !['breakfast', 'lunch', 'dinner'].includes(s); });

  const caloriePercent = Math.min(100, calPct * 100);
  const proteinPercent = Math.min(100, proPct * 100);

  const deleteMealMutation = useMutation({
    mutationFn: async (id: string) => {
      if (typeof window !== 'undefined' && !navigator.onLine) {
        const { offlineSyncService } = await import('@/shared/services/offlineSyncService');
        offlineSyncService.enqueue({ type: 'DELETE_MEAL', payload: id });
        return id;
      }
      await mealService.deleteMeal(id);
      return id;
    },
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ['meals', 'date', dateKeyStr] });
      const previousMeals = queryClient.getQueryData<any[]>(['meals', 'date', dateKeyStr]);
      const newMeals = previousMeals ? previousMeals.filter((m: any) => m.id !== id) : [];
      queryClient.setQueryData(['meals', 'date', dateKeyStr], newMeals);
      return { previousMeals };
    },
    onError: (_err, _id, context) => { if (context?.previousMeals) queryClient.setQueryData(['meals', 'date', dateKeyStr], context.previousMeals); },
    onSettled: () => { onMealSaved(dateKeyStr); },
  });

  const updateMealMutation = useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Parameters<typeof mealService.updateMeal>[1] }) => {
      if (typeof window !== 'undefined' && !navigator.onLine) throw new Error('Editing requires an internet connection.');
      await mealService.updateMeal(id, updates);
      return { id, updates };
    },
    onMutate: async ({ id, updates }) => {
      await queryClient.cancelQueries({ queryKey: ['meals', 'date', dateKeyStr] });
      const previousMeals = queryClient.getQueryData<any[]>(['meals', 'date', dateKeyStr]);
      if (previousMeals) queryClient.setQueryData(['meals', 'date', dateKeyStr], previousMeals.map((m) => m.id === id ? { ...m, ...updates } : m));
      return { previousMeals };
    },
    onError: (_err, _vars, context) => { if (context?.previousMeals) queryClient.setQueryData(['meals', 'date', dateKeyStr], context.previousMeals); },
    onSuccess: () => { haptics.success(); setEditingMeal(null); },
    onSettled: () => { onMealSaved(dateKeyStr); },
  });

  const handleDeleteMeal = (id: string) => deleteMealMutation.mutate(id);
  const handleDropMeal = (mealId: string, newSlot: string) => {
    if (readOnly) return;
    const meal = meals.find((m: any) => m.id === mealId);
    if (!meal || meal.meal_slot === newSlot) return;
    updateMealMutation.mutate({ id: mealId, updates: { meal_slot: newSlot as any } });
    haptics.success();
    toast({ type: 'success', message: `Moved meal to ${newSlot}`, duration: 2000 });
  };

  if (readOnly && (memberContextQuery.isError || memberDailyMetrics.isError || isMealsError)) {
    return <div className="min-h-[50vh] rounded-[24px] border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.03)] p-6 text-center text-white" role="alert">
      <h2 className="text-lg font-semibold">Shared meals unavailable</h2>
      <p className="mt-2 text-sm text-white/60">{memberContextQuery.error instanceof Error ? memberContextQuery.error.message : memberDailyMetrics.error instanceof Error ? memberDailyMetrics.error.message : 'Could not load the member’s consented meal data.'}</p>
      <button type="button" className="mt-4 min-h-11 rounded-full border border-white/10 px-5" onClick={() => { void memberContextQuery.refetch(); void memberDailyMetrics.refetch(); void refetchMeals(); }}>Try again</button>
    </div>;
  }

  if (isLoading || (readOnly && memberContextQuery.isLoading)) {
    if (!isOnline) {
      return (
        <div className="min-h-screen bg-[#0A0A0A] pb-[100px] flex flex-col items-center justify-center px-6 text-center">
          <AlertTriangle className="w-12 h-12 text-[rgba(255,255,255,0.2)] mb-4" />
          <h2 className="text-[18px] font-semibold text-white mb-2">You're offline</h2>
          <p className="text-[14px] text-[rgba(255,255,255,0.6)]">Connect to the internet to load your meals for the first time.</p>
        </div>
      );
    }
    return <MealLoggerSkeleton />;
  }

  return (
    <MotionConfig reducedMotion="user">
      <>
        <div className="screen-container screen-enter" style={{ display: 'flex', flexDirection: 'column' }}>
          {/* Date nav */}
          <div className="mb-6 flex items-center justify-between">
            <div className="flex flex-col">
              <h2 className="text-[28px] font-semibold text-white tracking-tight">Meal Log</h2>
              <div className="text-[14px] font-medium text-[rgba(235,235,245,0.5)] mt-0.5">{formatDateLabel(selectedDateStr)}</div>
            </div>
            <div className="flex items-center gap-3">
              <button onClick={() => { if (isAtOrBeforeFloor(selectedDateStr)) return; setSelectedDateStr(shiftKolkataDateString(selectedDateStr, -1)); }} disabled={isAtOrBeforeFloor(selectedDateStr)} className={cn('min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-all', isAtOrBeforeFloor(selectedDateStr) ? 'opacity-30 cursor-not-allowed' : 'bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.1)] cursor-pointer active:scale-95')} aria-label="Previous Day">
                <ChevronLeft size={18} className="text-white" />
              </button>
              <button onClick={() => setCalendarOpen(true)} aria-label="Open calendar" className="text-[15px] font-semibold text-white min-w-[85px] text-center tracking-tight hover:text-[#D4FF00] transition-colors">
                {formatDateLabel(selectedDateStr)}
              </button>
              <button onClick={() => { if (isToday(selectedDateStr)) return; setSelectedDateStr(shiftKolkataDateString(selectedDateStr, 1)); }} disabled={isToday(selectedDateStr)} className={cn('min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-all', isToday(selectedDateStr) ? 'opacity-30 cursor-not-allowed' : 'bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.1)] cursor-pointer active:scale-95')}>
                <ChevronRight size={18} className="text-white" />
              </button>
            </div>
          </div>

          {/* Locked day */}
          {isLockedDay && (
            <div className="relative mt-2">
              <div aria-hidden="true" className="absolute inset-0 blur-[10px] opacity-25 pointer-events-none select-none px-5 space-y-4">
                <div className="rounded-[24px] bg-[rgba(255,255,255,0.06)] h-[220px]" />
                <div className="rounded-[24px] bg-[rgba(255,255,255,0.05)] h-[96px]" />
              </div>
              <div className="relative z-10 flex flex-col items-center justify-center text-center px-6 pt-16 pb-24">
                <div className="w-20 h-20 rounded-full flex items-center justify-center mb-6" style={{ background: 'radial-gradient(circle at 30% 30%, rgba(212,255,0,0.18), rgba(212,255,0,0.04))', border: '1px solid rgba(212,255,0,0.30)' }}>
                  <Lock size={32} className="text-[#D4FF00]" strokeWidth={2.2} />
                </div>
                <h3 className="text-[22px] font-semibold text-white tracking-tight mb-3">This day is locked</h3>
                <p className="text-[14px] text-zinc-400 leading-relaxed max-w-[280px] mb-8">Your detailed history beyond {plan === 'discipline' ? '180' : '14'} days is available with {plan === 'discipline' ? 'Premium' : 'Discipline'}.</p>
                <button type="button" onClick={() => navigate('/pricing')} className="bg-[#D4FF00] text-black px-8 py-3.5 rounded-full font-semibold text-[15px] active:scale-95 transition-transform min-h-[48px]">Get {plan === 'discipline' ? 'Premium' : 'Discipline'}</button>
              </div>
            </div>
          )}

          {/* Calorie summary */}
          {!isLockedDay && (
            <div className="mb-6 rounded-[24px] bg-[rgba(255,255,255,0.03)] border border-[rgba(255,255,255,0.05)] p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-5">
              <div className="text-[12px] font-semibold uppercase tracking-widest text-[rgba(235,235,245,0.5)]">Daily Summary</div>
              <div className="flex items-center gap-3 flex-wrap">
                <div className="text-[16px] font-bold" style={{ color: remaining.calories > 0 ? '#D4FF00' : '#FF4D1C' }}>
                  {remaining.calories > 0
                    ? `${formatMacro(remaining.calories)} kcal left`
                    : `Over budget by ${formatMacro(Math.abs(remaining.calories))} kcal`}
                </div>
                {remaining.protein <= 0 ? (
                  <span className="text-[13px] text-[rgba(255,255,255,0.4)]">
                    Protein target met
                  </span>
                ) : (
                  <span className="text-[13px] text-[rgba(255,255,255,0.6)]">
                    {formatMacro(remaining.protein)}g protein left today
                  </span>
                )}
              </div>
            </div>
              <div className="mb-4">
                <div className="flex justify-between mb-1.5 items-end">
                  <span className="text-[13px] font-medium text-[rgba(235,235,245,0.5)]">Calories</span>
                  <span className="text-[14px] font-bold text-white">{eatenKcal} <span className="text-[11px] text-[rgba(255,255,255,0.5)]">/ {dailyTargetKcal}</span></span>
                </div>
                <div className="h-2 bg-[rgba(255,255,255,0.05)] rounded-full overflow-hidden">
                  <div className="h-full rounded-full origin-left transition-transform duration-1000" style={{ transform: `translateX(-${100 - caloriePercent}%)`, background: eatenKcal > dailyTargetKcal ? '#FF4D1C' : '#D4FF00' }} />
                </div>
              </div>
              <div>
                <div className="flex justify-between mb-1.5 items-end">
                  <span className="text-[13px] font-medium text-[rgba(235,235,245,0.5)]">Protein</span>
                  <span className="text-[14px] font-bold text-white">{eatenProtein}g <span className="text-[11px] text-[rgba(255,255,255,0.5)]">/ {proteinTarget}g</span></span>
                </div>
                <div className="h-2 bg-[rgba(255,255,255,0.05)] rounded-full overflow-hidden">
                  <div className="h-full rounded-full bg-[#378ADD] origin-left transition-transform duration-1000" style={{ transform: `translateX(-${100 - proteinPercent}%)` }} />
                </div>
              </div>
              <div className="grid grid-cols-4 gap-2 mt-5 pt-4 border-t border-[rgba(255,255,255,0.06)]">
                {[{ label: 'Kcal', val: eatenKcal, unit: '', color: '#FF4D1C' }, { label: 'Protein', val: eatenProtein, unit: 'g', color: '#378ADD' }, { label: 'Fat', val: eatenFat, unit: 'g', color: 'white' }, { label: 'Carbs', val: eatenCarbs, unit: 'g', color: 'white' }].map(item => (
                  <div key={item.label} className="text-center">
                    <div className="text-[16px] font-bold" style={{ color: item.color }}>{formatMacro(item.val)}<span className="text-[12px]">{item.unit}</span></div>
                    <div className="text-[10px] text-[rgba(235,235,245,0.5)] uppercase tracking-widest mt-0.5">{item.label}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Meal slots */}
          {!isLockedDay && (
            <div>
              <div className="flex items-center justify-between mb-3 px-1">
                <div className="text-[12px] font-semibold uppercase tracking-widest text-[rgba(235,235,245,0.5)]">Meal Log</div>
                {!readOnly && credits && (
                  <div className="flex items-center gap-1 rounded-full border border-[rgba(212,255,0,0.3)] bg-[rgba(212,255,0,0.08)] px-2.5 py-1">
                    <span className="text-[11px] font-semibold text-[#D4FF00]">AI Credits · {credits.remaining}/{credits.limit}</span>
                  </div>
                )}
              </div>
              {meals.length === 0 && (
                <EmptyState icon={Lightbulb} title={readOnly ? 'No meals shared for this day' : 'No meals logged yet'} description={readOnly ? 'There are no consented meal entries for this date.' : "Your daily meal log is empty. Tap the '+' button below to add your first meal."} className="my-8 py-10" />
              )}
              <MealSlotRow readOnly={readOnly} slot="breakfast" icon={<Sunrise size={20} />} label="Breakfast" timeRange="6 am – 12 pm" meals={breakfastMeals} onDelete={handleDeleteMeal} onEdit={(meal: any) => setEditingMeal(meal)} onDropMeal={handleDropMeal} />
              <MealSlotRow readOnly={readOnly} slot="lunch" icon={<Sun size={20} />} label="Lunch" timeRange="12 pm – 6 pm" meals={lunchMeals} onDelete={handleDeleteMeal} onEdit={(meal: any) => setEditingMeal(meal)} onDropMeal={handleDropMeal} />
              <MealSlotRow readOnly={readOnly} slot="dinner" icon={<Moon size={20} />} label="Dinner" timeRange="6 pm – 10 pm" meals={dinnerMeals} onDelete={handleDeleteMeal} onEdit={(meal: any) => setEditingMeal(meal)} onDropMeal={handleDropMeal} />
              <MealSlotRow readOnly={readOnly} slot="snack" icon={<Coffee size={20} />} label="Snack" timeRange="Anytime" meals={snackMeals} onDelete={handleDeleteMeal} onEdit={(meal: any) => setEditingMeal(meal)} onDropMeal={handleDropMeal} />
            </div>
          )}

          <div style={{ height: '120px', flexShrink: 0 }} aria-hidden="true" />
        </div>

        {/* FAB — opens the shared sheet with the currently selected date */}
        {!readOnly && !isLockedDay && (
          <div className="screen-enter" style={{ position: 'fixed', bottom: 'calc(env(safe-area-inset-bottom, 0px) + 96px)', right: '16px', zIndex: 49, pointerEvents: 'auto' }}>
            <button
              onClick={() => openForDate(selectedDateStr)}
              aria-label="Log a meal"
              style={{
                height: '52px', minWidth: '108px', padding: '0 20px 0 16px', borderRadius: '26px',
                background: '#FFFFFF', color: '#0A0A0A', border: 'none',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                cursor: 'pointer', boxShadow: '0 8px 28px rgba(0,0,0,0.4), 0 2px 8px rgba(0,0,0,0.3)',
                fontFamily: 'inherit', fontSize: '15px', fontWeight: 700,
                transition: 'transform 0.15s ease, box-shadow 0.15s ease', flexShrink: 0,
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              <Plus size={20} color="#0A0A0A" strokeWidth={2.5} />
              <span>Log</span>
            </button>
          </div>
        )}

        {/* Edit meal modal (still page-level for the meals list) */}
        {!readOnly && <EditMealModal
          isOpen={!!editingMeal}
          onClose={() => setEditingMeal(null)}
          meal={editingMeal}
          onSave={(updates) => { if (!editingMeal) return; updateMealMutation.mutate({ id: editingMeal.id, updates }); }}
        />}

        {/* Calendar */}
        <LogCalendar
          isOpen={calendarOpen}
          onClose={() => setCalendarOpen(false)}
          floorDate={baseFloorDate}
          minDate={readOnly ? baseFloorDate : undefined}
          historyDays={readOnly ? null : entitlements.historyDays}
          selectedDate={selectedDateStr}
          onSelectDate={setSelectedDateStr}
          goalType={goalType}
          todayStatus={todayStatus}
          metrics={dailyMetrics}
        />
      </>
    </MotionConfig>
  );
}
