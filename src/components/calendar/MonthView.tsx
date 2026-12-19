import { useMemo, useState } from 'react';
import { format, startOfMonth, endOfMonth, startOfWeek, endOfWeek, eachDayOfInterval, isSameMonth, isSameDay, isToday, getDay } from 'date-fns';
import { cn } from '@/lib/utils';
import type { CalendarEvent } from '@/types/calendar';
import { groupEventsByDate } from '@/lib/calendar';
import { dateToYMD } from '@/lib/date-utils';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { EventDot } from './event-style';
import { EVENT_ICON } from './event-icons';

interface MonthViewProps {
  currentDate: Date;
  events: CalendarEvent[];
  onDateClick: (date: Date) => void;
  selectedDate: Date | null;
}

const WEEK_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MAX_CHIPS = 3;

export const MonthView = ({ currentDate, events, onDateClick, selectedDate }: MonthViewProps) => {
  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(currentDate));
    const end = endOfWeek(endOfMonth(currentDate));
    return eachDayOfInterval({ start, end });
  }, [currentDate]);

  const eventsByDay = useMemo(() => groupEventsByDate(events), [events]);
  const isWeekend = (day: Date) => getDay(day) === 0 || getDay(day) === 6;
  // One preview at a time, closed by the click that opens the day: left open, it sat
  // behind the day dialog and the first Esc only closed the preview.
  const [preview, setPreview] = useState<string | null>(null);

  return (
    <div className="overflow-hidden rounded-md border border-border bg-card">
      <div className="grid grid-cols-7 border-b border-border">
        {WEEK_DAYS.map((d, i) => (
          <div key={d} className={cn('p-2 text-center text-caption text-muted-foreground', (i === 0 || i === 6) && 'bg-secondary/40')}>
            <span className="sm:hidden">{d.charAt(0)}</span>
            <span className="hidden sm:inline">{d}</span>
          </div>
        ))}
      </div>

      <div className="grid auto-rows-fr grid-cols-7">
        {days.map((day) => {
          const dayEvents = eventsByDay.get(dateToYMD(day)) || [];
          const inMonth = isSameMonth(day, currentDate);
          const selected = !!selectedDate && isSameDay(day, selectedDate);
          const today = isToday(day);

          const cell = (
            <button
              type="button"
              aria-label={`${format(day, 'EEEE, d MMMM')}${dayEvents.length ? `, ${dayEvents.length} event${dayEvents.length > 1 ? 's' : ''}` : ''}`}
              aria-pressed={selected}
              onClick={() => { setPreview(null); onDateClick(day); }}
              className={cn(
                'flex min-h-[64px] w-full flex-col items-stretch border-b border-r border-border p-1 text-left transition-colors sm:min-h-[104px] sm:p-2 lg:min-h-[128px]',
                'hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                isWeekend(day) && 'bg-secondary/40',
                !inMonth && 'text-muted-foreground opacity-60',
                selected && 'ring-1 ring-inset ring-primary',
              )}
            >
              <span className={cn('mx-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-caption font-medium tabular-nums sm:mx-0',
                today && 'bg-primary text-primary-foreground')}>
                {format(day, 'd')}
              </span>

              {/* Phone: dots only (a 55 px cell can't hold a readable label). */}
              {dayEvents.length > 0 && (
                <span className="mt-1 flex flex-wrap justify-center gap-1 sm:hidden" aria-hidden="true">
                  {dayEvents.slice(0, 4).map((e) => <EventDot key={e.id} type={e.type} />)}
                </span>
              )}

              {/* Tablet and up: short labelled chips. */}
              <span className="mt-1 hidden min-w-0 flex-col gap-1 sm:flex">
                {dayEvents.slice(0, MAX_CHIPS).map((event) => (
                  <span key={event.id} className="flex min-w-0 items-center gap-1 rounded-sm bg-secondary px-1 py-0.5 text-caption text-foreground">
                    <EventDot type={event.type} />
                    <span className={cn('truncate', event.data.completed && 'text-muted-foreground line-through')}>{event.title}</span>
                  </span>
                ))}
                {dayEvents.length > MAX_CHIPS && (
                  <span className="px-1 text-caption text-muted-foreground">+{dayEvents.length - MAX_CHIPS} more</span>
                )}
              </span>
            </button>
          );

          if (dayEvents.length === 0) return <div key={day.toISOString()}>{cell}</div>;
          return (
            <HoverCard
              key={day.toISOString()}
              openDelay={300}
              closeDelay={100}
              open={preview === dateToYMD(day)}
              onOpenChange={(o) => setPreview(o ? dateToYMD(day) : null)}
            >
              <HoverCardTrigger asChild>{cell}</HoverCardTrigger>
              <HoverCardContent className="w-64 p-3" side="top" align="center" sideOffset={4}>
                <p className="border-b border-border pb-2 text-sm font-medium text-foreground">{format(day, 'EEEE, d MMMM')}</p>
                <ul className="mt-2 space-y-2">
                  {dayEvents.map((event) => {
                    const Icon = EVENT_ICON[event.type];
                    return (
                      <li key={event.id} className="flex items-center gap-2 text-sm text-foreground">
                        <EventDot type={event.type} />
                        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="truncate">{event.title}</span>
                      </li>
                    );
                  })}
                </ul>
              </HoverCardContent>
            </HoverCard>
          );
        })}
      </div>
    </div>
  );
};
