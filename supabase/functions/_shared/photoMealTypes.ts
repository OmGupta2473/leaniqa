/**
 * 2026-12-06 — Photo meal pipeline types.
 *
 * Stage A: vision returns food items only (no macros).
 * Stage B: the resolver (or, per-category fallback) computes macros.
 *
 * NOTE ON ZOD: this file deliberately avoids zod. Zod is loaded from
 * https://deno.land/x/zod in edge functions, but Vitest (Node ESM) cannot
 * resolve https imports, so any module that a *.test.ts transitively imports
 * MUST NOT import zod. Validation below is hand-written and dependency-free.
 */

// ---------------------------------------------------------------------------
// Enums (kept in sync with food_categories slugs)
// ---------------------------------------------------------------------------

export const VISION_CATEGORIES = [
  "roti",
  "rice",
  "dal",
  "sabzi",
  "curry",
  "paneer",
  "egg",
  "chicken",
  "meat_fish",
  "curd",
  "dairy",
  "fruit",
  "street_food",
  "sweets",
  "snack",
  "beverage",
  "raw_grain",
  "raw_vegetable",
  "oil",
  "unknown",
] as const;

export const VISION_STATES = ["raw", "cooked", "not_applicable"] as const;
export const VISION_OILS = ["none", "light", "heavy", "unknown"] as const;

export type VisionCategory = typeof VISION_CATEGORIES[number];
export type VisionState = typeof VISION_STATES[number];
export type VisionOil = typeof VISION_OILS[number];

// ---------------------------------------------------------------------------
// Vision item + response shapes
// ---------------------------------------------------------------------------

export interface VisionItem {
  food_name: string;
  category: VisionCategory;
  state: VisionState;
  estimated_grams?: number;
  piece_count?: number;
  visible_oil: VisionOil;
  confidence: number;
}

export interface VisionResponse {
  items: VisionItem[];
  overall_confidence: number;
  notes?: string[];
}

// ---------------------------------------------------------------------------
// Gemini structured-output schema (plain JSON — no zod)
// ---------------------------------------------------------------------------

export const VISION_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      minItems: 0,
      maxItems: 15,
      items: {
        type: "object",
        properties: {
          food_name: { type: "string", minLength: 1, maxLength: 80 },
          category: { type: "string", enum: [...VISION_CATEGORIES] },
          state: { type: "string", enum: [...VISION_STATES] },
          estimated_grams: { type: "number", minimum: 1, maximum: 2000 },
          piece_count: { type: "integer", minimum: 1, maximum: 30 },
          visible_oil: { type: "string", enum: [...VISION_OILS] },
          confidence: { type: "integer", minimum: 0, maximum: 100 },
        },
        required: ["food_name", "category", "state", "visible_oil", "confidence"],
      },
    },
    overall_confidence: { type: "integer", minimum: 0, maximum: 100 },
    notes: {
      type: "array",
      maxItems: 5,
      items: { type: "string", maxLength: 200 },
    },
  },
  required: ["items", "overall_confidence"],
};

// ---------------------------------------------------------------------------
// Stage B fallback macros (used only when an item misses every resolver layer)
// ---------------------------------------------------------------------------

export interface FallbackMacros {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number;
}

export const FALLBACK_PER_100G: Record<string, FallbackMacros> = {
  roti:          { kcal: 260, protein: 8,    fat: 4,    carbs: 50, fiber: 4 },
  rice:          { kcal: 130, protein: 2.7,  fat: 0.3,  carbs: 28, fiber: 0.4 },
  dal:           { kcal: 116, protein: 7,    fat: 4,    carbs: 20, fiber: 4 },
  sabzi:         { kcal: 100, protein: 2,    fat: 6,    carbs: 10, fiber: 2 },
  curry:         { kcal: 130, protein: 7,    fat: 7,    carbs: 8,  fiber: 1 },
  paneer:        { kcal: 265, protein: 18,   fat: 21,   carbs: 1,  fiber: 0 },
  egg:           { kcal: 155, protein: 13,   fat: 11,   carbs: 1,  fiber: 0 },
  chicken:       { kcal: 165, protein: 31,   fat: 3.6,  carbs: 0,  fiber: 0 },
  meat_fish:     { kcal: 150, protein: 20,   fat: 8,    carbs: 0,  fiber: 0 },
  curd:          { kcal: 60,  protein: 3.5,  fat: 3.3,  carbs: 5,  fiber: 0 },
  dairy:         { kcal: 65,  protein: 3.2,  fat: 3.7,  carbs: 5,  fiber: 0 },
  fruit:         { kcal: 60,  protein: 0.8,  fat: 0.3,  carbs: 15, fiber: 2 },
  street_food:   { kcal: 250, protein: 5,    fat: 14,   carbs: 27, fiber: 2 },
  sweets:        { kcal: 300, protein: 4,    fat: 12,   carbs: 45, fiber: 0.5 },
  snack:         { kcal: 400, protein: 8,    fat: 18,   carbs: 50, fiber: 4 },
  beverage:      { kcal: 80,  protein: 2,    fat: 3,    carbs: 12, fiber: 0 },
  raw_grain:     { kcal: 350, protein: 10,   fat: 2,    carbs: 75, fiber: 3 },
  raw_vegetable: { kcal: 30,  protein: 1.5,  fat: 0.2,  carbs: 6,  fiber: 2 },
  oil:           { kcal: 884, protein: 0,    fat: 100,  carbs: 0,  fiber: 0 },
  unknown:       { kcal: 130, protein: 5,    fat: 5,    carbs: 18, fiber: 2 },
};

export const FALLBACK_PIECE_GRAMS: Record<string, number> = {
  roti: 40,
  sweets: 40,
  street_food: 60,
  egg: 50,
  fruit: 150,
  snack: 30,
  default: 50,
};

export function fallbackPieceGrams(category: string): number {
  return FALLBACK_PIECE_GRAMS[category] ?? FALLBACK_PIECE_GRAMS.default;
}

export function fallbackMacros(category: string): FallbackMacros {
  return FALLBACK_PER_100G[category] ?? FALLBACK_PER_100G.unknown;
}

// ---------------------------------------------------------------------------
// Response shape shared with the client
// ---------------------------------------------------------------------------

export type PhotoItemSource = "kb" | "ai_estimate";

export interface PhotoMealItem {
  food_name: string;
  grams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number;
  source: PhotoItemSource;
  confidence: number;
  assumption: string | null;
  variant_label: string | null;
  oil_grams: number | null;
}

export interface PhotoMealResponse {
  items: PhotoMealItem[];
  totals: {
    kcal: number;
    protein: number;
    fat: number;
    carbs: number;
    fiber: number;
  };
  overall_confidence: number;
  assumptions: string[];
  notes: string[];
  source: "photo";
  models_tried: string[];
  request_id: string;
}

// ---------------------------------------------------------------------------
// Hand-rolled VisionResponse validator (drop-in replacement for Zod's
// `safeParse`, keeping the same call-site shape so the pipeline and tests
// need no changes).
// ---------------------------------------------------------------------------

export interface VisionParseIssue {
  path: (string | number)[];
  message: string;
}

export type VisionParseResult =
  | { success: true; data: VisionResponse }
  | { success: false; error: { issues: VisionParseIssue[] } };

const isCategory = (v: unknown): v is VisionCategory =>
  typeof v === "string" && (VISION_CATEGORIES as readonly string[]).includes(v);

const isState = (v: unknown): v is VisionState =>
  typeof v === "string" && (VISION_STATES as readonly string[]).includes(v);

const isOil = (v: unknown): v is VisionOil =>
  typeof v === "string" && (VISION_OILS as readonly string[]).includes(v);

export function validateVisionResponse(input: unknown): VisionParseResult {
  const issues: VisionParseIssue[] = [];

  if (typeof input !== "object" || input === null) {
    return { success: false, error: { issues: [{ path: [], message: "expected object" }] } };
  }

  const obj = input as Record<string, unknown>;

  if (!Array.isArray(obj.items)) {
    return { success: false, error: { issues: [{ path: ["items"], message: "expected array" }] } };
  }

  if (obj.items.length > 15) {
    issues.push({ path: ["items"], message: "max 15 items" });
  }

  const items: VisionItem[] = [];
  const limit = Math.min(obj.items.length, 15);

  for (let i = 0; i < limit; i++) {
    const raw = obj.items[i];
    const prefix: (string | number)[] = ["items", i];

    if (typeof raw !== "object" || raw === null) {
      issues.push({ path: prefix, message: "expected object" });
      continue;
    }

    const it = raw as Record<string, unknown>;

    if (typeof it.food_name !== "string" || it.food_name.length < 1 || it.food_name.length > 80) {
      issues.push({ path: [...prefix, "food_name"], message: "expected string 1..80" });
      continue;
    }
    if (!isCategory(it.category)) {
      issues.push({
        path: [...prefix, "category"],
        message: `unknown category: ${String(it.category)}`,
      });
      continue;
    }
    if (!isState(it.state)) {
      issues.push({ path: [...prefix, "state"], message: `unknown state: ${String(it.state)}` });
      continue;
    }
    if (!isOil(it.visible_oil)) {
      issues.push({
        path: [...prefix, "visible_oil"],
        message: `unknown oil: ${String(it.visible_oil)}`,
      });
      continue;
    }
    if (
      typeof it.confidence !== "number" ||
      !Number.isFinite(it.confidence) ||
      it.confidence < 0 ||
      it.confidence > 100
    ) {
      issues.push({ path: [...prefix, "confidence"], message: "expected number 0..100" });
      continue;
    }
    if (it.estimated_grams !== undefined) {
      if (
        typeof it.estimated_grams !== "number" ||
        !Number.isFinite(it.estimated_grams) ||
        it.estimated_grams <= 0 ||
        it.estimated_grams > 2000
      ) {
        issues.push({ path: [...prefix, "estimated_grams"], message: "expected number 1..2000" });
        continue;
      }
    }
    if (it.piece_count !== undefined) {
      if (
        typeof it.piece_count !== "number" ||
        !Number.isInteger(it.piece_count) ||
        it.piece_count < 1 ||
        it.piece_count > 30
      ) {
        issues.push({ path: [...prefix, "piece_count"], message: "expected integer 1..30" });
        continue;
      }
    }

    items.push({
      food_name: it.food_name,
      category: it.category,
      state: it.state,
      estimated_grams: it.estimated_grams as number | undefined,
      piece_count: it.piece_count as number | undefined,
      visible_oil: it.visible_oil,
      confidence: it.confidence,
    });
  }

  if (issues.length > 0) {
    return { success: false, error: { issues } };
  }

  if (
    typeof obj.overall_confidence !== "number" ||
    !Number.isFinite(obj.overall_confidence) ||
    obj.overall_confidence < 0 ||
    obj.overall_confidence > 100
  ) {
    return {
      success: false,
      error: { issues: [{ path: ["overall_confidence"], message: "expected number 0..100" }] },
    };
  }

  let notes: string[] | undefined;
  if (obj.notes !== undefined) {
    if (!Array.isArray(obj.notes)) {
      return {
        success: false,
        error: { issues: [{ path: ["notes"], message: "expected array" }] },
      };
    }
    notes = (obj.notes as unknown[])
      .filter((n): n is string => typeof n === "string" && n.length >= 1 && n.length <= 200)
      .slice(0, 5);
  }

  return {
    success: true,
    data: {
      items,
      overall_confidence: obj.overall_confidence,
      notes,
    },
  };
}

/**
 * Drop-in replacement for Zod's `VisionResponseSchema.safeParse`, preserving
 * the exact call-site shape used in `photoMealPipeline.ts` and the test.
 */
export const VisionResponseSchema = {
  safeParse: validateVisionResponse,
};