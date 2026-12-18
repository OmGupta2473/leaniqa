import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion, MotionConfig } from 'motion/react';
import { ChevronLeft, WifiOff } from 'lucide-react';
import { GymSwitcher } from '../components/GymSwitcher';
import { ConsoleTabBar, type ConsoleTab } from '../components/console/ConsoleTabBar';
import { OverviewPanel } from '../components/console/OverviewPanel';
import { CodesPanel } from '../components/console/CodesPanel';
import { MembersPanel } from '../components/console/MembersPanel';
import { SettingsPanel } from '../components/console/SettingsPanel';
import { NewCodeSheet } from '../components/console/NewCodeSheet';
import {
  gymOwnerService,
  type OwnedGym,
  type PromoCodeRow,
  type GymMember,
  type GymTeamMember,
} from '../services/gymOwnerService';
import { useGymRole } from '../hooks/useGymRole';
import { useAuthSession } from '@/router/useAuthSession';
import { useNetworkConnectivity } from '@/shared/hooks/useNetworkConnectivity';
import { ScreenSkeleton } from '@/shared/components/ScreenSkeleton';
import '../styles/gymOwner.css';

const ONLINE_CHIP =
  'ml-auto flex items-center gap-1 rounded-full bg-[rgba(255,176,32,0.13)] px-2 py-0.5';
const ONLINE_CHIP_TEXT = 'text-[11px] font-semibold text-[#FFB020]';

const VALID_TABS: ConsoleTab[] = ['overview', 'codes', 'members', 'settings'];

export function GymOwnerDashboardPage() {
  const navigate = useNavigate();
  const isOnline = useNetworkConnectivity();
  const [searchParams, setSearchParams] = useSearchParams();

  const gymsQuery = useQuery({
    queryKey: ['gymOwned'],
    queryFn: () => gymOwnerService.listOwnedGyms(),
  });
  const gyms: OwnedGym[] = gymsQuery.data ?? [];

  const gymIdParam = searchParams.get('gym');
  const gym: OwnedGym | null =
    gyms.find((g) => g.id === gymIdParam) ?? gyms[0] ?? null;

  const rawTab = searchParams.get('tab') as ConsoleTab | null;
  const activeTab: ConsoleTab =
    rawTab && VALID_TABS.includes(rawTab) ? rawTab : 'overview';

  const handleSelectGym = (gymId: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('gym', gymId);
    setSearchParams(next, { replace: true });
  };

  const handleSelectTab = (tab: ConsoleTab) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };

  const codesQuery = useQuery({
    queryKey: ['gymCodes', gym?.id],
    queryFn: () => gymOwnerService.listPromoCodes(gym!.id),
    enabled: !!gym,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const codes: PromoCodeRow[] = codesQuery.data ?? [];

  const membersQuery = useQuery({
    queryKey: ['gymMembers', gym?.id],
    queryFn: () => gymOwnerService.listGymMembers(gym!.id),
    enabled: !!gym,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const members: GymMember[] = membersQuery.data ?? [];

  const teamQuery = useQuery({
    queryKey: ['gymTeam', gym?.id],
    queryFn: () => gymOwnerService.getGymTeam(gym!.id),
    enabled: !!gym,
  });
  const team: GymTeamMember[] = teamQuery.data ?? [];

  const { session } = useAuthSession();
  const currentUserId = session?.user?.id;
  const role = useGymRole(gym?.id);

  const [isCodeSheetOpen, setCodeSheetOpen] = useState(false);

  if (gymsQuery.isLoading) {
    return <ScreenSkeleton />;
  }

  if (!gym) {
    return (
      <PageShell>
        <div className="gym-glass">
          <div className="gym-error">
            <div className="gym-empty-title">No gym found</div>
            <div className="gym-empty-body">
              Your account isn't linked to a gym. Contact support.
            </div>
            <button
              type="button"
              onClick={() => navigate('/dashboard')}
              className="gym-secondary-btn mt-1"
            >
              Back to dashboard
            </button>
          </div>
        </div>
      </PageShell>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <PageShell>
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
          className="flex items-center justify-between"
        >
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            aria-label="Back to dashboard"
            className="gym-copy-btn"
          >
            <ChevronLeft size={18} />
          </button>
          <div className="gym-label">Gym console</div>
          {gyms.length > 1 ? (
            <GymSwitcher
              gyms={gyms}
              selectedGymId={gym.id}
              onSelect={handleSelectGym}
            />
          ) : (
            <div className="w-11" aria-hidden="true" />
          )}
        </motion.div>

        <div>
          <h1 className="gym-title">{gym.name}</h1>
          {gym.role === 'co_owner' && (
            <span className="gym-pill gym-pill-share mt-1 inline-flex">Co-owner</span>
          )}
        </div>

        {gym.paused && (
          <div className="gym-banner-paused" role="status">
            <div className="gym-banner-paused-title">Gym paused</div>
            <div className="gym-banner-paused-body">
              Your plan has ended. Upgrade to Discipline or above to manage
              your gym, generate codes, and view member data.
            </div>
            <button
              type="button"
              onClick={() => navigate('/pricing')}
              className="gym-primary-btn"
              style={{ alignSelf: 'flex-start' }}
            >
              Upgrade to continue
            </button>
          </div>
        )}

        {!isOnline && (
          <div className={ONLINE_CHIP}>
            <WifiOff size={12} className="text-[#FFB020]" />
            <span className={ONLINE_CHIP_TEXT}>Offline</span>
          </div>
        )}

        <ConsoleTabBar active={activeTab} onChange={handleSelectTab} />

        <div className="gym-console-body">
          {activeTab === 'overview' && (
            <OverviewPanel
              gym={gym}
              members={members}
              codes={codes}
              onGenerateCode={() => setCodeSheetOpen(true)}
              paused={gym.paused}
              team={team}
            />
          )}
          {activeTab === 'codes' && (
            <CodesPanel
              gymId={gym.id}
              codes={codes}
              isLoading={codesQuery.isLoading}
              error={(codesQuery.error as Error | null) ?? null}
              onRetry={() => codesQuery.refetch()}
              onGenerate={() => setCodeSheetOpen(true)}
              paused={gym.paused}
              role={role}
              team={team}
            />
          )}
          {activeTab === 'members' && (
            <MembersPanel
              gymId={gym.id}
              members={members}
              isLoading={membersQuery.isLoading}
              error={(membersQuery.error as Error | null) ?? null}
              onRetry={() => membersQuery.refetch()}
              paused={gym.paused}
              team={team}
              role={role}
              currentUserId={currentUserId}
            />
          )}
          {activeTab === 'settings' && (
            <SettingsPanel gym={gym} paused={gym.paused} role={role} team={team} />
          )}
        </div>

        <p className="gym-caption mt-2">
          Owners can only see meal data for members who consented and still
          have active gym access.
        </p>
      </PageShell>

      <NewCodeSheet
        isOpen={isCodeSheetOpen}
        gymId={gym.id}
        onClose={() => setCodeSheetOpen(false)}
      />
    </MotionConfig>
  );
}

function PageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="page-enter px-4 pt-4 pb-6 min-h-[100dvh] bg-[#080809]">
      <div className="mx-auto w-full max-w-[640px] gym-stack">{children}</div>
    </div>
  );
}