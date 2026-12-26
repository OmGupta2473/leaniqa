-- Adds a boolean flag marking user-customized macros. The actual custom
-- values live in profiles.{protein_target, fat_target, carbs_target,
-- target_kcal}; this flag prevents recalculation (weight/goal/activity
-- changes) from clobbering them.
--
-- Idempotent: safe to re-run.
-- Rollback: ALTER TABLE public.profiles DROP COLUMN IF EXISTS macros_customized;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS macros_customized BOOLEAN NOT NULL DEFAULT false;

-- No RLS change needed: profiles already has per-user RLS.
-- No backfill needed: existing rows default to false (not customized).