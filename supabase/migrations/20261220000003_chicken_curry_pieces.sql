-- =============================================================================
-- 20261220000003_chicken_curry_pieces.sql
--
-- Fix 5 — add a `piece` portion row + per-piece sanity bounds for chicken curry.
--
-- Prod state before this migration:
--   chicken curry (id 71): bowl=150 default, katori=100; NO piece row.
--
-- Without a piece row:
--   "6 pieces chicken curry" → lookupPortion(unit='piece') = null → unresolved.
--   The plausibility guard has nothing to compare against for "200g ... 6 pieces".
--
-- Bounds: 25g–100g per piece (small to large curry-cut piece). 200g/6 = 33g
-- is in-range (no flag); 200g/1 = 200g is out-of-range (flag).
--
-- Idempotent. Rollback key: source='fix5_chicken_curry_pieces'.
-- =============================================================================

INSERT INTO public.food_portions
  (food_id, unit, grams, is_default, confidence, source, piece_grams_min, piece_grams_max)
SELECT f.id, 'piece', 33, false, 1.0, 'fix5_chicken_curry_pieces', 25, 100
FROM public.foods f
WHERE f.canonical_name = 'chicken curry'
ON CONFLICT (food_id, unit) DO NOTHING;

-- Defensive: if a piece row existed without bounds, set them now.
UPDATE public.food_portions fp
SET piece_grams_min = COALESCE(fp.piece_grams_min, 25),
    piece_grams_max = COALESCE(fp.piece_grams_max, 100)
FROM public.foods f
WHERE f.id = fp.food_id
  AND f.canonical_name = 'chicken curry'
  AND fp.unit = 'piece';

-- =============================================================================
-- POST-DEPLOY VERIFICATION
-- =============================================================================
-- SELECT fp.food_id, f.canonical_name, fp.unit, fp.grams, fp.is_default,
--        fp.piece_grams_min, fp.piece_grams_max, fp.source
-- FROM food_portions fp JOIN foods f ON f.id = fp.food_id
-- WHERE f.canonical_name = 'chicken curry'
-- ORDER BY fp.unit;
-- -- Expected: bowl (150, is_default=true), katori (100, false),
-- --           piece (33, false, 25, 100, source='fix5_chicken_curry_pieces').

-- =============================================================================
-- ROLLBACK (do not run here)
-- =============================================================================
-- delete from food_portions where source = 'fix5_chicken_curry_pieces';