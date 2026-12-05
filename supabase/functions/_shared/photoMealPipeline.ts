/**
 * 2026-12-06 — Two-stage photo meal pipeline.
 *
 * Stage A: Gemini vision → structured items (name, category, state, grams,
 *          piece count, oil visibility, per-item confidence). Response schema
 *          is enforced at the Gemini API layer.
 *
 * Stage B: each item is passed to the existing foodResolverV2.resolve() with
 *          seededItems. Matched items get KB macros. Unmatched items get
 *          fallback macros from FALLBACK_PER_100G, labelled ai_estimate.
 *
 * Reliability:
 *   - Multi-model fallback: gemini-2.5-flash → gemini-2.0-flash → gemini-flash-latest
 *   - Per-attempt timeout: 12 s
 *   - Overall wall-time budget: 22 s. If exceeded → 504.
 *   - Retry only on 503 / 429 / timeout, and only against a DIFFERENT model.
 *   - Never returns 502 — statuses are 504 (timeout), 429 (limit), 503 (all
 *     models unavailable), 422 (unparseable after retry).
 */

import {
  VISION_RESPONSE_SCHEMA,
  VisionResponseSchema,
  type VisionResponse,
  type VisionItem,
  type PhotoMealItem,
  type PhotoMealResponse,
  fallbackMacros,
  fallbackPieceGrams,
} from "./photoMealTypes.ts";
import {
  resolve,
  DEFAULT_RESOLVER_CONFIG,
  type ResolverDb,
  type ParsedItem,
  type ResolvedItem,
} from "./foodResolverV2.ts";

// ---------------------------------------------------------------------------
// Model rotation
// ---------------------------------------------------------------------------

export const VISION_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-flash-latest",
] as const;

const PER_ATTEMPT_TIMEOUT_MS = 12_000;
const OVERALL_BUDGET_MS = 22_000;

const geminiUrl = (model: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

export function buildVisionPrompt(mealType: string): string {
  return `You are an expert Indian nutrition vision analyst looking at a meal photo.

Task: identify every distinct dish visible on the plate, and estimate its weight or piece count. Do NOT estimate calories or macros — the backend resolves macros from a knowledge base.

Meal type: ${mealType || "unspecified"}.

Rules:
1. A typical Indian thali has roti, rice, dal, one or more sabzis, curd, salad, and often a sweet — list every distinct dish you can see, separately. Do not merge two dishes into one item.
2. Choose the most accurate \`category\` from the enum.
3. \`state\`: "cooked" for prepared dishes; "raw" for raw ingredients (whole fruit, salad); "not_applicable" for anything state-less (curd, milk, sweets).
4. \`estimated_grams\`: your best estimate of edible weight for the whole portion shown. Use known anchors: 1 katori ≈ 100–120 g, 1 bowl ≈ 150–180 g, 1 roti ≈ 40 g, 1 samosa ≈ 60 g, 1 dosa ≈ 100 g, 1 cup cooked rice ≈ 150 g.
5. \`piece_count\`: use this instead of grams when the food is naturally counted (2 rotis, 3 gulab jamun). For bulk foods (rice, dal, sabzi), use estimated_grams. If both apply, prefer piece_count only for clearly discrete items.
6. \`visible_oil\`: "none" if the dish looks dry/oil-free; "light" for home-cooked (2 tsp per serving); "heavy" for street-side or restaurant-style fried dishes; "unknown" if you cannot tell.
7. \`confidence\` per item: 90+ for clear, well-known items with confident portion; 60–89 for identifiable but portion-uncertain; below 60 if you're unsure what the dish is.
8. If the image is not food or is unusable, return empty \`items\` and explain in \`notes\`. Never invent dishes you cannot see — if uncertain, set item confidence below 50 instead of omitting.

Return JSON only matching the schema. No text outside the JSON.`;
}

// ---------------------------------------------------------------------------
// Vision call
// ---------------------------------------------------------------------------

export interface VisionError {
  code: "timeout" | "rate_limit" | "provider_unavailable" | "invalid_response" | "missing_secret";
  status: 422 | 429 | 503 | 504;
  message: string;
  model_used?: string;
}

export interface VisionResult {
  vision: VisionResponse;
  model_used: string;
  models_tried: string[];
}

interface CallResult {
  ok: boolean;
  status: number;
  body?: unknown;
  reason?: string;
}

async function callModelOnce(
  model: string,
  apiKey: string,
  prompt: string,
  imageMime: string,
  imageBase64: string,
  requestId: string,
): Promise<CallResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PER_ATTEMPT_TIMEOUT_MS);
  const startedAt = Date.now();
  try {
    const response = await fetch(geminiUrl(model), {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { text: prompt },
              { inline_data: { mime_type: imageMime, data: imageBase64 } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
          responseSchema: VISION_RESPONSE_SCHEMA,
          maxOutputTokens: 1024,
        },
      }),
      signal: controller.signal,
    });
    const latency = Date.now() - startedAt;

    if (response.status === 503 || response.status === 429) {
      const preview = await response.text().catch(() => "");
      console.warn(JSON.stringify({
        level: "warn", stage: "photo-vision", event: "retryable_status",
        model, status: response.status, latency_ms: latency,
        request_id: requestId, body_preview: preview.slice(0, 200),
      }));
      return { ok: false, status: response.status, reason: `http_${response.status}` };
    }
    if (!response.ok) {
      const preview = await response.text().catch(() => "");
      console.error(JSON.stringify({
        level: "error", stage: "photo-vision", event: "http_error",
        model, status: response.status, latency_ms: latency,
        request_id: requestId, body_preview: preview.slice(0, 300),
      }));
      return { ok: false, status: response.status, reason: `http_${response.status}` };
    }

    const body = await response.json() as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    if (!text) {
      console.error(JSON.stringify({
        level: "error", stage: "photo-vision", event: "empty_response",
        model, request_id: requestId,
      }));
      return { ok: false, status: 200, reason: "empty_response" };
    }
    console.log(JSON.stringify({
      level: "info", stage: "photo-vision", event: "response_received",
      model, latency_ms: latency, request_id: requestId,
    }));
    return { ok: true, status: 200, body: { text } };
  } catch (err) {
    const aborted = err instanceof DOMException && err.name === "AbortError";
    console.error(JSON.stringify({
      level: "error", stage: "photo-vision",
      event: aborted ? "timeout" : "request_failed",
      model, latency_ms: Date.now() - startedAt, request_id: requestId,
    }));
    return {
      ok: false,
      // 504 for real aborts (DOMException from AbortController).
      // 503 for network failures (fetch threw TypeError, DNS failure, etc.):
      // the provider is unreachable, which is a service-unavailable class
      // error, not "invalid response from Gemini."
      status: aborted ? 504 : 503,
      reason: aborted ? "timeout" : "network_error",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run Stage A across the model rotation. Returns on first valid response.
 * Fails with a structured error if every model is exhausted.
 */
export async function runVisionStageA(
  apiKey: string,
  prompt: string,
  imageMime: string,
  imageBase64: string,
  requestId: string,
): Promise<VisionResult> {
  const deadline = Date.now() + OVERALL_BUDGET_MS;
  const modelsTried: string[] = [];
  let sawTimeout = false;
  let sawRateLimit = false;
  let sawUnavailable = false;
  let sawInvalid = false;

  for (const model of VISION_MODELS) {
    if (Date.now() >= deadline) break;
    modelsTried.push(model);

    const result = await callModelOnce(model, apiKey, prompt, imageMime, imageBase64, requestId);

    if (!result.ok) {
      if (result.status === 504) sawTimeout = true;
      else if (result.status === 429) sawRateLimit = true;
      else if (result.status === 503) sawUnavailable = true;
      else if (result.reason === "empty_response") sawInvalid = true;
      // Unrecognized HTTP status (400/401/500) or anything else: treat as
      // provider-unavailable rather than "invalid response". The log line
      // for the underlying status is still written for ops.
      else sawUnavailable = true;
      continue;
    }

    const text = (result.body as { text: string }).text;

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      console.error(JSON.stringify({
        level: "error", stage: "photo-vision", event: "invalid_json",
        model, request_id: requestId,
      }));
      sawInvalid = true;
      continue;
    }

    const zr = VisionResponseSchema.safeParse(parsed);
    if (!zr.success) {
      console.error(JSON.stringify({
        level: "error", stage: "photo-vision", event: "schema_rejected",
        model, request_id: requestId, issues: zr.error.issues.slice(0, 3),
      }));
      sawInvalid = true;
      continue;
    }

    return { vision: zr.data, model_used: model, models_tried: modelsTried };
  }

  // Every model exhausted — pick the most representative failure code.
  let code: VisionError["code"] = "provider_unavailable";
  let status: VisionError["status"] = 503;
  let message = "Photo analysis is temporarily unavailable. Please try again in a minute or type your meal.";

  if (sawTimeout && !sawUnavailable && !sawRateLimit) {
    code = "timeout";
    status = 504;
    message = "Photo analysis took too long. Please try again or type your meal.";
  } else if (sawRateLimit && !sawUnavailable) {
    code = "rate_limit";
    status = 429;
    message = "Too many photo requests right now. Please wait a moment or type your meal.";
  } else if (sawInvalid && !sawUnavailable && !sawRateLimit && !sawTimeout) {
    code = "invalid_response";
    status = 422;
    message = "Could not read this photo cleanly. Please try a clearer photo or type your meal.";
  }

  console.error(JSON.stringify({
    level: "error", stage: "photo-vision", event: "all_models_failed",
    request_id: requestId, models_tried: modelsTried,
    saw_timeout: sawTimeout, saw_rate_limit: sawRateLimit,
    saw_unavailable: sawUnavailable, saw_invalid: sawInvalid,
    final_status: status, final_code: code,
  }));

  throw Object.assign(new Error(message), { visionError: { code, status, message } as VisionError });
}

// ---------------------------------------------------------------------------
// Stage B — resolve items through the KB
// ---------------------------------------------------------------------------

function visionItemToParsedItem(item: VisionItem): ParsedItem {
  const hasGrams = typeof item.estimated_grams === "number" && item.estimated_grams > 0;
  const hasPieces = typeof item.piece_count === "number" && item.piece_count > 0;

  let quantity: number;
  let unit: "g" | "piece" | null;
  if (hasGrams) {
    quantity = item.estimated_grams!;
    unit = "g";
  } else if (hasPieces) {
    quantity = item.piece_count!;
    unit = "piece";
  } else {
    // No weight from vision — let the resolver use its default portion.
    quantity = 1;
    unit = null;
  }

  const weight_basis_hint =
    item.state === "raw" ? "raw"
    : item.state === "cooked" ? "cooked"
    : undefined;

  return {
    raw_text: item.food_name,
    food_name: item.food_name,
    quantity,
    unit,
    weight_basis_hint,
  };
}

function resolvedItemToPhotoItem(item: ResolvedItem): PhotoMealItem {
  return {
    food_name: item.canonical_name || item.input_term,
    grams: item.grams,
    kcal: item.kcal,
    protein: item.protein,
    fat: item.fat,
    carbs: item.carbs,
    fiber: item.fiber,
    source: "kb",
    confidence: Math.round(item.kb_confidence * 100),
    assumption:
      item.assumption_text ??
      item.basis_assumption ??
      null,
    variant_label: item.variant_label ?? null,
    oil_grams: item.oil_grams ?? null,
  };
}

function buildAiEstimate(
  visionItem: VisionItem,
  grams: number,
  fallbackReason: "unresolved",
): PhotoMealItem {
  const macros = fallbackMacros(visionItem.category);
  const scale = grams / 100;
  return {
    food_name: visionItem.food_name,
    grams: Math.round(grams),
    kcal: Math.round(macros.kcal * scale),
    protein: Math.round(macros.protein * scale * 10) / 10,
    fat: Math.round(macros.fat * scale * 10) / 10,
    carbs: Math.round(macros.carbs * scale * 10) / 10,
    fiber: Math.round(macros.fiber * scale * 10) / 10,
    source: "ai_estimate",
    confidence: visionItem.confidence,
    assumption: `Estimated from "${visionItem.category}" category defaults — ${fallbackReason}.`,
    variant_label: null,
    oil_grams: null,
  };
}

function visionItemGrams(item: VisionItem): number {
  if (typeof item.estimated_grams === "number" && item.estimated_grams > 0) {
    return item.estimated_grams;
  }
  if (typeof item.piece_count === "number" && item.piece_count > 0) {
    return item.piece_count * fallbackPieceGrams(item.category);
  }
  return 100; // last-resort default
}

export interface StageBInput {
  vision: VisionResponse;
  db: ResolverDb;
  userId: string;
  mealType: string;
}

export interface StageBResult {
  items: PhotoMealItem[];
  totals: { kcal: number; protein: number; fat: number; carbs: number; fiber: number };
  assumptions: string[];
  overall_confidence: number;
}

export async function runStageB(input: StageBInput): Promise<StageBResult> {
  const { vision, db, userId, mealType } = input;

  if (vision.items.length === 0) {
    return {
      items: [],
      totals: { kcal: 0, protein: 0, fat: 0, carbs: 0, fiber: 0 },
      assumptions: [],
      overall_confidence: vision.overall_confidence,
    };
  }

  // 1. Run the shared resolver over all items.
  const seededItems: ParsedItem[] = vision.items.map(visionItemToParsedItem);
  const resolverResult = await resolve(
    {
      userId,
      rawText: "", // seeded path uses seededItems, not rawText
      mealType,
      seededItems,
    },
    db,
    { ...DEFAULT_RESOLVER_CONFIG, memoryWriteEnabled: false },
  );

  // 2. Match resolver output back to vision items in order.
  //
  // resolve() resolves items in the order given in seededItems. For items it
  // could not match, it reports them in `unresolved_items` in the same order
  // they appeared in the input. We walk the two lists in order, consuming
  // resolved items and pulling unresolved ones for the ai_estimate path.
  const kbItems = resolverResult.items;
  const unresolvedTerms = new Set(
    resolverResult.unresolved_items.map((u) => u.input_term.toLowerCase().trim()),
  );

  const items: PhotoMealItem[] = [];
  const assumptions: string[] = [];

  // Build a queue per input_term so multiple identical inputs still resolve.
  const kbQueue = new Map<string, ResolvedItem[]>();
  for (const r of kbItems) {
    const key = (r.input_term ?? "").toLowerCase().trim();
    if (!kbQueue.has(key)) kbQueue.set(key, []);
    kbQueue.get(key)!.push(r);
  }

  for (const visionItem of vision.items) {
    const key = visionItem.food_name.toLowerCase().trim();
    const queue = kbQueue.get(key);
    if (queue && queue.length > 0) {
      const r = queue.shift()!;
      items.push(resolvedItemToPhotoItem(r));
      if (r.assumption_text) assumptions.push(r.assumption_text);
    } else if (unresolvedTerms.has(key) || !queue || queue.length === 0) {
      // Not resolved by the KB (or extra duplicate) → ai_estimate path.
      const grams = visionItemGrams(visionItem);
      const estimate = buildAiEstimate(visionItem, grams, "unresolved");
      items.push(estimate);
      assumptions.push(estimate.assumption!);
    }
  }

  // 3. Any KB items that were not matched to a vision item (should be rare —
  // only if the resolver did something unexpected) are appended as KB items
  // so nothing is silently dropped.
  const leftoverKb = kbItems.filter((r) => !items.some((it) => it.food_name === r.canonical_name));
  for (const r of leftoverKb) {
    const photoItem = resolvedItemToPhotoItem(r);
    if (!items.some((it) => it.food_name === photoItem.food_name && it.grams === photoItem.grams)) {
      items.push(photoItem);
    }
  }

  // 4. Totals + confidence.
  const totals = items.reduce(
    (acc, it) => {
      acc.kcal += it.kcal;
      acc.protein += it.protein;
      acc.fat += it.fat;
      acc.carbs += it.carbs;
      acc.fiber += it.fiber;
      return acc;
    },
    { kcal: 0, protein: 0, fat: 0, carbs: 0, fiber: 0 },
  );

  totals.kcal = Math.round(totals.kcal);
  totals.protein = Math.round(totals.protein * 10) / 10;
  totals.fat = Math.round(totals.fat * 10) / 10;
  totals.carbs = Math.round(totals.carbs * 10) / 10;
  totals.fiber = Math.round(totals.fiber * 10) / 10;

  // Per-item confidence floor across items, blended with the vision's overall.
  const perItemConfidence = items.length > 0
    ? Math.min(...items.map((it) => it.confidence))
    : 0;
  const overall_confidence = Math.min(vision.overall_confidence, perItemConfidence);

  return {
    items,
    totals,
    assumptions: Array.from(new Set(assumptions.filter((a) => a && a.length > 0))),
    overall_confidence,
  };
}

// ---------------------------------------------------------------------------
// Full pipeline
// ---------------------------------------------------------------------------

export interface PhotoMealPipelineInput {
  imageBase64: string;
  imageMime: string;
  mealType: string;
  userId: string;
  apiKey: string;
  requestId: string;
  db: ResolverDb;
}

export async function runPhotoMealPipeline(
  input: PhotoMealPipelineInput,
): Promise<PhotoMealResponse> {
  const prompt = buildVisionPrompt(input.mealType);

  const stageA = await runVisionStageA(
    input.apiKey,
    prompt,
    input.imageMime,
    input.imageBase64,
    input.requestId,
  );

  const stageB = await runStageB({
    vision: stageA.vision,
    db: input.db,
    userId: input.userId,
    mealType: input.mealType,
  });

  return {
    items: stageB.items,
    totals: stageB.totals,
    overall_confidence: stageB.overall_confidence,
    assumptions: stageB.assumptions,
    notes: stageA.vision.notes ?? [],
    source: "photo",
    models_tried: stageA.models_tried,
    request_id: input.requestId,
  };
}