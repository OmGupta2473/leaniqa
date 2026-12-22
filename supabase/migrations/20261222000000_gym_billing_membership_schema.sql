-- Gym billing and approval-based membership foundation.
--
-- This migration is additive. It creates independent billing, request,
-- membership, and consent-history records while leaving promo tables intact
-- for legacy memberships. Existing gyms receive a 30-day active grace
-- period; only unexpired promo memberships are copied to gym_members.
--
-- Legacy membership joined_at is conservatively set to the later of
-- redeemed_at and consent_granted_at. Legacy consent flags are copied only
-- where the old member explicitly enabled them; new consent flags default
-- to false. No legacy membership grants a new Leaniqa plan entitlement here.
--
-- Owner direct reads of other users' meal_logs and weekly_reports are removed.
-- The app's gym owner UI reads these resources through audited SECURITY
-- DEFINER RPCs; direct reads bypass the server-side membership data window.
-- Self-read policies and all own-data paths remain unchanged.
--
-- Rollback note (manual, only before later migrations depend on these
-- objects): remove the two indexes added here; restore the two owner-read
-- policies from 20261207000000_gym_owners_schema.sql; delete only rows with
-- legacy=true from gym_members; remove legacy gym_billing rows identified by
-- last_payment_status='legacy_grace'; then drop gym_consent_events,
-- gym_join_requests, gym_members, gym_billing and the added gyms columns.
-- Recreate gyms_owner_id_unique only after resolving owners with multiple
-- gyms. Never delete promo_redemptions or promo_redemption_history.

-- Gym lifecycle fields. Keep all existing gym columns.
alter table public.gyms
  add column if not exists status text,
  add column if not exists join_code text,
  add column if not exists paused_at timestamptz,
  add column if not exists join_code_rotated_at timestamptz;

-- Existing rows are legacy gyms. New gym creation must explicitly set
-- pending_payment once the billing flow is implemented.
update public.gyms g
   set status = 'active'
 where g.status is null;

alter table public.gyms
  alter column status set default 'pending_payment',
  alter column status set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint c
     where c.conrelid = 'public.gyms'::regclass
       and c.conname = 'gyms_status_check'
  ) then
    alter table public.gyms
      add constraint gyms_status_check
      check (status in ('pending_payment', 'active', 'paused', 'closed'));
  end if;
end;
$$;

create unique index if not exists gyms_join_code_key
  on public.gyms (join_code)
  where join_code is not null;

-- Multiple gyms per owner are allowed. Names are unique case-insensitively
-- among that owner's non-closed gyms.
drop index if exists public.gyms_owner_id_unique;
create unique index if not exists gyms_owner_name_live_key
  on public.gyms (owner_id, lower(btrim(name)))
  where owner_id is not null and status <> 'closed';

create table if not exists public.gym_billing (
  gym_id uuid primary key references public.gyms(id) on delete cascade,
  razorpay_subscription_id text,
  razorpay_plan_id text,
  status text not null,
  current_period_end timestamptz,
  cancel_at_cycle_end boolean not null default false,
  last_payment_status text,
  updated_at timestamptz not null default now(),
  last_event_id text
);

create unique index if not exists gym_billing_razorpay_subscription_key
  on public.gym_billing (razorpay_subscription_id)
  where razorpay_subscription_id is not null;

create index if not exists gym_billing_period_end_idx
  on public.gym_billing (current_period_end);

do $$
begin
  if not exists (
    select 1 from pg_constraint c
     where c.conrelid = 'public.gym_billing'::regclass
       and c.conname = 'gym_billing_status_check'
  ) then
    alter table public.gym_billing
      add constraint gym_billing_status_check
      check (status in ('created', 'authenticated', 'active', 'pending',
                        'halted', 'expired', 'completed', 'cancelled'));
  end if;
end;
$$;

create table if not exists public.gym_join_requests (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  share_name boolean not null,
  share_meals boolean not null default false,
  share_reports boolean not null default false,
  share_body_stats boolean not null default false
);

create unique index if not exists gym_join_requests_one_pending_per_user
  on public.gym_join_requests (user_id)
  where status = 'pending';

create index if not exists gym_join_requests_gym_pending_idx
  on public.gym_join_requests (gym_id, requested_at)
  where status = 'pending';

create table if not exists public.gym_members (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active'
    check (status in ('active', 'left', 'removed')),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  removed_by uuid references auth.users(id) on delete set null,
  share_name boolean not null default false,
  share_meals boolean not null default false,
  share_reports boolean not null default false,
  share_body_stats boolean not null default false,
  consent_updated_at timestamptz not null default now(),
  legacy boolean not null default false,
  legacy_membership_until timestamptz
);

create unique index if not exists gym_members_one_active_membership_per_user
  on public.gym_members (user_id)
  where status = 'active';

create unique index if not exists gym_members_one_active_user_per_gym
  on public.gym_members (gym_id, user_id)
  where status = 'active';

create index if not exists gym_members_gym_status_idx
  on public.gym_members (gym_id, status, joined_at desc);

create table if not exists public.gym_consent_events (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  share_name boolean not null,
  share_meals boolean not null,
  share_reports boolean not null,
  share_body_stats boolean not null,
  source text not null check (source in ('request', 'approval', 'member_update', 'legacy_backfill')),
  created_at timestamptz not null default now()
);

create index if not exists gym_consent_events_member_created_idx
  on public.gym_consent_events (user_id, created_at desc);

create or replace function public.reject_gym_consent_event_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'gym_consent_events_append_only';
end;
$$;

revoke all on function public.reject_gym_consent_event_mutation() from public;

drop trigger if exists gym_consent_events_append_only_trigger
  on public.gym_consent_events;
create trigger gym_consent_events_append_only_trigger
  before update or delete on public.gym_consent_events
  for each row execute function public.reject_gym_consent_event_mutation();

-- All new tables are RPC-mediated. There are no recursive owner/member RLS
-- policies and no direct client write grants.
alter table public.gym_billing enable row level security;
alter table public.gym_join_requests enable row level security;
alter table public.gym_members enable row level security;
alter table public.gym_consent_events enable row level security;

revoke all on public.gym_billing from public, anon, authenticated;
revoke all on public.gym_join_requests from public, anon, authenticated;
revoke all on public.gym_members from public, anon, authenticated;
revoke all on public.gym_consent_events from public, anon, authenticated;
grant all on public.gym_billing to service_role;
grant all on public.gym_join_requests to service_role;
grant all on public.gym_members to service_role;
grant all on public.gym_consent_events to service_role;

-- Backfill current gyms as active with one 30-day legacy grace period.
-- Existing billing rows are preserved on re-run.
insert into public.gym_billing (
  gym_id, status, current_period_end, cancel_at_cycle_end,
  last_payment_status, updated_at
)
select g.id, 'active', now() + interval '30 days', false,
       'legacy_grace', now()
  from public.gyms g
 where not exists (
   select 1 from public.gym_billing b where b.gym_id = g.id
 );

-- Keep gym.status aligned for legacy rows without overwriting a later
-- lifecycle decision on migration re-run.
update public.gyms g
   set status = 'active'
 where g.status is null
   and exists (
     select 1 from public.gym_billing b
      where b.gym_id = g.id and b.last_payment_status = 'legacy_grace'
   );

-- Copy only currently-unexpired promo memberships. Never copy old entitlement
-- rows into resolve_user_access; this bridge only preserves gym sharing.
insert into public.gym_members (
  gym_id, user_id, status, joined_at,
  share_name, share_meals, share_reports, share_body_stats,
  consent_updated_at, legacy, legacy_membership_until
)
select pr.gym_id,
       pr.user_id,
       'active',
       greatest(pr.redeemed_at, coalesce(pr.consent_granted_at, pr.redeemed_at)),
       coalesce(pr.share_name, false),
       pr.share_meal_data,
       false,
       false,
       greatest(pr.redeemed_at, coalesce(pr.consent_granted_at, pr.redeemed_at)),
       true,
       pr.membership_until
  from public.promo_redemptions pr
 where pr.membership_until > now()
   and not exists (
     select 1 from public.gym_members gm
      where gm.user_id = pr.user_id and gm.status = 'active'
   );

-- Store a consent history snapshot for each imported legacy membership.
insert into public.gym_consent_events (
  gym_id, user_id, actor_user_id,
  share_name, share_meals, share_reports, share_body_stats,
  source, created_at
)
select gm.gym_id, gm.user_id, gm.user_id,
       gm.share_name, gm.share_meals, false, false,
       'legacy_backfill', gm.consent_updated_at
  from public.gym_members gm
 where gm.legacy
   and not exists (
     select 1 from public.gym_consent_events gce
      where gce.gym_id = gm.gym_id
        and gce.user_id = gm.user_id
        and gce.source = 'legacy_backfill'
   );

-- The client has no direct gym-owner reads of other users' meals or reports;
-- GymOwnerService uses get_gym_member_activity / get_gym_member_weekly_reports
-- RPCs. Remove the broader legacy policies so direct reads cannot bypass
-- consent checks, join windows, auditing, or the paid-tier/billing gates.
drop policy if exists meal_logs_owner_promo_read on public.meal_logs;
drop policy if exists weekly_reports_owner_promo_read on public.weekly_reports;

