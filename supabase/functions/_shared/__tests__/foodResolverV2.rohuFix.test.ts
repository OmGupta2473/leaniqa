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
    kcal_per_100g: 100,
    protein_per_100g: 10,
    fat_per_100g: 2,
    carbs_per_100g: 0,
    fiber_per_100g: 0,
    default_portion_grams: 100,
    default_portion_label: '100g',
    is_ambiguous: false,
    oil_included: false,
    oil_per_100g: null,
    provenance: 'published_reference',
    review_status: 'verified',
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
    for (const id of ids) { const f = this.foods.get(id); if (f) out.push(f); }
    return out;
  }
  async getAliasByKey(alias: string): Promise<AliasRow | null> {
    return this.aliases.get(alias) ?? null;
  }
  async fuzzySearchAliases(): Promise<ScoredAlias[]> { return []; }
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

function addAlias(db: FakeDb, alias: string, foodId: number, confidence = 0.95) {
  db.aliases.set(alias, { alias, food_id: foodId, portion_grams: null, portion_unit: null, confidence });
}

function setupDb(): FakeDb {
  const db = new FakeDb();

  // Raw rohu fish (364)
  db.foods.set(364, makeFood({
    id: 364, canonical_name: 'raw rohu fish',
    display_name: 'Rohu Fish (raw)', category: 'nonveg',
    kcal_per_100g: 97, protein_per_100g: 17, fat_per_100g: 2,
    preparation_state: 'raw',
  }));
  // Cooked rohu fish (new id in real DB; using 903 here)
  db.foods.set(903, makeFood({
    id: 903, canonical_name: 'cooked rohu fish',
    display_name: 'Rohu fish, cooked (steamed)', category: 'nonveg',
    kcal_per_100g: 121, protein_per_100g: 21.3, fat_per_100g: 2.5,
    preparation_state: 'cooked',
  }));

  // Pre-migration aliases on raw entity
  addAlias(db, 'raw rohu', 364);
  addAlias(db, 'raw rohu fish', 364);
  // Post-migration: bare aliases moved to cooked
  addAlias(db, 'rohu', 903);
  addAlias(db, 'rohu fish', 903);
  addAlias(db, 'cooked rohu fish', 903);
  addAlias(db, 'rohu fish cooked', 903);
  addAlias(db, 'cooked rohu', 903);
  addAlias(db, 'rohu curry', 903);
  addAlias(db, 'rohu fish curry', 903);
  addAlias(db, 'uncooked rohu', 364);
  addAlias(db, 'rohu raw', 364);

  return db;
}

describe('foodResolverV2 — rohu fix (Fix 6)', () => {
  it('"cooked rohu fish" → cooked entity (id 903), no conflict', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'cooked rohu fish', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items).toHaveLength(1);
    expect(r.items[0].food_id).toBe(903);
    expect(r.items[0].canonical_name).toBe('cooked rohu fish');
    expect(r.items[0].weight_basis).toBe('cooked');
    expect(r.items[0].requires_confirmation).toBe(false);
    expect(r.items[0].was_ambiguous).toBe(false);
  });

  it('"200g cooked rohu fish" → id 903, 200g, ~242 kcal', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '200g cooked rohu fish', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(903);
    expect(r.items[0].grams).toBe(200);
    expect(r.items[0].kcal).toBe(242);
    expect(r.items[0].protein).toBe(42.6);
  });

  it('"rohu fish" (unstated) → cooked entity per spec "use cooked if exists"', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'rohu fish', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(903);
    expect(r.items[0].canonical_name).toBe('cooked rohu fish');
    expect(r.items[0].weight_basis).toBe('cooked');
  });

  it('"raw rohu fish" → raw entity (id 364)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'raw rohu fish', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(364);
    expect(r.items[0].canonical_name).toBe('raw rohu fish');
    expect(r.items[0].weight_basis).toBe('raw');
  });

  it('"raw rohu" → raw entity (id 364)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'raw rohu', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(364);
  });

  it('"uncooked rohu" → raw entity via new alias', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'uncooked rohu', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(364);
    expect(r.items[0].weight_basis).toBe('raw');
  });

  it('"100g raw rohu fish" → raw, no conflict, raw basis message', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '100g raw rohu fish', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(364);
    expect(r.items[0].requires_confirmation).toBe(false);
    expect(r.items[0].was_ambiguous).toBe(false);
    // Step 2 message: user stated raw, entity raw → "Using raw weight before cooking."
    expect(r.assumptions).toContain('Using raw weight before cooking.');
  });
});