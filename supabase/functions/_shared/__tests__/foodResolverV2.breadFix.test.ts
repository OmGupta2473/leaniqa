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
    category: 'bread',
    kcal_per_100g: 265,
    protein_per_100g: 8.5,
    fat_per_100g: 3.2,
    carbs_per_100g: 49,
    fiber_per_100g: 2.7,
    default_portion_grams: 30,
    default_portion_label: '1 slice',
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
    for (const id of ids) {
      const f = this.foods.get(id);
      if (f) out.push(f);
    }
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

function addAlias(
  db: FakeDb,
  alias: string,
  foodId: number,
  grams: number | null,
  unit: string | null,
  confidence = 0.95,
) {
  db.aliases.set(alias, {
    alias,
    food_id: foodId,
    portion_grams: grams,
    portion_unit: unit,
    confidence,
  });
}

function setupDb(): FakeDb {
  const db = new FakeDb();

  // Existing (post-migration) bread entities
  db.foods.set(12, makeFood({
    id: 12,
    canonical_name: 'bread',
    display_name: 'Bread (white)',
    category: 'bread',
    kcal_per_100g: 265, protein_per_100g: 8.5,
    fat_per_100g: 3.2, carbs_per_100g: 49, fiber_per_100g: 2.7,
    default_portion_grams: 30, default_portion_label: '1 slice',
    review_status: 'verified',
  }));
  db.portions.set(12, [
    { unit: 'slice', grams: 30, is_default: true, confidence: 1 },
  ]);

  db.foods.set(13, makeFood({
    id: 13,
    canonical_name: 'brown bread',
    display_name: 'Bread (brown)',
    category: 'bread',
    kcal_per_100g: 254, protein_per_100g: 9.0,
    fat_per_100g: 3.4, carbs_per_100g: 46, fiber_per_100g: 6.0,
    default_portion_grams: 30, default_portion_label: '1 slice',
    review_status: 'provisional',
  }));
  db.portions.set(13, [
    { unit: 'slice', grams: 30, is_default: true, confidence: 1 },
  ]);

  // New entities (from migration)
  db.foods.set(900, makeFood({
    id: 900,
    canonical_name: 'whole-wheat bread',
    display_name: 'Bread, whole-wheat',
    category: 'bread',
    kcal_per_100g: 252, protein_per_100g: 12.5,
    fat_per_100g: 3.5, carbs_per_100g: 42.7, fiber_per_100g: 6.0,
    default_portion_grams: 30, default_portion_label: '1 slice',
    review_status: 'provisional',
  }));
  db.portions.set(900, [
    { unit: 'slice', grams: 30, is_default: true, confidence: 1 },
  ]);

  db.foods.set(901, makeFood({
    id: 901,
    canonical_name: 'multigrain bread',
    display_name: 'Bread, multigrain',
    category: 'bread',
    kcal_per_100g: 265, protein_per_100g: 11.4,
    fat_per_100g: 3.6, carbs_per_100g: 46.5, fiber_per_100g: 5.5,
    default_portion_grams: 30, default_portion_label: '1 slice',
    review_status: 'provisional',
  }));
  db.portions.set(901, [
    { unit: 'slice', grams: 30, is_default: true, confidence: 1 },
  ]);

  // Regression anchors — must not change
  db.foods.set(1, makeFood({
    id: 1, canonical_name: 'roti',
    display_name: 'Roti / Chapati',
    kcal_per_100g: 297, protein_per_100g: 11,
    fat_per_100g: 5, carbs_per_100g: 51, fiber_per_100g: 4.9,
    default_portion_grams: 40, default_portion_label: '1 piece',
  }));
  db.portions.set(1, [
    { unit: 'piece', grams: 40, is_default: true, confidence: 1 },
  ]);

  db.foods.set(2, makeFood({
    id: 2, canonical_name: 'paratha',
    display_name: 'Paratha (plain, ghee)',
    kcal_per_100g: 330, protein_per_100g: 6.4,
    fat_per_100g: 13, carbs_per_100g: 45.4, fiber_per_100g: 3.0,
    default_portion_grams: 60, default_portion_label: '1 piece',
    oil_included: true,
  }));
  db.portions.set(2, [
    { unit: 'piece', grams: 60, is_default: true, confidence: 1 },
  ]);

  db.foods.set(5, makeFood({
    id: 5, canonical_name: 'naan',
    display_name: 'Naan',
    kcal_per_100g: 310, protein_per_100g: 10.2,
    fat_per_100g: 5.7, carbs_per_100g: 55, fiber_per_100g: 2.0,
    default_portion_grams: 90, default_portion_label: '1 piece',
  }));
  db.portions.set(5, [
    { unit: 'piece', grams: 90, is_default: true, confidence: 1 },
  ]);

  // Aliases from the bread migration
  addAlias(db, 'white bread', 12, 30, 'slice');
  addAlias(db, 'bread slice', 12, 30, 'slice');
  addAlias(db, 'slice of bread', 12, 30, 'slice');
  addAlias(db, 'slices of bread', 12, 30, 'slice');
  addAlias(db, 'toast', 12, 30, 'slice');

  addAlias(db, 'whole wheat bread', 900, 30, 'slice');
  addAlias(db, 'wholewheat bread', 900, 30, 'slice');
  addAlias(db, 'wholemeal bread', 900, 30, 'slice');
  addAlias(db, 'ww bread', 900, 30, 'slice');
  addAlias(db, 'whole-wheat toast', 900, 30, 'slice');
  addAlias(db, 'whole wheat toast', 900, 30, 'slice');

  addAlias(db, 'multi grain bread', 901, 30, 'slice');
  addAlias(db, 'multi-grain bread', 901, 30, 'slice');
  addAlias(db, 'multigrain toast', 901, 30, 'slice');

  return db;
}

describe('foodResolverV2 — bread fix (Fix 3)', () => {
  it('bare "bread" resolves to white bread (id 12), not paratha', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'bread', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items).toHaveLength(1);
    expect(r.items[0].food_id).toBe(12);
    expect(r.items[0].canonical_name).toBe('bread');
    expect(r.items[0].grams).toBe(30);
    expect(r.items[0].kcal).toBe(80);
    expect(r.items[0].protein).toBe(2.6);
    expect(r.items[0].requires_confirmation).toBe(false);
  });

  it('"white bread" alias resolves to id 12', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'white bread', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(12);
    expect(r.items[0].grams).toBe(30);
    expect(r.items[0].layer).toBe('alias');
  });

  it('"bread slice" resolves to id 12, 30g', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'bread slice', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(12);
    expect(r.items[0].grams).toBe(30);
    expect(r.items[0].kcal).toBe(80);
  });

  it('"2 slices of bread" resolves to 60g of id 12', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '2 slices of bread', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(12);
    expect(r.items[0].grams).toBe(60);
    expect(r.items[0].kcal).toBe(159);
  });

  it('"toast" resolves to id 12 (white bread default)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'toast', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(12);
    expect(r.items[0].grams).toBe(30);
  });

  it('"whole-wheat bread" exact match to new entity', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'whole-wheat bread', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(900);
    expect(r.items[0].canonical_name).toBe('whole-wheat bread');
    expect(r.items[0].grams).toBe(30);
    expect(r.items[0].layer).toBe('exact');
  });

  it('"whole wheat bread" (space form) resolves via alias to id 900', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'whole wheat bread', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(900);
    expect(r.items[0].grams).toBe(30);
  });

  it('"multigrain bread" exact match to new entity', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'multigrain bread', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(901);
    expect(r.items[0].canonical_name).toBe('multigrain bread');
  });

  it('"brown bread" (existing id 13) still resolves unchanged', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'brown bread', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(13);
    expect(r.items[0].grams).toBe(30);
  });

  it('"paratha" unchanged (id 2, piece 60g)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'paratha', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(2);
    expect(r.items[0].grams).toBe(60);
  });

  it('"1 roti" unchanged (id 1, piece 40g)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 roti', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(1);
    expect(r.items[0].grams).toBe(40);
  });

  it('"naan" unchanged (id 5, piece 90g)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'naan', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(5);
    expect(r.items[0].grams).toBe(90);
  });

  it('"2 toast" resolves to 2×30g of id 12', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '2 toast', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(12);
    expect(r.items[0].grams).toBe(60);
  });

  it('"2 slices brown bread" resolves to 60g of id 13 via exact match on "brown bread"', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '2 slices brown bread', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(13);
    expect(r.items[0].grams).toBe(60);
  });
});