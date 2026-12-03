-- Extend list_my_gyms to also return gyms.max_members, so the console can
-- render the Slots KPI and Settings form without direct client reads of
-- public.gyms.
--
-- DROP + CREATE is required — CREATE OR REPLACE cannot change RETURNS TABLE.
--
-- Rollback: re-apply the DROP + CREATE from
--   20261107000001_gym_owners_checks.sql.

do $$
declare
  v_deps text;
begin
  select string_agg(distinct dn.nspname || '.' || dc.relname, ', ')
    into v_deps
    from pg_depend d
    join pg_rewrite r on r.oid = d.objid
    join pg_class   dc on dc.oid = r.ev_class
    join pg_namespace dn on dn.oid = dc.relnamespace
   where d.refobjid = 'public.list_my_gyms()'::regprocedure::oid
     and d.refclassid = 'pg_proc'::regclass
     and dn.nspname not in ('pg_catalog','information_schema');
  if v_deps is not null then
    raise exception 'list_my_gyms has dependents: %', v_deps;
  end if;
end $$;

drop function if exists public.list_my_gyms();

create function public.list_my_gyms()
returns table (
  id          uuid,
  name        text,
  created_at  timestamptz,
  role        text,
  max_members integer
)
language sql
stable
security definer
set search_path = public
as $$
  select g.id, g.name, g.created_at, go.role, g.max_members
    from public.gyms g
    join public.gym_owners go on go.gym_id = g.id
   where go.user_id = auth.uid()
   order by g.created_at desc;
$$;

revoke all on function public.list_my_gyms() from public;
grant  execute on function public.list_my_gyms() to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments('public.list_my_gyms()'::regprocedure) <> '' then
    raise exception 'list_my_gyms signature drift';
  end if;
  if pg_get_function_result('public.list_my_gyms()'::regprocedure)
     <> 'TABLE(id uuid, name text, created_at timestamp with time zone, role text, max_members integer)' then
    raise exception 'list_my_gyms return drift';
  end if;
end $$;