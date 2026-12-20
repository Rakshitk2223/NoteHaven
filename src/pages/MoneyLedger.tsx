import { useState, useEffect, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import {
  Plus, Download, Wallet, Trash2, Pencil, ArrowLeftRight, ChevronDown, ChevronLeft, ChevronRight,
  Landmark, Banknote, CreditCard, Settings2, Repeat, Search, MoreHorizontal, TrendingUp, TrendingDown, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { filterPill } from '@/components/ui/filter-pill';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/components/ui/use-toast';
import { PageShell } from '@/components/PageShell';
import { StatTile } from '@/components/StatTile';
import { Segmented } from '@/components/settings/primitives';
import { cn } from '@/lib/utils';
import { useListQuery, optimistic } from '@/hooks/use-list-query';
import { useRememberedState, oneOf } from '@/hooks/use-remembered-state';
import { useAfterPaint } from '@/hooks/use-after-paint';
import { parseYMD, dateToYMD } from '@/lib/date-utils';
import {
  fetchLedgerEntries, createLedgerEntry, updateLedgerEntry, deleteLedgerEntry,
  formatCurrency, getMonthName, exportToCSV, exportToJSON, downloadFile,
  deriveSubscriptionCharges, sumSubscriptionCharges,
  LEDGER_ENTRIES_KEY, LEDGER_CATEGORIES_KEY, LEDGER_ACCOUNTS_KEY,
  type LedgerEntry, type LedgerCategory, type SubscriptionLike,
} from '@/lib/ledger';
import {
  ensureAccountsExist, computeAccountBalances, computeMoneyInHand,
  type LedgerAccount, type AccountKind,
} from '@/lib/accounts';
import { ensureLedgerCategoriesExist } from '@/lib/category-init';
import { fetchSubscriptions, SUBSCRIPTIONS_KEY, type Subscription } from '@/lib/subscriptions';
import { LedgerEntryForm, type LedgerEntryFormData } from '@/components/ledger/LedgerEntryForm';
import { LedgerCharts } from '@/components/ledger/LedgerCharts';
import { AccountsManager } from '@/components/ledger/AccountsManager';

const KIND_ICON: Record<AccountKind, typeof Landmark> = { bank: Landmark, cash: Banknote, card: CreditCard };

// Most entries come out of the same account, but the form reset it every time.
const LAST_ACCOUNT_KEY = 'ledgerLastAccountId';
const MONTH_KEY = 'ledgerSelectedMonth';
const YEAR_KEY = 'ledgerSelectedYear';

const readStored = (key: string): string => {
  try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
};
const writeStored = (key: string, val: string) => {
  try { localStorage.setItem(key, val); } catch { /* private mode */ }
};
// The viewed month lives for the browser session only: kept in localStorage it
// survived the month rollover, so the ledger opened on last month and a new
// expense seemed to vanish.
const readSession = (key: string): string => {
  try { return sessionStorage.getItem(key) ?? ''; } catch { return ''; }
};
const writeSession = (key: string, val: string) => {
  try { sessionStorage.setItem(key, val); } catch { /* private mode */ }
};

const emptyForm = (): LedgerEntryFormData => ({
  type: 'expense', amount: '', category_id: '', description: '',
  transaction_date: dateToYMD(new Date()),
  account_id: readStored(LAST_ACCOUNT_KEY), to_account_id: '',
});

/** "Today", "Yesterday", or "Wed 17 Dec". */
const dayLabel = (ymd: string) => {
  const today = dateToYMD(new Date());
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (ymd === today) return 'Today';
  if (ymd === dateToYMD(y)) return 'Yesterday';
  return format(parseYMD(ymd), 'EEE d MMM');
};

type TypeFilter = 'all' | 'income' | 'expense';

const MoneyLedger = () => {
  const { toast } = useToast();

  const qc = useQueryClient();
  // Cached per key (UI-RULES §12): a repeat visit paints the last copy at once and
  // refreshes behind it. The subscriptions list is the same cache Subscriptions uses,
  // so an edit there shows here without a reload.
  const entriesQ = useListQuery<LedgerEntry>(LEDGER_ENTRIES_KEY, () => fetchLedgerEntries());
  const categoriesQ = useListQuery<LedgerCategory>(LEDGER_CATEGORIES_KEY, () => ensureLedgerCategoriesExist());
  const accountsQ = useListQuery<LedgerAccount>(LEDGER_ACCOUNTS_KEY, () => ensureAccountsExist());
  // A failed subscriptions read leaves the ledger working without them, as before.
  const subsQ = useListQuery<Subscription>(SUBSCRIPTIONS_KEY, () => fetchSubscriptions());
  const entries = entriesQ.data;
  const setEntries = entriesQ.setData;
  const categories = categoriesQ.data;
  const accounts = accountsQ.data;
  // How often he uses each category: the Add / Edit form offers his usual ones as chips.
  const categoryUse = useMemo(() => {
    const use = new Map<number, number>();
    for (const e of entries) if (e.category_id != null) use.set(e.category_id, (use.get(e.category_id) ?? 0) + 1);
    return use;
  }, [entries]);
  const loading = entriesQ.isPending || categoriesQ.isPending || accountsQ.isPending || subsQ.isLoading;
  const loadFailed = entriesQ.isLoadingError || categoriesQ.isLoadingError || accountsQ.isLoadingError;
  const subs = useMemo<SubscriptionLike[]>(() => (subsQ.data as unknown as Array<Record<string, unknown>>).map((s) => ({
    id: Number(s.id),
    name: String(s.name ?? ''),
    amount: Number(s.amount ?? 0),
    billing_cycle: String(s.billing_cycle ?? 'monthly'),
    start_date: String(s.start_date ?? ''),
    end_date: (s.end_date as string) ?? null,
    status: (s.status as string) ?? null,
    ledger_category_id: (s.ledger_category_id as number) ?? null,
    updated_at: (s.updated_at as string) ?? null,
    created_at: (s.created_at as string) ?? null,
  })), [subsQ.data]);

  // The month survives navigating away and back within the session.
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const stored = Number(readSession(MONTH_KEY));
    return stored >= 1 && stored <= 12 ? stored : new Date().getMonth() + 1;
  });
  const [selectedYear, setSelectedYear] = useState(() => {
    const stored = Number(readSession(YEAR_KEY));
    return stored >= 1970 && stored <= 2200 ? stored : new Date().getFullYear();
  });
  const [searchTerm, setSearchTerm] = useState('');
  // Remembered (localStorage listView:ledger:type); the account drill-down is not.
  const [filterType, setFilterType] = useRememberedState<TypeFilter>('listView:ledger:type', 'all', oneOf<TypeFilter>('all', 'income', 'expense'));
  useEffect(() => { writeSession(MONTH_KEY, String(selectedMonth)); }, [selectedMonth]);
  useEffect(() => { writeSession(YEAR_KEY, String(selectedYear)); }, [selectedYear]);
  // Lists the entries behind the "Unassigned + subs" tile, which belong to no account.
  // Tapping a balance tile lists only that account's entries; 'none' = no account + subscriptions.
  const [accountFilter, setAccountFilter] = useState<number | 'none' | null>(null);

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<LedgerEntry | null>(null);
  const [newEntry, setNewEntry] = useState<LedgerEntryFormData>(emptyForm);
  const [editForm, setEditForm] = useState<LedgerEntryFormData>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  // One save at a time: a double tap on Add entry saved the entry twice.
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const beginSave = () => { if (savingRef.current) return false; savingRef.current = true; setSaving(true); return true; };
  const endSave = () => { savingRef.current = false; setSaving(false); };

  const retryLoad = () => {
    for (const q of [entriesQ, categoriesQ, accountsQ, subsQ]) if (q.isError) void q.refetch();
  };

  // After an accounts change: refresh behind the page, never back to skeletons.
  const refreshLedger = async () => {
    try {
      await qc.refetchQueries({ queryKey: ['ledger'], type: 'active' }, { throwOnError: true });
    } catch (error) {
      console.error('Error refreshing ledger data:', error);
      toast({ title: 'Couldn’t refresh the ledger', description: 'Reload the page to see the latest.', variant: 'destructive' });
    }
  };

  // ---- derived (cumulative) ----
  const subCharges = useMemo(() => deriveSubscriptionCharges(subs), [subs]);
  const subTotal = useMemo(() => sumSubscriptionCharges(subCharges), [subCharges]);
  const moneyInHand = useMemo(() => computeMoneyInHand(accounts, entries, subTotal), [accounts, entries, subTotal]);
  const accountBalances = useMemo(() => computeAccountBalances(entries, accounts), [entries, accounts]);
  const tilesSum = accountBalances.reduce((s, b) => s + b.balance, 0);
  const otherBalance = moneyInHand - tilesSum; // legacy unassigned entries + subscription charges
  const accountsById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  const inMonth = (ymd: string) => {
    const d = parseYMD(ymd);
    return d.getMonth() + 1 === selectedMonth && d.getFullYear() === selectedYear;
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const monthEntries = useMemo(() => entries.filter((e) => inMonth(e.transaction_date)), [entries, selectedMonth, selectedYear]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const monthSubs = useMemo(() => subCharges.filter((c) => inMonth(c.date)), [subCharges, selectedMonth, selectedYear]);
  const monthIncome = monthEntries.filter((e) => e.type === 'income').reduce((s, e) => s + Number(e.amount), 0);
  const monthExpense = monthEntries.filter((e) => e.type === 'expense').reduce((s, e) => s + Number(e.amount), 0)
    + monthSubs.reduce((s, c) => s + c.amount, 0);

  // Transaction rows for the month = real entries + derived subscription charges.
  type Row = { kind: 'entry'; date: string; entry: LedgerEntry } | { kind: 'sub'; date: string; charge: typeof subCharges[number] };
  const rows = useMemo<Row[]>(() => {
    const q = searchTerm.trim().toLowerCase();
    const entryRows: Row[] = monthEntries
      .filter((e) => filterType === 'all' || e.type === filterType)
      .filter((e) => accountFilter === null
        || (accountFilter === 'none'
          ? e.account_id == null && e.to_account_id == null
          : e.account_id === accountFilter || e.to_account_id === accountFilter))
      .filter((e) => !q || (e.description || '').toLowerCase().includes(q) || (e.category?.name || '').toLowerCase().includes(q))
      .map((e) => ({ kind: 'entry', date: e.transaction_date, entry: e }));
    // Subscription charges belong to no account by definition: they stay with
    // "No account" and leave when a real account is picked.
    const subRows: Row[] = filterType === 'income' || typeof accountFilter === 'number'
      ? []
      : monthSubs
          .filter((c) => !q || c.name.toLowerCase().includes(q))
          .map((c) => ({ kind: 'sub', date: c.date, charge: c }));
    return [...entryRows, ...subRows].sort((a, b) => b.date.localeCompare(a.date));
  }, [monthEntries, monthSubs, filterType, accountFilter, searchTerm]);

  // Rows grouped by day, newest first.
  const days = useMemo(() => {
    const out: { date: string; rows: Row[] }[] = [];
    for (const r of rows) {
      const last = out[out.length - 1];
      if (last && last.date === r.date) last.rows.push(r);
      else out.push({ date: r.date, rows: [r] });
    }
    return out;
  }, [rows]);

  const filtering = !!searchTerm.trim() || filterType !== 'all' || accountFilter !== null;
  const clearFilters = () => { setSearchTerm(''); setFilterType('all'); setAccountFilter(null); };
  const toggleAccount = (id: number | 'none') => setAccountFilter((cur) => (cur === id ? null : id));
  const filterLabel = accountFilter === 'none' ? 'No account'
    : accountFilter === null ? '' : accounts.find((a) => a.id === accountFilter)?.name ?? 'Account';

  // ---- month ----
  const now = new Date();
  const isCurrentMonth = selectedMonth === now.getMonth() + 1 && selectedYear === now.getFullYear();
  const stepMonth = (delta: number) => {
    const d = new Date(selectedYear, selectedMonth - 1 + delta, 1);
    setSelectedMonth(d.getMonth() + 1);
    setSelectedYear(d.getFullYear());
  };
  const goToday = () => { setSelectedMonth(now.getMonth() + 1); setSelectedYear(now.getFullYear()); };

  // ---- mutations ----
  const buildPayload = (f: LedgerEntryFormData) => {
    const isTransfer = f.type === 'transfer';
    return {
      type: f.type,
      amount: parseFloat(f.amount),
      category_id: isTransfer || !f.category_id ? null : parseInt(f.category_id),
      description: f.description || null,
      transaction_date: f.transaction_date,
      is_recurring: false,
      recurring_interval: null,
      notes: null,
      account_id: f.account_id ? parseInt(f.account_id) : null,
      to_account_id: isTransfer && f.to_account_id ? parseInt(f.to_account_id) : null,
    };
  };

  /** What's wrong with the form, in words; null when it can be saved. */
  const problem = (f: LedgerEntryFormData): string | null => {
    // "abc" parsed to NaN and "-500" as a negative expense *raised* money in hand.
    const amount = parseFloat(f.amount);
    if (!f.amount.trim() || !Number.isFinite(amount) || amount <= 0) return 'Enter an amount above 0.';
    if (f.type === 'transfer') {
      if (!f.account_id || !f.to_account_id || f.account_id === f.to_account_id) return 'Pick two different accounts.';
    } else if (!f.category_id) return 'Pick a category.';
    return null;
  };

  // Show the month a saved entry landed in, so it's visible right away.
  const showMonthOf = (ymd: string) => {
    if (!ymd) return;
    const d = parseYMD(ymd);
    setSelectedMonth(d.getMonth() + 1);
    setSelectedYear(d.getFullYear());
  };

  const openAdd = () => { setNewEntry(emptyForm()); setFormError(null); setIsAddOpen(true); };

  const handleAdd = async (ev?: React.FormEvent) => {
    ev?.preventDefault();
    const p = problem(newEntry);
    if (p) { setFormError(p); return; }
    if (!beginSave()) return;
    try {
      const created = await createLedgerEntry(buildPayload(newEntry));
      // In place: no refetch, no flash.
      setEntries((list) => [created, ...list]);
      // On a phone the toast sits over the Add entry button for a few seconds: it carries the way to the next one.
      toast({ title: 'Entry added', action: <ToastAction altText="Add another entry" onClick={openAdd}>Add another</ToastAction> });
      if (newEntry.account_id) writeStored(LAST_ACCOUNT_KEY, newEntry.account_id);
      showMonthOf(newEntry.transaction_date);
      setIsAddOpen(false);
      setNewEntry(emptyForm());
    } catch {
      setFormError('Couldn’t save. Check your connection and try again.');
    } finally { endSave(); }
  };

  const handleEdit = (entry: LedgerEntry) => {
    setEditingEntry(entry);
    setEditForm({
      type: entry.type as LedgerEntryFormData['type'],
      amount: entry.amount.toString(),
      category_id: entry.category_id?.toString() || '',
      description: entry.description || '',
      transaction_date: entry.transaction_date,
      account_id: entry.account_id?.toString() || '',
      to_account_id: entry.to_account_id?.toString() || '',
    });
    setFormError(null);
    setIsEditOpen(true);
  };

  const handleUpdate = async (ev?: React.FormEvent) => {
    ev?.preventDefault();
    if (!editingEntry) return;
    const p = problem(editForm);
    if (p) { setFormError(p); return; }
    if (!beginSave()) return;
    try {
      const saved = await updateLedgerEntry(editingEntry.id, buildPayload(editForm));
      setEntries((list) => list.map((e) => (e.id === saved.id ? saved : e)));
      toast({ title: 'Entry saved' });
      showMonthOf(editForm.transaction_date);
      setIsEditOpen(false);
      setEditingEntry(null);
    } catch {
      setFormError('Couldn’t save. Check your connection and try again.');
    } finally { endSave(); }
  };

  // Delete at once, with Undo (UI-RULES §6): Undo writes the same entry back.
  const handleDelete = async (entry: LedgerEntry) => {
    try {
      await optimistic<LedgerEntry>(qc, LEDGER_ENTRIES_KEY, (list) => list.filter((e) => e.id !== entry.id), () => deleteLedgerEntry(entry.id));
    } catch {
      toast({ title: 'Couldn’t delete the entry', description: 'It’s back in the list. Try again.', variant: 'destructive' });
      return;
    }
    const undo = async () => {
      try {
        const restored = await createLedgerEntry({
          type: entry.type, amount: entry.amount, category_id: entry.category_id, description: entry.description,
          transaction_date: entry.transaction_date, is_recurring: entry.is_recurring, recurring_interval: entry.recurring_interval,
          notes: entry.notes, account_id: entry.account_id, to_account_id: entry.to_account_id,
        });
        setEntries((list) => [restored, ...list]);
      } catch {
        toast({ title: 'Couldn’t bring it back', description: 'Add the entry again by hand.', variant: 'destructive' });
      }
    };
    toast({
      title: 'Entry deleted',
      description: entry.description || entry.category?.name || undefined,
      action: <ToastAction altText="Undo" onClick={() => void undo()}>Undo</ToastAction>,
    });
  };

  const handleExportCSV = () => { downloadFile(exportToCSV(monthEntries, (e) => accountsById.get(e.account_id ?? -1)?.name ?? ''), `ledger_${selectedYear}_${selectedMonth}.csv`, 'text/csv'); toast({ title: 'CSV exported' }); };
  const handleExportJSON = () => { downloadFile(exportToJSON(monthEntries), `ledger_${selectedYear}_${selectedMonth}.json`, 'application/json'); toast({ title: 'JSON exported' }); };

  const actions = (
    <>
      <Button variant="outline" onClick={() => setAccountsOpen(true)}>
        <Settings2 className="h-4 w-4" aria-hidden /> Accounts
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline"><Download className="h-4 w-4" aria-hidden /> Export <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={handleExportCSV}>Export month as CSV</DropdownMenuItem>
          <DropdownMenuItem onClick={handleExportJSON}>Export month as JSON</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button onClick={openAdd}>
        <Plus className="h-4 w-4" aria-hidden /> Add entry
      </Button>
    </>
  );

  // Phone: the primary as one icon, everything else in ⋯ (UI-RULES §5).
  const mobileActions = (
    <div className="flex items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-11 w-11" aria-label="More actions">
            <MoreHorizontal className="h-5 w-5" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => setAccountsOpen(true)}><Settings2 className="h-4 w-4" aria-hidden /> Accounts</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={handleExportCSV}><Download className="h-4 w-4" aria-hidden /> Export month as CSV</DropdownMenuItem>
          <DropdownMenuItem onClick={handleExportJSON}><Download className="h-4 w-4" aria-hidden /> Export month as JSON</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Below md the Add lives at the bottom, in thumb reach (one per breakpoint). */}
      <Button size="icon" className="hidden h-11 w-11 md:inline-flex" onClick={openAdd} aria-label="Add entry">
        <Plus className="h-5 w-5" aria-hidden />
      </Button>
    </div>
  );

  // The form mounts a frame after the dialog opens, so the tap paints the dialog first.
  const addBodyReady = useAfterPaint(isAddOpen);
  const editBodyReady = useAfterPaint(isEditOpen);

  const entryDialog = (mode: 'add' | 'edit') => {
    const isAdd = mode === 'add';
    return (
      <Dialog
        open={isAdd ? isAddOpen : isEditOpen}
        onOpenChange={(o) => { if (isAdd) setIsAddOpen(o); else setIsEditOpen(o); if (!o) setFormError(null); }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{isAdd ? 'Add entry' : 'Edit entry'}</DialogTitle></DialogHeader>
          <form onSubmit={isAdd ? handleAdd : handleUpdate} className="space-y-4">
            {(isAdd ? addBodyReady : editBodyReady) ? (
              <LedgerEntryForm
                value={isAdd ? newEntry : editForm}
                // A stale "Pick a category." stayed on screen after he picked one.
                onChange={(f) => { (isAdd ? setNewEntry : setEditForm)(f); setFormError(null); }}
                categories={categories}
                accounts={accounts}
                autoFocusAmount
                categoryUse={categoryUse}
              />
            ) : <div className="h-[480px]" aria-hidden />}
            {formError && <p className="text-sm text-destructive" role="alert">{formError}</p>}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => (isAdd ? setIsAddOpen(false) : setIsEditOpen(false))}>Cancel</Button>
              <Button type="submit" disabled={saving}>{saving ? 'Saving…' : isAdd ? 'Add entry' : 'Save'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    );
  };

  return (
    <PageShell title="Money Ledger" subtitle="Money in hand, and where it went" icon={Wallet} actions={actions} mobileActions={mobileActions} hideSearch>
      {entryDialog('add')}
      {entryDialog('edit')}
      <AccountsManager open={accountsOpen} onOpenChange={setAccountsOpen} accounts={accounts} onChanged={refreshLedger} />

      <Button
        onClick={openAdd}
        className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 z-30 h-[52px] rounded-full px-5 shadow-3 md:hidden"
      >
        <Plus className="h-5 w-5" aria-hidden /> Add entry
      </Button>

      {/* pb-20 on the phone: the last row clears the bottom Add. */}
      <div className="space-y-6 pb-20 md:pb-0">
        {/* Money in hand: the app's one display number (UI-RULES §2). */}
        <section aria-labelledby="mih-label" className="rounded-md border border-border bg-card p-4 md:p-6">
          <p id="mih-label" className="text-label text-muted-foreground">Money in hand</p>
          {loading ? <Skeleton className="mt-2 h-10 w-48" /> : (
            // Not cn(): tailwind-merge reads text-display as a colour and drops it.
            <p className={`mt-1 text-display ${moneyInHand < 0 ? 'text-destructive' : 'text-foreground'}`}>
              {loadFailed ? '—' : formatCurrency(moneyInHand)}
            </p>
          )}
          <p className="mt-1 text-caption text-muted-foreground">
            Opening balances + all income − all expenses{subTotal > 0 ? <> − {formatCurrency(subTotal)} in subscriptions</> : null}
          </p>

          {!loading && !loadFailed && (accountBalances.length > 0 || Math.abs(otherBalance) >= 0.01) && (
            <div className="mt-4 grid grid-cols-2 gap-2 border-t border-border pt-4 sm:grid-cols-3 lg:grid-cols-5">
              {accountBalances.map(({ account, balance }) => {
                const Icon = KIND_ICON[(account.kind as AccountKind)] || Landmark;
                const on = accountFilter === account.id;
                return (
                  <button
                    key={account.id}
                    type="button"
                    onClick={() => toggleAccount(account.id)}
                    aria-pressed={on}
                    className={cn(
                      'rounded-md p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      on ? 'bg-primary/10 ring-1 ring-primary' : 'bg-secondary hover:bg-secondary/60',
                    )}
                    aria-label={`${account.name}, ${formatCurrency(balance)}. ${on ? 'Show all transactions' : 'Show only this account'}`}
                  >
                    <span className="flex items-center gap-2 text-caption text-muted-foreground">
                      {/* His own account colour, stored with the account. */}
                      <Icon className="h-4 w-4 shrink-0" style={account.color ? { color: account.color } : undefined} aria-hidden />
                      <span className="truncate">{account.name}</span>
                    </span>
                    <span className={cn('mt-1 block truncate font-semibold tabular-nums', balance < 0 ? 'text-destructive' : 'text-foreground')}>
                      {formatCurrency(balance)}
                    </span>
                  </button>
                );
              })}
              {Math.abs(otherBalance) >= 0.01 && (
                <button
                  type="button"
                  onClick={() => toggleAccount('none')}
                  aria-pressed={accountFilter === 'none'}
                  className={cn(
                    'rounded-md p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    accountFilter === 'none' ? 'bg-primary/10 ring-1 ring-primary' : 'bg-secondary hover:bg-secondary/60',
                  )}
                  aria-label={`Unassigned: entries with no account, plus subscription charges, ${formatCurrency(otherBalance)}. ${accountFilter === 'none' ? 'Show all transactions' : 'Show only these'}`}
                  title="Entries with no account, plus subscription charges"
                >
                  <span className="flex items-center gap-2 text-caption text-muted-foreground">
                    <Repeat className="h-4 w-4 shrink-0" aria-hidden /><span className="truncate">Unassigned</span>
                  </span>
                  <span className={cn('mt-1 block truncate font-semibold tabular-nums', otherBalance < 0 ? 'text-destructive' : 'text-foreground')}>
                    {formatCurrency(otherBalance)}
                  </span>
                </button>
              )}
            </div>
          )}
        </section>

        {/* The month: steps one at a time, back as far as he likes. */}
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={() => stepMonth(-1)} aria-label="Previous month">
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Button>
          <h2 className="min-w-0 text-h2 tabular-nums text-foreground" aria-live="polite">
            {getMonthName(selectedMonth)} {selectedYear}
          </h2>
          <Button variant="ghost" size="icon" onClick={() => stepMonth(1)} aria-label="Next month">
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
          {!isCurrentMonth && (
            <Button variant="ghost" size="sm" onClick={goToday} className="ml-auto">This month</Button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-4">
          <StatTile label="Income" icon={TrendingUp} value={formatCurrency(monthIncome)} tone={monthIncome > 0 ? 'success' : 'default'} loading={loading} />
          <StatTile label="Spent" icon={TrendingDown} value={formatCurrency(monthExpense)} tone={monthExpense > 0 ? 'destructive' : 'default'} loading={loading}
            hint={monthSubs.length ? `${formatCurrency(monthSubs.reduce((s, c) => s + c.amount, 0))} of it subscriptions` : undefined} />
        </div>

        {!loading && (entries.length > 0 || subCharges.length > 0) && (
          <LedgerCharts entries={entries} subCharges={subCharges} year={selectedYear} month={selectedMonth} onSelectMonth={setSelectedMonth} />
        )}

        <section aria-labelledby="tx-heading" className="rounded-md border border-border bg-card">
          <header className="space-y-3 border-b border-border px-4 py-3 md:px-6">
            <div className="flex items-center gap-2">
              <h2 id="tx-heading" className="text-h2 text-foreground">Transactions</h2>
              {!loading && !loadFailed && <span className="text-caption tabular-nums text-muted-foreground">{rows.length}</span>}
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search notes, categories and subscriptions"
                  aria-label="Search transactions"
                  className="pl-9"
                />
              </div>
              <Segmented
                className="w-full sm:w-auto"
                value={filterType}
                onChange={(v) => setFilterType(v as TypeFilter)}
                options={[{ value: 'all', label: 'All' }, { value: 'income', label: 'Income' }, { value: 'expense', label: 'Spent' }]}
              />
            </div>
            {accountFilter !== null && (
              <button
                type="button"
                onClick={() => setAccountFilter(null)}
                className={filterPill(true)}
              >
                {filterLabel} only <X className="h-3 w-3" aria-hidden /><span className="sr-only">Clear</span>
              </button>
            )}
          </header>

          {loading ? (
            <div className="space-y-2 p-4 md:p-6">{[...Array(5)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
          ) : loadFailed ? (
            <div className="flex items-center justify-between gap-4 p-4 md:p-6">
              <p className="text-sm text-muted-foreground">The ledger didn’t load.</p>
              <Button variant="outline" onClick={retryLoad}>Retry</Button>
            </div>
          ) : rows.length === 0 ? (
            filtering ? (
              <div className="flex items-center justify-between gap-4 p-4 md:p-6">
                <p className="text-sm text-muted-foreground">No transactions match.</p>
                <Button variant="outline" onClick={clearFilters}>Clear filters</Button>
              </div>
            ) : (
              <EmptyState
                icon={Wallet}
                title={`Nothing in ${getMonthName(selectedMonth)} ${selectedYear}`}
                description="Add what came in or went out, and money in hand keeps up."
              />
            )
          ) : (
            <div>
              {days.map((day) => (
                <div key={day.date}>
                  <p className="bg-secondary/40 px-4 py-2 text-caption text-muted-foreground md:px-6">{dayLabel(day.date)}</p>
                  <ul className="divide-y divide-border">
                    {day.rows.map((row) => {
                      if (row.kind === 'sub') {
                        const c = row.charge;
                        return (
                          <li key={`sub-${c.subscription_id}-${c.date}`} className="flex min-h-14 items-center gap-4 py-2 pl-4 pr-2 md:pl-6 md:pr-4">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-foreground">{c.name}</p>
                              <p className="flex items-center gap-1 text-caption text-muted-foreground">
                                <Repeat className="h-3 w-3" aria-hidden /> Subscription · charged automatically
                              </p>
                            </div>
                            <span className="shrink-0 font-medium tabular-nums text-destructive">−{formatCurrency(c.amount)}</span>
                            {/* Keeps amounts lined up with the rows that have a ⋯ menu. */}
                            <span className="h-10 w-10 shrink-0" aria-hidden />
                          </li>
                        );
                      }
                      const e = row.entry;
                      const fromAcc = e.account_id ? accountsById.get(e.account_id)?.name : undefined;
                      const toAcc = e.to_account_id ? accountsById.get(e.to_account_id)?.name : undefined;
                      const isTransfer = e.type === 'transfer';
                      const title = e.description || (isTransfer ? 'Transfer' : e.category?.name) || 'Entry';
                      const meta = isTransfer
                        ? `${fromAcc || 'No account'} → ${toAcc || 'No account'}`
                        : [e.description ? e.category?.name : null, fromAcc].filter(Boolean).join(' · ') || 'No account';
                      return (
                        <li key={e.id} className="flex items-center gap-2 pr-2 transition-colors hover:bg-secondary/60 md:pr-4">
                          <button
                            type="button"
                            onClick={() => handleEdit(e)}
                            className="flex min-h-14 min-w-0 flex-1 items-center gap-4 py-2 pl-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:pl-6"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-foreground">{title}</p>
                              <p className="flex items-center gap-1 truncate text-caption text-muted-foreground">
                                {isTransfer && <ArrowLeftRight className="h-3 w-3 shrink-0" aria-hidden />}
                                {meta}
                              </p>
                            </div>
                            <span className={cn('shrink-0 font-medium tabular-nums', e.type === 'income' ? 'text-success' : isTransfer ? 'text-muted-foreground' : 'text-destructive')}>
                              {e.type === 'income' ? '+' : isTransfer ? '' : '−'}{formatCurrency(Number(e.amount))}
                            </span>
                          </button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="shrink-0" aria-label={`More actions for ${title}`}>
                                <MoreHorizontal className="h-4 w-4" aria-hidden />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => handleEdit(e)}><Pencil className="h-4 w-4" aria-hidden /> Edit</DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onSelect={() => void handleDelete(e)} className="text-destructive focus:text-destructive">
                                <Trash2 className="h-4 w-4" aria-hidden /> Delete
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </PageShell>
  );
};

export default MoneyLedger;
