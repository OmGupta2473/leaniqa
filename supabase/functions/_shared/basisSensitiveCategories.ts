/**
 * Categories where raw-vs-cooked materially changes macros. Basis
 * assumptions (cooked/raw weight) are emitted only for these. Categories
 * not listed here resolve silently — fruit, dairy, bread/roti, snacks,
 * sweets, raw vegetables, beverages.
 *
 * Slugs match `food_categories.slug` and `foods.category` in prod.
 * `grain`, `vegetable`, `meat`, `nonveg` are legacy/test slugs kept for
 * backward compatibility with existing seeded rows and tests.
 */
export const BASIS_SENSITIVE_CATEGORIES: ReadonlySet<string> = new Set([
  // rice and grains
  'rice', 'raw_grain', 'grain',
  // dal and legumes
  'dal', 'legume',
  // cooked vegetables (sabzi)
  'sabzi', 'vegetable', 'curry',
  // paneer
  'paneer',
  // non-veg / fish
  'chicken', 'nonveg', 'meat_fish', 'meat',
  // cooked street food
  'street_food',
]);

export function isBasisSensitiveCategory(
  category: string | null | undefined,
): boolean {
  if (!category) return false;
  return BASIS_SENSITIVE_CATEGORIES.has(category.toLowerCase().trim());
}