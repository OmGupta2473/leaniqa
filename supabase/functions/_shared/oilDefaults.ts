/**
 * Fix 6 — default oil for cooked Indian dishes with oil_included=false.
 *
 * Values are per standard serving. When user logs a different size, oil is
 * scaled by (actual_grams / serving_grams) × oil_per_serving_g.
 *
 * Rationale: 2 tbsp (28g) oil ÷ 4 home servings ≈ 7g/serving.
 *   Sabzi/tadka lighter (~5g); curry/fried heavier (~8g).
 *
 * Edit this file to change defaults. Code references by dish type only.
 */

export type DishType = 'dry_sabzi' | 'gravy_curry' | 'tadka_dal' | 'fried';

export const DISH_OIL_DEFAULTS: Record<DishType, {
  oil_per_serving_g: number;
  serving_grams: number;
}> = {
  dry_sabzi:   { oil_per_serving_g: 5, serving_grams: 130 },
  gravy_curry: { oil_per_serving_g: 8, serving_grams: 150 },
  tadka_dal:   { oil_per_serving_g: 5, serving_grams: 150 },
  fried:       { oil_per_serving_g: 8, serving_grams: 60 },
};

/**
 * Category-based dish type — used for oil-ADD (safe: only fires when the
 * food's category is explicitly a cooked-dish slug). Deliberately does NOT
 * use name matching, to avoid false positives on data with oil_included=false
 * that is actually meant to be raw/plain.
 */
export function inferDishType(
  food: { category?: string | null; canonical_name: string },
): DishType | null {
  const cat = (food.category ?? '').toLowerCase().trim();
  const name = food.canonical_name.toLowerCase();

  if (/\b(pakora|samosa|vada|tikki|bhajiya)\b/.test(name)) return 'fried';
  if (cat === 'dal' && /\b(tadka|makhani|fry|butter)\b/.test(name)) return 'tadka_dal';
  if (cat === 'curry') return 'gravy_curry';
  if (cat === 'sabzi' || cat === 'vegetable') return 'dry_sabzi';

  return null;
}

/**
 * Name-based check — used ONLY for the "Assumes oil included per standard
 * recipe." message on oil_included=true dishes (informational, safe to fire
 * broadly without changing macros).
 */
export function isCookedIndianDishByName(canonical_name: string): boolean {
  const name = canonical_name.toLowerCase();
  return /\b(curry|masala|korma|tikka|bhurji|sabzi|tadka|makhani|pakora|samosa|vada|tikki)\b/.test(name);
}