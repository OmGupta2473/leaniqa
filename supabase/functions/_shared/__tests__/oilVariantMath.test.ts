/**
 * 2026-12-04 — oil-variant macro math.
 * Verifies that applying a variant to a log adds the correct deltas scaled
 * to the logged grams, and that the resolver surfaces the assumption_text.
 */

import { describe, it, expect } from "vitest";
import {
  resolve,
  DEFAULT_RESOLVER_CONFIG,
  type ResolverDb,
  type FoodRow,
} from "../foodResolverV2";
import type { FoodPortionRow } from "../portionLookup";
import type { FoodVariantRow } from "../foodVariants";

const USER = "test-user";

function food(o: Partial<FoodRow> & { id: number; canonical_name: string }): FoodRow {
  return {
    source: "curated",
    source_id: `curated:${o.canonical_name}`,
    source_rank: 0,
    display_name: o.canonical_name,
    search_name: o.canonical_name,
    category: "dal",
    kcal_per_100g: 116,
    protein_per_100g: 7.2,
    fat_per_100g: 0.4,
    carbs_per_100g: 20,
    fiber_per_100g: 4,
    default_portion_grams: null,
    default_portion_label: null,
    is_ambiguous: false,
    oil_included: false,
    oil_per_100g: null,
    provenance: null,
    review_status: "provisional",
    ...o,
  };
}

class FakeDb implements ResolverDb {
  foods = new Map<number, FoodRow>();
  portions = new Map<number, FoodPortionRow[]>();
  variants = new Map<number, FoodVariantRow[]>();
  async getFoodByCanonicalName(n: string): Promise<FoodRow | null> {
    for (const f of this.foods.values()) if (f.canonical_name === n) return f;
    return null;
  }
  async getFoodsByIds(ids: number[]): Promise<FoodRow[]> {
    return ids.map((id) => this.foods.get(id)).filter((x): x is FoodRow => !!x);
  }
  async getAliasByKey(): Promise<null> { return null; }
  async fuzzySearchAliases(): Promise<[]> { return []; }
  async fuzzySearchFoods(): Promise<[]> { return []; }
  async getAmbiguousCandidates(): Promise<[]> { return []; }
  async getMemoryEntry(): Promise<null> { return null; }
  async upsertMemoryEntry(): Promise<void> {}
  async getPopularMeal(): Promise<null> { return null; }
  async getFoodPortions(id: number): Promise<FoodPortionRow[]> {
    return this.portions.get(id) ?? [];
  }
  async getAllAmbiguousTerms(): Promise<string[]> { return []; }
  async getFoodVariants(id: number): Promise<FoodVariantRow[]> {
    return this.variants.get(id) ?? [];
  }
}

const CONFIG = { ...DEFAULT_RESOLVER_CONFIG, memoryReadEnabled: false, memoryWriteEnabled: false };

function dalWithVariants(): { db: FakeDb; foodId: number } {
  const db = new FakeDb();
  const f = food({ id: 1, canonical_name: "dal" });
  db.foods.set(1, f);
  db.portions.set(1, [{ unit: "katori", grams: 120, is_default: true, confidence: 1 }]);
  db.variants.set(1, [
    {
      id: 1, base_food_id: 1, variant_slug: "with_tadka",
      display_label: "with tadka (1 tsp oil)",
      portion_grams: 120,
      kcal_delta: 40, protein_delta: 0, fat_delta: 4.5,
      carbs_delta: 0, fiber_delta: 0,
      oil_grams: 5,
      assumption_text: "Assumed: cooked, 1 katori, tadka with 1 tsp (5 g) oil",
      is_default: true, review_status: "verified",
    },
    {
      id: 2, base_food_id: 1, variant_slug: "no_oil",
      display_label: "no oil",
      portion_grams: 120,
      kcal_delta: 0, protein_delta: 0, fat_delta: 0,
      carbs_delta: 0, fiber_delta: 0,
      oil_grams: 0,
      assumption_text: "Assumed: cooked, 1 katori, no oil",
      is_default: false, review_status: "verified",
    },
  ]);
  return { db, foodId: 1 };
}

describe("oil-variant macro math", () => {
  it("applies the default (with_tadka) variant to a 1-katori dal", async () => {
    const { db } = dalWithVariants();
    const r = await resolve({ userId: USER, rawText: "1 katori dal", mealType: "lunch" }, db, CONFIG);
    expect(r.items).toHaveLength(1);
    const item = r.items[0];
    // Base: 116 * 1.2 = 139.2 → 139; variant delta: 40 * (120/120) = 40 → 179
    expect(item.kcal).toBe(179);
    // Base fat 0.4 * 1.2 = 0.48 → 0.5; variant 4.5 → 5.0
    expect(item.fat).toBe(5.0);
    expect(item.variant_slug).toBe("with_tadka");
    expect(item.oil_grams).toBe(5);
    expect(item.assumption_text).toBe(
      "Assumed: cooked, 1 katori, tadka with 1 tsp (5 g) oil",
    );
  });

  it("applies the no_oil variant when the user says 'no oil'", async () => {
    const { db } = dalWithVariants();
    const r = await resolve(
      { userId: USER, rawText: "1 katori dal no oil", mealType: "lunch" },
      db,
      CONFIG,
    );
    const item = r.items[0];
    expect(item.kcal).toBe(139); // 139.2 rounded
    expect(item.variant_slug).toBe("no_oil");
    expect(item.oil_grams).toBe(0);
  });

  it("scales variant delta to half-portion", async () => {
    const { db } = dalWithVariants();
    const r = await resolve(
      { userId: USER, rawText: "0.5 katori dal", mealType: "lunch" },
      db,
      CONFIG,
    );
    const item = r.items[0];
    // Base 116 * 0.6 = 69.6 → 70; variant 40 * 0.5 = 20 → 90
    expect(item.kcal).toBe(90);
    // Base fat 0.4 * 0.6 = 0.24; variant 4.5 * 0.5 = 2.25; total 2.49 → 2.5
    expect(item.fat).toBe(2.5);
  });

  it("variant assumption_text appears in top-level assumptions", async () => {
    const { db } = dalWithVariants();
    const r = await resolve({ userId: USER, rawText: "1 katori dal", mealType: "lunch" }, db, CONFIG);
    expect(r.assumptions).toContain(
      "Assumed: cooked, 1 katori, tadka with 1 tsp (5 g) oil",
    );
  });

  it("without getFoodVariants, base macros apply and variant is null", async () => {
    const db = new FakeDb();
    db.foods.set(1, food({ id: 1, canonical_name: "dal" }));
    db.portions.set(1, [{ unit: "katori", grams: 120, is_default: true, confidence: 1 }]);
    // Deliberately do NOT implement getFoodVariants on this FakeDb.
    const noVariants: ResolverDb = {
      getFoodByCanonicalName: db.getFoodByCanonicalName.bind(db),
      getFoodsByIds: db.getFoodsByIds.bind(db),
      getAliasByKey: db.getAliasByKey.bind(db),
      fuzzySearchAliases: db.fuzzySearchAliases.bind(db),
      fuzzySearchFoods: db.fuzzySearchFoods.bind(db),
      getAmbiguousCandidates: db.getAmbiguousCandidates.bind(db),
      getMemoryEntry: db.getMemoryEntry.bind(db),
      upsertMemoryEntry: db.upsertMemoryEntry.bind(db),
      getPopularMeal: db.getPopularMeal.bind(db),
      getFoodPortions: db.getFoodPortions.bind(db),
      getAllAmbiguousTerms: db.getAllAmbiguousTerms.bind(db),
    };
    const r = await resolve({ userId: USER, rawText: "1 katori dal", mealType: "lunch" }, noVariants, CONFIG);
    expect(r.items[0].kcal).toBe(139);
    expect(r.items[0].variant_slug).toBeNull();
  });
});