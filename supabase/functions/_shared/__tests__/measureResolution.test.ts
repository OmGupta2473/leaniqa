/**
 * 2026-12-04 — table-driven tests for free-text measure resolution
 * (weight / count / katori / piece). Uses FakeDb + real resolver.
 */

import { describe, it, expect } from "vitest";
import {
  resolve,
  DEFAULT_RESOLVER_CONFIG,
  type ResolverDb,
  type FoodRow,
  type FoodPortionRow as _Unused,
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
    category: "fruit",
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

const CONFIG = { ...DEFAULT_RESOLVER_CONFIG, memoryReadEnabled: false, memoryWriteEnabled: false };

async function gramsFor(text: string, setup: (db: FakeDb) => void): Promise<number> {
  const db = new FakeDb();
  setup(db);
  const r = await resolve({ userId: USER, rawText: text, mealType: "snack" }, db, CONFIG);
  expect(r.items).toHaveLength(1);
  return r.items[0].grams;
}

describe("measure resolution — free-text to grams", () => {
  const bananaSetup = (db: FakeDb) => {
    db.foods.set(1, food({ id: 1, canonical_name: "banana", category: "fruit" }));
    db.portions.set(1, [
      { unit: "piece", grams: 105, is_default: true, confidence: 1 },
      { unit: "katori", grams: 150, is_default: false, confidence: 1 },
    ]);
  };
  const appleSetup = (db: FakeDb) => {
    db.foods.set(2, food({ id: 2, canonical_name: "apple", category: "fruit" }));
    db.portions.set(2, [
      { unit: "piece", grams: 180, is_default: true, confidence: 1 },
    ]);
  };
  const grapeSetup = (db: FakeDb) => {
    db.foods.set(3, food({ id: 3, canonical_name: "grapes", category: "fruit" }));
    db.portions.set(3, [
      { unit: "katori", grams: 150, is_default: true, confidence: 1 },
    ]);
  };
  const papayaSetup = (db: FakeDb) => {
    db.foods.set(4, food({ id: 4, canonical_name: "papaya", category: "fruit" }));
  };

  const cases: Array<[string, (db: FakeDb) => void, number]> = [
    ["1 banana", bananaSetup, 105],
    ["2 banana", bananaSetup, 210],
    ["1 apple", appleSetup, 180],
    ["a katori of grapes", grapeSetup, 150],
    ["1 katori grapes", grapeSetup, 150],
    ["150 g papaya", papayaSetup, 150],
    ["150g papaya", papayaSetup, 150],
  ];

  for (const [input, setup, expected] of cases) {
    it(`"${input}" → ${expected}g`, async () => {
      expect(await gramsFor(input, setup)).toBe(expected);
    });
  }

  it("no quantity → default portion for the category", async () => {
    expect(await gramsFor("banana", bananaSetup)).toBe(105);
  });
});