-- =============================================================================
-- 20261205000000_food_variants.sql
--
-- Adds:
--   1. food_variants table — per-item oil/state variants with stored oil_grams
--      and editable assumption_text. Additive deltas to the base food's macro,
--      scaled by grams/portion_grams. One default per base_food_id.
--   2. food_portions.piece_grams_min / piece_grams_max — for per-piece weight
--      sanity bounds (e.g. apple 90-130 g).
--   3. Seven new food_categories slugs (fruit, raw_grain, raw_vegetable,
--      meat_fish, street_food, sweets, snack) + policy columns.
--
-- All additive. No renames, no drops. Existing tests and resolver flows are
-- unaffected because every new column and method is optional.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. food_variants
-- -----------------------------------------------------------------------------
-- Semantics:
--   A variant is a delta applied to the base food's per-100g macros for ONE
--   portion_grams of serving. Logging "1 katori dal with oil" applies
--   kcal_delta × (grams / portion_grams) to the base 100g calculation.
--   is_default marks the resolver's preferred variant when the user gives
--   no explicit oil/no-oil instruction.
-- -----------------------------------------------------------------------------

create table if not exists public.food_variants (
  id                 bigserial primary key,
  base_food_id       bigint not null references public.foods(id) on delete cascade,
  variant_slug       text not null check (variant_slug in (
                       'with_oil', 'no_oil', 'air_fried',
                       'with_ghee', 'with_tadka', 'plain',
                       'with_sugar', 'without_sugar',
                       'roasted', 'boiled', 'raw'
                     )),
  display_label      text not null,
  portion_grams      numeric(7,2) not null check (portion_grams > 0),
  kcal_delta         numeric(8,2) not null default 0,
  protein_delta      numeric(6,2) not null default 0,
  fat_delta          numeric(6,2) not null default 0,
  carbs_delta        numeric(6,2) not null default 0,
  fiber_delta        numeric(6,2) not null default 0,
  oil_grams          numeric(5,2),
  assumption_text    text,
  is_default         boolean not null default false,
  source             text,
  review_status      text not null default 'provisional'
                       check (review_status in ('verified', 'provisional', 'rejected')),
  review_reason      text,
  created_at         timestamptz not null default now(),
  unique (base_food_id, variant_slug)
);

create index if not exists idx_food_variants_base
  on public.food_variants(base_food_id);
create index if not exists idx_food_variants_default
  on public.food_variants(base_food_id) where is_default = true;

comment on table public.food_variants is
  'Per-food variant deltas (oil vs no-oil, ghee vs plain, sugar vs none).
   Assumption_text is the user-facing "Assumed: ..." string.
   Macros for a log = base_per100g * (grams/100) + (delta * grams / portion_grams).';

-- -----------------------------------------------------------------------------
-- 2. food_portions.piece_grams_min / max
-- -----------------------------------------------------------------------------
-- Only meaningful when unit='piece'. NULL = no bound enforcement (legacy rows
-- unaffected). Enforced in the resolver's finalize(), not in SQL.
-- -----------------------------------------------------------------------------

alter table public.food_portions
  add column if not exists piece_grams_min numeric(7,2),
  add column if not exists piece_grams_max numeric(7,2);

comment on column public.food_portions.piece_grams_min is
  'Minimum plausible per-piece weight. Resolver flags ambiguity when derived
   per-piece weight (grams / quantity) falls below this.';
comment on column public.food_portions.piece_grams_max is
  'Maximum plausible per-piece weight. Resolver flags ambiguity when derived
   per-piece weight (grams / quantity) exceeds this.';

-- -----------------------------------------------------------------------------
-- 3. food_categories — new slugs + policy columns
-- -----------------------------------------------------------------------------
-- default_state: category-appropriate state. NULL = no state concept (fruit,
-- sweets). 'raw' / 'cooked' for categories where state matters.
-- default_quantity_value/unit: what the resolver uses when user gives none.
-- never_show_state: TRUE for fruit (no raw/cooked concept in UI).
-- assumption_template: {quantity} {unit} {name} interpolation tokens.
-- -----------------------------------------------------------------------------

alter table public.food_categories
  add column if not exists default_state           text,
  add column if not exists default_quantity_value  numeric,
  add column if not exists default_quantity_unit   text,
  add column if not exists default_variant_slug    text,
  add column if not exists never_show_state        boolean not null default false,
  add column if not exists assumption_template     text;

insert into public.food_categories
  (slug, display_name, sort_order, default_state, default_quantity_value,
   default_quantity_unit, default_variant_slug, never_show_state,
   assumption_template)
values
  ('raw_grain',     'Cereals and grains (raw)',  5,  'raw',    50,  'g',      null,          false, 'Assumed: {quantity} g raw'),
  ('rice',          'Rice and grain dishes',     20, 'cooked', 1,   'katori', 'with_oil',    false, 'Assumed: cooked, {quantity} katori'),
  ('roti',          'Rotis and breads',          30, 'cooked', 1,   'piece',  'plain',       false, 'Assumed: cooked, {quantity} piece'),
  ('dal',           'Dals and legumes',          10, 'cooked', 1,   'katori', 'with_tadka',  false, 'Assumed: cooked, {quantity} katori'),
  ('sabzi',         'Sabzi and cooked vegetables', 40, 'cooked', 1, 'katori', 'with_oil',    false, 'Assumed: cooked, {quantity} katori'),
  ('raw_vegetable', 'Raw vegetables and salad',  45, 'raw',    1,   'serving','plain',       false, 'Assumed: raw, {quantity} serving'),
  ('fruit',         'Fruits',                    55, null,     1,   'piece',  null,          true,  'Assumed: {quantity} {unit}'),
  ('egg',           'Eggs',                      80, 'cooked', 1,   'piece',  'plain',       false, 'Assumed: cooked, {quantity} piece'),
  ('meat_fish',     'Meat, fish, poultry',       85, 'cooked', 100, 'g',      'plain',       false, 'Assumed: {quantity} g'),
  ('dairy',         'Dairy and alternatives',    90, null,     1,   'glass',  null,          false, 'Assumed: {quantity} {unit}'),
  ('street_food',   'Street food',              150, 'cooked', 1,   'plate',  'with_oil',    false, 'Assumed: cooked, {quantity} {unit}'),
  ('sweets',        'Sweets',                   160, null,     1,   'piece',  null,          false, 'Assumed: {quantity} piece'),
  ('snack',         'Snacks, nuts, seeds',      170, null,     1,   'handful',null,          false, 'Assumed: {quantity} {unit}'),
  ('oil',           'Fats, oils, basics',       200, null,     1,   'tsp',    null,          false, 'Assumed: {quantity} {unit}'),
  ('beverage',      'Beverages',                210, null,     1,   'cup',    null,          false, 'Assumed: {quantity} {unit}')
on conflict (slug) do nothing;

-- Update the 12 pre-existing rows to carry policy for the categories that
-- already existed but were seeded in a prior migration.
update public.food_categories set
  default_state = 'cooked',
  default_quantity_value = 1,
  default_quantity_unit = 'katori',
  default_variant_slug = 'with_tadka',
  assumption_template = 'Assumed: cooked, {quantity} katori'
where slug = 'dal' and assumption_template is null;

update public.food_categories set
  default_state = 'cooked',
  default_quantity_value = 1,
  default_quantity_unit = 'katori',
  default_variant_slug = 'with_oil',
  assumption_template = 'Assumed: cooked, {quantity} katori'
where slug = 'rice' and assumption_template is null;

update public.food_categories set
  default_state = 'cooked',
  default_quantity_value = 1,
  default_quantity_unit = 'piece',
  default_variant_slug = 'plain',
  assumption_template = 'Assumed: cooked, {quantity} piece'
where slug = 'roti' and assumption_template is null;

update public.food_categories set
  default_state = 'cooked',
  default_quantity_value = 1,
  default_quantity_unit = 'katori',
  default_variant_slug = 'with_oil',
  assumption_template = 'Assumed: cooked, {quantity} katori'
where slug = 'sabzi' and assumption_template is null;

update public.food_categories set
  default_state = 'cooked',
  default_quantity_value = 1,
  default_quantity_unit = 'piece',
  assumption_template = 'Assumed: cooked, {quantity} piece'
where slug = 'egg' and assumption_template is null;

-- -----------------------------------------------------------------------------
-- 4. RLS
-- -----------------------------------------------------------------------------
alter table public.food_variants enable row level security;

drop policy if exists "food_variants readable by authenticated" on public.food_variants;
create policy "food_variants readable by authenticated"
  on public.food_variants for select to authenticated using (true);

drop policy if exists "food_variants readable by anon" on public.food_variants;
create policy "food_variants readable by anon"
  on public.food_variants for select to anon using (true);

grant select on public.food_variants to authenticated;
grant select on public.food_variants to anon;
grant all on public.food_variants to service_role;

-- -----------------------------------------------------------------------------
-- Rollback (reference only)
-- -----------------------------------------------------------------------------
-- alter table public.food_categories
--   drop column if exists default_state,
--   drop column if exists default_quantity_value,
--   drop column if exists default_quantity_unit,
--   drop column if exists default_variant_slug,
--   drop column if exists never_show_state,
--   drop column if exists assumption_template;
-- alter table public.food_portions
--   drop column if exists piece_grams_min,
--   drop column if exists piece_grams_max;
-- drop table if exists public.food_variants;
-- delete from public.food_categories where slug in
--   ('raw_grain','raw_vegetable','fruit','meat_fish','street_food','sweets','snack','beverage');