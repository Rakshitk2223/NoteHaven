import { useMemo } from 'react';
import { parseYMD } from '@/lib/date-utils';
import { cn } from '@/lib/utils';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import {
  groupEntriesByCategory,
  formatCurrency,
  getMonthName,
  type LedgerEntry,
  type SubscriptionCharge
} from '@/lib/ledger';

interface LedgerChartsProps {
  /** All entries (unfiltered) — the charts derive their own slices. */
  entries: LedgerEntry[];
  /** Derived subscription charges: "Spent" counts them, so the charts must too. */
  subCharges?: SubscriptionCharge[];
  year: number;
  month: number; // 1-based
  /** Tapping a month's bars opens that month. */
  onSelectMonth?: (month: number) => void;
}

/** Past this many categories the tail folds into "Other". */
const MAX_ROWS = 6;

// Tooltip styled with design tokens so it matches light/dark themes.
const tooltipStyle = {
  backgroundColor: 'hsl(var(--popover))',
  border: '1px solid hsl(var(--border))',
  borderRadius: 'calc(var(--radius) - 2px)',
  color: 'hsl(var(--popover-foreground))',
  fontSize: '0.75rem',
};

const AXIS_TICK = { fontSize: 12, fill: 'hsl(var(--muted-foreground))' };

export function LedgerCharts({ entries, subCharges = [], year, month, onSelectMonth }: LedgerChartsProps) {
  // Expenses for the selected month, grouped by category, plus one
  // "Subscriptions" row for the month's derived charges.
  const expenseByCategory = useMemo(() => {
    const monthExpenses = entries.filter((e) => {
      const d = parseYMD(e.transaction_date);
      return d.getFullYear() === year && d.getMonth() + 1 === month && e.type === 'expense';
    });
    const groups = groupEntriesByCategory(monthExpenses, 'expense')
      .map(({ category, amount }) => ({ category, amount }));
    const subTotal = subCharges
      .filter((c) => { const d = parseYMD(c.date); return d.getFullYear() === year && d.getMonth() + 1 === month; })
      .reduce((s, c) => s + (Number(c.amount) || 0), 0);
    if (subTotal > 0) groups.push({ category: 'Subscriptions', amount: subTotal });
    groups.sort((a, b) => b.amount - a.amount);
    if (groups.length <= MAX_ROWS) return groups;
    const head = groups.slice(0, MAX_ROWS - 1);
    const rest = groups.slice(MAX_ROWS - 1).reduce((s, g) => s + g.amount, 0);
    return [...head, { category: 'Other', amount: rest }];
  }, [entries, subCharges, year, month]);

  const spendTotal = expenseByCategory.reduce((s, g) => s + g.amount, 0);
  const spendMax = expenseByCategory[0]?.amount || 0;

  // Income vs expense for each month of the selected year (for the trend bars).
  const monthlyTrend = useMemo(() => {
    const buckets = Array.from({ length: 12 }, (_, i) => ({
      month: getMonthName(i + 1).slice(0, 3),
      income: 0,
      expense: 0,
    }));
    entries.forEach((e) => {
      const d = parseYMD(e.transaction_date);
      if (d.getFullYear() !== year) return;
      const bucket = buckets[d.getMonth()];
      if (!bucket) return;
      // Transfers move money between his own accounts: neither earned nor spent.
      if (e.type === 'income') bucket.income += Number(e.amount) || 0;
      else if (e.type === 'expense') bucket.expense += Number(e.amount) || 0;
    });
    subCharges.forEach((c) => {
      const d = parseYMD(c.date);
      if (d.getFullYear() !== year) return;
      buckets[d.getMonth()].expense += Number(c.amount) || 0;
    });
    return buckets;
  }, [entries, subCharges, year]);

  const hasTrendData = monthlyTrend.some((m) => m.income > 0 || m.expense > 0);
  const selectedLabel = getMonthName(month).slice(0, 3);
  const pickMonth = (_: unknown, index: number) => onSelectMonth?.(index + 1);
  // One letter per month on a phone keeps twelve labels from colliding.
  // shortcut: read once per render, not on resize; fine until the chart is shown in a resizable pane.
  const narrow = typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* Where this month's money went: ranked bars, one colour, the label carries identity.
          A month with no spend drops the card (the Spent tile already says ₹0) and the
          year chart takes the row, instead of a tall card holding one line. */}
      {expenseByCategory.length > 0 && (
      <section aria-labelledby="spend-heading" className="min-w-0 rounded-md border border-border bg-card p-4 md:p-6">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="spend-heading" className="text-h2 text-foreground">Where it went</h2>
          <span className="text-caption text-muted-foreground">{getMonthName(month)}</span>
        </div>
          <ul className="mt-4 space-y-3">
            {expenseByCategory.map((g) => {
              const share = spendTotal > 0 ? Math.round((g.amount / spendTotal) * 100) : 0;
              const width = spendMax > 0 ? Math.max(2, (g.amount / spendMax) * 100) : 0;
              return (
                <li key={g.category}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate text-foreground">{g.category}</span>
                    <span className="shrink-0 tabular-nums text-foreground">
                      {formatCurrency(g.amount)}
                      <span className="ml-2 inline-block w-10 text-right text-caption text-muted-foreground">{share}%</span>
                    </span>
                  </div>
                  <div className="mt-1 h-2 rounded-sm bg-secondary" aria-hidden="true">
                    <div className="h-2 rounded-sm bg-accent-2" style={{ width: `${width}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
      </section>
      )}

      {/* Income vs spent per month; a month's bars open that month. */}
      <section aria-labelledby="trend-heading" className={cn('min-w-0 rounded-md border border-border bg-card p-4 md:p-6', expenseByCategory.length === 0 && 'lg:col-span-2')}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
          <h2 id="trend-heading" className="text-h2 text-foreground">{year} by month</h2>
          <ul className="flex items-center gap-4 text-caption text-muted-foreground" aria-label="Legend">
            <li className="flex items-center gap-2"><span className="h-2 w-2 rounded-sm bg-success" aria-hidden="true" />Income</li>
            <li className="flex items-center gap-2"><span className="h-2 w-2 rounded-sm bg-destructive" aria-hidden="true" />Spent</li>
          </ul>
        </div>
        {hasTrendData ? (
          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyTrend} margin={{ top: 4, right: 0, left: -8, bottom: 0 }} barGap={2} barCategoryGap="24%">
                <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                <XAxis
                  dataKey="month"
                  axisLine={false}
                  tickLine={false}
                  interval={0}
                  tick={({ x, y, payload }) => (
                    <text
                      x={x} y={Number(y) + 12} textAnchor="middle" fontSize={12}
                      fill={payload.value === selectedLabel ? 'hsl(var(--foreground))' : 'hsl(var(--muted-foreground))'}
                      fontWeight={payload.value === selectedLabel ? 600 : 400}
                    >
                      {narrow ? String(payload.value).charAt(0) : payload.value}
                    </text>
                  )}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  width={40}
                  tick={AXIS_TICK}
                  tickFormatter={(v: number) => (v >= 100000 ? `${+(v / 100000).toFixed(1)}L` : v >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`)}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  cursor={{ fill: 'hsl(var(--muted) / 0.4)' }}
                  formatter={(value: number) => formatCurrency(value)}
                />
                <Bar dataKey="income" name="Income" fill="hsl(var(--success))" radius={[4, 4, 0, 0]} maxBarSize={16} onClick={pickMonth} className="cursor-pointer" />
                <Bar dataKey="expense" name="Spent" fill="hsl(var(--destructive))" radius={[4, 4, 0, 0]} maxBarSize={16} onClick={pickMonth} className="cursor-pointer" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">No transactions in {year} yet.</p>
        )}
      </section>
    </div>
  );
}
