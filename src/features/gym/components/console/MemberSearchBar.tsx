import { Search } from 'lucide-react';
import { cn } from '@/shared/utils/utils';

export type MemberFilter = 'all' | 'active' | 'expiring' | 'expired';

const FILTERS: { id: MemberFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'expiring', label: 'Expiring' },
  { id: 'expired', label: 'Expired' },
];

export function MemberSearchBar({
  query,
  onQueryChange,
  filter,
  onFilterChange,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  filter: MemberFilter;
  onFilterChange: (f: MemberFilter) => void;
}) {
  return (
    <div className="gym-stack" style={{ gap: 8 }}>
      <div className="gym-search">
        <Search size={16} className="text-[rgba(255,255,255,0.4)]" />
        <input
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Search members by name"
          aria-label="Search members by name"
          className="flex-1 bg-transparent border-none outline-none text-[15px] text-white placeholder:text-[rgba(255,255,255,0.35)]"
        />
      </div>
      <div className="gym-filters" role="group" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => onFilterChange(f.id)}
            className={cn('gym-filter-pill', filter === f.id && 'gym-filter-pill-active')}
            aria-pressed={filter === f.id}
          >
            {f.label}
          </button>
        ))}
      </div>
    </div>
  );
}