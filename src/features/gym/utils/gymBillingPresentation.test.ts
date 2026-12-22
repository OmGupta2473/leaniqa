import { describe, expect, it } from 'vitest';
import { gymBillingPresentation } from './gymBillingPresentation';

const base = { gym_status: 'active', billing_status: 'active', current_period_end: '2026-12-25T00:00:00.000Z', cancel_at_cycle_end: false, last_payment_status: 'paid' };
describe('gym billing presentation', () => {
  it('shows real renewal date when renewal is healthy', () => {
    expect(gymBillingPresentation(base, Date.parse('2026-12-20T00:00:00.000Z')).label).toMatch(/^Renews/);
  });
  it('warns in the final seven days when cancellation or payment risk exists', () => {
    const dueSoon = { ...base, cancel_at_cycle_end: true };
    expect(gymBillingPresentation(dueSoon, Date.parse('2026-12-20T00:00:00.000Z')).showWarning).toBe(true);
    expect(gymBillingPresentation(dueSoon, Date.parse('2026-12-15T00:00:00.000Z')).showWarning).toBe(false);
  });
  it('shows a paused state without member-facing billing details', () => {
    expect(gymBillingPresentation({ ...base, gym_status: 'paused' }).label).toBe('Paused');
  });
});
