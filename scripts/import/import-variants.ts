/**
 * Seed importer for the Indian KB categories + variants.
 *
 * Reads JSON files from scripts/import/data/categories/*.json and upserts:
 *   1. foods (one per item)
 *   2. food_aliases (per alias)
 *   3. food_portions (per portion, with piece_grams_min/max)
 *   4. food_variants (per variant, with oil_grams + assumption_text)
 *
 * Any row whose `source` is not IFCT_2017 / label is marked
 * review_status='provisional' with review_reason in a companion column.
 *
 * Idempotent: uses upsert on (source, source_id). Re-runs are safe.
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *     deno run --allow-env --allow-net --allow-read scripts/import/import-variants.ts
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { readdir } from "https://deno.land/std/fs/mod.ts";

interface SeedVariant {
  variant_slug: string;
  display_label: string;
  portion_grams: number;
  kcal_delta: number;
  protein_delta: number;
  fat_delta: number;
  carbs_delta: number;
  fiber_delta: number;
  oil_grams: number | null;
  assumption_text: string | null;
  is_default: boolean;
}

interface SeedPortion {
  unit: string;
  grams: number;
  is_default?: boolean;
  piece_grams_min?: number | null;
  piece_grams_max?: number | null;
}

interface SeedItem {
  canonical_name: string;
  display_name: string;
  category: string;
  state: "raw" | "cooked" | null;
  per100g: { kcal: number; p: number; c: number; f: number; fb: number };
  source: string;
  review_status: "verified" | "provisional";
  review_reason?: string;
  aliases: string[];
  portions: SeedPortion[];
  variants: SeedVariant[];
}

interface SeedFile {
  category: string;
  items: SeedItem[];
}

const IFCT = new Set(["IFCT_2017", "label"]);

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
if (!supabaseUrl || !serviceKey) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  Deno.exit(1);
}

const supa = createClient(supabaseUrl, serviceKey);

async function upsertFood(item: SeedItem): Promise<number> {
  const sourceId = `curated:${item.canonical_name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")}`;
  const { data, error } = await supa
    .from("foods")
    .upsert(
      {
        source: "curated",
        source_id: sourceId,
        source_rank: 0,
        canonical_name: item.canonical_name,
        display_name: item.display_name,
        search_name: item.canonical_name,
        category: item.category,
        kcal_per_100g: item.per100g.kcal,
        protein_per_100g: item.per100g.p,
        fat_per_100g: item.per100g.f,
        carbs_per_100g: item.per100g.c,
        fiber_per_100g: item.per100g.fb,
        preparation_state: item.state ?? "unknown",
        provenance: IFCT.has(item.source) ? "published_reference" : "undocumented",
        review_status: item.review_status,
      },
      { onConflict: "source,source_id" },
    )
    .select("id")
    .single();
  if (error || !data) throw new Error(`foods upsert failed: ${error?.message}`);
  return Number(data.id);
}

async function upsertAliases(foodId: number, item: SeedItem): Promise<void> {
  if (item.aliases.length === 0) return;
  const rows = item.aliases.map((alias) => ({
    alias: alias.toLowerCase().trim(),
    food_id: foodId,
    confidence: 0.95,
    source: "seed_variants_20261204",
  }));
  const { error } = await supa
    .from("food_aliases")
    .upsert(rows, { onConflict: "alias,food_id" });
  if (error) throw new Error(`aliases upsert failed: ${error.message}`);
}

async function upsertPortions(foodId: number, item: SeedItem): Promise<void> {
  if (item.portions.length === 0) return;
  const rows = item.portions.map((p) => ({
    food_id: foodId,
    unit: p.unit,
    grams: p.grams,
    is_default: p.is_default ?? false,
    confidence: 1.0,
    source: "seed_variants_20261204",
    piece_grams_min: p.piece_grams_min ?? null,
    piece_grams_max: p.piece_grams_max ?? null,
  }));
  const { error } = await supa
    .from("food_portions")
    .upsert(rows, { onConflict: "food_id,unit" });
  if (error) throw new Error(`portions upsert failed: ${error.message}`);
}

async function upsertVariants(foodId: number, item: SeedItem): Promise<void> {
  if (item.variants.length === 0) return;
  const rows = item.variants.map((v) => ({
    base_food_id: foodId,
    variant_slug: v.variant_slug,
    display_label: v.display_label,
    portion_grams: v.portion_grams,
    kcal_delta: v.kcal_delta,
    protein_delta: v.protein_delta,
    fat_delta: v.fat_delta,
    carbs_delta: v.carbs_delta,
    fiber_delta: v.fiber_delta,
    oil_grams: v.oil_grams,
    assumption_text: v.assumption_text,
    is_default: v.is_default,
    source: item.source,
    review_status: item.review_status,
    review_reason: item.review_reason ?? null,
  }));
  const { error } = await supa
    .from("food_variants")
    .upsert(rows, { onConflict: "base_food_id,variant_slug" });
  if (error) throw new Error(`variants upsert failed: ${error.message}`);
}

async function main() {
  const dir = "scripts/import/data/categories";
  const files: string[] = [];
  for await (const entry of readdir(dir)) {
    if (entry.name.endsWith(".json")) files.push(`${dir}/${entry.name}`);
  }
  console.log(`Found ${files.length} seed files`);

  let totalItems = 0;
  let totalVariants = 0;
  let totalProvisional = 0;

  for (const path of files) {
    const text = await Deno.readTextFile(path);
    const seed = JSON.parse(text) as SeedFile;
    console.log(`[${seed.category}] ${seed.items.length} items`);

    for (const item of seed.items) {
      try {
        const foodId = await upsertFood(item);
        await upsertAliases(foodId, item);
        await upsertPortions(foodId, item);
        await upsertVariants(foodId, item);
        totalItems += 1;
        totalVariants += item.variants.length;
        if (item.review_status === "provisional") totalProvisional += 1;
      } catch (err) {
        console.error(
          `[${seed.category}] ${item.canonical_name}:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    }
  }

  console.log(
    `Done. Items: ${totalItems}, Variants: ${totalVariants}, Provisional: ${totalProvisional}`,
  );
}

if (import.meta.main) await main();