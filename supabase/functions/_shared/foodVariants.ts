/**
 * Food variant math. Pure function; no DB, no network.
 *
 * A variant row carries macro DELTAS for ONE `portion_grams` of serving.
 * Applying a variant to a logged quantity of `grams`:
 *
 *   scale = grams / variant.portion_grams
 *   kcal_delta_applied = variant.kcal_delta * scale
 *   (same for protein/fat/carbs/fiber)
 *
 * The resolver adds these to the base food's per-100g result. The variant
 * never replaces base macros — it augments them.
 */

export interface FoodVariantRow {
  id: number;
  base_food_id: number;
  variant_slug: string;
  display_label: string;
  portion_grams: number;
  kcal_delta: number;
  protein_delta: number;
  fat_delta: number;
  carbs_delta: number;
  fiber_delta: number;
  oil_grams: number | null;
  assumption_text: string | null;
  is_default: boolean;
  review_status: string;
}

export interface AppliedVariant {
  variant_slug: string;
  variant_label: string;
  oil_grams: number | null;
  assumption_text: string | null;
  /** Deltas already scaled to the logged `grams`. */
  kcal_delta_applied: number;
  protein_delta_applied: number;
  fat_delta_applied: number;
  carbs_delta_applied: number;
  fiber_delta_applied: number;
}

/**
 * Scale a variant's deltas to a specific logged grams value.
 * Returns null when `grams <= 0` or `variant.portion_grams <= 0`
 * (defensive — bad seed data must not produce NaN).
 */
export function applyVariantDelta(
  variant: FoodVariantRow,
  grams: number,
): AppliedVariant | null {
  if (grams <= 0 || variant.portion_grams <= 0) return null;
  const scale = grams / variant.portion_grams;

  // Round to 1 decimal to match the resolver's per-item rounding convention.
  const r1 = (n: number) => Math.round(n * 10) / 10;

  return {
    variant_slug: variant.variant_slug,
    variant_label: variant.display_label,
    oil_grams: variant.oil_grams,
    assumption_text: variant.assumption_text,
    kcal_delta_applied: Math.round(variant.kcal_delta * scale),
    protein_delta_applied: r1(variant.protein_delta * scale),
    fat_delta_applied: r1(variant.fat_delta * scale),
    carbs_delta_applied: r1(variant.carbs_delta * scale),
    fiber_delta_applied: r1(variant.fiber_delta * scale),
  };
}

/**
 * Pick the variant to apply for a log. Priority:
 *   1. User explicitly asked for a specific slug (e.g. "no oil" → 'no_oil').
 *   2. The row with is_default = true.
 *   3. null — no variant to apply.
 */
export function pickVariant(
  rows: FoodVariantRow[],
  requestedSlug: string | null,
): FoodVariantRow | null {
  if (requestedSlug) {
    // Fix 6: user requested a specific variant (e.g. "no oil" → 'no_oil').
    // Do NOT fall back to is_default — that could give the user oil when
    // they said no oil. Return null so no variant delta is applied.
    return rows.find((r) => r.variant_slug === requestedSlug) ?? null;
  }
  return rows.find((r) => r.is_default) ?? null;
}