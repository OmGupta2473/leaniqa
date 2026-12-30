import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ChevronRight,
  Dumbbell,
  Plus,
  Users,
  ShieldCheck,
} from 'lucide-react';
import { gymService } from '../services/gymService';
import { gymBillingPresentation } from '../utils/gymBillingPresentation';
import {
  SectionCard,
  StatusChip,
  type StatusChipTone,
} from '../components/ui';
import { useTodayWorkoutSummary } from '@/features/workouts/hooks/useTodayWorkoutSummary';
import { GymHubBodySkeleton } from '@/shared/components/Skeletons';
import '../styles/gymOwner.css';

function ActionRow({
  to,
  icon,
  title,
  description,
}: {
  to: string;
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <Link to={to} className="gym-action-row" style={{ textDecoration: 'none' }}>
      <span className="gym-action-row-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="gym-action-row-body">
        <span className="gym-action-row-title">{title}</span>
        <span className="gym-action-row-desc">{description}</span>
      </span>
      <ChevronRight
        size={18}
        className="gym-action-row-chevron"
        aria-hidden="true"
      />
    </Link>
  );
}

function WorkoutHeroCard() {
  const summary = useTodayWorkoutSummary();
  const isLoading = summary.isLoading;
  const isError = summary.isError;
  const data = summary.data;

  const statusText = isLoading
    ? 'Loading today\u2019s activity\u2026'
    : isError
      ? 'Couldn\u2019t load today\u2019s activity.'
      : data?.hasWorkout
        ? `${data.exerciseCount} ${data.exerciseCount === 1 ? 'exercise' : 'exercises'} \u00b7 ${data.setCount} ${data.setCount === 1 ? 'set' : 'sets'} logged today`
        : 'No workout logged today.';

  const statusClass = isLoading || !data?.hasWorkout
    ? isError
      ? 'gym-workout-hero-status is-error'
      : 'gym-workout-hero-status is-empty'
    : 'gym-workout-hero-status';

  return (
    <section
      className="gym-workout-hero"
      aria-labelledby="gym-workout-hero-title"
    >
      <div className="gym-workout-hero-head">
        <span className="gym-workout-hero-icon" aria-hidden="true">
          <Dumbbell size={22} />
        </span>
        <div className="gym-workout-hero-copy">
          <h2 id="gym-workout-hero-title" className="gym-workout-hero-title">
            Track Workout Progress
          </h2>
          <p className="gym-workout-hero-desc">
            Log exercises, sets, weights and reps.
          </p>
        </div>
      </div>
      <p className={statusClass} role="status" aria-live="polite">
        {statusText}
      </p>
      <Link to="/gym/workouts" className="gym-primary-btn gym-workout-hero-cta">
        Open workouts
      </Link>
    </section>
  );
}

export function GymHubPage() {
  const owned = useQuery({
    queryKey: ['gym', 'owned'],
    queryFn: gymService.owned,
    refetchInterval: 20_000,
  });
  const member = useQuery({
    queryKey: ['gym', 'member-state'],
    queryFn: gymService.state,
    refetchInterval: 20_000,
  });
  const eligibility = useQuery({
    queryKey: ['gym', 'can-join'],
    queryFn: gymService.canJoin,
  });
  const canJoin = eligibility.data?.ok && eligibility.data.data;
  const error =
    owned.data && !owned.data.ok
      ? owned.data.message
      : member.data && !member.data.ok
        ? member.data.message
        : eligibility.data && !eligibility.data.ok
          ? eligibility.data.message
          : owned.isError || member.isError || eligibility.isError
            ? 'Could not load gym details. Check your connection and retry.'
            : null;

  return (
    <main className="gym-page page-enter min-h-[100dvh] px-4 pb-28 pt-6">
      <div className="mx-auto w-full max-w-[720px] gym-stack">
        <header>
          <p className="gym-label">LEANIQA</p>
          <h1 className="gym-title">Gym</h1>
          <p className="gym-caption">Start a gym or manage your membership.</p>
        </header>

        {/* Hero at the very top for every user state */}
        <WorkoutHeroCard />

{(owned.isLoading || member.isLoading || eligibility.isLoading) && (
  <div aria-label="Loading gym" aria-busy="true">
    <GymHubBodySkeleton />
  </div>
)}

        {error && (
          <section className="gym-glass" role="alert">
            <div className="gym-error">
              {error}
              <button
                type="button"
                className="gym-secondary-btn"
                onClick={() => {
                  void owned.refetch();
                  void member.refetch();
                  void eligibility.refetch();
                }}
              >
                Try again
              </button>
            </div>
          </section>
        )}

        {owned.data?.ok && (
          <section className="gym-stack" aria-label="Gyms you manage">
            {owned.data.data.map((gym) => {
              const billing = gymBillingPresentation(gym);
              const tone: StatusChipTone =
                gym.gym_status === 'paused'
                  ? 'paused'
                  : gym.gym_status === 'pending_payment'
                    ? 'pending'
                    : gym.cancel_at_cycle_end
                      ? 'info'
                      : 'active';
              return (
                <Link
                  key={gym.gym_id}
                  to={`/gym/${gym.gym_id}`}
                  className="gym-glass gym-hub-gym-card"
                  style={{ textDecoration: 'none' }}
                >
                  <span className="gym-hub-gym-icon" aria-hidden="true">
                    <Dumbbell size={22} />
                  </span>
                  <span className="gym-hub-gym-body">
                    <span className="gym-hub-gym-title-row">
                      <strong className="gym-row-title">
                        {gym.gym_name}
                      </strong>
                      <StatusChip tone={tone}>{billing.label}</StatusChip>
                    </span>
                    <span className="gym-hub-gym-meta">
                      {gym.gym_status === 'paused' ? (
                        <span className="gym-caption">
                          Members, codes and data are hidden while paused.
                        </span>
                      ) : (
                        <>
                          <span className="gym-caption">
                            {gym.member_count ?? 0} members
                          </span>
                          {gym.current_period_end && (
                            <>
                              <span className="gym-hub-dot" aria-hidden="true">
                                ·
                              </span>
                              <span className="gym-caption">
                                Renews{' '}
                                {new Date(
                                  gym.current_period_end
                                ).toLocaleDateString('en-IN')}
                              </span>
                            </>
                          )}
                        </>
                      )}
                    </span>
                  </span>
                  <ChevronRight
                    size={18}
                    className="gym-hub-chevron"
                    aria-hidden="true"
                  />
                </Link>
              );
            })}

            <section className="gym-action-group" aria-label="Gym actions">
              <ActionRow
                to="/gym/create"
                icon={<Plus size={20} />}
                title="Start another gym"
                description="₹149/month, billed per gym."
              />
              <ActionRow
                to="/gym/co-owner"
                icon={<ShieldCheck size={20} />}
                title="Join as co-owner"
                description="Use a separate co-owner code"
              />
              {owned.data.data.length > 0 &&
                member.data?.ok &&
                member.data.data.length === 0 && (
                  <ActionRow
                    to={canJoin ? '/gym/join' : '/pricing'}
                    icon={<Users size={20} />}
                    title="Join a gym"
                    description="Free with Discipline or above · owner approval required"
                  />
                )}
            </section>
          </section>
        )}

        {member.data?.ok &&
          member.data.data.map((state) => (
            <SectionCard key={state.gym_id}>
              <div className="gym-hub-member-head">
                <h2 className="gym-card-title">{state.gym_name}</h2>
                <StatusChip
                  tone={state.request_status ? 'pending' : 'active'}
                >
                  {state.request_status ? 'Request pending' : 'My gym'}
                </StatusChip>
              </div>
              {state.gym_paused && (
                <p className="gym-banner-paused-body">
                  Your gym is paused. Nothing is being shared.
                </p>
              )}
              {state.request_status ? (
                <p className="gym-caption">
                  Waiting for the owner to approve your request.
                </p>
              ) : (
                <p className="gym-caption">
                  Member since{' '}
                  {state.joined_at
                    ? new Date(state.joined_at).toLocaleDateString('en-IN')
                    : '—'}
                </p>
              )}
              <Link className="gym-secondary-btn" to="/gym/join">
                Manage sharing and membership <ArrowRight size={18} />
              </Link>
            </SectionCard>
          ))}

        {!owned.isLoading &&
          !member.isLoading &&
          !error &&
          owned.data?.ok &&
          owned.data.data.length === 0 &&
          member.data?.ok &&
          member.data.data.length === 0 && (
            <section className="gym-grid-two">
              <Link
                to="/gym/create"
                className="gym-glass gym-hub-action-card"
                style={{ textDecoration: 'none' }}
              >
                <span
                  className="gym-hub-action-card-icon"
                  aria-hidden="true"
                >
                  <Dumbbell size={22} />
                </span>
                <span className="gym-hub-action-card-title">
                  Start your gym
                </span>
                <span className="gym-hub-action-card-desc">
                  ₹149/month, billed per gym.
                </span>
                <span className="gym-primary-btn gym-hub-action-card-cta">
                  Create a gym
                </span>
              </Link>
              <Link
                to={canJoin ? '/gym/join' : '/pricing'}
                className="gym-glass gym-hub-action-card"
                style={{ textDecoration: 'none' }}
              >
                <span
                  className="gym-hub-action-card-icon"
                  aria-hidden="true"
                >
                  <Users size={22} />
                </span>
                <span className="gym-hub-action-card-title">
                  Join a gym
                </span>
                <span className="gym-hub-action-card-desc">
                  Free with Discipline or above. Owner approval required.
                </span>
                <span className="gym-secondary-btn gym-hub-action-card-cta">
                  {canJoin ? 'Enter gym code' : 'Upgrade to join'}
                </span>
              </Link>
              <Link
                to="/gym/co-owner"
                className="gym-glass gym-hub-action-card"
                style={{ textDecoration: 'none' }}
              >
                <span
                  className="gym-hub-action-card-icon"
                  aria-hidden="true"
                >
                  <ShieldCheck size={22} />
                </span>
                <span className="gym-hub-action-card-title">
                  Join as co-owner
                </span>
                <span className="gym-hub-action-card-desc">
                  Use a private code from a gym owner.
                </span>
                <span className="gym-secondary-btn gym-hub-action-card-cta">
                  Enter co-owner code
                </span>
              </Link>
            </section>
          )}

        {!owned.isLoading &&
          !member.isLoading &&
          !error &&
          owned.data?.ok &&
          owned.data.data.length === 0 &&
          member.data?.ok &&
          member.data.data.length > 0 && (
            <Link
              to="/gym/co-owner"
              className="gym-glass gym-row"
              style={{ textDecoration: 'none' }}
            >
              <ShieldCheck />
              <span className="gym-row-main">
                <strong className="gym-row-title">
                  Join as co-owner
                </strong>
                <small className="gym-caption">
                  Use a separate co-owner code
                </small>
              </span>
              <ArrowRight size={18} />
            </Link>
          )}
      </div>
    </main>
  );
}