import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  KeyRound,
  Receipt,
  RefreshCw,
  RotateCw,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { gymService } from '../services/gymService';
import { gymOwnerService } from '../services/gymOwnerService';
import { gymBillingPresentation } from '../utils/gymBillingPresentation';
import { GymBillingOptions } from '../components/GymBillingOptions';
import { openGymOneTimeCheckout, openGymSubscriptionCheckout } from '../services/gymCheckout';
import {
  ConfirmSheet,
  EmptyState,
  SectionCard,
  SegmentedTabs,
  SkeletonRows,
  StatCard,
  StatusChip,
  type SegmentedTabItem,
  type StatusChipTone,
} from '../components/ui';
import { RequestsPanel } from '../components/RequestsPanel';
import { CoownersPanel } from '../components/CoownersPanel';
import '../styles/gymOwner.css';

type Panel =
  | 'overview'
  | 'members'
  | 'requests'
  | 'code'
  | 'settings'
  | 'coowners';
type ConfirmKind = 'cancel' | 'rotate' | 'removeCoowner' | 'leaveCoowner';

export function GymConsolePage() {
  const { gymId = '' } = useParams();
  const client = useQueryClient();
  const [panel, setPanel] = useState<Panel>('overview');
  const [notice, setNotice] = useState('');
  const [confirmKind, setConfirmKind] = useState<ConfirmKind | null>(null);
  const [coownerToRemove, setCoownerToRemove] = useState<{
    userId: string;
    name: string;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const gyms = useQuery({
    queryKey: ['gym', 'owned'],
    queryFn: gymService.owned,
    refetchInterval: 15_000,
  });
  const gym = gyms.data?.ok
    ? gyms.data.data.find((g) => g.gym_id === gymId)
    : undefined;
  const billing = gym ? gymBillingPresentation(gym) : undefined;
  const paused = gym?.gym_status === 'paused';
  const members = useQuery({
    queryKey: ['gym', 'members', gymId],
    queryFn: () => gymService.members(gymId),
    enabled: !!gymId && !paused,
  });
  const requests = useQuery({
    queryKey: ['gym', 'requests', gymId],
    queryFn: () => gymService.requests(gymId),
    enabled: !!gymId && !paused,
  });
  const team = useQuery({
    queryKey: ['gym', 'team', gymId],
    queryFn: () => gymOwnerService.getGymTeam(gymId),
    enabled: !!gymId && !paused,
  });
  const creator = useQuery({
    queryKey: ['gym', 'is-creator', gymId],
    queryFn: () => gymService.isCreator(gymId),
    enabled: !!gymId,
  });
  const coownerCodes = useQuery({
    queryKey: ['gym', 'coowner-codes', gymId],
    queryFn: () => gymOwnerService.listCoOwnerCodes(gymId),
    enabled: !!gymId && creator.data?.ok === true && creator.data.data,
  });
  const billingHistory = useQuery({
    queryKey: ['gym', 'billing-history', gymId],
    queryFn: () => gymService.billingHistory(gymId),
    enabled: !!gymId && creator.data?.ok === true && creator.data.data,
  });
  const [search, setSearch] = useState('');
  const visibleMembers = useMemo(
    () =>
      members.data?.ok
        ? members.data.data.filter((m) =>
            m.display_name
              .toLocaleLowerCase()
              .includes(search.trim().toLocaleLowerCase())
          )
        : [],
    [members.data, search]
  );
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['gym'] });
  };
  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      gymService.decide(id, approve),
    onSuccess: (r) => {
      setNotice(r.ok ? 'Request updated.' : r.message);
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => gymService.remove(gymId, id),
    onSuccess: (r) => {
      setNotice(r.ok ? 'Member removed.' : r.message);
      refresh();
    },
  });
  const rotate = useMutation({
    mutationFn: () => gymService.rotate(gymId),
    onSuccess: (r) => {
      setNotice(r.ok ? 'Gym code rotated.' : r.message);
      refresh();
    },
  });
  const pay = useMutation({
    mutationFn: () => gymService.createSubscription('', gymId),
    onSuccess: async (r) => {
      if (!r.ok) {
        setNotice(r.message);
        return;
      }
      try {
        await openGymSubscriptionCheckout(
          { subscription_id: r.data.subscription_id, razorpay_key_id: r.data.razorpay_key_id },
          {
            onConfirming: () => setNotice('Confirming payment with Razorpay…'),
            onVerified: () => { setNotice('Subscription confirmed. Your gym is active.'); refresh(); },
            onError: (message) => setNotice(message),
            onDismiss: () => setNotice('Payment was not completed.'),
          },
        );
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Could not open Razorpay checkout.');
      }
    },
  });
  const payOneMonth = useMutation({
    mutationFn: () => gymService.createOneTimeOrder(undefined, gymId),
    onSuccess: async (r) => {
      if (!r.ok) {
        setNotice(r.message);
        return;
      }
      try {
        await openGymOneTimeCheckout(r.data, {
          onConfirming: () => setNotice('Confirming payment with Razorpay…'),
          onVerified: () => {
            setNotice('Payment confirmed. Your gym is active for 30 days.');
            refresh();
            void billingHistory.refetch();
          },
          onError: (message) => setNotice(message),
          onDismiss: () => setNotice('Payment was not completed.'),
        });
      } catch (error) {
        setNotice(
          error instanceof Error
            ? error.message
            : 'Could not open Razorpay checkout.'
        );
      }
    },
  });
  const cancel = useMutation({
    mutationFn: () => gymService.cancelSubscription(gymId),
    onSuccess: (r) => {
      setNotice(
        r.ok ? 'Auto-renew will stop at the end of this period.' : r.message
      );
      refresh();
    },
  });
  const createCode = useMutation({
    mutationFn: () => gymOwnerService.createCoOwnerInvite(gymId),
    onSuccess: (r) => {
      setNotice(
        r.ok ? 'Co-owner code created.' : r.error ?? 'Could not create code.'
      );
      void coownerCodes.refetch();
    },
  });
  const revokeCode = useMutation({
    mutationFn: (codeId: string) =>
      gymOwnerService.revokeCoOwnerCode(codeId),
    onSuccess: (r) => {
      setNotice(
        r.ok ? 'Unused code revoked.' : r.error ?? 'Could not revoke code.'
      );
      void coownerCodes.refetch();
    },
  });
  const removeCoowner = useMutation({
    mutationFn: (userId: string) =>
      gymOwnerService.removeCoOwnerMember(gymId, userId),
    onSuccess: (r) => {
      setNotice(
        r.ok ? 'Co-owner removed.' : r.error ?? 'Could not remove co-owner.'
      );
      void team.refetch();
      void coownerCodes.refetch();
    },
  });
  const leaveCoowner = useMutation({
    mutationFn: () => gymOwnerService.leaveAsCoOwner(gymId),
    onSuccess: (r) => {
      setNotice(
        r.ok ? 'You left this co-owner role.' : r.error ?? 'Could not leave this gym.'
      );
      refresh();
    },
  });

  const isCreator = creator.data?.ok === true && creator.data.data;

  const renewalNotifications = useQuery({
    queryKey: ['gym', 'renewal-notifications'],
    queryFn: gymOwnerService.listInAppNotifications,
    enabled: !!gymId && isCreator,
  });
  const renewal = renewalNotifications.data?.find(
    (item) => item.gymId === gymId && item.kind !== 'expiry'
  );

  /* ── Confirm sheet lifecycle ───────────────────────────────────────
     Open → reset the relevant mutation (clears stale isSuccess/isError),
     then on confirm call the exact same .mutate() the old code called.
     The sheet closes automatically once the mutation settles. */
  useEffect(() => {
    if (!confirmKind) return;
    const settled =
      (confirmKind === 'cancel' &&
        (cancel.isSuccess || cancel.isError)) ||
      (confirmKind === 'rotate' &&
        (rotate.isSuccess || rotate.isError)) ||
      (confirmKind === 'removeCoowner' &&
        (removeCoowner.isSuccess || removeCoowner.isError)) ||
      (confirmKind === 'leaveCoowner' &&
        (leaveCoowner.isSuccess || leaveCoowner.isError));
    if (settled) {
      setConfirmKind(null);
      setCoownerToRemove(null);
    }
  }, [
    confirmKind,
    cancel.isSuccess,
    cancel.isError,
    rotate.isSuccess,
    rotate.isError,
    removeCoowner.isSuccess,
    removeCoowner.isError,
    leaveCoowner.isSuccess,
    leaveCoowner.isError,
  ]);

  const openConfirm = (kind: ConfirmKind) => {
    cancel.reset();
    rotate.reset();
    removeCoowner.reset();
    leaveCoowner.reset();
    setConfirmKind(kind);
  };

  const closeConfirm = () => {
    setConfirmKind(null);
    setCoownerToRemove(null);
  };

  const handleConfirm = () => {
    switch (confirmKind) {
      case 'cancel':
        cancel.mutate();
        break;
      case 'rotate':
        rotate.mutate();
        break;
      case 'removeCoowner':
        if (coownerToRemove) removeCoowner.mutate(coownerToRemove.userId);
        break;
      case 'leaveCoowner':
        leaveCoowner.mutate();
        break;
    }
  };

  /* ── Early returns (unchanged logic) ──────────────────────────────── */

  if (gyms.isLoading) {
    return (
      <main className="gym-page min-h-[100dvh] px-4 pb-28 pt-6">
        <div className="mx-auto w-full max-w-[880px]">
          <SkeletonRows count={2} />
        </div>
      </main>
    );
  }
  if (!gym) {
    return (
      <main className="gym-page min-h-[100dvh] px-4 pb-28 pt-6">
        <div className="mx-auto w-full max-w-[880px] gym-stack">
          <section className="gym-glass gym-error" role="alert">
            {gyms.data && !gyms.data.ok
              ? gyms.data.message
              : gyms.isError
              ? 'Could not load this gym. Check your connection and retry.'
              : 'This gym is unavailable.'}
            <button
              type="button"
              className="gym-secondary-btn"
              onClick={() => void gyms.refetch()}
            >
              Try again
            </button>
            <Link to="/gym" className="gym-secondary-btn">
              Back to Gym
            </Link>
          </section>
        </div>
      </main>
    );
  }
  if (gym.gym_status === 'pending_payment') {
    return (
      <main className="gym-page min-h-[100dvh] px-4 pb-28 pt-6">
        <div className="mx-auto w-full max-w-[880px] gym-stack">
          <Link to="/gym" className="gym-secondary-btn w-fit">
            <ArrowLeft size={18} /> Gym
          </Link>
          <section className="gym-glass gym-stack">
            <h1 className="gym-title">{gym.gym_name}</h1>
            <h2 className="gym-card-title">Confirming payment…</h2>
            <p className="gym-caption">
              Your gym is private until Razorpay confirms payment.
            </p>
            <GymBillingOptions
              onSubscribe={() => pay.mutate()}
              onOneMonth={() => payOneMonth.mutate()}
              subscribeDisabled={pay.isPending || payOneMonth.isPending}
              oneMonthDisabled={pay.isPending || payOneMonth.isPending}
            />
            {notice && (
              <p role="status" className="gym-caption">
                {notice}
              </p>
            )}
          </section>
        </div>
      </main>
    );
  }
  if (paused) {
    return (
      <main className="gym-page min-h-[100dvh] px-4 pb-28 pt-6">
        <div className="mx-auto w-full max-w-[880px] gym-stack">
          <Link to="/gym" className="gym-secondary-btn w-fit">
            <ArrowLeft size={18} /> Gym
          </Link>
          <section className="gym-glass gym-stack">
            <h1 className="gym-title">{gym.gym_name}</h1>
            <h2 className="gym-card-title">Gym paused</h2>
            <p className="gym-caption">
              {isCreator
                ? 'Member, request, code and gym data are hidden while billing is paused.'
                : 'This gym is paused. Ask the owner to restore access.'}
            </p>
            {creator.data?.ok && creator.data.data ? (
              <GymBillingOptions
                onSubscribe={() => pay.mutate()}
                onOneMonth={() => payOneMonth.mutate()}
                subscribeLabel="Subscribe ₹149/month to reopen"
                oneMonthLabel="Pay for one month ₹149 to reopen"
                subscribeDisabled={pay.isPending || payOneMonth.isPending}
                oneMonthDisabled={pay.isPending || payOneMonth.isPending}
              />
            ) : (
              <p className="gym-caption">
                Nothing is available until the owner reopens this gym.
              </p>
            )}
            {notice && (
              <p role="status" className="gym-caption">
                {notice}
              </p>
            )}
          </section>
        </div>
      </main>
    );
  }

  /* ── Tab list ─────────────────────────────────────────────────────── */

  const tabList: SegmentedTabItem<Panel>[] = isCreator
    ? [
        { id: 'overview', label: 'Overview' },
        { id: 'members', label: 'Members' },
        { id: 'requests', label: 'Requests' },
        { id: 'code', label: 'Gym code' },
        { id: 'coowners', label: 'Co-owners' },
        { id: 'settings', label: 'Billing & settings' },
      ]
    : [
        { id: 'overview', label: 'Overview' },
        { id: 'members', label: 'Members' },
        { id: 'requests', label: 'Requests' },
      ];

  const gymTone: StatusChipTone = paused
    ? 'paused'
    : gym.cancel_at_cycle_end
    ? 'info'
    : 'active';

  /* ── Main render ──────────────────────────────────────────────────── */

  return (
    <MotionConfig reducedMotion="user">
      <main className="gym-page page-enter min-h-[100dvh] pb-28">
        {/* Sticky header + tabs */}
        <div className="gym-console-sticky">
          <div className="mx-auto w-full max-w-[880px] px-4">
            <header className="gym-console-sticky-head">
              <div className="gym-console-sticky-top-row">
                <Link
                  to="/gym"
                  className="gym-back-icon"
                  aria-label="Back to gym"
                >
                  <ArrowLeft size={18} />
                </Link>
                <span className="gym-label">GYM CONSOLE</span>
                <span className="gym-back-icon" aria-hidden="true" />
              </div>
              <div className="gym-console-sticky-title">
                <h1 className="gym-title">{gym.gym_name}</h1>
                <div className="gym-console-sticky-chips">
                  {isCreator && billing?.label && (
                    <StatusChip tone={gymTone}>{billing.label}</StatusChip>
                  )}
                  {!isCreator && (
                    <>
                      <StatusChip tone="info">Co-owner</StatusChip>
                      <StatusChip tone="neutral">
                        {gym.member_count ?? 0} members
                      </StatusChip>
                    </>
                  )}
                </div>
              </div>
            </header>

            <SegmentedTabs
              tabs={tabList}
              active={panel}
              onChange={(id) => setPanel(id as Panel)}
              ariaLabel="Gym console"
              layoutId="gym-console-tab-pill"
            />
          </div>
        </div>

        {/* Scroll content */}
        <div className="mx-auto w-full max-w-[880px] px-4 pt-4 gym-stack">
          {/* Pause warning banner */}
          {isCreator && billing?.showWarning && billing.date && (
            <div className="gym-banner-paused" role="status">
              <p className="gym-banner-paused-body">
                Your gym pauses on{' '}
                {new Date(billing.date).toLocaleDateString('en-IN')}. Pay ₹149
                to keep it active.
              </p>
            </div>
          )}

          {/* Renewal notification */}
          {renewal && (
            <SectionCard title={renewal.title}>
              <p className="gym-caption">{renewal.body}</p>
            </SectionCard>
          )}

          {/* Billing options when warning */}
          {billing?.showWarning && billing.date && isCreator && (
            <GymBillingOptions
              onSubscribe={() => pay.mutate()}
              onOneMonth={() => payOneMonth.mutate()}
              subscribeDisabled={pay.isPending || payOneMonth.isPending}
              oneMonthDisabled={pay.isPending || payOneMonth.isPending}
            />
          )}

          {/* Notice */}
          {notice && (
            <p className="gym-caption" role="status">
              {notice}
            </p>
          )}

          {/* Leave co-owner button on overview (co-owner view) */}
          {panel === 'overview' && !isCreator && (
            <SectionCard>
              <button
                type="button"
                className="gym-secondary-btn"
                onClick={() => openConfirm('leaveCoowner')}
                disabled={leaveCoowner.isPending}
              >
                Leave co-owner role
              </button>
            </SectionCard>
          )}

          {/* Panel body — fades + slides on tab change */}
          <AnimatePresence mode="wait">
            <motion.div
              key={panel}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
              className="gym-stack"
            >
              {panel === 'overview' && (
                <>
                  <SectionCard title="Overview">
                    <p className="gym-caption">
                      {gym.member_count} active members ·{' '}
                      {requests.data?.ok
                        ? requests.data.data.length
                        : '…'}{' '}
                      requests pending.
                    </p>
                    {isCreator && (
                      <p className="gym-caption">
                        Billing: {gym.billing_status}.{' '}
                        {gym.cancel_at_cycle_end
                          ? 'Cancels at period end.'
                          : `Renews ${
                              gym.current_period_end
                                ? new Date(
                                    gym.current_period_end
                                  ).toLocaleDateString('en-IN')
                                : 'after confirmation'
                            }.`}
                      </p>
                    )}
                  </SectionCard>

                  <div className="gym-stat-grid">
                    <StatCard
                      label="Members"
                      value={gym.member_count ?? 0}
                      caption="Active"
                      icon={<Users size={18} />}
                    />
                    <StatCard
                      label="Requests"
                      value={
                        requests.data?.ok
                          ? requests.data.data.length
                          : '—'
                      }
                      caption="Pending"
                      icon={<UserRound size={18} />}
                    />
                    {isCreator && (
                      <>
                        <StatCard
                          label="Billing"
                          value={
                            gym.billing_status === 'active'
                              ? 'Active'
                              : gym.billing_status
                          }
                          caption={
                            gym.current_period_end
                              ? new Date(
                                  gym.current_period_end
                                ).toLocaleDateString('en-IN')
                              : '—'
                          }
                          icon={<Receipt size={18} />}
                        />
                        <StatCard
                          label="Renewal"
                          value={
                            gym.current_period_end
                              ? new Date(
                                  gym.current_period_end
                                ).toLocaleDateString('en-IN', {
                                  day: 'numeric',
                                  month: 'short',
                                })
                              : '—'
                          }
                          caption={
                            gym.cancel_at_cycle_end ? 'Cancels' : 'Auto-renew'
                          }
                          icon={<RefreshCw size={18} />}
                        />
                      </>
                    )}
                  </div>

                  {isCreator && (
                    <SectionCard title="Quick actions">
                      <div className="gym-quick-actions">
                        <button
                          type="button"
                          className="gym-quick-action"
                          onClick={() => setPanel('code')}
                        >
                          <KeyRound size={18} />
                          <span>Open gym code</span>
                        </button>
                        <button
                          type="button"
                          className="gym-quick-action"
                          onClick={() => setPanel('requests')}
                        >
                          <UserRound size={18} />
                          <span>View requests</span>
                        </button>
                      </div>
                    </SectionCard>
                  )}
                </>
              )}

              {panel === 'members' && (
                <SectionCard>
                  <div>
                    <h2 className="gym-card-title">Members</h2>
                    <p className="gym-caption">
                      People sharing with this gym.
                    </p>
                  </div>
                  {members.isLoading ? (
                    <SkeletonRows count={3} />
                  ) : members.isError ? (
                    <div className="gym-error" role="alert">
                      Could not load members.
                      <button
                        className="gym-secondary-btn"
                        type="button"
                        onClick={() => void members.refetch()}
                      >
                        Try again
                      </button>
                    </div>
                  ) : members.data && !members.data.ok ? (
                    <div className="gym-error" role="alert">
                      {members.data.message}
                      <button
                        className="gym-secondary-btn"
                        type="button"
                        onClick={() => void members.refetch()}
                      >
                        Try again
                      </button>
                    </div>
                  ) : members.data?.ok && members.data.data.length ? (
                    <>
                      <label
                        htmlFor="gym-member-search"
                        className="gym-label"
                      >
                        Search by name
                      </label>
                      <input
                        id="gym-member-search"
                        className="gym-field-input"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search members"
                      />
                      {visibleMembers.length ? (
                        <div>
                          {visibleMembers.map((m) => (
                            <div
                              className="gym-row gym-member-row"
                              key={m.user_id}
                            >
                              <span
                                className="gym-member-avatar"
                                aria-hidden="true"
                              >
                                <UserRound size={19} />
                              </span>
                              <span className="gym-row-main">
                                <strong className="gym-row-title">
                                  {m.display_name}
                                </strong>
                                <small className="gym-caption">
                                  Joined{' '}
                                  {new Date(m.joined_at).toLocaleDateString(
                                    'en-IN'
                                  )}
                                </small>
                                <span className="gym-consent-chips">
                                  <span
                                    className={m.share_meals ? 'is-shared' : ''}
                                  >
                                    Meals
                                  </span>
                                  <span
                                    className={
                                      m.share_reports ? 'is-shared' : ''
                                    }
                                  >
                                    Reports
                                  </span>
                                  <span
                                    className={
                                      m.share_body_stats ? 'is-shared' : ''
                                    }
                                  >
                                    Body stats
                                  </span>
                                </span>
                              </span>
                              <Link
                                to={`/gym/${gymId}/member/${m.user_id}`}
                                className="gym-secondary-btn"
                              >
                                View
                              </Link>
                              {isCreator && (
                                <button
                                  className="gym-secondary-btn"
                                  type="button"
                                  onClick={() => remove.mutate(m.user_id)}
                                  aria-label={`Remove ${m.display_name}`}
                                >
                                  Remove
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="gym-caption">
                          No members match that search.
                        </p>
                      )}
                    </>
                  ) : (
                    <EmptyState
                      icon={<UserRound size={20} />}
                      title="No members yet"
                      body="Share your gym code to invite members."
                      action={
                        <button
                          type="button"
                          className="gym-primary-btn"
                          onClick={() => setPanel('code')}
                        >
                          Open gym code
                        </button>
                      }
                    />
                  )}
                </SectionCard>
              )}

              {panel === 'requests' && (
                <RequestsPanel
                  requests={requests.data?.ok ? requests.data.data : []}
                  isLoading={requests.isLoading}
                  errorMessage={
                    requests.isError
                      ? 'Could not load requests.'
                      : requests.data && !requests.data.ok
                      ? requests.data.message
                      : null
                  }
                  onRetry={() => void requests.refetch()}
                  onApprove={(id) => decide.mutate({ id, approve: true })}
                  onReject={(id) => decide.mutate({ id, approve: false })}
                  isDeciding={decide.isPending}
                />
              )}

              {panel === 'code' && (
                <SectionCard title="Gym code">
                  <div className="gym-code-card">
                    <code className="gym-code">
                      {gym.join_code ?? 'No code yet'}
                    </code>
                  </div>
                  <div className="gym-code-actions">
                    <button
                      type="button"
                      className="gym-secondary-btn"
                      disabled={!gym.join_code}
                      onClick={() => {
                        if (gym.join_code)
                          void navigator.clipboard.writeText(gym.join_code);
                        setNotice('Code copied.');
                        if (gym.join_code) {
                          setCopiedCode(true);
                          window.setTimeout(() => setCopiedCode(false), 1500);
                        }
                      }}
                    >
                      {copiedCode ? (
                        <>
                          <Check size={18} /> Copied
                        </>
                      ) : (
                        <>
                          <Copy size={18} /> Copy
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="gym-primary-btn"
                      onClick={() => openConfirm('rotate')}
                      disabled={rotate.isPending}
                    >
                      <RotateCw size={18} /> Rotate code
                    </button>
                  </div>
                  <p className="gym-caption">
                    Rotating immediately disables the old code.
                  </p>
                </SectionCard>
              )}

              {panel === 'coowners' && (
                <CoownersPanel
                  codes={coownerCodes.data ?? []}
                  isLoading={coownerCodes.isLoading}
                  errorMessage={
                    coownerCodes.isError ? 'Could not load codes.' : null
                  }
                  onRetry={() => void coownerCodes.refetch()}
                  onRevokeCode={(id) => revokeCode.mutate(id)}
                  onRequestRemoveCoowner={(userId, name) => {
                    setCoownerToRemove({ userId, name });
                    openConfirm('removeCoowner');
                  }}
                  onCreateCode={() => createCode.mutate()}
                  isCreating={createCode.isPending}
                  isRevoking={revokeCode.isPending}
                  isRemoving={removeCoowner.isPending}
                  onSetNotice={setNotice}
                />
              )}

              {panel === 'settings' && (
                <>
                  <SectionCard title="Billing settings">
                    <p className="gym-caption">
                      ₹149/month · {gym.billing_status}
                    </p>
                    <p className="gym-caption">
                      {gym.current_period_end
                        ? `Current period ends ${new Date(
                            gym.current_period_end
                          ).toLocaleDateString('en-IN')}`
                        : 'Waiting for payment confirmation'}
                    </p>
                    {gym.cancel_at_cycle_end && (
                      <p className="gym-caption">
                        Auto-renew is cancelled. Your gym remains active
                        through the paid period.
                      </p>
                    )}
                  </SectionCard>

                  {isCreator && (
                    <SectionCard title="Payment history">
                      {billingHistory.isLoading ? (
                        <SkeletonRows count={2} />
                      ) : billingHistory.data?.ok &&
                        billingHistory.data.data.length ? (
                        billingHistory.data.data.map((row) => (
                          <div
                            className="gym-row"
                            key={row.razorpay_payment_id}
                          >
                            <span className="gym-row-main">
                              <strong>
                                {row.payment_type === 'one_time'
                                  ? 'One month'
                                  : 'Monthly subscription'}{' '}
                                · ₹{(row.amount_paise / 100).toFixed(0)}
                              </strong>
                              <small className="gym-caption">
                                {new Date(
                                  row.period_start
                                ).toLocaleDateString('en-IN')}{' '}
                                —{' '}
                                {new Date(row.period_end).toLocaleDateString(
                                  'en-IN'
                                )}
                              </small>
                            </span>
                            <small className="gym-caption">
                              Paid{' '}
                              {new Date(row.created_at).toLocaleDateString(
                                'en-IN'
                              )}
                            </small>
                          </div>
                        ))
                      ) : (
                        <p className="gym-caption">
                          No completed Gym payments yet.
                        </p>
                      )}
                    </SectionCard>
                  )}

                  {isCreator && !gym.cancel_at_cycle_end && (
                    <SectionCard
                      title="Danger zone"
                      className="gym-danger-zone"
                    >
                      <div className="gym-danger-zone-row">
                        <AlertTriangle size={18} className="gym-danger-icon" />
                        <div>
                          <p className="gym-caption">
                            Cancelling stops auto-renew at the end of the
                            current period. Your gym remains active until then.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="gym-danger-btn"
                        onClick={() => openConfirm('cancel')}
                        disabled={cancel.isPending}
                      >
                        Cancel auto-renew at period end
                      </button>
                    </SectionCard>
                  )}
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Confirm sheets (portal-rendered) */}
        <ConfirmSheet
          isOpen={confirmKind === 'cancel'}
          onClose={closeConfirm}
          title="Cancel auto-renew?"
          body="Your gym stays active through the current paid period. Auto-renew will not charge again."
          confirmLabel="Cancel auto-renew"
          onConfirm={handleConfirm}
          isLoading={cancel.isPending}
          tone="danger"
        />
        <ConfirmSheet
          isOpen={confirmKind === 'rotate'}
          onClose={closeConfirm}
          title="Rotate gym code?"
          body="The old code stops working immediately. Members who already joined keep their access."
          confirmLabel="Rotate code"
          onConfirm={handleConfirm}
          isLoading={rotate.isPending}
          tone="danger"
        />
        <ConfirmSheet
          isOpen={confirmKind === 'removeCoowner'}
          onClose={closeConfirm}
          title="Remove co-owner?"
          body={
            coownerToRemove
              ? `Remove ${coownerToRemove.name} as a co-owner? They lose access to this gym console immediately.`
              : 'They lose access to this gym console immediately.'
          }
          confirmLabel="Remove"
          onConfirm={handleConfirm}
          isLoading={removeCoowner.isPending}
          tone="danger"
        />
        <ConfirmSheet
          isOpen={confirmKind === 'leaveCoowner'}
          onClose={closeConfirm}
          title="Leave co-owner role?"
          body="You will lose access to this gym console. You can rejoin later if the owner shares a new code."
          confirmLabel="Leave"
          onConfirm={handleConfirm}
          isLoading={leaveCoowner.isPending}
          tone="danger"
        />
      </main>
    </MotionConfig>
  );
}