export interface MacroBalance {
  proteinPct: number;
  carbsPct: number;
  fatPct: number;
  proteinKcal: number;
  carbsKcal: number;
  fatKcal: number;
  totalKcal: number;
}

const KCAL_PER_G_PROTEIN = 4;
const KCAL_PER_G_CARBS = 4;
const KCAL_PER_G_FAT = 9;

/**
 * Compute calorie-share percentages for protein/carbs/fat from gram averages.
 *
 * - Uses 4/4/9 kcal per gram.
 * - Returns null when totalKcal <= 0 (zero-data guard).
 * - Rounds each percentage, then assigns any rounding remainder to the
 *   macro with the largest kcal so the three percentages sum to exactly 100.
 */
export function computeMacroBalance(
  avgProteinG: number,
  avgCarbsG: number,
  avgFatG: number,
): MacroBalance | null {
  const p = Number.isFinite(avgProteinG) ? avgProteinG : 0;
  const c = Number.isFinite(avgCarbsG) ? avgCarbsG : 0;
  const f = Number.isFinite(avgFatG) ? avgFatG : 0;

  const proteinKcal = p * KCAL_PER_G_PROTEIN;
  const carbsKcal = c * KCAL_PER_G_CARBS;
  const fatKcal = f * KCAL_PER_G_FAT;
  const totalKcal = proteinKcal + carbsKcal + fatKcal;

  if (totalKcal <= 0) return null;

  let proteinPct = Math.round((proteinKcal / totalKcal) * 100);
  let carbsPct = Math.round((carbsKcal / totalKcal) * 100);
  let fatPct = Math.round((fatKcal / totalKcal) * 100);

  const diff = 100 - (proteinPct + carbsPct + fatPct);
  if (diff !== 0) {
    if (proteinKcal >= carbsKcal && proteinKcal >= fatKcal) proteinPct += diff;
    else if (carbsKcal >= fatKcal) carbsPct += diff;
    else fatPct += diff;
  }

  return { proteinPct, carbsPct, fatPct, proteinKcal, carbsKcal, fatKcal, totalKcal };
}