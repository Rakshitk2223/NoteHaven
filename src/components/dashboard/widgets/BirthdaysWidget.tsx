import { Gift } from 'lucide-react';
import { WidgetWrapper } from '../WidgetWrapper';
import { parseYMD } from '@/lib/date-utils';
import type { WidgetProps } from '@/lib/dashboard';

interface Birthday {
  id: number;
  name: string;
  date_of_birth: string;
}

interface BirthdaysWidgetProps extends WidgetProps {
  birthdays: Birthday[];
  onViewAll: () => void;
}

/** "Today", "Tomorrow", "In 5 days". */
const whenText = (days: number) => (days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`);

export function BirthdaysWidget({
  widget,
  birthdays,
  isLoading,
  onViewAll
}: BirthdaysWidgetProps) {
  // Whole days from TODAY (local midnight) to the next birthday. Comparing against
  // `now` (the current time) made today's midnight "already past", so on the
  // birthday itself it rolled to next year and read "in 365 days" (audit F-D01).
  const calculateDays = (dateOfBirth: string) => {
    const base = parseYMD(dateOfBirth);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let target = new Date(today.getFullYear(), base.getMonth(), base.getDate());
    if (target.getTime() < today.getTime()) {
      target = new Date(today.getFullYear() + 1, base.getMonth(), base.getDate());
    }
    return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  };

  const processedBirthdays = birthdays
    .map((b) => ({ ...b, days: calculateDays(b.date_of_birth) }))
    .sort((a, b) => a.days - b.days)
    .slice(0, 5);

  return (
    <WidgetWrapper
      widget={widget}
      isLoading={isLoading}
      isEmpty={birthdays.length === 0}
      empty={{ icon: Gift, title: 'No birthdays added' }}
      viewAll={{ onClick: onViewAll }}
    >
      <ul className="divide-y divide-border">
        {processedBirthdays.map((birthday) => (
          <li key={birthday.id} className="flex min-h-11 touch:min-h-[44px] items-center gap-3 py-2">
            <span className="min-w-0 flex-1 truncate text-sm text-foreground">{birthday.name}</span>
            <span className={birthday.days <= 7 ? 'shrink-0 text-caption text-warning' : 'shrink-0 text-caption text-muted-foreground'}>
              {whenText(birthday.days)}
            </span>
          </li>
        ))}
      </ul>
    </WidgetWrapper>
  );
}
