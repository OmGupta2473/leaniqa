import { useMemo, useState } from 'react';
import {
  recomputeCarbsForKcal,
  recomputeKcalForCarbs,
  validateCustomMacros,
  KCAL_TOLERANCE,
  type MacroDraft,
  type MacroValidationContext,
} from '@/shared/utils/macroCustomization';

export interface MacroCustomizeEditorProps {
  initial: MacroDraft;
  recommended: MacroDraft;
  context: MacroValidationContext;
  onChange: (draft: MacroDraft) => void;
  onReset?: () => void;
}

function parseNum(raw: string): number | null {
  const digits = raw.replace(/[^0-9]/g, '');
  return digits === '' ? null : Number(digits);
}

function NumField({ label, value, onChange }: { label: string; value: number; onChange: (v: number | null) => void }) {
  return (
    <div className="flex items-center bg-zinc-900/60 border border-zinc-800 rounded-xl px-4 focus-within:border-[#D4FF00] transition-colors">
      <span className="text-[13px] text-zinc-400 w-20 shrink-0">{label}</span>
      <input
        aria-label={label}
        inputMode="numeric"
        value={String(value)}
        onChange={(e) => onChange(parseNum(e.target.value))}
        className="w-full min-w-0 bg-transparent py-3 text-[15px] text-white text-right outline-none tabular-nums"
      />
      <span className="text-[12px] text-zinc-500 pl-2 shrink-0">{label === 'Calories' ? 'kcal' : 'g'}</span>
    </div>
  );
}

export function MacroCustomizeEditor({
  initial,
  recommended,
  context,
  onChange,
  onReset,
}: MacroCustomizeEditorProps) {
  const [calories, setCalories] = useState(initial.calories);
  const [protein, setProtein] = useState(initial.protein);
  const [fat, setFat] = useState(initial.fat);
  const [carbs, setCarbs] = useState(initial.carbs);

  const validation = useMemo(
    () => validateCustomMacros({ calories, protein, fat, carbs }, context),
    [calories, protein, fat, carbs, context],
  );

  const handleProtein = (v: number | null) => {
    const p = v ?? 0;
    const nextCarbs = recomputeCarbsForKcal(calories, p, fat);
    setProtein(p);
    setCarbs(nextCarbs);
    onChange({ calories, protein: p, fat, carbs: nextCarbs });
  };

  const handleFat = (v: number | null) => {
    const f = v ?? 0;
    const nextCarbs = recomputeCarbsForKcal(calories, protein, f);
    setFat(f);
    setCarbs(nextCarbs);
    onChange({ calories, protein, fat: f, carbs: nextCarbs });
  };

  const handleCarbs = (v: number | null) => {
    const c = v ?? 0;
    const nextKcal = recomputeKcalForCarbs(protein, fat, c);
    setCarbs(c);
    setCalories(nextKcal);
    onChange({ calories: nextKcal, protein, fat, carbs: c });
  };

  const handleCalories = (v: number | null) => {
    const k = v ?? 0;
    const nextCarbs = recomputeCarbsForKcal(k, protein, fat);
    setCalories(k);
    setCarbs(nextCarbs);
    onChange({ calories: k, protein, fat, carbs: nextCarbs });
  };

  const handleReset = () => {
    setCalories(recommended.calories);
    setProtein(recommended.protein);
    setFat(recommended.fat);
    setCarbs(recommended.carbs);
    onChange(recommended);
    onReset?.();
  };

  const diff = validation.kcalDiff;
  const checkLine =
    diff === 0
      ? null
      : Math.abs(diff) <= KCAL_TOLERANCE
      ? `Off by ${diff > 0 ? '+' : ''}${diff} kcal — within tolerance`
      : `Off by ${diff > 0 ? '+' : ''}${diff} kcal — adjust one field`;

  return (
    <div className="space-y-3">
      <NumField label="Calories" value={calories} onChange={handleCalories} />
      <NumField label="Protein" value={protein} onChange={handleProtein} />
      <NumField label="Fat" value={fat} onChange={handleFat} />
      <NumField label="Carbs" value={carbs} onChange={handleCarbs} />

      <div className="mt-3 text-center text-[13px] text-zinc-400">
        {4 * protein + 9 * fat + 4 * carbs} kcal from macros
      </div>
      {checkLine && (
        <div className={`text-center text-[12px] ${Math.abs(diff) <= KCAL_TOLERANCE ? 'text-zinc-500' : 'text-amber-400'}`}>
          {checkLine}
        </div>
      )}

      {validation.warnings.map((w, i) => (
        <div key={i} className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[12px] text-amber-200">
          {w}
        </div>
      ))}
      {validation.errors.map((e, i) => (
        <div key={i} className="rounded-xl border border-red-500/30 bg-red-500/5 px-3 py-2 text-[12px] text-red-300">
          {e}
        </div>
      ))}

      <button
        type="button"
        onClick={handleReset}
        className="w-full py-2 text-center text-[13px] text-zinc-500 hover:text-[#D4FF00] transition-colors"
      >
        Reset to recommended
      </button>
    </div>
  );
}