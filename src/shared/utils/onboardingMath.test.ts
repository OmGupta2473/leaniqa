import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  calculateBMR,
  calculateMaintenance,
  calculateBMI,
  suggestGoal,
  calculatePlan,
  estimateTimeline,
  applyMacroOverrides,
  ACTIVITY_MULTIPLIERS,
  GOAL_ADJUSTMENTS,
  type OnboardingInput,
  type GoalType,
} from './onboardingMath';
import { selectProteinBasisKg } from './paceEngine';

// 80 kg, 180 cm, 30 y/o sedentary male - reused by the plan tests.
const baseInput: OnboardingInput = {
  sex: 'Male',
  age: 30,
  heightCm: 180,
  weightKg: 80,
  activity: 'sedentary',
};

// Fixed "today" (2026-01-15, local noon) so the timeline dates are deterministic.
const FIXED_TODAY = new Date(2026, 0, 15, 12, 0, 0);

describe('onboardingMath', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_TODAY);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('T-1: calculateBMR for an 80kg/180cm/30yo male is 1780 kcal', () => {
    // 10*80 + 6.25*180 - 5*30 + 5
    expect(calculateBMR(baseInput)).toBe(1780);
  });

  it('T-2: calculateBMR for a 65kg/165cm/28yo female is 1380 kcal', () => {
    // 10*65 + 6.25*165 - 5*28 - 161 = 1380.25 -> 1380
    const input: OnboardingInput = {
      ...baseInput,
      sex: 'Female',
      weightKg: 65,
      heightCm: 165,
      age: 28,
    };
    expect(calculateBMR(input)).toBe(1380);
  });

  it('T-3: calculateBMI(180, 80) is 24.69', () => {
    expect(calculateBMI(180, 80)).toBe(24.69);
  });

  it('T-4: calculateBMI(165, 90) is 33.06', () => {
    expect(calculateBMI(165, 90)).toBe(33.06);
  });

  it('T-5: suggestGoal(18) is bulk', () => {
    expect(suggestGoal(18)).toBe('bulk');
  });

  it('T-6: suggestGoal(22) is recomp', () => {
    expect(suggestGoal(22)).toBe('recomp');
  });

  it('T-7: suggestGoal(28) is cut', () => {
    expect(suggestGoal(28)).toBe('cut');
  });

  it('T-8: suggestGoal(20) is recomp (threshold is inclusive on the upper end)', () => {
    expect(suggestGoal(20)).toBe('recomp');
  });

  it('T-9: suggestGoal(25) is cut (threshold is inclusive on the upper end)', () => {
    expect(suggestGoal(25)).toBe('cut');
  });
  it('T-10: calculatePlan for a cut returns the expected numbers (non-gym)', () => {
    const plan = calculatePlan(baseInput, 'cut');

    expect(plan.bmr).toBe(1780);
    expect(calculateMaintenance(baseInput)).toBe(2136); // 1780 * ACTIVITY_MULTIPLIERS.sedentary
    expect(plan.maintenance).toBe(2136);
    expect(plan.targetCalories).toBe(1666); // 2136 * (1 + GOAL_ADJUSTMENTS.cut)
    // sedentary -> non-gym cut protein factor 1.4, fat 0.7; basis = current (BMI 24.69 < 25)
    expect(plan.proteinBasisKg).toBe(80);
    expect(plan.proteinG).toBe(112); // round(80 * 1.4)
    expect(plan.fatG).toBe(56); // max(round(80 * 0.7), round(1666 * 0.25 / 9)) = max(56, 46)
    expect(plan.carbsG).toBe(179); // (1666 - 112*4 - 56*9) / 4 = 178.5 -> 179
    expect(plan.bmi).toBe(24.69);
    expect(plan.goalType).toBe('cut');
    expect(plan.goalAdjustmentPct).toBe(-22);
  });

  it('T-11: calculatePlan for a recomp keeps maintenance and shifts macros (non-gym)', () => {
    const plan = calculatePlan(baseInput, 'recomp');

    expect(plan.targetCalories).toBe(2136); // 2136 * (1 + GOAL_ADJUSTMENTS.recomp)
    // sedentary, age 30 -> non-gym recomp protein 1.1, fat 0.85
    expect(plan.proteinBasisKg).toBe(80);
    expect(plan.proteinG).toBe(88); // round(80 * 1.1)
    expect(plan.fatG).toBe(68); // max(round(80 * 0.85), round(2136 * 0.25 / 9)) = max(68, 59)
    expect(plan.carbsG).toBe(293); // (2136 - 88*4 - 68*9) / 4 = 293
    expect(plan.goalType).toBe('recomp');
    expect(plan.goalAdjustmentPct).toBe(0);
  });

  it('T-12: calculatePlan for a bulk raises target calories and lowers protein (non-gym)', () => {
    const plan = calculatePlan(baseInput, 'bulk');

    expect(plan.targetCalories).toBe(2307); // 2136 * (1 + GOAL_ADJUSTMENTS.bulk)
    // non-gym bulk: protein 1.2 (our choice for non-lifters), fat 0.9 (legacy)
    expect(plan.proteinBasisKg).toBe(80);
    expect(plan.proteinG).toBe(96); // round(80 * 1.2)
    expect(plan.fatG).toBe(72); // max(round(80 * 0.9), round(2307 * 0.25 / 9)) = max(72, 64)
    expect(plan.carbsG).toBe(319); // (2307 - 96*4 - 72*9) / 4 = 318.75 -> 319
    expect(plan.goalType).toBe('bulk');
    expect(plan.goalAdjustmentPct).toBe(8);
  });

  it('T-13: macros reconcile with target calories within 5 kcal for every goal', () => {
    const goals: GoalType[] = ['cut', 'recomp', 'bulk'];

    for (const goal of goals) {
      const plan = calculatePlan(baseInput, goal);
      const macroKcal = plan.proteinG * 4 + plan.fatG * 9 + plan.carbsG * 4;

      expect(plan.carbsG).toBeGreaterThanOrEqual(0);
      expect(Math.abs(macroKcal - plan.targetCalories)).toBeLessThanOrEqual(5);
    }
  });
  it('T-14: estimateTimeline for a cut at 80kg projects -6.4kg in 13 weeks', () => {
    const plan = calculatePlan(baseInput, 'cut');
    const timeline = estimateTimeline(baseInput, 'cut', plan);

    expect(timeline.weeksToGoal).toBe(13); // ceil(6.4 / 0.5)
    expect(timeline.estimatedGoalWeightKg).toBe(73.6);
    // 2026-01-15 + 13 weeks (91 days)
    expect(timeline.estimatedGoalDate).toBe('2026-04-16');
  });

  it('T-15: estimateTimeline for a bulk at 60kg projects +3.0kg in 12 weeks', () => {
    const input: OnboardingInput = { ...baseInput, weightKg: 60 };
    const plan = calculatePlan(input, 'bulk');
    const timeline = estimateTimeline(input, 'bulk', plan);

    expect(timeline.weeksToGoal).toBe(12); // ceil(3.0 / 0.25)
    expect(timeline.estimatedGoalWeightKg).toBe(63.0);
    // 2026-01-15 + 12 weeks (84 days)
    expect(timeline.estimatedGoalDate).toBe('2026-04-09');
  });

  it('T-16: estimateTimeline for a recomp returns nulls', () => {
    const plan = calculatePlan(baseInput, 'recomp');
    const timeline = estimateTimeline(baseInput, 'recomp', plan);

    expect(timeline.weeksToGoal).toBeNull();
    expect(timeline.estimatedGoalDate).toBeNull();
    expect(timeline.estimatedGoalWeightKg).toBeNull();
  });
  it('T-17: throws when heightCm is not positive', () => {
    expect(() => calculateBMR({ ...baseInput, heightCm: 0 })).toThrow(/height/i);
    expect(() => calculatePlan({ ...baseInput, heightCm: 0 }, 'cut')).toThrow(/height/i);
    expect(() => calculateBMI(0, 80)).toThrow(/height/i);
  });

  it('T-18: throws when age is out of range', () => {
    expect(() => calculateBMR({ ...baseInput, age: 150 })).toThrow(/age/i);
    expect(() => calculateMaintenance({ ...baseInput, age: 150 })).toThrow(/age/i);
    expect(() =>
      estimateTimeline({ ...baseInput, age: 150 }, 'cut', calculatePlan(baseInput, 'cut'))
    ).toThrow(/age/i);
  });

  it('T-19: throws when weightKg is not positive', () => {
    expect(() => calculateBMR({ ...baseInput, weightKg: -5 })).toThrow(/weight/i);
    expect(() => calculatePlan({ ...baseInput, weightKg: -5 }, 'cut')).toThrow(/weight/i);
    expect(() => calculateBMI(180, -5)).toThrow(/weight/i);
  });
});
  it('T-EM-1: applyMacroOverrides returns overrides verbatim when all are set', () => {
    const plan = { proteinG: 104, fatG: 52, carbsG: 204, targetCalories: 1640 };
    const overrides = { proteinG: 120, fatG: 50, carbsG: 190, calories: 1600 };
    expect(applyMacroOverrides(plan, overrides)).toEqual({
      proteinG: 120,
      fatG: 50,
      carbsG: 190,
      calories: 1600,
    });
  });

  it('T-EM-2: applyMacroOverrides returns plan values when overrides is null', () => {
    const plan = { proteinG: 104, fatG: 52, carbsG: 204, targetCalories: 1640 };
    expect(applyMacroOverrides(plan, null)).toEqual({
      proteinG: 104, fatG: 52, carbsG: 204, calories: 1640,
    });
    expect(applyMacroOverrides(plan, undefined)).toEqual({
      proteinG: 104, fatG: 52, carbsG: 204, calories: 1640,
    });
  });

  it('T-EM-3: applyMacroOverrides falls back per-field on partial overrides', () => {
    const plan = { proteinG: 104, fatG: 52, carbsG: 204, targetCalories: 1640 };
    expect(applyMacroOverrides(plan, { proteinG: 120 })).toEqual({
      proteinG: 120, fatG: 52, carbsG: 204, calories: 1640,
    });
  });
  describe('onboardingMath — protein basis + non-gym/gym factors', () => {
  it('T-PB-1: non-gym cut, BMI < 25 -> basis = current weight', () => {
    const plan = calculatePlan(baseInput, 'cut');
    expect(plan.proteinBasisKg).toBe(80);
  });

  it('T-PB-2: non-gym cut, BMI >= 25 -> Devine-adjusted basis', () => {
    const input: OnboardingInput = { ...baseInput, weightKg: 100, heightCm: 170 };
    // BMI = 100 / 1.7^2 = 34.6; Devine male 170cm = 50 + 2.3 * ((170/2.54) - 60) = 65.94; adjusted = 65.94 + 0.4*(100-65.94) = 79.56
    const plan = calculatePlan(input, 'cut');
    expect(plan.proteinBasisKg).toBeCloseTo(79.56, 1);
    // protein = round(79.56 * 1.4) = 111
    expect(plan.proteinG).toBe(111);
  });

  it('T-PB-3: non-gym cut with target_weight < current -> basis = target', () => {
    const input: OnboardingInput = { ...baseInput, weightKg: 100, heightCm: 170, targetWeightKg: 80 };
    const plan = calculatePlan(input, 'cut');
    expect(plan.proteinBasisKg).toBe(80);
    expect(plan.proteinG).toBe(112); // round(80 * 1.4)
  });

  it('T-PB-4: gym user -> basis = current weight regardless of target', () => {
    const input: OnboardingInput = { ...baseInput, activity: 'moderate', weightKg: 100, heightCm: 170, targetWeightKg: 80 };
    const plan = calculatePlan(input, 'cut');
    expect(plan.proteinBasisKg).toBe(100);
    expect(plan.proteinG).toBe(210); // round(100 * 2.1)
  });

  it('T-PB-5: gym cut pace 22 -> protein 2.1 g/kg, fat floor beats g/kg', () => {
    // moderate TDEE = 1780 * 1.55 = 2759; pace 22 target = 2759 * 0.78 = 2152
    const input: OnboardingInput = { ...baseInput, activity: 'moderate', weightKg: 80 };
    const plan = calculatePlan(input, 'cut', 8, 22);
    expect(plan.proteinG).toBe(168); // round(80 * 2.1)
    expect(plan.fatG).toBe(60); // max(round(80 * 0.7) = 56, round(2152 * 0.25 / 9) = 60) = 60
  });

  it('T-PB-6: gym cut pace 10 -> protein 1.9 g/kg, fat floor beats g/kg', () => {
    // pace 10 target = 2759 * 0.90 = 2483
    const input: OnboardingInput = { ...baseInput, activity: 'moderate', weightKg: 80 };
    const plan = calculatePlan(input, 'cut', 8, 10);
    expect(plan.proteinG).toBe(152); // round(80 * 1.9)
    expect(plan.fatG).toBe(69); // max(64, round(2483 * 0.25 / 9) = 69) = 69
  });

  it('T-PB-7: gym recomp -> protein 2.0, fat floor from maintenance', () => {
    // athlete TDEE = 1780 * 1.9 = 3382; recomp target = 3382
    const input: OnboardingInput = { ...baseInput, activity: 'athlete' };
    const plan = calculatePlan(input, 'recomp');
    expect(plan.proteinG).toBe(160); // round(80 * 2.0)
    expect(plan.fatG).toBe(94); // max(round(80 * 0.8) = 64, round(3382 * 0.25 / 9) = 94) = 94
  });

  it('T-PB-8: gym bulk -> protein 1.8, fat floor from surplus target', () => {
    // moderate TDEE = 2759; bulk 8% target = 2759 * 1.08 = 2980
    const input: OnboardingInput = { ...baseInput, activity: 'moderate' };
    const plan = calculatePlan(input, 'bulk', 8);
    expect(plan.proteinG).toBe(144); // round(80 * 1.8)
    expect(plan.fatG).toBe(83); // max(round(80 * 0.95) = 76, round(2980 * 0.25 / 9) = 83) = 83
  });

  it('T-PB-9: no goal selected -> plan defaults to cut (pins OnboardingPage fallback)', () => {
    // OnboardingPage: `const goal: GoalType = draft.goalOverride ?? 'cut'`
    const draft: { goalOverride: GoalType | null } = { goalOverride: null };
    const fallbackGoal: GoalType = draft.goalOverride ?? 'cut';
    const withDefault = calculatePlan(baseInput, fallbackGoal, 8, 22);
    const explicit = calculatePlan(baseInput, 'cut', 8, 22);
    expect(withDefault).toEqual(explicit);
  });

  it('T-PB-10: non-gym age 39 vs 40 (recomp)', () => {
    const age39: OnboardingInput = { ...baseInput, age: 39 };
    const age40: OnboardingInput = { ...baseInput, age: 40 };
    expect(calculatePlan(age39, 'recomp').proteinG).toBe(88); // 80 * 1.1
    expect(calculatePlan(age40, 'recomp').proteinG).toBe(104); // 80 * 1.3
  });

  it('T-PB-11: protein cap 2.2 * weightKg still applies', () => {
    // 120kg gym cut pace 22 -> 2.1 * 120 = 252, cap 264 -> 252
    const input: OnboardingInput = { ...baseInput, activity: 'moderate', weightKg: 120 };
    const plan = calculatePlan(input, 'cut', 8, 22);
    expect(plan.proteinG).toBe(252);
  });

  it('T-FATBASIS-3: 140kg/175cm non-gym cut — calculatePlan fat uses protein basis', () => {
    const input: OnboardingInput = {
      sex: 'Male', age: 30, heightCm: 175, weightKg: 140, activity: 'sedentary',
    };
    const plan = calculatePlan(input, 'cut');
    // BMR 2349, TDEE 2819, target 2199; basis 98.28 (Devine-adjusted)
    // protein = round(98.28*1.4) = 138; fat = max(round(98.28*0.7)=69, 61) = 69
    expect(plan.proteinBasisKg).toBeCloseTo(98.28, 1);
    expect(plan.proteinG).toBe(138);
    expect(plan.fatG).toBe(69);
    expect((plan.fatG * 9) / plan.targetCalories).toBeLessThanOrEqual(0.30);
  });

  it('T-FATBASIS-4: 140kg/175cm gym cut — calculatePlan fat uses current weight (unchanged)', () => {
    const input: OnboardingInput = {
      sex: 'Male', age: 30, heightCm: 175, weightKg: 140, activity: 'moderate',
    };
    const plan = calculatePlan(input, 'cut');
    // TDEE moderate = 3641, target 2840; gym basis = 140
    // protein = round(140*2.1) = 294; fat = round(140*0.7) = 98
    expect(plan.proteinG).toBe(294);
    expect(plan.fatG).toBe(98);
  });
});
    it('T-PB-12: basis changes smoothly across the Devine boundary (152 vs 152.5 cm, 70 kg male)', () => {
    const at152 = selectProteinBasisKg({
      weightKg: 70, heightCm: 152, sex: 'Male', activity: 'sedentary', goal: 'cut',
    });
    const at152_5 = selectProteinBasisKg({
      weightKg: 70, heightCm: 152.5, sex: 'Male', activity: 'sedentary', goal: 'cut',
    });
    // 152 cm: Devine unavailable (59.84 in) -> BMI-22.5 fallback = 22.5 * 1.52^2 = 51.98
    // 152.5 cm: Devine available (60.04 in) -> 50 + 2.3*0.04 = 50.09 -> adjusted 58.05
    expect(at152).toBeCloseTo(51.98, 1);
    expect(at152_5).toBeCloseTo(58.05, 1);
    expect(Math.abs(at152_5 - at152)).toBeLessThanOrEqual(8);
  });

