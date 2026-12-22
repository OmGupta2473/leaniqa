/**
 * Phase 6.7 R2.3 — Food resolver V2 (fork of foodResolver.ts).
 *
 * Same layers, same memory contract, same oil overlay. Adds:
 *
 *   1. Preparation-word stripping (R2.0) in splitIntoItems.
 *   2. Portion lookup through food_portions (R2.1) in buildResolvedItem,
 *      replacing the v5 inline default-only path. Fixes katori.
 *   3. Ambiguity signal for ALL layers (R2.2), not just fuzzy/exact.
 *      Memory hits and alias hits are re-checked, closing the a04 gap.
 *   4. was_ambiguous and kb_confidence on every item and on the response.
 *   5. Memory write policy: reject any meal where any item is ambiguous.
 *
 * The v5 foodResolver.ts is intentionally untouched. Resolve-meal (v5)
 * continues to run the old resolver on staging.
 *
 * New ResolverDb methods required (implemented in resolve-meal-v2):
 *   - getFoodPortions(foodId: number): Promise<FoodPortionRow[]>
 *   - getAllAmbiguousTerms(): Promise<string[]>
 */

import { stripPreparationWords } from './prepStrip.ts';
import {
  lookupPortion,
  type FoodPortionRow,
  type PortionSource,
} from './portionLookup.ts';
import {
  itemHasAmbiguitySignal,
  shouldBlockMemoryWrite,
  makeAmbiguousTermSet,
  type AmbiguityCheckItem,
} from './ambiguitySignal.ts';
import {
  applyVariantDelta,
  pickVariant,
  type FoodVariantRow,
} from './foodVariants.ts';
import { isBasisSensitiveCategory } from './basisSensitiveCategories.ts';
import { DISH_OIL_DEFAULTS, inferDishType, isCookedIndianDishByName } from './oilDefaults.ts';

// =============================================================================
// Types
// =============================================================================

export interface ClarificationCandidate {
  food_id: number;
  display_name: string;
  canonical_name: string;
  category: string | null;
  grams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number;
  rank: number;
  is_default: boolean;
}

export interface UserSelection {
  input_term: string;
  food_id: number;
}

export interface FoodRow {
  id: number;
  source: string;
  source_id: string;
  source_rank: number;
  canonical_name: string;
  display_name: string;
  search_name: string;
  category: string | null;
  kcal_per_100g: number;
  protein_per_100g: number;
  fat_per_100g: number;
  carbs_per_100g: number;
  fiber_per_100g: number;
  default_portion_grams: number | null;
  default_portion_label: string | null;
  is_ambiguous: boolean;
  oil_included: boolean;
  oil_per_100g: number | null;
  provenance: string | null;
  review_status: string;
  /** Raw/cooked state — prod CHECK enum: {raw, cooked, boiled, steamed, fried,
   *  roasted, unknown}. May be null on legacy rows. */
  preparation_state?: string | null;
}

export interface AliasRow {
  alias: string;
  food_id: number;
  portion_grams: number | null;
  portion_unit: string | null;
  confidence: number;
}

export interface ScoredFood {
  food: FoodRow;
  similarity: number;
}

export interface ScoredAlias {
  alias: AliasRow;
  similarity: number;
}

export interface AmbiguousCandidate {
  food_id: number;
  rank: number;
}

export interface MealMemoryRow {
  user_id: string;
  normalized_text: string;
  items: ResolvedItem[];
  total_kcal: number;
  total_protein: number;
  total_fat: number;
  total_carbs: number;
  uses: number;
  last_used_at: string;
}

export interface PopularMealRow {
  normalized_text: string;
  items: ResolvedItem[];
  total_kcal: number;
  total_protein: number;
  total_fat: number;
  total_carbs: number;
  distinct_users: number;
  total_uses: number;
}

export interface MemoryWrite {
  items: ResolvedItem[];
  total_kcal: number;
  total_protein: number;
  total_fat: number;
  total_carbs: number;
}

export type MatchLayer =
  | 'memory'
  | 'popular'
  | 'exact'
  | 'alias'
  | 'local_search'
  | 'user_selection'
  | 'ambiguous'
  | 'oil_default';

export type ResolutionType = 'matched' | 'default_guess' | 'unknown';
export type WeightBasis = 'raw' | 'cooked' | 'finished' | 'unknown';
export type OilStatus = 'included' | 'excluded' | 'unknown';
export type QuantitySource =
  | 'user_provided'
  | 'portion_reference'
  | 'default_assumption'
  | 'ai_estimated';

export interface ResolvedItem {
  raw_text: string;
  input_term: string;
  food_id: number | null;
  canonical_name: string;
  category: string | null;
  quantity: number;
  unit: string | null;
  grams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number;
  weight_basis: WeightBasis;
  quantity_source: QuantitySource;
  confidence: number;
  layer: MatchLayer;
  resolution_type: ResolutionType;
  requires_confirmation: boolean;
  candidates?: ClarificationCandidate[];
  oil_included: boolean;
  oil_status: OilStatus;
  oil_review_needed: boolean;
  /** Phase 6.7 — true when this item was flagged ambiguous by any signal
   *  (layer, candidates, or input_term in food_ambiguous_terms). */
  was_ambiguous: boolean;
  /** Phase 6.7 — confidence in (food × portion). Distinct from
   *  `confidence` which is only about food match. */
  kb_confidence: number;
  /** 2026-11-22 — 'none' = user stated no basis; resolver chose one. */
  user_stated_state?: 'none' | 'raw' | 'cooked';
  /** 2026-11-22 — basis the resolver chose. Null when user stated it. */
  assumed_state?: WeightBasis | null;
  /** 2026-11-22 — user-facing explanation. Null = suppress message. */
  basis_assumption?: string | null;
  /** 2026-12-04 — variant applied to this item (e.g. 'with_oil', 'no_oil'). */
  variant_slug?: string | null;
  /** 2026-12-04 — human label for the applied variant. */
  variant_label?: string | null;
  /** 2026-12-04 — oil mass (g) implied by the variant (null if not applicable). */
  oil_grams?: number | null;
  /** 2026-12-04 — user-facing "Assumed: ..." string from the variant. */
  assumption_text?: string | null;
  /** Fix 5 — number of pieces the user stated alongside total grams. */
  piece_count?: number;
  /** Fix 5 — explicit per-piece weight in grams when user said "Xg each". */
  per_piece_grams?: number;
  /** Fix 5 — user-facing "Treated Xg as the total weight for about N pieces..." message. */
  piece_weight_assumption?: string | null;
}

export interface UnresolvedItem {
  raw_text: string;
  input_term: string;
  quantity: number;
  unit: string | null;
  range?: [number, number];
}

export interface ParsedItem {
  raw_text: string;
  quantity: number;
  unit: string | null;
  food_name: string;
  raw_food_name?: string;
  weight_basis_hint?: WeightBasis;
  range?: [number, number];
  /** Fix 5 — piece count stated by user (informational when grams is present). */
  piece_count?: number;
  /** Fix 5 — explicit per-piece weight in grams when user said "Xg each". */
  per_piece_grams?: number;
}

export interface ResolverInput {
  userId: string;
  rawText: string;
  normalizedText?: string;
  mealType: string;
  seededItems?: ParsedItem[];
  selections?: UserSelection[];
}

export interface ResolverResult {
  items: ResolvedItem[];
  unresolved_items: UnresolvedItem[];
  assumptions?: string[];
  totals: {
    kcal: number;
    protein: number;
    fat: number;
    carbs: number;
    fiber: number;
  };
  meal_confidence: number;
  needs_confirmation: boolean;
  layers_used: MatchLayer[];
  metadata: {
    resolution_ms: number;
    memory_hit: boolean;
    popular_hit: boolean;
  };
  /** Phase 6.7 — true if ANY item was ambiguous (regardless of layer). */
  was_ambiguous: boolean;
  /** Phase 6.7 — min(kb_confidence) across items. 0 for empty meals. */
  kb_confidence: number;
  /** 2026-12-04 — false for KB-only resolution; true when AI supplied
   *  food names for a second-pass re-resolve. Macros always come from
   *  the KB regardless of this flag. */
  ai_used: boolean;
}

export interface ResolverConfig {
  confidenceThreshold: number;
  memoryReadEnabled: boolean;
  memoryWriteEnabled: boolean;
  memoryWriteThreshold: number;
  fuzzySearchMinSimilarity: number;
  fuzzySearchLimit: number;
  maxItemsPerMeal: number;
  maxCandidatesPerItem: number;
}

export const DEFAULT_RESOLVER_CONFIG: ResolverConfig = {
  confidenceThreshold: 0.55,
  memoryReadEnabled: true,
  memoryWriteEnabled: true,
  memoryWriteThreshold: 0.75,
  fuzzySearchMinSimilarity: 0.4,
  fuzzySearchLimit: 5,
  maxItemsPerMeal: 20,
  maxCandidatesPerItem: 5,
};

export interface ResolverDb {
  getFoodByCanonicalName(canonicalName: string): Promise<FoodRow | null>;
  getFoodsByIds(ids: number[]): Promise<FoodRow[]>;
  getAliasByKey(alias: string): Promise<AliasRow | null>;
  /** Optional batch lookups. Callers fall back to sequential when absent. */
  getFoodsByCanonicalNames?(names: string[]): Promise<Map<string, FoodRow>>;
  getAliasesByKeys?(keys: string[]): Promise<Map<string, AliasRow>>;
  fuzzySearchAliases(term: string, limit: number, minSimilarity: number): Promise<ScoredAlias[]>;
  fuzzySearchFoods(term: string, limit: number, minSimilarity: number): Promise<ScoredFood[]>;
  getAmbiguousCandidates(term: string): Promise<AmbiguousCandidate[]>;
  getMemoryEntry(userId: string, normalizedText: string): Promise<MealMemoryRow | null>;
  upsertMemoryEntry(userId: string, normalizedText: string, entry: MemoryWrite): Promise<void>;
  getPopularMeal(normalizedText: string): Promise<PopularMealRow | null>;
  /** Phase 6.7 — NEW. Returns rows from the food_portions table. */
  getFoodPortions(foodId: number): Promise<FoodPortionRow[]>;
  /** Phase 6.7 — NEW. Returns all terms from food_ambiguous_terms. */
  getAllAmbiguousTerms(): Promise<string[]>;
  /** 2026-12-04 — optional. Returns variant rows for a food. Test fakes may
   *  omit; the resolver treats a missing implementation as "no variants". */
  getFoodVariants?(foodId: number): Promise<FoodVariantRow[]>;
}

// =============================================================================
// Normalization + parsing
// =============================================================================

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  half: 0.5, a: 1, an: 1,
};

const UNIT_ALT = '(glass|tbsp|tsp|scoop|spray|piece|slice|bowl|katori|cup|ml|g)\\b';

interface ModifierContext {
  clause: string;
  basis: WeightBasis | null;
  isDetached: boolean;
}

const WEIGHT_BASIS_MODIFIERS: Array<{ pattern: RegExp; basis: WeightBasis }> = [
  // dry/dried/uncooked are pre-cooking states just like raw. Without them,
  // "50g dry soya chunks" was resolved as a prepared dish (curry), which
  // includes oil/gravy and is a different KB entity.
  // "before cooking" and "pre-cooking" (2026-11-22) catch phrasings like
  // "100g chicken breast before cooking" or "pre-cooked 100g rice".
  { pattern: /\b(?:raw|dry|dried|uncooked|before\s+cooking|pre[- ]?cooking)\b/i, basis: 'raw' },
  {
    pattern: /\b(?:cooked|boiled|steamed|grilled|baked|roasted|pressure[- ]?cooked)\b/i,
    basis: 'cooked',
  },
  {
    pattern: /\b(?:fried|air[- ]?fr(?:y|ying|ied)|pan[- ]?fried|deep[- ]?fried|as[- ]?served|finished|weighed\s+after)\b/i,
    basis: 'finished',
  },
];

function extractModifierContext(originalText: string | undefined): ModifierContext[] {
  if (!originalText?.trim()) return [];

  return originalText
    .split(/[,;]|\band\b/gi)
    .filter((clause) => clause.trim().length > 0)
    .map((clause) => {
      const basis =
        WEIGHT_BASIS_MODIFIERS.find(({ pattern }) => pattern.test(clause))?.basis ?? null;
      const remainder = clause
        .replace(/\bweighed\s+after\b.*$/i, ' ')
        .replace(
          /\b(?:pressure[- ]?cooked|air[- ]?fr(?:y|ying|ied)|pan[- ]?fried|deep[- ]?fried|as[- ]?served|raw|cooked|boiled|steamed|grilled|baked|roasted|fried|finished|no\s+(?:added\s+)?oil|without\s+(?:added\s+)?oil|no\s+ghee|without\s+ghee|oil[- ]?free)\b/gi,
          ' ',
        )
        .replace(/\b\d+(?:\.\d+)?\s*(?:g|gm|gms|grams?|ml|mls)\b/gi, ' ')
        .replace(/\b(?:of|with|a|an|the|added|and)\b/gi, ' ')
        .replace(/[^a-z]+/gi, ' ')
        .trim();
      return { clause, basis, isDetached: remainder.length === 0 };
    });
}

function applyModifierContext(
  items: ParsedItem[],
  contexts: ModifierContext[],
): ParsedItem[] {
  const withDetached = contexts.reduce((acc, ctx) => {
    if (!ctx.isDetached) {
      acc.push({ ...ctx });
      return acc;
    }
    if (ctx.basis && acc.length > 0) {
      // Detached modifiers attach to the preceding food clause; multi-item input can make that ambiguous.
      acc[acc.length - 1] = { ...acc[acc.length - 1], basis: ctx.basis };
    }
    return acc;
  }, [] as ModifierContext[]);

  if (withDetached.length === items.length) {
    return items.map((item, index) => ({
      ...item,
      weight_basis_hint: withDetached[index].basis ?? item.weight_basis_hint,
    }));
  }

  // Mismatched clause/item counts: only apply an inline basis when it identifies one item uniquely.
  const inlineHints = new Map<number, WeightBasis>();
  for (const context of contexts.filter(({ isDetached, basis }) => !isDetached && basis)) {
    const normalizedClause = normalizeInput(context.clause);
    const matches = items
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => normalizedClause.includes(item.food_name));
    if (matches.length === 1 && context.basis) {
      inlineHints.set(matches[0].index, context.basis);
    }
  }

  return items.map((item, index) => ({
    ...item,
    weight_basis_hint: inlineHints.get(index) ?? item.weight_basis_hint,
  }));
}

// 2026-11-22 — Basis resolution. User-stated basis wins; otherwise use the
// matched entity's preparation_state (primary); else canonical-name keyword
// (legacy fallback); else 'cooked' (default — most logged foods are cooked
// or as-served). Never returns 'unknown' for a matched entity.
function inferWeightBasis(
  hint: WeightBasis | undefined,
  food: FoodRow,
): WeightBasis {
  if (hint === 'raw') return 'raw';
  if (hint === 'cooked' || hint === 'finished') return hint;

  const prepState = food.preparation_state;
  if (prepState === 'raw') return 'raw';
  if (
    prepState === 'cooked' ||
    prepState === 'fried' ||
    prepState === 'steamed' ||
    prepState === 'boiled' ||
    prepState === 'roasted'
  ) {
    return 'cooked';
  }

  const lower = (food.canonical_name ?? '').toLowerCase();
  if (/\b(?:raw|dry|uncooked)\b/.test(lower)) return 'raw';
  if (
    /\b(?:curry|masala|gravy|fried|tikka|fry|roast|biryani|pulao|korma|butter)\b/.test(lower)
  ) {
    return 'cooked';
  }

  return 'cooked';
}

interface BasisAssumptionResult {
  assumption: string | null;
  conflict: boolean;
}

// 2026-11-22 — Basis explanation. All 8 messages are verbatim from the
// task spec, straight quotes, no rewording. `conflict: true` triggers
// requires_confirmation + was_ambiguous on the item.
//
// Fixed 2026-11-22b: gating now uses the RESOLVED `weightBasis` + a
// basis-sensitive category set, instead of `isPrepared` (which was false
// for entities missing `preparation_state` — e.g. old test fixtures for
// 'rice' — causing "Assumed cooked weight" to be suppressed). This restores
// the correct 2-message output for mixed meals like
// "200g rice and 150g raw chicken breast".
function computeBasisAssumption(
  hint: WeightBasis | undefined,
  food: FoodRow,
  _foodName: string,
  rawFoodName: string | undefined,
  unit: string | null,
  weightBasis: WeightBasis,
  grams: number,
): BasisAssumptionResult {
  const canonicalLower = (food.canonical_name ?? '').toLowerCase();
  const displayName = food.display_name ?? food.canonical_name;
  const hasGrams = unit === 'g' || unit === 'ml';
  const userSaidRaw = hint === 'raw';
  const userSaidCooked = hint === 'cooked' || hint === 'finished';

  const prepState = food.preparation_state;
  const preparedStates = new Set(['cooked', 'fried', 'steamed', 'boiled', 'roasted']);
  const looksPrepared =
    /\b(?:curry|masala|gravy|fried|tikka|fry|roast|biryani|pulao|korma|butter)\b/.test(canonicalLower);
  const looksRaw = /\b(?:raw|dry|uncooked)\b/.test(canonicalLower);
  const isPrepared = (prepState != null && preparedStates.has(prepState)) || looksPrepared;
  const isRaw = prepState === 'raw' || looksRaw;

  // Raw vs cooked materially differs only for sensitive categories. The
  // allow-list lives in one constants file (`basisSensitiveCategories.ts`)
  // and matches prod `food_categories.slug` values. Fruit, raw vegetables,
  // dairy, beverages, bread/roti, snacks, sweets are excluded.
  const categoryIsSensitive = isBasisSensitiveCategory(food.category);

  // Non-sensitive categories (fruit, dairy, bread/roti, beverages, snacks,
  // sweets, raw_vegetable, oil) never emit basis messages and never raise
  // conflicts. "Raw papaya", "cooked milk", "raw roti" are silently accepted
  // — state does not materially affect macros.
  if (!categoryIsSensitive) {
    return { assumption: null, conflict: false };
  }

  // 1. Conflicts — user-stated basis contradicts the matched entity.
  if (userSaidRaw && isPrepared) {
    return {
      assumption: `You said 'raw' but ${displayName} is a cooked dish. Confirm cooked as-served weight, or type the raw ingredient name.`,
      conflict: true,
    };
  }
  if (userSaidCooked && isRaw) {
    return {
      assumption: `You said 'cooked' but ${displayName} is a raw ingredient. Confirm raw weight, or type the cooked dish name.`,
      conflict: true,
    };
  }

  // 2. Explicit raw (valid). Only for sensitive categories — "raw papaya"
  //    or "raw banana" on a fruit where raw/cooked doesn't affect macros
  //    is ignored silently, no message, no conflict.
  if (userSaidRaw) {
    if (!categoryIsSensitive) {
      return { assumption: null, conflict: false };
    }
    const rawThenCooked =
      rawFoodName != null &&
      /\b(?:cooked|boiled|steamed|grilled|fried|roasted|baked)\b/i.test(rawFoodName);
    if (rawThenCooked) {
      if (hasGrams) {
        return {
          assumption: `Raw weight before cooking used.`,
          conflict: false,
        };
      }
      // Correction #5 — include the assumed quantity in the message when the
      // UI cannot clearly show it (portion-reference/default items only show
      // "Food (default portion)" in the pending card, not grams).
      return {
        assumption: `Assumed ${Math.round(grams)}g ${food.canonical_name}. Raw weight before cooking used.`,
        conflict: false,
      };
    }
    if (/\bsoya\b/i.test(canonicalLower)) {
      return {
        assumption: `Dry/raw soya weight used. For cooked soya curry, log '1 bowl soya chunks curry'.`,
        conflict: false,
      };
    }
    return { assumption: `Using raw weight before cooking.`, conflict: false };
  }

  // 3. Explicit cooked (valid). Only for sensitive categories.
  if (userSaidCooked) {
    if (!categoryIsSensitive) {
      return { assumption: null, conflict: false };
    }
    return { assumption: `Cooked weight used.`, conflict: false };
  }

  // 4. No state, matched a prepared-dish entity by keyword → as-served.
  //    Emitted regardless of grams (the user named a dish, not a gram weight).
  //    Still gated by sensitive categories: "butter naan" (bread) stays silent.
  if (looksPrepared) {
    if (!categoryIsSensitive) {
      return { assumption: null, conflict: false };
    }
    return { assumption: `Cooked/as-served weight used.`, conflict: false };
  }

  // 5. No state, no grams, no dish keyword → no basis message. Portion-
  //    reference inputs (bowl/katori/cup/piece) already carry a well-known
  //    measure; a gram-based assumption would be noise.
  if (!hasGrams) {
    return { assumption: null, conflict: false };
  }

  // 6. No state, grams provided. Emit based on the RESOLVED basis +
  //    basis-sensitive category gate. The old `|| isPrepared` bypass let
  //    dairy/fruit/bread foods fire the cooked-basis message whenever
  //    preparation_state='cooked' (which R1.1 set for all categorized
  //    foods). Confirmed by meal_resolution_log: 200ml milk and 180g curd
  //    emitted the message. Dropped.
  if (weightBasis === 'cooked') {
    if (categoryIsSensitive) {
      return {
        assumption: `Assumed cooked weight (as served). If you weighed it before cooking, add 'raw'.`,
        conflict: false,
      };
    }
    return { assumption: null, conflict: false };
  }
  if (weightBasis === 'raw') {
    if (/\bsoya\b/i.test(canonicalLower)) {
      return {
        assumption: `Dry/raw soya weight used. For cooked soya curry, log '1 bowl soya chunks curry'.`,
        conflict: false,
      };
    }
    if (categoryIsSensitive) {
      // Fix 6 spec: unstated hint + raw entity → "Used raw-weight macros. Add 'cooked' for cooked-weight values."
      return {
        assumption: `Used raw-weight macros. Add 'cooked' for cooked-weight values.`,
        conflict: false,
      };
    }
    return { assumption: null, conflict: false };
  }
  return { assumption: null, conflict: false };
}

interface OilContext {
  userExcluded: boolean;
  userIncluded: boolean;
}

function extractOilContext(originalText: string | undefined): OilContext {
  if (!originalText?.trim()) {
    return { userExcluded: false, userIncluded: false };
  }
  // Two variants of "user included oil":
  //   1. "with oil" / "with added oil" / "add extra oil" / "extra ghee"
  //   2. "with 1 tbsp oil" / "with 2 tsp ghee" / "with 14g oil" — the
  //      quantity sits between "with" and the noun. Without (2),
  //      "Potato strips cooked 50g with 1 tbsp oil" was never flagged
  //      userIncluded, so downstream oil_review_needed never fired.
  return {
    userExcluded: /\b(?:no\s+(?:added\s+)?oil|without\s+(?:added\s+)?oil|no\s+ghee|without\s+ghee|oil[- ]?free)\b/i
      .test(originalText),
    userIncluded:
      /\b(?:with\s+(?:added\s+)?(?:oil|ghee)|add(?:ed)?\s+(?:extra\s+)?(?:oil|ghee)|extra\s+ghee)\b/i
        .test(originalText) ||
      /\bwith\s+\d+(?:\.\d+)?\s*(?:tbsp|tablespoons?|tsp|teaspoons?|g|grams?|ml)\s+(?:of\s+)?(?:oil|ghee)\b/i
        .test(originalText),
  };
}

function computeOilStatus(
  userCtx: OilContext,
  kbOilIncluded: boolean,
  foodName: string,
): { status: OilStatus; reviewNeeded: boolean; assumption: string | null } {
  if (userCtx.userExcluded) {
    if (userCtx.userIncluded) {
      return {
        status: 'excluded',
        reviewNeeded: true,
        assumption: 'Conflicting oil instructions; no oil takes precedence - verify oil content.',
      };
    }
    return kbOilIncluded
      ? {
        status: 'excluded',
        reviewNeeded: true,
        assumption: 'Dish profile includes oil; you specified no oil — verify fat.',
      }
      : { status: 'excluded', reviewNeeded: false, assumption: null };
  }
  if (userCtx.userIncluded) {
    return kbOilIncluded
      ? { status: 'included', reviewNeeded: false, assumption: null }
      : {
        status: 'included',
        reviewNeeded: true,
        assumption: 'KB shows no oil but you requested oil — verify fat.',
      };
  }
  return kbOilIncluded
    ? { status: 'included', reviewNeeded: false, assumption: null }
    : {
      status: 'unknown',
      reviewNeeded: false,
      assumption: `Oil content not specified for ${foodName}; verify if important.`,
    };
}

const OIL_RELEVANT_CATEGORIES = new Set([
  'bread',
  'dal',
  'grain',
  'legume',
  'meat',
  'nonveg',
  'paneer',
  'rice',
  'snack',
  'vegetable',
]);

const PLAIN_FOODS_WITHOUT_ADDED_OIL = new Set([
  'bread',
  'brown rice',
  'chicken breast',
  'dosa',
  'grilled chicken breast',
  'idli',
  'oats',
  'paneer',
  'plain dosa',
  'raw chicken breast',
  'rice',
  'roti',
  'chapati',
]);

function shouldKeepOilAssumption(
  assumption: string,
  category: string | null | undefined,
  canonicalName: string,
  oilContext: OilContext,
): boolean {
  if (!assumption.startsWith('Oil content not specified for ')) return true;
  if (oilContext.userExcluded || oilContext.userIncluded || !category) return false;

  return OIL_RELEVANT_CATEGORIES.has(category.toLowerCase().trim()) &&
    !PLAIN_FOODS_WITHOUT_ADDED_OIL.has(canonicalName.toLowerCase().trim());
}

const NON_FOOD_CONTEXT_PATTERNS = [
  /\b(?:weighed\s+after\s+(?:air[- ]?frying|cooking)|cooked\s+weight|weight\s+after\s+(?:air[-]?frying|cooking)|as\s+served|on\s+the\s+plate)\b/gi,
  /\b(?:no\s+(?:added\s+)?oil|without\s+(?:added\s+)?oil|no\s+ghee|without\s+ghee|oil[- ]?free)\b/gi,
];

// (Removed 2026-11-22: basis messages are computed per-item in
// buildResolvedItem, which is the only place with access to the matched
// entity's preparation_state.)

function stripNonFoodContextClauses(s: string): string {
  let out = s;
  for (const pattern of NON_FOOD_CONTEXT_PATTERNS) {
    out = out.replace(pattern, ' ');
  }
  return out
    .replace(/\s+and\s+and\s+/g, ' and ')
    .replace(/^\s*and\s+/g, '')
    .replace(/\s+and\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeInput(input: string): string {
  let s = input.toLowerCase().trim();
  s = s.replace(/(\d+)\s*\/\s*(\d+)/g, (match, n, d) => {
  const num = Number(n);
  const den = Number(d);
  if (!den) return match;
  return String(Number((num / den).toFixed(4)));
});
  s = s.replace(
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|a|an)\b/g,
    (w) => String(NUMBER_WORDS[w] ?? w),
  );
  s = s.replace(/[,+&]/g, ' and ');
  s = s.replace(/\s+with\s+/g, ' and ');
  s = stripNonFoodContextClauses(s);
  s = s.replace(/\s+and\s+and\s+/g, ' and ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*(g|gm|gms|grams?)\b/g, '$1g');
  s = s.replace(/(\d+(?:\.\d+)?)\s*(ml|mls|milliliters?)\b/g, '$1ml');
  s = s.replace(/(\d+(?:\.\d+)?)\s*(pieces?|pcs?)\b/g, '$1 piece');
  s = s.replace(/(\d+(?:\.\d+)?)\s*(slices?)\b/g, '$1 slice');
  s = s.replace(/(\d+(?:\.\d+)?)\s*(bowls?)\b/g, '$1 bowl');
  s = s.replace(/(\d+(?:\.\d+)?)\s*(katoris?)\b/g, '$1 katori');
  s = s.replace(/(\d+(?:\.\d+)?)\s*(cups?)\b/g, '$1 cup');
  s = s.replace(/(\d+(?:\.\d+)?)\s*(tbsp|tablespoons?)\b/g, '$1 tbsp');
  s = s.replace(/(\d+(?:\.\d+)?)\s*(tsp|teaspoons?)\b/g, '$1 tsp');
  s = s.replace(/(\d+(?:\.\d+)?)\s*(glasses?)\b/g, '$1 glass');
  s = s.replace(/(\d+)\s*x\s+(?=[a-z])/g, '$1 ');
  s = s.replace(/[^a-z0-9\s.\-]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

/**
 * Fix 5 — extract piece count, per-piece weight, and total weight hints
 * from a food name fragment. Returns the cleaned food name and metadata.
 */
function extractPieceMetadata(foodName: string): {
  cleaned: string;
  pieceCount: number | null;
  perPieceGrams: number | null;
  totalWeightGrams: number | null;
} {
  let cleaned = foodName;
  let pieceCount: number | null = null;
  let perPieceGrams: number | null = null;
  let totalWeightGrams: number | null = null;

  // "40g each", "40g per piece", "40g a piece", "40g apiece"
  const perPieceRe = /\b(\d+(?:\.\d+)?)\s*g\s+(?:each|per\s+piece|a\s+piece|apiece)\b/i;
  const m1 = cleaned.match(perPieceRe);
  if (m1) {
    perPieceGrams = Number(m1[1]);
    cleaned = cleaned.replace(m1[0], ' ');
  }

  // "around 6 small chicken pieces", "about 6 pieces", "(6 pieces)", "6 pcs"
  const pieceCountRe = /\(?\s*(?:around|about|approx(?:imately)?|roughly|~)?\s*(\d+)\s*(?:small|medium|large|tiny|big)?\s*(?:[a-z]+\s+)?(?:pieces?|pcs?)\s*\)?/i;
  const m2 = cleaned.match(pieceCountRe);
  if (m2) {
    pieceCount = Number(m2[1]);
    cleaned = cleaned.replace(m2[0], ' ');
  }

  // "(200g)" or "200g total"
  const totalRe = /\(?\s*(\d+(?:\.\d+)?)\s*g\s*(?:total)?\s*\)?/i;
  const m3 = cleaned.match(totalRe);
  if (m3) {
    totalWeightGrams = Number(m3[1]);
    cleaned = cleaned.replace(m3[0], ' ');
  }

  cleaned = cleaned
    .replace(/\b(?:around|about|approx(?:imately)?|roughly)\b/gi, ' ')
    .replace(/\b(?:per|a)\s+piece\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { cleaned, pieceCount, perPieceGrams, totalWeightGrams };
}

function splitIntoItems(normalized: string): ParsedItem[] {
  const parts = normalized.split(/\s+and\s+/).filter(Boolean);
  const items: ParsedItem[] = [];

  for (const part of parts) {
    const rangeMatch = part.match(
      new RegExp(
        `^(\\d+(?:\\.\\d+)?)\\s*-\\s*(\\d+(?:\\.\\d+)?)\\s*(?:${UNIT_ALT})?\\s*(?:of\\s+)?(.+)$`,
      ),
    );
    if (rangeMatch) {
      const lo = Number(rangeMatch[1]);
      const hi = Number(rangeMatch[2]);
      const foodRaw = rangeMatch[4].trim();
      const foodStripped = stripPreparationWords(foodRaw);
      items.push({
        raw_text: part.trim(),
        quantity: (lo + hi) / 2,
        unit: rangeMatch[3] ?? null,
        food_name: foodStripped.length > 0 ? foodStripped : foodRaw,
        raw_food_name: foodRaw,
        range: [lo, hi],
      });
      continue;
    }

    const m = part.match(
      new RegExp(
        `^(?:(\\d+(?:\\.\\d+)?)\\s*(?:${UNIT_ALT})?\\s*(?:of\\s+)?)?(.+)$`,
      ),
    );
    if (!m) continue;
    const qtyStr = m[1];
    const unit = m[2] ?? null;
    const foodRaw = m[3].trim();
    if (!foodRaw) continue;
    const foodStripped = stripPreparationWords(foodRaw);
    let quantity = qtyStr ? Number(qtyStr) : 1;
    let resolvedUnit: string | null = unit;
    let resolvedFood = foodStripped.length > 0 ? foodStripped : foodRaw;

    // Tail-quantity fallback: only when NO leading quantity was present.
    // e.g. "rohu fish raw 250g cooked" -> stripPrep -> "rohu fish 250g"
    //      -> qty=250, unit=g, food="rohu fish".
    // Applied to the *stripped* food so trailing "cooked"/"raw" don't hide the
    // quantity. Items with a leading qty ("2 chapati 100g") skip this entirely.
    if (!qtyStr) {
      const tail = resolvedFood.match(
        new RegExp(`^(.*?)\\s*(\\d+(?:\\.\\d+)?)\\s*(?:${UNIT_ALT})$`),
      );
      if (tail && tail[1].trim().length > 0) {
        resolvedFood = tail[1].trim();
        quantity = Number(tail[2]);
        resolvedUnit = tail[3];
      }
    }

    // Fix 5: piece count / per-piece / total weight extraction
    const pieceMeta = extractPieceMetadata(resolvedFood);
    let finalFood = pieceMeta.cleaned || resolvedFood;
    let finalQty = quantity;
    let finalUnit = resolvedUnit;
    let pieceCount: number | undefined = pieceMeta.pieceCount ?? undefined;
    let perPieceGrams: number | undefined = pieceMeta.perPieceGrams ?? undefined;

    // If food ends with "piece(s)" and no unit yet, infer unit=piece
    if (!finalUnit && /\bpieces?\s*$/i.test(finalFood) && qtyStr) {
      finalUnit = 'piece';
      finalFood = finalFood.replace(/\bpieces?\s*$/i, '').trim();
    }

    // Apply total-weight / per-piece overrides
    if (pieceMeta.totalWeightGrams != null) {
      finalQty = pieceMeta.totalWeightGrams;
      finalUnit = 'g';
    } else if (perPieceGrams != null) {
      if (finalUnit === 'piece' && qtyStr) {
        pieceCount = quantity;
        finalQty = quantity * perPieceGrams;
        finalUnit = 'g';
      } else if (pieceCount != null) {
        finalQty = pieceCount * perPieceGrams;
        finalUnit = 'g';
      }
    }

    items.push({
      raw_text: part.trim(),
      quantity: finalQty,
      unit: finalUnit,
      food_name: finalFood,
      raw_food_name: foodRaw,
      ...(pieceCount != null ? { piece_count: pieceCount } : {}),
      ...(perPieceGrams != null ? { per_piece_grams: perPieceGrams } : {}),
    });
  }

  return items;
}

// =============================================================================
// Grams resolution (R2.1 portion lookup, with alias-portion fallback)
// =============================================================================

interface GramsResolution {
  grams: number;
  source: PortionSource;
}

async function resolveToGrams(
  db: ResolverDb,
  quantity: number,
  unit: string | null,
  food: FoodRow,
  aliasPortion: { grams: number | null; unit: string | null } | null,
): Promise<GramsResolution | null> {
  // 1. Structured portion lookup (food_portions first, legacy fallback inside).
  const portResult = await lookupPortion(
    db,
    {
      id: food.id,
      default_portion_grams: food.default_portion_grams,
      default_portion_label: food.default_portion_label,
    },
    unit,
  );
  if (portResult !== null) {
    return {
      grams: quantity * portResult.grams,
      source: portResult.source,
    };
  }

  // 2. Alias portion fallback — only when the alias's unit matches the
  // requested unit, or when no unit was requested.
  if (aliasPortion?.grams != null) {
    if (aliasPortion.unit === unit || unit === null) {
      return {
        grams: quantity * aliasPortion.grams,
        source: 'legacy_default',
      };
    }
  }

  return null;
}

// =============================================================================
// Matching layers
// =============================================================================

async function tryExact(foodName: string, db: ResolverDb): Promise<{ food: FoodRow } | null> {
  const food = await db.getFoodByCanonicalName(foodName);
  return food ? { food } : null;
}

async function tryExactAny(
  names: string[],
  db: ResolverDb,
): Promise<{ food: FoodRow } | null> {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const name of names) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    unique.push(name);
  }
  if (unique.length === 0) return null;
  if (db.getFoodsByCanonicalNames) {
    const map = await db.getFoodsByCanonicalNames(unique);
    for (const name of unique) {
      const food = map.get(name);
      if (food) return { food };
    }
    return null;
  }
  for (const name of unique) {
    const food = await db.getFoodByCanonicalName(name);
    if (food) return { food };
  }
  return null;
}

// State-suffixed name candidates — tried in this order so a state-suffixed
// entry ("egg white cooked") wins over the base entity ("egg white") only
// when the user actually typed a state word AND the state entry exists.
function basisSuffixCandidates(
  foodName: string,
  basis: WeightBasis | null | undefined,
): string[] {
  if (!basis || basis === 'unknown') return [];
  // Skip if the food name already carries a state word — avoids "dry dry soya chunks".
  if (/\b(?:raw|dry|dried|uncooked|cooked|boiled|steamed|fried)\b/i.test(foodName)) {
    return [];
  }
  const words = basis === 'raw' ? ['raw', 'dry'] : basis === 'cooked' ? ['cooked'] : ['fried'];
  const out: string[] = [];
  for (const w of words) {
    out.push(`${w} ${foodName}`);
    out.push(`${foodName} ${w}`);
  }
  return out;
}

async function tryAlias(
  foodName: string,
  unit: string | null,
  db: ResolverDb,
): Promise<{
  food: FoodRow;
  aliasPortion: { grams: number | null; unit: string | null };
} | null> {
  const keys: string[] = [];
  if (unit) keys.push(`${unit} ${foodName}`);
  keys.push(foodName);

  for (const key of keys) {
    const alias = await db.getAliasByKey(key);
    if (!alias) continue;
    const foods = await db.getFoodsByIds([alias.food_id]);
    const food = foods[0];
    if (!food) continue;
    return {
      food,
      aliasPortion: { grams: alias.portion_grams, unit: alias.portion_unit },
    };
  }
  return null;
}

async function tryAliasAny(
  foodName: string,
  unit: string | null,
  basis: WeightBasis | null | undefined,
  db: ResolverDb,
): Promise<{
  food: FoodRow;
  aliasPortion: { grams: number | null; unit: string | null };
} | null> {
  // Priority order — basis-suffixed keys come first so state-specific aliases
  // win over the base entity. Without this, "raw soya chunks" (which strips
  // to food_name="soya chunks") would hit any "soya chunks" alias first —
  // often the prepared curry — before the state-specific "raw soya chunks".
  const keys: string[] = [];
  const stateInName = /\b(?:raw|dry|dried|uncooked|cooked|boiled|steamed|fried)\b/i.test(foodName);

  if (basis && basis !== 'unknown' && !stateInName) {
    const basisWord = basis === 'raw' ? 'raw' : basis === 'cooked' ? 'cooked' : 'fried';
    if (unit) keys.push(`${unit} ${basisWord} ${foodName}`);
    if (unit) keys.push(`${unit} ${foodName} ${basisWord}`);
    keys.push(`${basisWord} ${foodName}`);
    keys.push(`${foodName} ${basisWord}`);
    if (basis === 'raw') {
      if (unit) keys.push(`${unit} dry ${foodName}`);
      if (unit) keys.push(`${unit} ${foodName} dry`);
      keys.push(`dry ${foodName}`);
      keys.push(`${foodName} dry`);
    }
  }

  if (unit) keys.push(`${unit} ${foodName}`);
  keys.push(foodName);

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const key of keys) {
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(key);
  }
  if (unique.length === 0) return null;

  let aliasMap: Map<string, AliasRow> | null = null;
  if (db.getAliasesByKeys) {
    aliasMap = await db.getAliasesByKeys(unique);
  }
  for (const key of unique) {
    let alias: AliasRow | null;
    if (aliasMap) alias = aliasMap.get(key) ?? null;
    else alias = await db.getAliasByKey(key);
    if (!alias) continue;
    const foods = await db.getFoodsByIds([alias.food_id]);
    const food = foods[0];
    if (!food) continue;
    return {
      food,
      aliasPortion: { grams: alias.portion_grams, unit: alias.portion_unit },
    };
  }
  return null;
}

async function tryLocalSearch(
  foodName: string,
  db: ResolverDb,
  minSimilarity: number,
  limit: number,
): Promise<{ food: FoodRow; similarity: number } | null> {
  const aliasHits = await db.fuzzySearchAliases(foodName, limit, minSimilarity);
  if (aliasHits.length > 0) {
    const best = aliasHits[0];
    const foods = await db.getFoodsByIds([best.alias.food_id]);
    if (foods[0]) {
      return { food: foods[0], similarity: best.similarity };
    }
  }
  const foodHits = await db.fuzzySearchFoods(foodName, limit, minSimilarity);
  if (foodHits.length > 0) {
    return { food: foodHits[0].food, similarity: foodHits[0].similarity };
  }
  return null;
}

// =============================================================================
// Item construction
// =============================================================================

function portionFactor(source: PortionSource): number {
  switch (source) {
    case 'passthrough':
    case 'exact_unit':
      return 1.0;
    case 'default':
      return 0.95;
    case 'legacy_default':
      return 0.85;
    default:
      return 0.5;
  }
}

function mapPortionSourceToQuantitySource(source: PortionSource): QuantitySource {
  switch (source) {
    case 'passthrough':
      return 'user_provided';
    case 'exact_unit':
    case 'default':
      return 'portion_reference';
    case 'legacy_default':
      return 'default_assumption';
    default:
      return 'default_assumption';
  }
}

async function buildResolvedItem(
  parsed: ParsedItem,
  food: FoodRow,
  aliasPortion: { grams: number | null; unit: string | null } | null,
  layer: MatchLayer,
  baseConfidence: number,
  config: ResolverConfig,
  db: ResolverDb,
  oilContext: OilContext,
): Promise<ResolvedItem | null> {
  const resolution = await resolveToGrams(
    db,
    parsed.quantity,
    parsed.unit,
    food,
    aliasPortion,
  );
  if (resolution === null || resolution.grams <= 0) return null;

  const grams = resolution.grams;
  const rangePenalty = parsed.range ? 0.9 : 1.0;
  const confidence = Math.round(baseConfidence * rangePenalty * 100) / 100;
  const requiresConfirmation = confidence < config.confidenceThreshold;
  const kbConfidence = Math.round(confidence * portionFactor(resolution.source) * 100) / 100;
  const scale = grams / 100;
  const weightBasis = inferWeightBasis(parsed.weight_basis_hint, food);
  const oilStatus = computeOilStatus(oilContext, food.oil_included, parsed.food_name);

  const basisResult = computeBasisAssumption(
    parsed.weight_basis_hint,
    food,
    parsed.food_name,
    parsed.raw_food_name,
    parsed.unit,
    weightBasis,
    grams,
  );
  const stateMismatch = basisResult.conflict;

  // Fix 5: auto piece-count assumption (only when unit=g and per-piece was
  // not explicitly stated by the user).
  let pieceAssumption: string | null = null;
  if (
    parsed.piece_count != null &&
    parsed.piece_count > 1 &&
    parsed.unit === 'g' &&
    parsed.per_piece_grams == null
  ) {
    const impliedPerPiece = grams / parsed.piece_count;
    const roundedPerPiece = Math.round(impliedPerPiece);
    pieceAssumption = `Treated ${grams}g as the total weight for about ${parsed.piece_count} pieces (about ${roundedPerPiece}g each).`;
  }

  const userStatedState: 'none' | 'raw' | 'cooked' =
    parsed.weight_basis_hint === 'raw'
      ? 'raw'
      : parsed.weight_basis_hint === 'cooked' || parsed.weight_basis_hint === 'finished'
      ? 'cooked'
      : 'none';
  const assumedState = userStatedState === 'none' ? weightBasis : null;

  const effectiveConfidence = stateMismatch ? Math.min(confidence, 0.5) : confidence;
  const effectiveKbConfidence = stateMismatch ? Math.min(kbConfidence, 0.5) : kbConfidence;

  // 2026-12-04 — variant application (optional; skipped when db has no
  // getFoodVariants or the food has no variants).
  let variantSlug: string | null = null;
  let variantLabel: string | null = null;
  let variantOilGrams: number | null = null;
  let variantAssumption: string | null = null;
  let variantKcalDelta = 0;
  let variantProteinDelta = 0;
  let variantFatDelta = 0;
  let variantCarbsDelta = 0;
  let variantFiberDelta = 0;
  if (db.getFoodVariants) {
    try {
      const variants = await db.getFoodVariants(food.id);
      if (variants.length > 0) {
        // Requested slug comes from user oil context when unambiguous.
        let requestedSlug: string | null = null;
        if (oilContext.userExcluded) requestedSlug = 'no_oil';
        else if (oilContext.userIncluded) requestedSlug = 'with_oil';
        const chosen = pickVariant(variants, requestedSlug);
        if (chosen) {
          const applied = applyVariantDelta(chosen, grams);
          if (applied) {
            variantSlug = applied.variant_slug;
            variantLabel = applied.variant_label;
            variantOilGrams = applied.oil_grams;
            variantAssumption = applied.assumption_text;
            variantKcalDelta = applied.kcal_delta_applied;
            variantProteinDelta = applied.protein_delta_applied;
            variantFatDelta = applied.fat_delta_applied;
            variantCarbsDelta = applied.carbs_delta_applied;
            variantFiberDelta = applied.fiber_delta_applied;
          }
        }
      }
    } catch (err) {
      console.error(
        '[foodResolverV2] getFoodVariants failed:',
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  const finalKcal = Math.max(0, Math.round(food.kcal_per_100g * scale) + variantKcalDelta);
  const finalProtein = Math.max(0, Math.round(food.protein_per_100g * scale * 10) / 10 + variantProteinDelta);
  const finalFat = Math.max(0, Math.round(food.fat_per_100g * scale * 10) / 10 + variantFatDelta);
  const finalCarbs = Math.max(0, Math.round(food.carbs_per_100g * scale * 10) / 10 + variantCarbsDelta);
  const finalFiber = Math.max(0, Math.round(food.fiber_per_100g * scale * 10) / 10 + variantFiberDelta);

  return {
    raw_text: parsed.raw_text,
    input_term: parsed.food_name,
    food_id: food.id,
    canonical_name: food.canonical_name,
    category: food.category,
    quantity: parsed.quantity,
    unit: parsed.unit,
    grams: Math.round(grams),
    kcal: finalKcal,
    protein: Math.round(finalProtein * 10) / 10,
    fat: Math.round(finalFat * 10) / 10,
    carbs: Math.round(finalCarbs * 10) / 10,
    fiber: Math.round(finalFiber * 10) / 10,
    weight_basis: weightBasis,
    user_stated_state: userStatedState,
    assumed_state: assumedState,
    basis_assumption: basisResult.assumption,
    quantity_source: mapPortionSourceToQuantitySource(resolution.source),
    confidence: effectiveConfidence,
    layer,
    resolution_type: 'matched',
    requires_confirmation: requiresConfirmation || stateMismatch,
    oil_included: food.oil_included || variantOilGrams != null,
    oil_status: oilStatus.status,
    oil_review_needed: oilStatus.reviewNeeded,
    was_ambiguous: stateMismatch,
    kb_confidence: effectiveKbConfidence,
    variant_slug: variantSlug,
    variant_label: variantLabel,
    oil_grams: variantOilGrams,
    assumption_text: variantAssumption,
    piece_count: parsed.piece_count,
    per_piece_grams: parsed.per_piece_grams,
    piece_weight_assumption: pieceAssumption,
  };
}

async function resolveOneItem(
  parsed: ParsedItem,
  db: ResolverDb,
  config: ResolverConfig,
  oilContext: OilContext,
): Promise<ResolvedItem | null> {
  // Exact-match lookup order:
  //   1. raw_food_name (unmodified input, e.g. "raw soya chunks")
  //   2. state-suffixed variants of food_name ("raw soya chunks", "soya chunks raw")
  //   3. food_name (state-stripped, e.g. "soya chunks")
  const exact = await tryExactAny(
    [
      parsed.raw_food_name ?? '',
      ...basisSuffixCandidates(parsed.food_name, parsed.weight_basis_hint),
      parsed.food_name,
    ],
    db,
  );
  if (exact) {
    const resolved = await buildResolvedItem(
      parsed, exact.food, null, 'exact', 0.95, config, db, oilContext,
    );
    if (resolved) return resolved;
    // Unit unresolvable against the exact food (e.g. "5 spray oil" -> food
    // "oil" has no "spray" portion). Fall through so an alias ("spray oil")
    // that carries a spray portion can win.
  }

  const alias = await tryAliasAny(parsed.food_name, parsed.unit, parsed.weight_basis_hint, db);
  if (alias) {
    const conf = alias.aliasPortion.grams != null ? 0.9 : 0.8;
    return buildResolvedItem(
      parsed, alias.food, alias.aliasPortion, 'alias', conf, config, db, oilContext,
    );
  }

  const fuzzy = await tryLocalSearch(
    parsed.food_name, db, config.fuzzySearchMinSimilarity, config.fuzzySearchLimit,
  );
  if (fuzzy) {
    const conf = fuzzy.similarity >= 0.6 ? 0.75 : 0.5;
    return buildResolvedItem(parsed, fuzzy.food, null, 'local_search', conf, config, db, oilContext);
  }

  return null;
}

// =============================================================================
// Clarification candidates
// =============================================================================

function buildClarificationCandidate(
  food: FoodRow,
  grams: number,
  rank: number,
  isDefault: boolean,
): ClarificationCandidate {
  const scale = grams / 100;
  return {
    food_id: food.id,
    display_name: food.display_name,
    canonical_name: food.canonical_name,
    category: food.category,
    grams,
    kcal: Math.round(food.kcal_per_100g * scale),
    protein: Math.round(food.protein_per_100g * scale * 10) / 10,
    fat: Math.round(food.fat_per_100g * scale * 10) / 10,
    carbs: Math.round(food.carbs_per_100g * scale * 10) / 10,
    fiber: Math.round(food.fiber_per_100g * scale * 10) / 10,
    rank,
    is_default: isDefault,
  };
}

// =============================================================================
// Ambiguity overlay (Phase 6.7 broadened)
// =============================================================================

async function applyAmbiguityOverlay(
  items: ResolvedItem[],
  db: ResolverDb,
  config: ResolverConfig,
  ambiguousTerms: ReadonlySet<string>,
): Promise<ResolvedItem[]> {
  const out: ResolvedItem[] = [];

  for (const item of items) {
    // Post-selection: the user already made a choice for this meal.
    // Don't re-prompt for the same item in the same request.
    if (item.layer === 'user_selection') {
      out.push({ ...item, was_ambiguous: false });
      continue;
    }

const checkItem: AmbiguityCheckItem = {
  input_term: item.input_term,
  layer: item.layer,
  candidates: item.candidates ?? null,
  was_ambiguous: item.was_ambiguous,
};

    if (!itemHasAmbiguitySignal(checkItem, ambiguousTerms)) {
      out.push({ ...item, was_ambiguous: false });
      continue;
    }

    const candidates = await db.getAmbiguousCandidates(item.input_term);
    if (candidates.length < 2) {
      // 2026-11-22b — Do NOT flag when the resolver has nothing to
      // disambiguate. A term can be in food_ambiguous_terms with fewer than
      // 2 candidate rows (data drift, incomplete seeds, curated removals).
      // Forcing requires_confirmation on a single-result item is noise:
      // the user has no alternative to pick from.
      //
      // BUT (2026-11-22c): preserve state-mismatch conflicts flagged by
      // buildResolvedItem. Those items have was_ambiguous=true AND
      // requires_confirmation=true because the user said 'raw'/'cooked'
      // but the matched entity is the opposite basis — the user needs to
      // confirm or correct the basis, not disambiguate between candidates.
      // Overwriting was_ambiguous=false here silently auto-logged conflict
      // cases (T-BASIS-08/09, T-CONFIRM-01, T-PARSE-13).
      if (item.was_ambiguous === true) {
        out.push(item);
        continue;
      }
      out.push({ ...item, was_ambiguous: false });
      continue;
    }

    const curatedIds = candidates.map((c) => c.food_id);
    const extraIds: number[] = [];
    if (item.food_id != null && !curatedIds.includes(item.food_id)) {
      extraIds.push(item.food_id);
    }
    const allIds = [...curatedIds, ...extraIds];
    const foods = await db.getFoodsByIds(allIds);
    const byId = new Map(foods.map((f) => [f.id, f]));

    const ordered: ClarificationCandidate[] = [];
    const included = new Set<number>();

    if (item.food_id != null) {
      const ownFood = byId.get(item.food_id);
      if (ownFood) {
        ordered.push(buildClarificationCandidate(ownFood, item.grams, 0, true));
        included.add(ownFood.id);
      }
    }
    for (const c of candidates) {
      if (included.has(c.food_id)) continue;
      const food = byId.get(c.food_id);
      if (!food) continue;
      const isDefault = ordered.length === 0;
      ordered.push(buildClarificationCandidate(food, item.grams, ordered.length, isDefault));
      included.add(food.id);
    }
    const capped = ordered
      .slice(0, config.maxCandidatesPerItem)
      .map((c, i) => ({ ...c, rank: i }));

    out.push({
      ...item,
      layer: 'ambiguous',
      resolution_type: 'default_guess',
      requires_confirmation: true,
      confidence: Math.min(item.confidence, 0.5),
      kb_confidence: Math.min(item.kb_confidence, 0.5),
      was_ambiguous: true,
      candidates: capped,
    });
  }

  return out;
}

function applyOilOverlay(items: ResolvedItem[]): ResolvedItem[] {
  const hasOilItem = items.some((i) => i.category === 'oil');
  if (!hasOilItem) return items;
  return items.map((item) => {
    if (item.category === 'oil') return item;
    if (item.oil_included) {
      return { ...item, oil_review_needed: true };
    }
    return item;
  });
}

// =============================================================================
// User selections
// =============================================================================

async function applySelections(
  items: ResolvedItem[],
  selections: UserSelection[],
  db: ResolverDb,
): Promise<ResolvedItem[]> {
  if (selections.length === 0) return items;

  const selectionByTerm = new Map<string, UserSelection>();
  for (const s of selections) selectionByTerm.set(s.input_term, s);

  const wantedIds = Array.from(new Set(selections.map((s) => s.food_id)));
  const foods = await db.getFoodsByIds(wantedIds);
  const byId = new Map(foods.map((f) => [f.id, f]));

  const out: ResolvedItem[] = [];
  for (const item of items) {
    const selection = selectionByTerm.get(item.input_term);
    if (!selection) { out.push(item); continue; }
    const food = byId.get(selection.food_id);
    if (!food) { out.push(item); continue; }
    const scale = item.grams / 100;
    out.push({
      raw_text: item.raw_text,
      input_term: item.input_term,
      food_id: food.id,
      canonical_name: food.canonical_name,
      category: food.category,
      quantity: item.quantity,
      unit: item.unit,
      grams: item.grams,
      kcal: Math.round(food.kcal_per_100g * scale),
      protein: Math.round(food.protein_per_100g * scale * 10) / 10,
      fat: Math.round(food.fat_per_100g * scale * 10) / 10,
      carbs: Math.round(food.carbs_per_100g * scale * 10) / 10,
      fiber: Math.round(food.fiber_per_100g * scale * 10) / 10,
      weight_basis: item.weight_basis,
      user_stated_state: item.user_stated_state,
      assumed_state: item.assumed_state,
      basis_assumption: item.basis_assumption,
      quantity_source: item.quantity_source,
      confidence: 1.0,
      layer: 'user_selection',
      resolution_type: 'matched',
      requires_confirmation: false,
      candidates: undefined,
      oil_included: food.oil_included,
      oil_status: item.oil_status,
      oil_review_needed: item.oil_review_needed,
      was_ambiguous: false,
      kb_confidence: 1.0,
      // 2026-12-04 — preserve variant fields from the pre-selection item
      // (they are not recomputed on selection change).
      variant_slug: item.variant_slug,
      variant_label: item.variant_label,
      oil_grams: item.oil_grams,
      assumption_text: item.assumption_text,
      // Fix 5 — piece count metadata
      piece_count: item.piece_count,
      per_piece_grams: item.per_piece_grams,
      piece_weight_assumption: item.piece_weight_assumption,
    });
  }
  return out;
}

// =============================================================================
// Memory / popular (renamed layer to distinguish from post-selection)
// =============================================================================

interface RevalidatedCacheItems {
  items: ResolvedItem[];
  legacyOilTerms: Set<string>;
}

function modifierContextConflicts(cachedItems: ResolvedItem[], rawText: string): boolean {
  const currentItems = applyModifierContext(
    splitIntoItems(normalizeInput(rawText)),
    extractModifierContext(rawText),
  );
  return cachedItems.some((cached, index) => {
    const hint = currentItems[index]?.weight_basis_hint;
    // 2026-11-22 — Compare user-stated state, not resolved basis. Resolved
    // basis is now always 'cooked' or 'raw' (never 'unknown'), so comparing
    // weight_basis would falsely flag every unstated input as a conflict.
    const currentStated: 'none' | 'raw' | 'cooked' =
      hint === 'raw'
        ? 'raw'
        : hint === 'cooked' || hint === 'finished'
        ? 'cooked'
        : 'none';
    const cachedStated = cached.user_stated_state ?? 'none';
    return cachedStated !== currentStated;
  });
}

async function revalidateItems(
  cachedItems: ResolvedItem[],
  db: ResolverDb,
  config: ResolverConfig,
): Promise<RevalidatedCacheItems | null> {
  const refreshedItems = await Promise.all(cachedItems.map(async (item) => {
    if (
      item.weight_basis != null &&
      item.oil_status != null &&
      item.quantity_source != null &&
      // Force refresh of cache rows written before the new basis fields
      // existed, so they gain basis_assumption / user_stated_state.
      item.basis_assumption !== undefined
    ) {
      return null;
    }

    const parsed = applyModifierContext(
      splitIntoItems(normalizeInput(item.raw_text)).slice(0, 1),
      extractModifierContext(item.raw_text),
    )[0];
    if (!parsed) return null;

    return resolveOneItem(
      parsed,
      db,
      config,
      extractOilContext(item.raw_text),
    );
  }));

  const itemsToValidate = cachedItems.filter((_, index) => !refreshedItems[index]);
  const ids = itemsToValidate
    .map((i) => i.food_id)
    .filter((id): id is number => id != null);
  if (itemsToValidate.length > 0 && ids.length === 0) return null;

  const liveFoods = ids.length > 0 ? await db.getFoodsByIds(ids) : [];
  const byId = new Map(liveFoods.map((f) => [f.id, f]));

  for (let index = 0; index < cachedItems.length; index += 1) {
    if (refreshedItems[index]) continue;
    const item = cachedItems[index];
    if (item.food_id == null) return null;
    const live = byId.get(item.food_id);
    if (!live) return null;
    if (!macrosMatch(item, live)) return null;
  }

  const legacyOilTerms = new Set<string>();
  const items = cachedItems.map((item, index) => {
    const refreshed = refreshedItems[index];
    if (refreshed) return refreshed;

    if (!item.oil_status && item.fat !== 0) {
      legacyOilTerms.add(item.input_term);
    }
    const live = item.food_id != null ? byId.get(item.food_id) : null;
    if (!live || item.grams <= 0) {
      return {
        ...item,
        // Defensive defaults for legacy cache rows that predate 6.7.
        weight_basis: item.weight_basis ?? 'unknown',
        quantity_source: item.quantity_source ?? 'default_assumption',
        oil_status: item.oil_status ?? 'unknown',
        was_ambiguous: item.was_ambiguous ?? false,
        kb_confidence: item.kb_confidence ?? item.confidence,
      };
    }
    const scale = item.grams / 100;
    return {
      ...item,
      weight_basis: item.weight_basis ?? 'unknown',
      quantity_source: item.quantity_source ?? 'default_assumption',
      oil_status: item.oil_status ?? 'unknown',
      kcal: Math.round(live.kcal_per_100g * scale),
      protein: Math.round(live.protein_per_100g * scale * 10) / 10,
      fat: Math.round(live.fat_per_100g * scale * 10) / 10,
      carbs: Math.round(live.carbs_per_100g * scale * 10) / 10,
      fiber: Math.round(live.fiber_per_100g * scale * 10) / 10,
      was_ambiguous: item.was_ambiguous ?? false,
      kb_confidence: item.kb_confidence ?? item.confidence,
      // 2026-12-04 — pass through optional variant fields on cache reuse.
      variant_slug: item.variant_slug,
      variant_label: item.variant_label,
      oil_grams: item.oil_grams,
      assumption_text: item.assumption_text,
    };
  });
  return { items, legacyOilTerms };
}

function applyOilContext(
  items: ResolvedItem[],
  oilContext: OilContext,
  legacyOilTerms: ReadonlySet<string> = new Set(),
): { items: ResolvedItem[]; assumptions: string[] } {
  const assumptions: string[] = [];
  const updatedItems = items.map((item) => {
    const result = computeOilStatus(oilContext, item.oil_included, item.input_term);
    if (legacyOilTerms.has(item.input_term) && item.fat !== 0) {
      const legacyAssumption = `Oil content not specified for ${item.input_term}.`;
      if (shouldKeepOilAssumption(
        legacyAssumption,
        item.category,
        item.canonical_name,
        oilContext,
      )) {
        assumptions.push(legacyAssumption);
      }
      if (!oilContext.userExcluded && !oilContext.userIncluded) {
        return {
          ...item,
          oil_status: 'unknown',
          oil_review_needed: result.reviewNeeded,
        };
      }
    }
    if (
      result.assumption &&
      shouldKeepOilAssumption(
        result.assumption,
        item.category,
        item.canonical_name,
        oilContext,
      )
    ) {
      assumptions.push(result.assumption);
    }
    return {
      ...item,
      oil_status: result.status,
      oil_review_needed: result.reviewNeeded,
    };
  });
  return { items: updatedItems, assumptions };
}

function macrosMatch(cached: ResolvedItem, live: FoodRow): boolean {
  if (cached.grams <= 0) return false;
  const scale = cached.grams / 100;
  const expKcal = Math.round(live.kcal_per_100g * scale);
  const expP = Math.round(live.protein_per_100g * scale * 10) / 10;
  const expF = Math.round(live.fat_per_100g * scale * 10) / 10;
  const expC = Math.round(live.carbs_per_100g * scale * 10) / 10;
  const expFi = Math.round(live.fiber_per_100g * scale * 10) / 10;
  return (
    Math.abs(cached.kcal - expKcal) <= 1 &&
    Math.abs(cached.protein - expP) <= 0.2 &&
    Math.abs(cached.fat - expF) <= 0.2 &&
    Math.abs(cached.carbs - expC) <= 0.2 &&
    Math.abs(cached.fiber - expFi) <= 0.2
  );
}

async function tryMemory(
  userId: string,
  normalizedText: string,
  db: ResolverDb,
  config: ResolverConfig,
  rawText: string,
): Promise<RevalidatedCacheItems | null> {
  const entry = await db.getMemoryEntry(userId, normalizedText);
  if (!entry) return null;
  const revalidated = await revalidateItems(entry.items, db, config);
  if (!revalidated) return null;

  // Modifier clauses are stripped from the cache key, so compare cached basis
  // with the current raw input before accepting a memory hit.
  const hasConflict = modifierContextConflicts(revalidated.items, rawText);
  if (hasConflict) return null;

  // Rewrite layer to 'memory' so the ambiguity overlay re-checks these
  // items (Phase 6.7 — closes a04 gap).
  return {
    ...revalidated,
    items: revalidated.items.map((item) => ({
      ...item,
      layer: 'memory' as MatchLayer,
    })),
  };
}

async function tryPopular(
  normalizedText: string,
  db: ResolverDb,
  config: ResolverConfig,
): Promise<RevalidatedCacheItems | null> {
  const entry = await db.getPopularMeal(normalizedText);
  if (!entry) return null;
  const revalidated = await revalidateItems(entry.items, db, config);
  if (!revalidated) return null;
  return {
    ...revalidated,
    items: revalidated.items.map((item) => ({
      ...item,
      layer: 'popular' as MatchLayer,
    })),
  };
}

// =============================================================================
// Aggregation
// =============================================================================

function aggregate(items: ResolvedItem[]) {
  let kcal = 0, protein = 0, fat = 0, carbs = 0, fiber = 0;
  for (const i of items) {
    kcal += i.kcal;
    protein += i.protein;
    fat += i.fat;
    carbs += i.carbs;
    fiber += i.fiber;
  }
  return {
    kcal: Math.round(kcal),
    protein: Math.round(protein * 10) / 10,
    fat: Math.round(fat * 10) / 10,
    carbs: Math.round(carbs * 10) / 10,
    fiber: Math.round(fiber * 10) / 10,
  };
}

// =============================================================================
// Item pipeline
// =============================================================================

async function resolveItems(
  parsed: ParsedItem[],
  db: ResolverDb,
  config: ResolverConfig,
  layersUsed: Set<MatchLayer>,
  ambiguousTerms: ReadonlySet<string>,
  oilContext: OilContext,
  selections: UserSelection[] = [],
): Promise<{ items: ResolvedItem[]; unresolved: UnresolvedItem[]; oilAssumptions: string[] }> {
  const items: ResolvedItem[] = [];
  const unresolved: UnresolvedItem[] = [];
  const oilAssumptions: string[] = [];

  for (const p of parsed) {
    const resolved = await resolveOneItem(p, db, config, oilContext);
    if (resolved) {
      items.push(resolved);
      layersUsed.add(resolved.layer);
      const { assumption } = computeOilStatus(
        oilContext,
        resolved.oil_included,
        resolved.input_term,
      );
      if (
        assumption &&
        shouldKeepOilAssumption(
          assumption,
          resolved.category,
          resolved.canonical_name,
          oilContext,
        )
      ) {
        oilAssumptions.push(assumption);
      }
    } else {
      unresolved.push({
        raw_text: p.raw_text,
        input_term: p.food_name,
        quantity: p.quantity,
        unit: p.unit,
        range: p.range,
      });
    }
  }

  let currentItems = items;
  if (selections.length > 0) {
    currentItems = await applySelections(currentItems, selections, db);
    if (currentItems.some((i) => i.layer === 'user_selection')) {
      layersUsed.add('user_selection');
    }
  }

  const overlaid = await applyAmbiguityOverlay(currentItems, db, config, ambiguousTerms);
  if (overlaid.some((i) => i.layer === 'ambiguous')) layersUsed.add('ambiguous');

  const oiled = applyOilOverlay(overlaid);
  return { items: oiled, unresolved, oilAssumptions };
}

// =============================================================================
// Memory write eligibility
// =============================================================================

function isMemoryEligible(
  items: ResolvedItem[],
  unresolved: UnresolvedItem[],
  config: ResolverConfig,
  fromMemory: boolean,
  ambiguousTerms: ReadonlySet<string>,
): boolean {
  if (!config.memoryWriteEnabled) return false;
  if (fromMemory) return false;
  if (unresolved.length > 0) return false;
  if (items.length === 0) return false;

  for (const item of items) {
    if (item.requires_confirmation) return false;
    if (item.resolution_type !== 'matched') return false;
    if (item.confidence < config.memoryWriteThreshold) return false;
    if (item.oil_review_needed) return false;
    // Phase 6.7 — reject any ambiguous-originated item.
    if (
      shouldBlockMemoryWrite(
        {
          input_term: item.input_term,
          layer: item.layer,
          candidates: item.candidates ?? null,
          was_ambiguous: item.was_ambiguous,
        },
        ambiguousTerms,
      )
    ) {
      return false;
    }
  }
  return true;
}

// =============================================================================
// Main entry point
// =============================================================================

export async function resolve(
  input: ResolverInput,
  db: ResolverDb,
  config: ResolverConfig = DEFAULT_RESOLVER_CONFIG,
): Promise<ResolverResult> {
  const startMs = Date.now();
  const layersUsed = new Set<MatchLayer>();
  const modifierContexts = extractModifierContext(input.rawText);
  const oilContext = extractOilContext(input.rawText);

  const normalizedText = input.normalizedText ?? normalizeInput(input.rawText);

  // Fetch ambiguous terms once per request.
  const rawTerms = await db.getAllAmbiguousTerms();
  const ambiguousTerms = makeAmbiguousTermSet(rawTerms);

  // ---- Seeded path ------------------------------------------------------
  if (input.seededItems && input.seededItems.length > 0) {
    const seeded = applyModifierContext(
      input.seededItems.slice(0, config.maxItemsPerMeal),
      modifierContexts,
    );
    const { items, unresolved, oilAssumptions } = await resolveItems(
      seeded, db, config, layersUsed, ambiguousTerms, oilContext,
    );
    return finalize({
      items, unresolved, layersUsed, startMs, config, db,
      userId: input.userId, normalizedText, fromMemory: false, ambiguousTerms,
      rawText: input.rawText,
      additionalAssumptions: oilAssumptions,
      oilContext,
    });
  }

  // ---- Layer 1: memory --------------------------------------------------
  if (config.memoryReadEnabled) {
    const memoryHit = await tryMemory(input.userId, normalizedText, db, config, input.rawText);
    if (memoryHit) {
      layersUsed.add('memory');
      const oilAdjusted = applyOilContext(memoryHit.items, oilContext, memoryHit.legacyOilTerms);
      const overlaid = await applyAmbiguityOverlay(oilAdjusted.items, db, config, ambiguousTerms);
      if (overlaid.some((i) => i.layer === 'ambiguous')) layersUsed.add('ambiguous');
      const oiled = applyOilOverlay(overlaid);
      return finalize({
        items: oiled, unresolved: [], layersUsed, startMs, config, db,
        userId: input.userId, normalizedText, fromMemory: true, ambiguousTerms,
        rawText: input.rawText,
        additionalAssumptions: oilAdjusted.assumptions,
        oilContext,
      });
    }
  }

  // ---- Layer 2: popular cache -------------------------------------------
  const popularHit = await tryPopular(normalizedText, db, config);
  if (popularHit) {
    layersUsed.add('popular');
    const oilAdjusted = applyOilContext(popularHit.items, oilContext, popularHit.legacyOilTerms);
    const overlaid = await applyAmbiguityOverlay(oilAdjusted.items, db, config, ambiguousTerms);
    if (overlaid.some((i) => i.layer === 'ambiguous')) layersUsed.add('ambiguous');
    const oiled = applyOilOverlay(overlaid);
    return finalize({
      items: oiled, unresolved: [], layersUsed, startMs, config, db,
      userId: input.userId, normalizedText, fromMemory: false, ambiguousTerms,
      rawText: input.rawText,
      additionalAssumptions: oilAdjusted.assumptions,
      oilContext,
    });
  }

  // ---- Layers 3–5: per-item resolution ----------------------------------
  const parsed = applyModifierContext(
    splitIntoItems(normalizedText).slice(0, config.maxItemsPerMeal),
    modifierContexts,
  );
  const { items, unresolved, oilAssumptions } = await resolveItems(
    parsed, db, config, layersUsed, ambiguousTerms, oilContext, input.selections ?? [],
  );

  return finalize({
    items, unresolved, layersUsed, startMs, config, db,
    userId: input.userId, normalizedText, fromMemory: false, ambiguousTerms,
    rawText: input.rawText,
    additionalAssumptions: oilAssumptions,
    oilContext,
  });
}

// =============================================================================
// Finalize
// =============================================================================

interface FinalizeInput {
  items: ResolvedItem[];
  unresolved: UnresolvedItem[];
  layersUsed: Set<MatchLayer>;
  startMs: number;
  config: ResolverConfig;
  db: ResolverDb;
  userId: string;
  normalizedText: string;
  rawText: string;
  fromMemory: boolean;
  ambiguousTerms: ReadonlySet<string>;
  additionalAssumptions?: string[];
  /** Fix 6 — user oil statement context (drives oil default vs user statement). */
  oilContext: OilContext;
}

async function finalize(input: FinalizeInput): Promise<ResolverResult> {
  const resolvedItems = input.items.map((item) => ({
    ...item,
    weight_basis: item.weight_basis ?? 'unknown',
    quantity_source: item.quantity_source ?? 'default_assumption',
  }));
  const qualifierResult = applyTotalWeightQualifier(
    input.rawText,
    resolvedItems,
    input.unresolved,
  );
  const items = qualifierResult.items;

  // 2026-12-04 — piece-range sanity check. Fires only for items where
  // (a) the resolved unit is 'piece', (b) a food_portions row has explicit
  // piece_grams_min/max bounds, and (c) the derived per-piece weight
  // (grams / quantity) falls outside those bounds. Blocking a memory write
  // is intentional: an implausible piece weight means the user must confirm.
  const pieceRangeAssumptions: string[] = [];
  if (input.db.getFoodPortions) {
    const pieceTypedItems = items.filter(
      (it) => it.unit === 'piece' && it.quantity > 0 && it.food_id != null,
    );
    for (const item of pieceTypedItems) {
      try {
        const rows = await input.db.getFoodPortions(item.food_id as number);
        const pieceRow = rows.find((r) => r.unit === 'piece');
        if (
          pieceRow?.piece_grams_min != null &&
          pieceRow?.piece_grams_max != null
        ) {
          const derived = item.grams / item.quantity;
          if (
            derived < Number(pieceRow.piece_grams_min) ||
            derived > Number(pieceRow.piece_grams_max)
          ) {
            item.requires_confirmation = true;
            item.was_ambiguous = true;
            item.kb_confidence = Math.min(item.kb_confidence, 0.5);
            pieceRangeAssumptions.push(
              `${item.canonical_name}: per-piece weight of ${derived.toFixed(1)}g is outside the typical ` +
                `${pieceRow.piece_grams_min}–${pieceRow.piece_grams_max}g range — please confirm.`,
            );
          }
        }
      } catch {
        // Silent: piece-range check must not fail a resolve.
      }
    }

    // Fix 5: grams-typed items with piece_count — plausibility check.
    // Skipped when per_piece_grams was explicit (user gave exact per-piece weight).
    const gramTypedWithPieces = items.filter(
      (it) =>
        it.unit === 'g' &&
        it.piece_count != null &&
        it.piece_count > 0 &&
        it.per_piece_grams == null &&
        it.food_id != null,
    );
    for (const item of gramTypedWithPieces) {
      try {
        const rows = await input.db.getFoodPortions(item.food_id as number);
        const pieceRow = rows.find((r) => r.unit === 'piece');
        if (
          pieceRow?.piece_grams_min != null &&
          pieceRow?.piece_grams_max != null
        ) {
          const impliedPerPiece = item.grams / (item.piece_count as number);
          const minB = Number(pieceRow.piece_grams_min);
          const maxB = Number(pieceRow.piece_grams_max);
          if (impliedPerPiece < minB || impliedPerPiece > maxB) {
            item.requires_confirmation = true;
            item.was_ambiguous = true;
            item.kb_confidence = Math.min(item.kb_confidence, 0.5);
            pieceRangeAssumptions.push(
              `${item.canonical_name}: per-piece weight of ${impliedPerPiece.toFixed(1)}g is outside the typical ${minB}–${maxB}g range — please confirm.`,
            );
          }
        }
      } catch {
        // Silent: plausibility check must not fail a resolve.
      }
    }
  }


  // 2026-11-22 — basis_assumption is computed in buildResolvedItem (which
  // has the matched entity's preparation_state). Null = no message.
  const assumptions = items
    .map((item) => item.basis_assumption)
    .filter((a): a is string => typeof a === 'string' && a.length > 0);
  // 2026-12-04 — variant assumption_text (oil/no-oil/ghee) prepended when
  // present. Null for legacy items, so existing strings stay unchanged.
  for (const item of items) {
    if (item.assumption_text) assumptions.push(item.assumption_text);
    if (item.piece_weight_assumption) assumptions.push(item.piece_weight_assumption);
  }



  // Fix 6 — oil defaults: detect existing oil items / user oil statements.
  const hasOilItemInMeal = items.some(
    (i) => i.category === 'oil' || /\b(oil|ghee|butter)\b/i.test(i.canonical_name),
  );
  // Fix 6 — "user explicitly stated oil" must be based on the raw text,
  // not on item oil_status. oil_status='included' fires for any KB dish
  // with oil_included=true when the user said nothing, which used to block
  // the Fix 6 branch. oilContext is derived from the raw input in resolve().
  const userExplicitlySetOil = input.oilContext.userExcluded || input.oilContext.userIncluded;

  const oilAdditions: Array<{
    dishTypeName: string;
    oilPerServing: number;
    oilGrams: number;
    oilKcal: number;
    oilFat: number;
    sourceItemCanonical: string;
    sourceItemInputTerm: string;
  }> = [];

  if (!hasOilItemInMeal && !userExplicitlySetOil) {
    for (const item of items) {
      if (item.requires_confirmation) continue;
      if (item.category === 'oil') continue;
      if (item.oil_included) {
        // KB dish already includes oil — state assumption, no add.
        const dishType = inferDishType({ category: item.category, canonical_name: item.canonical_name });
        if (dishType || isCookedIndianDishByName(item.canonical_name)) {
          assumptions.push('Assumes oil included per standard recipe.');
        }
        continue;
      }
      const dishType = inferDishType({ category: item.category, canonical_name: item.canonical_name });
      if (!dishType) continue;
      const def = DISH_OIL_DEFAULTS[dishType];
      const oilGrams = (def.oil_per_serving_g / def.serving_grams) * item.grams;
      const roundedOilGrams = Math.round(oilGrams * 10) / 10;
      if (roundedOilGrams <= 0) continue;
      const oilKcal = Math.round(roundedOilGrams * 9);
      oilAdditions.push({
        dishTypeName: dishType,
        oilPerServing: def.oil_per_serving_g,
        oilGrams: roundedOilGrams,
        oilKcal,
        oilFat: roundedOilGrams,
        sourceItemCanonical: item.canonical_name,
        sourceItemInputTerm: item.input_term,
      });
    }
  }

  for (const add of oilAdditions) {
    items.push({
      raw_text: `(assumed oil for ${add.sourceItemCanonical})`,
      input_term: 'cooking oil',
      food_id: null,
      canonical_name: 'cooking oil',
      category: 'oil',
      quantity: add.oilGrams,
      unit: 'g',
      grams: Math.round(add.oilGrams),
      kcal: add.oilKcal,
      protein: 0,
      fat: add.oilFat,
      carbs: 0,
      fiber: 0,
      weight_basis: 'cooked',
      quantity_source: 'default_assumption',
      confidence: 0.8,
      layer: 'oil_default',
      resolution_type: 'default_guess',
      requires_confirmation: false,
      oil_included: true,
      oil_status: 'included',
      oil_review_needed: false,
      was_ambiguous: false,
      kb_confidence: 0.8,
    });
    assumptions.push(`Assuming about ${add.oilPerServing}g oil per serving.`);
  }

  const totals = aggregate(items);
  // Fix 6 follow-up — when Fix 6 added a default oil item for a food, the
  // "Oil content not specified" message from computeOilStatus is superseded
  // by the explicit "Assuming about Xg oil per serving." message. Suppress
  // the redundant unspecified message for the same food.
  const oilAddedInputTerms = new Set(
    oilAdditions.map((add) => add.sourceItemInputTerm),
  );
  const additionalAssumptions = (input.additionalAssumptions ?? []).filter((msg) => {
    if (!msg.startsWith('Oil content not specified for ')) return true;
    const match = msg.match(/^Oil content not specified for (.+?);/);
    if (!match) return true;
    return !oilAddedInputTerms.has(match[1]);
  });
  assumptions.push(...additionalAssumptions);
  assumptions.push(...pieceRangeAssumptions);
  if (qualifierResult.assumption) assumptions.push(qualifierResult.assumption);
  for (const item of items) {
    if (item.quantity_source === 'default_assumption') {
      assumptions.push(
        `Used a default portion size for ${item.input_term}; adjust if inaccurate.`,
      );
    }
  }
  const uniqueAssumptions = Array.from(new Set(assumptions));

  const meal_confidence =
    items.length > 0
      ? Math.min(...items.map((i) => i.confidence))
      : 0;

  const meal_kb_confidence =
    items.length > 0
      ? Math.min(...items.map((i) => i.kb_confidence))
      : 0;

  const needs_confirmation = items.some((i) => i.requires_confirmation);
  const was_ambiguous = items.some((i) => i.was_ambiguous === true);

  // Write memory with items stripped of oil_review_needed (defer oil overlay for response only).
  // This allows memory to be written even when oil_review_needed would block it.
  const itemsForMemory = items.map((item) => ({
    ...item,
    oil_review_needed: false,
  }));

  if (
    isMemoryEligible(
      itemsForMemory,
      input.unresolved,
      input.config,
      input.fromMemory,
      input.ambiguousTerms,
    )
  ) {
    try {
      await input.db.upsertMemoryEntry(input.userId, input.normalizedText, {
        items: itemsForMemory,
        total_kcal: totals.kcal,
        total_protein: totals.protein,
        total_fat: totals.fat,
        total_carbs: totals.carbs,
      });
    } catch (err) {
      console.error(
        '[foodResolverV2] memory write failed:',
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  // Apply oil overlay for the response (after memory write).
  const oiledItems = applyOilOverlay(items);

  return {
    items: oiledItems,
    unresolved_items: input.unresolved,
    ...(uniqueAssumptions.length > 0 ? { assumptions: uniqueAssumptions } : {}),
    totals,
    meal_confidence,
    needs_confirmation,
    layers_used: Array.from(input.layersUsed),
    metadata: {
      resolution_ms: Date.now() - input.startMs,
      memory_hit: input.layersUsed.has('memory'),
      popular_hit: input.layersUsed.has('popular'),
    },
    was_ambiguous,
    kb_confidence: meal_kb_confidence,
    ai_used: false,
  };
}

const QUALIFIER_TOKENS = new Set([
  'total',
  'each',
  'each one',
  'approximately',
  'approx',
  'half',
]);

function detectQualifierClauses(rawText: string): ReadonlySet<string> {
  const found = new Set<string>();
  for (const token of QUALIFIER_TOKENS) {
    const escapedToken = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escapedToken}\\b`, 'i').test(rawText)) {
      found.add(token);
    }
  }
  return found;
}

function applyTotalWeightQualifier(
  rawText: string,
  items: ResolvedItem[],
  unresolved: UnresolvedItem[],
): { items: ResolvedItem[]; assumption: string | null } {
  const qualifiers = detectQualifierClauses(rawText);
  if (qualifiers.has('each') || qualifiers.has('each one')) {
    // Fix 5: if user gave an explicit per-piece weight ("40g each"), the
    // conversion already used it; skip the misleading "default portions" note.
    const hasExplicitPerPiece = items.some((i) => i.per_piece_grams != null);
    if (hasExplicitPerPiece) {
      return { items, assumption: null };
    }
    return {
      items,
      assumption: 'Noted "each" instruction; used default portions for this meal.',
    };
  }
  if (qualifiers.has('total')) {
    const specified = rawText.match(/\b(\d+(?:\.\d+)?)\s*(?:g|grams?)\s*total\b/i);
    if (!specified || items.length === 0) return { items, assumption: null };
    const specifiedGrams = Number(specified[1]);
    const estimatedGrams = items.reduce((sum, item) => sum + item.grams, 0);
    const diff = Math.abs(specifiedGrams - estimatedGrams);
    if (diff <= 1) {
      return {
        items,
        assumption: `Total weight of ${specifiedGrams}g matches the estimated portion total.`,
      };
    }
    const item = items[0];
    const canScale =
      items.length === 1 &&
      unresolved.length === 1 &&
      unresolved[0].input_term.toLowerCase() === 'total' &&
      specifiedGrams > 0 &&
      item.quantity_source === 'portion_reference' &&
      // 2026-11-22 — weight_basis is now 'cooked' for implicit-cooked
      // entities (never 'unknown'). The original intent of this guard was
      // "don't rescale when user explicitly stated raw/cooked", which is
      // exactly what user_stated_state captures. Legacy cache rows without
      // user_stated_state fall back to 'none' (matches old 'unknown').
      (item.user_stated_state ?? 'none') === 'none' &&
      !item.oil_review_needed &&
      !item.was_ambiguous &&
      item.resolution_type === 'matched' &&
      item.grams > 0;
    if (canScale) {
      const factor = specifiedGrams / item.grams;
      const scaledItem: ResolvedItem = {
        ...item,
        grams: Math.round(specifiedGrams),
        kcal: Math.round(item.kcal * factor),
        protein: Math.round(item.protein * factor * 10) / 10,
        fat: Math.round(item.fat * factor * 10) / 10,
        carbs: Math.round(item.carbs * factor * 10) / 10,
        fiber: Math.round(item.fiber * factor * 10) / 10,
      };
      const portionDescription = item.raw_text.trim() || `${item.quantity} ${item.input_term}`;
      return {
        items: [scaledItem],
        assumption: `Scaled ${portionDescription} from ${item.grams}g (KB portion) to your stated ${specifiedGrams}g total.`,
      };
    }
    return {
      items,
      assumption: `You specified ${specifiedGrams}g total, but this estimate uses default portions totaling ${estimatedGrams}g. Tap Edit to adjust.`,
    };
  }
  if (qualifiers.has('approximately') || qualifiers.has('approx')) {
    return {
      items,
      assumption: 'Noted approximate quantity instruction; used default portions.',
    };
  }
  if (qualifiers.has('half')) {
    return {
      items,
      assumption: 'Noted half-portion instruction; used default portions.',
    };
  }
  return { items, assumption: null };
}
