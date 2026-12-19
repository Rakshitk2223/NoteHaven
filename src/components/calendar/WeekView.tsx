import { format, startOfWeek, addDays, isToday, getDay } from 'date-fns';
import { cn } from '@/lib/utils';
import type { CalendarEvent } from '@/types/calendar';
import { EVENT_LABELS } from '@/lib/calendar';
import { dateToYMD } from '@/lib/date-utils';
import { EventDot } from './event-style';
import { EVENT_ICON } from './event-icons';

interface WeekViewProps {
  currentDate: Date;
  events: CalendarEvent[];
  onDateClick: (date: Date) => void;
}

const dayAria = (day: Date, n: number) =>
  `${format(day, 'EEEE, d MMMM')}${n ? `, ${n} event${n > 1 ? 's' : ''}` : ''}`;

export const WeekView = ({ currentDate, events, onDateClick }: WeekViewProps) => {
  const weekStart = startOfWeek(currentDate);
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

  // Compare date strings, not Dates: `new Date('2026-08-14')` is UTC midnight,
  // which lands on the previous day for any viewer west of UTC.
  const eventsByDay = days.map((day) => {
    const key = dateToYMD(day);
    return { day, events: events.filter((e) => e.date.slice(0, 10) === key) };
  });
  const isWeekend = (day: Date) => getDay(day) === 0 || getDay(day) === 6;

  return (
    <>
      {/* Phone: seven rows, top to bottom. A 7-column grid needed 640 px and scrolled sideways. */}
      <ol className="divide-y divide-border overflow-hidden rounded-md border border-border bg-card sm:hidden">
        {eventsByDay.map(({ day, events: dayEvents }) => {
          const today = isToday(day);
          return (
            <li key={day.toISOString()}>
              <button
                type="button"
                onClick={() => onDateClick(day)}
                aria-label={dayAria(day, dayEvents.length)}
                className="flex min-h-[56px] w-full items-start gap-4 px-4 py-3 text-left transition-colors hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="w-10 shrink-0 text-center">
                  <span className="block text-caption text-muted-foreground">{format(day, 'EEE')}</span>
                  <span className={cn('mx-auto mt-1 flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold tabular-nums',
                    today ? 'bg-primary text-primary-foreground' : 'text-foreground')}>
                    {format(day, 'd')}
                  </span>
                </span>
                {dayEvents.length === 0 ? (
                  <span className="self-center text-sm text-muted-foreground">Nothing</span>
                ) : (
                  <ul className="min-w-0 flex-1 space-y-2 pt-1">
                    {dayEvents.map((event) => (
                      <li key={event.id} className="flex items-center gap-2 text-sm text-foreground">
                        <EventDot type={event.type} />
                        <span className={cn('min-w-0 flex-1 truncate', event.data.completed && 'text-muted-foreground line-through')}>{event.title}</span>
                        <span className="shrink-0 text-caption text-muted-foreground">{EVENT_LABELS[event.type]}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </button>
            </li>
          );
        })}
      </ol>

      {/* Tablet and up: the 7-column week. */}
      <div className="hidden overflow-hidden rounded-md border border-border bg-card sm:block">
        <div className="grid grid-cols-7 border-b border-border">
          {days.map((day) => {
            const today = isToday(day);
            return (
              <div key={day.toISOString()} className={cn('border-r border-border p-2 text-center last:border-r-0', isWeekend(day) && 'bg-secondary/40')}>
                <div className="text-caption text-muted-foreground">{format(day, 'EEE')}</div>
                <div className={cn('mx-auto mt-1 flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold tabular-nums',
                  today ? 'bg-primary text-primary-foreground' : 'text-foreground')}>
                  {format(day, 'd')}
                </div>
              </div>
            );
          })}
        </div>
        <div className="grid min-h-[400px] grid-cols-7">
          {eventsByDay.map(({ day, events: dayEvents }) => (
            <button
              key={day.toISOString()}
              type="button"
              aria-label={dayAria(day, dayEvents.length)}
              onClick={() => onDateClick(day)}
              className={cn(
                'min-w-0 border-r border-border p-2 text-left align-top transition-colors last:border-r-0 hover:bg-secondary/60',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                isWeekend(day) && 'bg-secondary/40',
              )}
            >
              <span className="flex h-full flex-col gap-2">
                {dayEvents.map((event) => {
                  const Icon = EVENT_ICON[event.type];
                  return (
                    <span key={event.id} title={event.title}
                      className="flex min-w-0 items-center gap-2 rounded-sm bg-secondary px-2 py-1 text-caption text-foreground">
                      <EventDot type={event.type} />
                      <Icon className="hidden h-3 w-3 shrink-0 text-muted-foreground lg:block" aria-hidden />
                      <span className={cn('truncate', event.data.completed && 'text-muted-foreground line-through')}>{event.title}</span>
                    </span>
                  );
                })}
              </span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
};
