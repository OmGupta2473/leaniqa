import { describe, expect, it } from 'vitest';
import { derivePurchasePlan, isPromoOnly } from './purchasePlan';

describe('derivePurchasePlan', () => {
  it('overrides promo_active to free so paid plans remain buyable', () => {
    expect(derivePurchasePlan('premium', 'promo_active')).toBe('free');
  });

  it('keeps real subscription plans as current for purchase', () => {
    expect(derivePurchasePlan('premium', 'sub_active')).toBe('premium');
    expect(derivePurchasePlan('discipline', 'cancelled_but_active')).toBe('discipline');
    expect(derivePurchasePlan('premium', 'one_time_active')).toBe('premium');
    expect(derivePurchasePlan('discipline', 'beta_active')).toBe('discipline');
  });

  it('keeps free users on free', () => {
    expect(derivePurchasePlan('free', 'no_record')).toBe('free');
    expect(derivePurchasePlan('free', 'promo_expired')).toBe('free');
  });

  it('fails safe on unknown reasons — treat as effective plan', () => {
    expect(derivePurchasePlan('premium', 'some_future_reason')).toBe('premium');
  });
});

describe('isPromoOnly', () => {
  it('returns true only for promo_active', () => {
    expect(isPromoOnly('promo_active')).toBe(true);
    expect(isPromoOnly('sub_active')).toBe(false);
    expect(isPromoOnly('beta_active')).toBe(false);
    expect(isPromoOnly('promo_expired')).toBe(false);
    expect(isPromoOnly('')).toBe(false);
  });
});