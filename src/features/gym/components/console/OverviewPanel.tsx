import { useMemo } from 'react';
import { Plus } from 'lucide-react';
import { KpiCard } from './KpiCard';
import type { OwnedGym, PromoCodeRow, GymMember } from '../../services/gymOwnerService';

export function OverviewPanel({
  gym,
  members,
  codes,
  onGenerateCode,
}: {
  gym: OwnedGym;
  members: GymMember[];
  codes: PromoCodeRow[];
  onGenerateCode: () => void;
}) {
  const now = Date.now();
  const activeMembers = useMemo(
    () => members.filter((m) => new Date(m.membershipUntil).getTime() > now).length,
    [members, now],
  );
  const activeCodes = useMemo(() => codes.filter((c) => c.active).length, [codes]);
  const capacity = gym.maxMembers > 0 ? gym.maxMembers : 5;
  const slotsPct = capacity > 0 ? activeMembers / capacity : 0;

  return (
    <div className="gym-stack">
      <div className="gym-kpi-grid">
        <KpiCard
          label="Total members"
          value={members.length}
          sublabel="All-time redemptions"
        />
        <KpiCard
          label="Active codes"
          value={activeCodes}
          sublabel={`${codes.length} total`}
        />
        <KpiCard
          label="Slots used"
          value={`${activeMembers} / ${capacity}`}
          sublabel={`${activeMembers} of ${capacity} slots used`}
          progress={slotsPct}
        />
      </div>

      <button type="button" onClick={onGenerateCode} className="gym-primary-btn w-full">
        <Plus size={14} strokeWidth={2.5} />
        Generate code
      </button>
    </div>
  );
}