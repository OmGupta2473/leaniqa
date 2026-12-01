import { useChatStore } from '@/app/store';
import { useUserStore } from '@/features/profile/store/userStore';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { createPortal } from 'react-dom';
import { profileService } from '../services/profileService';
import { useToast } from '@/shared/components/Toast';
import { useAuthSession } from '@/router/useAuthSession';
import { useState, useMemo, useEffect } from 'react';
import { ChevronLeft, LogOut, AlertTriangle, TrendingDown, TrendingUp, Target, Lock } from 'lucide-react';
import '@/features/gym/styles/gymOwner.css';
import { CreateGymCard } from '@/features/gym/components/CreateGymCard';
import { useCalculatedProfile } from '@/shared/hooks/useCalculatedProfile';
import { computeProjection } from '@/shared/utils/projectionEngine';
import { computeMaintenancePlan } from '@/shared/utils/paceEngine';
import { motion, AnimatePresence } from 'motion/react';
import { authService } from '@/features/auth/services/authService';
import { haptics } from '@/shared/utils/haptics';
import { subscriptionService } from '@/features/pricing/services/subscriptionService';
import { useEntitlements } from '@/features/pricing/hooks/useEntitlements';
import { EditProfileModal } from '../components/EditProfileModal';
import { EditNutritionModal } from '../components/EditNutritionModal';
import { CancelRenewalSheet } from '@/features/pricing/components/CancelRenewalSheet';
import { DeleteAccountSheet } from '../components/DeleteAccountSheet';
import { PromoRedemptionSection } from '../components/PromoRedemptionSection';
import { useNetworkConnectivity } from '@/shared/hooks/useNetworkConnectivity';
import { ProfileSkeleton } from '@/shared/components/Skeletons';
import { Logo } from '@/shared/components/Logo';


const GuestGoogleIcon = ({ className }: { className?: string }) => (
  <svg className={className} width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M22.56 12.25C22.56 11.47 22.49 10.72 22.36 10H12V14.26H17.92C17.66 15.63 16.88 16.8 15.72 17.58V20.34H19.29C21.37 18.42 22.56 15.6 22.56 12.25Z" fill="#4285F4" />
    <path d="M12 23C14.97 23 17.46 22.02 19.29 20.34L15.72 17.58C14.73 18.24 13.48 18.64 12 18.64C9.13 18.64 6.7 16.7 5.81 14.12H2.14V16.97C3.96 20.58 7.69 23 12 23Z" fill="#34A853" />
    <path d="M5.81 14.12C5.58 13.44 5.45 12.73 5.45 12C5.45 11.27 5.58 10.56 5.81 9.88V7.03H2.14C1.39 8.52 0.95 10.21 0.95 12C0.95 13.79 1.39 15.48 2.14 16.97L5.81 14.12Z" fill="#FBBC05" />
    <path d="M12 5.36C13.62 5.36 15.07 5.92 16.21 7.01L19.36 3.86C17.46 2.08 14.97 1 12 1C7.69 1 3.96 3.42 2.14 7.03L5.81 9.88C6.7 7.3 9.13 5.36 12 5.36Z" fill="#EA4335" />
  </svg>
);

function displayVal(val: any) {
  if (val === undefined || val === null || val === '') return '—';
  if (typeof val === 'number') {
    if (isNaN(val)) return '—';
    return Number.isInteger(val) ? val : parseFloat(val.toFixed(1));
  }
  if (typeof val === 'string') {
    const num = Number(val);
    if (!isNaN(num) && val.trim() !== '') {
      return Number.isInteger(num) ? num : parseFloat(num.toFixed(1));
    }
  }
  return val;
}
export function ProfilePage() {
  const navigate = useNavigate();
  const isOnline = useNetworkConnectivity();
  const queryClient = useQueryClient();
  const [showResetModal, setShowResetModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showNutritionModal, setShowNutritionModal] = useState(false);
  const [showCancelSheet, setShowCancelSheet] = useState(false);
  const [showDeleteSheet, setShowDeleteSheet] = useState(false);
  const { session } = useAuthSession();
  const isGuest = session?.user?.is_anonymous === true;

  const { toast } = useToast();
  const [linking, setLinking] = useState(false);

  const { data: accountDeletionRequest } = useQuery({
    queryKey: ['accountDeletionRequest'],
    queryFn: () => profileService.getAccountDeletionRequest(),
    enabled: !isGuest,
  });

  const handleLinkGoogle = async () => {
    if (linking) return;
    setLinking(true);

    // Redirect directly to /profile so the error params land on a page the
    // guest can actually see — /login is a GuestRoute and would bounce us.
    const redirectTo = `${window.location.origin}/profile`;

    const { url, error } = await authService.linkGoogleIdentity(redirectTo);

    if (error) {
      setLinking(false);
      toast({ type: 'error', message: `Could not link Google: ${error}` });
      return;
    }

    if (url) {
      // The SDK returns the OAuth URL; the caller must navigate.
      window.location.href = url;
      return;
    }

    setLinking(false);
    toast({ type: 'error', message: 'Could not start Google linking.' });
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    // Success case (from the OAuth redirect after a successful link)
    if (params.get('linked') === '1') {
      toast({ type: 'success', message: 'Google linked. Your data is now backed up.' });
    }

    // Error case — Supabase appends these params on failure
    const errorCode = params.get('error_code');
    const errorDescription = params.get('error_description');

    if (errorCode || errorDescription) {
      if (errorCode === 'identity_already_exists') {
        toast({
          type: 'error',
          message:
            'This Google account is already used by an existing LeanIQA account. Sign out and sign in with Google to access it — your guest data stays on this device.',
        });
      } else if (errorCode === 'email_exists') {
        toast({
          type: 'error',
          message: 'That email is already registered. Sign in with that email instead.',
        });
      } else if (errorDescription) {
        toast({
          type: 'error',
          message: decodeURIComponent(errorDescription.replace(/\+/g, ' ')),
        });
      } else {
        toast({ type: 'error', message: 'Google linking failed. Please try again.' });
      }
    }

    // Strip the params so a refresh doesn't re-trigger the toast
    if (params.has('linked') || errorCode || errorDescription) {
      const url = new URL(window.location.href);
      ['linked', 'error', 'error_code', 'error_description'].forEach((k) =>
        url.searchParams.delete(k),
      );
      window.history.replaceState({}, '', url.toString());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { data: profile, isLoading } = useQuery({ queryKey: ['profile'], queryFn: () => profileService.getProfile() });
  const { data: goal } = useQuery({ queryKey: ['goal'], queryFn: () => profileService.getGoal() });

  const { profileData: calculated } = useCalculatedProfile();
  const { entitlements } = useEntitlements();
  const { data: subscription } = useQuery({
    queryKey: ['subscription'],
    queryFn: () => subscriptionService.getSubscriptionStatus()
  });

  const resetMutation = useMutation({
    mutationFn: async () => {
      await profileService.deleteGoal();
      await profileService.deleteProfile();
    },
    onSuccess: () => {
      useUserStore.getState().clearUserStore();
      useChatStore.getState().clearChatStore();
      queryClient.setQueryData(['profile'], null);
      queryClient.setQueryData(['goal'], null);
      queryClient.invalidateQueries({ queryKey: ['profile'] });
      queryClient.invalidateQueries({ queryKey: ['goal'] });
      haptics.success();
      navigate('/onboarding');
    },
  });

  const handleDeleteAccountRequest = async () => {
    try {
      const { requestedAt } = await profileService.requestAccountDeletion();
      setShowDeleteSheet(false);
      await queryClient.invalidateQueries({ queryKey: ['accountDeletionRequest'] });
      await queryClient.invalidateQueries({ queryKey: ['profile'] });
      await queryClient.invalidateQueries({ queryKey: ['goal'] });
      authService.logout();
      toast({
        type: 'success',
        message: 'Deletion requested. You have 24 hours to cancel.',
        duration: 5000,
      });
    } catch (err: any) {
      if (err.code === 'already_requested' && err.message === 'Deletion already requested.') {
        // The sheet shouldn't be open in this case, but handle gracefully
        setShowDeleteSheet(false);
        await queryClient.invalidateQueries({ queryKey: ['accountDeletionRequest'] });
      } else {
        toast({
          type: 'error',
          message: err.message || 'Could not request deletion. Please try again.',
        });
      }
    }
  };

  const handleCancelAccountDeletion = async () => {
    try {
      await profileService.cancelAccountDeletion();
      await queryClient.invalidateQueries({ queryKey: ['accountDeletionRequest'] });
      toast({ type: 'success', message: 'Deletion request cancelled.', duration: 3000 });
    } catch (err: any) {
      toast({
        type: 'error',
        message: err.message || 'Could not cancel deletion. Please try again.',
      });
    }
  };

  const { name, gender, age, activityLevel, dailyCalorieGoal, targetMacros, proteinMid } = calculated;

  const targetCalories = Math.round(dailyCalorieGoal ?? 0);
  const maintenanceKcal = Math.round(profile?.maintenance_kcal ?? 0);
  const goalType = goal?.goal_type;

  const maintenance = useMemo(() => {
    if (!profile?.weight || !profile?.maintenance_kcal) return null;
    try {
      return computeMaintenancePlan({
        weightKg: profile.weight,
        maintenanceKcal: profile.maintenance_kcal,
      });
    } catch {
      return null;
    }
  }, [profile?.weight, profile?.maintenance_kcal]);

  // Projected Progress — pure math from the shared projection engine (cbd0960).
  // Falls back to null (and a "Complete your plan" message) when the plan is
  // incomplete or inputs are missing, so computeProjection never throws here.
  const projection = useMemo(() => {
    if (!profile || !goal || !goalType || !profile.weight || !maintenanceKcal || !targetCalories) {
      return null;
    }
    return computeProjection({
      weightKg: profile.weight,
      targetWeightKg: goal.target_weight ?? null,
      goalType,
      dailyCalorieTarget: targetCalories,
      maintenanceKcal,
    });
  }, [profile, goal, goalType, maintenanceKcal, targetCalories]);

  const markers = useMemo(() => {
    if (!projection) return [];
    const now = projection.projectionPoints[0].estimatedWeightKg;
    const w8 = projection.projectionPoints[1].estimatedWeightKg;
    const w12 = projection.projectionPoints[2].estimatedWeightKg;
    const goalWeight = goal?.target_weight ?? w12; // fallback to 12-week weight
    return [
      { label: 'Now', value: `${now.toFixed(1)} kg` },
      { label: '8 wks', value: `${w8.toFixed(1)} kg` },
      { label: '12 wks', value: `${w12.toFixed(1)} kg` },
      { label: 'Goal', value: `${goalWeight.toFixed(1)} kg` },
    ];
  }, [projection, goal]);

  const maxWeeks = 12;

  const goalLabel = goalType === 'cut' ? 'Lose Fat'
    : goalType === 'recomp' ? 'Recomp'
      : goalType === 'bulk' ? 'Build Muscle'
        : 'Set your goal';

  const GoalIcon = goalType === 'cut' ? TrendingDown
    : goalType === 'recomp' ? Target
      : goalType === 'bulk' ? TrendingUp
        : Target;

  const dietLabel = !profile?.dietary_preference ? '—'
    : profile.dietary_preference === 'veg' ? 'Vegetarian'
      : profile.dietary_preference === 'egg' ? 'Eggetarian'
        : 'Non-veg';

  const planLabel =
    subscription?.plan === 'premium'
      ? 'Premium'
      : subscription?.plan === 'discipline'
        ? 'Discipline'
        : 'Free plan';
  const planSubtitle =
    subscription?.plan === 'premium'
      ? '25 AI parses per day · unlimited history'
      : subscription?.plan === 'discipline'
        ? '12 AI parses per day · 180-day history'
        : '5 AI parses per day · 14-day history';
  //     console.log('[Profile-diag]', {
  //   plan: subscription?.plan,
  //   status: subscription?.status,
  //   razorpayId: subscription?.razorpaySubscriptionId,
  //   periodEnd: subscription?.currentPeriodEnd,
  // });

  // Display date is derived from effectivePeriodEnd — the raw
  // current_period_end is unreliable for beta/promo users (it can be a past
  // date while their access is live via a grant).
  const formattedPeriodEnd = subscription?.effectivePeriodEnd
    ? new Date(subscription.effectivePeriodEnd).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
    : null;

  if (isLoading) {
    if (!isOnline) {
      return (
        <div className="min-h-screen bg-[#0A0A0A] pb-[100px] flex flex-col items-center justify-center px-6 text-center">
          <AlertTriangle className="w-12 h-12 text-[rgba(255,255,255,0.2)] mb-4" />
          <h2 className="text-[18px] font-semibold text-white mb-2">You're offline</h2>
          <p className="text-[14px] text-[rgba(255,255,255,0.6)]">
            Connect to the internet to load your profile for the first time.
          </p>
          <button onClick={() => navigate('/dashboard')} className="mt-8 text-[#D4FF00] font-medium text-[15px]">
            Return to Dashboard
          </button>
        </div>
      );
    }
    return <ProfileSkeleton />;
  }

  return (
    <div className="page-enter min-h-[100dvh] bg-[#0A0A0A] w-full px-[clamp(1rem,4vw,1.5rem)] pt-[calc(env(safe-area-inset-top)+16px)] pb-[calc(env(safe-area-inset-bottom)+100px)]">
      <div className="w-full max-w-md mx-auto md:max-w-2xl lg:max-w-6xl">

        <header className="md:rounded-2xl md:border md:border-zinc-800/60 md:bg-zinc-900/40 mb-[clamp(1rem,2.4dvh,1.5rem)] md:mb-6">
          <div className="flex justify-between items-center mb-6">
            <button onClick={() => navigate('/dashboard')} aria-label="Back to dashboard" className="w-8 h-8 rounded-full bg-[rgba(255,255,255,0.03)] flex items-center justify-center transition-colors hover:bg-[rgba(255,255,255,0.1)]">
              <ChevronLeft size={18} className="text-white" />
            </button>
            <div className="text-[17px] font-semibold text-white tracking-tight">Profile</div>
            <div className="w-8" />
          </div>

          {/* Avatar & basic info (greeting preserved) */}
          <div className="flex flex-col items-center">
            <div className="w-20 h-20 rounded-full bg-[rgba(255,255,255,0.08)] text-[28px] font-semibold flex items-center justify-center text-white mb-4 border-[0.5px] border-[rgba(255,255,255,0.15)]">
              {name ? name.substring(0, 2).toUpperCase() : 'U'}
            </div>
            <div className="text-[24px] font-bold text-white tracking-tight mb-2">{name || 'User'}</div>
            <div className="flex gap-2">
              <div className="bg-[rgba(255,255,255,0.06)] border-[0.5px] border-[rgba(255,255,255,0.06)] px-3 py-1 rounded-full text-[12px] font-medium text-[rgba(255,255,255,0.6)]">
                {gender ? gender.charAt(0).toUpperCase() + gender.slice(1) : '—'}
              </div>
              <div className="bg-[rgba(255,255,255,0.06)] border-[0.5px] border-[rgba(255,255,255,0.06)] px-3 py-1 rounded-full text-[12px] font-medium text-[rgba(255,255,255,0.6)]">
                {displayVal(age)} yrs
              </div>
              <div className="bg-[rgba(255,255,255,0.06)] border-[0.5px] border-[rgba(255,255,255,0.06)] px-3 py-1 rounded-full text-[12px] font-medium text-[rgba(255,255,255,0.6)]">
                {displayVal(activityLevel)}
              </div>
            </div>
          </div>
        </header>

        {isGuest && (
          <section className="rounded-2xl border border-[#D4FF00]/30 bg-[#D4FF00]/[0.04] p-[clamp(0.75rem,2dvh,1.25rem)] mb-[clamp(0.6rem,1.6dvh,1rem)]">
            <div className="flex items-start gap-3">
              <div
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
                style={{
                  background: 'radial-gradient(circle at 30% 30%, rgba(212,255,0,0.35), rgba(212,255,0,0.10))',
                }}
              >
                <GuestGoogleIcon className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-[14px] font-semibold text-white leading-tight">
                  Save your progress
                </div>
                <div className="text-[12px] text-zinc-400 leading-snug mt-0.5">
                  You&apos;re signed in as a guest. Link Google to back up your meals,
                  goals, and streak — and use LeanIQA on any device.
                </div>
                <button
                  type="button"
                  onClick={handleLinkGoogle}
                  disabled={linking}
                  className="mt-3 w-full py-2.5 rounded-xl bg-[#D4FF00] text-black font-semibold text-[13px] transition-opacity disabled:opacity-50"
                >
                  {linking ? 'Opening Google…' : 'Link Google account'}
                </button>
              </div>
            </div>
          </section>
        )}

        <div>
          <div className="grid grid-cols-1 gap-[clamp(0.6rem,1.6dvh,1rem)] md:grid-cols-2 md:gap-4">

            {/* Card 1 — Your Plan */}
            <section className="rounded-2xl border border-zinc-800/60 bg-zinc-900/40 p-[clamp(0.75rem,2dvh,1.25rem)]">
              <div className="flex items-center justify-between mb-[clamp(0.5rem,1.4dvh,0.75rem)]">
                <div className="text-[clamp(0.65rem,1.7dvh,0.78rem)] uppercase tracking-wider text-zinc-500">
                  Your plan
                </div>
                <button
                  onClick={() => setShowNutritionModal(true)}
                  className="text-[clamp(0.68rem,1.75dvh,0.8rem)] text-[#D4FF00] hover:underline underline-offset-2"
                >
                  Edit ›
                </button>
              </div>

              <div className="flex items-baseline gap-2 mb-[clamp(0.5rem,1.4dvh,0.75rem)]">
                <GoalIcon className="w-5 h-5 text-[#D4FF00]" />
                <div className="text-[clamp(0.9rem,2.3dvh,1.05rem)] font-semibold text-white">
                  {goalLabel}
                </div>
              </div>

              <div className="text-[clamp(1.5rem,4.5dvh,1.85rem)] font-bold tabular-nums text-white mb-1">
                {targetCalories || '—'} <span className="text-[clamp(0.72rem,1.9dvh,0.85rem)] text-zinc-500 font-medium">kcal</span>
              </div>

              <div className="grid grid-cols-3 gap-2 mt-[clamp(0.5rem,1.4dvh,0.75rem)]">
                {[
                  { label: 'Protein', value: targetMacros?.protein ?? proteinMid },
                  { label: 'Fat', value: targetMacros?.fat },
                  { label: 'Carbs', value: targetMacros?.carbs },
                ].map((macro) => (
                  <div key={macro.label} className="rounded-xl bg-zinc-800/50 border border-zinc-800 px-2 py-2 text-center">
                    <div className="text-[clamp(0.6rem,1.55dvh,0.7rem)] uppercase tracking-wider text-zinc-500 mb-0.5">
                      {macro.label}
                    </div>
                    <div className="text-[clamp(0.78rem,2dvh,0.95rem)] font-semibold text-white tabular-nums">
                      {displayVal(macro.value)}
                      {macro.value != null && <span className="text-zinc-500 text-[0.75em] ml-0.5">g</span>}
                    </div>
                  </div>
                ))}
              </div>
            </section>
            {maintenance && (
              <section className="rounded-2xl border border-zinc-800/60 bg-zinc-900/40 p-[clamp(0.75rem,2dvh,1.25rem)]">
                <div className="flex items-center justify-between mb-[clamp(0.5rem,1.4dvh,0.75rem)]">
                  <div className="text-[clamp(0.65rem,1.7dvh,0.78rem)] uppercase tracking-wider text-zinc-500">
                    Maintenance
                  </div>
                  <button
                    onClick={() => navigate('/science')}
                    className="text-[clamp(0.68rem,1.75dvh,0.8rem)] text-zinc-500 hover:text-[#D4FF00]"
                  >
                    How? ›
                  </button>
                </div>

                <div className="text-[clamp(1.5rem,4.5dvh,1.85rem)] font-bold tabular-nums text-white mb-1">
                  {maintenance.maintenanceKcal} <span className="text-[clamp(0.72rem,1.9dvh,0.85rem)] text-zinc-500 font-medium">kcal</span>
                </div>
                <div className="text-[clamp(0.7rem,1.8dvh,0.82rem)] text-zinc-500 mb-[clamp(0.5rem,1.4dvh,0.75rem)]">
                  To sustain current weight
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl bg-zinc-800/50 border border-zinc-800 px-2 py-2 text-center">
                    <div className="text-[clamp(0.6rem,1.55dvh,0.7rem)] uppercase tracking-wider text-zinc-500 mb-0.5">
                      Protein
                    </div>
                    <div className="text-[clamp(0.78rem,2dvh,0.95rem)] font-semibold text-white tabular-nums">
                      {maintenance.proteinG}<span className="text-zinc-500 text-[0.75em] ml-0.5">g</span>
                    </div>
                  </div>
                  <div className="rounded-xl bg-zinc-800/50 border border-zinc-800 px-2 py-2 text-center">
                    <div className="text-[clamp(0.6rem,1.55dvh,0.7rem)] uppercase tracking-wider text-zinc-500 mb-0.5">
                      Fat
                    </div>
                    <div className="text-[clamp(0.78rem,2dvh,0.95rem)] font-semibold text-white tabular-nums">
                      {maintenance.fatG}<span className="text-zinc-500 text-[0.75em] ml-0.5">g</span>
                    </div>
                  </div>
                  <div className="rounded-xl bg-zinc-800/50 border border-zinc-800 px-2 py-2 text-center">
                    <div className="text-[clamp(0.6rem,1.55dvh,0.7rem)] uppercase tracking-wider text-zinc-500 mb-0.5">
                      Carbs
                    </div>
                    <div className="text-[clamp(0.78rem,2dvh,0.95rem)] font-semibold text-white tabular-nums">
                      {maintenance.carbsG}<span className="text-zinc-500 text-[0.75em] ml-0.5">g</span>
                    </div>
                  </div>
                </div>
              </section>
            )}
            {/* Card 2 — Projected Progress (NEW) */}
            <section className="rounded-2xl border border-zinc-800/60 bg-zinc-900/40 p-[clamp(0.75rem,2dvh,1.25rem)]">
              <div className="flex items-center justify-between mb-[clamp(0.5rem,1.4dvh,0.75rem)]">
                <div className="text-[clamp(0.65rem,1.7dvh,0.78rem)] uppercase tracking-wider text-zinc-500">
                  Projected progress
                </div>
                <button
                  onClick={() => navigate('/science')}
                  className="text-[clamp(0.68rem,1.75dvh,0.8rem)] text-zinc-500 hover:text-[#D4FF00]"
                >
                  How? ›
                </button>
              </div>

              {entitlements.projections === 'none' ? (
                <div className="flex flex-col items-center justify-center py-6 text-center">
                  <div className="w-10 h-10 rounded-full bg-[rgba(255,255,255,0.04)] flex items-center justify-center mb-3">
                    <Lock size={16} className="text-zinc-500" />
                  </div>
                  <p className="text-[13px] text-zinc-500 mb-3 max-w-[200px]">
                    Upgrade to see your projected progress.
                  </p>
                  <button
                    onClick={() => navigate('/pricing')}
                    className="text-[13px] font-semibold text-[#D4FF00] hover:underline"
                  >
                    View plans ›
                  </button>
                </div>
              ) : projection ? (
                <>
                  <div className="text-[clamp(0.75rem,2dvh,0.9rem)] text-zinc-300 mb-[clamp(0.6rem,1.6dvh,0.9rem)] md:text-base">
                    {projection.summary}
                  </div>

                  {/* Horizontal visual timeline */}
                  <div className="relative">
                    <div className="absolute top-3 left-2 right-2 h-[2px] bg-zinc-800 rounded-full" />
                    <div
                      className="absolute top-3 left-2 h-[2px] bg-[#D4FF00] rounded-full transition-all"
                      style={{ width: `calc(${(100 * 12) / maxWeeks}% - 4px)` }}
                    />

                    <div className="relative grid grid-cols-4 gap-1 md:gap-4 md:py-2">
                      {markers.map((m, i) => (
                        <div key={i} className="flex flex-col items-center text-center">
                          <div className={`w-2.5 h-2.5 rounded-full ${i === 0 ? 'bg-[#D4FF00] shadow-[0_0_8px_#D4FF00]' : 'bg-zinc-600 border-2 border-zinc-900'} z-10`} />
                          <div className="mt-2 text-[clamp(0.6rem,1.55dvh,0.72rem)] uppercase tracking-wider text-zinc-500">
                            {m.label}
                          </div>
                          <div className="text-[clamp(0.72rem,1.85dvh,0.85rem)] font-semibold text-white tabular-nums">
                            {m.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {projection.rateCapped && (
                    <div className="mt-[clamp(0.5rem,1.4dvh,0.75rem)] text-[clamp(0.65rem,1.65dvh,0.75rem)] text-amber-400/80 leading-snug">
                      Your {projection.weeklyChangeKg < 0 ? 'deficit' : 'surplus'} was capped at {projection.weeklyChangeKg < 0 ? '0.7%' : '0.35%'} of bodyweight per week to {projection.weeklyChangeKg < 0 ? 'preserve muscle' : 'keep the gain lean'}.
                    </div>
                  )}
                </>
              ) : (
                <div className="text-[clamp(0.75rem,2dvh,0.9rem)] text-zinc-500">
                  Complete your plan to see projections.
                </div>
              )}
            </section>
            {/* Card 3 — Your Details */}
            <section className="rounded-2xl border border-zinc-800/60 bg-zinc-900/40 p-[clamp(0.75rem,2dvh,1.25rem)]">
              <div className="flex items-center justify-between mb-[clamp(0.5rem,1.4dvh,0.75rem)]">
                <div className="text-[clamp(0.65rem,1.7dvh,0.78rem)] uppercase tracking-wider text-zinc-500">
                  Your details
                </div>
                <button
                  onClick={() => setShowEditModal(true)}
                  className="text-[clamp(0.68rem,1.75dvh,0.8rem)] text-[#D4FF00] hover:underline underline-offset-2"
                >
                  Edit ›
                </button>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-[clamp(0.5rem,1.4dvh,0.75rem)]">
                {[
                  { label: 'Height', value: profile?.height ? `${displayVal(profile.height)} cm` : '—' },
                  { label: 'Age', value: displayVal(profile?.age) },
                  { label: 'Activity', value: profile?.activity_level ?? '—' },
                  { label: 'Diet', value: dietLabel },
                ].map((row) => (
                  <div key={row.label} className="flex flex-col">
                    <span className="text-[clamp(0.65rem,1.7dvh,0.75rem)] text-zinc-500">{row.label}</span>
                    <span className="text-[clamp(0.8rem,2.1dvh,0.95rem)] font-medium text-white">{row.value}</span>
                  </div>
                ))}
              </div>
            </section>

            {/* Card 4 — Subscription */}
            <section className="rounded-2xl border border-zinc-800/60 bg-zinc-900/40 p-[clamp(0.75rem,2dvh,1.25rem)]">
              <div className="text-[clamp(0.65rem,1.7dvh,0.78rem)] uppercase tracking-wider text-zinc-500 mb-[clamp(0.5rem,1.4dvh,0.75rem)]">
                Subscription
              </div>
              {subscription?.effectiveStatus === 'promo_active' ? (
                <>
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="min-w-0">
                      <div className="text-[clamp(0.9rem,2.3dvh,1.05rem)] font-semibold text-white">
                        Premium via gym promo
                      </div>
                      <div className="text-[clamp(0.7rem,1.8dvh,0.82rem)] text-zinc-400 mt-1">
                        Complimentary access from a gym code. Details in the Gym
                        membership card below.
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full bg-[#D4FF00]/15 text-[#D4FF00] border border-[#D4FF00]/30 text-[10px] font-bold uppercase tracking-widest px-2.5 py-1">
                      Promo
                    </span>
                  </div>
                  <button
                    onClick={() => navigate('/pricing')}
                    className="w-full py-2.5 rounded-full bg-zinc-900/80 border border-zinc-800 text-white text-[clamp(0.75rem,2dvh,0.9rem)] font-semibold hover:bg-zinc-800 transition-colors min-h-[44px]"
                  >
                    View paid plans
                  </button>
                </>
              ) : subscription?.effectiveStatus === 'beta_active' ? (
                <>
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="min-w-0">
                      <div className="text-[clamp(0.9rem,2.3dvh,1.05rem)] font-semibold text-white">
                        Beta access
                      </div>
                      <div className="text-[clamp(0.7rem,1.8dvh,0.82rem)] text-zinc-400 mt-1">
                        Early-access member. Same access as a paid plan.
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full bg-[#D4FF00]/15 text-[#D4FF00] border border-[#D4FF00]/30 text-[10px] font-bold uppercase tracking-widest px-2.5 py-1">
                      Beta
                    </span>
                  </div>
                  <button
                    onClick={() => navigate('/pricing')}
                    className="w-full py-2.5 rounded-full bg-zinc-900/80 border border-zinc-800 text-white text-[clamp(0.75rem,2dvh,0.9rem)] font-semibold hover:bg-zinc-800 transition-colors min-h-[44px]"
                  >
                    View paid plans
                  </button>
                </>
              ) : subscription &&
                (subscription.effectiveStatus === 'sub_active' ||
                  subscription.effectiveStatus === 'cancelled_but_active' ||
                  subscription.effectiveStatus === 'one_time_active') ? (
                <>
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="min-w-0">
                      <div className="text-[clamp(0.9rem,2.3dvh,1.05rem)] font-semibold text-white">
                        {planLabel} Member
                      </div>
                      {formattedPeriodEnd && (
                        <div className="text-[clamp(0.7rem,1.8dvh,0.82rem)] text-zinc-400 mt-1">
                          {subscription.effectiveStatus === 'one_time_active'
                            ? 'Access until '
                            : 'Active until '}
                          <span className="text-zinc-200">{formattedPeriodEnd}</span>
                        </div>
                      )}
                      <div className="text-[clamp(0.7rem,1.8dvh,0.82rem)] text-zinc-500 mt-1.5">
                        {subscription.effectiveStatus === 'one_time_active'
                          ? 'One-time purchase · no auto-renewal'
                          : planSubtitle}
                      </div>
                      {subscription.effectiveStatus === 'cancelled_but_active' && (
                        <div className="text-[clamp(0.68rem,1.7dvh,0.78rem)] text-[#FFB347] mt-2">
                          Auto-renewal cancelled — access ends {formattedPeriodEnd}
                        </div>
                      )}
                    </div>
                    <span
                      className={
                        subscription.effectiveStatus === 'cancelled_but_active'
                          ? 'shrink-0 rounded-full bg-[#FFB347]/15 text-[#FFB347] border border-[#FFB347]/30 text-[10px] font-bold uppercase tracking-widest px-2.5 py-1'
                          : 'shrink-0 rounded-full bg-[#D4FF00]/15 text-[#D4FF00] border border-[#D4FF00]/30 text-[10px] font-bold uppercase tracking-widest px-2.5 py-1'
                      }
                    >
                      {subscription.effectiveStatus === 'cancelled_but_active'
                        ? 'Cancelling'
                        : 'Active'}
                    </span>
                  </div>
                  <button
                    onClick={() => navigate('/pricing')}
                    className="w-full py-2.5 rounded-full bg-zinc-900/80 border border-zinc-800 text-white text-[clamp(0.75rem,2dvh,0.9rem)] font-semibold hover:bg-zinc-800 transition-colors min-h-[44px] mb-2"
                  >
                    Manage subscription
                  </button>
                  {subscription.effectiveStatus === 'sub_active' &&
                    subscription.razorpaySubscriptionId && (
                      <button
                        onClick={() => setShowCancelSheet(true)}
                        className="w-full py-2.5 rounded-full bg-transparent border border-zinc-800 text-[rgba(255,255,255,0.55)] text-[clamp(0.72rem,1.9dvh,0.85rem)] font-medium hover:text-[#FFB347] hover:border-[#FFB347]/30 transition-colors min-h-[44px]"
                      >
                        Cancel auto-renewal
                      </button>
                    )}
                </>
              ) : (
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[clamp(0.9rem,2.3dvh,1.05rem)] font-semibold text-white">
                      Free plan
                    </div>
                    <div className="text-[clamp(0.7rem,1.8dvh,0.82rem)] text-zinc-500 mt-0.5">
                      5 AI parses per day · 14-day history
                    </div>
                  </div>
                  <button
                    onClick={() => navigate('/pricing')}
                    className="text-[clamp(0.75rem,2dvh,0.9rem)] font-semibold text-[#D4FF00] hover:underline underline-offset-2"
                  >
                    See plans ›
                  </button>
                </div>
              )}
            </section>
            {/* Gym membership — redeem / active / expired states (Session 1d).
            Hidden for gym owners: owners issue codes, they don't redeem them.
            `isGymOwner === false` avoids a flash of member-only UI during the
            ownership check (undefined) and at owners (true). */}
            {/* Create / manage your own gym. Renders skeleton while loading,
            error with retry on network failure, "Manage your gym" if you
            already own one, "Create your gym" if you are eligible, or
            "Upgrade to create a gym" otherwise. Never falls through to a
            "free" prompt on transient failure. */}
            <div className="md:col-span-2">
              <CreateGymCard />
            </div>

            {/* Always rendered: a gym owner must be able to redeem another gym's
            code (anti-self-dealing is enforced server-side). The card only
            shows the member-facing state when the caller has an active promo
            redemption row of their own. */}
            <div className="md:col-span-2">
              <PromoRedemptionSection />
            </div>

            {/* Card 5 — Danger zone (Sign Out + dev crash preserved) */}
            <section className="flex flex-col gap-3 pt-[clamp(0.3rem,0.8dvh,0.5rem)] md:col-span-2"></section>

            {/* Card 5 — Danger zone (Sign Out + dev crash preserved) */}
            <section className="flex flex-col gap-3 pt-[clamp(0.3rem,0.8dvh,0.5rem)] md:col-span-2">
              {import.meta.env.MODE === 'development' && (
                <button
                  onClick={() => { throw new Error('Test Crash from LeanIQA!'); }}
                  className="flex items-center justify-center gap-2 w-full py-3.5 rounded-[24px] bg-[rgba(255,255,255,0.03)] border border-[rgba(255,255,255,0.06)] text-[rgba(255,255,255,0.7)] font-medium text-[15px] transition-colors hover:bg-[rgba(255,255,255,0.06)]"
                >
                  <AlertTriangle size={18} />
                  Test Crash Report
                </button>
              )}

              {/* Delete Account */}
              {!isGuest && (
                <>
                  {accountDeletionRequest && !accountDeletionRequest.cancelledAt && (
                    <div className="mb-3 p-4 rounded-2xl bg-[#FF5C4D]/10 border border-[#FF5C4D]/30">
                      <div className="flex items-center gap-2 mb-1">
                        <AlertTriangle size={16} className="text-[#FF5C4D] shrink-0" />
                        <span className="text-[14px] font-medium text-[#FF5C4D]">
                          Account deletion scheduled
                        </span>
                      </div>
                      <div className="text-[13px] text-[rgba(255,255,255,0.7)] ml-6">
                        Your account will be permanently deleted on{' '}
                        <span className="font-medium text-white">
                          {new Date(new Date(accountDeletionRequest.requestedAt).getTime() + 24 * 60 * 60 * 1000).toLocaleDateString('en-GB', {
                            day: 'numeric',
                            month: 'long',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        . You can cancel until then.
                      </div>
                    </div>
                  )}
                  <button
                    onClick={accountDeletionRequest && !accountDeletionRequest.cancelledAt ? handleCancelAccountDeletion : () => setShowDeleteSheet(true)}
                    disabled={accountDeletionRequest && !accountDeletionRequest.cancelledAt && false}
                    className="flex items-center justify-center gap-2 w-full py-3.5 rounded-[24px] border text-[15px] font-medium transition-colors min-h-[44px]"
                    style={{
                      background: accountDeletionRequest && !accountDeletionRequest.cancelledAt ? 'rgba(255,92,77,0.1)' : 'rgba(255,255,255,0.03)',
                      borderColor: accountDeletionRequest && !accountDeletionRequest.cancelledAt ? 'rgba(255,92,77,0.35)' : 'rgba(255,255,255,0.06)',
                      color: accountDeletionRequest && !accountDeletionRequest.cancelledAt ? '#FF5C4D' : 'rgba(255,255,255,0.7)',
                    }}
                  >
                    {accountDeletionRequest && !accountDeletionRequest.cancelledAt ? (
                      <>
                        <AlertTriangle size={18} className="text-[#FF5C4D]" />
                        Cancel deletion request
                      </>
                    ) : (
                      <>
                        <AlertTriangle size={18} className="text-red-500" />
                        Delete account
                      </>
                    )}
                  </button>
                  <div className="text-center text-[12px] text-[rgba(255,255,255,0.4)] mt-1">
                    Permanently delete your account and all associated data.
                  </div>
                </>
              )}

              <button
                onClick={() => navigate('/about')}
                className="flex items-center justify-center gap-2 w-full py-3.5 rounded-[24px] bg-[rgba(255,255,255,0.03)] border border-[rgba(255,255,255,0.06)] text-[rgba(255,255,255,0.7)] font-medium text-[15px] transition-colors hover:bg-[rgba(255,255,255,0.06)]"
              >
                <Logo className="w-10 h-10" />
                About Us
              </button>
              <button
                onClick={() => authService.logout()}
                className="flex items-center justify-center gap-2 w-full py-3.5 rounded-[24px] bg-[rgba(255,255,255,0.03)] border border-[rgba(255,255,255,0.06)] text-[rgba(255,255,255,0.7)] font-medium text-[15px] transition-colors hover:bg-[rgba(255,255,255,0.06)]"
              >
                <LogOut size={18} />
                Sign Out
              </button>
            </section>

            {/* Card 6 — Reset */}
            <section className="mt-[clamp(1rem,2.6dvh,1.4rem)] md:col-span-2">
              <button
                onClick={() => setShowResetModal(true)}
                className="w-full text-center text-[clamp(0.72rem,1.85dvh,0.85rem)] text-red-500/80 hover:text-red-400 md:py-3"
              >
                Reset profile
              </button>
            </section>

          </div>
        </div>
      </div>

      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {showResetModal && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="absolute inset-0 bg-black/80 backdrop-blur-sm"
                onClick={() => !resetMutation.isPending && setShowResetModal(false)}
              />

              <motion.div
                initial={{ opacity: 0, scale: 0.9, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: 10 }}
                transition={{ type: 'spring', damping: 25, stiffness: 300 }}
                className="bg-[#1A1A1C] border border-[rgba(255,255,255,0.06)] rounded-3xl p-6 w-full max-w-[340px] relative z-10 flex flex-col items-center text-center shadow-2xl"
              >
                <div className="w-14 h-14 rounded-full bg-[rgba(255,77,28,0.1)] flex items-center justify-center mb-4">
                  <AlertTriangle size={28} color="#FF4D1C" />
                </div>
                <h3 className="text-[24px] font-bold tracking-tight mb-2 text-white mb-2 tracking-tight">Reset Everything?</h3>
                <p className="text-[15px] text-[rgba(235,235,245,0.6)] leading-relaxed mb-6 leading-relaxed">
                  This will delete your body stats and goals. Your logged meals and progress will remain, but you will need to complete onboarding again.
                </p>

                <div className="flex flex-col w-full gap-3">
                  <button
                    onClick={() => resetMutation.mutate()}
                    disabled={resetMutation.isPending}
                    className="btn-primary-style rounded-full w-full py-3.5 bg-[#FF3B30] text-white text-[18px] font-semibold tracking-tight disabled:opacity-50 transition-opacity hover:opacity-90"
                  >
                    {resetMutation.isPending ? 'Resetting...' : 'Yes, reset profile'}
                  </button>
                  <button
                    onClick={() => setShowResetModal(false)}
                    disabled={resetMutation.isPending}
                    className="btn-ghost w-full py-3.5 text-[15px] font-medium"
                  >
                    Keep my profile
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      <EditProfileModal
        isOpen={showEditModal}
        onClose={() => setShowEditModal(false)}
        profileData={profile}
        goalData={goal}
      />

      <EditNutritionModal
        isOpen={showNutritionModal}
        onClose={() => setShowNutritionModal(false)}
        calculatedData={calculated}
        weightKg={profile?.weight ?? 0}
        goalType={goal?.goal_type ?? 'cut'}
        maintenanceKcal={Math.round(profile?.maintenance_kcal ?? 0)}
        currentCutPace={goal?.cut_pace ?? null}
        currentGainPace={goal?.gain_pace ?? null}
      />
      <CancelRenewalSheet
        isOpen={showCancelSheet}
        onClose={() => setShowCancelSheet(false)}
        currentPeriodEnd={subscription?.currentPeriodEnd ?? null}
        onConfirm={async () => {
          const result = await subscriptionService.cancelAutoRenewal();
          if (result.ok) {
            await queryClient.invalidateQueries({ queryKey: ['subscription'] });
            setShowCancelSheet(false);
            toast({
              type: 'success',
              message: 'Auto-renewal cancelled. You keep access until your period ends.',
            });
          } else {
            toast({
              type: 'error',
              message: result.error || 'Could not cancel. Please try again.',
            });
          }
        }}
      />
      <DeleteAccountSheet
        isOpen={showDeleteSheet}
        onClose={() => setShowDeleteSheet(false)}
        onRequested={handleDeleteAccountRequest}
      />
    </div>
  );
}
