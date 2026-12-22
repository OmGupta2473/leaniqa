import posthog from 'posthog-js';
import { devLog } from '@/shared/utils/logger';

let lastIdentifiedUserId: string | null = null;

export type EventName = 
  | 'App Open'
  | 'Sign Up'
  | 'Login'
  | 'Onboarding Started'
  | 'Onboarding Completed'
  | 'Goal Created'
  | 'Meal Logged'
  | 'AI Parse Success'
  | 'AI Parse Failure'
  | 'Photo Meal Parsed'
  | 'Photo Meal Parse Failure'
  | 'Meal Parse Analytics'
  | 'Custom Meal Logged'
  | 'Barcode Scan Attempted'
  | 'Barcode Scan Success'
  | 'Barcode Scan Not Found'
  | 'Barcode Manual Contribution'
  | 'Weekly Report Viewed'
  | 'Weekly Report Week Changed'
  | 'Pricing Viewed'
  | 'Subscription Started'
  | 'Subscription Purchased'
  | 'Subscription Cancelled'
  | 'Retention Milestone';

export const initAnalytics = () => {
  const posthogKey = import.meta.env.VITE_POSTHOG_KEY;
  const posthogHost = import.meta.env.VITE_POSTHOG_HOST || 'https://us.i.posthog.com';

  if (typeof window === 'undefined' || !posthogKey) return;
  posthog.init(posthogKey, {
    api_host: posthogHost,
    autocapture: false, // Explicitly false as requested to only track what we define
    capture_pageview: false, // We handle this manually in AnalyticsObserver
    capture_pageleave: false,
    person_profiles: 'always',
  });
};

export const analytics = {
  trackPageView: (url: string, title?: string) => {
    if (!import.meta.env.VITE_POSTHOG_KEY) return;
    devLog(`[Analytics] Page View: ${url} - ${title || 'Unknown Title'}`);
    posthog.capture('$pageview', {
      $current_url: url,
      title: title || 'Unknown Title',
    });
  },
  trackEvent: (eventName: EventName, properties?: Record<string, any>) => {
    if (!import.meta.env.VITE_POSTHOG_KEY) return;
    const scrubbedProperties = properties ? scrubSensitiveData(properties) : undefined;
    devLog(`[Analytics] Event: ${eventName}`, scrubbedProperties);
    posthog.capture(eventName, scrubbedProperties);
  },
  identifyUser: (userId: string, traits?: Record<string, any>) => {
    if (!import.meta.env.VITE_POSTHOG_KEY) return;
    if (lastIdentifiedUserId === userId) return;

    const scrubbedTraits = traits ? scrubSensitiveData(traits) : undefined;
    devLog(`[Analytics] Identify: ${userId}`, scrubbedTraits);
    posthog.identify(userId, scrubbedTraits);
    lastIdentifiedUserId = userId;
  },
  reset: () => {
    if (!import.meta.env.VITE_POSTHOG_KEY) return;
    devLog(`[Analytics] Reset User`);
    posthog.reset();
    lastIdentifiedUserId = null;
  }
};

const sensitiveKeys = ['password', 'token', 'secret', 'apikey', 'authorization', 'credit_card'];

function scrubSensitiveData(data: Record<string, any>): Record<string, any> {
  const result = { ...data };
  for (const key of Object.keys(result)) {
    if (sensitiveKeys.some(sk => key.toLowerCase().includes(sk))) {
      result[key] = '[FILTERED]';
    } else if (typeof result[key] === 'object' && result[key] !== null) {
      result[key] = scrubSensitiveData(result[key]);
    }
  }
  return result;
}
