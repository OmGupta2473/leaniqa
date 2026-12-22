import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { springTap } from '../components/motion';
import { ChevronLeft, Lock } from 'lucide-react';
import { useEntitlements } from '@/features/pricing/hooks/useEntitlements';
import { shiftWeek } from '@/shared/utils/weekKey';

import { weeklyReportService } from '../services/weeklyReportService';
import { useLiveWeekReport } from '../hooks/useLiveWeekReport';
import { useTrendData } from '../hooks/useTrendData';
import { TrendChart } from '../components/TrendChart';
import { WeekSelector } from '../components/WeekSelector';
import { WeekPickerSheet } from '../components/WeekPickerSheet';
import { HeroCard } from '../components/HeroCard';
import { ComparisonStrip } from '../components/ComparisonStrip';
import { CoachSummaryCard } from '../components/CoachSummaryCard';
import { BestDayCard } from '../components/BestDayCard';
import { PlanValueFooter } from '../components/PlanValueFooter';
import { DayTimeline } from '../components/DayTimeline';
import { DayDetailPanel } from '../components/DayDetailPanel';
import { InsightsSection } from '../components/InsightsSection';
import { MacroBalance } from '../components/MacroBalance';
import { getWeekSelectorState, shouldShowGraceHint } from '../utils/weekNavigation';
import { getWeekStart, getWeekEnd, computeWeekStatus } from '@/shared/utils/weekKey';
import { getKolkataDateString, kolkataDateStringToUtcMidnight, shiftKolkataDateString } from '@/shared/utils/timezone';
import { WeeklyReportSkeleton } from '@/shared/components/Skeletons';
import { useNetworkConnectivity } from '@/shared/hooks/useNetworkConnectivity';
import { analytics } from '@/shared/utils/analytics';
import { gymService, type GymMemberReportDailyData } from '@/features/gym/services/gymService';
import type { DbMealLog, DbWeeklyReport, DbWeightLog } from '@/shared/types/supabase';
import { computeWeeklyReport, getTrendDataForToday } from '@/shared/utils/weeklyEngine';

export interface WeeklyGymViewer {
  gymId: string;
  memberId: string;
  joinedAt: string;
  shareMeals: boolean;
  shareBodyStats: boolean;
}

interface WeeklyReportPageProps {
  viewerMode?: 'member' | 'gym-owner';
  gymViewer?: WeeklyGymViewer;
}

export function WeeklyReportPage({ viewerMode = 'member', gymViewer }: WeeklyReportPageProps) {
  const readOnly = viewerMode === 'gym-owner' && !!gymViewer;
  const navigate = useNavigate();
  const todayIso = getKolkataDateString();
  const currentWeekStart = getWeekStart(todayIso);
  const isOnline = useNetworkConnectivity();

  const [selectedWeekStart, setSelectedWeekStart] = useState(currentWeekStart);
  const [selectedDayDate, setSelectedDayDate] = useState<string | null>(null);
  const [isPickerOpen, setIsPickerOpen] = useState(false);

  const { entitlements, plan } = useEntitlements(!readOnly);
  
  // Calculate the earliest week allowed by the user's plan
  const entitlementWeeks = entitlements.historyDays === null ? null : Math.floor(entitlements.historyDays / 7);
  const earliestEntitledWeekStart = entitlementWeeks === null ? null : shiftWeek(currentWeekStart, -(entitlementWeeks - 1));
  
  // If the selected week is older than the plan allows, lock it
  const isHistoryLocked = !readOnly && earliestEntitledWeekStart !== null && selectedWeekStart < earliestEntitledWeekStart;

  const viewerJoinDate = gymViewer ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(gymViewer.joinedAt)) : todayIso;
  const viewerFirstWeek = getWeekStart(viewerJoinDate);
  const viewerContextQuery = useQuery({
    queryKey: ['gym', 'report-context', gymViewer?.gymId, gymViewer?.memberId],
    queryFn: async () => {
      const result = await gymService.reportContext(gymViewer!.gymId, gymViewer!.memberId);
      if (!result.ok) throw new Error(result.message);
      return result.data[0] ?? null;
    },
    enabled: readOnly,
  });
  const viewerRowsQuery = useQuery({
    queryKey: ['gym', 'report-rows', gymViewer?.gymId, gymViewer?.memberId],
    queryFn: async () => {
      const result = await gymService.reportRows(gymViewer!.gymId, gymViewer!.memberId, viewerJoinDate, todayIso);
      if (!result.ok) throw new Error(result.message);
      return result.data;
    },
    enabled: readOnly,
  });
  const viewerDailyQuery = useQuery({
    queryKey: ['gym', 'report-daily-data', gymViewer?.gymId, gymViewer?.memberId],
    queryFn: async () => {
      const result = await gymService.reportDailyData(gymViewer!.gymId, gymViewer!.memberId, viewerJoinDate, todayIso);
      if (!result.ok) throw new Error(result.message);
      return result.data;
    },
    enabled: readOnly,
  });
  const viewerWeightsQuery = useQuery({
    queryKey: ['gym', 'report-weight-logs', gymViewer?.gymId, gymViewer?.memberId],
    queryFn: async () => {
      const result = await gymService.weightLogs(gymViewer!.gymId, gymViewer!.memberId, viewerJoinDate, todayIso);
      if (!result.ok) throw new Error(result.message);
      return result.data;
    },
    enabled: readOnly && gymViewer.shareBodyStats,
  });

  const { data: reportsList = [] } = useQuery({
    queryKey: ['weeklyReports', 'list'],
    queryFn: () => weeklyReportService.listWeeksWithReports(),
    enabled: !readOnly,
  });

  const earliestWeekStart = readOnly ? viewerFirstWeek :
    reportsList.length > 0
      ? reportsList[reportsList.length - 1].week_start
      : currentWeekStart;

  const nav = getWeekSelectorState(
    selectedWeekStart,
    currentWeekStart,
    earliestWeekStart,
  );

  const isCurrentWeek = selectedWeekStart === currentWeekStart;

  const { data: persistedReport, isLoading: persistedLoading } = useQuery({
    queryKey: ['weeklyReport', selectedWeekStart],
    queryFn: () => weeklyReportService.getWeek(selectedWeekStart),
    enabled: !isCurrentWeek,
  });

  const { data: liveReport, isLoading: liveLoading } = useLiveWeekReport(
    selectedWeekStart,
    isCurrentWeek && !readOnly,
  );

  const viewerProfile = viewerContextQuery.data;
  const viewerDailyData = viewerDailyQuery.data ?? [];
  const viewerSyntheticReport = useMemo<DbWeeklyReport | null>(() => {
    if (!readOnly || !viewerProfile || viewerProfile.target_kcal == null || viewerProfile.protein_target == null || viewerProfile.carbs_target == null || viewerProfile.fat_target == null) return null;
    const weekEndDate = getWeekEnd(selectedWeekStart);
    const rows = viewerDailyData.filter((row) => row.date >= selectedWeekStart && row.date <= weekEndDate);
    const meals: DbMealLog[] = rows.map((row) => ({
      id: row.date, user_id: gymViewer!.memberId, meal_text: '',
      calories: row.calories, protein: row.protein_g, carbs: row.carbs_g, fat: row.fat_g,
      meal_time: kolkataDateStringToUtcMidnight(row.date).toISOString(),
    }));
    const weights: DbWeightLog[] = (viewerWeightsQuery.data ?? []).filter((row) => row.date >= selectedWeekStart && row.date <= weekEndDate).map((row) => ({
      user_id: gymViewer!.memberId, date: row.date, weight: row.weight, body_fat: row.body_fat ?? undefined,
    }));
    const result = computeWeeklyReport({
      weekStart: selectedWeekStart, weekEnd: weekEndDate, nowIsoDate: todayIso,
      meals, weightLogs: weights,
      targets: { calories: viewerProfile.target_kcal, protein: viewerProfile.protein_target, carbs: viewerProfile.carbs_target, fat: viewerProfile.fat_target },
    });
    const now = new Date().toISOString();
    return {
      user_id: gymViewer!.memberId, week_start: result.weekStartDate, week_end: result.weekEndDate,
      status: result.status, days_with_meals: result.daysWithMeals, days_with_weight: result.daysWithWeight,
      total_calories: result.totalCalories, avg_calories: result.avgCalories, target_calories: result.targetCalories,
      total_protein_g: result.totalProteinG, avg_protein_g: result.avgProteinG, target_protein_g: result.targetProteinG,
      total_carbs_g: result.totalCarbsG, avg_carbs_g: result.avgCarbsG, target_carbs_g: result.targetCarbsG,
      total_fat_g: result.totalFatG, avg_fat_g: result.avgFatG, target_fat_g: result.targetFatG,
      weekly_score: result.weeklyScore, confidence: result.confidence, day_summaries: result.daySummaries,
      computed_at: now, finalized_at: null, created_at: now, updated_at: now,
    };
  }, [readOnly, viewerProfile, viewerDailyData, viewerWeightsQuery.data, selectedWeekStart, todayIso, gymViewer]);
  const viewerSavedReport = viewerRowsQuery.data?.find((item) => item.week_start === selectedWeekStart) ?? null;
  const report = readOnly
    ? (isCurrentWeek || selectedWeekStart === viewerFirstWeek ? viewerSyntheticReport : viewerSavedReport ?? viewerSyntheticReport)
    : isCurrentWeek ? liveReport ?? persistedReport ?? null : persistedReport ?? null;
  const isLoading = readOnly
    ? viewerContextQuery.isLoading || viewerRowsQuery.isLoading || viewerDailyQuery.isLoading || (gymViewer.shareBodyStats && viewerWeightsQuery.isLoading)
    : isCurrentWeek ? liveLoading : persistedLoading;

  const { data: previousWeek = null } = useQuery({
    queryKey: ['weeklyReport', 'previous', selectedWeekStart],
    queryFn: () => weeklyReportService.getPreviousWeekWithMeals(selectedWeekStart),
    enabled: !readOnly,
  });
  const viewerPreviousReport = readOnly ? (viewerRowsQuery.data ?? []).filter((item) => item.week_start < selectedWeekStart && item.week_start >= shiftWeek(selectedWeekStart, -12) && item.days_with_meals > 0).sort((a,b) => b.week_start.localeCompare(a.week_start))[0] ?? null : null;

  const weekEnd = getWeekEnd(selectedWeekStart);
  const status = computeWeekStatus(weekEnd, todayIso);
  const showGrace = status === 'final' && shouldShowGraceHint(weekEnd, todayIso);

  // Trend data for 7/30-day charts
  const isTrendEnabled = isCurrentWeek || report != null;
  const trend7 = useTrendData({ days: 7, enabled: isTrendEnabled && !readOnly });
  const trend30 = useTrendData({ days: 30, enabled: isTrendEnabled && !readOnly });
  const viewerTrend7 = useMemo(() => viewerProfile?.target_kcal != null && viewerProfile.protein_target != null
    ? getTrendDataForToday(viewerDailyData.map((row) => ({ id: row.date, user_id: gymViewer!.memberId, meal_text: '', meal_time: kolkataDateStringToUtcMidnight(row.date).toISOString(), calories: row.calories, protein: row.protein_g, carbs: row.carbs_g, fat: row.fat_g })), todayIso, 7, { calories: viewerProfile.target_kcal, protein: viewerProfile.protein_target })
    : null, [viewerProfile, viewerDailyData, todayIso, gymViewer]);
  const viewerTrend30 = useMemo(() => viewerProfile?.target_kcal != null && viewerProfile.protein_target != null
    ? getTrendDataForToday(viewerDailyData.map((row) => ({ id: row.date, user_id: gymViewer!.memberId, meal_text: '', meal_time: kolkataDateStringToUtcMidnight(row.date).toISOString(), calories: row.calories, protein: row.protein_g, carbs: row.carbs_g, fat: row.fat_g })), todayIso, 30, { calories: viewerProfile.target_kcal, protein: viewerProfile.protein_target })
    : null, [viewerProfile, viewerDailyData, todayIso, gymViewer]);
  const [trendView, setTrendView] = useState<'7d' | '30d'>('7d');
  const viewerError = readOnly
    ? [viewerContextQuery, viewerRowsQuery, viewerDailyQuery, ...(gymViewer.shareBodyStats ? [viewerWeightsQuery] : [])].find((query) => query.isError)
    : undefined;

  if (viewerError) {
    const error = viewerError.error;
    return <section className="mx-auto my-8 max-w-3xl rounded-[24px] border border-white/10 bg-white/[0.03] p-6 text-center text-white" role="alert">
      <h2 className="text-lg font-semibold">Weekly report unavailable</h2>
      <p className="mt-2 text-sm text-white/65">{error instanceof Error ? error.message : 'Could not load the member’s consented report data.'}</p>
      <button type="button" className="mt-4 min-h-11 rounded-full border border-white/15 px-5" onClick={() => {
        void viewerContextQuery.refetch(); void viewerRowsQuery.refetch(); void viewerDailyQuery.refetch();
        if (gymViewer.shareBodyStats) void viewerWeightsQuery.refetch();
      }}>Try again</button>
    </section>;
  }

  return (
    <div className="page-enter pt-[calc(env(safe-area-inset-top)+20px)] pb-[calc(100px+env(safe-area-inset-bottom))] min-h-[100dvh] bg-[#0A0A0A] px-5">
      <div className="flex items-center justify-between mb-6">
        <button
          type="button"
          onClick={() => navigate(readOnly ? `/gym/${gymViewer!.gymId}/member/${gymViewer!.memberId}` : '/dashboard')}
          aria-label={readOnly ? 'Back to member overview' : 'Back to dashboard'}
          className="w-11 h-11 rounded-full flex items-center justify-center bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.06)] text-white transition-colors hover:bg-[rgba(255,255,255,0.08)]"
        >
          <ChevronLeft size={20} />
        </button>
        <h1 className="text-[22px] font-semibold text-white tracking-tight">
          Weekly Report
        </h1>
        <div className="w-11" />
      </div>

      <WeekSelector
        weekStart={selectedWeekStart}
        status={status}
        showGraceHint={showGrace}
        canGoPrev={nav.canGoPrev}
        canGoNext={nav.canGoNext}
        onPrev={() => {
          if (nav.prevWeekStart) {
            setSelectedWeekStart(nav.prevWeekStart);
            analytics.trackEvent('Weekly Report Week Changed', { direction: 'prev' });
          }
        }}
        onNext={() => {
          if (nav.nextWeekStart) {
            setSelectedWeekStart(nav.nextWeekStart);
            analytics.trackEvent('Weekly Report Week Changed', { direction: 'next' });
          }
        }}
        onOpenPicker={() => setIsPickerOpen(true)}
      />

      <WeekPickerSheet
        isOpen={isPickerOpen}
        onClose={() => setIsPickerOpen(false)}
        currentWeekStart={currentWeekStart}
        earliestWeekStart={earliestWeekStart}
        selectedWeekStart={selectedWeekStart}
        onSelect={(week) => {
          setSelectedWeekStart(week);
          analytics.trackEvent('Weekly Report Week Changed', { direction: 'jump' });
        }}
      />

      <div className="mt-8">
        {isHistoryLocked ? (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-[24px] border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.02)] p-8 text-center"
          >
            <div className="w-16 h-16 rounded-full bg-[rgba(212,255,0,0.1)] flex items-center justify-center mx-auto mb-5 border border-[rgba(212,255,0,0.2)]">
              <Lock size={28} className="text-[#D4FF00]" />
            </div>
            <h2 className="text-[20px] font-semibold text-white mb-2">History locked</h2>
            <p className="text-[14px] text-zinc-400 mb-6 max-w-[280px] mx-auto">
              Your detailed history beyond {entitlements.historyDays} days is available with {plan === 'free' ? 'Discipline' : 'Premium'}.
            </p>
            <button
              onClick={() => navigate('/pricing')}
              className="bg-[#D4FF00] text-black px-8 py-3 rounded-full font-semibold text-[15px]"
            >
              Upgrade Plan
            </button>
          </motion.div>
        ) : (
        <AnimatePresence mode="wait">
          {!isOnline && !report ? (
            <motion.div
              key="offline"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25 }}
              className="rounded-[24px] border border-dashed border-[rgba(255,255,255,0.08)] p-8 text-center"
            >
              <p className="text-[14px] text-zinc-500">
                You are offline. Connect to the internet to load this report.
              </p>
            </motion.div>
          ) : isLoading ? (
            <motion.div
              key="loading"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25 }}
            >
              <WeeklyReportSkeleton />
            </motion.div>
          ) : report ? (
            <motion.div
              key={selectedWeekStart}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            >
              <HeroCard report={report} />
              {/* Trend Chart - 7/30 day */}
              <div className="mb-6">
                <TrendChart
                  points={readOnly ? (trendView === '7d' ? viewerTrend7?.points ?? [] : viewerTrend30?.points ?? []) : trendView === '7d' ? trend7.data?.points ?? [] : trend30.data?.points ?? []}
                  targetCalories={readOnly ? (trendView === '7d' ? viewerTrend7?.targetCalories ?? 2000 : viewerTrend30?.targetCalories ?? 2000) : trendView === '7d' ? trend7.data?.targetCalories ?? 2000 : trend30.data?.targetCalories ?? 2000}
                  targetProteinG={readOnly ? (trendView === '7d' ? viewerTrend7?.targetProteinG ?? 150 : viewerTrend30?.targetProteinG ?? 150) : trendView === '7d' ? trend7.data?.targetProteinG ?? 150 : trend30.data?.targetProteinG ?? 150}
                />
                <div className="flex justify-center mt-3">
                  <div className="flex bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.06)] backdrop-blur-md p-1 rounded-full relative">
                    <button
                      onClick={() => setTrendView('7d')}
                      className={`relative px-6 py-1.5 rounded-full text-[13px] font-semibold transition-colors z-10 ${
                        trendView === '7d' ? 'text-[#D4FF00]' : 'text-white/50 hover:text-white/80'
                      }`}
                    >
                      {trendView === '7d' && (
                        <motion.div
                          layoutId="trend-view-pill"
                          className="absolute inset-0 bg-[#D4FF00]/15 border border-[#D4FF00]/30 shadow-[inset_0_1px_0_rgba(212,255,0,0.3),0_2px_12px_rgba(212,255,0,0.15)] rounded-full -z-10"
                          transition={springTap}
                        />
                      )}
                      7 Day
                    </button>
                    <button
                      onClick={() => setTrendView('30d')}
                      className={`relative px-6 py-1.5 rounded-full text-[13px] font-semibold transition-colors z-10 ${
                        trendView === '30d' ? 'text-[#D4FF00]' : 'text-white/50 hover:text-white/80'
                      }`}
                    >
                      {trendView === '30d' && (
                        <motion.div
                          layoutId="trend-view-pill"
                          className="absolute inset-0 bg-[#D4FF00]/15 border border-[#D4FF00]/30 shadow-[inset_0_1px_0_rgba(212,255,0,0.3),0_2px_12px_rgba(212,255,0,0.15)] rounded-full -z-10"
                          transition={springTap}
                        />
                      )}
                      30 Day
                    </button>
                  </div>
                </div>
              </div>
              {/* Weekly Action Items */}
              {report && (() => {
                const actionItems = weeklyReportService.generateActionItems({
                  daySummaries: report.day_summaries,
                  targets: { calories: report.target_calories, protein: report.target_protein_g },
                  streaks: {
                    calorie: { current: 0, longest: 0 },
                    protein: { current: 0, longest: 0 },
                  },
                });
                if (actionItems.length === 0) return null;
                return (
                  <div className="mb-6">
                    <div className="text-[12px] font-semibold uppercase tracking-widest text-[rgba(235,235,245,0.5)] mb-3">This Week</div>
                    <div className="space-y-2">
                      {actionItems.map((item, i) => (
                        <div key={i} className="rounded-xl border border-[rgba(255,255,255,0.06)] bg-[rgba(255,255,255,0.02)] p-4">
                          <div className="flex items-start gap-3">
                            <span className="flex-shrink-0 w-1.5 h-1.5 mt-1.5 rounded-full bg-[#D4FF00]" />
                            <span className="text-[13px] leading-relaxed text-[rgba(255,255,255,0.85)]">{item}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <DayTimeline
                key={selectedWeekStart}
                days={report.day_summaries}
                selectedDate={selectedDayDate}
                onSelectDate={setSelectedDayDate}
              />
              <AnimatePresence>
                {selectedDayDate && (
                  <DayDetailPanel
                    report={report}
                    selectedDate={selectedDayDate}
                    onClose={() => setSelectedDayDate(null)}
                    gymViewer={readOnly ? { ...gymViewer!, joinedAt: viewerJoinDate } : undefined}
                  />
                )}
              </AnimatePresence>
              <ComparisonStrip current={report} previous={readOnly ? viewerPreviousReport : previousWeek} />
              <CoachSummaryCard report={report} />
              <BestDayCard report={report} />
              <InsightsSection report={report} />
              
              {readOnly || entitlements.macroBalance ? (
                <MacroBalance report={report} />
              ) : (
                <div className="mt-6 rounded-[20px] border border-[rgba(255,255,255,0.06)] bg-[rgba(255,255,255,0.02)] px-5 py-6 text-center">
                  <Lock size={20} className="text-zinc-500 mx-auto mb-3" />
                  <div className="text-[14px] font-semibold text-white mb-1">Macro Balance</div>
                  <div className="text-[12px] text-zinc-500 mb-4">Unlock weekly macro distribution with Discipline.</div>
                  <button
                    onClick={() => navigate('/pricing')}
                    className="text-[13px] font-semibold text-[#D4FF00] hover:underline"
                  >
                    Upgrade ›
                  </button>
                </div>
              )}

              {!readOnly && <PlanValueFooter />}
            </motion.div>
          ) : (
            <motion.div
              key="empty"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25 }}
              className="rounded-[24px] border border-dashed border-[rgba(255,255,255,0.08)] p-8 text-center"
            >
              <p className="text-[14px] text-zinc-500">
                No meals logged this week.
              </p>
            </motion.div>
          )}
        </AnimatePresence>
        )}
      </div>
    </div>
  );
}
