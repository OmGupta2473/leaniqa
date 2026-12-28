import { useEffect, useRef } from 'react';
import { cn } from '@/shared/utils/utils';
import { haptics } from '@/shared/utils/haptics';

export interface ScalePickerProps {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (val: number) => void;
  formatLabel: (val: number) => string;
  formatSubLabel?: (val: number) => string;
  formatTick?: (val: number) => string;
  label?: string;
}

export function ScalePicker({
  value,
  min,
  max,
  step,
  onChange,
  formatLabel,
  formatSubLabel,
  formatTick,
  label,
}: ScalePickerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const isDragging = useRef(false);
  const scrollTimeout = useRef<number | null>(null);

  const ticks: number[] = [];
  for (let i = min; i <= max; i += step) ticks.push(i);

  useEffect(() => {
    if (!containerRef.current || isDragging.current) return;
    const timer = setTimeout(() => {
      const index = Math.round((value - min) / step);
      const container = containerRef.current;
      if (!container) return;
      const item = container.children[index] as HTMLElement;
      if (item) {
        const scrollPos =
          item.offsetLeft - container.offsetWidth / 2 + item.offsetWidth / 2;
        if (typeof container.scrollTo === 'function') {
          container.scrollTo({ left: scrollPos, behavior: 'smooth' });
        }
      }
    }, 50);
    return () => clearTimeout(timer);
  }, [value, min, step]);

  useEffect(() => {
    return () => {
      if (scrollTimeout.current) clearTimeout(scrollTimeout.current);
    };
  }, []);

  const handleScroll = () => {
    const container = containerRef.current;
    if (!container) return;
    const centerX = container.scrollLeft + container.offsetWidth / 2;
    let closestIndex = 0;
    let minDistance = Infinity;
    for (let i = 0; i < container.children.length; i++) {
      const child = container.children[i] as HTMLElement;
      const childCenter = child.offsetLeft + child.offsetWidth / 2;
      const distance = Math.abs(centerX - childCenter);
      if (distance < minDistance) {
        minDistance = distance;
        closestIndex = i;
      }
    }
    const newValue = min + closestIndex * step;
    if (newValue !== value) onChange(newValue);
  };

  const onScroll = () => {
    isDragging.current = true;
    if (scrollTimeout.current) clearTimeout(scrollTimeout.current);
    scrollTimeout.current = window.setTimeout(() => {
      isDragging.current = false;
      haptics.tap();
    }, 150);
    handleScroll();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault();
      onChange(Math.max(min, value - step));
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault();
      onChange(Math.min(max, value + step));
    } else if (event.key === 'Home') {
      event.preventDefault();
      onChange(min);
    } else if (event.key === 'End') {
      event.preventDefault();
      onChange(max);
    }
  };

  return (
    <div
      role="slider"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={formatLabel(value)}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className="relative w-full bg-[#141416] rounded-[20px] border border-white/10 overflow-hidden select-none"
      style={{ height: 152 }}
    >
      {/* Active value */}
      <div className="absolute top-4 left-1/2 -translate-x-1/2 text-center pointer-events-none">
        <div className="text-[26px] font-bold text-white leading-none tracking-tight tabular-nums">
          {formatLabel(value)}
        </div>
        {formatSubLabel && (
          <div className="text-[12px] text-white/55 mt-1 font-medium">
            {formatSubLabel(value)}
          </div>
        )}
      </div>

      {/* Side fades */}
      <div className="absolute inset-y-0 left-0 w-12 bg-gradient-to-r from-[#141416] to-transparent z-10 pointer-events-none" />
      <div className="absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-[#141416] to-transparent z-10 pointer-events-none" />

      {/* Center lime indicator — stops above the tick labels (was crossing them) */}
      <div
        className="absolute left-1/2 w-[2px] -translate-x-1/2 bg-[#D4FF00] rounded-full z-20 pointer-events-none"
        style={{ top: 80, height: 22 }}
      />

      {/* Tick strip */}
      <div
        ref={containerRef}
        onScroll={onScroll}
        className="absolute inset-x-0 bottom-0 flex overflow-x-auto snap-x snap-mandatory [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]"
        style={{
          height: 88,
          scrollPaddingLeft: 'calc(50% - 16px)',
          scrollPaddingRight: 'calc(50% - 16px)',
          paddingLeft: 'calc(50% - 16px)',
          paddingRight: 'calc(50% - 16px)',
        }}
      >
        {ticks.map((tick) => {
          const isMajor = tick % 10 === 0;
          return (
            <div
              key={tick}
              className="relative w-8 h-full flex flex-col items-center justify-start shrink-0 snap-center pt-4"
            >
              <div
                className={cn(
                  'rounded-full',
                  isMajor ? 'w-[2px] h-5 bg-white/45' : 'w-[2px] h-2.5 bg-white/20',
                )}
              />
              {isMajor && (
                <span className="text-[11px] text-white/55 mt-1.5 tabular-nums font-medium leading-none">
                  {formatTick ? formatTick(tick) : tick}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}