import { Sunrise, Sun, Moon, Coffee } from 'lucide-react';
import { motion } from 'motion/react';
import { cn } from '@/shared/utils/utils';
import { haptics } from '@/shared/utils/haptics';
import { SPRING } from '@/shared/motion/tokens';

type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack';

const SLOTS: Array<{ id: MealSlot; label: string; time: string; Icon: typeof Sunrise }> = [
  { id: 'breakfast', label: 'Breakfast', time: '6 AM - 12 PM', Icon: Sunrise },
  { id: 'lunch', label: 'Lunch', time: '12 PM - 6 PM', Icon: Sun },
  { id: 'dinner', label: 'Dinner', time: '6 PM - 10 PM', Icon: Moon },
  { id: 'snack', label: 'Snack', time: 'Anytime', Icon: Coffee },
];

export function MealTimeTabs({
  value,
  onChange,
}: {
  value: MealSlot | null;
  onChange: (slot: MealSlot) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Meal time"
      className="flex gap-1 overflow-x-auto rounded-[24px] bg-[rgba(255,255,255,0.02)] p-1"
    >
      {SLOTS.map(({ id, label, time, Icon }) => {
        const active = value === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              haptics.tap();
              onChange(id);
            }}
            className={cn(
              'relative flex min-w-0 flex-1 flex-col items-center rounded-[20px] py-1.5 transition-colors',
              active ? 'text-white' : 'text-[rgba(255,255,255,0.4)]',
            )}
          >
            {active && (
              <motion.span
                layoutId="meal-time-tab-pill"
                className="absolute inset-0 -z-10 rounded-[24px] bg-[rgba(255,255,255,0.1)]"
                transition={SPRING.snappy}
              />
            )}
            <Icon size={14} className="mb-1" aria-hidden="true" />
            <span className="text-[13px] font-medium">{label}</span>
            <span className="text-[9px] font-normal text-[rgba(255,255,255,0.32)]">{time}</span>
          </button>
        );
      })}
    </div>
  );
}