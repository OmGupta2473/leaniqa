import { haptics } from '@/shared/utils/haptics';
import { cn } from '@/shared/utils/utils';

export type ConsoleTab = 'overview' | 'codes' | 'members' | 'settings';

const TABS: { id: ConsoleTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'codes', label: 'Codes' },
  { id: 'members', label: 'Members' },
  { id: 'settings', label: 'Settings' },
];

export function ConsoleTabBar({
  active,
  onChange,
}: {
  active: ConsoleTab;
  onChange: (t: ConsoleTab) => void;
}) {
  return (
    <div className="gym-tabs" role="tablist" aria-label="Gym console">
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={active === t.id}
          onClick={() => {
            haptics.tap();
            onChange(t.id);
          }}
          className={cn('gym-tab', active === t.id && 'gym-tab-active')}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}