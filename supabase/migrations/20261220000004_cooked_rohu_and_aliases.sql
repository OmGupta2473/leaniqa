-- =============================================================================
-- 20261220000004_cooked_rohu_and_aliases.sql
--
-- Fix 6 — cooked rohu fish.
--
-- Prod state before:
--   id 364  raw rohu fish  (raw, 97/17/2)   aliases: rohu, rohu fish,
--                                                     raw rohu, raw rohu fish
--   NO cooked rohu entity.
--
-- Reported bug: "cooked rohu fish" strips to "rohu fish" → alias → id 364
-- (raw, prepState='raw') → hint='cooked' → conflict:
-- "You said 'cooked' but Rohu Fish (raw) is a raw ingredient."
--
-- Fix:
--   1. New entity `cooked rohu fish` (id auto-assigned).
--   2. Move `rohu` and `rohu fish` aliases → cooked entity per spec
--      "use the cooked entity if one exists".
--   3. Keep `raw rohu`, `raw rohu fish` aliases → raw entity (364).
--   4. Add `uncooked rohu`, `rohu raw`, `rohu fish raw` → raw (364).
--
-- Macros: yield factor 1.25 applied to raw (rohu fish raw: 97/17/2.0 per
-- 100g) → 121.25 / 21.25 / 2.5. Rounded 121 / 21.3 / 2.5. Provenance =
-- recipe_calculated; review_status = provisional. Yield factor 1.25 is a
-- documented raw-to-cooked moisture-loss factor for fish (no added fat).
--
-- Idempotent. Rollback key: source='fix6_rohu'.
-- =============================================================================

INSERT INTO public.foods (
  source, source_id, source_rank, canonical_name, display_name, search_name,
  category, kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g,
  fiber_per_100g, default_portion_grams, default_portion_label,
  is_ambiguous, oil_included, preparation_state, provenance, review_status
)
SELECT
  'curated', 'curated:cooked-rohu-fish', 0,
  'cooked rohu fish', 'Rohu fish, cooked (steamed)', 'cooked rohu fish',
  'nonveg',
  121, 21.3, 2.5, 0, 0,
  100, '100g',
  false, false, 'cooked', 'recipe_calculated', 'provisional'
WHERE NOT EXISTS (
  SELECT 1 FROM public.foods WHERE canonical_name = 'cooked rohu fish'
)
ON CONFLICT (source, source_id) DO NOTHING;

-- Move bare aliases to cooked entity (preserve confidence/source).
UPDATE public.food_aliases a
SET food_id = (SELECT id FROM public.foods WHERE canonical_name = 'cooked rohu fish' LIMIT 1)
WHERE a.alias IN ('rohu', 'rohu fish')
  AND a.food_id = (SELECT id FROM public.foods WHERE canonical_name = 'raw rohu fish' LIMIT 1)
  AND EXISTS (SELECT 1 FROM public.foods WHERE canonical_name = 'cooked rohu fish');

INSERT INTO public.food_aliases
  (alias, food_id, portion_grams, portion_unit, confidence, source)
SELECT v.alias, f.id, NULL, NULL, 0.95, 'fix6_rohu'
FROM (VALUES
  ('uncooked rohu'),
  ('uncooked rohu fish'),
  ('rohu raw'),
  ('rohu fish raw')
) AS v(alias)
CROSS JOIN public.foods f
WHERE f.canonical_name = 'raw rohu fish'
ON CONFLICT (alias, food_id) DO NOTHING;

INSERT INTO public.food_aliases
  (alias, food_id, portion_grams, portion_unit, confidence, source)
SELECT v.alias, f.id, NULL, NULL, 0.95, 'fix6_rohu'
FROM (VALUES
  ('rohu fish cooked'),
  ('cooked rohu'),
  ('rohu curry'),
  ('rohu fish curry')
) AS v(alias)
CROSS JOIN public.foods f
WHERE f.canonical_name = 'cooked rohu fish'
ON CONFLICT (alias, food_id) DO NOTHING;

-- =============================================================================
-- POST-DEPLOY VERIFICATION
-- =============================================================================
-- SELECT canonical_name, preparation_state, kcal_per_100g, protein_per_100g
-- FROM foods WHERE canonical_name IN ('cooked rohu fish', 'raw rohu fish');
-- -- cooked rohu fish: cooked, 121, 21.3  |  raw rohu fish: raw, 97, 17
--
-- SELECT a.alias, f.canonical_name FROM food_aliases a JOIN foods f ON f.id=a.food_id
-- WHERE a.alias IN ('rohu','rohu fish','raw rohu','raw rohu fish','cooked rohu fish','rohu fish cooked');
-- -- rohu/rohu fish/cooked rohu fish/rohu fish cooked → cooked rohu fish
-- -- raw rohu/raw rohu fish → raw rohu fish

-- =============================================================================
-- ROLLBACK (do not run here)
-- =============================================================================
-- delete from food_aliases where source = 'fix6_rohu';
-- update food_aliases set food_id = (select id from foods where canonical_name = 'raw rohu fish')
--   where alias in ('rohu', 'rohu fish')
--     and food_id = (select id from foods where canonical_name = 'cooked rohu fish');
-- delete from foods where source = 'curated' and canonical_name = 'cooked rohu fish';