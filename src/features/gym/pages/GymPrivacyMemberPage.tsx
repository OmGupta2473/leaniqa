import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Lock, UserRound } from 'lucide-react';
import { MealLoggerPage } from '@/features/nutrition/pages/MealLoggerPage';
import { WeeklyReportPage } from '@/features/reports/pages/WeeklyReportPage';
import { gymService } from '../services/gymService';
import '../styles/gymOwner.css';
import '../styles/gymMemberViewer.css';

type MemberView = 'meals' | 'weekly-report' | 'overview';

export function GymPrivacyMemberPage() {
  const { gymId = '', memberId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedView = searchParams.get('view');
  const view: MemberView = requestedView === 'weekly-report' || requestedView === 'overview' ? requestedView : 'meals';
  const detail = useQuery({
    queryKey: ['gym', 'member-detail', gymId, memberId],
    queryFn: () => gymService.memberDetail(gymId, memberId),
    enabled: !!gymId && !!memberId,
    refetchInterval: 20_000,
  });
  const person = detail.data?.ok ? detail.data.data[0] as Record<string, unknown> | undefined : undefined;
  const joinedAt = typeof person?.joined_at === 'string' ? person.joined_at : null;
  const nameShared = person?.share_name === true;
  const displayName = nameShared && typeof person?.display_name === 'string' ? person.display_name : 'Member';
  const planActive = person?.plan_active === true;
  const viewer = joinedAt ? {
    gymId,
    memberId,
    joinedAt,
    shareMeals: person?.share_meals === true,
    shareBodyStats: person?.share_body_stats === true,
  } : undefined;

  const changeView = (next: MemberView) => {
    setSearchParams(next === 'meals' ? {} : { view: next });
  };

  return (
    <main className="gym-page page-enter min-h-[100dvh] px-4 pb-28 pt-5 sm:px-6">
      <div className="mx-auto w-full max-w-[920px] gym-stack">
        <Link to={`/gym/${gymId}`} className="gym-secondary-btn w-fit"><ArrowLeft size={18} /> Gym</Link>
        {detail.isLoading ? <div className="gym-glass gym-skeleton" aria-label="Loading member" /> : detail.isError || (detail.data && !detail.data.ok) ? (
          <section className="gym-glass gym-error" role="alert">
            <h1 className="gym-card-title">Member view unavailable</h1>
            <p>{detail.data && !detail.data.ok ? detail.data.message : 'Could not load this member. Check your connection and retry.'}</p>
            <button className="gym-secondary-btn" type="button" onClick={() => void detail.refetch()}>Try again</button>
          </section>
        ) : !person || !joinedAt ? (
          <section className="gym-glass gym-locked" role="status"><Lock /><h1 className="gym-card-title">Member unavailable</h1><p className="gym-caption">This membership may have ended or gym sharing may be paused.</p></section>
        ) : (
          <>
            <div className="gym-viewer-banner" role="note">
              <span className="gym-viewer-avatar" aria-hidden="true"><UserRound size={17} /></span>
              <span>Viewing {displayName}. Read-only.</span>
            </div>
            <nav className="gym-viewer-tabs" aria-label="Member pages">
              {([
                ['meals', 'Meals'],
                ['weekly-report', 'Weekly Report'],
                ['overview', 'Overview'],
              ] as const).map(([key, label]) => (
                <button key={key} type="button" aria-pressed={view === key} onClick={() => changeView(key)}>{label}</button>
              ))}
            </nav>
            {!planActive ? (
              <section className="gym-glass gym-locked" role="status"><Lock /><h1 className="gym-card-title">Member&apos;s plan lapsed</h1><p className="gym-caption">Sharing is paused until the member renews an eligible plan.</p></section>
            ) : view === 'meals' ? person.share_meals === true ? (
              <MealLoggerPage viewerMode="gym-owner" gymViewer={{ gymId, memberId, joinedAt }} />
            ) : <Locked title="Member has not shared meals" /> : view === 'weekly-report' ? person.share_reports === true ? (
              <WeeklyReportPage viewerMode="gym-owner" gymViewer={{ gymId, memberId, joinedAt, shareMeals: person.share_meals === true, shareBodyStats: person.share_body_stats === true }} />
            ) : <Locked title="Member has not shared weekly reports" /> : (
              <section className="gym-glass gym-stack">
                <h1 className="gym-title">Member overview</h1>
                <p className="gym-caption">Joined {new Date(joinedAt).toLocaleDateString('en-IN')}.</p>
                {person.share_body_stats === true ? <div className="gym-stats-grid"><Stat label="Age" value={person.age} suffix="years" /><Stat label="Height" value={person.height} suffix="cm" /><Stat label="Weight" value={person.weight} suffix="kg" /></div> : <Locked title="Member has not shared body stats" />}
                <div className="gym-consent-summary">
                  <span className={person.share_meals === true ? 'is-shared' : ''}>Meals {person.share_meals === true ? 'shared' : 'private'}</span>
                  <span className={person.share_reports === true ? 'is-shared' : ''}>Reports {person.share_reports === true ? 'shared' : 'private'}</span>
                  <span className={person.share_body_stats === true ? 'is-shared' : ''}>Body stats {person.share_body_stats === true ? 'shared' : 'private'}</span>
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}

function Stat({ label, value, suffix }: { label: string; value: unknown; suffix: string }) {
  return <div className="gym-stat"><span className="gym-caption">{label}</span><strong>{value == null ? '—' : `${String(value)} ${suffix}`}</strong></div>;
}

function Locked({ title }: { title: string }) {
  return <section className="gym-glass gym-locked" role="status"><Lock size={18} /><h2 className="gym-card-title">{title}</h2><p className="gym-caption">The member controls this choice.</p></section>;
}
