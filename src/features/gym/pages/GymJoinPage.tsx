import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, LoaderCircle } from 'lucide-react';
import { gymService, type GymStateRow } from '../services/gymService';
import { SectionCard, SkeletonRows } from '../components/ui';
import '../styles/gymOwner.css';

export const GYM_JOIN_CONSENT_DEFAULTS = {
  share_name: true,
  share_meals: false,
  share_reports: false,
  share_body_stats: false,
  share_workouts: false,
};
const options: Array<[keyof typeof GYM_JOIN_CONSENT_DEFAULTS, string, string]> = [
  [
    'share_name',
    'Share my name',
    'The owner sees your name to approve your request.',
  ],
  ['share_meals', 'Share meal logs', 'Meals from the approval date onward.'],
  [
    'share_reports',
    'Share weekly reports',
    'Reports for weeks starting on or after your approval date.',
  ],
  [
    'share_body_stats',
    'Share body stats',
    'Age, height and weight. Off by default.',
  ],
  [
    'share_workouts',
    'Share workout progress with my gym',
    'The owner sees exercises, sets, weights, reps and dates since you joined. Notes are never shared. Every view is logged. You can turn it off anytime.',
  ],
];

export function GymJoinPage() {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [consents, setConsents] = useState({ ...GYM_JOIN_CONSENT_DEFAULTS });
  const [message, setMessage] = useState('');
  const state = useQuery({
    queryKey: ['gym', 'member-state'],
    queryFn: gymService.state,
  });
  const eligibility = useQuery({
    queryKey: ['gym', 'can-join'],
    queryFn: gymService.canJoin,
  });
  const eligible = eligibility.data?.ok && eligibility.data.data;
  const member = state.data?.ok
    ? state.data.data.find((row) => row.membership_status === 'active')
    : undefined;
  const request = state.data?.ok
    ? state.data.data.find((row) => row.request_status === 'pending')
    : undefined;
  const [sharing, setSharing] = useState<GymStateRow | null>(null);
  useEffect(() => {
    if (member) setSharing(member);
  }, [
    member?.gym_id,
    member?.share_name,
    member?.share_meals,
    member?.share_reports,
    member?.share_body_stats,
    member?.share_workouts,
  ]);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['gym'] });
  };
  const submit = useMutation({
    mutationFn: () => gymService.submit(code, consents),
    onSuccess: (r) => {
      setMessage(
        r.ok
          ? 'Request sent. Sharing starts only after approval.'
          : r.message
      );
      if (r.ok) refresh();
    },
  });
  const save = useMutation({
    mutationFn: (value: GymStateRow) => gymService.updateSharing(value),
    onSuccess: (r) => {
      setMessage(r.ok ? 'Sharing preferences updated.' : r.message);
      if (r.ok) refresh();
    },
  });
  const cancel = useMutation({
    mutationFn: (id: string) => gymService.cancelRequest(id),
    onSuccess: (r) => {
      setMessage(r.ok ? 'Request cancelled.' : r.message);
      refresh();
    },
  });
  const leave = useMutation({
    mutationFn: gymService.leave,
    onSuccess: (r) => {
      setMessage(r.ok ? 'You left the gym. Sharing has stopped.' : r.message);
      refresh();
    },
  });

  const loadError =
    state.isError ||
    eligibility.isError ||
    (state.data && !state.data.ok) ||
    (eligibility.data && !eligibility.data.ok);

  return (
    <main className="gym-page page-enter min-h-[100dvh] px-4 pb-28 pt-6">
      <div className="mx-auto w-full max-w-[720px] gym-stack">
        <Link to="/gym" className="gym-secondary-btn w-fit">
          <ArrowLeft size={18} /> Back to Gym
        </Link>
        <header>
          <div className="gym-label">MEMBERSHIP</div>
          <h1 className="gym-title">Join a gym</h1>
        </header>

        {state.isLoading || eligibility.isLoading ? (
          <div aria-label="Loading membership" aria-busy="true">
            <SkeletonRows count={2} />
          </div>
        ) : loadError ? (
          <section className="gym-glass gym-error" role="alert">
            <div className="gym-error-icon">
              <AlertTriangle size={18} />
            </div>
            <div className="gym-empty-body">
              {state.data && !state.data.ok
                ? state.data.message
                : eligibility.data && !eligibility.data.ok
                ? eligibility.data.message
                : 'Could not load membership.'}
            </div>
            <button
              className="gym-secondary-btn"
              type="button"
              onClick={() => {
                void state.refetch();
                void eligibility.refetch();
              }}
            >
              Try again
            </button>
          </section>
        ) : null}

        {member && sharing ? (
          <SectionCard>
            <div className="gym-label">My gym</div>
            <h2 className="gym-card-title">{member.gym_name}</h2>
            {member.gym_paused ? (
              <p className="gym-banner-paused-body">
                This gym is paused. Nothing is being shared.
              </p>
            ) : (
              <p className="gym-caption">
                Joined{' '}
                {member.joined_at
                  ? new Date(member.joined_at).toLocaleDateString('en-IN')
                  : '—'}
                . Sharing is limited to data from this date onward.
              </p>
            )}
            {!member.gym_paused && (
              <>
                {options.map(([key, label, description]) => (
                  <label className="gym-row" key={key}>
                    <input
                      type="checkbox"
                      checked={sharing[key]}
                      onChange={(e) =>
                        setSharing({ ...sharing, [key]: e.target.checked })
                      }
                    />
                    <span className="gym-row-main">
                      <strong>{label}</strong>
                      <small className="gym-caption">{description}</small>
                    </span>
                  </label>
                ))}
                <p className="gym-caption">
                  You can change these choices at any time. Consent changes
                  take effect immediately.
                </p>
                <button
                  type="button"
                  className="gym-primary-btn"
                  onClick={() => save.mutate(sharing)}
                  disabled={save.isPending}
                >
                  {save.isPending ? 'Saving…' : 'Save sharing'}
                </button>
                <button
                  type="button"
                  className="gym-secondary-btn"
                  onClick={() => leave.mutate()}
                  disabled={leave.isPending}
                >
                  Leave gym
                </button>
              </>
            )}
          </SectionCard>
        ) : request ? (
          <SectionCard>
            <div className="gym-label">Request pending</div>
            <h2 className="gym-card-title">{request.gym_name}</h2>
            <p className="gym-caption">
              Requested{' '}
              {request.requested_at
                ? new Date(request.requested_at).toLocaleDateString('en-IN')
                : ''}
              . Sharing starts only after approval.
            </p>
            <button
              type="button"
              className="gym-secondary-btn"
              onClick={() => cancel.mutate(request.request_id)}
              disabled={cancel.isPending}
            >
              Cancel request
            </button>
          </SectionCard>
        ) : (
          !member &&
          !request &&
          !state.isLoading && (
            <SectionCard>
              {!eligible ? (
                <>
                  <h2 className="gym-card-title">
                    Discipline or above required
                  </h2>
                  <p className="gym-caption">
                    Join a gym for free with an active paid plan.
                  </p>
                  <Link className="gym-primary-btn" to="/pricing">
                    View plans
                  </Link>
                </>
              ) : (
                <form
                  className="gym-stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setMessage('');
                    submit.mutate();
                  }}
                >
                  <div className="gym-field">
                    <label className="gym-label" htmlFor="gym-code">
                      Gym code
                    </label>
                    <input
                      id="gym-code"
                      className="gym-field-input"
                      autoCapitalize="characters"
                      maxLength={40}
                      value={code}
                      onChange={(e) => setCode(e.target.value.toUpperCase())}
                      required
                      placeholder="G-…"
                    />
                  </div>
                  <div>
                    <h2 className="gym-card-title">Choose what to share</h2>
                    <p className="gym-caption">
                      Sharing starts only after approval and covers data from
                      the approval date onward. The owner sees your name to
                      approve your request.
                    </p>
                  </div>
                  {options.map(([key, label, description]) => (
                    <label className="gym-row" key={key}>
                      <input
                        type="checkbox"
                        checked={consents[key]}
                        disabled={key === 'share_name'}
                        onChange={(e) =>
                          setConsents({
                            ...consents,
                            [key]: e.target.checked,
                          })
                        }
                      />
                      <span className="gym-row-main">
                        <strong>
                          {label}
                          {key === 'share_name' ? ' · required' : ''}
                        </strong>
                        <small className="gym-caption">{description}</small>
                      </span>
                    </label>
                  ))}
                  {message && (
                    <p className="gym-notice" role="status">
                      {message}
                    </p>
                  )}
                  <button
                    className="gym-primary-btn"
                    disabled={submit.isPending || !consents.share_name}
                  >
                    {submit.isPending ? (
                      <LoaderCircle
                        className="animate-spin"
                        aria-label="Sending request"
                      />
                    ) : (
                      'Request to join'
                    )}
                  </button>
                </form>
              )}
            </SectionCard>
          )
        )}

        {message && (member || request) && (
          <p className="gym-notice" role="status">
            {message}
          </p>
        )}
      </div>
    </main>
  );
}