import { ChevronRight, Lock } from 'lucide-react';
import { StatusPill } from './StatusPill';
import type { GymMember } from '../../services/gymOwnerService';

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function MemberListRow({ member, onOpen }: { member: GymMember; onOpen: () => void }) {
  const displayName = member.name ?? member.userId.slice(0, 8);

  return (
    <button
      type="button"
      onClick={onOpen}
      className="gym-row"
      aria-label={`Open ${displayName}`}
    >
      <div className="gym-row-main">
        <div className="gym-row-title">{displayName}</div>
        <div className="gym-row-pills">
          <StatusPill membershipUntil={member.membershipUntil} />
          {member.shareMealData && <span className="gym-pill gym-pill-share">Sharing</span>}
          {!member.hasMealAccess && (
            <span className="gym-pill gym-pill-ended">
              <Lock size={10} strokeWidth={2.5} /> Locked
            </span>
          )}
        </div>
        <div className="gym-row-sub">
          Member until {formatDate(member.membershipUntil)} · Joined{' '}
          {formatDate(member.redeemedAt)}
        </div>
      </div>
      <div className="gym-row-end">
        <ChevronRight size={18} />
      </div>
    </button>
  );
}