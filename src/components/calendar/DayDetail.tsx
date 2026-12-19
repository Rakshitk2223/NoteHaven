import { CheckCircle2, Circle, ChevronRight, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { CalendarEvent } from '@/types/calendar';
import { EVENT_LABELS } from '@/lib/calendar';
import { formatCurrency } from '@/lib/ledger';
import { useNavigate } from 'react-router-dom';
import { plausibleAge } from '@/lib/birthday-year';
import { cn } from '@/lib/utils';
import { EventDot } from './event-style';

interface DayDetailProps {
  date: Date;
  events: CalendarEvent[];
  onAddEvent?: () => void;
  /** Tick or untick a task right here (a tap on the row still opens it in Tasks). */
  onToggleTask?: (event: CalendarEvent) => void;
}

export const DayDetail = ({ events, onAddEvent, onToggleTask }: DayDetailProps) => {
  const navigate = useNavigate();

  // Tasks/notes/media accept an id param, so land on the actual row rather
  // than the top of the list. Countdowns have no page of their own — they
  // live on the dashboard widget (?show=countdowns reveals it).
  const handleEventClick = (event: CalendarEvent) => {
    const id = event.data?.id;
    switch (event.type) {
      case 'task': navigate(id ? `/tasks?task=${id}` : '/tasks'); break;
      case 'note': navigate(id ? `/notes?note=${id}` : '/notes'); break;
      case 'subscription': navigate('/subscriptions'); break;
      case 'birthday': navigate('/birthdays'); break;
      case 'media': navigate(id ? `/media?media=${id}` : '/media'); break;
      case 'countdown': navigate('/dashboard?show=countdowns'); break;
    }
  };

  const detail = (event: CalendarEvent): string | null => {
    if (event.type === 'subscription') {
      const d = event.data as { amount?: number; billing_cycle?: string };
      return `${formatCurrency(Number(d.amount) || 0)} / ${d.billing_cycle ?? 'cycle'}`;
    }
    // No age for a birthday saved without a year (sentinel year → ~420).
    if (event.type === 'birthday' && plausibleAge(Number(event.data.age))) return `Turning ${Number(event.data.age)}`;
    return null;
  };

  // No card chrome or date heading here: DayDetailModal supplies both.
  return (
    <div className="space-y-4">
      {events.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">Nothing on this day.</p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
          {events.map((event) => {
            const isTask = event.type === 'task' && !!onToggleTask;
            const done = !!event.data.completed;
            const extra = detail(event);
            return (
              <li key={event.id} className="flex items-stretch">
                {isTask && (
                  <button
                    type="button"
                    onClick={() => onToggleTask!(event)}
                    aria-pressed={done}
                    aria-label={done ? `Mark “${event.title}” not done` : `Mark “${event.title}” done`}
                    className="flex w-[44px] shrink-0 items-center justify-center transition-colors hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {done
                      ? <CheckCircle2 className="h-5 w-5 text-success" aria-hidden />
                      : <Circle className="h-5 w-5 text-muted-foreground" aria-hidden />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleEventClick(event)}
                  className={cn(
                    'flex min-h-[44px] min-w-0 flex-1 items-center gap-3 py-2 pr-3 text-left transition-colors hover:bg-secondary/60',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    !isTask && 'pl-4',
                  )}
                >
                  {!isTask && <EventDot type={event.type} />}
                  <span className="min-w-0 flex-1">
                    <span className={cn('block truncate text-sm', done ? 'text-muted-foreground line-through' : 'text-foreground')}>{event.title}</span>
                    <span className="block text-caption text-muted-foreground">
                      {EVENT_LABELS[event.type]}{extra ? ` · ${extra}` : ''}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {onAddEvent && (
        <div className="flex justify-end">
          <Button onClick={onAddEvent}><Plus className="h-4 w-4" aria-hidden /> Add to this day</Button>
        </div>
      )}
    </div>
  );
};
