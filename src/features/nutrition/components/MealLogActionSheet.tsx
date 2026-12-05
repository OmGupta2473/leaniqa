import { BottomSheet } from '@/shared/components/BottomSheet';
import { Camera, MessageSquare, ScanLine, Plus, ChevronRight, LucideIcon } from 'lucide-react';

interface MealLogActionSheetProps {
  isOpen: boolean;
  onClose: () => void;
  onPhoto: () => void;
  onType: () => void;
  onBarcode: () => void;
  onCustom: () => void;
}

interface Row {
  key: 'photo' | 'type' | 'barcode' | 'custom';
  icon: LucideIcon;
  title: string;
  subtitle: string;
  color: string;
}

const ROWS: Row[] = [
  {
    key: 'photo',
    icon: Camera,
    title: 'Photo scan',
    subtitle: 'Snap a photo — I identify the food',
    color: '#A855F7',
  },
  {
    key: 'type',
    icon: MessageSquare,
    title: 'Type meal',
    subtitle: 'Describe in text — most flexible',
    color: '#D4FF00',
  },
  {
    key: 'barcode',
    icon: ScanLine,
    title: 'Barcode scan',
    subtitle: 'Packaged products',
    color: '#378ADD',
  },
  {
    key: 'custom',
    icon: Plus,
    title: 'Custom meal',
    subtitle: 'Enter macros yourself',
    color: '#FFB347',
  },
];

export function MealLogActionSheet({
  isOpen,
  onClose,
  onPhoto,
  onType,
  onBarcode,
  onCustom,
}: MealLogActionSheetProps) {
  const handlers: Record<Row['key'], () => void> = {
    photo: onPhoto,
    type: onType,
    barcode: onBarcode,
    custom: onCustom,
  };

  return (
    <BottomSheet isOpen={isOpen} onClose={onClose}>
      <div className="px-5 pt-3 pb-2">
        <h2 className="text-[20px] font-semibold text-white tracking-tight mb-1">
          Log a meal
        </h2>
        <p className="text-[13px] text-zinc-500 mb-4">
          Choose how you want to log
        </p>
        <div className="flex flex-col gap-2">
          {ROWS.map((row) => {
            const Icon = row.icon;
            return (
              <button
                key={row.key}
                type="button"
                onClick={() => {
                  onClose();
                  // Match MealLoggerPage's own "close then open next" pattern.
                  // 250ms is enough for the sheet's exit transition while
                  // still feeling instant to the user.
                  window.setTimeout(() => handlers[row.key](), 250);
                }}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.03)] hover:bg-[rgba(255,255,255,0.06)] active:scale-[0.98] transition-all text-left min-h-[56px]"
                aria-label={`${row.title} — ${row.subtitle}`}
              >
                <span
                  className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
                  style={{ background: `${row.color}18` }}
                >
                  <Icon size={18} style={{ color: row.color }} strokeWidth={2.4} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-semibold text-white">
                    {row.title}
                  </span>
                  <span className="block text-[12px] text-zinc-500 truncate">
                    {row.subtitle}
                  </span>
                </span>
                <ChevronRight size={16} className="text-zinc-600 shrink-0" />
              </button>
            );
          })}
        </div>
      </div>
    </BottomSheet>
  );
}