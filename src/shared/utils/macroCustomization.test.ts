import { describe, it, expect } from 'vitest';
import {
  recomputeCarbsForKcal,
  recomputeKcalForCarbs,
  validateCustomMacros,
  DEFAULT_MACRO_THRESHOLDS,
  type MacroValidationContext,
} from './macroCustomization';

describe('recomputeCarbsForKcal', () => {
  it('computes carbs as the kcal remainder', () => {
    expect(recomputeCarbsForKcal(2000, 150, 60)).toBe(215);
  });
  it('rounds to nearest gram', () => {
    expect(recomputeCarbsForKcal(2000, 149, 60)).toBe(216);
    expect(recomputeCarbsForKcal(2001, 150, 60)).toBe(215);
  });
  it('never returns negative carbs', () => {
    expect(recomputeCarbsForKcal(500, 150, 60)).toBe(0);
  });
});

describe('recomputeKcalForCarbs', () => {
  it('computes kcal as 4p + 9f + 4c', () => {
    expect(recomputeKcalForCarbs(150, 60, 215)).toBe(2000);
    expect(recomputeKcalForCarbs(100, 50, 220)).toBe(400 + 450 + 880);
  });
});

describe('validateCustomMacros', () => {
  const ctx: MacroValidationContext = {
    weightKg: 80,
    basisWeightKg: 80,
    maintenanceKcal: 2136,
    goal: 'cut',
    activity: 'sedentary',
    age: 30,
  };

  it('valid when macros match kcal exactly', () => {
    const r = validateCustomMacros({ calories: 2000, protein: 150, fat: 60, carbs: 215 }, ctx);
    expect(r.valid).toBe(true);
    expect(r.errors).toHaveLength(0);
  });

  it('valid within the 4 kcal tolerance', () => {
    const r = validateCustomMacros({ calories: 2000, protein: 150, fat: 60, carbs: 216 }, ctx);
    expect(r.valid).toBe(true);
    expect(r.kcalDiff).toBe(4);
  });

  it('invalid beyond the 4 kcal tolerance', () => {
    const r = validateCustomMacros({ calories: 2000, protein: 150, fat: 60, carbs: 218 }, ctx);
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes('disagree'))).toBe(true);
  });

  it('invalid when any field is negative', () => {
    expect(validateCustomMacros({ calories: 2000, protein: -10, fat: 60, carbs: 215 }, ctx).valid).toBe(false);
  });

  it('invalid when calories is 0', () => {
    expect(validateCustomMacros({ calories: 0, protein: 150, fat: 60, carbs: 215 }, ctx).valid).toBe(false);
  });

  it('warns when protein is below 0.8 g/kg', () => {
    const r = validateCustomMacros(
      { calories: 2000, protein: 63, fat: 60, carbs: recomputeCarbsForKcal(2000, 63, 60) },
      ctx,
    );
    expect(r.valid).toBe(true);
    expect(r.warnings.some((w) => w.includes('Protein'))).toBe(true);
  });

  it('does not warn when protein is exactly 0.8 g/kg', () => {
    const r = validateCustomMacros(
      { calories: 2000, protein: 64, fat: 60, carbs: recomputeCarbsForKcal(2000, 64, 60) },
      ctx,
    );
    expect(r.warnings).toHaveLength(0);
  });

  it('warns when fat is below 0.6 g/kg', () => {
    const r = validateCustomMacros(
      { calories: 2000, protein: 150, fat: 47, carbs: recomputeCarbsForKcal(2000, 150, 47) },
      ctx,
    );
    expect(r.warnings.some((w) => w.includes('Fat'))).toBe(true);
  });

  it('does not warn when fat is exactly 0.6 g/kg', () => {
    const r = validateCustomMacros(
      { calories: 2000, protein: 150, fat: 48, carbs: recomputeCarbsForKcal(2000, 150, 48) },
      ctx,
    );
    expect(r.warnings.some((w) => w.includes('Fat'))).toBe(false);
  });

  it('warns when implied cut rate exceeds 1% bodyweight', () => {
    // 80 kg * 1% = 0.8 kg/wk; deficit 881 → 0.801 kg/wk → 1.001%
    const r = validateCustomMacros(
      { calories: 1255, protein: 150, fat: 60, carbs: recomputeCarbsForKcal(1255, 150, 60) },
      ctx,
    );
    expect(r.warnings.some((w) => w.includes('week'))).toBe(true);
  });

  it('does not warn when implied cut rate is under 1%', () => {
    const r = validateCustomMacros(
      { calories: 1800, protein: 150, fat: 60, carbs: recomputeCarbsForKcal(1800, 150, 60) },
      ctx,
    );
    expect(r.warnings.some((w) => w.includes('week'))).toBe(false);
  });

  it('gym cut uses the 0.7% cap', () => {
    const gymCtx: MacroValidationContext = { ...ctx, activity: 'moderate' };
    const r = validateCustomMacros(
      { calories: 1519, protein: 150, fat: 60, carbs: recomputeCarbsForKcal(1519, 150, 60) },
      gymCtx,
    );
    expect(r.warnings.some((w) => w.includes('week'))).toBe(true);
  });

  it('bulk uses the 0.35% cap', () => {
    const bulkCtx: MacroValidationContext = { ...ctx, goal: 'bulk' };
    const r = validateCustomMacros(
      { calories: 2445, protein: 150, fat: 60, carbs: recomputeCarbsForKcal(2445, 150, 60) },
      bulkCtx,
    );
    expect(r.warnings.some((w) => w.includes('week'))).toBe(true);
  });

  it('uses basisWeightKg for per-kg floors when given', () => {
    const ctxWithBasis: MacroValidationContext = { ...ctx, weightKg: 100, basisWeightKg: 75 };
    const r = validateCustomMacros(
      { calories: 2000, protein: 70, fat: 60, carbs: recomputeCarbsForKcal(2000, 70, 60) },
      ctxWithBasis,
    );
    expect(r.warnings.some((w) => w.includes('Protein'))).toBe(false);
  });

  it('DEFAULT_MACRO_THRESHOLDS values', () => {
    expect(DEFAULT_MACRO_THRESHOLDS.proteinFloorPerKg).toBe(0.8);
    expect(DEFAULT_MACRO_THRESHOLDS.fatFloorPerKg).toBe(0.6);
    expect(DEFAULT_MACRO_THRESHOLDS.cutWeeklyRatePct).toBe(1.0);
    expect(DEFAULT_MACRO_THRESHOLDS.gymCutWeeklyRatePct).toBe(0.7);
    expect(DEFAULT_MACRO_THRESHOLDS.bulkWeeklyRatePct).toBe(0.35);
  });
});