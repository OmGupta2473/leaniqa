/**
 * parse-meal-photo — two-stage photo meal resolver.
 *
 * Stage A: Gemini vision (multi-model fallback, structured output).
 * Stage B: shared foodResolverV2 — KB is the macro source.
 *
 * Failure statuses (never 502 for model failures):
 *   400  invalid request body
 *   401  unauthorized
 *   413  image too large
 *   422  unparseable after retry
 *   429  provider rate limit
 *   503  all models unavailable / missing secret
 *   504  provider timeout
 *   500  internal error
 */

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  runPhotoMealPipeline,
  type VisionError,
} from "../_shared/photoMealPipeline.ts";
import type {
  ResolverDb,
  FoodRow,
  AliasRow,
  ScoredAlias,
  ScoredFood,
  AmbiguousCandidate,
  MealMemoryRow,
  MemoryWrite,
  PopularMealRow,
} from "../_shared/foodResolverV2.ts";
import type { FoodPortionRow } from "../_shared/portionLookup.ts";
import type { FoodVariantRow } from "../_shared/foodVariants.ts";

const MAX_BASE64_BYTES = 5_000_000; // ~5 MB base64 ≈ 3.7 MB binary

function getCorsHeaders(req: Request) {
  return {
    "Access-Control-Allow-Origin": req.headers.get("Origin") || "*",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, baggage, sentry-trace",
  };
}

function jsonResponse(
  body: unknown,
  status: number,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const RequestSchema = z.object({
  image_base64: z.string().min(50),
  image_mime: z
    .enum(["image/jpeg", "image/png", "image/webp"])
    .default("image/jpeg"),
  meal_type: z.string().max(50).default("unspecified"),
  dietary_preference: z.string().max(50).default("unspecified"),
});

// ---------------------------------------------------------------------------
// ResolverDb implementation (read-only; parse-meal-photo never writes memory)
// ---------------------------------------------------------------------------

class SupabaseResolverDb implements ResolverDb {
  constructor(private readonly supabase: ReturnType<typeof createClient>) {}

  async getFoodByCanonicalName(canonicalName: string): Promise<FoodRow | null> {
    const { data, error } = await this.supabase
      .from("foods")
      .select("*")
      .eq("canonical_name", canonicalName)
      .order("source_rank", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) return null;
    return (data as FoodRow | null) ?? null;
  }

  async getFoodsByIds(ids: number[]): Promise<FoodRow[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.supabase
      .from("foods")
      .select("*")
      .in("id", ids);
    if (error) return [];
    return (data ?? []) as FoodRow[];
  }

  async getAliasByKey(alias: string): Promise<AliasRow | null> {
    const { data, error } = await this.supabase
      .from("food_aliases")
      .select("alias, food_id, portion_grams, portion_unit, confidence")
      .eq("alias", alias)
      .order("confidence", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return null;
    return (data as AliasRow | null) ?? null;
  }

  async fuzzySearchAliases(
    term: string,
    limit: number,
    minSimilarity: number,
  ): Promise<ScoredAlias[]> {
    const { data, error } = await this.supabase.rpc("search_food_aliases", {
      p_term: term,
      p_min_sim: minSimilarity,
      p_limit: limit,
    });
    if (error || !data) return [];
    return (data as Array<{
      alias: string;
      food_id: number;
      portion_grams: number | null;
      portion_unit: string | null;
      confidence: number;
      similarity: number;
    }>).map((r) => ({
      alias: {
        alias: r.alias,
        food_id: r.food_id,
        portion_grams: r.portion_grams,
        portion_unit: r.portion_unit,
        confidence: r.confidence,
      },
      similarity: r.similarity,
    }));
  }

  async fuzzySearchFoods(
    term: string,
    limit: number,
    minSimilarity: number,
  ): Promise<ScoredFood[]> {
    const { data, error } = await this.supabase.rpc("search_foods", {
      p_term: term,
      p_min_sim: minSimilarity,
      p_limit: limit,
    });
    if (error || !data) return [];
    const rows = data as Array<{ food_id: number; similarity: number }>;
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.food_id);
    const foods = await this.getFoodsByIds(ids);
    const byId = new Map(foods.map((f) => [f.id, f]));
    return rows
      .map((r) => {
        const food = byId.get(r.food_id);
        return food ? { food, similarity: r.similarity } : null;
      })
      .filter((x): x is ScoredFood => x != null);
  }

  async getAmbiguousCandidates(term: string): Promise<AmbiguousCandidate[]> {
    const { data, error } = await this.supabase
      .from("food_ambiguous_candidates")
      .select("food_id, rank")
      .eq("term", term)
      .order("rank", { ascending: true });
    if (error) return [];
    return (data ?? []) as AmbiguousCandidate[];
  }

  async getMemoryEntry(): Promise<MealMemoryRow | null> {
    return null; // not used (seededItems path bypasses memory)
  }

  async upsertMemoryEntry(): Promise<void> {
    // no-op: parse-meal-photo never writes memory
  }

  async getPopularMeal(): Promise<PopularMealRow | null> {
    return null; // not used on the seeded path
  }

  async getFoodPortions(foodId: number): Promise<FoodPortionRow[]> {
    const { data, error } = await this.supabase
      .from("food_portions")
      .select("unit, grams, is_default, confidence, piece_grams_min, piece_grams_max")
      .eq("food_id", foodId);
    if (error) return [];
    return (data ?? []).map((r: {
      unit: string;
      grams: number | string;
      is_default: boolean;
      confidence: number | string;
      piece_grams_min: number | string | null;
      piece_grams_max: number | string | null;
    }) => ({
      unit: r.unit,
      grams: typeof r.grams === "string" ? parseFloat(r.grams) : r.grams,
      is_default: r.is_default,
      confidence: typeof r.confidence === "string" ? parseFloat(r.confidence) : r.confidence,
      piece_grams_min: r.piece_grams_min != null
        ? (typeof r.piece_grams_min === "string" ? parseFloat(r.piece_grams_min) : r.piece_grams_min)
        : null,
      piece_grams_max: r.piece_grams_max != null
        ? (typeof r.piece_grams_max === "string" ? parseFloat(r.piece_grams_max) : r.piece_grams_max)
        : null,
    }));
  }

  async getAllAmbiguousTerms(): Promise<string[]> {
    const { data, error } = await this.supabase
      .from("food_ambiguous_terms")
      .select("term");
    if (error) return [];
    return (data ?? []).map((r: { term: string }) => r.term);
  }

  async getFoodVariants(foodId: number): Promise<FoodVariantRow[]> {
    const { data, error } = await this.supabase
      .from("food_variants")
      .select(
        "id, base_food_id, variant_slug, display_label, portion_grams, " +
          "kcal_delta, protein_delta, fat_delta, carbs_delta, fiber_delta, " +
          "oil_grams, assumption_text, is_default, review_status",
      )
      .eq("base_food_id", foodId);
    if (error || !data) return [];
    return data.map((r: Record<string, unknown>) => ({
      id: Number(r.id),
      base_food_id: Number(r.base_food_id),
      variant_slug: String(r.variant_slug),
      display_label: String(r.display_label),
      portion_grams: Number(r.portion_grams),
      kcal_delta: Number(r.kcal_delta),
      protein_delta: Number(r.protein_delta),
      fat_delta: Number(r.fat_delta),
      carbs_delta: Number(r.carbs_delta),
      fiber_delta: Number(r.fiber_delta),
      oil_grams: r.oil_grams != null ? Number(r.oil_grams) : null,
      assumption_text:
        typeof r.assumption_text === "string" ? r.assumption_text : null,
      is_default: Boolean(r.is_default),
      review_status: String(r.review_status),
    }));
  }
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const requestId = crypto.randomUUID();

  // 1. Body
  let body: z.infer<typeof RequestSchema>;
  try {
    body = RequestSchema.parse(await req.json());
  } catch (err) {
    return jsonResponse(
      {
        error: "Invalid request body",
        request_id: requestId,
        error_code: "invalid_body",
        detail: err instanceof Error ? err.message : undefined,
      },
      400,
      corsHeaders,
    );
  }

  // 2. Size cap — reject oversized before any provider call.
  if (body.image_base64.length > MAX_BASE64_BYTES) {
    console.warn(JSON.stringify({
      level: "warn", stage: "parse-meal-photo", event: "payload_too_large",
      base64_length: body.image_base64.length,
      limit: MAX_BASE64_BYTES,
      request_id: requestId,
    }));
    return jsonResponse(
      {
        error: "Photo is too large. Please use a smaller image.",
        request_id: requestId,
        error_code: "payload_too_large",
      },
      413,
      corsHeaders,
    );
  }

  // 3. Auth
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return jsonResponse(
      { error: "Unauthorized: missing Authorization header", request_id: requestId, error_code: "unauthorized" },
      401,
      corsHeaders,
    );
  }
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const token = authHeader.replace(/^Bearer\s+/i, "");
  const { data: userData, error: authError } = await supabase.auth.getUser(token);
  if (authError || !userData?.user) {
    return jsonResponse(
      { error: "Unauthorized: invalid token", request_id: requestId, error_code: "unauthorized" },
      401,
      corsHeaders,
    );
  }

  // 4. Secret
  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    console.error(JSON.stringify({
      level: "error", stage: "parse-meal-photo", event: "missing_secret",
      request_id: requestId,
    }));
    return jsonResponse(
      {
        error: "Photo analysis is not configured. Please type your meal.",
        request_id: requestId,
        error_code: "missing_secret",
      },
      503,
      corsHeaders,
    );
  }

  // 5. Pipeline
  const db = new SupabaseResolverDb(supabase);
  try {
    const result = await runPhotoMealPipeline({
      imageBase64: body.image_base64,
      imageMime: body.image_mime,
      mealType: body.meal_type,
      userId: userData.user.id,
      apiKey,
      requestId,
      db,
    });
    return jsonResponse(result, 200, corsHeaders);
  } catch (err) {
    const visionError = (err as { visionError?: VisionError }).visionError;
    if (visionError) {
      return jsonResponse(
        {
          error: visionError.message,
          request_id: requestId,
          error_code: visionError.code,
          models_tried: undefined,
        },
        visionError.status,
        corsHeaders,
      );
    }
    console.error(JSON.stringify({
      level: "error", stage: "parse-meal-photo", event: "internal_error",
      request_id: requestId,
      message: err instanceof Error ? err.message : String(err),
    }));
    return jsonResponse(
      {
        error: "Something went wrong analyzing this photo. Please try again or type your meal.",
        request_id: requestId,
        error_code: "internal_error",
      },
      500,
      corsHeaders,
    );
  }
});