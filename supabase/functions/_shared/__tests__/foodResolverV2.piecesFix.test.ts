import { describe, it, expect } from 'vitest';
import {
  resolve,
  DEFAULT_RESOLVER_CONFIG,
  type ResolverDb,
  type ResolverConfig,
  type FoodRow,
  type AliasRow,
  type AmbiguousCandidate,
  type ScoredAlias,
  type ScoredFood,
  type MealMemoryRow,
  type PopularMealRow,
  type MemoryWrite,
} from '../foodResolverV2';
import type { FoodPortionRow } from '../portionLookup';

const TEST_USER = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

function makeFood(
  overrides: Partial<FoodRow> & { id: number; canonical_name: string },
): FoodRow {
  return {
    source: 'curated',
    source_id: `curated:${overrides.canonical_name}`,
    source_rank: 0,
    display_name: overrides.canonical_name,
    search_name: overrides.canonical_name,
    category: 'nonveg',
    kcal_per_100g: 140,
    protein_per_100g: 14,
    fat_per_100g: 8,
    carbs_per_100g: 3,
    fiber_per_100g: 0.5,
    default_portion_grams: 150,
    default_portion_label: '1 bowl',
    is_ambiguous: false,
    oil_included: true,
    oil_per_100g: null,
    provenance: 'recipe_calculated',
    review_status: 'provisional',
    ...overrides,
  };
}

class FakeDb implements ResolverDb {
  foods = new Map<number, FoodRow>();
  aliases = new Map<string, AliasRow>();
  portions = new Map<number, FoodPortionRow[]>();

  async getFoodByCanonicalName(name: string): Promise<FoodRow | null> {
    for (const f of this.foods.values()) {
      if (f.canonical_name === name) return f;
    }
    return null;
  }
  async getFoodsByIds(ids: number[]): Promise<FoodRow[]> {
    const out: FoodRow[] = [];
    for (const id of ids) {
      const f = this.foods.get(id);
      if (f) out.push(f);
    }
    return out;
  }
  async getAliasByKey(alias: string): Promise<AliasRow | null> {
    return this.aliases.get(alias) ?? null;
  }
  async fuzzySearchAliases(term: string): Promise<ScoredAlias[]> {
    // Simple: match "chicken curry" or "chicken curry *" patterns
    if (/chicken curry/i.test(term)) {
      return [{
        alias: { alias: 'chicken curry', food_id: 71, portion_grams: null, portion_unit: null, confidence: 0.9 },
        similarity: 0.75,
      }];
    }
    return [];
  }
  async fuzzySearchFoods(): Promise<ScoredFood[]> { return []; }
  async getAmbiguousCandidates(): Promise<AmbiguousCandidate[]> { return []; }
  async getMemoryEntry(): Promise<MealMemoryRow | null> { return null; }
  async upsertMemoryEntry(_u: string, _n: string, _e: MemoryWrite): Promise<void> {}
  async getPopularMeal(): Promise<PopularMealRow | null> { return null; }
  async getFoodPortions(foodId: number): Promise<FoodPortionRow[]> {
    return this.portions.get(foodId) ?? [];
  }
  async getAllAmbiguousTerms(): Promise<string[]> { return []; }
}

const TEST_CONFIG: ResolverConfig = {
  ...DEFAULT_RESOLVER_CONFIG,
  memoryReadEnabled: false,
  memoryWriteEnabled: false,
};

function setupDb(): FakeDb {
  const db = new FakeDb();

  db.foods.set(71, makeFood({
    id: 71,
    canonical_name: 'chicken curry',
    display_name: 'Chicken Curry',
    category: 'nonveg',
    kcal_per_100g: 140, protein_per_100g: 14,
    fat_per_100g: 8, carbs_per_100g: 3, fiber_per_100g: 0.5,
    default_portion_grams: 150, default_portion_label: '1 bowl',
    oil_included: true,
    preparation_state: 'cooked',
    review_status: 'provisional',
  }));
  db.portions.set(71, [
    { unit: 'bowl', grams: 150, is_default: true, confidence: 1 },
    { unit: 'katori', grams: 100, is_default: false, confidence: 1 },
    { unit: 'piece', grams: 33, is_default: false, confidence: 1, piece_grams_min: 25, piece_grams_max: 100 },
  ]);

  return db;
}

describe('foodResolverV2 — pieces fix (Fix 5)', () => {
  it('"200g chicken curry around 6 small chicken pieces" → 200g total, piece assumption, no flag', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '200g chicken curry around 6 small chicken pieces', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items).toHaveLength(1);
    expect(r.items[0].food_id).toBe(71);
    expect(r.items[0].grams).toBe(200);
    expect(r.items[0].kcal).toBe(280);
    expect(r.items[0].protein).toBe(28);
    expect(r.items[0].requires_confirmation).toBe(false);
    expect(r.items[0].was_ambiguous).toBe(false);
    expect(r.assumptions).toContain(
      'Treated 200g as the total weight for about 6 pieces (about 33g each).',
    );
  });

  it('"about 6 pieces (200g) chicken curry" → 200g total, piece assumption', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'about 6 pieces (200g) chicken curry', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(71);
    expect(r.items[0].grams).toBe(200);
    expect(r.assumptions).toContain(
      'Treated 200g as the total weight for about 6 pieces (about 33g each).',
    );
  });

  it('"6 pieces of 40g each chicken curry" → 240g total, no misleading "each" note', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '6 pieces of 40g each chicken curry', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(71);
    expect(r.items[0].grams).toBe(240);
    expect(r.items[0].kcal).toBe(336);
    expect(r.items[0].requires_confirmation).toBe(false);
    // No "Noted each instruction" or "Treated..." messages — user was explicit
    expect(r.assumptions?.some((a) => a.includes('Noted "each" instruction'))).toBe(false);
    expect(r.assumptions?.some((a) => a.includes('Treated'))).toBe(false);
  });

  it('"200g chicken curry 1 piece" → 200g, plausibility flag (200g/piece > 100g max)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '200g chicken curry 1 piece', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].grams).toBe(200);
    expect(r.items[0].requires_confirmation).toBe(true);
    expect(r.items[0].was_ambiguous).toBe(true);
    expect(r.assumptions?.some((a) => a.includes('outside the typical'))).toBe(true);
    expect(r.assumptions?.some((a) => a.includes('200.0g'))).toBe(true);
  });

  it('"200g chicken curry 10 pieces" → 200g, plausibility flag (20g/piece < 25g min)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '200g chicken curry 10 pieces', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].grams).toBe(200);
    expect(r.items[0].requires_confirmation).toBe(true);
    expect(r.assumptions?.some((a) => a.includes('outside the typical'))).toBe(true);
    expect(r.assumptions?.some((a) => a.includes('20.0g'))).toBe(true);
  });

  it('"6 pieces chicken curry" → 198g (6 × 33g piece portion), no flag', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '6 pieces chicken curry', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(71);
    expect(r.items[0].grams).toBe(198);
    expect(r.items[0].kcal).toBe(277);
    expect(r.items[0].requires_confirmation).toBe(false);
  });

  it('"40g per piece chicken curry" → 40g, no piece assumption (single piece, explicit per-piece)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '40g per piece chicken curry', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(71);
    expect(r.items[0].grams).toBe(40);
    // No "Treated" assumption — user gave explicit per-piece without a count
    expect(r.assumptions?.some((a) => a.includes('Treated'))).toBe(false);
  });

  it('"200g chicken curry 6 pieces" → 200g, piece assumption', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '200g chicken curry 6 pieces', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].grams).toBe(200);
    expect(r.assumptions).toContain(
      'Treated 200g as the total weight for about 6 pieces (about 33g each).',
    );
  });
});