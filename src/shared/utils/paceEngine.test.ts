import { describe, it, expect } from 'vitest';
import {
  computeMaintenancePlan,
  computePacePlan,
  fatFactorFor,
  proteinFactorFor,
  selectProteinBasisKg,
  mapDbActivityLabelToActivityLevel,
  DB_ACTIVITY_LABELS,
  isGymActivity,
  getAvailableCutPaces,
  evaluateCutEligibility,
  applyCalorieGuardrails,
  CUT_PACES,
  CALORIE_FLOOR_MALE,
  CALORIE_FLOOR_FEMALE,
  type CutPace,
  type ActivityLevel,
} from './paceEngine';


describe('proteinFactorFor — gym vs non-gym', () => {
  const gymCases: Array<[ActivityLevel, 'cut' | 'recomp' | 'bulk', number | null, number]> = [
    ['moderate', 'cut', 22, 2.1],
    ['moderate', 'cut', 16, 2.1],
    ['moderate', 'cut', 10, 1.9],
    ['moderate', 'cut', 6, 1.9],
    ['active', 'cut', 22, 2.1],
    ['athlete', 'cut', 22, 2.1],
    ['moderate', 'recomp', null, 2.0],
    ['athlete', 'recomp', null, 2.0],
    ['moderate', 'bulk', 8, 1.8],
    ['athlete', 'bulk', 8, 1.8],
  ];
  gymCases.forEach(([activity, goal, pace, expected]) => {
    it(`gym ${activity} ${goal} pace ${pace} -> ${expected}`, () => {
      expect(proteinFactorFor(goal, pace, activity, 30)).toBe(expected);
    });
  });

  it('non-gym cut -> 1.4', () => {
    expect(proteinFactorFor('cut', 22, 'sedentary', 30)).toBe(1.4);
    expect(proteinFactorFor('cut', 22, 'light', 30)).toBe(1.4);
  });

  it('non-gym age 40 boundary: 39 -> 1.1, 40 -> 1.3', () => {
    expect(proteinFactorFor('recomp', null, 'sedentary', 39)).toBe(1.1);
    expect(proteinFactorFor('recomp', null, 'sedentary', 40)).toBe(1.3);
  });

  it('non-gym bulk -> 1.2 (our choice; not in the source table)', () => {
    expect(proteinFactorFor('bulk', 8, 'sedentary', 30)).toBe(1.2);
  });

  it('non-gym everyday / maintain / recomp -> 1.1', () => {
    expect(proteinFactorFor('recomp', null, 'light', 30)).toBe(1.1);
    expect(proteinFactorFor('maintain', null, 'sedentary', 30)).toBe(1.1);
  });
});

describe('fatFactorFor — gym vs non-gym', () => {
  it('gym cut tiers', () => {
    expect(fatFactorFor('cut', 22, 'moderate')).toBe(0.7);
    expect(fatFactorFor('cut', 16, 'moderate')).toBe(0.7);
    expect(fatFactorFor('cut', 10, 'moderate')).toBe(0.8);
    expect(fatFactorFor('cut', 6, 'moderate')).toBe(0.8);
  });
  it('gym recomp / bulk / maintain', () => {
    expect(fatFactorFor('recomp', null, 'athlete')).toBe(0.8);
    expect(fatFactorFor('bulk', 8, 'moderate')).toBe(0.95);
    expect(fatFactorFor('maintain', null, 'active')).toBe(0.8);
  });
  it('non-gym values unchanged from legacy', () => {
    expect(fatFactorFor('cut', 22, 'sedentary')).toBe(0.7);
    expect(fatFactorFor('recomp', null, 'light')).toBe(0.85);
    expect(fatFactorFor('bulk', 8, 'sedentary')).toBe(0.9);
    expect(fatFactorFor('maintain', null, 'sedentary')).toBe(0.8);
  });
  it('no activity arg -> legacy fallback', () => {
    expect(fatFactorFor('cut', 22)).toBe(0.7);
    expect(fatFactorFor('bulk', 8)).toBe(0.9);
  });
});

describe('selectProteinBasisKg', () => {
  it('gym returns current weight', () => {
    expect(selectProteinBasisKg({ weightKg: 78, heightCm: 175, sex: 'Male', activity: 'moderate', goal: 'cut', targetWeightKg: 65 })).toBe(78);
  });
  it('non-gym non-cut returns current weight', () => {
    expect(selectProteinBasisKg({ weightKg: 78, heightCm: 175, sex: 'Male', activity: 'sedentary', goal: 'recomp' })).toBe(78);
  });
  it('non-gym cut with target_weight below current uses target', () => {
    expect(selectProteinBasisKg({ weightKg: 100, heightCm: 170, sex: 'Male', activity: 'sedentary', goal: 'cut', targetWeightKg: 80 })).toBe(80);
  });
  it('non-gym cut with target_weight >= current ignores target', () => {
    // BMI 100/1.7^2 = 34.6 >= 25 -> Devine male at 170cm: 50 + 2.3*((170/2.54)-60) = 50 + 2.3*6.93 = 65.94 -> adjusted 65.94 + 0.4*(100-65.94) = 79.56
    const v = selectProteinBasisKg({ weightKg: 100, heightCm: 170, sex: 'Male', activity: 'sedentary', goal: 'cut', targetWeightKg: 110 });
    expect(v).toBeCloseTo(79.56, 1);
  });
  it('non-gym cut, no target, BMI < 25 -> current weight', () => {
    expect(selectProteinBasisKg({ weightKg: 70, heightCm: 175, sex: 'Male', activity: 'sedentary', goal: 'cut' })).toBe(70);
  });
  it('short adult with BMI < 25 -> current weight (BMI guard trips first)', () => {
    // 152cm, 55kg -> BMI 23.8 < 25 -> returns current weight before Devine is consulted
    expect(
      selectProteinBasisKg({
        weightKg: 55,
        heightCm: 152,
        sex: 'Male',
        activity: 'sedentary',
        goal: 'cut',
      }),
    ).toBe(55);
  });

  it('short adult with BMI >= 25 -> BMI-22.5 fallback when Devine is unavailable', () => {
    // 150cm woman, 70kg -> BMI 31.1 >= 25. Devine unavailable (150/2.54=59.06in <= 60).
    // Fallback: weight at BMI 22.5 = 22.5 * 1.5^2 = 50.625 kg.
    const basis = selectProteinBasisKg({
      weightKg: 70,
      heightCm: 150,
      sex: 'Female',
      activity: 'sedentary',
      goal: 'cut',
    });
    expect(basis).toBeCloseTo(50.625, 2);
  });

  it('short adult fallback never returns above current weight', () => {
    const basis = selectProteinBasisKg({
      weightKg: 70,
      heightCm: 150,
      sex: 'Female',
      activity: 'sedentary',
      goal: 'cut',
    });
    expect(basis).toBeLessThanOrEqual(70);
  });
  it('never returns a basis above current weight', () => {
    const v = selectProteinBasisKg({ weightKg: 60, heightCm: 180, sex: 'Female', activity: 'sedentary', goal: 'cut' });
    expect(v).toBeLessThanOrEqual(60);
  });
});

const base = { weightKg: 78, maintenanceKcal: 2136 };

describe('computeMaintenancePlan', () => {
  it('TM-1: proteinG === 125 (78 * 1.6 = 124.8 → 125)', () => {
    const result = computeMaintenancePlan(base);
    expect(result.proteinG).toBe(125);
  });

  it('TM-2: fatG === 70 (78 * 0.9 = 70.2 → 70)', () => {
    const result = computeMaintenancePlan(base);
    expect(result.fatG).toBe(70);
  });

  it('TM-3: carbsG === 252', () => {
    const result = computeMaintenancePlan(base);
    expect(result.carbsG).toBe(252);
  });

  it('TM-4: throws when weightKg <= 0', () => {
    expect(() => computeMaintenancePlan({ ...base, weightKg: 0 })).toThrow('weightKg must be positive');
    expect(() => computeMaintenancePlan({ ...base, weightKg: -1 })).toThrow('weightKg must be positive');
  });

  it('TM-5: throws when maintenanceKcal <= 0', () => {
    expect(() => computeMaintenancePlan({ ...base, maintenanceKcal: 0 })).toThrow('maintenanceKcal must be positive');
    expect(() => computeMaintenancePlan({ ...base, maintenanceKcal: -1 })).toThrow('maintenanceKcal must be positive');
  });
});

describe('computePacePlan', () => {
  // ComputePacePlan without activity/age defaults to non-gym (sedentary, 30).
  // Non-gym cut protein factor = 1.4 g/kg (basisWeightKg == weightKg for BMI < 25;
  // 78 kg / 178 cm -> BMI ~24.6, so current weight), fat factor = 0.7.
  // ComputePacePlan without activity/age defaults to non-gym (sedentary, 30).
  // heightCm omitted -> fallback 175. 78 kg / 175 cm -> BMI ~25.47 >= 25 ->
  // non-gym cut uses Devine-adjusted basis: 70.46 + 0.4*(78-70.46) = 73.48.
  // protein = round(73.48 * 1.4) = 103. fat = round(78 * 0.7) = 55.
  const paceTests: Array<{ pace: CutPace; expected: ReturnType<typeof computePacePlan> }> = [
    {
      pace: 22,
      expected: {
        pace: 22,
        targetKcal: 1666,
        proteinG: 103,
        fatG: 51,
        carbsG: 199,
        deficitKcal: 470,
        deficitPct: 22,
        calorieFloorApplied: false,
        rateCapApplied: false,
        cutBlocked: false,
      },
    },
    {
      pace: 16,
      expected: {
        pace: 16,
        targetKcal: 1794,
        proteinG: 103,
        fatG: 51,
        carbsG: 231,
        deficitKcal: 342,
        deficitPct: 16,
        calorieFloorApplied: false,
        rateCapApplied: false,
        cutBlocked: false,
      },
    },
    {
      pace: 10,
      expected: {
        pace: 10,
        targetKcal: 1922,
        proteinG: 103,
        fatG: 53,
        carbsG: 258,
        deficitKcal: 214,
        deficitPct: 10,
        calorieFloorApplied: false,
        rateCapApplied: false,
        cutBlocked: false,
      },
    },
    {
      pace: 6,
      expected: {
        pace: 6,
        targetKcal: 2008,
        proteinG: 103,
        fatG: 56, // 25%-of-kcal floor (55.78 → 56) beats 78 × 0.7 = 54.6 → 55
        carbsG: 273, // (2008 - 412 - 504) / 4 = 273
        deficitKcal: 128,
        deficitPct: 6,
        calorieFloorApplied: false,
        rateCapApplied: false,
        cutBlocked: false,
      },
    },
  ];

  paceTests.forEach(({ pace, expected }) => {
    it(`TP-${pace}: matches expected values`, () => {
      const result = computePacePlan({ ...base, pace });
      expect(result).toEqual(expected);
    });
  });

  it('T-MONO-1: monotonicity — protein non-decreasing, targetKcal non-increasing as pace increases', () => {
    const paces: CutPace[] = [...CUT_PACES].sort((a, b) => a - b);
    const results = paces.map((p) => computePacePlan({ ...base, pace: p }));

    for (let i = 1; i < results.length; i++) {
      expect(results[i].proteinG).toBeGreaterThanOrEqual(results[i - 1].proteinG);
      expect(results[i].targetKcal).toBeLessThanOrEqual(results[i - 1].targetKcal);
    }
  });

  it('T-MONO-2: fat floor — fatG >= weightKg * 0.5 for every pace (Iraki 2019 floor)', () => {
    CUT_PACES.forEach((pace) => {
      const result = computePacePlan({ ...base, pace });
      expect(result.fatG).toBeGreaterThanOrEqual(base.weightKg * 0.5);
    });
  });

  it('T-MACRO-1: macros + calories consistency — within 4 kcal of targetKcal', () => {
    CUT_PACES.forEach((pace) => {
      const result = computePacePlan({ ...base, pace });
      const kcalFromMacros = result.proteinG * 4 + result.fatG * 9 + result.carbsG * 4;
      expect(Math.abs(kcalFromMacros - result.targetKcal)).toBeLessThanOrEqual(4);
    });
  });

  it('T-MACRO-2: for 50kg and 120kg users, all paces produce non-negative carbsG', () => {
    [50, 120].forEach((weightKg) => {
      CUT_PACES.forEach((pace) => {
        const result = computePacePlan({ weightKg, maintenanceKcal: 2136, pace });
        expect(result.carbsG).toBeGreaterThanOrEqual(0);
      });
    });
  });

  it('T-VALID-1: throws when pace is not in [22, 16, 10, 6]', () => {
    // @ts-expect-error testing runtime validation
    expect(() => computePacePlan({ ...base, pace: 17 })).toThrow('pace must be one of 22, 16, 10, 6');
  });

  it('T-FATBASIS-1: 140kg/175cm non-gym cut — fat uses protein basis; ≤ 30% of kcal', () => {
    // BMR(140,175,30,Male)=2349; TDEE sedentary=2819; pace 22 target=2199
    // basis (Devine-adjusted): 70.47 + 0.4*(140-70.47) = 98.28
    // protein = round(98.28*1.4) = 138
    // fat = max(round(98.28*0.7)=69, round(2199*0.25/9)=61) = 69
    const result = computePacePlan({
      weightKg: 140,
      maintenanceKcal: 2819,
      pace: 22,
      activity: 'sedentary',
      age: 30,
      heightCm: 175,
      sex: 'Male',
    });
    expect(result.proteinG).toBe(138);
    expect(result.fatG).toBe(69);
    expect((result.fatG * 9) / result.targetKcal).toBeLessThanOrEqual(0.30);
  });

  it('T-FATBASIS-2: 140kg/175cm gym cut — fat uses current weight (unchanged)', () => {
    // TDEE moderate = 2349 * 1.55 = 3641; pace 22 target = 2840
    // gym basis = 140; protein = round(140*2.1) = 294; fat = round(140*0.7) = 98
    const result = computePacePlan({
      weightKg: 140,
      maintenanceKcal: 3641,
      pace: 22,
      activity: 'moderate',
      age: 30,
      heightCm: 175,
      sex: 'Male',
    });
    expect(result.proteinG).toBe(294);
    expect(result.fatG).toBe(98);
  });
});
  describe('mapDbActivityLabelToActivityLevel', () => {
  const cases: Array<[string | null | undefined, string]> = [
    ['Sedentary', 'sedentary'],
    ['Light', 'light'],
    ['Lightly Active', 'light'],
    ['Moderate', 'moderate'],
    ['Moderately Active', 'moderate'],
    ['Active', 'active'],
    ['Very Active', 'active'],
    ['Very active', 'athlete'],
    ['Athlete', 'athlete'],
    // Unknowns / missing → safe default (non-gym)
    [null, 'sedentary'],
    [undefined, 'sedentary'],
    ['', 'sedentary'],
    ['Unknown', 'sedentary'],
    ['gym-bro', 'sedentary'],
  ];

  cases.forEach(([input, expected]) => {
    it(`maps ${JSON.stringify(input)} -> ${expected}`, () => {
      expect(mapDbActivityLabelToActivityLevel(input)).toBe(expected);
    });
  });

  it('maps every label in DB_ACTIVITY_LABELS exactly as specified', () => {
    const expected: Record<string, ActivityLevel> = {
      'Sedentary': 'sedentary',
      'Light': 'light',
      'Lightly Active': 'light',
      'Moderate': 'moderate',
      'Moderately Active': 'moderate',
      'Active': 'active',
      'Very Active': 'active',
      'Very active': 'athlete',
      'Athlete': 'athlete',
    };
    for (const label of DB_ACTIVITY_LABELS) {
      expect(mapDbActivityLabelToActivityLevel(label)).toBe(expected[label]);
    }
  });

  it('trims whitespace before mapping', () => {
    expect(mapDbActivityLabelToActivityLevel('  Moderate  ')).toBe('moderate');
    expect(mapDbActivityLabelToActivityLevel('Active ')).toBe('active');
  });

  it('gym labels all map into the gym group', () => {
    expect(isGymActivity(mapDbActivityLabelToActivityLevel('Moderate'))).toBe(true);
    expect(isGymActivity(mapDbActivityLabelToActivityLevel('Moderately Active'))).toBe(true);
    expect(isGymActivity(mapDbActivityLabelToActivityLevel('Active'))).toBe(true);
    expect(isGymActivity(mapDbActivityLabelToActivityLevel('Very Active'))).toBe(true);
    expect(isGymActivity(mapDbActivityLabelToActivityLevel('Very active'))).toBe(true);
    expect(isGymActivity(mapDbActivityLabelToActivityLevel('Athlete'))).toBe(true);
  });

  it('non-gym labels all map into the non-gym group', () => {
    expect(isGymActivity(mapDbActivityLabelToActivityLevel('Sedentary'))).toBe(false);
    expect(isGymActivity(mapDbActivityLabelToActivityLevel('Light'))).toBe(false);
    expect(isGymActivity(mapDbActivityLabelToActivityLevel('Lightly Active'))).toBe(false);
    expect(isGymActivity(mapDbActivityLabelToActivityLevel(null))).toBe(false);
    expect(isGymActivity(mapDbActivityLabelToActivityLevel('Unknown'))).toBe(false);
  });
});
describe('Guardrails — Commit 3', () => {
  it('T-GUARD-FLOOR-1: 45kg female, 150cm, 30y, sedentary — cut target clamped to 1200', () => {
    // BMR 1077, TDEE 1292, cut 22% → raw 1008 → floor 1200.
    const r = computePacePlan({
      weightKg: 45,
      maintenanceKcal: 1292,
      pace: 22,
      activity: 'sedentary',
      age: 30,
      heightCm: 150,
      sex: 'Female',
    });
    expect(r.calorieFloorApplied).toBe(true);
    expect(r.rateCapApplied).toBe(false);
    expect(r.targetKcal).toBe(CALORIE_FLOOR_FEMALE);
  });

  it('T-GUARD-FLOOR-2: male floor is 1500', () => {
    // 50kg male, 160cm, 30y, sedentary: BMR 1280, TDEE 1536, cut 22% → raw 1198 → floor 1500.
    const r = computePacePlan({
      weightKg: 50,
      maintenanceKcal: 1536,
      pace: 22,
      activity: 'sedentary',
      age: 30,
      heightCm: 160,
      sex: 'Male',
    });
    expect(r.calorieFloorApplied).toBe(true);
    expect(r.targetKcal).toBe(CALORIE_FLOOR_MALE);
  });

  it('T-GUARD-RATECAP-1: 80kg gym athlete cut 22% — rate capped at 0.7% BW', () => {
    // TDEE athlete = 1780 * 1.9 = 3382. raw 22% target = 2638.
    // gym cap 0.7% * 80 = 0.56 kg/week → 616/day → minTarget 2766.
    const r = computePacePlan({
      weightKg: 80,
      maintenanceKcal: 3382,
      pace: 22,
      activity: 'athlete',
      age: 30,
      heightCm: 180,
      sex: 'Male',
    });
    expect(r.rateCapApplied).toBe(true);
    expect(r.targetKcal).toBe(2766);
    expect(r.calorieFloorApplied).toBe(false);
  });

  it('T-GUARD-RATECAP-2: same weight non-gym — 22% cut does not exceed 1% BW cap', () => {
    // non-gym cap 1% * 80 = 0.8 kg/week → 880/day → minTarget 2502 for maint 3382.
    // raw 2638 > 2502 → no cap applied.
    const r = computePacePlan({
      weightKg: 80,
      maintenanceKcal: 3382,
      pace: 22,
      activity: 'sedentary',
      age: 30,
      heightCm: 180,
      sex: 'Male',
    });
    expect(r.rateCapApplied).toBe(false);
    expect(r.targetKcal).toBe(2638);
  });

  it('T-GUARD-CUTBLOCKED-1: BMI 15.4 → cutBlocked true', () => {
    const r = computePacePlan({
      weightKg: 50,
      maintenanceKcal: 1800,
      pace: 22,
      activity: 'sedentary',
      age: 30,
      heightCm: 180,
      sex: 'Male',
    });
    expect(r.cutBlocked).toBe(true);
  });

  it('T-GUARD-CUTBLOCKED-2: age 17 → cutBlocked true', () => {
    const r = computePacePlan({
      weightKg: 80,
      maintenanceKcal: 2500,
      pace: 22,
      activity: 'sedentary',
      age: 17,
      heightCm: 180,
      sex: 'Male',
    });
    expect(r.cutBlocked).toBe(true);
  });

  it('T-GUARD-BOUNDARY-BMI-18_5: BMI 18.5 exact → not blocked', () => {
    // 60 kg at 180 cm → BMI 18.52
    const { cutBlocked } = evaluateCutEligibility(30, 180, 60);
    expect(cutBlocked).toBe(false);
  });

  it('T-GUARD-BOUNDARY-BMI-18_4: BMI 18.4 → blocked', () => {
    // 59.5 kg at 180 → BMI 18.36
    const { cutBlocked } = evaluateCutEligibility(30, 180, 59.5);
    expect(cutBlocked).toBe(true);
  });

  it('T-GUARD-BOUNDARY-AGE-18: age 18 exact → not blocked', () => {
    const { cutBlocked } = evaluateCutEligibility(18, 180, 80);
    expect(cutBlocked).toBe(false);
  });

  it('T-GUARD-BOUNDARY-AGE-17: age 17 → blocked', () => {
    const { cutBlocked } = evaluateCutEligibility(17, 180, 80);
    expect(cutBlocked).toBe(true);
  });

  it('T-GUARD-BOUNDARY-AGE-50: age 50 → pace 22 still available, no gym protein boost', () => {
    expect(getAvailableCutPaces(50)).toEqual([22, 16, 10, 6]);
    expect(proteinFactorFor('cut', 22, 'moderate', 50)).toBe(2.1);
  });

  it('T-GUARD-BOUNDARY-AGE-51: age 51 → pace 22 hidden, gym protein +0.2', () => {
    expect(getAvailableCutPaces(51)).toEqual([16, 10, 6]);
    expect(proteinFactorFor('cut', 22, 'moderate', 51)).toBeCloseTo(2.3, 5);
    expect(proteinFactorFor('recomp', null, 'moderate', 51)).toBeCloseTo(2.2, 5);
    expect(proteinFactorFor('bulk', 8, 'athlete', 51)).toBeCloseTo(2.0, 5);
  });

  it('T-GUARD-BOUNDARY-BMI-35: BMI 35 exact → no clinician note; 35.1 → note', () => {
    // 98 kg at 167 cm → BMI 35.14
    expect(evaluateCutEligibility(30, 167, 98).clinicianNote).toBe(true);
    // 97.5 kg at 167 → BMI 34.96
    expect(evaluateCutEligibility(30, 167, 97.5).clinicianNote).toBe(false);
  });

  it('T-GUARD-CAP-RAISE: gym age-51 protein factor 2.3 fits under the 2.5 cap', () => {
    // 80 kg, athlete, cut pace 22, age 51: protein factor 2.3 → 184; cap 2.5*80 = 200.
    const r = computePacePlan({
      weightKg: 80,
      maintenanceKcal: 3382,
      pace: 22,
      activity: 'athlete',
      age: 51,
      heightCm: 180,
      sex: 'Male',
    });
    // Rate cap still applies at 0.7% → target 2766; protein = round(80 * 2.3) = 184.
    expect(r.proteinG).toBe(184);
  });
});

