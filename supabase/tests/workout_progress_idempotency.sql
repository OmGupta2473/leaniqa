-- Idempotency test for the workout_progress migration.
-- Runs both migration bodies twice inside a single transaction, then rolls
-- back. If any statement fails, psql aborts on the first error and the
-- transaction is rolled back — no state is left behind.
--
-- ── RUN (Path A — psql, PowerShell): ─────────────────────────────────────
--   psql $env:DATABASE_URL -v ON_ERROR_STOP=1 -f supabase/tests/workout_progress_idempotency.sql
--
-- ── RUN (Path A — psql, bash): ───────────────────────────────────────────
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/workout_progress_idempotency.sql
--
-- ── RUN (Path B — Supabase SQL editor, no psql): ─────────────────────────
-- The SQL editor has no \ir. Do this once, manually:
--   1. Open the SQL editor → New query.
--   2. Paste the following, in this exact order, then press Run:
--
--        begin;
--
--        -- pass 1: full contents of
--        --   supabase/migrations/20261227000000_workout_progress.sql
--        --   supabase/migrations/20261227000001_workout_exercises_seed.sql
--        -- (paste the file bodies, comments optional)
--
--        -- pass 2: paste the same two files' contents again
--
--        -- post-conditions (same block as below)
--
--        rollback;
--
--   3. If the SQL editor reports "Success. No rows returned", the
--      idempotency check passed. If it reports an error, the transaction
--      was rolled back — paste the error back here.
--
-- Path A is faster (one command) and is the primary verification.
-- Path B is the fallback when psql isn't available.

begin;

-- First pass
\ir ../migrations/20261227000000_workout_progress.sql
\ir ../migrations/20261227000001_workout_exercises_seed.sql

-- Second pass — every DDL is idempotent (create if not exists / drop+create /
-- create or replace / on conflict do nothing), so this must succeed with no
-- errors.
\ir ../migrations/20261227000000_workout_progress.sql
\ir ../migrations/20261227000001_workout_exercises_seed.sql

-- Post-conditions
do $$
declare
  v_count integer;
begin
  select count(*) into v_count from public.exercises;
  if v_count < 212 then
    raise exception 'idempotency: exercises count = % (expected >= 212)', v_count;
  end if;

  select count(*) into v_count
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'get_member_workouts';
  if v_count <> 1 then
    raise exception 'idempotency: get_member_workouts overloads = %', v_count;
  end if;

  select count(*) into v_count
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname = 'submit_join_request'
     and pg_get_function_identity_arguments(p.oid) = 'p_code text, p_share_name boolean, p_share_meals boolean, p_share_reports boolean, p_share_body_stats boolean, p_share_workouts boolean';
  if v_count <> 1 then
    raise exception 'idempotency: submit_join_request 6-arg count = %', v_count;
  end if;
end $$;

rollback;