import { ChevronLeft, ChevronRight } from 'lucide-react';
import { LayoutGroup, motion, MotionConfig } from 'motion/react';
import { springTap, transitionFadeSlide } from '@/features/reports/components/motion';
import { getWorkoutWeekDays, getWorkoutWeekLabel } from '../utils/weekDates';
import '../styles/workouts.css';

export interface WeekStripProps {
  weekStart: string;
  selectedDate: string;
  today: string;
  loggedDates?: readonly string[];
  canGoPrevious?: boolean;
  canGoNext?: boolean;
  onPreviousWeek: () => void;
  onNextWeek: () => void;
  onThisWeek: () => void;
  onSelectDate: (date: string) => void;
}

export function WeekStrip({
  weekStart,
  selectedDate,
  today,
  loggedDates = [],
  canGoPrevious = true,
  canGoNext = true,
  onPreviousWeek,
  onNextWeek,
  onThisWeek,
  onSelectDate,
}: WeekStripProps) {
  const days = getWorkoutWeekDays(weekStart);
  const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'short' });
  const logged = new Set(loggedDates);

  return (
    <MotionConfig reducedMotion="user">
      <motion.section
        className="wk-week-strip"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={transitionFadeSlide}
        aria-label="Workout week"
      >
        <div className="wk-week-header">
          <button
            type="button"
            className="wk-icon-button"
            aria-label="Previous week"
            disabled={!canGoPrevious}
            onClick={onPreviousWeek}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <div className="wk-week-title">
            <strong>{getWorkoutWeekLabel(weekStart)}</strong>
            {weekStart === getWeekStartForDate(today) && (
              <button type="button" className="wk-this-week" onClick={onThisWeek}>
                This week
              </button>
            )}
          </div>
          <button
            type="button"
            className="wk-icon-button"
            aria-label="Next week"
            disabled={!canGoNext}
            onClick={onNextWeek}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>

        <LayoutGroup id={`wk-week-${weekStart}`}>
          <div className="wk-week-days" role="tablist" aria-label="Days">
            {days.map((date) => {
              const [, , dayNumber] = date.split('-');
              const future = date > today;
              const selected = date === selectedDate;
              const [year, month, day] = date.split('-').map(Number);
              const label = weekday.format(new Date(year, month - 1, day));
              return (
                <motion.button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-label={`${label} ${dayNumber}`}
                  key={date}
                  className={`wk-day-chip${selected ? ' is-selected' : ''}${future ? ' is-future' : ''}${date === today ? ' is-today' : ''}`}
                  disabled={future}
                  onClick={() => onSelectDate(date)}
                  whileTap={{ scale: 0.97 }}
                  transition={springTap}
                >
                  {selected && (
                    <motion.span
                      layoutId="wk-selected-pill"
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        inset: 0,
                        borderRadius: 16,
                        background: 'rgba(212,255,0,.10)',
                        border: '1px solid rgba(212,255,0,.35)',
                        zIndex: 0,
                      }}
                      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                    />
                  )}
                  <span className="wk-day-label" style={{ position: 'relative', zIndex: 1 }}>
                    {label}
                  </span>
                  <span className="wk-day-number" style={{ position: 'relative', zIndex: 1 }}>
                    {Number(dayNumber)}
                  </span>
                  {logged.has(date) && (
                    <span
                      className="wk-day-dot"
                      aria-label="Workout logged"
                      style={{ zIndex: 1 }}
                    />
                  )}
                </motion.button>
              );
            })}
          </div>
        </LayoutGroup>
      </motion.section>
    </MotionConfig>
  );
}

function getWeekStartForDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const weekDate = new Date(Date.UTC(year, month - 1, day));
  const offset = (weekDate.getUTCDay() + 6) % 7;
  const start = new Date(weekDate);
  start.setUTCDate(start.getUTCDate() - offset);
  return `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(start.getUTCDate()).padStart(2, '0')}`;
}