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
    category: 'sabzi',
    kcal_per_100g: 100,
    protein_per_100g: 3,
    fat_per_100g: 5,
    carbs_per_100g: 8,
    fiber_per_100g: 2,
    default_portion_grams: 130,
    default_portion_label: '1 bowl',
    is_ambiguous: false,
    oil_included: false,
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

function setupDb(): FakeDb {
  const db = new FakeDb();

  // bhindi sabzi — sabzi category, oil_included=false
  db.foods.set(200, makeFood({
    id: 200, canonical_name: 'bhindi sabzi',
    display_name: 'Bhindi Sabzi', category: 'sabzi',
    kcal_per_100g: 90, protein_per_100g: 2.5, fat_per_100g: 5,
    carbs_per_100g: 8, fiber_per_100g: 2.5,
    default_portion_grams: 130, default_portion_label: '1 bowl',
    oil_included: false,
  }));
  db.portions.set(200, [{ unit: 'bowl', grams: 130, is_default: true, confidence: 1 }]);

  // dal tadka — dal category + tadka in name, oil_included=false
  db.foods.set(201, makeFood({
    id: 201, canonical_name: 'dal tadka',
    display_name: 'Dal Tadka', category: 'dal',
    kcal_per_100g: 110, protein_per_100g: 5, fat_per_100g: 4,
    carbs_per_100g: 15, fiber_per_100g: 3,
    default_portion_grams: 150, default_portion_label: '1 bowl',
    oil_included: false,
  }));
  db.portions.set(201, [{ unit: 'bowl', grams: 150, is_default: true, confidence: 1 }]);

  // chicken curry — nonveg, oil_included=true (matches real DB)
  db.foods.set(71, makeFood({
    id: 71, canonical_name: 'chicken curry',
    display_name: 'Chicken Curry', category: 'nonveg',
    kcal_per_100g: 140, protein_per_100g: 14, fat_per_100g: 8,
    carbs_per_100g: 3, fiber_per_100g: 0.5,
    default_portion_grams: 150, default_portion_label: '1 bowl',
    oil_included: true,
  }));
  db.portions.set(71, [{ unit: 'bowl', grams: 150, is_default: true, confidence: 1 }]);

  // samosa — snack, name matches fried, oil_included=false
  db.foods.set(202, makeFood({
    id: 202, canonical_name: 'samosa',
    display_name: 'Samosa', category: 'snack',
    kcal_per_100g: 260, protein_per_100g: 4.5, fat_per_100g: 14,
    carbs_per_100g: 32, fiber_per_100g: 2,
    default_portion_grams: 60, default_portion_label: '1 piece',
    oil_included: false,
  }));
  db.portions.set(202, [{ unit: 'piece', grams: 60, is_default: true, confidence: 1 }]);

  // oil — category 'oil', user-stated oil resolves to this
  db.foods.set(93, makeFood({
    id: 93, canonical_name: 'oil',
    display_name: 'Oil', category: 'oil',
    kcal_per_100g: 884, protein_per_100g: 0, fat_per_100g: 100,
    carbs_per_100g: 0, fiber_per_100g: 0,
    default_portion_grams: 5, default_portion_label: '1 tsp',
    oil_included: false,
  }));
  db.portions.set(93, [
    { unit: 'tbsp', grams: 14, is_default: false, confidence: 1 },
    { unit: 'tsp', grams: 5, is_default: true, confidence: 1 },
  ]);

  return db;
}

describe('foodResolverV2 — oil defaults (Fix 6)', () => {
  it('"1 bowl bhindi sabzi" → oil added, 5g, message "Assuming about 5g oil per serving."', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl bhindi sabzi', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    const oilItem = r.items.find((i) => i.category === 'oil');
    expect(oilItem).toBeDefined();
    expect(oilItem!.grams).toBe(5);
    expect(oilItem!.kcal).toBe(45);
    expect(oilItem!.fat).toBe(5);
    expect(oilItem!.layer).toBe('oil_default');
    expect(r.assumptions).toContain('Assuming about 5g oil per serving.');
    // Total includes oil
    expect(r.totals.kcal).toBe(117 + 45); // bhindi 130g = 117 kcal + 45 oil
  });

  it('"1 bowl dal tadka" → oil added (tadka_dal default 5g)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal tadka', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    const oilItem = r.items.find((i) => i.category === 'oil');
    expect(oilItem).toBeDefined();
    expect(oilItem!.grams).toBe(5);
    expect(r.assumptions).toContain('Assuming about 5g oil per serving.');
  });

  it('"260g bhindi sabzi" (2 servings) → 10g oil (scaled)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '260g bhindi sabzi', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    const oilItem = r.items.find((i) => i.category === 'oil');
    expect(oilItem).toBeDefined();
    expect(oilItem!.grams).toBe(10);
    expect(r.assumptions).toContain('Assuming about 5g oil per serving.');
  });

  it('"1 bowl chicken curry" (oil_included=true) → no oil added, assumption message', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl chicken curry', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    const oilItem = r.items.find((i) => i.category === 'oil');
    expect(oilItem).toBeUndefined();
    expect(r.assumptions).toContain('Assumes oil included per standard recipe.');
  });

  it('"1 bowl bhindi sabzi no oil" → no oil added, oil_status excluded', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl bhindi sabzi no oil', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    const oilItem = r.items.find((i) => i.category === 'oil');
    expect(oilItem).toBeUndefined();
    expect(r.items.some((i) => i.oil_status === 'excluded')).toBe(true);
  });

  it('"1 bowl bhindi sabzi with 1 tbsp oil" → user oil item, no auto-add', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl bhindi sabzi with 1 tbsp oil', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    const oilItems = r.items.filter((i) => i.category === 'oil');
    // Only the user-stated oil; no auto-added oil
    expect(oilItems).toHaveLength(1);
    expect(oilItems[0].layer).not.toBe('oil_default');
  });

  it('"1 samosa" → fried default 8g added', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 samosa', mealType: 'snack' },
      setupDb(), TEST_CONFIG,
    );
    const oilItem = r.items.find((i) => i.category === 'oil');
    expect(oilItem).toBeDefined();
    // Samosa is 60g; fried default 8g per 60g serving → 8g oil
    expect(oilItem!.grams).toBe(8);
    expect(r.assumptions).toContain('Assuming about 8g oil per serving.');
  });

  it('no double-add when oil item is present in user input', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal tadka with 1 tbsp oil', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    const oilItems = r.items.filter((i) => i.category === 'oil');
    // Should be 1 (user-stated) — no auto-add
    expect(oilItems).toHaveLength(1);
  });
    it('suppresses "Oil content not specified" for foods where Fix 6 adds oil (dal tadka)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal tadka', mealType: 'lunch' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items.find((i) => i.category === 'oil')).toBeDefined();
    expect(r.assumptions).toContain('Assuming about 5g oil per serving.');
    expect(
      r.assumptions?.some((a) => a.startsWith('Oil content not specified for ')),
    ).toBe(false);
  });

  it('suppresses "Oil content not specified" for foods where Fix 6 adds oil (samosa)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 samosa', mealType: 'snack' },
      setupDb(), TEST_CONFIG,
    );
    expect(r.items.find((i) => i.category === 'oil')).toBeDefined();
    expect(r.assumptions).toContain('Assuming about 8g oil per serving.');
    expect(
      r.assumptions?.some((a) => a.startsWith('Oil content not specified for ')),
    ).toBe(false);
  });

  it('keeps "Oil content not specified" when Fix 6 does not add oil (plain dal)', async () => {
    const db = setupDb();
    db.foods.set(210, makeFood({
      id: 210, canonical_name: 'dal',
      display_name: 'Dal', category: 'dal',
      kcal_per_100g: 114, protein_per_100g: 7.2, fat_per_100g: 0.5,
      carbs_per_100g: 20.9, fiber_per_100g: 5.1,
      default_portion_grams: 150, default_portion_label: '1 bowl',
      oil_included: false,
    }));
    db.portions.set(210, [{ unit: 'bowl', grams: 150, is_default: true, confidence: 1 }]);

    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal', mealType: 'lunch' },
      db, TEST_CONFIG,
    );
    expect(r.items.find((i) => i.category === 'oil')).toBeUndefined();
    expect(
      r.assumptions?.some((a) => a.startsWith('Oil content not specified for ')),
    ).toBe(true);
  });
});