import { useMemo } from 'react';
import { useHasCompletedOnboarding } from './useHasCompletedOnboarding';
import { useUserStore } from '@/features/profile/store/userStore';
import { calculateMacros, calculateGoalStats } from '../utils/profileCalculations';
import { deriveCarbsFromKcal } from '../utils/macroReconciliation';

export function useCalculatedProfile(enabled = true) {
  if (import.meta.env.DEV) console.time('[PERF] useCalculatedProfile');
  const { profile, goal, hasCompletedOnboarding, isLoading } = useHasCompletedOnboarding(enabled);
  const onboardingData = useUserStore(s => s.onboardingData);
  const macroOverrides = useUserStore(s => s.macroOverrides) || {};
  
  const mergedData = useMemo(() => {
    const data = { ...onboardingData };
    if (profile) {
      data.name = profile.name;
      data.age = profile.age;
      data.gender = profile.gender;
      data.activityLevel = profile.activity_level;
      data.weightKg = profile.weight;
      data.heightCm = profile.height;
      data.tdee = profile.maintenance_kcal;
      data.proteinMid = profile.protein_target;
      data.dietaryPreference = profile.dietary_preference;
      
      const calcM = calculateMacros(profile.weight, profile.height, profile.age, profile.gender, profile.activity_level);
      // Commit 4: the min/max range bands from calculateMacros reflected the
      // pre-Commit-1 factor tables (1.6/1.8/2.0/2.2) and had no consumers in
      // src/ — the UI only shows the mid targets derived from
      // profile.{protein,fat,carbs}_target. Dropped to keep mergedData
      // honest. calcM is still used for tdee (calculateGoalStats) and the
      // proteinMid fallback below.
      
      if (goal) {
        data.currentBodyFatPct = goal.current_bf;
        data.targetBodyFatPct = goal.target_bf;
        data.chosenStrategyName = goal.strategy;
        data.dailyDeficit = goal.deficit_kcal;
        
        const calcG = calculateGoalStats(calcM.tdee, profile.weight, goal.current_bf, goal.target_bf, goal.deficit_kcal);
        data.fatToLoseKg = calcG.fatToLoseKg;
        data.targetWeightKg = goal.target_weight || calcG.targetWeightKg;
        data.dailyCalorieGoal = profile.target_kcal ?? calcG.dailyCalorieGoal;
        data.estimatedWeeks = calcG.estimatedWeeks;
        data.estimatedCompletionDate = goal.target_date 
          ? new Date(goal.target_date).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
          : calcG.targetDateStr;
          
        let fatPercentageMid = 0.265;
        const act = profile.activity_level as string;
        if (act === 'Sedentary') {
          fatPercentageMid = 0.25;
        } else if (act === 'Moderately Active' || act === 'Moderate') {
          fatPercentageMid = 0.275;
        } else if (act === 'Very Active' || act === 'Active') {
          fatPercentageMid = 0.285;
        } else if (act === 'Athlete' || act === 'Very active') {
          fatPercentageMid = 0.30;
        }

        const isCarbsOverridden = (profile.carbs_target != null) || (macroOverrides.carbs_target != null);
        const isFatOverridden = (profile.fat_target != null) || (macroOverrides.fat_target != null);
        // Profile wins (DB truth written at commit or via EditNutritionModal);
        // macroOverrides.protein_target is the fallback for cases where the
        // profile row predates the protein column, or where 2.13's commit
        // mirrored an override but the refetch hasn't landed yet.
        // calcM.proteinMid is the last-resort default matching data.proteinMid.
        const finalProtein =
          profile.protein_target ?? macroOverrides.protein_target ?? calcM.proteinMid;
        let finalFat = isFatOverridden ? (profile.fat_target ?? macroOverrides.fat_target) : null;
        let finalCarbs = isCarbsOverridden ? (profile.carbs_target ?? macroOverrides.carbs_target) : null;

        // Non-cut goals with an explicit target_kcal: target_kcal is authoritative
        // and carbs are derived from it plus the user's protein/fat. Auto-heal a
        // stored carbs_target that conflicts with that derived value — such rows
        // were written by a pre-fix EditNutritionModal and are treated as stale.
        //
        // Do NOT heal when the user has set an explicit override in
        // macroOverrides.carbs_target. That is the only signal we have of
        // deliberate user intent, and silently overwriting it was the bug.
        const isNonCut = goal.goal_type !== 'cut';
        const hasExplicitUserCarbsOverride = macroOverrides.carbs_target != null;
        if (
          isNonCut &&
          !hasExplicitUserCarbsOverride &&
          profile.target_kcal != null &&
          profile.protein_target != null &&
          profile.fat_target != null
        ) {
          const derived = deriveCarbsFromKcal(
            profile.target_kcal,
            finalProtein,
            profile.fat_target,
          );
          if (derived.feasible) {
            finalFat = profile.fat_target;
            finalCarbs = derived.carbsG;
          }
          // If !feasible, fall through to the existing derivation. EditNutrition
          // gates saving infeasible splits, so this only affects legacy rows.
        }

        if (finalFat == null && finalCarbs == null) {
          finalFat = Math.round((calcG.dailyCalorieGoal * fatPercentageMid) / 9);
          finalCarbs = Math.max(0, Math.round((calcG.dailyCalorieGoal - (finalProtein * 4) - (finalFat * 9)) / 4));
        } else if (finalFat != null && finalCarbs == null) {
          finalCarbs = Math.max(0, Math.round((calcG.dailyCalorieGoal - (finalProtein * 4) - (finalFat * 9)) / 4));
        } else if (finalFat == null && finalCarbs != null) {
          finalFat = Math.max(0, Math.round((calcG.dailyCalorieGoal - (finalProtein * 4) - (finalCarbs * 4)) / 9));
        }

        data.targetMacros = {
          protein: finalProtein,
          fat: finalFat,
          carbs: finalCarbs
        };
        data.manualOverrides = {
          carbs: isCarbsOverridden,
          fat: isFatOverridden
        };
      }
    }
    return data;
  }, [onboardingData, profile, goal, macroOverrides]);

  if (import.meta.env.DEV) console.timeEnd('[PERF] useCalculatedProfile');
  return { profileData: mergedData, profile, goal, hasCompletedOnboarding, isLoading };
}
