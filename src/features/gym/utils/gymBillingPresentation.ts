import type { GymRow } from '../services/gymService';

export function gymBillingPresentation(gym: Pick<GymRow,'gym_status'|'billing_status'|'current_period_end'|'cancel_at_cycle_end'|'last_payment_status'>, now = Date.now()) {
  if (gym.gym_status === 'paused') return { label: 'Paused', showWarning: false, date: gym.current_period_end };
  if (!gym.current_period_end) return { label: 'Confirming payment', showWarning: false, date: null };
  const risk = gym.cancel_at_cycle_end || ['failed','pending','halted'].includes(gym.last_payment_status ?? '') || ['halted','expired','completed'].includes(gym.billing_status);
  const end = new Date(gym.current_period_end).getTime();
  const daysLeft = Number.isFinite(end) ? Math.ceil((end - now) / 86_400_000) : Number.POSITIVE_INFINITY;
  const date = new Date(gym.current_period_end).toLocaleDateString('en-IN');
  return { label: risk ? `Pauses in ${Math.max(daysLeft,0)} days` : `Renews ${date}`, showWarning: risk && daysLeft <= 7, date: gym.current_period_end };
}
