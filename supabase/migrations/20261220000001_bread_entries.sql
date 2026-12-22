-- =============================================================================
-- 20261220000001_bread_entries.sql
--
-- Fix 3 — proper bread entities + aliases.
--
-- Current prod state:
--   id 12  bread        display "Bread (white)"      slice 30g  verified
--   id 13  brown bread  display "Bread (brown)"      slice 30g  provisional
--
-- Missing:
--   whole-wheat bread, multigrain bread (proper KB entities with slice portions)
--   aliases: bread slice, slices of bread, toast, white bread (to id 12)
--   aliases for the new entities (space and hyphen variants)
--
-- Rule: a bare "bread" must resolve to white bread (id 12) before any fuzzy
-- match. Current state already supports this (exact canonical_name='bread'),
-- and adding alias 'white bread' → 12 covers the explicit white-bread request.
--
-- Macros: USDA FoodData Central
--   whole-wheat bread — FDC 174929 (Bread, whole-wheat, commercially prepared)
--     252 kcal, 12.5p, 3.5f, 42.7c, 6.0 fiber per 100g
--   multigrain bread — FDC 174923 (Bread, multi-grain, includes whole-grain)
--     265 kcal, 11.4p, 3.6f, 46.5c, 5.5 fiber per 100g
--
-- Slice weight: 30g (matches id 12 slice). Spec allows 25–30g.
-- Source marker for rollback: 'bread_fix_20261220'.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. New entity: whole-wheat bread
-- -----------------------------------------------------------------------------

INSERT INTO public.foods (
  source, source_id, source_rank, canonical_name, display_name, search_name,
  category, kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g,
  fiber_per_100g, default_portion_grams, default_portion_label,
  is_ambiguous, oil_included, preparation_state, provenance, review_status
)
SELECT
  'curated', 'curated:whole-wheat-bread', 0,
  'whole-wheat bread', 'Bread, whole-wheat', 'whole-wheat bread',
  'bread',
  252, 12.5, 3.5, 42.7, 6.0,
  30, '1 slice',
  false, false, 'cooked', 'published_reference', 'provisional'
WHERE NOT EXISTS (
  SELECT 1 FROM public.foods WHERE canonical_name = 'whole-wheat bread'
)
ON CONFLICT (source, source_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. New entity: multigrain bread
-- -----------------------------------------------------------------------------

INSERT INTO public.foods (
  source, source_id, source_rank, canonical_name, display_name, search_name,
  category, kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g,
  fiber_per_100g, default_portion_grams, default_portion_label,
  is_ambiguous, oil_included, preparation_state, provenance, review_status
)
SELECT
  'curated', 'curated:multigrain-bread', 0,
  'multigrain bread', 'Bread, multigrain', 'multigrain bread',
  'bread',
  265, 11.4, 3.6, 46.5, 5.5,
  30, '1 slice',
  false, false, 'cooked', 'published_reference', 'provisional'
WHERE NOT EXISTS (
  SELECT 1 FROM public.foods WHERE canonical_name = 'multigrain bread'
)
ON CONFLICT (source, source_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. Portion rows: slice = 30g for the two new entities
-- -----------------------------------------------------------------------------
-- Existing bread (id 12) and brown bread (id 13) already have slice=30 via
-- backfill_expand_v2. Only the two new rows need this.

INSERT INTO public.food_portions (food_id, unit, grams, is_default, confidence, source)
SELECT f.id, 'slice', 30, true, 1.0, 'bread_fix_20261220'
FROM public.foods f
WHERE f.canonical_name IN ('whole-wheat bread', 'multigrain bread')
ON CONFLICT (food_id, unit) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 4. Aliases for white bread (id 12, canonical_name='bread')
-- -----------------------------------------------------------------------------
-- Bare 'bread' already hits id 12 via exact canonical_name. These aliases
-- cover the explicit forms and the common toast/slice phrasing, all routing
-- to the white bread default.

INSERT INTO public.food_aliases
  (alias, food_id, portion_grams, portion_unit, confidence, source)
SELECT v.alias, f.id, 30, 'slice', 0.95, 'bread_fix_20261220'
FROM (VALUES
  ('white bread'),
  ('bread slice'),
  ('slice of bread'),
  ('slices of bread'),
  ('toast')
) AS v(alias)
CROSS JOIN public.foods f
WHERE f.canonical_name = 'bread'
ON CONFLICT (alias, food_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 5. Aliases for whole-wheat bread
-- -----------------------------------------------------------------------------
-- Space vs hyphen variants both need to resolve — users write either.

INSERT INTO public.food_aliases
  (alias, food_id, portion_grams, portion_unit, confidence, source)
SELECT v.alias, f.id, 30, 'slice', 0.95, 'bread_fix_20261220'
FROM (VALUES
  ('whole wheat bread'),
  ('wholewheat bread'),
  ('wholemeal bread'),
  ('ww bread'),
  ('whole-wheat toast'),
  ('whole wheat toast')
) AS v(alias)
CROSS JOIN public.foods f
WHERE f.canonical_name = 'whole-wheat bread'
ON CONFLICT (alias, food_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 6. Aliases for multigrain bread
-- -----------------------------------------------------------------------------

INSERT INTO public.food_aliases
  (alias, food_id, portion_grams, portion_unit, confidence, source)
SELECT v.alias, f.id, 30, 'slice', 0.95, 'bread_fix_20261220'
FROM (VALUES
  ('multi grain bread'),
  ('multi-grain bread'),
  ('multigrain toast')
) AS v(alias)
CROSS JOIN public.foods f
WHERE f.canonical_name = 'multigrain bread'
ON CONFLICT (alias, food_id) DO NOTHING;

-- =============================================================================
-- POST-DEPLOY VERIFICATION
-- =============================================================================
-- SELECT canonical_name, category, kcal_per_100g, protein_per_100g,
--        default_portion_grams, default_portion_label, review_status
-- FROM foods
-- WHERE canonical_name IN ('bread', 'brown bread', 'whole-wheat bread', 'multigrain bread')
-- ORDER BY canonical_name;
-- -- Expected: 4 rows; bread 265/8.5/30g verified, brown bread 254/9/30g,
-- --           whole-wheat 252/12.5/30g provisional, multigrain 265/11.4/30g provisional.
--
-- SELECT a.alias, f.canonical_name, a.source
-- FROM food_aliases a JOIN foods f ON f.id = a.food_id
-- WHERE a.source = 'bread_fix_20261220'
-- ORDER BY f.canonical_name, a.alias;
-- -- Expected: 5 (white bread) + 6 (whole-wheat) + 3 (multigrain) = 14 rows.
--
-- SELECT fp.food_id, f.canonical_name, fp.unit, fp.grams, fp.is_default
-- FROM food_portions fp JOIN foods f ON f.id = fp.food_id
-- WHERE f.canonical_name IN ('whole-wheat bread', 'multigrain bread')
--   AND fp.unit = 'slice';
-- -- Expected: 2 rows, 30g is_default=true each.

-- =============================================================================
-- ROLLBACK (do not run here)
-- =============================================================================
-- delete from food_aliases where source = 'bread_fix_20261220';
-- delete from food_portions where source = 'bread_fix_20261220';
-- delete from foods where source = 'curated'
--   and canonical_name in ('whole-wheat bread', 'multigrain bread');