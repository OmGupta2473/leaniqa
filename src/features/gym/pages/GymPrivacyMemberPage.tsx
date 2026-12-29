import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, ChevronRight, Lock, UserRound } from 'lucide-react';
import { MealLoggerPage } from '@/features/nutrition/pages/MealLoggerPage';
import { WeeklyReportPage } from '@/features/reports/pages/WeeklyReportPage';
import { gymService } from '../services/gymService';
import {
  EmptyState,
  SectionCard,
  SkeletonRows,
  StatCard,
} from '../components/ui';
import '../styles/gymOwner.css';
import '../styles/gymMemberViewer.css';

type MemberView = 'meals' | 'weekly-report' | 'overview';

export function GymPrivacyMemberPage() {
  const { gymId = '', memberId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedView = searchParams.get('view');
  const view: MemberView =
    requestedView === 'weekly-report' || requestedView === 'overview'
      ? requestedView
      : 'meals';
  const detail = useQuery({
    queryKey: ['gym', 'member-detail', gymId, memberId],
    queryFn: () => gymService.memberDetail(gymId, memberId),
    enabled: !!gymId && !!memberId,
    refetchInterval: 20_000,
  });
  const person = detail.data?.ok
    ? (detail.data.data[0] as Record<string, unknown> | undefined)
    : undefined;
  const joinedAt =
    typeof person?.joined_at === 'string' ? person.joined_at : null;
  const nameShared = person?.share_name === true;
  const displayName =
    nameShared && typeof person?.display_name === 'string'
      ? person.display_name
      : 'Member';
  const planActive = person?.plan_active === true;
  const viewer = joinedAt
    ? {
        gymId,
        memberId,
        joinedAt,
        shareMeals: person?.share_meals === true,
        shareBodyStats: person?.share_body_stats === true,
      }
    : undefined;

  const changeView = (next: MemberView) => {
    setSearchParams(next === 'meals' ? {} : { view: next });
  };

  return (
    <main className="gym-page page-enter min-h-[100dvh] px-4 pb-28 pt-5 sm:px-6">
      <div className="mx-auto w-full max-w-[920px] gym-stack">
        <Link to={`/gym/${gymId}`} className="gym-secondary-btn w-fit">
          <ArrowLeft size={18} /> Gym
        </Link>

        {detail.isLoading ? (
          <div aria-label="Loading member" aria-busy="true">
            <SkeletonRows count={3} />
          </div>
        ) : detail.isError || (detail.data && !detail.data.ok) ? (
          <SectionCard>
            <div className="gym-error" role="alert">
              <div className="gym-error-icon">
                <AlertTriangle size={18} />
              </div>
              <h1 className="gym-empty-title">
                Member view unavailable
              </h1>
              <p className="gym-empty-body">
                {detail.data && !detail.data.ok
                  ? detail.data.message
                  : 'Could not load this member. Check your connection and retry.'}
              </p>
              <button
                className="gym-secondary-btn"
                type="button"
                onClick={() => void detail.refetch()}
              >
                Try again
              </button>
            </div>
          </SectionCard>
        ) : !person || !joinedAt ? (
          <SectionCard>
            <EmptyState
              icon={<Lock size={20} />}
              title="Member unavailable"
              body="This membership may have ended or gym sharing may be paused."
            />
          </SectionCard>
        ) : (
          <>
            <div className="gym-viewer-banner" role="note">
              <span className="gym-viewer-avatar" aria-hidden="true">
                <UserRound size={17} />
              </span>
              <span>Viewing {displayName}. Read-only.</span>
            </div>

            <nav className="gym-viewer-tabs" aria-label="Member pages">
              {(
                [
                  ['meals', 'Meals'],
                  ['weekly-report', 'Weekly Report'],
                  ['overview', 'Overview'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={view === key}
                  onClick={() => changeView(key)}
                >
                  {label}
                </button>
              ))}
              <Link
                to={`/gym/${gymId}/member/${memberId}/workouts`}
                className="gym-viewer-tabs-link"
                aria-label={
                  person.share_workouts === true
                    ? 'Workouts'
                    : 'Workouts — not shared'
                }
              >
                {person.share_workouts !== true && (
                  <Lock size={12} aria-hidden="true" />
                )}
                <span>Workouts</span>
                <ChevronRight size={14} aria-hidden="true" />
              </Link>
            </nav>

            {!planActive ? (
              <SectionCard>
                <EmptyState
                  icon={<Lock size={20} />}
                  title="Member's plan lapsed"
                  body="Sharing is paused until the member renews an eligible plan."
                />
              </SectionCard>
            ) : view === 'meals' ? (
              person.share_meals === true ? (
                <MealLoggerPage
                  viewerMode="gym-owner"
                  gymViewer={{ gymId, memberId, joinedAt }}
                />
              ) : (
                <Locked title="Member has not shared meals" />
              )
            ) : view === 'weekly-report' ? (
              person.share_reports === true ? (
                <WeeklyReportPage
                  viewerMode="gym-owner"
                  gymViewer={{
                    gymId,
                    memberId,
                    joinedAt,
                    shareMeals: person.share_meals === true,
                    shareBodyStats: person.share_body_stats === true,
                  }}
                />
              ) : (
                <Locked title="Member has not shared weekly reports" />
              )
            ) : (
              <SectionCard title="Member overview">
                <p className="gym-caption">
                  {nameShared &&
                    typeof person?.display_name === 'string' &&
                    person.display_name !== 'Member' && (
                      <>
                        <strong>{person.display_name}</strong> ·{' '}
                      </>
                    )}
                  Joined{' '}
                  {new Date(joinedAt).toLocaleDateString('en-IN')}.
                </p>
                {person.share_body_stats === true ? (
                  <div className="gym-stat-grid">
                    <StatCard
                      label="Age"
                      value={
                        person.age == null
                          ? '—'
                          : `${String(person.age)} years`
                      }
                    />
                    <StatCard
                      label="Height"
                      value={
                        person.height == null
                          ? '—'
                          : `${String(person.height)} cm`
                      }
                    />
                    <StatCard
                      label="Weight"
                      value={
                        person.weight == null
                          ? '—'
                          : `${String(person.weight)} kg`
                      }
                    />
                    <StatCard
                      label="Activity"
                      value={formatActivityLevel(person.activity_level)}
                    />
                    <StatCard
                      label="Maintenance"
                      value={
                        person.maintenance_kcal == null
                          ? '—'
                          : `${String(person.maintenance_kcal)} kcal`
                      }
                    />
                    <StatCard
                      label="Plan"
                      value={formatGoalType(person.goal_type)}
                    />
                  </div>
                ) : (
                  <Locked title="Member has not shared body stats" />
                )}
                <div className="gym-consent-summary">
                  <span className={person.share_meals === true ? 'is-shared' : ''}>
                    Meals{' '}
                    {person.share_meals === true ? 'shared' : 'private'}
                  </span>
                  <span
                    className={
                      person.share_reports === true ? 'is-shared' : ''
                    }
                  >
                    Reports{' '}
                    {person.share_reports === true ? 'shared' : 'private'}
                  </span>
                  <span
                    className={
                      person.share_body_stats === true ? 'is-shared' : ''
                    }
                  >
                    Body stats{' '}
                    {person.share_body_stats === true ? 'shared' : 'private'}
                  </span>
                </div>
              </SectionCard>
            )}
          </>
        )}
      </div>
    </main>
  );
}

function Locked({ title }: { title: string }) {
  return (
    <SectionCard>
      <EmptyState
        icon={<Lock size={20} />}
        title={title}
        body="The member controls this choice."
      />
    </SectionCard>
  );
}

function formatActivityLevel(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') return '—';
  return value
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatGoalType(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') return '—';
  const key = value.trim().toLowerCase();
  const map: Record<string, string> = {
    cut: 'Cut',
    cutting: 'Cut',
    cut_phase: 'Cut',
    gain: 'Gain',
    gaining: 'Gain',
    bulk: 'Bulk',
    bulking: 'Bulk',
    maintain: 'Maintain',
    maintenance: 'Maintain',
    recomp: 'Recomp',
    recomposition: 'Recomp',
  };
  return (
    map[key] ??
    value
      .trim()
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
  );
}