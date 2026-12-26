/**
 * Pace engine — evidence-based calorie and macro adjustments for cut goals.
 *
 * Formula sources:
 *   - Morton et al. 2018, Br J Sports Med — protein plateau at ~1.6 g/kg
 *     bodyweight for maintenance / muscle gain
 *   - Helms et al. 2014, JISSN — 2.3–3.1 g/kg LBM recommended during a
 *     deficit for lean athletes (≈ 2.0–2.4 g/kg bodyweight)
 *   - Longland et al. 2016, Am J Clin Nutr — 2.4 g/kg bodyweight during an
 *     aggressive deficit preserved lean mass better than 1.2 g/kg
 *   - Iraki et al. 2019, Sports — fat floor ~0.5 g/kg for hormonal health
 *   - Wishnofsky 1958, Am J Clin Nutr — 7700 kcal ≈ 1 kg body fat
 *
 * Design: as the deficit gets steeper, protein (g/kg) goes UP to protect
 * muscle, fat (g/kg) goes DOWN toward a floor, and carbs absorb the rest.
 * The macros are not scaled proportionally — protein is protected.
 */

export const CUT_PACES = [22, 16, 10, 6] as const;
export type CutPace = typeof CUT_PACES[number];

export const GAIN_PACES = [8, 10, 12] as const;
export type GainPace = typeof GAIN_PACES[number];

export const MAINTENANCE_PROTEIN_G_PER_KG = 1.6;
export const MAINTENANCE_FAT_G_PER_KG = 0.9;

/**
 * Protein factor (g/kg) based on goal and pace.
 * For cut/bulk, pace-specific factor takes precedence.
 * For maintain/recomp, fixed factor applies.
 */
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'athlete';

export function isGymActivity(activity: ActivityLevel): boolean {
  return activity === 'moderate' || activity === 'active' || activity === 'athlete';
}

/**
 * Every activity label the profiles.activity_level column can hold.
 *
 * Source: onboardingMath.ACTIVITY_MULTIPLIERS, OnboardingPage.ACTIVITY_TO_DB_LABEL,
 * and EditProfileModal's per-option dbLabel. Grep the codebase for
 * `activity_level` / `ACTIVITY_TO_DB_LABEL` if a new label is ever added —
 * this list is the single source of truth and must match the DB.
 */
export const DB_ACTIVITY_LABELS = [
  'Sedentary',
  'Light',
  'Lightly Active',
  'Moderate',
  'Moderately Active',
  'Active',
  'Very Active',
  'Very active',
  'Athlete',
] as const;

export type DbActivityLabel = (typeof DB_ACTIVITY_LABELS)[number];

/**
 * Map the stored profiles.activity_level string to the paceEngine enum.
 *
 * Every label in DB_ACTIVITY_LABELS is handled explicitly. The label is
 * trimmed first (defends against DB rows with stray whitespace); unknown /
 * null / empty values fall back to 'sedentary' (non-gym, safe default).
 *
 * Spelling note: legacy data has BOTH 'Very Active' (capital A) and
 * 'Very active' (lowercase a). To keep backward compatibility with existing
 * rows and legacy multipliers:
 *   - 'Very Active' -> 'active'
 *   - 'Very active' -> 'athlete'
 * Protein and fat factors are identical for 'active' and 'athlete' in
 * every branch that matters (both are gym; both get 2.1/1.9 cut tiers,
 * 2.0 recomp, 1.8 bulk, 0.7/0.8 cut fat, 0.8 recomp, 0.95 bulk fat), so
 * this split is behaviourally harmless.
 *
 * Previously each caller (ProfilePage, SciencePage) translated the label
 * with its own if/else chain, and the chains disagreed — "Very Active",
 * "Moderately Active", and "Lightly Active" fell through to 'sedentary'
 * in some paths, silently granting gym users the non-gym protein table.
 * This helper removes that class of bug.
 */
export function mapDbActivityLabelToActivityLevel(
  label: string | null | undefined,
): ActivityLevel {
  const t = typeof label === 'string' ? label.trim() : '';
  switch (t) {
    case 'Sedentary':
      return 'sedentary';
    case 'Light':
    case 'Lightly Active':
      return 'light';
    case 'Moderate':
    case 'Moderately Active':
      return 'moderate';
    case 'Active':
    case 'Very Active':
      return 'active';
    case 'Very active':
    case 'Athlete':
      return 'athlete';
    default:
      return 'sedentary';
  }
}

/**
 * Protein factor (g/kg) based on goal, pace, and whether the user trains
 * regularly (moderate/active/athlete) vs not (sedentary/light).
 *
 * - Gym cut: 22/16 -> 2.1, 10/6 -> 1.9 (bigger deficit -> more protein).
 * - Gym recomp: 2.0. Gym bulk: 1.8. Gym maintain: 1.6.
 * - Non-gym: cut 1.4, age >= 40 gives 1.3, bulk 1.2, everything else 1.1.
 *   Hard floor applied by caller: 0.8 g/kg (NON_GYM_PROTEIN_HARD_FLOOR_G_PER_KG).
 */
export function proteinFactorFor(
  goal: 'cut' | 'recomp' | 'bulk' | 'maintain',
  paceValue: number | null,
  activity: ActivityLevel,
  age: number,
): number {
  if (isGymActivity(activity)) {
    if (goal === 'cut') {
      if (paceValue === 22 || paceValue === 16) return 2.1;
      if (paceValue === 10 || paceValue === 6) return 1.9;
      return 2.1;
    }
    if (goal === 'recomp') return 2.0;
    if (goal === 'bulk') return 1.8;
    return 1.6;
  }
  // Non-gym
  if (goal === 'cut') return 1.4;
  if (age >= 40) return 1.3;
  if (goal === 'bulk') return 1.2;
  return 1.1;
}

export const NON_GYM_PROTEIN_HARD_FLOOR_G_PER_KG = 0.8;
const MIN_DEVINE_HEIGHT_INCHES = 60;

/**
 * Devine ideal body weight (kg). Returns 0 when height is <= 60 inches, which
 * the caller treats as "unavailable" and falls back to current weight.
 */
export function devineIdealBodyWeightKg(sex: 'Male' | 'Female', heightCm: number): number {
  const inches = heightCm / 2.54;
  if (inches <= MIN_DEVINE_HEIGHT_INCHES) return 0;
  const over60 = inches - 60;
  return sex === 'Female' ? 45.5 + 2.3 * over60 : 50 + 2.3 * over60;
}

/**
 * Weight basis (kg) used to compute protein.
 * - Gym: current weight.
 * - Non-gym fat loss: target_weight if set & below current; else if BMI >= 25,
 *   Devine ideal + 0.4 * (current - ideal); else current.
 * - Never above current.
 */
export function selectProteinBasisKg(args: {
  weightKg: number;
  heightCm: number;
  sex: 'Male' | 'Female';
  activity: ActivityLevel;
  goal: 'cut' | 'recomp' | 'bulk' | 'maintain';
  targetWeightKg?: number | null;
}): number {
  const { weightKg, heightCm, sex, activity, goal, targetWeightKg } = args;
  if (isGymActivity(activity)) return weightKg;
  if (goal !== 'cut') return weightKg;
  if (
    targetWeightKg != null &&
    targetWeightKg > 0 &&
    targetWeightKg < weightKg
  ) {
    return targetWeightKg;
  }
  const heightM = heightCm / 100;
  const bmi = weightKg / (heightM * heightM);
  if (!Number.isFinite(bmi) || bmi < 25) return weightKg;
  const ideal = devineIdealBodyWeightKg(sex, heightCm);
  if (ideal > 0) {
    const adjusted = ideal + 0.4 * (weightKg - ideal);
    return Math.min(weightKg, adjusted);
  }
  // Devine unavailable (short adult, <= 60 in). Use the weight that would
  // put this person at BMI 22.5 — a healthy middle-of-range target — as the
  // basis. Never above current weight (BMI >= 25 guard above ensures it's
  // below).
  const bmiTargetBasis = 22.5 * heightM * heightM;
  return Math.min(weightKg, bmiTargetBasis);
}

/**
 * Fat factor (g/kg). Gym cut tiers match the pace (22/16 -> 0.7, 10/6 -> 0.8);
 * gym recomp 0.8, gym bulk 0.95, gym maintain 0.8.
 * Non-gym: keeps the legacy output (0.7 cut / 0.85 recomp / 0.9 bulk / 0.8 maintain).
 */
export function fatFactorFor(
  goal: 'cut' | 'recomp' | 'bulk' | 'maintain',
  paceValue: number | null = null,
  activity: ActivityLevel | null = null,
): number {
  if (activity && isGymActivity(activity)) {
    if (goal === 'cut') {
      if (paceValue === 22 || paceValue === 16) return 0.7;
      if (paceValue === 10 || paceValue === 6) return 0.8;
      return 0.7;
    }
    if (goal === 'recomp') return 0.8;
    if (goal === 'bulk') return 0.95;
    return 0.8;
  }
  if (goal === 'cut') return 0.7;
  if (goal === 'recomp') return 0.85;
  if (goal === 'bulk') return 0.9;
  return 0.8;
}

export interface MaintenancePlan {
  maintenanceKcal: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
}

export interface MaintenancePlanInput {
  weightKg: number;
  maintenanceKcal: number;
}

/**
 * Compute the maintenance plan — the macros that keep the user at their
 * current weight, no cut. Used to render the "Your maintenance" card.
 *
 * Protein: 1.6 g/kg (Morton 2018 plateau)
 * Fat:     0.9 g/kg (comfortable)
 * Carbs:   the remainder after protein and fat
 *
 * NOTE: Commit 1 keeps this path unchanged — gym/non-gym protein tiers
 * apply to the goal-adjusted plans, not to the maintenance card. A follow-up
 * can align it if needed.
 */
export function computeMaintenancePlan(input: MaintenancePlanInput): MaintenancePlan {
  if (input.weightKg <= 0) throw new Error('weightKg must be positive');
  if (input.maintenanceKcal <= 0) throw new Error('maintenanceKcal must be positive');

  const proteinG = Math.round(input.weightKg * MAINTENANCE_PROTEIN_G_PER_KG);
  const fatG = Math.round(input.weightKg * MAINTENANCE_FAT_G_PER_KG);
  const remainingKcal = input.maintenanceKcal - proteinG * 4 - fatG * 9;
  const carbsG = Math.max(0, Math.round(remainingKcal / 4));

  return {
    maintenanceKcal: input.maintenanceKcal,
    proteinG,
    fatG,
    carbsG,
  };
}

export interface PacePlan {
  pace: CutPace;
  targetKcal: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
  deficitKcal: number;
  /** Percent (positive number, e.g. 22 for -22%). */
  deficitPct: number;
}

export interface PacePlanInput {
  weightKg: number;
  maintenanceKcal: number;
  pace: CutPace;
  /** Optional in Commit 1 — callers that don't pass it get the legacy sedentary behavior. */
  activity?: ActivityLevel;
  age?: number;
  heightCm?: number;
  sex?: 'Male' | 'Female';
  targetWeightKg?: number | null;
}

/**
 * Compute the target macros for a given cut pace.
 *
 * Target calories = maintenance × (1 − pace/100)
 * Protein = basisWeightKg × proteinFactorFor(goal='cut', pace, activity, age)
 * Fat     = weightKg × fatFactorFor(goal='cut', pace, activity)  [floor 0.25 kcal]
 * Carbs   = remainder
 */
export function computePacePlan(input: PacePlanInput): PacePlan {
  if (input.weightKg <= 0) throw new Error('weightKg must be positive');
  if (input.maintenanceKcal <= 0) throw new Error('maintenanceKcal must be positive');
  if (!CUT_PACES.includes(input.pace)) {
    throw new Error(`pace must be one of ${CUT_PACES.join(', ')}`);
  }

  const activity = input.activity ?? 'sedentary';
  const age = input.age ?? 30;

  const targetKcal = Math.round(
    input.maintenanceKcal * (1 - input.pace / 100),
  );

  const basisWeightKg = selectProteinBasisKg({
    weightKg: input.weightKg,
    heightCm: input.heightCm ?? 175, // fallback — only used when activity is gym (returns weightKg)
    sex: input.sex ?? 'Male',
    activity,
    goal: 'cut',
    targetWeightKg: input.targetWeightKg,
  });

  const rawProteinG = Math.round(
    basisWeightKg * proteinFactorFor('cut', input.pace, activity, age),
  );
  const proteinFloorG = Math.round(basisWeightKg * NON_GYM_PROTEIN_HARD_FLOOR_G_PER_KG);
  const proteinG = Math.max(
    Math.min(rawProteinG, Math.round(input.weightKg * 2.2)),
    proteinFloorG,
  );

  // Non-gym cut: base fat on the protein basis weight so a high-BMI user's
  // fat doesn't balloon to 40%+ of calories when the protein basis is much
  // lower than current weight. Gym users keep current weight — the gym fat
  // tiers (0.7/0.8 g/kg) are already set against full bodyweight. The
  // 25%-of-kcal floor still applies either way.
  const fatBasisKg = isGymActivity(activity) ? input.weightKg : basisWeightKg;
  const fatG = Math.round(Math.max(
    fatBasisKg * fatFactorFor('cut', input.pace, activity),
    (targetKcal * 0.25) / 9,
  ));

  let carbsG = Math.max(0, Math.round(
    (targetKcal - proteinG * 4 - fatG * 9) / 4,
  ));
  const roundCheck = targetKcal - (proteinG * 4 + fatG * 9 + carbsG * 4);
  if (Math.abs(roundCheck) > 5) {
    carbsG = Math.max(0, carbsG + Math.round(roundCheck / 4));
  }

  return {
    pace: input.pace,
    targetKcal,
    proteinG,
    fatG,
    carbsG,
    deficitKcal: input.maintenanceKcal - targetKcal,
    deficitPct: input.pace,
  };
}
export interface GainPlan {
  targetKcal: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
  surplusKcal: number;
  gainPace: number;
}

export interface GainPlanInput {
  weightKg: number;
  maintenanceKcal: number;
  gainPace: number;
  activity?: ActivityLevel;
  age?: number;
  heightCm?: number;
  sex?: 'Male' | 'Female';
  targetWeightKg?: number | null;
}

export function computeGainPlan(input: GainPlanInput): GainPlan {
  if (input.weightKg <= 0) throw new Error('weightKg must be positive');
  if (input.maintenanceKcal <= 0) throw new Error('maintenanceKcal must be positive');
  if (!GAIN_PACES.includes(input.gainPace as GainPace)) {
    throw new Error(`gainPace must be one of ${GAIN_PACES.join(', ')}`);
  }

  const activity = input.activity ?? 'sedentary';
  const age = input.age ?? 30;

  const targetKcal = Math.round(input.maintenanceKcal * (1 + input.gainPace / 100));

  const basisWeightKg = selectProteinBasisKg({
    weightKg: input.weightKg,
    heightCm: input.heightCm ?? 175,
    sex: input.sex ?? 'Male',
    activity,
    goal: 'bulk',
    targetWeightKg: input.targetWeightKg,
  });

  const rawProteinG = Math.round(
    basisWeightKg * proteinFactorFor('bulk', input.gainPace, activity, age),
  );
  const proteinFloorG = Math.round(basisWeightKg * NON_GYM_PROTEIN_HARD_FLOOR_G_PER_KG);
  const proteinG = Math.max(
    Math.min(rawProteinG, Math.round(input.weightKg * 2.2)),
    proteinFloorG,
  );

  const fatG = Math.round(Math.max(
    input.weightKg * fatFactorFor('bulk', input.gainPace, activity),
    (targetKcal * 0.25) / 9,
  ));

  let carbsG = Math.max(0, Math.round(
    (targetKcal - proteinG * 4 - fatG * 9) / 4,
  ));
  const roundCheck = targetKcal - (proteinG * 4 + fatG * 9 + carbsG * 4);
  if (Math.abs(roundCheck) > 5) {
    carbsG = Math.max(0, carbsG + Math.round(roundCheck / 4));
  }

  return {
    targetKcal,
    proteinG,
    fatG,
    carbsG,
    surplusKcal: targetKcal - input.maintenanceKcal,
    gainPace: input.gainPace,
  };
}