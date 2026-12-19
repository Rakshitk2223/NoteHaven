import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { filterPill } from '@/components/ui/filter-pill';
import { Segmented } from '@/components/settings/primitives';
import { format, addMonths, subMonths, addWeeks, subWeeks, addDays, subDays, startOfWeek, endOfWeek, isSameMonth, isSameDay } from 'date-fns';
import type { CalendarView, CalendarFilters } from '@/types/calendar';
import { EVENT_LABELS } from '@/lib/calendar';
import type { CalendarEventType } from '@/types/calendar';
import { EventDot } from './event-style';

interface CalendarHeaderProps {
  currentDate: Date;
  view: CalendarView;
  onViewChange: (view: CalendarView) => void;
  onNavigate: (date: Date) => void;
  filters: CalendarFilters;
  onFilterChange: (filters: CalendarFilters) => void;
  /** Opens Quick Add for the selected day (or today). Desktop only: below lg the
   *  page's sticky header carries the one Add. */
  onAddEvent?: () => void;
}

const filterOrder: CalendarEventType[] = ['task', 'birthday', 'subscription', 'countdown', 'media', 'note'];

const VIEW_OPTIONS = [
  { value: 'month' as const, label: 'Month' },
  { value: 'week' as const, label: 'Week' },
  { value: 'agenda' as const, label: 'Agenda' },
];

export const CalendarHeader = ({
  currentDate,
  view,
  onViewChange,
  onNavigate,
  filters,
  onFilterChange,
  onAddEvent,
}: CalendarHeaderProps) => {
  const step = (dir: 1 | -1) => {
    if (view === 'month') onNavigate(dir === 1 ? addMonths(currentDate, 1) : subMonths(currentDate, 1));
    else if (view === 'agenda') onNavigate(dir === 1 ? addDays(currentDate, 30) : subDays(currentDate, 30));
    else onNavigate(dir === 1 ? addWeeks(currentDate, 1) : subWeeks(currentDate, 1));
  };
  const unit = view === 'month' ? 'month' : view === 'week' ? 'week' : '30 days';

  const now = new Date();
  const showingNow = view === 'month' ? isSameMonth(currentDate, now)
    : view === 'week' ? isSameDay(startOfWeek(currentDate), startOfWeek(now))
    : isSameDay(currentDate, now);

  const title = view === 'month'
    ? format(currentDate, 'MMMM yyyy')
    : view === 'agenda'
      ? `${format(currentDate, 'd MMM')} – ${format(addDays(currentDate, 30), 'd MMM yyyy')}`
      : `${format(startOfWeek(currentDate), 'd MMM')} – ${format(endOfWeek(currentDate), 'd MMM yyyy')}`;

  return (
    <div className="space-y-4">
      {/* The period, then the view toggle, then the one primary (desktop). */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-1">
          <Button variant="ghost" size="icon" onClick={() => step(-1)} aria-label={`Previous ${unit}`}>
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Button>
          <h2 className="min-w-0 truncate text-h2 tabular-nums text-foreground" aria-live="polite">{title}</h2>
          <Button variant="ghost" size="icon" onClick={() => step(1)} aria-label={`Next ${unit}`}>
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
          {!showingNow && (
            <Button variant="ghost" size="sm" onClick={() => onNavigate(new Date())}>Today</Button>
          )}
        </div>

        <div className="flex w-full items-center gap-4 sm:ml-auto sm:w-auto">
          <span id="calendar-view-label" className="sr-only">View</span>
          <Segmented
            value={view}
            onChange={(v) => onViewChange(v as CalendarView)}
            options={VIEW_OPTIONS}
            aria-labelledby="calendar-view-label"
            className="w-full sm:w-auto"
          />
          {onAddEvent && (
            <Button onClick={onAddEvent} className="hidden shrink-0 lg:inline-flex">
              <Plus className="h-4 w-4" aria-hidden /> Add
            </Button>
          )}
        </div>
      </div>

      {/* What the calendar shows: one pill per type, its dot matching the events. */}
      <div role="group" aria-label="Show on the calendar" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0">
        {filterOrder.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={filters[key]}
            onClick={() => onFilterChange({ ...filters, [key]: !filters[key] })}
            className={filterPill(filters[key])}
          >
            <EventDot type={key} className={filters[key] ? undefined : 'opacity-40'} />
            {EVENT_LABELS[key]}
          </button>
        ))}
      </div>
    </div>
  );
};
