import { useMemo } from 'react';
import { Plus } from 'lucide-react';
import { KpiCard } from './KpiCard';
import type { OwnedGym, PromoCodeRow, GymMember, GymTeamMember } from '../../services/gymOwnerService';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function OverviewPanel({
  gym: _gym,
  members,
  codes,
  onGenerateCode,
  paused,
  team,
}: {
  gym: OwnedGym;
  members: GymMember[];
  codes: PromoCodeRow[];
  onGenerateCode: () => void;
  paused: boolean;
  team: GymTeamMember[];
}) {
  const owner = team.find((t) => t.role === 'owner');
  const coowner = team.find((t) => t.role === 'coowner');
  const activeCodes = useMemo(() => codes.filter((c) => c.active).length, [codes]);

  const joinedThisWeek = useMemo(() => {
    const cutoff = Date.now() - WEEK_MS;
    return members.filter((m) => new Date(m.redeemedAt).getTime() >= cutoff).length;
  }, [members]);

  const liveCount = useMemo(
    () =>
      codes.filter(
        (c) =>
          c.active &&
          (c.maxRedemptions === null || c.currentRedemptions < c.maxRedemptions),
      ).length,
    [codes],
  );
  const canGenerate = liveCount < 2;

  return (
    <div className="gym-stack">
      <div className="gym-glass p-3 flex items-center justify-between">
        <div>
          <div className="gym-label">Team</div>
          <div className="text-[14px] text-white mt-1">
            Owner: <span className="font-semibold">{owner?.name ?? '—'}</span>
            {coowner && (
              <> · Co-owner: <span className="font-semibold">{coowner.name}</span></>
            )}
          </div>
        </div>
      </div>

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
          label="Joined this week"
          value={joinedThisWeek}
          sublabel="Last 7 days"
        />
      </div>

      <button
        type="button"
        onClick={onGenerateCode}
        disabled={!canGenerate || paused}
        className="gym-primary-btn w-full"
      >
        <Plus size={14} strokeWidth={2.5} />
        Generate code
      </button>

      {paused && (
        <p className="gym-caption">
          Your plan has ended. Upgrade to Discipline or above to generate codes.
        </p>
      )}
      {!paused && !canGenerate && (
        <p className="gym-caption">
          2 active codes. One must fill up or be turned off before generating another.
        </p>
      )}
    </div>
  );
}