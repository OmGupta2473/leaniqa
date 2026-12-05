/**
 * 2026-12-06 — Two-stage photo pipeline tests.
 * Tests schema validation, thali resolution, ai_estimate fallback,
 * timeout handling, and malformed JSON.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import {
  runVisionStageA,
  runStageB,
  buildVisionPrompt,
  VISION_MODELS,
} from "../photoMealPipeline";
import {
  VisionResponseSchema,
  FALLBACK_PER_100G,
  fallbackPieceGrams,
} from "../photoMealTypes";
import type {
  ResolverDb,
  FoodRow,
  MealMemoryRow,
  PopularMealRow,
  AmbiguousCandidate,
  ScoredAlias,
  ScoredFood,
} from "../foodResolverV2";
import type { FoodPortionRow } from "../portionLookup";

// ---------------------------------------------------------------------------
// Fake resolver DB
// ---------------------------------------------------------------------------

function makeFood(o: Partial<FoodRow> & { id: number; canonical_name: string }): FoodRow {
  return {
    source: "curated",
    source_id: `curated:${o.canonical_name}`,
    source_rank: 0,
    display_name: o.canonical_name,
    search_name: o.canonical_name,
    category: "dal",
    kcal_per_100g: 130,
    protein_per_100g: 3,
    fat_per_100g: 1,
    carbs_per_100g: 25,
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
  async fuzzySearchAliases(): Promise<ScoredAlias[]> { return []; }
  async fuzzySearchFoods(): Promise<ScoredFood[]> { return []; }
  async getAmbiguousCandidates(): Promise<AmbiguousCandidate[]> { return []; }
  async getMemoryEntry(): Promise<MealMemoryRow | null> { return null; }
  async upsertMemoryEntry(): Promise<void> {}
  async getPopularMeal(): Promise<PopularMealRow | null> { return null; }
  async getFoodPortions(id: number): Promise<FoodPortionRow[]> {
    return this.portions.get(id) ?? [];
  }
  async getAllAmbiguousTerms(): Promise<string[]> { return []; }
}

// ---------------------------------------------------------------------------
// Fetch mocks
// ---------------------------------------------------------------------------

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

function mockFetchOnce(handler: (req: Request) => Promise<Response>) {
  globalThis.fetch = vi.fn(handler) as unknown as typeof fetch;
}

function geminiOkResponse(body: unknown): Response {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function gemini503Response(): Response {
  return new Response(
    JSON.stringify({ error: { code: 503, message: "high demand", status: "UNAVAILABLE" } }),
    { status: 503, headers: { "Content-Type": "application/json" } },
  );
}

// ===========================================================================
// Schema validation
// ===========================================================================

describe("VisionResponseSchema", () => {
  it("accepts a valid response", () => {
    const ok = VisionResponseSchema.safeParse({
      items: [
        {
          food_name: "roti",
          category: "roti",
          state: "cooked",
          piece_count: 2,
          visible_oil: "light",
          confidence: 82,
        },
      ],
      overall_confidence: 78,
    });
    expect(ok.success).toBe(true);
  });

  it("rejects an item with an unknown category", () => {
    const bad = VisionResponseSchema.safeParse({
      items: [
        {
          food_name: "mystery",
          category: "not_a_category",
          state: "cooked",
          visible_oil: "none",
          confidence: 60,
        },
      ],
      overall_confidence: 60,
    });
    expect(bad.success).toBe(false);
  });

  it("rejects an item missing required fields", () => {
    const bad = VisionResponseSchema.safeParse({
      items: [{ food_name: "roti" }],
      overall_confidence: 80,
    });
    expect(bad.success).toBe(false);
  });
});

// ===========================================================================
// Stage A: model rotation on 503
// ===========================================================================

describe("runVisionStageA — reliability", () => {
  it("falls through to the next model on 503", async () => {
    let call = 0;
    mockFetchOnce(async () => {
      call++;
      if (call === 1) return gemini503Response();
      return geminiOkResponse({
        items: [
          {
            food_name: "roti",
            category: "roti",
            state: "cooked",
            piece_count: 2,
            visible_oil: "light",
            confidence: 80,
          },
        ],
        overall_confidence: 80,
      });
    });

    const r = await runVisionStageA(
      "fake-key",
      buildVisionPrompt("lunch"),
      "image/jpeg",
      "AAAA",
      "test-1",
    );

    expect(r.model_used).toBe(VISION_MODELS[1]); // fell through
    expect(r.models_tried).toEqual([VISION_MODELS[0], VISION_MODELS[1]]);
    expect(r.vision.items).toHaveLength(1);
  });

  it("returns 504 error when all models timeout", async () => {
    // Real fetch throws a DOMException with name "AbortError" when an
    // AbortController aborts. Match that exactly so the pipeline's
    // `err instanceof DOMException && err.name === "AbortError"` check
    // fires and classifies it as a timeout (504), not a network error.
    //
    // Note: `Object.assign(new Error(...), { name: "AbortError" })` does
    // NOT satisfy `instanceof DOMException`, so it would be classified as
    // a network error (503) — which is a common mistake in abort tests.
    globalThis.fetch = vi.fn(async () => {
      throw new DOMException("aborted", "AbortError");
    }) as unknown as typeof fetch;

    await expect(
      runVisionStageA("fake-key", "prompt", "image/jpeg", "AAAA", "test-2"),
    ).rejects.toMatchObject({
      visionError: { code: "timeout", status: 504 },
    });
  }, 15_000);

  it("returns 422 on unparseable JSON from every model", async () => {
    mockFetchOnce(async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "not json at all !@#" }] } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    await expect(
      runVisionStageA("fake-key", "prompt", "image/jpeg", "AAAA", "test-3"),
    ).rejects.toMatchObject({
      visionError: { code: "invalid_response", status: 422 },
    });
  });
});

// ===========================================================================
// Stage B: thali resolution (6 items)
// ===========================================================================

describe("runStageB — thali resolution", () => {
  function thaliDb(): FakeDb {
    const db = new FakeDb();
    db.foods.set(1, makeFood({ id: 1, canonical_name: "roti", category: "roti", kcal_per_100g: 260, protein_per_100g: 8, fat_per_100g: 4, carbs_per_100g: 50, fiber_per_100g: 4 }));
    // Rotis are counted in pieces. Production has a `food_portions` row of
    // (piece, 40g) — mirror that here, otherwise lookupPortion returns null
    // for `unit: "piece"` and the item falls through to unresolved.
    db.portions.set(1, [{ unit: "piece", grams: 40, is_default: true, confidence: 1 }]);

    db.foods.set(2, makeFood({ id: 2, canonical_name: "rice", category: "rice", kcal_per_100g: 130, protein_per_100g: 2.7, fat_per_100g: 0.3, carbs_per_100g: 28, fiber_per_100g: 0.4 }));
    db.foods.set(3, makeFood({ id: 3, canonical_name: "dal", category: "dal", kcal_per_100g: 116, protein_per_100g: 7, fat_per_100g: 0.4, carbs_per_100g: 20, fiber_per_100g: 4 }));
    db.foods.set(4, makeFood({ id: 4, canonical_name: "curd", category: "curd", kcal_per_100g: 60, protein_per_100g: 3.5, fat_per_100g: 3.3, carbs_per_100g: 4.7, fiber_per_100g: 0 }));
    // Intentionally OMIT "paneer butter masala" and "gulab jamun" from the
    // KB so they exercise the ai_estimate fallback.
    return db;
  }

  it("resolves a 6-item thali: 4 KB items + 2 ai_estimate items", async () => {
    const db = thaliDb();
    const result = await runStageB({
      db,
      userId: "test-user",
      mealType: "lunch",
      vision: {
        items: [
          { food_name: "roti", category: "roti", state: "cooked", piece_count: 2, visible_oil: "light", confidence: 85 },
          { food_name: "rice", category: "rice", state: "cooked", estimated_grams: 150, visible_oil: "none", confidence: 88 },
          { food_name: "dal", category: "dal", state: "cooked", estimated_grams: 120, visible_oil: "light", confidence: 82 },
          { food_name: "curd", category: "curd", state: "not_applicable", estimated_grams: 100, visible_oil: "none", confidence: 90 },
          { food_name: "paneer butter masala", category: "paneer", state: "cooked", estimated_grams: 100, visible_oil: "heavy", confidence: 70 },
          { food_name: "gulab jamun", category: "sweets", state: "not_applicable", piece_count: 2, visible_oil: "none", confidence: 75 },
        ],
        overall_confidence: 82,
      },
    });

    expect(result.items).toHaveLength(6);

    const kbItems = result.items.filter((it) => it.source === "kb");
    const aiItems = result.items.filter((it) => it.source === "ai_estimate");
    expect(kbItems).toHaveLength(4);
    expect(aiItems).toHaveLength(2);

    const paneer = aiItems.find((it) => it.food_name === "paneer butter masala")!;
    expect(paneer.source).toBe("ai_estimate");
    expect(paneer.grams).toBe(100);
    // Fallback macros for category "paneer" = 265 kcal / 100g → 265
    expect(paneer.kcal).toBe(FALLBACK_PER_100G.paneer.kcal);

    const jamun = aiItems.find((it) => it.food_name === "gulab jamun")!;
    expect(jamun.source).toBe("ai_estimate");
    // piece_count=2 × fallback piece grams for sweets (40) = 80g
    expect(jamun.grams).toBe(2 * fallbackPieceGrams("sweets"));

    // Totals are the sum of all six items.
    expect(result.totals.kcal).toBeGreaterThan(0);
  });

  it("marks unresolved-only items as ai_estimate", async () => {
    const db = new FakeDb(); // empty — nothing resolves
    const result = await runStageB({
      db,
      userId: "test-user",
      mealType: "lunch",
      vision: {
        items: [
          { food_name: "mystery sabzi", category: "sabzi", state: "cooked", estimated_grams: 150, visible_oil: "light", confidence: 60 },
        ],
        overall_confidence: 60,
      },
    });
    expect(result.items).toHaveLength(1);
    expect(result.items[0].source).toBe("ai_estimate");
    expect(result.items[0].assumption).toContain("category defaults");
    // Fallback macros for "sabzi" = 100 kcal / 100g × 1.5 = 150
    expect(result.items[0].kcal).toBe(150);
  });
});