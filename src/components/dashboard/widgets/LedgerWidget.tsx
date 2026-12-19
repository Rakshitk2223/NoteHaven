import { Wallet } from 'lucide-react';
import { WidgetWrapper } from '../WidgetWrapper';
import { formatCurrency } from '@/lib/ledger';
import { cn } from '@/lib/utils';
import type { WidgetProps } from '@/lib/dashboard';

interface LedgerSummaryData {
  income: number;
  expenses: number;
  net: number;
  month: string;
  year: number;
}

interface LedgerWidgetProps extends WidgetProps {
  data?: LedgerSummaryData;
  onViewAll: () => void;
}

export function LedgerWidget({
  widget,
  data,
  isLoading,
  onViewAll
}: LedgerWidgetProps) {
  const isEmpty = !data || (data.income === 0 && data.expenses === 0);

  const currentMonth = new Date().toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric'
  });

  return (
    <WidgetWrapper
      widget={widget}
      isLoading={isLoading}
      isEmpty={isEmpty}
      empty={{ icon: Wallet, title: 'No money in or out this month' }}
      viewAll={{ onClick: onViewAll }}
    >
      {data && (
        <>
          <p className="mb-2 text-caption text-muted-foreground">{currentMonth}</p>
          {/* One well, three figures split by dividers: no boxes inside the card (UI-RULES §2). */}
          <dl className="divide-y divide-border rounded-md bg-secondary px-4">
            <div className="flex items-baseline justify-between gap-4 py-3">
              <dt className="text-sm text-muted-foreground">Income</dt>
              <dd className="text-lg font-semibold tabular-nums text-success">{formatCurrency(data.income)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3">
              <dt className="text-sm text-muted-foreground">Expenses</dt>
              <dd className="text-lg font-semibold tabular-nums text-destructive">{formatCurrency(data.expenses)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3">
              <dt className="text-sm font-medium text-foreground">Net</dt>
              <dd className={cn('text-lg font-bold tabular-nums', data.net >= 0 ? 'text-success' : 'text-destructive')}>
                {formatCurrency(data.net)}
              </dd>
            </div>
          </dl>
        </>
      )}
    </WidgetWrapper>
  );
}
