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
    category: 'egg',
    kcal_per_100g: 155,
    protein_per_100g: 13,
    fat_per_100g: 11,
    carbs_per_100g: 1.1,
    fiber_per_100g: 0,
    default_portion_grams: 50,
    default_portion_label: '1 piece',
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

function addAlias(db: FakeDb, alias: string, foodId: number, grams: number | null = null, unit: string | null = null, confidence = 0.95) {
  db.aliases.set(alias, { alias, food_id: foodId, portion_grams: grams, portion_unit: unit, confidence });
}

function setupDb(): FakeDb {
  const db = new FakeDb();

  // id 83 — egg, display "Egg (whole, boiled)", 155/13/11/1.1, piece 50g
  db.foods.set(83, makeFood({
    id: 83,
    canonical_name: 'egg',
    display_name: 'Egg (whole, boiled)',
    category: 'egg',
    kcal_per_100g: 155, protein_per_100g: 13,
    fat_per_100g: 11, carbs_per_100g: 1.1, fiber_per_100g: 0,
    default_portion_grams: 50, default_portion_label: '1 piece',
    preparation_state: 'cooked',
    review_status: 'verified',
  }));
  db.portions.set(83, [
    { unit: 'piece', grams: 50, is_default: true, confidence: 1 },
    { unit: 'katori', grams: 100, is_default: false, confidence: 1 },
  ]);

  // id 716 — egg white boiled, 52/10.9/0.2/0.7, piece 33g
  db.foods.set(716, makeFood({
    id: 716,
    canonical_name: 'egg white boiled',
    display_name: 'Egg white, boiled',
    category: 'egg',
    kcal_per_100g: 52, protein_per_100g: 10.9,
    fat_per_100g: 0.2, carbs_per_100g: 0.7, fiber_per_100g: 0,
    default_portion_grams: 33, default_portion_label: 'large white',
    preparation_state: 'boiled',
    review_status: 'provisional',
  }));
  db.portions.set(716, [
    { unit: 'piece', grams: 33, is_default: true, confidence: 1 },
  ]);

  // id 902 — egg yolk (from migration)
  db.foods.set(902, makeFood({
    id: 902,
    canonical_name: 'egg yolk',
    display_name: 'Egg yolk',
    category: 'egg',
    kcal_per_100g: 322, protein_per_100g: 15.9,
    fat_per_100g: 26.5, carbs_per_100g: 3.6, fiber_per_100g: 0,
    default_portion_grams: 17, default_portion_label: '1 yolk',
    preparation_state: 'raw',
    review_status: 'provisional',
  }));
  db.portions.set(902, [
    { unit: 'piece', grams: 17, is_default: true, confidence: 1 },
  ]);

  // ---- existing aliases (from prod paste) ----
  addAlias(db, 'boiled egg', 83);
  addAlias(db, 'eggs', 83);

  addAlias(db, 'egg white', 716);
  addAlias(db, 'egg whites', 716);
  addAlias(db, 'white egg', 716);
  addAlias(db, 'white eggs', 716);
  addAlias(db, 'boiled egg white', 716);
  addAlias(db, 'boiled egg whites', 716);
  addAlias(db, 'boiled white eggs', 716);
  addAlias(db, 'egg white boiled', 716);
  addAlias(db, 'egg white cooked', 716);
  addAlias(db, 'egg whites boiled', 716);
  addAlias(db, 'cooked egg white', 716);

  // ---- new aliases (from migration) ----
  addAlias(db, 'whole egg', 83);
  addAlias(db, 'whole eggs', 83);
  addAlias(db, 'boiled eggs', 83);
  addAlias(db, 'whole boiled egg', 83);
  addAlias(db, 'whole boiled eggs', 83);
  addAlias(db, 'egg whole', 83);
  addAlias(db, 'eggs whole', 83);

  addAlias(db, 'white of egg', 716);
  addAlias(db, 'white of eggs', 716);
  addAlias(db, 'whites of egg', 716);
  addAlias(db, 'whites of eggs', 716);

  addAlias(db, 'yolk', 902, 17, 'piece');
  addAlias(db, 'yolks', 902, 17, 'piece');
  addAlias(db, 'egg yolks', 902, 17, 'piece');

  return db;
}

describe('foodResolverV2 — egg fix (Fix 4)', () => {
  it('"3 whole egg boiled" → id 83, 150g, ~233 kcal, ~19.5g protein (not 51)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '3 whole egg boiled', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items).toHaveLength(1);
    expect(r.items[0].food_id).toBe(83);
    expect(r.items[0].canonical_name).toBe('egg');
    expect(r.items[0].grams).toBe(150);
    expect(r.items[0].kcal).toBe(233);
    expect(r.items[0].protein).toBe(19.5);
    expect(r.items[0].food_id).not.toBe(716);
  });

  it('"2 egg white + 2 whole egg" → 2 items: 716 (egg white) + 83 (whole egg)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '2 egg white + 2 whole egg', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items).toHaveLength(2);
    const white = r.items.find((i) => i.food_id === 716);
    const whole = r.items.find((i) => i.food_id === 83);
    expect(white).toBeDefined();
    expect(whole).toBeDefined();
    expect(white!.grams).toBe(66);
    expect(white!.kcal).toBe(34);
    expect(whole!.grams).toBe(100);
    expect(whole!.kcal).toBe(155);
    expect(r.totals.kcal).toBe(189);
    expect(r.totals.protein).toBe(20.2);
  });

  it('"whole egg" → id 83 (via alias)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'whole egg', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(83);
    expect(r.items[0].grams).toBe(50);
  });

  it('"whole eggs" (plural) → id 83', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'whole eggs', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(83);
  });

  it('"egg" (bare) → id 83 (exact canonical)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'egg', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(83);
    expect(r.items[0].layer).toBe('exact');
    expect(r.items[0].grams).toBe(50);
  });

  it('"1 egg" → id 83, 50g, 78 kcal', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 egg', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(83);
    expect(r.items[0].grams).toBe(50);
    expect(r.items[0].kcal).toBe(78);
  });

  it('"boiled egg" → id 83 (alias)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'boiled egg', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(83);
  });

  it('"2 boiled eggs" → id 83, 100g, 155 kcal', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '2 boiled eggs', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(83);
    expect(r.items[0].grams).toBe(100);
    expect(r.items[0].kcal).toBe(155);
  });

  it('"egg white" → id 716 (alias)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'egg white', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(716);
    expect(r.items[0].grams).toBe(33);
  });

  it('"egg whites" (plural) → id 716', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'egg whites', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(716);
  });

  it('"white egg" → id 716 (egg white per spec)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'white egg', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(716);
  });

  it('"white of egg" → id 716 (new alias)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'white of egg', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(716);
  });

  it('"yolk" → egg yolk (id 902), 17g, ~55 kcal', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'yolk', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(902);
    expect(r.items[0].canonical_name).toBe('egg yolk');
    expect(r.items[0].grams).toBe(17);
    expect(r.items[0].kcal).toBe(55);
  });

  it('"egg yolk" (exact canonical) → id 902', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'egg yolk', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(902);
    expect(r.items[0].layer).toBe('exact');
  });

  it('"2 egg yolks" → id 902, 34g', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '2 egg yolks', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(902);
    expect(r.items[0].grams).toBe(34);
  });

  it('"100g raw egg" — egg is not sensitive, no conflict, no basis message', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '100g raw egg', mealType: 'breakfast' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(83);
    expect(r.items[0].requires_confirmation).toBe(false);
    expect(r.items[0].was_ambiguous).toBe(false);
    const basis = (r.assumptions ?? []).filter((a) =>
      a.includes('Assumed cooked weight') ||
      a.includes('Raw weight') ||
      a.includes('Cooked weight') ||
      a.includes('Using raw weight'),
    );
    expect(basis).toEqual([]);
  });
});