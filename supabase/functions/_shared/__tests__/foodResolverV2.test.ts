/**
 * Phase 6.7 R2.3 — smoke tests for foodResolverV2.
 *
 * Not a full test suite — targeted regression tests for the fixes R2.3
 * introduces: katori via food_portions, prep-strip, memory re-flagging,
 * memory write policy.
 */

import { describe, it, expect } from 'vitest';
import {
  resolve,
  normalizeInput,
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
  type ResolvedItem,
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
    review_status: 'provisional',
    ...overrides,
  };
}

class FakeDb implements ResolverDb {
  foods = new Map<number, FoodRow>();
  aliases = new Map<string, AliasRow>();
  ambiguity = new Map<string, AmbiguousCandidate[]>();
  portions = new Map<number, FoodPortionRow[]>();
  memory = new Map<string, MealMemoryRow>();
  memoryWrites: MemoryWrite[] = [];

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
  async getAmbiguousCandidates(term: string): Promise<AmbiguousCandidate[]> {
    return this.ambiguity.get(term) ?? [];
  }
  async getMemoryEntry(userId: string, normalizedText: string): Promise<MealMemoryRow | null> {
    return this.memory.get(`${userId}:${normalizedText}`) ?? null;
  }
  async upsertMemoryEntry(userId: string, normalizedText: string, entry: MemoryWrite): Promise<void> {
    this.memoryWrites.push(entry);
    const key = `${userId}:${normalizedText}`;
    const previous = this.memory.get(key);
    this.memory.set(key, {
      user_id: userId,
      normalized_text: normalizedText,
      items: entry.items,
      total_kcal: entry.total_kcal,
      total_protein: entry.total_protein,
      total_fat: entry.total_fat,
      total_carbs: entry.total_carbs,
      uses: (previous?.uses ?? 0) + 1,
      last_used_at: new Date().toISOString(),
    });
  }
  async getPopularMeal(): Promise<PopularMealRow | null> { return null; }
  async getFoodPortions(foodId: number): Promise<FoodPortionRow[]> {
    return this.portions.get(foodId) ?? [];
  }
  async getAllAmbiguousTerms(): Promise<string[]> {
    return Array.from(this.ambiguity.keys());
  }
}

const TEST_CONFIG: ResolverConfig = {
  ...DEFAULT_RESOLVER_CONFIG,
  memoryReadEnabled: false,
  memoryWriteEnabled: true,
};

function setupDb(): FakeDb {
  const db = new FakeDb();

  // dal (34): bowl=150 (default), katori=100
  db.foods.set(34, makeFood({
    id: 34,
    canonical_name: 'dal',
    display_name: 'Dal (toor/arhar, cooked)',
    category: 'dal',
    kcal_per_100g: 116,
    protein_per_100g: 7.2,
    default_portion_grams: 150,
    default_portion_label: '1 bowl',
  }));
  db.portions.set(34, [
    { unit: 'bowl', grams: 150, is_default: true, confidence: 1 },
    { unit: 'katori', grams: 100, is_default: false, confidence: 1 },
  ]);

  // dal makhani (35): bowl=150
  // Match actual staging row: fiber_per_100g = 4 (so 150g gives fiber 6,
  // which the memory test stores as cached).
  db.foods.set(35, makeFood({
    id: 35,
    canonical_name: 'dal makhani',
    display_name: 'Dal Makhani',
    category: 'dal',
    kcal_per_100g: 140,
    protein_per_100g: 6,
    fat_per_100g: 7,
    fiber_per_100g: 4,
    default_portion_grams: 150,
    default_portion_label: '1 bowl',
  }));
  db.portions.set(35, [
    { unit: 'bowl', grams: 150, is_default: true, confidence: 1 },
  ]);

  // roti (5): piece=40 (never ambiguous)
  db.foods.set(5, makeFood({
    id: 5,
    canonical_name: 'roti',
    category: 'bread',
    kcal_per_100g: 297,
    protein_per_100g: 11,
    fat_per_100g: 5,
    carbs_per_100g: 51,
    fiber_per_100g: 4.9,
    default_portion_grams: 40,
    default_portion_label: '1 piece',
  }));
  db.portions.set(5, [
    { unit: 'piece', grams: 40, is_default: true, confidence: 1 },
  ]);

  // Ambiguity: dal is ambiguous, roti is not
  db.ambiguity.set('dal', [
    { food_id: 34, rank: 0 },
    { food_id: 35, rank: 1 },
  ]);

  return db;
}

describe('foodResolverV2 — katori via food_portions', () => {
  it('resolves "1 katori dal" to 100g (not 150g)', async () => {
    const db = setupDb();
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 katori dal', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );
    const item = r.items[0];
    expect(item.grams).toBe(100);
    // It's ambiguous on dal type, but grams are correct.
    expect(item.was_ambiguous).toBe(true);
    expect(item.layer).toBe('ambiguous');
  });

  it('resolves "2 bowl dal" to 300g via food_portions bowl row', async () => {
    const db = setupDb();
    const r = await resolve(
      { userId: TEST_USER, rawText: '2 bowl dal', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );
    expect(r.items[0].grams).toBe(300);
  });

  it('resolves "1 bowl dal" to 150g', async () => {
    const db = setupDb();
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );
    expect(r.items[0].grams).toBe(150);
  });
});

describe('foodResolverV2 — prep-strip integration', () => {
  it('strips "cooked" before matching', async () => {
    const db = setupDb();
    // Add "cooked dal" as a distinct food to prove strip runs BEFORE match.
    // If strip did not run, exact match would find nothing (no "cooked dal" row).
    // If strip did run, it becomes "dal" → finds food 34.
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl cooked dal', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(34);
    // Raw text is preserved
    expect(r.items[0].raw_text).toBe('1 bowl cooked dal');
  });
});

describe('foodResolverV2 — memory re-flagging (a04 fix)', () => {
  it('memory hit with ambiguous input_term is re-flagged as ambiguous', async () => {
    const db = setupDb();
    // Simulate a stored memory row for "1 bowl dal" → dal makhani.
    const storedItems: ResolvedItem[] = [{
      raw_text: '1 bowl dal',
      input_term: 'dal',
      food_id: 35,
      canonical_name: 'dal makhani',
      category: 'dal',
      quantity: 1,
      unit: 'bowl',
      grams: 150,
      weight_basis: 'unknown',
      quantity_source: 'portion_reference',
      kcal: 210,
      protein: 9,
      fat: 10.5,
      carbs: 22.5,
      fiber: 6,
      confidence: 1,
      layer: 'user_selection',
      resolution_type: 'matched',
      requires_confirmation: false,
      oil_included: false,
      oil_status: 'unknown',
      oil_review_needed: false,
      was_ambiguous: false,
      kb_confidence: 1,
    }];
    db.memory.set(`${TEST_USER}:1 bowl dal`, {
      user_id: TEST_USER,
      normalized_text: '1 bowl dal',
      items: storedItems,
      total_kcal: 210,
      total_protein: 9,
      total_fat: 10.5,
      total_carbs: 22.5,
      uses: 1,
      last_used_at: new Date().toISOString(),
    });

    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal', mealType: 'lunch' },
      db,
      { ...TEST_CONFIG, memoryReadEnabled: true },
    );

    // Memory hit succeeded...
    expect(r.metadata.memory_hit).toBe(true);
    // ...but ambiguity was re-detected via input_term
    expect(r.was_ambiguous).toBe(true);
    expect(r.items[0].was_ambiguous).toBe(true);
    expect(r.items[0].layer).toBe('ambiguous');
    expect(r.items[0].candidates?.length).toBeGreaterThanOrEqual(2);
  });

  it('memory hit with non-ambiguous input_term is NOT re-flagged', async () => {
    const db = setupDb();
    const storedItems: ResolvedItem[] = [{
      raw_text: '2 roti',
      input_term: 'roti',
      food_id: 5,
      canonical_name: 'roti',
      category: 'bread',
      quantity: 2,
      unit: null,
      grams: 80,
      weight_basis: 'unknown',
      quantity_source: 'portion_reference',
      kcal: 238,
      protein: 8.8,
      fat: 4,
      carbs: 40.8,
      fiber: 3.9,
      confidence: 1,
      layer: 'user_selection',
      resolution_type: 'matched',
      requires_confirmation: false,
      oil_included: false,
      oil_status: 'unknown',
      oil_review_needed: false,
      was_ambiguous: false,
      kb_confidence: 1,
    }];
    db.memory.set(`${TEST_USER}:2 roti`, {
      user_id: TEST_USER,
      normalized_text: '2 roti',
      items: storedItems,
      total_kcal: 238,
      total_protein: 8.8,
      total_fat: 4,
      total_carbs: 40.8,
      uses: 1,
      last_used_at: new Date().toISOString(),
    });

    const r = await resolve(
      { userId: TEST_USER, rawText: '2 roti', mealType: 'breakfast' },
      db,
      { ...TEST_CONFIG, memoryReadEnabled: true },
    );

    expect(r.metadata.memory_hit).toBe(true);
    expect(r.was_ambiguous).toBe(false);
    expect(r.items[0].layer).toBe('memory');
  });
});

describe('foodResolverV2 — memory write policy (Option B)', () => {
  it('does not write to memory for ambiguous meals', async () => {
    const db = setupDb();
    await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );
    expect(db.memoryWrites).toHaveLength(0);
  });

  it('writes to memory for deterministic, non-ambiguous meals', async () => {
    const db = setupDb();
    await resolve(
      { userId: TEST_USER, rawText: '2 roti', mealType: 'breakfast' },
      db,
      TEST_CONFIG,
    );
    expect(db.memoryWrites).toHaveLength(1);
    expect(db.memoryWrites[0].items[0].food_id).toBe(5);
  });
});

describe('foodResolverV2 — response shape', () => {
  it('always returns was_ambiguous, kb_confidence, ai_used fields', async () => {
    const db = setupDb();
    const r = await resolve(
      { userId: TEST_USER, rawText: '2 roti', mealType: 'breakfast' },
      db,
      TEST_CONFIG,
    );
    expect(r).toHaveProperty('was_ambiguous');
    expect(r).toHaveProperty('kb_confidence');
    expect(r.ai_used).toBe(false);
  });

  it('kb_confidence reflects portion source for deterministic item', async () => {
    const db = setupDb();
    const r = await resolve(
      { userId: TEST_USER, rawText: '2 roti', mealType: 'breakfast' },
      db,
      TEST_CONFIG,
    );
    // roti has food_portions piece row → source='exact_unit' → factor 1.0
    // exact match confidence 0.95 → kb_confidence 0.95
    expect(r.kb_confidence).toBeGreaterThanOrEqual(0.9);
    expect(r.kb_confidence).toBeLessThanOrEqual(1.0);
  });
});

describe('foodResolverV2 ? non-food modifier clauses', () => {
  function setupModifierDb(): FakeDb {
    const db = setupDb();
    db.foods.set(101, makeFood({
      id: 101,
      canonical_name: 'rice',
      category: 'rice',
      oil_included: true,
      kcal_per_100g: 130,
      protein_per_100g: 2.7,
      fat_per_100g: 0.3,
      carbs_per_100g: 28,
      fiber_per_100g: 0.4,
      default_portion_grams: 100,
      default_portion_label: '100g',
    }));
    db.foods.set(102, makeFood({
      id: 102,
      canonical_name: 'chicken breast',
      category: 'nonveg',
      oil_included: true,
      kcal_per_100g: 165,
      protein_per_100g: 31,
      fat_per_100g: 3.6,
      carbs_per_100g: 0,
      fiber_per_100g: 0,
      default_portion_grams: 100,
      default_portion_label: '100g',
    }));
    db.foods.set(103, makeFood({
      id: 103,
      canonical_name: 'raw chicken breast',
      category: 'nonveg',
      oil_included: true,
      display_name: 'Chicken breast (raw)',
      kcal_per_100g: 120,
      protein_per_100g: 22.5,
      fat_per_100g: 2.6,
      carbs_per_100g: 0,
      fiber_per_100g: 0,
      default_portion_grams: 100,
      default_portion_label: '100g',
    }));
    db.foods.set(76, makeFood({
      id: 76,
      canonical_name: 'grilled chicken breast',
      category: 'meat',
      kcal_per_100g: 165,
      protein_per_100g: 31,
      fat_per_100g: 3.6,
      carbs_per_100g: 0,
      fiber_per_100g: 0,
      default_portion_grams: 100,
      default_portion_label: '100g',
    }));
    return db;
  }

  function setupQualifierDb(): FakeDb {
    const db = setupDb();
    db.aliases.set('rotis', {
      alias: 'rotis',
      food_id: 5,
      portion_grams: null,
      portion_unit: null,
      confidence: 0.95,
    });
    return db;
  }

  function setupOilAssumptionDb(): FakeDb {
    const db = setupModifierDb();
    db.aliases.set('rotis', {
      alias: 'rotis',
      food_id: 5,
      portion_grams: null,
      portion_unit: null,
      confidence: 0.95,
    });

    const chickenBreast = db.foods.get(102)!;
    db.foods.set(102, {
      ...chickenBreast,
      oil_included: false,
    });
    db.foods.set(104, makeFood({
      id: 104,
      canonical_name: 'banana',
      category: 'fruit',
      default_portion_grams: 120,
      default_portion_label: '1 medium',
    }));
    db.foods.set(105, makeFood({
      id: 105,
      canonical_name: 'chicken curry',
      category: 'nonveg',
      default_portion_grams: 150,
      default_portion_label: '1 bowl',
    }));
    return db;
  }

  it('self-heals modifier cache from finished basis to unknown basis', async () => {
    const db = setupModifierDb();
    const chicken = db.foods.get(102)!;
    db.foods.set(102, { ...chicken, oil_included: false });
    const config = { ...TEST_CONFIG, memoryReadEnabled: true };
    const key = `${TEST_USER}:150g chicken breast`;

    const first = await resolve(
      {
        userId: TEST_USER,
        rawText: '150g chicken breast weighed after air frying, no oil',
        mealType: 'lunch',
      },
      db,
      config,
    );
    expect(first.items[0].weight_basis).toBe('finished');

    const second = await resolve(
      { userId: TEST_USER, rawText: '150g chicken breast', mealType: 'lunch' },
      db,
      config,
    );
    expect(second.metadata.memory_hit).toBe(false);
    expect(second.items[0].weight_basis).toBe('cooked');
    expect(db.memory.get(key)?.items[0].weight_basis).toBe('cooked');

    const third = await resolve(
      { userId: TEST_USER, rawText: '150g chicken breast', mealType: 'lunch' },
      db,
      config,
    );
    expect(third.metadata.memory_hit).toBe(true);
    expect(third.items[0].weight_basis).toBe('cooked');
  });

  it('self-heals modifier cache symmetrically from unknown to finished basis', async () => {
    const db = setupModifierDb();
    const chicken = db.foods.get(102)!;
    db.foods.set(102, { ...chicken, oil_included: false });
    const config = { ...TEST_CONFIG, memoryReadEnabled: true };

    const first = await resolve(
      { userId: TEST_USER, rawText: '150g chicken breast', mealType: 'lunch' },
      db,
      config,
    );
    expect(first.items[0].weight_basis).toBe('cooked');

    const modifiedText = '150g chicken breast weighed after air frying, no oil';
    const second = await resolve(
      { userId: TEST_USER, rawText: modifiedText, mealType: 'lunch' },
      db,
      config,
    );
    expect(second.metadata.memory_hit).toBe(false);
    expect(second.items[0].weight_basis).toBe('finished');

    const third = await resolve(
      { userId: TEST_USER, rawText: modifiedText, mealType: 'lunch' },
      db,
      config,
    );
    expect(third.metadata.memory_hit).toBe(true);
    expect(third.items[0].weight_basis).toBe('finished');
  });

  it('still serves an unchanged roti meal from memory', async () => {
    const db = setupDb();
    const config = { ...TEST_CONFIG, memoryReadEnabled: true };
    await resolve(
      { userId: TEST_USER, rawText: '2 roti', mealType: 'lunch' },
      db,
      config,
    );
    const second = await resolve(
      { userId: TEST_USER, rawText: '2 roti', mealType: 'lunch' },
      db,
      config,
    );

    expect(second.metadata.memory_hit).toBe(true);
  });

  it('re-resolves a stale cached item missing new fields', async () => {
    const db = setupModifierDb();
    const staleItem = {
      raw_text: '150g raw chicken breast',
      input_term: 'chicken breast',
      food_id: 76,
      canonical_name: 'grilled chicken breast',
      category: 'meat',
      quantity: 150,
      unit: 'g',
      grams: 150,
      weight_basis: undefined,
      quantity_source: undefined,
      kcal: 248,
      protein: 46.5,
      fat: 5.4,
      carbs: 0,
      fiber: 0,
      confidence: 0.95,
      layer: 'memory',
      resolution_type: 'matched',
      requires_confirmation: false,
      oil_included: false,
      oil_status: undefined,
      oil_review_needed: false,
      was_ambiguous: false,
      kb_confidence: 0.95,
    } as ResolvedItem;
    db.memory.set(`${TEST_USER}:150g raw chicken breast`, {
      user_id: TEST_USER,
      normalized_text: '150g raw chicken breast',
      items: [staleItem],
      total_kcal: 248,
      total_protein: 46.5,
      total_fat: 5.4,
      total_carbs: 0,
      uses: 1,
      last_used_at: new Date().toISOString(),
    });

    const result = await resolve(
      {
        userId: TEST_USER,
        rawText: '150g raw chicken breast',
        mealType: 'lunch',
      },
      db,
      { ...TEST_CONFIG, memoryReadEnabled: true },
    );

    expect(result.metadata.memory_hit).toBe(true);
    expect(result.items[0].food_id).toBe(103);
    expect(result.items[0].weight_basis).toBe('raw');
    expect(result.items[0].quantity_source).toBe('user_provided');
  });

  it('matches a specified total weight to estimated portions', async () => {
    const result = await resolve(
      { userId: TEST_USER, rawText: '2 rotis, 80g total', mealType: 'lunch' },
      setupQualifierDb(),
      TEST_CONFIG,
    );

    expect(result.items[0].grams).toBe(80);
    expect(result.unresolved_items.some((item) => item.input_term === 'total')).toBe(true);
    expect(result.assumptions).toContain(
      'Total weight of 80g matches the estimated portion total.',
    );
  });

  it('accepts a specified total weight within 1g of estimated portions', async () => {
    const result = await resolve(
      { userId: TEST_USER, rawText: '2 rotis, 81g total', mealType: 'lunch' },
      setupQualifierDb(),
      TEST_CONFIG,
    );

    expect(result.items[0].grams).toBe(80);
    expect(result.assumptions).toContain(
      'Total weight of 81g matches the estimated portion total.',
    );
  });

  it('rescales one portion-reference item to the specified total weight', async () => {
    const db = setupQualifierDb();
    const result = await resolve(
      { userId: TEST_USER, rawText: '2 rotis, 100g total', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );

    expect(result.items[0].grams).toBe(100);
    expect(result.items[0].kcal).toBe(298);
    expect(result.items[0].protein).toBe(11);
    expect(result.items[0].fat).toBe(5);
    expect(result.items[0].carbs).toBe(51);
    expect(result.items[0].fiber).toBe(4.9);
    expect(result.totals.kcal).toBe(298);
    expect(result.unresolved_items.some((item) => item.input_term === 'total')).toBe(true);
    expect(result.assumptions).toContain(
      'Scaled 2 rotis from 80g (KB portion) to your stated 100g total.',
    );
    expect(result.assumptions).not.toContain(
      'You specified 100g total, but this estimate uses default portions totaling 80g. Tap Edit to adjust.',
    );
    expect(db.memoryWrites).toHaveLength(0);
  });

  it('does not rescale a total shared by multiple resolved items', async () => {
    const db = setupQualifierDb();
    db.foods.set(90, makeFood({
      id: 90,
      canonical_name: 'rice',
      category: 'grain',
      default_portion_grams: 150,
      default_portion_label: '1 bowl',
    }));
    db.portions.set(90, [
      { unit: 'bowl', grams: 150, is_default: true, confidence: 1 },
    ]);

    const result = await resolve(
      { userId: TEST_USER, rawText: '2 rotis and 1 bowl rice, 100g total', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );

    expect(result.items).toHaveLength(2);
    expect(result.items.map((item) => item.grams)).toEqual([80, 150]);
    expect(result.assumptions).toContain(
      'You specified 100g total, but this estimate uses default portions totaling 230g. Tap Edit to adjust.',
    );
    expect(result.assumptions?.some((assumption) => assumption.startsWith('Scaled '))).toBe(false);
  });

  it('does not rescale an ambiguous item to the specified total weight', async () => {
    const result = await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal, 200g total', mealType: 'lunch' },
      setupDb(),
      TEST_CONFIG,
    );

    expect(result.items).toHaveLength(1);
    expect(result.items[0].was_ambiguous).toBe(true);
    expect(result.items[0].grams).toBe(150);
    expect(result.assumptions).toContain(
      'You specified 200g total, but this estimate uses default portions totaling 150g. Tap Edit to adjust.',
    );
  });

  it('does not rescale when an explicit cooked basis is present', async () => {
    const result = await resolve(
      { userId: TEST_USER, rawText: '2 cooked rotis, 100g total', mealType: 'lunch' },
      setupQualifierDb(),
      TEST_CONFIG,
    );

    expect(result.items[0].weight_basis).toBe('cooked');
    expect(result.items[0].grams).toBe(80);
    expect(result.assumptions).toContain(
      'You specified 100g total, but this estimate uses default portions totaling 80g. Tap Edit to adjust.',
    );
  });


  it('does not rescale when the item needs oil review', async () => {
    const db = setupQualifierDb();
    const roti = db.foods.get(5)!;
    db.foods.set(5, { ...roti, oil_included: true });

    const result = await resolve(
      { userId: TEST_USER, rawText: '2 rotis, no oil, 100g total', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );

    expect(result.items[0].oil_review_needed).toBe(true);
    expect(result.items[0].grams).toBe(80);
    expect(result.assumptions).toContain(
      'You specified 100g total, but this estimate uses default portions totaling 80g. Tap Edit to adjust.',
    );
  });

  it('does not rescale when the user stated raw (raw basis blocks rescale)', async () => {
    const db = setupQualifierDb();
    db.foods.set(107, makeFood({
      id: 107, canonical_name: 'raw roti',
      category: 'bread',
      kcal_per_100g: 297, protein_per_100g: 11,
      fat_per_100g: 5, carbs_per_100g: 51, fiber_per_100g: 4.9,
      default_portion_grams: 40, default_portion_label: '1 piece',
      preparation_state: 'raw',
    }));
    db.portions.set(107, [{ unit: 'piece', grams: 40, is_default: true, confidence: 1 }]);
    db.aliases.set('raw rotis', {
      alias: 'raw rotis', food_id: 107, portion_grams: null,
      portion_unit: null, confidence: 0.9,
    });

    const result = await resolve(
      { userId: TEST_USER, rawText: '2 raw rotis, 100g total', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );

    expect(result.items[0].grams).toBe(80); // not rescaled
    expect(result.items[0].user_stated_state).toBe('raw');
  });

  it('revalidates a legacy cache item missing user_stated_state', async () => {
    const db = setupQualifierDb();
    const config = { ...TEST_CONFIG, memoryReadEnabled: true };

    // Inject a legacy cache entry missing the 2026-11-22 fields.
    const legacyItem: any = {
      raw_text: '2 rotis', input_term: 'rotis', food_id: 5,
      canonical_name: 'roti', category: 'bread',
      quantity: 2, unit: null, grams: 80,
      weight_basis: 'cooked', quantity_source: 'portion_reference',
      kcal: 238, protein: 8.8, fat: 4, carbs: 40.8, fiber: 3.9,
      confidence: 0.95, layer: 'user_selection',
      resolution_type: 'matched', requires_confirmation: false,
      oil_included: false, oil_status: 'unknown', oil_review_needed: false,
      was_ambiguous: false, kb_confidence: 0.95,
      // Missing: user_stated_state, assumed_state, basis_assumption.
    };
    db.memory.set(`${TEST_USER}:2 rotis`, {
      user_id: TEST_USER, normalized_text: '2 rotis',
      items: [legacyItem],
      total_kcal: 238, total_protein: 8.8, total_fat: 4, total_carbs: 40.8,
      uses: 1, last_used_at: new Date().toISOString(),
    });

    const result = await resolve(
      { userId: TEST_USER, rawText: '2 rotis', mealType: 'lunch' },
      db, config,
    );

    expect(result.metadata.memory_hit).toBe(true);
    // Revalidation populated the new fields.
    expect(result.items[0].user_stated_state).toBe('none');
    expect(result.items[0].weight_basis).toBe('cooked');
  });

  it('adds an assumption for a generic each qualifier', async () => {
    const result = await resolve(
      { userId: TEST_USER, rawText: '2 rotis, each', mealType: 'lunch' },
      setupQualifierDb(),
      TEST_CONFIG,
    );

    expect(result.assumptions).toContain(
      'Noted "each" instruction; used default portions for this meal.',
    );
  });

  it('marks explicit grams as user provided', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '150g raw chicken breast', mealType: 'lunch' },
      setupModifierDb(),
      TEST_CONFIG,
    );

    expect(r.items[0].quantity_source).toBe('user_provided');
  });

  it('marks katori portions as a portion reference', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 katori dal', mealType: 'lunch' },
      setupDb(),
      TEST_CONFIG,
    );

    expect(r.items[0].quantity_source).toBe('portion_reference');
    expect(r.items[0].grams).toBe(100);
  });

  it('marks bowl portions as a portion reference', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal', mealType: 'lunch' },
      setupDb(),
      TEST_CONFIG,
    );

    expect(r.items[0].quantity_source).toBe('portion_reference');
    expect(r.items[0].grams).toBe(150);
  });

  it('marks legacy default portions as assumptions', async () => {
    const db = setupDb();
    db.portions.delete(34);

    const r = await resolve(
      { userId: TEST_USER, rawText: 'dal', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );

    expect(r.items[0].quantity_source).toBe('default_assumption');
    expect(r.assumptions?.some((text) => text.includes(
      'Used a default portion size for dal',
    ))).toBe(true);
  });

  it('combines quantity source with weight basis and oil status', async () => {
    const r = await resolve(
      {
        userId: TEST_USER,
        rawText: '150g raw chicken breast, no oil',
        mealType: 'lunch',
      },
      setupModifierDb(),
      TEST_CONFIG,
    );

    expect(r.items[0].quantity_source).toBe('user_provided');
    expect(r.items[0].weight_basis).toBe('raw');
    expect(r.items[0].oil_status).toBe('excluded');
  });

  it('records no oil as excluded when the KB dish profile includes oil', async () => {
    const db = setupDb();
    const dal = db.foods.get(34)!;
    db.foods.set(34, { ...dal, oil_included: true });

    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal, no oil', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );

    expect(r.items[0].oil_status).toBe('excluded');
    expect(r.items[0].oil_review_needed).toBe(true);
    expect(r.items[0].oil_included).toBe(true);
    expect(r.assumptions?.some((text) => text.includes(
      'Dish profile includes oil; you specified no oil',
    ))).toBe(true);
  });

  it('records no oil as excluded without a review when the KB has no oil', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal, no oil', mealType: 'lunch' },
      setupDb(),
      TEST_CONFIG,
    );

    expect(r.items[0].oil_status).toBe('excluded');
    expect(r.items[0].oil_review_needed).toBe(false);
    // Contract: assumptions is `undefined` when empty (finalize omits the
    // field). Frontend guards with `Array.isArray(data.assumptions)`.
    expect(r.assumptions?.some((text) => text.includes('oil')) ?? false).toBe(false);
  });

  it('records requested oil as included and flags a KB conflict', async () => {
    const db = setupModifierDb();
    const chicken = db.foods.get(102)!;
    db.foods.set(102, { ...chicken, oil_included: false });
    const r = await resolve(
      {
        userId: TEST_USER,
        rawText: '150g chicken breast with oil',
        mealType: 'lunch',
      },
      db,
      TEST_CONFIG,
    );

    expect(r.items[0].oil_status).toBe('included');
    expect(r.items[0].oil_review_needed).toBe(true);
    expect(r.items[0].oil_included).toBe(false);
    expect(r.assumptions?.some((text) => text.includes(
      'KB shows no oil but you requested oil',
    ))).toBe(true);
  });

  it('suppresses unspecified oil content for plain rice', async () => {
    const db = setupModifierDb();
    const rice = db.foods.get(101)!;
    db.foods.set(101, { ...rice, oil_included: false });
    const r = await resolve(
      { userId: TEST_USER, rawText: '200g cooked rice', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );

    expect(r.items[0].oil_status).toBe('unknown');
    expect(r.assumptions?.some((text) => text.includes('Oil content not specified')) ?? false)
      .toBe(false);
  });

  it('suppresses unspecified oil assumptions for banana, roti, and plain chicken breast', async () => {
    const db = setupOilAssumptionDb();
    const results = await Promise.all([
      resolve(
        { userId: TEST_USER, rawText: '1 banana', mealType: 'lunch' },
        db,
        TEST_CONFIG,
      ),
      resolve(
        { userId: TEST_USER, rawText: '2 rotis', mealType: 'lunch' },
        db,
        TEST_CONFIG,
      ),
      resolve(
        { userId: TEST_USER, rawText: '150g chicken breast', mealType: 'lunch' },
        db,
        TEST_CONFIG,
      ),
    ]);

    for (const result of results) {
      expect(result.assumptions?.some((text) => text.includes(
        'Oil content not specified',
      )) ?? false).toBe(false);
    }
  });

  it('retains unspecified oil assumptions for dal and chicken curry', async () => {
    const results = await Promise.all([
      resolve(
        { userId: TEST_USER, rawText: '1 bowl dal', mealType: 'lunch' },
        setupDb(),
        TEST_CONFIG,
      ),
      resolve(
        { userId: TEST_USER, rawText: 'chicken curry', mealType: 'lunch' },
        setupOilAssumptionDb(),
        TEST_CONFIG,
      ),
    ]);

    for (const result of results) {
      expect(result.assumptions?.some((text) => text.includes(
        'Oil content not specified',
      ))).toBe(true);
    }
  });

  it('preserves the oil instruction alongside cooking-method stripping', async () => {
    const r = await resolve(
      {
        userId: TEST_USER,
        rawText: '150g chicken breast weighed after air frying, no oil',
        mealType: 'lunch',
      },
      setupModifierDb(),
      TEST_CONFIG,
    );

    expect(r.items[0].oil_status).toBe('excluded');
    expect(r.items[0].weight_basis).toBe('finished');
    expect(r.assumptions?.some((text) => /air frying/i.test(text)) ?? false).toBe(false);
  });

  it('gives no-oil precedence and requires review for contradictory instructions', async () => {
    const r = await resolve(
      {
        userId: TEST_USER,
        rawText: '150g chicken breast with oil, no oil',
        mealType: 'lunch',
      },
      setupModifierDb(),
      TEST_CONFIG,
    );

    expect(r.items[0].oil_status).toBe('excluded');
    expect(r.items[0].oil_review_needed).toBe(true);
    expect(r.assumptions?.some((text) => text.includes('Conflicting oil instructions'))).toBe(true);
  });

  it('reapplies current oil context to a cached meal', async () => {
    const db = setupModifierDb();
    const chicken = db.foods.get(102)!;
    db.foods.set(102, { ...chicken, oil_included: true });
    const first = await resolve(
      { userId: TEST_USER, rawText: '150g chicken breast', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );
    db.memory.set(`${TEST_USER}:150g chicken breast`, {
      user_id: TEST_USER,
      normalized_text: '150g chicken breast',
      items: first.items,
      total_kcal: first.totals.kcal,
      total_protein: first.totals.protein,
      total_fat: first.totals.fat,
      total_carbs: first.totals.carbs,
      uses: 1,
      last_used_at: new Date().toISOString(),
    });

    const cached = await resolve(
      {
        userId: TEST_USER,
        rawText: '150g chicken breast, no oil',
        mealType: 'lunch',
      },
      db,
      { ...TEST_CONFIG, memoryReadEnabled: true },
    );

    expect(cached.metadata.memory_hit).toBe(true);
    expect(cached.items[0].oil_status).toBe('excluded');
    expect(cached.items[0].oil_review_needed).toBe(true);
    expect(cached.assumptions?.some((text) => text.includes(
      'Dish profile includes oil; you specified no oil',
    ))).toBe(true);
  });

  it('marks raw chicken and emits the raw-basis message', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '150g raw chicken breast', mealType: 'lunch' },
      setupModifierDb(),
      TEST_CONFIG,
    );
    expect(r.items[0].weight_basis).toBe('raw');
    expect(r.items[0].user_stated_state).toBe('raw');
    expect(r.assumptions).toContain('Raw weight before cooking used.');
  });

  it('marks cooked rice and emits the cooked-basis message (not "Assumed")', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '200g cooked rice', mealType: 'lunch' },
      setupModifierDb(),
      TEST_CONFIG,
    );
    expect(r.items[0].weight_basis).toBe('cooked');
    expect(r.items[0].user_stated_state).toBe('cooked');
    expect(r.assumptions).toContain('Cooked weight used.');
    expect(r.assumptions).not.toContain(
      "Assumed cooked weight. If you weighed it before cooking, add 'raw'.",
    );
  });

  it('adds an assumption for unqualified rice', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '200g rice', mealType: 'lunch' },
      setupModifierDb(),
      TEST_CONFIG,
    );
    expect(r.items[0].weight_basis).toBe('cooked');
    expect(r.items[0].user_stated_state).toBe('none');
    expect(r.items[0].assumed_state).toBe('cooked');
    expect(r.assumptions).toContain(
      "Assumed cooked weight. If you weighed it before cooking, add 'raw'.",
    );
  });

  it('does not assume cooked weight for roti', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '2 roti', mealType: 'lunch' },
      setupDb(),
      TEST_CONFIG,
    );

    expect(r.items[0].weight_basis).toBe('cooked');
    // Portion-reference input (no grams stated) → no basis assumption.
    expect(r.assumptions?.some((text) => /Assumed cooked weight/i.test(text)) ?? false).toBe(false);
  });

  it('uses pre-strip context for a detached air-frying modifier', async () => {
    const db = setupModifierDb();
    const chicken = db.foods.get(102)!;
    db.foods.set(102, { ...chicken, oil_included: false });
    const r = await resolve(
      {
        userId: TEST_USER,
        rawText: '150g chicken breast weighed after air frying, no oil',
        mealType: 'lunch',
      },
      db,
      TEST_CONFIG,
    );
    expect(r.items[0].weight_basis).toBe('finished');
    expect(r.items[0].user_stated_state).toBe('cooked');
    expect(r.assumptions).toContain('Cooked weight used.');
  });

  it('keeps mixed food weight bases independent', async () => {
    const r = await resolve(
      {
        userId: TEST_USER,
        rawText: '200g rice and 150g raw chicken breast',
        mealType: 'lunch',
      },
      setupModifierDb(),
      TEST_CONFIG,
    );
    expect(r.items.map((item) => item.weight_basis)).toEqual(['cooked', 'raw']);
    expect(r.assumptions).toEqual([
      "Assumed cooked weight. If you weighed it before cooking, add 'raw'.",
      'Raw weight before cooking used.',
    ]);
  });

  it('prefers the exact raw chicken variant before the stripped name', async () => {
    const db = setupModifierDb();
    const r = await resolve(
      { userId: TEST_USER, rawText: '150g raw chicken breast', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );

    expect(r.items).toHaveLength(1);
    expect(r.items[0].canonical_name).toBe('raw chicken breast');
    expect(r.items[0].kcal).toBe(180);
  });

  it('keeps unqualified chicken breast on the existing grilled variant', async () => {
    const db = setupModifierDb();
    const r = await resolve(
      { userId: TEST_USER, rawText: '150g chicken breast', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );

    expect(r.items).toHaveLength(1);
    expect(r.items[0].canonical_name).toBe('chicken breast');
    expect(r.items[0].kcal).toBe(248);
  });

  it('strips explicit cooking and oil context from the normalization input', () => {
    expect(normalizeInput('200g cooked rice and 150g chicken breast, weighed after air frying, no oil'))
      .toBe('200g cooked rice and 150g chicken breast');
  });

  it('keeps the exact reproduction input from becoming unresolved food clauses', async () => {
    const db = setupModifierDb();
    const r = await resolve(
      {
        userId: TEST_USER,
        rawText: '200g cooked rice and 150g chicken breast, weighed after air frying, no oil',
        mealType: 'lunch',
      },
      db,
      TEST_CONFIG,
    );

    expect(r.items.map((item) => item.canonical_name)).toEqual(['rice', 'chicken breast']);
    expect(r.unresolved_items).toHaveLength(0);
    expect(r.totals.kcal).toBeGreaterThan(0);
  });

  it('preserves genuinely unknown foods as unresolved items after stripping modifier clauses', async () => {
    const db = setupModifierDb();
    const r = await resolve(
      { userId: TEST_USER, rawText: '200g mystery grain, no oil', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );

    expect(r.items).toHaveLength(0);
    expect(r.unresolved_items.some((item) => item.input_term === 'mystery grain')).toBe(true);
  });
});

// =============================================================================
// 2026-11-22 — raw-vs-cooked basis (T-BASIS-*).
// =============================================================================
describe('foodResolverV2 — raw-vs-cooked basis (2026-11-22)', () => {
  function setupBasisDb(): FakeDb {
    const db = new FakeDb();

    // Cooked rice (14, prepState='cooked', 130/100g)
    db.foods.set(14, makeFood({
      id: 14, canonical_name: 'rice', display_name: 'Rice, cooked',
      category: 'rice', kcal_per_100g: 130, protein_per_100g: 2.7,
      fat_per_100g: 0.3, carbs_per_100g: 28, fiber_per_100g: 0.4,
      default_portion_grams: 150, default_portion_label: 'serving',
      preparation_state: 'cooked',
    }));
    db.portions.set(14, [{ unit: 'bowl', grams: 150, is_default: true, confidence: 1 }]);

    // Raw rice (new, prepState='raw', 365/100g). Has a default portion so
    // no-unit inputs like "Raw rice cooked" resolve instead of landing in
    // unresolved_items.
    db.foods.set(15, makeFood({
      id: 15, canonical_name: 'raw rice', display_name: 'Rice, raw (uncooked)',
      category: 'rice', kcal_per_100g: 365, protein_per_100g: 7,
      fat_per_100g: 0.7, carbs_per_100g: 80, fiber_per_100g: 1.3,
      preparation_state: 'raw',
      default_portion_grams: 100, default_portion_label: '100g',
    }));

    // Cooked chicken breast (76, prepState='cooked')
    db.foods.set(76, makeFood({
      id: 76, canonical_name: 'chicken breast', display_name: 'Chicken breast, cooked',
      category: 'nonveg', kcal_per_100g: 165, protein_per_100g: 31,
      fat_per_100g: 3.6, carbs_per_100g: 0, fiber_per_100g: 0,
      default_portion_grams: 100, default_portion_label: '100g',
      preparation_state: 'cooked',
    }));

    // Raw chicken breast (77, prepState='raw' AFTER the migration fix)
    db.foods.set(77, makeFood({
      id: 77, canonical_name: 'raw chicken breast', display_name: 'Chicken breast, raw',
      category: 'nonveg', kcal_per_100g: 120, protein_per_100g: 22.5,
      fat_per_100g: 2.6, carbs_per_100g: 0, fiber_per_100g: 0,
      default_portion_grams: 100, default_portion_label: '100g',
      preparation_state: 'raw',
    }));

    // Soya chunks dry (717, prepState='raw')
    db.foods.set(717, makeFood({
      id: 717, canonical_name: 'soya chunks dry', display_name: 'Soya chunks, dry (raw)',
      category: 'legume', kcal_per_100g: 336, protein_per_100g: 52,
      fat_per_100g: 0.5, carbs_per_100g: 33, fiber_per_100g: 13,
      default_portion_grams: 50, default_portion_label: 'dry',
      preparation_state: 'raw',
    }));
    db.portions.set(717, [
      { unit: 'g', grams: 1, is_default: false, confidence: 1 },
      { unit: 'piece', grams: 50, is_default: true, confidence: 1 },
    ]);

    // Soya chunks curry (45, prepState='cooked')
    db.foods.set(45, makeFood({
      id: 45, canonical_name: 'soya chunks curry', display_name: 'Soya chunks curry',
      category: 'legume', kcal_per_100g: 180, protein_per_100g: 22,
      fat_per_100g: 6, carbs_per_100g: 10, fiber_per_100g: 4,
      default_portion_grams: 150, default_portion_label: 'serving',
      preparation_state: 'cooked', oil_included: true,
    }));
    db.portions.set(45, [
      { unit: 'bowl', grams: 150, is_default: true, confidence: 1 },
    ]);

    // Cooked dal (30, prepState='cooked')
    db.foods.set(30, makeFood({
      id: 30, canonical_name: 'dal', display_name: 'Dal, cooked',
      category: 'dal', kcal_per_100g: 116, protein_per_100g: 7.2,
      fat_per_100g: 0.5, carbs_per_100g: 20.9, fiber_per_100g: 4,
      default_portion_grams: 150, default_portion_label: 'serving',
      preparation_state: 'cooked',
    }));
    db.portions.set(30, [{ unit: 'bowl', grams: 150, is_default: true, confidence: 1 }]);

    // Bare 'soya chunks' alias → 717
    db.aliases.set('soya chunks', {
      alias: 'soya chunks', food_id: 717, portion_grams: null,
      portion_unit: null, confidence: 0.9,
    });
    // 'raw dal' alias → 30 (conflict path)
    db.aliases.set('raw dal', {
      alias: 'raw dal', food_id: 30, portion_grams: null,
      portion_unit: null, confidence: 0.85,
    });

    return db;
  }

  // ── T-BASIS-01..03: rice ────────────────────────────────────────────────
  it('T-BASIS-01: 100g rice → cooked, "Assumed cooked weight ..."', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '100g rice', mealType: 'lunch' },
      setupBasisDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(14);
    expect(r.items[0].weight_basis).toBe('cooked');
    expect(r.items[0].user_stated_state).toBe('none');
    expect(r.items[0].assumed_state).toBe('cooked');
    expect(r.assumptions).toContain(
      "Assumed cooked weight. If you weighed it before cooking, add 'raw'.",
    );
  });

  it('T-BASIS-02: 100g raw rice → raw rice, "Raw weight before cooking used."', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '100g raw rice', mealType: 'lunch' },
      setupBasisDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(15);
    expect(r.items[0].canonical_name).toBe('raw rice');
    expect(r.items[0].weight_basis).toBe('raw');
    expect(r.items[0].user_stated_state).toBe('raw');
    expect(r.items[0].assumed_state).toBeNull();
    expect(r.assumptions).toContain('Raw weight before cooking used.');
  });

  it('T-BASIS-03: 100g cooked rice → "Cooked weight used." (not Assumed)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '100g cooked rice', mealType: 'lunch' },
      setupBasisDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(14);
    expect(r.items[0].weight_basis).toBe('cooked');
    expect(r.items[0].user_stated_state).toBe('cooked');
    expect(r.assumptions).toContain('Cooked weight used.');
    expect(r.assumptions).not.toContain(
      "Assumed cooked weight. If you weighed it before cooking, add 'raw'.",
    );
  });

  // ── T-BASIS-04..05: chicken breast ─────────────────────────────────────
  it('T-BASIS-04: 100g raw chicken breast cooked → raw entity, raw-then-cooked message', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '100g raw chicken breast cooked', mealType: 'lunch' },
      setupBasisDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(77);
    expect(r.items[0].canonical_name).toBe('raw chicken breast');
    expect(r.items[0].weight_basis).toBe('raw');
    expect(r.items[0].user_stated_state).toBe('raw');
    expect(r.items[0].was_ambiguous).toBe(false);
    expect(r.items[0].requires_confirmation).toBe(false);
    expect(r.assumptions).toContain(
      'Raw weight before cooking used. Example: 100g raw chicken breast cooked.',
    );
  });

  it('T-BASIS-05: 150g chicken breast cooked → cooked entity, "Cooked weight used."', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '150g chicken breast cooked', mealType: 'lunch' },
      setupBasisDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(76);
    expect(r.items[0].weight_basis).toBe('cooked');
    expect(r.items[0].user_stated_state).toBe('cooked');
    expect(r.assumptions).toContain('Cooked weight used.');
  });

  // ── T-BASIS-06..07: soya ────────────────────────────────────────────────
  it('T-BASIS-06: 50g soya chunks → dry/raw entity via bare alias', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '50g soya chunks', mealType: 'lunch' },
      setupBasisDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(717);
    expect(r.items[0].canonical_name).toBe('soya chunks dry');
    expect(r.items[0].weight_basis).toBe('raw');
    expect(r.items[0].user_stated_state).toBe('none');
    expect(r.items[0].assumed_state).toBe('raw');
    expect(r.assumptions).toContain(
      "Dry/raw soya weight used. For cooked soya curry, log '1 bowl soya chunks curry'.",
    );
  });

  it('T-BASIS-07: 1 bowl soya chunks curry → curry, "Cooked/as-served weight used."', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl soya chunks curry', mealType: 'lunch' },
      setupBasisDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(45);
    expect(r.items[0].weight_basis).toBe('cooked');
    expect(r.items[0].user_stated_state).toBe('none');
    expect(r.items[0].assumed_state).toBe('cooked');
    expect(r.assumptions).toContain('Cooked/as-served weight used.');
  });

  // ── T-BASIS-08..09: conflicts ──────────────────────────────────────────
  it('T-BASIS-08: Raw soya chunks curry → conflict, require confirmation', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'Raw soya chunks curry', mealType: 'lunch' },
      setupBasisDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(45);
    expect(r.items[0].was_ambiguous).toBe(true);
    expect(r.items[0].requires_confirmation).toBe(true);
    expect(r.needs_confirmation).toBe(true);
    expect(r.kb_confidence).toBeLessThanOrEqual(0.5);
    expect(r.assumptions?.some((a) => a.startsWith("You said 'raw' but"))).toBe(true);
  });

  it('T-BASIS-09: 100g raw dal → conflict (no raw dal entity)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '100g raw dal', mealType: 'lunch' },
      setupBasisDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(30);
    expect(r.items[0].was_ambiguous).toBe(true);
    expect(r.items[0].requires_confirmation).toBe(true);
    expect(r.assumptions?.some((a) => a.startsWith("You said 'raw' but"))).toBe(true);
  });

  // ── T-BASIS-10: no-message case ────────────────────────────────────────
  it('T-BASIS-10: 1 bowl dal → no basis assumption (portion reference, not grams)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal', mealType: 'lunch' },
      setupBasisDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(30);
    expect(r.items[0].weight_basis).toBe('cooked');
    expect(r.items[0].user_stated_state).toBe('none');
    expect(r.items[0].assumed_state).toBe('cooked');
    expect(r.items[0].basis_assumption).toBeNull();
    const basisMessages = (r.assumptions ?? []).filter(
      (a) =>
        a.includes('Assumed cooked weight') ||
        a.includes('Raw weight') ||
        a.includes('Cooked weight') ||
        a.includes('Cooked/as-served weight'),
    );
    expect(basisMessages).toEqual([]);
  });

  // ── T-BASIS-11: gram form works the same ───────────────────────────────
  it('T-BASIS-11: soya chunks 50g → same as T-BASIS-06 (word order robust)', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'soya chunks 50g', mealType: 'lunch' },
      setupBasisDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(717);
    expect(r.assumptions).toContain(
      "Dry/raw soya weight used. For cooked soya curry, log '1 bowl soya chunks curry'.",
    );
  });

  // ── T-BASIS-12: raw rice cooked = valid raw-then-cooked ────────────────
  it('T-BASIS-12: Raw rice cooked → valid raw-then-cooked, NOT a conflict', async () => {
    const r = await resolve(
      { userId: TEST_USER, rawText: 'Raw rice cooked', mealType: 'lunch' },
      setupBasisDb(), TEST_CONFIG,
    );
    expect(r.items[0].food_id).toBe(15);
    expect(r.items[0].weight_basis).toBe('raw');
    expect(r.items[0].was_ambiguous).toBe(false);
    expect(r.items[0].requires_confirmation).toBe(false);
    expect(r.assumptions).toContain(
      'Assumed 100g raw rice. Raw weight before cooking used.',
    );
  });
});

// =============================================================================
// 2026-11-22 — raw-vs-cooked basis + assumption messages (T-BASIS-*).
// =============================================================================
describe('foodResolverV2 — raw-vs-cooked basis (2026-11-22)', () => {
  function setupBasisDb(): FakeDb {
    const db = new FakeDb();

    // Cooked rice (id 14, mirrors prod)
    db.foods.set(14, makeFood({
      id: 14, canonical_name: 'rice', display_name: 'Rice, cooked',
      category: 'grain', kcal_per_100g: 130, protein_per_100g: 2.7,
      fat_per_100g: 0.3, carbs_per_100g: 28, fiber_per_100g: 0.4,
      default_portion_grams: 150, default_portion_label: '1 bowl',
      preparation_state: 'cooked',
    }));
    db.portions.set(14, [{ unit: 'bowl', grams: 150, is_default: true, confidence: 1 }]);

    // Raw rice (mirrors a to-be-created entity)
    db.foods.set(15, makeFood({
      id: 15, canonical_name: 'raw rice', display_name: 'Rice, raw',
      category: 'grain', kcal_per_100g: 365, protein_per_100g: 7,
      fat_per_100g: 0.7, carbs_per_100g: 80, fiber_per_100g: 1.3,
      default_portion_grams: 100, default_portion_label: '100g',
      preparation_state: 'raw',
    }));

    // Cooked chicken breast (id 102)
    db.foods.set(102, makeFood({
      id: 102, canonical_name: 'chicken breast', display_name: 'Chicken breast, cooked',
      category: 'nonveg', kcal_per_100g: 165, protein_per_100g: 31,
      fat_per_100g: 3.6, carbs_per_100g: 0, fiber_per_100g: 0,
      default_portion_grams: 100, default_portion_label: '100g',
      preparation_state: 'cooked',
    }));

    // Raw chicken breast (id 103)
    db.foods.set(103, makeFood({
      id: 103, canonical_name: 'raw chicken breast', display_name: 'Chicken breast, raw',
      category: 'nonveg', kcal_per_100g: 120, protein_per_100g: 22.5,
      fat_per_100g: 2.6, carbs_per_100g: 0, fiber_per_100g: 0,
      default_portion_grams: 100, default_portion_label: '100g',
      preparation_state: 'raw',
    }));

    // Dry soya chunks (id 200)
    db.foods.set(200, makeFood({
      id: 200, canonical_name: 'soya chunks dry', display_name: 'Soya chunks, dry (raw)',
      category: 'legume', kcal_per_100g: 336, protein_per_100g: 52,
      fat_per_100g: 0.5, carbs_per_100g: 33, fiber_per_100g: 13,
      default_portion_grams: 50, default_portion_label: 'dry',
      preparation_state: 'raw',
    }));
    db.portions.set(200, [
      { unit: 'g', grams: 1, is_default: false, confidence: 1 },
      { unit: 'piece', grams: 50, is_default: true, confidence: 1 },
    ]);

    // Soya chunks curry (id 45)
    db.foods.set(45, makeFood({
      id: 45, canonical_name: 'soya chunks curry', display_name: 'Soya chunks curry',
      category: 'legume', kcal_per_100g: 180, protein_per_100g: 22,
      fat_per_100g: 6, carbs_per_100g: 10, fiber_per_100g: 4,
      default_portion_grams: 150, default_portion_label: 'serving',
      preparation_state: 'cooked', oil_included: true,
    }));
    db.portions.set(45, [
      { unit: 'bowl', grams: 150, is_default: true, confidence: 1 },
      { unit: 'katori', grams: 100, is_default: false, confidence: 1 },
      { unit: 'cup', grams: 150, is_default: false, confidence: 1 },
    ]);

    // Cooked dal (id 34)
    db.foods.set(34, makeFood({
      id: 34, canonical_name: 'dal', display_name: 'Dal, cooked',
      category: 'dal', kcal_per_100g: 116, protein_per_100g: 7.2,
      fat_per_100g: 0.4, carbs_per_100g: 20, fiber_per_100g: 4,
      default_portion_grams: 150, default_portion_label: '1 bowl',
      preparation_state: 'cooked',
    }));
    db.portions.set(34, [{ unit: 'bowl', grams: 150, is_default: true, confidence: 1 }]);

    // Aliases: soya chunks → soya chunks dry (bare); bowl soya chunks → curry
    db.aliases.set('soya chunks', {
      alias: 'soya chunks', food_id: 200, portion_grams: null, portion_unit: null, confidence: 0.95,
    });
    db.aliases.set('bowl soya chunks', {
      alias: 'bowl soya chunks', food_id: 45, portion_grams: null, portion_unit: null, confidence: 0.95,
    });

    return db;
  }

  describe('rice', () => {
    it('T-BASIS-01: 100g rice → cooked, "Assumed cooked weight"', async () => {
      const r = await resolve(
        { userId: TEST_USER, rawText: '100g rice', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(14);
      expect(r.items[0].weight_basis).toBe('cooked');
      expect(r.items[0].user_stated_state).toBe('none');
      expect(r.items[0].assumed_state).toBe('cooked');
      expect(r.assumptions).toContain(
        "Assumed cooked weight. If you weighed it before cooking, add 'raw'.",
      );
    });

    it('T-BASIS-02: 100g raw rice → raw rice entity, "Raw weight before cooking used."', async () => {
      const r = await resolve(
        { userId: TEST_USER, rawText: '100g raw rice', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(15);
      expect(r.items[0].canonical_name).toBe('raw rice');
      expect(r.items[0].weight_basis).toBe('raw');
      expect(r.items[0].user_stated_state).toBe('raw');
      expect(r.items[0].assumed_state).toBeNull();
      expect(r.assumptions).toContain('Raw weight before cooking used.');
    });

    it('T-BASIS-03: 100g cooked rice → "Cooked weight used." (not Assumed)', async () => {
      const r = await resolve(
        { userId: TEST_USER, rawText: '100g cooked rice', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(14);
      expect(r.items[0].weight_basis).toBe('cooked');
      expect(r.items[0].user_stated_state).toBe('cooked');
      expect(r.assumptions).toContain('Cooked weight used.');
      expect(r.assumptions).not.toContain(
        "Assumed cooked weight. If you weighed it before cooking, add 'raw'.",
      );
    });
  });

  describe('chicken breast', () => {
    it('T-BASIS-04: 100g raw chicken breast cooked → raw entity, raw-then-cooked message', async () => {
      const r = await resolve(
        { userId: TEST_USER, rawText: '100g raw chicken breast cooked', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(103);
      expect(r.items[0].canonical_name).toBe('raw chicken breast');
      expect(r.items[0].weight_basis).toBe('raw');
      expect(r.items[0].user_stated_state).toBe('raw');
      expect(r.assumptions).toContain(
        'Raw weight before cooking used. Example: 100g raw chicken breast cooked.',
      );
    });

    it('T-BASIS-05: 150g chicken breast cooked → cooked entity, "Cooked weight used."', async () => {
      const r = await resolve(
        { userId: TEST_USER, rawText: '150g chicken breast cooked', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(102);
      expect(r.items[0].weight_basis).toBe('cooked');
      expect(r.items[0].user_stated_state).toBe('cooked');
      expect(r.assumptions).toContain('Cooked weight used.');
    });
  });

  describe('soya chunks', () => {
    it('T-BASIS-06: 50g soya chunks → dry/raw entity (via alias), dry-soya message', async () => {
      const r = await resolve(
        { userId: TEST_USER, rawText: '50g soya chunks', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(200);
      expect(r.items[0].canonical_name).toBe('soya chunks dry');
      expect(r.items[0].weight_basis).toBe('raw');
      expect(r.items[0].user_stated_state).toBe('none');
      expect(r.items[0].assumed_state).toBe('raw');
      expect(r.assumptions).toContain(
        "Dry/raw soya weight used. For cooked soya curry, log '1 bowl soya chunks curry'.",
      );
    });

    it('T-BASIS-07: 1 bowl soya chunks curry → curry entity, "Cooked/as-served weight used."', async () => {
      const r = await resolve(
        { userId: TEST_USER, rawText: '1 bowl soya chunks curry', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(45);
      expect(r.items[0].weight_basis).toBe('cooked');
      expect(r.items[0].user_stated_state).toBe('none');
      expect(r.assumptions).toContain('Cooked/as-served weight used.');
    });
  });

  describe('conflicts', () => {
    it('T-BASIS-08: Raw soya chunks curry → conflict, require confirmation', async () => {
      const r = await resolve(
        { userId: TEST_USER, rawText: 'Raw soya chunks curry', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(45);
      expect(r.items[0].was_ambiguous).toBe(true);
      expect(r.items[0].requires_confirmation).toBe(true);
      expect(r.needs_confirmation).toBe(true);
      expect(r.assumptions?.some((a) => a.startsWith("You said 'raw' but"))).toBe(true);
    });

    it('T-BASIS-09: 100g raw dal → conflict (no raw dal entity), require confirmation', async () => {
      const r = await resolve(
        { userId: TEST_USER, rawText: '100g raw dal', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(34);
      expect(r.items[0].was_ambiguous).toBe(true);
      expect(r.items[0].requires_confirmation).toBe(true);
      expect(r.assumptions?.some((a) => a.startsWith("You said 'raw' but"))).toBe(true);
    });
  });

  describe('no-message cases', () => {
    it('T-BASIS-10: 1 bowl dal → cooked dal, NO assumption (portion reference, not grams)', async () => {
      const r = await resolve(
        { userId: TEST_USER, rawText: '1 bowl dal', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(34);
      expect(r.items[0].weight_basis).toBe('cooked');
      expect(r.items[0].user_stated_state).toBe('none');
      const basisMessages = (r.assumptions ?? []).filter(
        (a) =>
          a.includes('Assumed cooked weight') ||
          a.includes('Raw weight') ||
          a.includes('Cooked weight') ||
          a.includes('Cooked/as-served weight'),
      );
      expect(basisMessages).toEqual([]);
    });

    it('T-BASIS-11: 50g soya chunks (gram form) → same entity + message as T-BASIS-06', async () => {
      const r = await resolve(
        { userId: TEST_USER, rawText: 'soya chunks 50g', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(200);
      expect(r.assumptions).toContain(
        "Dry/raw soya weight used. For cooked soya curry, log '1 bowl soya chunks curry'.",
      );
    });

    it('T-BASIS-12: Raw rice cooked → conflict on cooked-dish-matched-to-raw-input', async () => {
      // User typed "raw rice cooked". prepStrip → food_name='raw rice';
      // basis='raw'. Matches raw rice (15). No conflict — valid raw-then-cooked.
      // This test locks that valid case is NOT a conflict.
      const r = await resolve(
        { userId: TEST_USER, rawText: 'Raw rice cooked', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(15);
      expect(r.items[0].was_ambiguous).toBe(false);
      expect(r.items[0].requires_confirmation).toBe(false);
      expect(r.assumptions).toContain(
        'Assumed 100g raw rice. Raw weight before cooking used.',
      );
    });
  });
    describe('needs_confirmation contract (2026-11-22b)', () => {
    it('T-CONFIRM-01: conflict case sets needs_confirmation true', async () => {
      const r = await resolve(
        { userId: TEST_USER, rawText: 'Raw soya chunks curry', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].requires_confirmation).toBe(true);
      expect(r.needs_confirmation).toBe(true);
      expect(r.was_ambiguous).toBe(true);
    });

    it('T-CONFIRM-02: non-conflict explicit cooked sets needs_confirmation false', async () => {
      const r = await resolve(
        { userId: TEST_USER, rawText: '100g cooked rice', mealType: 'lunch' },
        setupBasisDb(), TEST_CONFIG,
      );
      expect(r.items[0].requires_confirmation).toBe(false);
      expect(r.needs_confirmation).toBe(false);
      expect(r.was_ambiguous).toBe(false);
    });
  });
});


// =============================================================================
// 2026-11-20 meal-parsing fixes (T-PARSE-*).
// See supabase/migrations/20261120000000_meal_parsing_fixes.sql and the
// state/entity-mismatch flag added to buildResolvedItem.
// =============================================================================
describe('foodResolverV2 — ambiguity <2 candidates (2026-11-22b)', () => {
  it('T-AMBIG-01: term in ambiguous_terms but <2 candidates does NOT flag', async () => {
    const db = setupDb();
    // 'dal' is in ambiguity map but only has ONE candidate row.
    db.ambiguity.set('dal', [{ food_id: 34, rank: 0 }]);

    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );

    expect(r.items[0].food_id).toBe(34);
    expect(r.items[0].was_ambiguous).toBe(false);
    expect(r.items[0].requires_confirmation).toBe(false);
    expect(r.was_ambiguous).toBe(false);
  });

  it('T-AMBIG-02: term with 2+ candidates still flags', async () => {
    const db = setupDb();
    // Default setup has 2 candidates (34, 35) → still flags.
    const r = await resolve(
      { userId: TEST_USER, rawText: '1 bowl dal', mealType: 'lunch' },
      db,
      TEST_CONFIG,
    );
    expect(r.items[0].was_ambiguous).toBe(true);
    expect(r.items[0].requires_confirmation).toBe(true);
  });
});
describe('foodResolverV2 — meal-parsing fixes (2026-11-20)', () => {
  function setupEggSoyaDb(): FakeDb {
    const db = new FakeDb();

    db.foods.set(200, makeFood({
      id: 200, canonical_name: 'egg white boiled', display_name: 'Egg white, boiled',
      category: 'egg', kcal_per_100g: 52, protein_per_100g: 10.9,
      fat_per_100g: 0.2, carbs_per_100g: 0.7, fiber_per_100g: 0,
      default_portion_grams: 33, default_portion_label: '1 piece',
    }));
    db.portions.set(200, [{ unit: 'piece', grams: 33, is_default: true, confidence: 1 }]);

    db.foods.set(201, makeFood({
      id: 201, canonical_name: 'egg boiled', display_name: 'Egg, boiled',
      category: 'egg', kcal_per_100g: 155, protein_per_100g: 13,
      fat_per_100g: 11, carbs_per_100g: 1.1, fiber_per_100g: 0,
      default_portion_grams: 50, default_portion_label: '1 piece',
    }));
    db.portions.set(201, [{ unit: 'piece', grams: 50, is_default: true, confidence: 1 }]);

    db.foods.set(202, makeFood({
      id: 202, canonical_name: 'rice', display_name: 'Rice, cooked',
      category: 'grain', kcal_per_100g: 130, protein_per_100g: 2.7,
      fat_per_100g: 0.3, carbs_per_100g: 28, fiber_per_100g: 0.4,
      default_portion_grams: 150, default_portion_label: '1 bowl',
    }));
    db.portions.set(202, [{ unit: 'bowl', grams: 150, is_default: true, confidence: 1 }]);

    db.foods.set(203, makeFood({
      id: 203, canonical_name: 'soya chunks dry', display_name: 'Soya chunks, dry',
      category: 'legume', kcal_per_100g: 336, protein_per_100g: 52,
      fat_per_100g: 0.5, carbs_per_100g: 33, fiber_per_100g: 13,
      default_portion_grams: 50, default_portion_label: '50g',
    }));
    db.portions.set(203, [{ unit: 'g', grams: 1, is_default: true, confidence: 1 }]);

    db.foods.set(204, makeFood({
      id: 204, canonical_name: 'soya chunks curry', display_name: 'Soya chunks curry',
      category: 'legume', kcal_per_100g: 180, protein_per_100g: 14,
      fat_per_100g: 8, carbs_per_100g: 15, fiber_per_100g: 4,
      default_portion_grams: 150, default_portion_label: '1 bowl',
      oil_included: true,
    }));
    db.portions.set(204, [{ unit: 'bowl', grams: 150, is_default: true, confidence: 1 }]);

    db.foods.set(205, makeFood({
      id: 205, canonical_name: 'potato boiled', display_name: 'Potato, boiled',
      category: 'vegetable', kcal_per_100g: 87, protein_per_100g: 1.9,
      fat_per_100g: 0.1, carbs_per_100g: 20, fiber_per_100g: 1.8,
      default_portion_grams: 100, default_portion_label: '100g',
    }));
    db.portions.set(205, [{ unit: 'g', grams: 1, is_default: true, confidence: 1 }]);

    db.foods.set(206, makeFood({
      id: 206, canonical_name: 'oil', display_name: 'Oil (vegetable)',
      category: 'oil', kcal_per_100g: 884, protein_per_100g: 0,
      fat_per_100g: 100, carbs_per_100g: 0, fiber_per_100g: 0,
      default_portion_grams: 14, default_portion_label: '1 tbsp',
      oil_included: true,
    }));
    db.portions.set(206, [
      { unit: 'tbsp', grams: 14, is_default: true, confidence: 1 },
      { unit: 'tsp', grams: 5, is_default: false, confidence: 1 },
    ]);

    const alias = (key: string, food_id: number, confidence = 0.95): void => {
      db.aliases.set(key, { alias: key, food_id, portion_grams: null, portion_unit: null, confidence });
    };
    // Egg white — must NOT hit 201 (whole egg) or 202 (rice)
    alias('egg white', 200); alias('egg whites', 200);
    alias('white egg', 200); alias('white eggs', 200);
    alias('boiled egg white', 200); alias('boiled egg whites', 200);
    alias('boiled white eggs', 200); alias('egg white boiled', 200);
    alias('egg whites boiled', 200);
    alias('cooked egg white', 200); alias('egg white cooked', 200);
    // Soya dry — must hit 203, not 204
    alias('raw soya chunks', 203); alias('raw soya chunk', 203);
    alias('dry soya chunks', 203); alias('dry soya chunk', 203);
    alias('soya chunks raw', 203); alias('soya chunks dry', 203);
    // Soya curry — must hit 204
    alias('soya curry', 204); alias('soya chunk curry', 204);
    // Potato cooked — must hit 205
    alias('cooked potato', 205); alias('boiled potato', 205);
    alias('potato strips', 205); alias('cooked potato strips', 205);

    return db;
  }

  describe('T-PARSE-01..03: egg-white normalization', () => {
    it('T-PARSE-01: "2 boiled egg white" → egg white boiled, NOT rice', async () => {
      const db = setupEggSoyaDb();
      const r = await resolve(
        { userId: TEST_USER, rawText: '2 boiled egg white', mealType: 'breakfast' },
        db, TEST_CONFIG,
      );
      expect(r.items).toHaveLength(1);
      expect(r.items[0].food_id).toBe(200);
      expect(r.items[0].canonical_name).toBe('egg white boiled');
      expect(r.items[0].canonical_name).not.toBe('rice');
      expect(r.items[0].fat).toBeLessThan(1);
    });

    it('T-PARSE-02: "2 boiled white eggs" → egg white boiled, NOT whole egg', async () => {
      const db = setupEggSoyaDb();
      const r = await resolve(
        { userId: TEST_USER, rawText: '2 boiled white eggs', mealType: 'breakfast' },
        db, TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(200);
      expect(r.items[0].food_id).not.toBe(201);
    });

    it('T-PARSE-03: "2 egg whites boiled" → regression guard, same entity', async () => {
      const db = setupEggSoyaDb();
      const r = await resolve(
        { userId: TEST_USER, rawText: '2 egg whites boiled', mealType: 'breakfast' },
        db, TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(200);
    });
  });

  describe('T-PARSE-04: potato + oil', () => {
    it('"Potato strips cooked 50g with 1 tbsp oil" → ~168 kcal, not 290', async () => {
      const db = setupEggSoyaDb();
      const r = await resolve(
        { userId: TEST_USER, rawText: 'Potato strips cooked 50g with 1 tbsp oil', mealType: 'lunch' },
        db, TEST_CONFIG,
      );
      expect(r.items).toHaveLength(2);
      const oil = r.items.find((i) => i.food_id === 206);
      const potato = r.items.find((i) => i.food_id === 205);
      expect(oil).toBeDefined();
      expect(potato).toBeDefined();
      expect(oil!.grams).toBe(14);
      expect(potato!.grams).toBe(50);
      expect(r.totals.kcal).toBeGreaterThanOrEqual(150);
      expect(r.totals.kcal).toBeLessThanOrEqual(190);
      expect(r.totals.fat).toBeGreaterThanOrEqual(13);
      expect(r.totals.fat).toBeLessThanOrEqual(16);
    });
  });

  describe('T-PARSE-05..07: soya dry-vs-curry', () => {
    it('T-PARSE-05: "Raw soya chunks cooked" → soya chunks dry', async () => {
      const db = setupEggSoyaDb();
      const r = await resolve(
        { userId: TEST_USER, rawText: 'Raw soya chunks cooked', mealType: 'lunch' },
        db, TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(203);
      expect(r.items[0].weight_basis).toBe('raw');
    });

    it('T-PARSE-06: "50g dry soya chunks" → soya chunks dry, ~168 kcal', async () => {
      const db = setupEggSoyaDb();
      const r = await resolve(
        { userId: TEST_USER, rawText: '50g dry soya chunks', mealType: 'lunch' },
        db, TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(203);
      expect(r.items[0].grams).toBe(50);
      expect(r.items[0].kcal).toBeGreaterThanOrEqual(160);
      expect(r.items[0].kcal).toBeLessThanOrEqual(175);
    });

    it('T-PARSE-07: "soya chunks curry" → soya chunks curry', async () => {
      const db = setupEggSoyaDb();
      const r = await resolve(
        { userId: TEST_USER, rawText: 'soya chunks curry', mealType: 'lunch' },
        db, TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(204);
    });
  });

  describe('T-PARSE-08: roti alias', () => {
    it('"1 roti" → roti (not Western bread)', async () => {
      const db = setupEggSoyaDb();
      db.foods.set(5, makeFood({
        id: 5, canonical_name: 'roti', category: 'bread',
        kcal_per_100g: 297, default_portion_grams: 40, default_portion_label: '1 piece',
      }));
      db.portions.set(5, [{ unit: 'piece', grams: 40, is_default: true, confidence: 1 }]);
      db.foods.set(300, makeFood({
        id: 300, canonical_name: 'white bread', category: 'bread',
        kcal_per_100g: 265, default_portion_grams: 28, default_portion_label: '1 slice',
      }));
      const r = await resolve(
        { userId: TEST_USER, rawText: '1 roti', mealType: 'breakfast' },
        db, TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(5);
    });
  });

  describe('T-PARSE-10: raw rice basis', () => {
    it('"100g raw rice" → weight_basis=raw', async () => {
      const db = setupEggSoyaDb();
      db.foods.set(301, makeFood({
        id: 301, canonical_name: 'raw rice', category: 'grain',
        kcal_per_100g: 365, protein_per_100g: 7,
        fat_per_100g: 0.7, carbs_per_100g: 80, fiber_per_100g: 1.3,
        default_portion_grams: 100, default_portion_label: '100g',
      }));
      const r = await resolve(
        { userId: TEST_USER, rawText: '100g raw rice', mealType: 'lunch' },
        db, TEST_CONFIG,
      );
      expect(r.items[0].weight_basis).toBe('raw');
      expect(r.items[0].kcal).toBeGreaterThanOrEqual(340);
      expect(r.items[0].kcal).toBeLessThanOrEqual(370);
    });
  });

  describe('T-PARSE-12: 1 tbsp oil = 14g / ~124 kcal', () => {
    it('"1 tbsp oil" → 14g, ~124 kcal, 14g fat', async () => {
      const db = setupEggSoyaDb();
      const r = await resolve(
        { userId: TEST_USER, rawText: '1 tbsp oil', mealType: 'lunch' },
        db, TEST_CONFIG,
      );
      expect(r.items[0].grams).toBe(14);
      expect(r.items[0].kcal).toBe(124);
      expect(r.items[0].fat).toBe(14);
    });
  });

  describe('T-PARSE-13: state/entity mismatch fires ambiguity', () => {
    it('"raw soya curry" flags was_ambiguous (user said raw, matched curry)', async () => {
      const db = setupEggSoyaDb();
      // Force the resolver to match the curry: no dry alias for "soya curry"
      const r = await resolve(
        { userId: TEST_USER, rawText: 'raw soya curry', mealType: 'lunch' },
        db, TEST_CONFIG,
      );
      expect(r.items[0].food_id).toBe(204);
      expect(r.items[0].was_ambiguous).toBe(true);
      expect(r.items[0].requires_confirmation).toBe(true);
      expect(r.needs_confirmation).toBe(true);
      expect(r.kb_confidence).toBeLessThanOrEqual(0.5);
    });
  });
});
