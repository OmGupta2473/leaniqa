/**
 * AI name-only resolver. Narrow replacement for the full-macro estimator.
 *
 * Contract:
 *   - Input: unresolved items from a failed KB resolve.
 *   - Output: ParsedItem[] with {food_name, quantity, unit} ONLY — no macros.
 *   - The caller re-enters resolve() with these as seededItems. Macros are
 *     ALWAYS computed from the KB. This module never returns calories.
 *
 * Failure modes:
 *   - No API key → []
 *   - Timeout / 4xx / 5xx → one retry, then []
 *   - Malformed JSON / schema violation → []
 *   - Any single item failing validation → dropped; remaining items survive
 */

import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";
import type { UnresolvedItem, ParsedItem } from "./foodResolverV2.ts";

// ---------------------------------------------------------------------------
// Schema — deliberately minimal. Only name, quantity, unit.
// ---------------------------------------------------------------------------

const AiNameOnlyItemSchema = z.object({
  food_name: z.string().min(1).max(200),
  quantity: z.number().finite().positive().max(1000),
  unit: z
    .enum([
      "g", "ml", "piece", "katori", "bowl",
      "cup", "tbsp", "tsp", "slice", "glass", "plate",
    ])
    .nullable(),
});

const AiNameOnlyResponseSchema = z.object({
  items: z.array(AiNameOnlyItemSchema).min(0).max(20),
});

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

function buildPrompt(unresolved: UnresolvedItem[]): string {
  const lines = unresolved.map(
    (u, i) =>
      `${i + 1}. "${u.raw_text}" (quantity: ${u.quantity}, unit: ${u.unit ?? "none"})`,
  );

  return `You are a food-name extractor for an Indian nutrition app.

Your ONLY job: identify the food name, quantity, and unit for each input item.
Do NOT provide macros, calories, or nutrition values. Do NOT invent foods.
If you don't recognize an item, return the input unchanged as the food_name.

Items to identify:
${lines.join("\n")}

Return JSON only, exactly this shape:
{
  "items": [
    {
      "food_name": "<short canonical Indian food name, e.g. 'paneer tikka', 'aloo paratha'>",
      "quantity": <number>,
      "unit": "<g | ml | piece | katori | bowl | cup | tbsp | tsp | slice | glass | plate | null>"
    }
  ]
}

Rules:
1. Preserve the quantity and unit the user gave (e.g. "2" and "piece").
2. If no unit is present, use null — do not guess.
3. Food names must be simple, matching how an Indian user would name the dish.
4. Return one item per input item, in the same order.
5. Never return macros. Never return extra fields.

Return exactly one JSON object. No markdown, no code fences.`;
}

// ---------------------------------------------------------------------------
// Gemini transport
// ---------------------------------------------------------------------------

const GEMINI_MODEL = "gemini-flash-latest";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const TIMEOUT_MS = 10_000;

async function callOnce(
  prompt: string,
  apiKey: string,
  requestId: string,
): Promise<string | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(GEMINI_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.0,
          responseMimeType: "application/json",
          maxOutputTokens: 1024,
        },
      }),
      signal: controller.signal,
    });
    if (response.status === 429 || response.status === 503) {
      console.warn(JSON.stringify({
        level: "warn",
        stage: "AiNameOnly",
        event: "retryable_status",
        status: response.status,
        request_id: requestId,
      }));
      return null;
    }
    if (!response.ok) {
      console.error(JSON.stringify({
        level: "error",
        stage: "AiNameOnly",
        event: "http_error",
        status: response.status,
        request_id: requestId,
      }));
      return null;
    }
    const body = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return (
      body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ??
      ""
    );
  } catch (err) {
    const aborted = err instanceof DOMException && err.name === "AbortError";
    console.error(JSON.stringify({
      level: "error",
      stage: "AiNameOnly",
      event: aborted ? "timeout" : "request_failed",
      request_id: requestId,
    }));
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface AiNameOnlyOptions {
  apiKey: string | undefined;
}

/**
 * Resolve unresolved item names to canonical food names via AI.
 * Returns ParsedItem[] ready to pass into resolve({ seededItems }).
 * Returns [] on any failure (never throws).
 */
export async function aiNameOnlyResolve(
  unresolved: UnresolvedItem[],
  _mealType: string,
  opts: AiNameOnlyOptions,
): Promise<ParsedItem[]> {
  if (!opts.apiKey || unresolved.length === 0) return [];
  const requestId = crypto.randomUUID();
  const prompt = buildPrompt(unresolved);

  let text = await callOnce(prompt, opts.apiKey, requestId);
  if (text === null) text = await callOnce(prompt, opts.apiKey, `${requestId}:retry`);
  if (text === null) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    console.error(JSON.stringify({
      level: "error",
      stage: "AiNameOnly",
      event: "invalid_json",
      request_id: requestId,
    }));
    return [];
  }

  const result = AiNameOnlyResponseSchema.safeParse(parsed);
  if (!result.success) {
    console.error(JSON.stringify({
      level: "error",
      stage: "AiNameOnly",
      event: "schema_rejected",
      request_id: requestId,
      issues: result.error.issues.slice(0, 3),
    }));
    return [];
  }

  const out: ParsedItem[] = [];
  for (let i = 0; i < result.data.items.length; i++) {
    const ai = result.data.items[i];
    const orig = unresolved[i];
    if (!orig) continue;
    out.push({
      raw_text: orig.raw_text,
      quantity: ai.quantity,
      unit: ai.unit,
      food_name: ai.food_name.toLowerCase().trim(),
    });
  }
  return out;
}