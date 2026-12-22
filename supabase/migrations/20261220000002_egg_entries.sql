-- =============================================================================
-- 20261220000002_egg_entries.sql
--
-- Fix 4 — whole egg vs egg white vs yolk.
--
-- Prod state:
--   id 83   egg              display "Egg (whole, boiled)"   piece=50g  verified
--   id 716  egg white boiled display "Egg white, boiled"    piece=33g  provisional
--   aliases: boiled egg→83, eggs→83,
--            egg white/egg whites/white egg/…→716
--   MISSING: whole egg / whole eggs / boiled eggs aliases → 83
--            white of egg → 716
--            yolk entity + aliases
--
-- Reported bug: "3 whole egg boiled" → 51 kcal (egg white boiled via fuzzy
-- 0.4) because no whole-egg alias existed. "2 egg white + 2 whole egg" → all
-- egg white for the same reason. Yolk has no entity.
--
-- Idempotent. Rollback key: source='egg_fix_20261220'.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Whole-egg aliases → id 83 (canonical 'egg', display "Egg (whole, boiled)")
-- -----------------------------------------------------------------------------

INSERT INTO public.food_aliases
  (alias, food_id, portion_grams, portion_unit, confidence, source)
SELECT v.alias, f.id, NULL, NULL, 0.95, 'egg_fix_20261220'
FROM (VALUES
  ('whole egg'),
  ('whole eggs'),
  ('boiled eggs'),
  ('whole boiled egg'),
  ('whole boiled eggs'),
  ('egg whole'),
  ('eggs whole')
) AS v(alias)
CROSS JOIN public.foods f
WHERE f.canonical_name = 'egg'
ON CONFLICT (alias, food_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. "white of egg" aliases → id 716 (egg white boiled)
-- -----------------------------------------------------------------------------
-- Existing aliases (egg white, egg whites, white egg, white eggs, …) already
-- route to 716. Adding the "white of egg" wording per Fix 4 spec.

INSERT INTO public.food_aliases
  (alias, food_id, portion_grams, portion_unit, confidence, source)
SELECT v.alias, f.id, NULL, NULL, 0.95, 'egg_fix_20261220'
FROM (VALUES
  ('white of egg'),
  ('white of eggs'),
  ('whites of egg'),
  ('whites of eggs')
) AS v(alias)
CROSS JOIN public.foods f
WHERE f.canonical_name = 'egg white boiled'
ON CONFLICT (alias, food_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. New entity: egg yolk
-- -----------------------------------------------------------------------------
-- Macros: USDA FDC 172185 — Egg, yolk, raw, fresh
--   322 kcal, 15.9p, 26.5f, 3.6c, 0.0 fiber per 100g
-- Portion: 17g per yolk (whole egg 50g = white 33g + yolk 17g)

INSERT INTO public.foods (
  source, source_id, source_rank, canonical_name, display_name, search_name,
  category, kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g,
  fiber_per_100g, default_portion_grams, default_portion_label,
  is_ambiguous, oil_included, preparation_state, provenance, review_status
)
SELECT
  'curated', 'curated:egg-yolk', 0,
  'egg yolk', 'Egg yolk', 'egg yolk',
  'egg',
  322, 15.9, 26.5, 3.6, 0.0,
  17, '1 yolk',
  false, false, 'raw', 'published_reference', 'provisional'
WHERE NOT EXISTS (
  SELECT 1 FROM public.foods WHERE canonical_name = 'egg yolk'
)
ON CONFLICT (source, source_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 4. Portion row for egg yolk: piece = 17g default
-- -----------------------------------------------------------------------------

INSERT INTO public.food_portions
  (food_id, unit, grams, is_default, confidence, source)
SELECT f.id, 'piece', 17, true, 1.0, 'egg_fix_20261220'
FROM public.foods f
WHERE f.canonical_name = 'egg yolk'
ON CONFLICT (food_id, unit) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 5. Aliases → egg yolk
-- -----------------------------------------------------------------------------

INSERT INTO public.food_aliases
  (alias, food_id, portion_grams, portion_unit, confidence, source)
SELECT v.alias, f.id, 17, 'piece', 0.95, 'egg_fix_20261220'
FROM (VALUES
  ('yolk'),
  ('yolks'),
  ('egg yolks')
) AS v(alias)
CROSS JOIN public.foods f
WHERE f.canonical_name = 'egg yolk'
ON CONFLICT (alias, food_id) DO NOTHING;

-- =============================================================================
-- POST-DEPLOY VERIFICATION
-- =============================================================================
-- SELECT a.alias, f.canonical_name, a.source
-- FROM food_aliases a JOIN foods f ON f.id = a.food_id
-- WHERE a.source = 'egg_fix_20261220'
-- ORDER BY f.canonical_name, a.alias;
-- -- Expected: 7 (egg whole-egg) + 4 (egg white boiled) + 3 (egg yolk) = 14 rows.
--
-- SELECT canonical_name, category, kcal_per_100g, protein_per_100g,
--        default_portion_grams, preparation_state, review_status
-- FROM foods WHERE canonical_name = 'egg yolk';
-- -- Expected: 1 row; egg, 322/15.9, 17g, raw, provisional.
--
-- SELECT fp.food_id, f.canonical_name, fp.unit, fp.grams, fp.is_default
-- FROM food_portions fp JOIN foods f ON f.id = fp.food_id
-- WHERE f.canonical_name = 'egg yolk';
-- -- Expected: 1 row; piece=17, is_default=true.

-- =============================================================================
-- ROLLBACK (do not run here)
-- =============================================================================
-- delete from food_aliases where source = 'egg_fix_20261220';
-- delete from food_portions where source = 'egg_fix_20261220';
-- delete from foods where source = 'curated' and canonical_name = 'egg yolk';