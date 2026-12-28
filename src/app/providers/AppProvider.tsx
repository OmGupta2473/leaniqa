import { ReactNode, StrictMode } from 'react';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { queryClient } from '@/app/query/queryClient';
import { queryPersister } from '@/app/query/queryPersister';
import { ToastProvider } from '@/shared/components/Toast';
import { MotionConfig } from 'motion/react';

const PERSISTED_KEYS = ['profile', 'goal', 'meals', 'dailyMetrics', 'complianceScore'] as const;
// Explicit third-party data exclusions, kept out of the persister by design.
// `ownerWorkouts` carries another user's data and must not outlive consent.
const NEVER_PERSIST_KEYS = ['ownerWorkouts'] as const;

export function AppProvider({ children }: { children: ReactNode }) {
  return (
    <StrictMode>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister: queryPersister,
          maxAge: 24 * 60 * 60 * 1000,
          dehydrateOptions: {
            shouldDehydrateQuery: (query) => {
              if (query.state.status !== 'success') return false;
              if (NEVER_PERSIST_KEYS.some((k) => query.queryKey.includes(k))) return false;
              return PERSISTED_KEYS.some((k) => query.queryKey.includes(k));
            },
          },
        }}
      >
        <ToastProvider>
          <MotionConfig reducedMotion="user">{children}</MotionConfig>
        </ToastProvider>
      </PersistQueryClientProvider>
    </StrictMode>
  );
}