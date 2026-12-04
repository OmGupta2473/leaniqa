import { describe, expect, it } from 'vitest';
import { computeMacroBalance } from './macroBalance';

describe('computeMacroBalance', () => {
  it('returns null for zero data', () => {
    expect(computeMacroBalance(0, 0, 0)).toBeNull();
  });

  it('returns null when all inputs are NaN', () => {
    expect(computeMacroBalance(NaN, NaN, NaN)).toBeNull();
  });

  it('uses 4/4/9 kcal-per-gram factors', () => {
    const r = computeMacroBalance(100, 100, 100);
    expect(r).not.toBeNull();
    expect(r!.proteinKcal).toBe(400);
    expect(r!.carbsKcal).toBe(400);
    expect(r!.fatKcal).toBe(900);
    expect(r!.totalKcal).toBe(1700);
  });

  it('percentages always sum to 100', () => {
    // 400/400/900 → 23.5/23.5/52.9 → rounds to 24/24/53 = 101, remainder
    // assigned to fat (largest) → 24/24/52 = 100.
    const r = computeMacroBalance(100, 100, 100);
    expect(r!.proteinPct + r!.carbsPct + r!.fatPct).toBe(100);
    expect(r!.fatPct).toBe(52);
  });

  it('percentages sum to 100 for typical inputs', () => {
    const r = computeMacroBalance(150, 200, 60);
    expect(r).not.toBeNull();
    expect(r!.proteinPct + r!.carbsPct + r!.fatPct).toBe(100);
  });
});