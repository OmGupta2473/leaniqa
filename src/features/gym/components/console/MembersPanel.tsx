import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, ChevronRight } from 'lucide-react';
import { haptics } from '@/shared/utils/haptics';
import { MemberListRow } from './MemberListRow';
import { MemberSearchBar, type MemberFilter } from './MemberSearchBar';
import { ConsoleEmpty, ConsoleError, ConsoleSkeletonRows } from './ConsolePrimitives';
import type { GymMember, GymTeamMember } from '../../services/gymOwnerService';
import type { GymRole } from '../../hooks/useGymRole';

const EXPIRING_MS = 7 * 24 * 60 * 60 * 1000;

function memberStatus(m: GymMember): 'active' | 'expiring' | 'expired' {
  const end = new Date(m.membershipUntil).getTime();
  const now = Date.now();
  if (end <= now) return 'expired';
  if (end - now < EXPIRING_MS) return 'expiring';
  return 'active';
}

export function MembersPanel({
  gymId,
  members,
  isLoading,
  error,
  onRetry,
  paused,
  team,
  role,
  currentUserId,
}: {
  gymId: string;
  members: GymMember[];
  isLoading: boolean;
  error: Error | null;
  onRetry: () => void;
  paused: boolean;
  team: GymTeamMember[];
  role: GymRole | undefined;
  currentUserId: string | undefined;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<MemberFilter>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return members.filter((m) => {
      if (q) {
        const name = (m.name ?? '').toLowerCase();
        const id = m.userId.toLowerCase();
        if (!name.includes(q) && !id.includes(q)) return false;
      }
      if (filter !== 'all' && memberStatus(m) !== filter) return false;
      return true;
    });
  }, [members, query, filter]);

  if (isLoading) return <ConsoleSkeletonRows count={3} />;
  if (error) {
    return (
      <ConsoleError
        title="Couldn't load members"
        body="Try again in a moment."
        onRetry={onRetry}
      />
    );
  }
  if (members.length === 0) {
    return (
      <ConsoleEmpty
        icon={<Users size={18} />}
        title="No members yet"
        body="When a member redeems one of your codes, they'll appear here."
      />
    );
  }

  return (
    <div className="gym-stack">
      {team.length > 0 && (
        <div>
          <div className="flex items-center justify-between mb-2">
            <div className="gym-label">Team</div>
          </div>
          <div className="gym-glass">
            {team.map((t) => {
              const isSelf = t.userId === currentUserId;
              const label = isSelf ? 'You' : (t.role === 'owner' ? 'Owner' : 'Co-owner');
              return (
                <button
                  key={t.userId}
                  type="button"
                  onClick={() => {
                    haptics.tap();
                    if (isSelf) navigate('/meals');
                    else navigate(`/gym/${gymId}/member/${t.userId}`);
                  }}
                  className="gym-row"
                >
                  <div className="gym-row-main">
                    <div className="gym-row-title">{t.name}</div>
                    <div className="gym-row-sub">{label}</div>
                  </div>
                  <ChevronRight size={18} className="text-zinc-500 shrink-0" />
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between">
        <div className="gym-label">Members</div>
        <span className="gym-caption tabular-nums">{members.length}</span>
      </div>
      <MemberSearchBar
        query={query}
        onQueryChange={setQuery}
        filter={filter}
        onFilterChange={setFilter}
      />
      {paused && (
        <p className="gym-caption">
          Your plan has ended. Upgrade to Discipline or above to open member data.
        </p>
      )}
      {filtered.length === 0 ? (
        <ConsoleEmpty
          icon={<Users size={18} />}
          title="No matches"
          body="No members match the current search or filter."
        />
      ) : (
        <div className="gym-glass">
          {filtered.map((m) => (
            <MemberListRow
              key={m.userId}
              member={m}
              paused={paused}
              onOpen={() => {
                haptics.tap();
                navigate(`/gym/${gymId}/member/${m.userId}`);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}