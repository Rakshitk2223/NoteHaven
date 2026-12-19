import { CreditCard } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { WidgetWrapper } from '../WidgetWrapper';
import { formatCurrency } from '@/lib/ledger';
import type { UpcomingRenewal } from '@/lib/subscriptions';
import type { WidgetProps } from '@/lib/dashboard';

interface SubscriptionsWidgetProps extends WidgetProps {
  renewals: UpcomingRenewal[];
  onViewAll: () => void;
}

const STATUS: Record<string, { variant: 'neutral' | 'warning' | 'success'; label: string }> = {
  renew: { variant: 'neutral', label: 'Renew' },
  cancel: { variant: 'warning', label: 'Cancel' },
  active: { variant: 'success', label: 'Active' },
};

const whenText = (days: number) =>
  days < 0 ? 'Overdue' : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;

export function SubscriptionsWidget({
  widget,
  renewals,
  isLoading,
  onViewAll
}: SubscriptionsWidgetProps) {
  return (
    <WidgetWrapper
      widget={widget}
      isLoading={isLoading}
      isEmpty={renewals.length === 0}
      empty={{ icon: CreditCard, title: 'No renewals in the next 30 days' }}
      viewAll={{ onClick: onViewAll }}
    >
      <p className="mb-2 text-caption text-muted-foreground">Next 30 days</p>
      <ul className="divide-y divide-border">
        {renewals.slice(0, 5).map((renewal) => {
          const status = STATUS[renewal.status] ?? STATUS.active;
          return (
            <li key={renewal.id} className="flex min-h-11 touch:min-h-[44px] items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{renewal.name}</p>
                <p className="text-caption text-muted-foreground tabular-nums">
                  {whenText(renewal.days_until)} · {formatCurrency(renewal.amount)}
                </p>
              </div>
              <Badge variant={status.variant}>{status.label}</Badge>
            </li>
          );
        })}
      </ul>
    </WidgetWrapper>
  );
}
