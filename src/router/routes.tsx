import { lazy, Suspense } from 'react';
import { Navigate, RouteObject, Outlet, ScrollRestoration } from 'react-router-dom';
import { ProtectedRoute } from './ProtectedRoute';
import { GuestRoute } from './GuestRoute';
import { RootRedirect } from './RootRedirect';
import { AppLayout } from './layouts/AppLayout';
import { AuthLayout } from './layouts/AuthLayout';
import { RouteErrorBoundary } from '@/shared/components/RouteErrorBoundary';
import { ScrollHandler } from '@/shared/components/ScrollHandler';
import { ScreenSkeleton } from '@/shared/components/ScreenSkeleton';
import { RouteMetadata } from '@/shared/components/RouteMetadata';
import { AnalyticsObserver } from '@/shared/components/AnalyticsObserver';
import { DashboardSkeleton, MealLoggerSkeleton, ProgressSkeleton, WeeklyReportSkeleton, ProfileSkeleton, NutritionDetailSkeleton, AwardsSkeleton } from '@/shared/components/Skeletons';
import { PageSkeleton } from '@/shared/components/PageSkeleton';


const DashboardPage = lazy(() => import('@/features/dashboard/pages/DashboardPage').then(module => ({ default: module.DashboardPage })));
const MealLoggerPage = lazy(() => import('@/features/nutrition/pages/MealLoggerPage').then(module => ({ default: module.MealLoggerPage })));
const MealLogPage = lazy(() => import('@/features/nutrition/pages/MealLogPage').then(module => ({ default: module.MealLogPage })));
const PhotoMealPage = lazy(() => import('@/features/nutrition/pages/PhotoMealPage').then(module => ({ default: module.PhotoMealPage })));
const ProgressPage = lazy(() => import('@/features/progress/pages/ProgressPage').then(module => ({ default: module.ProgressPage })));
const WeeklyReportPage = lazy(() => import('@/features/reports/pages/WeeklyReportPage').then(module => ({ default: module.WeeklyReportPage })));
const PricingPage = lazy(() => import('@/features/pricing/pages/PricingPage').then(module => ({ default: module.PricingPage })));
const SubscriptionSuccessPage = lazy(() => import('@/features/pricing/pages/SubscriptionSuccessPage').then(module => ({ default: module.SubscriptionSuccessPage })));
const ProfilePage = lazy(() => import('@/features/profile/pages/ProfilePage').then(module => ({ default: module.ProfilePage })));
const PromoJoinSuccessPage = lazy(() => import('@/features/profile/pages/PromoJoinSuccessPage').then(module => ({ default: module.PromoJoinSuccessPage })));
const CalorieDetailPage = lazy(() => import('@/features/nutrition/pages/CalorieDetailPage').then(module => ({ default: module.CalorieDetailPage })));
const ProteinDetailPage = lazy(() => import('@/features/nutrition/pages/ProteinDetailPage').then(module => ({ default: module.ProteinDetailPage })));
const AwardsPage = lazy(() => import('@/features/awards/pages/AwardsPage').then(module => ({ default: module.AwardsPage })));
const AuthPage = lazy(() => import('@/features/auth/pages/AuthPage').then(module => ({ default: module.AuthPage })));
const OnboardingPage = lazy(() => import('@/features/onboarding/pages/OnboardingPage').then(module => ({ default: module.OnboardingPage })));
const SciencePage = lazy(() => import('@/features/onboarding/pages/SciencePage').then(module => ({ default: module.SciencePage })));
const LandingPage = lazy(() => import('@/LandingPage').then(module => ({ default: module.LandingPage })));
const NotFoundPage = lazy(() => import('@/shared/components/NotFoundPage').then(module => ({ default: module.NotFoundPage })));
const AwardsGallery = lazy(() => import('@/features/awards/dev/AwardsGallery').then(module => ({ default: module.AwardsGallery })));

import { GymOwnerRoute } from '@/features/gym/routes/GymOwnerRoute';

const GymHubPage = lazy(() => import('@/features/gym/pages/GymHubPage').then((m) => ({ default: m.GymHubPage })));
const GymCreatePage = lazy(() => import('@/features/gym/pages/GymCreatePage').then((m) => ({ default: m.GymCreatePage })));
const GymJoinPage = lazy(() => import('@/features/gym/pages/GymJoinPage').then((m) => ({ default: m.GymJoinPage })));
const GymCoownerJoinPage = lazy(() => import('@/features/gym/pages/GymCoownerJoinPage').then((m) => ({ default: m.GymCoownerJoinPage })));
const GymConsolePage = lazy(() => import('@/features/gym/pages/GymConsolePage').then((m) => ({ default: m.GymConsolePage })));
const GymPrivacyMemberPage = lazy(() => import('@/features/gym/pages/GymPrivacyMemberPage').then((m) => ({ default: m.GymPrivacyMemberPage })));
const GymOwnerWorkoutMirrorPage = lazy(() =>
  import('@/features/gym/pages/GymOwnerWorkoutMirrorPage').then((m) => ({
    default: m.GymOwnerWorkoutMirrorPage,
  })),
);
const WorkoutProgressPage = lazy(() =>
  import('@/features/workouts/pages/WorkoutProgressPage').then((m) => ({
    default: m.WorkoutProgressPage,
  })),
);


const PrivacyPage = lazy(() => import('@/features/legal/pages/PrivacyPage').then(module => ({ default: module.PrivacyPage })));
const TermsPage = lazy(() => import('@/features/legal/pages/TermsPage').then(module => ({ default: module.TermsPage })));
const RefundPage = lazy(() => import('@/features/legal/pages/RefundPage').then(module => ({ default: module.RefundPage })));
const DeleteAccountPage = lazy(() => import('@/features/account/pages/DeleteAccountPage').then(module => ({ default: module.DeleteAccountPage })));
const DeleteAccountConfirmPage = lazy(() => import('@/features/account/pages/DeleteAccountConfirmPage').then(module => ({ default: module.DeleteAccountConfirmPage })));
import { PublicLayout } from './layouts/PublicLayout';
import { useAwardsSync } from '@/features/awards/hooks/useAwardsSync';
import { AwardCelebrationSheet } from '@/features/awards/components/AwardCelebrationSheet';
import { AppLoadingScreen } from '@/shared/components/AppLoadingScreen';


function RootLayout() {
  useAwardsSync();
  return (
    <>
      <AppLoadingScreen />
      <AnalyticsObserver />
      <RouteMetadata />
      <ScrollHandler />
      <ScrollRestoration />
      <AwardCelebrationSheet />
      <Outlet />
    </>
  );
}


const devRoutes: RouteObject[] = import.meta.env.DEV
  ? [
    {
      path: '/dev/awards-gallery',
      element: <Suspense fallback={<ScreenSkeleton />}><AwardsGallery /></Suspense>,
    },
  ]
  : [];


export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        path: '/',
        element: <GuestRoute />,
        children: [
          {
            index: true,
            element: <Suspense fallback={<PageSkeleton route="landing" />}><LandingPage /></Suspense>,
            handle: { title: 'LeanIQA' }
          }
        ]
      },
      {
        path: '/login',
        element: <GuestRoute />,
        children: [
          {
            index: true,
            element: (
              <AuthLayout>
                <Suspense fallback={<PageSkeleton route="login" />}>
                  <AuthPage />
                </Suspense>
              </AuthLayout>
            ),
            handle: { title: 'Sign In', description: 'Log in to your LeanIQA account.' }
          }
        ]
      },
      {
        element: <ProtectedRoute />,
        children: [
          {
            element: <AppLayout />,
            children: [
              { path: '/onboarding', element: <Suspense fallback={<PageSkeleton route="onboarding" />}><OnboardingPage /></Suspense>, handle: { title: 'Welcome', description: 'Get started with LeanIQA.' } },
              { path: '/science', element: <Suspense fallback={<PageSkeleton route="science" />}><SciencePage /></Suspense>, handle: { title: 'Why these numbers', description: 'Research behind your plan.' } },
              { path: '/dashboard', element: <Suspense fallback={<PageSkeleton route="dashboard" />}><DashboardPage /></Suspense>, handle: { title: 'Dashboard', description: 'Your daily nutrition and progress overview.' } },
              { path: '/meals', element: <Suspense fallback={<PageSkeleton route="meals" />}><MealLoggerPage /></Suspense>, handle: { title: 'Log Meal', description: 'Log your meals and track your macros.' } },
              { path: '/meals/photo', element: <Suspense fallback={<PageSkeleton route="meals" />}><PhotoMealPage /></Suspense>, handle: { title: 'Photo Meal', description: 'Log a meal from a photo.' } },
              { path: '/meals/log', element: <Suspense fallback={<PageSkeleton route="meals" />}><MealLogPage /></Suspense>, handle: { title: 'Log a meal', description: 'Type naturally, I handle the rest.' } },
              { path: '/progress', element: <Suspense fallback={<PageSkeleton route="progress" />}><ProgressPage /></Suspense>, handle: { title: 'Progress', description: 'Track your long-term body transformation.' } },
              { path: '/gym/workouts', element: <Suspense fallback={<PageSkeleton route="gymWorkouts" />}><WorkoutProgressPage /></Suspense>, handle: { title: 'Workout Progress', description: 'Log and review gym workouts.' } },
              { path: '/workouts', element: <Navigate to="/gym/workouts" replace /> },
              { path: '/reports', element: <Suspense fallback={<PageSkeleton route="reports" />}><WeeklyReportPage /></Suspense>, handle: { title: 'Reports', description: 'Weekly compliance and activity report.' } },
              { path: '/profile', element: <Suspense fallback={<PageSkeleton route="profile" />}><ProfilePage /></Suspense>, handle: { title: 'Profile', description: 'Manage your LeanIQA profile.' } },
              { path: '/profile/gym-joined', element: <Suspense fallback={<PageSkeleton route="profile" />}><PromoJoinSuccessPage /></Suspense>, handle: { title: 'Welcome!', description: 'You joined a gym.' } },
              { path: '/gym', element: <Suspense fallback={<PageSkeleton route="gymHub" />}><GymHubPage /></Suspense>, handle: { title: 'Gym', description: 'Manage gyms and membership.' } },
              { path: '/gym/create', element: <Suspense fallback={<PageSkeleton route="gymForm" />}><GymCreatePage /></Suspense>, handle: { title: 'Start a gym' } },
              { path: '/gym/join', element: <Suspense fallback={<PageSkeleton route="gymForm" />}><GymJoinPage /></Suspense>, handle: { title: 'Join a gym' } },
              { path: '/gym/co-owner', element: <Suspense fallback={<PageSkeleton route="gymForm" />}><GymCoownerJoinPage /></Suspense>, handle: { title: 'Join as co-owner' } },
              { path: '/pricing', element: <Suspense fallback={<PageSkeleton route="pricing" />}><PricingPage /></Suspense>, handle: { title: 'Pricing', description: 'Choose a subscription plan.' } },
              { path: '/subscription/success', element: <Suspense fallback={<PageSkeleton route="pricing" />}><SubscriptionSuccessPage /></Suspense>, handle: { title: 'Subscription Confirmed', description: 'Confirming your plan.' } },
              { path: '/awards', element: <Suspense fallback={<PageSkeleton route="awards" />}><AwardsPage /></Suspense>, handle: { title: 'Awards', description: 'View your earned achievements.' } },
              { path: '/calorie', element: <Suspense fallback={<PageSkeleton route="calorie" />}><CalorieDetailPage /></Suspense>, handle: { title: 'Calorie Detail', description: 'Detailed breakdown of your calorie intake.' } },
              { path: '/protein', element: <Suspense fallback={<PageSkeleton route="protein" />}><ProteinDetailPage /></Suspense>, handle: { title: 'Protein Detail', description: 'Detailed breakdown of your protein intake.' } },
              {
                element: <GymOwnerRoute />,
                children: [
                  {
                    path: '/gym/:gymId',
                    element: (
                      <Suspense fallback={<PageSkeleton route="gymConsole" />}>
                        <GymConsolePage />
                      </Suspense>
                    ),
                    handle: { title: 'Gym Console', description: 'Manage memberships, consent and billing.' },
                  },
                  {
                    path: '/gym/:gymId/member/:memberId',
                    element: (
                      <Suspense fallback={<PageSkeleton route="gymMember" />}>
                        <GymPrivacyMemberPage />
                      </Suspense>
                    ),
                    handle: { title: 'Member Activity' },
                  },
                  {
                    path: '/gym/:gymId/member/:memberId/workouts',
                    element: (
                      <Suspense fallback={<PageSkeleton route="gymWorkouts" />}>
                        <GymOwnerWorkoutMirrorPage />
                      </Suspense>
                    ),
                    handle: { title: 'Member Workouts' },
                  },
                ],
              },
            ]
          }
        ]
      },


      {
        element: <PublicLayout />,
        children: [
          { path: '/privacy', element: <Suspense fallback={<PageSkeleton route="legal" />}><PrivacyPage /></Suspense>, handle: { title: 'Privacy Policy' } },
          { path: '/terms', element: <Suspense fallback={<PageSkeleton route="legal" />}><TermsPage /></Suspense>, handle: { title: 'Terms of Service' } },
          { path: '/refund', element: <Suspense fallback={<PageSkeleton route="legal" />}><RefundPage /></Suspense>, handle: { title: 'Refund Policy' } },
          { path: '/delete-account', element: <Suspense fallback={<PageSkeleton route="legal" />}><DeleteAccountPage /></Suspense>, handle: { title: 'Delete Account' } },
          { path: '/delete-account/confirm', element: <Suspense fallback={<PageSkeleton route="legal" />}><DeleteAccountConfirmPage /></Suspense>, handle: { title: 'Confirm Account Deletion' } }
        ]
      },
      {
        path: '/about',
        element: (
          <Suspense fallback={<PageSkeleton route="landing" />}>
            <LandingPage />
          </Suspense>
        ),
        handle: { title: 'About LeanIQA' },
      },
      ...devRoutes,
      {
        path: '/redirect',
        element: <RootRedirect />
      },
      {
        path: '*',
        element: <Suspense fallback={<PageSkeleton route="notFound" />}><NotFoundPage /></Suspense>,
        handle: { title: 'Page Not Found', description: 'The page you are looking for does not exist.' }
      }
    ]
  }
];
