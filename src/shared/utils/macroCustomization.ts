import type { ActivityLevel } from '@/shared/utils/onboardingMath';
import { isGymActivity } from '@/shared/utils/paceEngine';

export interface MacroDraft {
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface MacroValidationContext {
  weightKg: number;
  /** Protein basis weight (for non-gym cut this is the Devine-adjusted or target-weight basis; else current weight). Defaults to weightKg. */
  basisWeightKg?: number;
  maintenanceKcal: number;
  goal: 'cut' | 'recomp' | 'bulk';
  activity: ActivityLevel;
  age: number;
}

export interface MacroThresholds {
  proteinFloorPerKg: number;
  fatFloorPerKg: number;
  cutWeeklyRatePct: number;
  gymCutWeeklyRatePct: number;
  bulkWeeklyRatePct: number;
}

export const DEFAULT_MACRO_THRESHOLDS: MacroThresholds = {
  proteinFloorPerKg: 0.8,
  fatFloorPerKg: 0.6,
  cutWeeklyRatePct: 1.0,
  gymCutWeeklyRatePct: 0.7,
  bulkWeeklyRatePct: 0.35,
};

export const KCAL_TOLERANCE = 4;

export function recomputeCarbsForKcal(kcal: number, protein: number, fat: number): number {
  return Math.max(0, Math.round((kcal - 4 * protein - 9 * fat) / 4));
}

export function recomputeKcalForCarbs(protein: number, fat: number, carbs: number): number {
  return 4 * protein + 9 * fat + 4 * carbs;
}

export interface MacroValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  kcalFromMacros: number;
  kcalDiff: number;
  impliedWeeklyChangeKg: number;
  impliedWeeklyRatePct: number;
}

export function validateCustomMacros(
  draft: MacroDraft,
  ctx: MacroValidationContext,
  thresholds: MacroThresholds = DEFAULT_MACRO_THRESHOLDS,
): MacroValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!Number.isFinite(draft.calories) || draft.calories <= 0) errors.push('Calories must be a positive number');
  if (!Number.isFinite(draft.protein) || draft.protein < 0) errors.push('Protein must be zero or more');
  if (!Number.isFinite(draft.fat) || draft.fat < 0) errors.push('Fat must be zero or more');
  if (!Number.isFinite(draft.carbs) || draft.carbs < 0) errors.push('Carbs must be zero or more');

  const kcalFromMacros = recomputeKcalForCarbs(draft.protein, draft.fat, draft.carbs);
  const kcalDiff = kcalFromMacros - draft.calories;
  if (Math.abs(kcalDiff) > KCAL_TOLERANCE) {
    errors.push(`Macros disagree with calories by ${kcalDiff > 0 ? '+' : ''}${kcalDiff} kcal`);
  }

  const basis = ctx.basisWeightKg ?? ctx.weightKg;
  if (basis > 0) {
    if (draft.protein / basis < thresholds.proteinFloorPerKg) {
      warnings.push(`Protein is below ${thresholds.proteinFloorPerKg} g/kg of bodyweight`);
    }
    if (draft.fat / basis < thresholds.fatFloorPerKg) {
      warnings.push(`Fat is below ${thresholds.fatFloorPerKg} g/kg of bodyweight`);
    }
  }

  const impliedWeeklyChangeKg = ((ctx.maintenanceKcal - draft.calories) * 7) / 7700;
  const impliedWeeklyRatePct = ctx.weightKg > 0 ? (Math.abs(impliedWeeklyChangeKg) / ctx.weightKg) * 100 : 0;
  const capPct =
    ctx.goal === 'bulk'
      ? thresholds.bulkWeeklyRatePct
      : ctx.goal === 'cut' && isGymActivity(ctx.activity)
      ? thresholds.gymCutWeeklyRatePct
      : thresholds.cutWeeklyRatePct;
  if (impliedWeeklyRatePct > capPct) {
    warnings.push(`Implied rate is ${impliedWeeklyRatePct.toFixed(2)}%/week — above the ${capPct}% guideline`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    kcalFromMacros,
    kcalDiff,
    impliedWeeklyChangeKg,
    impliedWeeklyRatePct,
  };
}