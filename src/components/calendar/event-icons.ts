import { Cake, CheckSquare, CreditCard, FileText, Monitor, Timer, type LucideIcon } from 'lucide-react';
import type { CalendarEventType } from '@/types/calendar';

/** One icon per event type, shared by every calendar view. */
export const EVENT_ICON: Record<CalendarEventType, LucideIcon> = {
  task: CheckSquare,
  birthday: Cake,
  subscription: CreditCard,
  countdown: Timer,
  media: Monitor,
  note: FileText,
};
