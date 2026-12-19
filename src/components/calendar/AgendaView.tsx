import { format, isToday, isTomorrow, isPast, endOfDay } from 'date-fns';
import { CalendarX } from 'lucide-react';
import type { CalendarEvent } from '@/types/calendar';
import { EVENT_LABELS } from '@/lib/calendar';
import { parseYMD } from '@/lib/date-utils';
import { cn } from '@/lib/utils';
import { EmptyState } from '@/components/ui/empty-state';
import { EventDot } from './event-style';

interface AgendaViewProps {
  events: CalendarEvent[];
  onDateClick: (date: Date) => void;
}

/**
 * Agenda: a readable rolling list of the next 30 days, grouped by day.
 * Built for phones: no grid to squint at, tap a day to open its detail.
 */
export const AgendaView = ({ events, onDateClick }: AgendaViewProps) => {
  const byDate = new Map<string, CalendarEvent[]>();
  [...events]
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((event) => {
      const list = byDate.get(event.date) || [];
      list.push(event);
      byDate.set(event.date, list);
    });

  if (byDate.size === 0) {
    return (
      <div className="rounded-md border border-border bg-card">
        <EmptyState icon={CalendarX} title="Nothing coming up" description="The next 30 days are clear." />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {[...byDate.entries()].map(([ymd, dayEvents]) => {
        const date = parseYMD(ymd);
        const today = isToday(date);
        const dayLabel = today ? 'Today' : isTomorrow(date) ? 'Tomorrow' : format(date, 'EEEE');
        const overdue = !today && isPast(endOfDay(date));

        return (
          <button
            key={ymd}
            type="button"
            onClick={() => onDateClick(date)}
            className={cn(
              'block w-full overflow-hidden rounded-md border bg-card text-left transition-colors hover:bg-secondary/40',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              today ? 'border-primary/40' : 'border-border',
            )}
          >
            <div className="flex items-center gap-3 border-b border-border px-4 py-2">
              <span className={cn('flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-md',
                today ? 'bg-primary/15 text-foreground' : 'bg-secondary text-muted-foreground')}>
                <span className="text-caption leading-none">{format(date, 'MMM')}</span>
                <span className="text-sm font-semibold leading-tight tabular-nums">{format(date, 'd')}</span>
              </span>
              <span className="font-medium text-foreground">{dayLabel}</span>
              <span className="ml-auto text-caption tabular-nums text-muted-foreground">
                {dayEvents.length} {dayEvents.length === 1 ? 'event' : 'events'}
              </span>
            </div>
            <ul className="divide-y divide-border">
              {dayEvents.map((event) => (
                <li key={event.id} className="flex min-h-[44px] items-center gap-3 px-4 py-2">
                  <EventDot type={event.type} />
                  <span className={cn('min-w-0 flex-1 truncate text-sm', overdue || event.data.completed ? 'text-muted-foreground' : 'text-foreground', event.data.completed && 'line-through')}>
                    {event.title}
                  </span>
                  <span className="shrink-0 text-caption text-muted-foreground">{EVENT_LABELS[event.type]}</span>
                </li>
              ))}
            </ul>
          </button>
        );
      })}
    </div>
  );
};
