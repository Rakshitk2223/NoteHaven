import { cn } from '@/lib/utils';
import { EVENT_DOT_CLASS } from '@/lib/calendar';
import type { CalendarEventType } from '@/types/calendar';

/** The type's dot, drawn from theme tokens (never the server's hex colour). */
export const EventDot = ({ type, className }: { type: CalendarEventType; className?: string }) => (
  <span className={cn('inline-block h-2 w-2 shrink-0 rounded-full', EVENT_DOT_CLASS[type], className)} aria-hidden="true" />
);
