import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  HoverCard,
  HoverCardTrigger,
  HoverCardContent
} from '@/components/ui/hover-card';
import { WidgetWrapper } from '../WidgetWrapper';
import { cn } from '@/lib/utils';
import type { WidgetProps } from '@/lib/dashboard';
import { EVENT_DOT_CLASS } from '@/lib/calendar';

interface CalendarEvent {
  date: string;
  type: 'task' | 'birthday' | 'subscription' | 'countdown';
  label: string;
}

interface CalendarMiniWidgetProps extends WidgetProps {
  events?: CalendarEvent[];
  onDateClick?: (date: Date) => void;
  onViewFull?: () => void;
}

const LEGEND: Record<CalendarEvent['type'], string> = {
  task: 'Tasks',
  birthday: 'Birthdays',
  subscription: 'Renewals',
  countdown: 'Countdowns',
};

export function CalendarMiniWidget({
  widget,
  events = [],
  isLoading,
  onDateClick,
  onViewFull
}: CalendarMiniWidgetProps) {
  const [currentDate, setCurrentDate] = useState(new Date());

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const firstDayOfMonth = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const goToPreviousMonth = () => {
    setCurrentDate(new Date(year, month - 1, 1));
  };

  const goToNextMonth = () => {
    setCurrentDate(new Date(year, month + 1, 1));
  };

  const getEventsForDate = (day: number) => {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return events.filter((e) => e.date === dateStr);
  };

  const getEventDotColor = (type: CalendarEvent['type']) => EVENT_DOT_CLASS[type] ?? 'bg-muted-foreground';

  const typeLabels: Record<string, string> = {
    task: 'Task',
    birthday: 'Birthday',
    subscription: 'Renewal',
    countdown: 'Countdown'
  };

  const isToday = (day: number) => {
    const today = new Date();
    return (
      today.getDate() === day &&
      today.getMonth() === month &&
      today.getFullYear() === year
    );
  };

  const handleDayClick = (day: number) => {
    const clickedDate = new Date(year, month, day);
    onDateClick?.(clickedDate);
  };

  const days = [];

  for (let i = 0; i < firstDayOfMonth; i++) {
    days.push(
      <div key={`empty-${i}`} className="h-10 md:h-12 touch:min-h-[44px]" />
    );
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dayEvents = getEventsForDate(day);
    const today = isToday(day);

    const dayButton = (
      <button
        key={day}
        onClick={() => handleDayClick(day)}
        aria-label={
          dayEvents.length > 0
            ? `${monthNames[month]} ${day} — ${dayEvents.length} event${dayEvents.length > 1 ? 's' : ''}`
            : `${monthNames[month]} ${day}`
        }
        className={cn(
          'flex h-10 w-full flex-col items-center justify-center rounded-sm p-1 transition-colors hover:bg-secondary md:h-12 touch:min-h-[44px]',
          today && 'bg-primary/10 font-bold ring-1 ring-primary/40'
        )}
      >
        <span className={cn('text-sm', today && 'text-primary')}>{day}</span>
        {dayEvents.length > 0 && (
          <div className="mt-1 flex gap-1" aria-hidden>
            {dayEvents.slice(0, 3).map((event, idx) => (
              <div
                key={idx}
                className={cn('w-1.5 h-1.5 rounded-full', getEventDotColor(event.type))}
              />
            ))}
          </div>
        )}
      </button>
    );

    days.push(
      dayEvents.length > 0 ? (
        <HoverCard key={day} openDelay={80} closeDelay={60}>
          <HoverCardTrigger asChild>{dayButton}</HoverCardTrigger>
          <HoverCardContent align="center" className="w-60 p-3">
            <p className="mb-2 text-caption text-muted-foreground">
              {monthNames[month]} {day}
            </p>
            <div className="space-y-2">
              {dayEvents.map((event, idx) => (
                <div key={idx} className="flex items-center gap-2 text-sm">
                  <span
                    className={cn('h-2 w-2 rounded-full flex-shrink-0', getEventDotColor(event.type))}
                  />
                  <span className="flex-1 truncate text-foreground">{event.label}</span>
                  <span className="shrink-0 text-caption text-muted-foreground">
                    {typeLabels[event.type]}
                  </span>
                </div>
              ))}
            </div>
          </HoverCardContent>
        </HoverCard>
      ) : (
        dayButton
      )
    );
  }

  // No empty state: the month grid is always worth showing, events or not.
  return (
    <WidgetWrapper
      widget={widget}
      isLoading={isLoading}
      viewAll={onViewFull ? { onClick: onViewFull, label: 'Open' } : undefined}
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Button variant="ghost" size="icon-sm" onClick={goToPreviousMonth} aria-label="Previous month">
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Button>
          <span className="text-sm font-semibold">
            {monthNames[month]} {year}
          </span>
          <Button variant="ghost" size="icon-sm" onClick={goToNextMonth} aria-label="Next month">
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
        </div>

        <div className="grid grid-cols-7 gap-1">
          {dayNames.map((day) => (
            <div
              key={day}
              className="py-1 text-center text-caption text-muted-foreground"
              aria-hidden
            >
              {day.charAt(0)}
            </div>
          ))}
          {days}
        </div>

        <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-2 text-caption text-muted-foreground" aria-label="Legend">
          {(['task', 'birthday', 'subscription', 'countdown'] as const).map((t) => (
            <li key={t} className="flex items-center gap-1">
              <span className={cn('h-2 w-2 rounded-full', getEventDotColor(t))} aria-hidden />
              {LEGEND[t]}
            </li>
          ))}
        </ul>
      </div>
    </WidgetWrapper>
  );
}
