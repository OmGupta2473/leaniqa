-- =============================================================================
-- 20261220000000_fix_fruit_preparation_state.sql
--
-- R1.1 blanket-set preparation_state='cooked' for every categorized food.
-- Fruit category is never cooked and `food_categories` marks
-- never_show_state=true for fruit. Reset to 'unknown' so the DB value
-- matches the semantics. Idempotent.
--
-- Cosmetic: the message gate in foodResolverV2 (Fix 2) stops the fruit
-- cooked-basis message from emitting regardless of this value. This
-- migration corrects the persisted value.
-- =============================================================================

UPDATE public.foods
  SET preparation_state = 'unknown'
WHERE category = 'fruit'
  AND preparation_state <> 'unknown';