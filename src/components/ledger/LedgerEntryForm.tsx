import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DatePicker } from '@/components/ui/DatePicker';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Segmented } from '@/components/settings/primitives';
import { filterPill } from '@/components/ui/filter-pill';
import { currencySymbol, type LedgerCategory } from '@/lib/ledger';
import { dateToYMD, parseYMD } from '@/lib/date-utils';
import type { LedgerAccount } from '@/lib/accounts';

const TYPES: Array<{ value: LedgerEntryFormData['type']; label: string }> = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
];

export interface LedgerEntryFormData {
  type: 'income' | 'expense' | 'transfer';
  amount: string;
  category_id: string;
  description: string;          // single note (description + notes merged)
  transaction_date: string;
  account_id: string;           // income → into; expense → from; transfer → from  ('' = none)
  to_account_id: string;        // transfer destination ('' = none)
}

interface LedgerEntryFormProps {
  value: LedgerEntryFormData;
  onChange: (next: LedgerEntryFormData) => void;
  categories: LedgerCategory[];
  accounts?: LedgerAccount[];
  /** Focus the amount field on mount (the Add dialog's first action). */
  autoFocusAmount?: boolean;
  /** How often each category id has been used: his most-used ones of this type become one-tap chips. */
  categoryUse?: Map<number, number>;
}

const QUICK_CATEGORIES = 4;

const NONE = '__none__'; // Radix Select can't use an empty-string item value.

/**
 * The fields for adding or editing a ledger entry. It renders inside the dialog's
 * <form>, so Enter in any field saves.
 */
export function LedgerEntryForm({ value, onChange, categories, accounts = [], autoFocusAmount, categoryUse }: LedgerEntryFormProps) {
  const id = useId();
  const set = (patch: Partial<LedgerEntryFormData>) => onChange({ ...value, ...patch });

  const setType = (next: LedgerEntryFormData['type']) => {
    // The category list is filtered by type, but the selected id survived a type
    // switch, so an income category could be saved onto an expense.
    const stillValid = categories.some((c) => c.id.toString() === value.category_id && c.type === next);
    onChange({ ...value, type: next, category_id: stillValid ? value.category_id : '' });
  };
  const isTransfer = value.type === 'transfer';
  const typeCategories = categories.filter((c) => c.type === value.type);
  // A 17-item list on every entry: his usual few are one tap away above it.
  const quick = categoryUse
    ? typeCategories.filter((c) => (categoryUse.get(c.id) ?? 0) > 0)
      .sort((a, b) => (categoryUse.get(b.id) ?? 0) - (categoryUse.get(a.id) ?? 0) || a.name.localeCompare(b.name))
      .slice(0, QUICK_CATEGORIES)
    : [];

  const accountSelect = (which: 'account_id' | 'to_account_id', label: string) => (
    <div className="space-y-2">
      <Label htmlFor={`${id}-${which}`}>{label}</Label>
      <Select value={value[which] || NONE} onValueChange={(v) => set({ [which]: v === NONE ? '' : v } as Partial<LedgerEntryFormData>)}>
        <SelectTrigger id={`${id}-${which}`}><SelectValue placeholder="Pick an account" /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>No account</SelectItem>
          {accounts.map((a) => (
            <SelectItem key={a.id} value={a.id.toString()}>{a.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label id={`${id}-type`}>Type</Label>
        <Segmented aria-labelledby={`${id}-type`} className="w-full" value={value.type} onChange={setType} options={TYPES} />
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${id}-amount`}>Amount</Label>
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden>
            {currencySymbol()}
          </span>
          <Input
            id={`${id}-amount`}
            type="number" inputMode="decimal" step="0.01" placeholder="0.00" autoFocus={autoFocusAmount}
            value={value.amount} onChange={(e) => set({ amount: e.target.value })}
            className="pl-8 text-[18px] font-semibold tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
        </div>
      </div>

      {/* Transfers move money between his own accounts: no category. */}
      {!isTransfer && (
        <div className="space-y-2">
          <Label htmlFor={`${id}-category`}>Category</Label>
          {quick.length > 1 && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Your usual categories">
              {quick.map((c) => {
                const on = value.category_id === c.id.toString();
                return (
                  <button key={c.id} type="button" aria-pressed={on} className={filterPill(on)} onClick={() => set({ category_id: c.id.toString() })}>
                    {c.name}
                  </button>
                );
              })}
            </div>
          )}
          <Select value={value.category_id} onValueChange={(v) => set({ category_id: v })} disabled={typeCategories.length === 0}>
            <SelectTrigger id={`${id}-category`}>
              <SelectValue placeholder={typeCategories.length === 0 ? 'No categories yet' : 'Pick a category'} />
            </SelectTrigger>
            <SelectContent>
              {typeCategories.map((category) => (
                <SelectItem key={category.id} value={category.id.toString()}>{category.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {isTransfer ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {accountSelect('account_id', 'From account')}
          {accountSelect('to_account_id', 'To account')}
        </div>
      ) : (
        accountSelect('account_id', value.type === 'income' ? 'Into account' : 'From account')
      )}

      <div className="space-y-2">
        <Label>Date</Label>
        <DatePicker
          date={value.transaction_date ? parseYMD(value.transaction_date) : undefined}
          setDate={(d) => set({ transaction_date: d ? dateToYMD(d) : dateToYMD(new Date()) })}
          showClear={false}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${id}-note`}>Note (optional)</Label>
        <Input id={`${id}-note`} placeholder="What was this for?" value={value.description} onChange={(e) => set({ description: e.target.value })} />
      </div>
    </div>
  );
}
