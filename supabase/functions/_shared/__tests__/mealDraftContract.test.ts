/**
 * 2026-12-04 — shared meal-draft contract.
 * Every entry path (Type / Photo / Barcode / Custom) must produce a
 * ResolvedItem[] with the same shape. This test locks the contract by
 * exercising the seeded (AI/photo/barcode/custom) re-entry path.
 */

import { describe, it, expect } from "vitest";
import {
  resolve,
  DEFAULT_RESOLVER_CONFIG,
  type ResolverDb,
  type FoodRow,
  type ParsedItem,
} from "../foodResolverV2";
import type { FoodPortionRow } from "../portionLookup";

const USER = "test-user";

function food(o: Partial<FoodRow> & { id: number; canonical_name: string }): FoodRow {
  return {
    source: "curated",
    source_id: `curated:${o.canonical_name}`,
    source_rank: 0,
    display_name: o.canonical_name,
    search_name: o.canonical_name,
    category: "general",
    kcal_per_100g: 100,
    protein_per_100g: 1,
    fat_per_100g: 1,
    carbs_per_100g: 20,
    fiber_per_100g: 2,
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
}

const CONFIG = {
  ...DEFAULT_RESOLVER_CONFIG,
  memoryReadEnabled: false,
  memoryWriteEnabled: false,
};

describe("shared meal-draft contract — all entry paths produce ResolvedItem[]", () => {
  function setup(): FakeDb {
    const db = new FakeDb();
    db.foods.set(1, food({ id: 1, canonical_name: "roti", category: "bread" }));
    db.portions.set(1, [
      { unit: "piece", grams: 40, is_default: true, confidence: 1 },
    ]);
    return db;
  }

  const requiredFields = [
    "raw_text",
    "input_term",
    "canonical_name",
    "quantity",
    "unit",
    "grams",
    "kcal",
    "protein",
    "fat",
    "carbs",
    "fiber",
    "weight_basis",
    "quantity_source",
    "confidence",
    "layer",
    "resolution_type",
    "requires_confirmation",
    "oil_included",
    "oil_status",
    "oil_review_needed",
    "was_ambiguous",
    "kb_confidence",
  ] as const;

  it("Type path (raw text) produces fully-shaped ResolvedItem", async () => {
    const r = await resolve(
      { userId: USER, rawText: "2 roti", mealType: "breakfast" },
      setup(),
      CONFIG,
    );
    const item = r.items[0];
    for (const f of requiredFields) expect(item).toHaveProperty(f);
    expect(item.food_id).toBe(1);
    expect(item.grams).toBe(80);
    expect(r.ai_used).toBe(false);
  });

  it("Photo path (seeded ParsedItem[]) produces the same shape", async () => {
    const seeded: ParsedItem[] = [
      { raw_text: "roti", quantity: 2, unit: "piece", food_name: "roti" },
    ];
    const r = await resolve(
      { userId: USER, rawText: "2 roti", mealType: "breakfast", seededItems: seeded },
      setup(),
      CONFIG,
    );
    const item = r.items[0];
    for (const f of requiredFields) expect(item).toHaveProperty(f);
    expect(item.food_id).toBe(1);
    expect(item.grams).toBe(80);
  });

  it("Barcode path (single seeded item, unit='piece') produces the same shape", async () => {
    const seeded: ParsedItem[] = [
      { raw_text: "roti", quantity: 1, unit: "piece", food_name: "roti" },
    ];
    const r = await resolve(
      { userId: USER, rawText: "1 roti", mealType: "snack", seededItems: seeded },
      setup(),
      CONFIG,
    );
    const item = r.items[0];
    for (const f of requiredFields) expect(item).toHaveProperty(f);
    expect(item.grams).toBe(40);
  });

  it("Custom path (seeded, weight in grams) produces the same shape", async () => {
    const seeded: ParsedItem[] = [
      { raw_text: "roti", quantity: 100, unit: "g", food_name: "roti" },
    ];
    const r = await resolve(
      { userId: USER, rawText: "100g roti", mealType: "snack", seededItems: seeded },
      setup(),
      CONFIG,
    );
    const item = r.items[0];
    for (const f of requiredFields) expect(item).toHaveProperty(f);
    expect(item.grams).toBe(100);
  });
});