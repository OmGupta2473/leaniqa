-- Gym renewal reminder state and in-app notifications.
-- Existing notification path not found in this repository; this is owner-only
-- and no table data is removed by pause or expiry.

create table if not exists public.gym_reminder_sends(
  gym_id uuid not null references public.gyms(id) on delete cascade,
  period_end timestamptz not null,
  kind text not null check(kind in ('7_days','3_days','1_day','expiry')),
  sent_at timestamptz not null default now(),
  primary key(gym_id,period_end,kind)
);
create index if not exists gym_reminder_sends_sent_idx
 on public.gym_reminder_sends(sent_at desc);
alter table public.gym_reminder_sends enable row level security;
revoke all on public.gym_reminder_sends from public,anon,authenticated;
grant all on public.gym_reminder_sends to service_role;

create table if not exists public.gym_in_app_notifications(
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  gym_id uuid not null references public.gyms(id) on delete cascade,
  title text not null,
  body text not null,
  kind text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists gym_in_app_notifications_owner_created_idx
 on public.gym_in_app_notifications(owner_id,created_at desc);
alter table public.gym_in_app_notifications enable row level security;
revoke all on public.gym_in_app_notifications from public,anon,authenticated;
grant all on public.gym_in_app_notifications to service_role;
drop policy if exists gym_in_app_notifications_owner_select on public.gym_in_app_notifications;
create policy gym_in_app_notifications_owner_select on public.gym_in_app_notifications
 for select to authenticated using(owner_id=auth.uid());

-- Owner-only in-app read. Service role creates reminders.
create or replace function public.list_gym_in_app_notifications()
returns table(id uuid,gym_id uuid,title text,body text,kind text,read_at timestamptz,created_at timestamptz)
language plpgsql stable security definer set search_path=public
as $$
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 return query select n.id,n.gym_id,n.title,n.body,n.kind,n.read_at,n.created_at
  from public.gym_in_app_notifications n
  where n.owner_id=auth.uid()
  order by n.created_at desc limit 50;
end $$;
revoke all on function public.list_gym_in_app_notifications() from public,anon,authenticated;
grant execute on function public.list_gym_in_app_notifications() to authenticated;

create or replace function public.create_gym_renewal_reminders()
returns integer language plpgsql security definer set search_path=public
as $$
declare v_gym record; v_kind text; v_created integer:=0;
begin
 for v_gym in
  select g.id,g.owner_id,g.name,b.status,b.current_period_end,b.razorpay_subscription_id,b.last_payment_status,b.cancel_at_cycle_end
  from public.gyms g join public.gym_billing b on b.gym_id=g.id
  where g.status<>'closed' and b.current_period_end is not null
 loop
  v_kind:=null;
  if v_gym.razorpay_subscription_id is null
     or v_gym.status not in ('active','cancelled','pending','halted','expired','completed') then
   if v_gym.current_period_end between now()+interval '6 days 23 hours' and now()+interval '7 days 1 hour' then v_kind:='7_days';
   elsif v_gym.current_period_end between now()+interval '2 days 23 hours' and now()+interval '3 days 1 hour' then v_kind:='3_days';
   elsif v_gym.current_period_end between now()+interval '23 hours' and now()+interval '25 hours' then v_kind:='1_day';
   elsif v_gym.current_period_end<=now() then v_kind:='expiry';
   end if;
  elsif v_gym.status='cancelled' or v_gym.last_payment_status='failed' or v_gym.status='pending' then
   if v_gym.current_period_end<=now() then v_kind:='expiry'; end if;
  end if;
  if v_kind is not null then
   insert into public.gym_reminder_sends(gym_id,period_end,kind)
   values(v_gym.id,v_gym.current_period_end,v_kind)
   on conflict(gym_id,period_end,kind) do nothing;
   if found then
    insert into public.gym_in_app_notifications(owner_id,gym_id,title,body,kind)
    values(v_gym.owner_id,v_gym.id,
      case v_kind
       when '7_days' then 'Gym renewal in 7 days'
       when '3_days' then 'Gym renewal in 3 days'
       when '1_day' then 'Gym renewal tomorrow'
       else 'Gym renewal period ended' end,
      case v_kind
       when '7_days' then 'Your paid Gym period ends soon. Subscribe or pay for one month to keep it active.'
       when '3_days' then 'Your paid Gym period ends soon. Subscribe or pay for one month to keep it active.'
       when '1_day' then 'Your Gym period ends tomorrow. Renew to keep your gym active.'
       else 'Your Gym paid period has ended. Pay or subscribe to reopen it.' end,
      v_kind);
    v_created:=v_created+1;
   end if;
  end if;
 end loop;
 return v_created;
end $$;
revoke all on function public.create_gym_renewal_reminders() from public,anon,authenticated;
grant execute on function public.create_gym_renewal_reminders() to service_role;

-- Lazy and scheduled pause: no data is deleted.
create or replace function public.gym_is_active(p_gym_id uuid)
returns boolean language plpgsql stable security definer set search_path=public
as $$
declare v_active boolean;
begin
 select exists(
  select 1 from public.gym_billing b
  where b.gym_id=p_gym_id
    and b.current_period_end>now()
    and (
      b.razorpay_subscription_id is null
      or b.status in ('active','cancelled')
    )
 ) into v_active;
 if not v_active then
  update public.gyms g set status='paused',paused_at=coalesce(g.paused_at,now())
  where g.id=p_gym_id and g.status in ('active','pending_payment');
 end if;
 return v_active;
end $$;
revoke all on function public.gym_is_active(uuid) from public,anon,authenticated;
grant execute on function public.gym_is_active(uuid) to authenticated,service_role;

create or replace function public.sweep_gym_billing_lifecycle()
returns void language plpgsql security definer set search_path=public
as $$
begin
 update public.gyms g set status='paused',paused_at=coalesce(g.paused_at,now())
 where g.status in ('active','pending_payment')
   and exists(
    select 1 from public.gym_billing b
    where b.gym_id=g.id
      and b.current_period_end<=now()
      and (b.razorpay_subscription_id is null or b.status not in ('active','cancelled'))
   );
 update public.gyms g set status='paused',paused_at=coalesce(g.paused_at,now())
 where g.status='pending_payment' and g.created_at<now()-interval '24 hours';
end $$;
revoke all on function public.sweep_gym_billing_lifecycle() from public,anon,authenticated;
grant execute on function public.sweep_gym_billing_lifecycle() to service_role;

do $$ begin
 if exists(select 1 from pg_extension e where e.extname='pg_cron') then
  perform cron.schedule('gym-renewal-reminders','*/15 * * * *','select public.create_gym_renewal_reminders();');
  perform cron.schedule('gym-billing-sweep','*/15 * * * *','select public.sweep_gym_billing_lifecycle();');
 end if;
exception when unique_violation then null;
end $$;
