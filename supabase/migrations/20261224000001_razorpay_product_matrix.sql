-- Razorpay product matrix:
-- monthly/quarterly subscriptions and explicit one-time access grants.

alter table public.subscriptions
  add column if not exists plan_type text,
  add column if not exists cancel_at_period_end boolean not null default false;

update public.subscriptions
  set billing_cycle='quarterly'
  where billing_cycle='annual';

alter table public.subscriptions drop constraint if exists subscriptions_billing_cycle_check;
alter table public.subscriptions add constraint subscriptions_billing_cycle_check
  check (billing_cycle is null or billing_cycle in ('monthly','quarterly'));

create table if not exists public.one_time_access (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  order_id text not null unique,
  amount_paise integer not null check (amount_paise in (14900,29900,39900,79900)),
  plan_type text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists one_time_access_user_expires_idx
  on public.one_time_access(user_id,expires_at desc);
alter table public.one_time_access enable row level security;
revoke all on public.one_time_access from public,anon,authenticated;
grant all on public.one_time_access to service_role;
