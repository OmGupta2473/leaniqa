type Status = 'active' | 'expiring' | 'expired';

const EXPIRING_DAYS = 7;
const EXPIRING_MS = EXPIRING_DAYS * 24 * 60 * 60 * 1000;

function computeStatus(membershipUntil: string): Status {
  const end = new Date(membershipUntil).getTime();
  const now = Date.now();
  if (end <= now) return 'expired';
  if (end - now < EXPIRING_MS) return 'expiring';
  return 'active';
}

const LABEL: Record<Status, string> = {
  active: 'Active',
  expiring: 'Expiring',
  expired: 'Expired',
};

const CLASS: Record<Status, string> = {
  active: 'gym-pill gym-pill-active',
  expiring: 'gym-pill gym-pill-expiring',
  expired: 'gym-pill gym-pill-ended',
};

export function StatusPill({ membershipUntil }: { membershipUntil: string }) {
  const status = computeStatus(membershipUntil);
  return <span className={CLASS[status]}>{LABEL[status]}</span>;
}