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
    category: 'dal',
    kcal_per_100g: 100,
    protein_per_100g: 10,
    fat_per_100g: 1,
    carbs_per_100g: 15,
    fiber_per_100g: 2,
    default_portion_grams: null,
    default_portion_label: null,
    is_ambiguous: false,
    oil_included: false,
    oil_per_100g: null,
    provenance: null,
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

function setupDb(): FakeDb {
  const db = new FakeDb();

  // Papaya — category fruit (non-sensitive), prepState cooked (data bug we
  // fix in the migration but must not emit basis message either way)
  db.foods.set(115, makeFood({
    id: 115, canonical_name: 'papaya', display_name: 'Papaya',
    category: 'fruit', preparation_state: 'cooked',
    kcal_per_100g: 43, protein_per_100g: 0.5, fat_per_100g: 0.3,
    carbs_per_100g: 11, fiber_per_100g: 1.7,
    default_portion_grams: 150, default_portion_label: '1 bowl',
  }));
  db.portions.set(115, [
    { unit: 'bowl', grams: 150, is_default: true, confidence: 1 },
  ]);

  // Milk — dairy (non-sensitive)
  db.foods.set(87, makeFood({
    id: 87, canonical_name: 'milk', display_name: 'Milk',
    category: 'dairy', preparation_state: 'cooked',
    kcal_per_100g: 65, protein_per_100g: 3.2, fat_per_100g: 3.7,
    carbs_per_100g: 4.7, fiber_per_100g: 0,
    default_portion_grams: 240, default_portion_label: '1 cup',
  }));

  // Curd — dairy (non-sensitive)
  db.foods.set(86, makeFood({
    id: 86, canonical_name: 'curd', display_name: 'Curd',
    category: 'dairy', preparation_state: 'cooked',
    kcal_per_100g: 60, protein_per_100g: 3.5, fat_per_100g: 3.3,
    carbs_per_100g: 4.7, fiber_per_100g: 0,
    default_portion_grams: 200, default_portion_label: '1 bowl',
  }));

  // Roti — bread (non-sensitive)
  db.foods.set(1, makeFood({
    id: 1, canonical_name: 'roti', display_name: 'Roti',
    category: 'bread', preparation_state: 'cooked',
    kcal_per_100g: 297, protein_per_100g: 11, fat_per_100g: 5,
    carbs_per_100g: 51, fiber_per_100g: 4.9,
    default_portion_grams: 40, default_portion_label: '1 piece',
  }));
  db.portions.set(1, [
    { unit: 'piece', grams: 40, is_default: true, confidence: 1 },
  ]);

  // Rice — sensitive
  db.foods.set(14, makeFood({
    id: 14, canonical_name: 'rice', display_name: 'Rice, cooked',
    category: 'rice', preparation_state: 'cooked',
    kcal_per_100g: 130, protein_per_100g: 2.7, fat_per_100g: 0.3,
    carbs_per_100g: 28, fiber_per_100g: 0.4,
    default_portion_grams: 150, default_portion_label: '1 bowl',
  }));

  // Raw rice — sensitive
  db.foods.set(15, makeFood({
    id: 15, canonical_name: 'raw rice', display_name: 'Rice, raw',
    category: 'rice', preparation_state: 'raw',
    kcal_per_100g: 365, protein_per_100g: 7, fat_per_100g: 0.7,
    carbs_per_100g: 80, fiber_per_100g: 1.3,
    default_portion_grams: 100, default_portion_label: '100g',
  }));

  // Raw chicken breast — sensitive
  db.foods.set(77, makeFood({
    id: 77, canonical_name: 'raw chicken breast', display_name: 'Chicken breast, raw',
    category: 'nonveg', preparation_state: 'raw',
    kcal_per_100g: 120, protein_per_100g: 22.5, fat_per_100g: 2.6,
    carbs_per_100g: 0, fiber_per_100g: 0,
    default_portion_grams: 100, default_portion_label: '100g',
  }));

  return db;
}

describe('foodResolverV2 — basis message category gate (Fix 2)', () => {
  it('papaya (bare): no basis message (fruit, non-sensitive)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'papaya', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(115);
    const basis = (r.assumptions ?? []).filter((a) =>
      a.includes('Assumed cooked weight') || a.includes('Raw weight') ||
      a.includes('Cooked weight') || a.includes('Using raw weight'),
    );
    expect(basis).toEqual([]);
  });

  it('100g papaya: no basis message (fruit, grams)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '100g papaya', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(115);
    expect(r.items[0].grams).toBe(100);
    const basis = (r.assumptions ?? []).filter((a) =>
      a.includes('Assumed cooked weight') || a.includes('Raw weight') ||
      a.includes('Cooked weight') || a.includes('Using raw weight'),
    );
    expect(basis).toEqual([]);
  });

  it('raw papaya: no basis message, no conflict', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '100g raw papaya', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].requires_confirmation).toBe(false);
    expect(r.items[0].was_ambiguous).toBe(false);
    const basis = (r.assumptions ?? []).filter((a) =>
      a.includes('Assumed cooked weight') || a.includes('Raw weight') ||
      a.includes('Cooked weight') || a.includes('Using raw weight'),
    );
    expect(basis).toEqual([]);
  });

  it('cooked papaya: no basis message, no conflict', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '100g cooked papaya', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].requires_confirmation).toBe(false);
    expect(r.items[0].was_ambiguous).toBe(false);
    const basis = (r.assumptions ?? []).filter((a) =>
      a.includes('Assumed cooked weight') || a.includes('Raw weight') ||
      a.includes('Cooked weight') || a.includes('Using raw weight'),
    );
    expect(basis).toEqual([]);
  });

  it('200ml milk: no basis message (dairy)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '200ml milk', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    const basis = (r.assumptions ?? []).filter((a) =>
      a.includes('Assumed cooked weight') || a.includes('Raw weight') ||
      a.includes('Cooked weight') || a.includes('Using raw weight'),
    );
    expect(basis).toEqual([]);
  });

  it('180g curd: no basis message (dairy)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '180g curd', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    const basis = (r.assumptions ?? []).filter((a) =>
      a.includes('Assumed cooked weight') || a.includes('Raw weight') ||
      a.includes('Cooked weight') || a.includes('Using raw weight'),
    );
    expect(basis).toEqual([]);
  });

  it('200g rice: cooked basis with "(as served)" spec string', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '200g rice', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.assumptions).toContain(
      "Assumed cooked weight (as served). If you weighed it before cooking, add 'raw'.",
    );
  });

  it('100g raw rice: raw basis with "Using raw weight before cooking." spec string', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '100g raw rice', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.assumptions).toContain('Using raw weight before cooking.');
  });

  it('100g raw chicken breast cooked: raw-then-cooked with "Raw weight before cooking used." spec string', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '100g raw chicken breast cooked', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(77);
    expect(r.assumptions).toContain('Raw weight before cooking used.');
    expect(r.assumptions).not.toContain('Using raw weight before cooking.');
    expect(r.assumptions).not.toContain(
      'Raw weight before cooking used. Example: 100g raw chicken breast cooked.',
    );
  });
});