import { supabase } from '@/integrations/supabase/client';
import { getCachedPrefs } from '@/lib/preferences';
import { dateToYMD, addDays, addMonthsClamped, formatDateDDMMYYYY as formatDateDDMMYYYYUtil } from '@/lib/date-utils';
import { fetchAllRows } from '@/lib/fetch-all';
import type { LedgerEntry, LedgerCategory, LedgerSummary } from '@/integrations/supabase/types';

export type { LedgerEntry, LedgerCategory, LedgerSummary };

// ============================================
// ENTRY OPERATIONS
// ============================================
// Category CRUD used to live here (fetch/create/update/delete). Nothing ever
// called it — categories are seeded and read through lib/category-init.ts
// instead — so it was removed in the audit dead-code pass (DEAD-03).

/** TanStack keys for the ledger page (one place, so writers elsewhere can patch them). */
export const LEDGER_ENTRIES_KEY = ['ledger', 'entries'] as const;
export const LEDGER_CATEGORIES_KEY = ['ledger', 'categories'] as const;
export const LEDGER_ACCOUNTS_KEY = ['ledger', 'accounts'] as const;

export async function fetchLedgerEntries(
  startDate?: string,
  endDate?: string,
  type?: 'income' | 'expense'
): Promise<LedgerEntry[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error('Not authenticated');

  // Paged (audit L-01): "money in hand", account balances and charts are all
  // computed client-side from this list, and a single request stops at 1000
  // rows — dropping the OLDEST entries (date DESC) without any error.
  // `id` breaks ties so offset paging can't skip or repeat same-day rows.
  const makeQuery = () => {
    let query = supabase
      .from('ledger_entries')
      .select('*, category:ledger_categories(*)')
      .eq('user_id', user.id)
      .order('transaction_date', { ascending: false })
      .order('id', { ascending: false });

    if (startDate) {
      query = query.gte('transaction_date', startDate);
    }
    if (endDate) {
      query = query.lte('transaction_date', endDate);
    }
    if (type) {
      query = query.eq('type', type);
    }
    return query;
  };

  const data = await fetchAllRows(makeQuery);
  return data as unknown as LedgerEntry[];
}

export async function createLedgerEntry(
  entry: Omit<LedgerEntry, 'id' | 'user_id' | 'created_at' | 'updated_at' | 'category'>
): Promise<LedgerEntry> {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error('Not authenticated');

  const { data, error } = await supabase
    .from('ledger_entries')
    .insert([{
      ...entry,
      user_id: user.id
    }])
    .select('*, category:ledger_categories(*)')
    .single();

  if (error) throw error;
  return data as unknown as LedgerEntry;
}

export async function updateLedgerEntry(
  id: number,
  updates: Partial<Omit<LedgerEntry, 'id' | 'user_id' | 'created_at' | 'updated_at' | 'category'>>
): Promise<LedgerEntry> {
  // Returns the saved row (with its category) so the page patches it in place
  // instead of refetching the whole ledger.
  const { data, error } = await supabase
    .from('ledger_entries')
    .update(updates)
    .eq('id', id)
    .select('*, category:ledger_categories(*)')
    .single();

  if (error) throw error;
  return data as unknown as LedgerEntry;
}

export async function deleteLedgerEntry(id: number): Promise<void> {
  const { error } = await supabase
    .from('ledger_entries')
    .delete()
    .eq('id', id);

  if (error) throw error;
}

// ============================================
// SUMMARY & ANALYTICS
// ============================================

/**
 * Total of derived subscription charges falling inside one month, for the same
 * subscription set the Money Ledger page injects into its table.
 */
async function monthlySubscriptionExpense(userId: string, year: number, month: number): Promise<number> {
  try {
    const { data, error } = await supabase
      .from('subscriptions')
      .select('id, name, amount, billing_cycle, start_date, end_date, status, ledger_category_id, updated_at, created_at')
      .eq('user_id', userId);
    if (error || !data) return 0;
    const charges = deriveSubscriptionCharges(data as unknown as SubscriptionLike[]);
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    return charges
      .filter((c) => c.date.startsWith(prefix))
      .reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
  } catch {
    return 0;
  }
}

export async function getLedgerSummary(
  year: number,
  month: number
): Promise<LedgerSummary> {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error('Not authenticated');

  try {
    // The RPC reads `ledger_entries` only, but the Money Ledger page also
    // subtracts derived subscription charges from the same month — so the
    // dashboard widget and the page reported different expense totals for the
    // same month. Add the derived charges here so both agree. Both reads run at
    // once: in series they were the Dashboard's slowest call.
    const [{ data, error }, subExpense] = await Promise.all([
      supabase.rpc('get_monthly_ledger_summary', {
        p_user_id: user.id,
        p_year: year,
        p_month: month
      }),
      monthlySubscriptionExpense(user.id, year, month),
    ]);

    if (error) throw error;

    if (!data || data.length === 0) {
      return { totalIncome: 0, totalExpense: subExpense, netBalance: -subExpense };
    }

    return {
      totalIncome: data[0].total_income || 0,
      totalExpense: (data[0].total_expense || 0) + subExpense,
      netBalance: (data[0].net_balance || 0) - subExpense
    };
  } catch (error) {
    console.error('Error fetching ledger summary:', error);
    return { totalIncome: 0, totalExpense: 0, netBalance: 0 };
  }
}

// ============================================
// EXPORT FUNCTIONS
// ============================================

/**
 * Escape one CSV field.
 *
 * Two separate problems, both real (audit DATA-03):
 *  - A value containing a comma, quote or newline shifts every later column on
 *    that row unless it is quoted and its quotes doubled.
 *  - A value starting with = + - @ (or tab/CR) is executed as a formula when the
 *    file is opened in Excel or Google Sheets — CSV injection. Prefixing with a
 *    single quote neutralises it while still displaying the original text.
 */
function csvField(value: unknown): string {
  const raw = value == null ? '' : String(value);
  const guarded = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export function exportToCSV(entries: LedgerEntry[], accountName?: (entry: LedgerEntry) => string): string {
  const headers = ['Date', 'Type', 'Account', 'Category', 'Amount', 'Description', 'Notes'];
  const rows = entries.map(entry => [
    entry.transaction_date,
    entry.type,
    accountName?.(entry) ?? '',
    entry.category?.name || 'Uncategorized',
    entry.amount.toString(),
    entry.description || '',
    entry.notes || ''
  ]);

  return [
    headers.map(csvField).join(','),
    ...rows.map(r => r.map(csvField).join(',')),
    // Excel needs CRLF to reliably keep embedded newlines inside a quoted field.
  ].join('\r\n');
}

export function exportToJSON(entries: LedgerEntry[]): string {
  return JSON.stringify(entries, null, 2);
}

export function downloadFile(content: string, filename: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ============================================
// UTILITY FUNCTIONS
// ============================================

export function formatCurrency(amount: number): string {
  const { locale, currency } = getCachedPrefs();
  try {
    return new Intl.NumberFormat(locale || 'en-IN', {
      style: 'currency',
      currency: currency || 'INR',
    }).format(amount);
  } catch {
    // Bad locale/currency code — fall back to the original default.
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amount);
  }
}

/**
 * Just the currency symbol for the user's configured currency, for input
 * prefixes and field labels. Those were hard-coded to "₹" while the totals
 * beside them already respected the Region setting.
 */
export function currencySymbol(): string {
  const { locale, currency } = getCachedPrefs();
  try {
    const parts = new Intl.NumberFormat(locale || 'en-IN', {
      style: 'currency', currency: currency || 'INR',
    }).formatToParts(0);
    return parts.find((pt) => pt.type === 'currency')?.value ?? '₹';
  } catch {
    return '₹';
  }
}

export function getMonthName(month: number): string {
  return new Date(2000, month - 1).toLocaleString('default', { month: 'long' });
}

/**
 * dd/mm/yyyy for a YYYY-MM-DD column value.
 *
 * Delegates to date-utils rather than re-implementing with `new Date(string)`,
 * which parses a bare date as UTC midnight and renders the previous day for
 * anyone west of Greenwich (audit BUG-15). There is now one implementation.
 */
export function formatDateDDMMYYYY(dateString: string | null): string {
  if (!dateString) return '-';
  return formatDateDDMMYYYYUtil(dateString);
}

export function groupEntriesByCategory(
  entries: LedgerEntry[],
  type: 'income' | 'expense'
): { category: string; amount: number; color: string }[] {
  const filtered = entries.filter(e => e.type === type);
  const grouped = filtered.reduce((acc, entry) => {
    const categoryName = entry.category?.name || 'Uncategorized';
    const color = entry.category?.color || '#6B7280';
    
    if (!acc[categoryName]) {
      acc[categoryName] = { amount: 0, color };
    }
    acc[categoryName].amount += Number(entry.amount);
    return acc;
  }, {} as Record<string, { amount: number; color: string }>);

  return Object.entries(grouped)
    .map(([category, data]) => ({ category, ...data }))
    .sort((a, b) => b.amount - a.amount);
}

// ============================================
// SUBSCRIPTIONS → LEDGER (derived on each renewal date, never materialised)
// ============================================

export interface SubscriptionLike {
  id: number;
  name: string;
  amount: number;
  billing_cycle: string;          // 'monthly' | 'yearly' | 'weekly' | 'quarterly' | 'daily'
  start_date: string;             // YYYY-MM-DD (first charge)
  end_date: string | null;        // YYYY-MM-DD or null (open-ended)
  status?: string | null;         // cancelled / paused: charges stop at the cancel date
  ledger_category_id?: number | null;
  updated_at?: string | null;     // ISO; when a cancelled/paused sub was last saved
  created_at?: string | null;     // ISO; fallback when updated_at is missing
}

export interface SubscriptionCharge {
  subscription_id: number;
  name: string;
  amount: number;
  date: string;                   // YYYY-MM-DD of the charge
  ledger_category_id: number | null;
}

// 'cancel' ("Will cancel") is what the Subscriptions form actually stores.
const INACTIVE_SUB_STATUSES = new Set(['cancel', 'cancelled', 'canceled', 'paused', 'inactive', 'ended']);

export const isInactiveSubStatus = (status: string | null | undefined): boolean =>
  !!status && INACTIVE_SUB_STATUSES.has(status.toLowerCase());

/**
 * The end_date to save for a subscription. A cancelled or paused one with no end
 * date gets its cancel date pinned, so editing it later (a note, the amount)
 * never moves its charges:
 *  - newly cancelled or paused: today;
 *  - already cancelled before end dates were pinned: the day its charges already
 *    stop at (last saved, see deriveSubscriptionCharges), so this save changes nothing.
 * A pin before the start date is left empty (that sub never charged).
 */
export function pinCancelEndDate(
  next: { status: string | null; end_date: string | null; start_date: string | null },
  prev: { status?: string | null; updated_at?: string | null; created_at?: string | null } | null,
  todayYMD: string,
): string | null {
  if (next.end_date) return next.end_date;
  if (!isInactiveSubStatus(next.status)) return null;
  const savedAt = prev && isInactiveSubStatus(prev.status) ? prev.updated_at || prev.created_at : null;
  const pin = savedAt ? dateToYMD(new Date(savedAt)) : todayYMD;
  return next.start_date && pin < next.start_date ? null : pin;
}

// The n-th charge date (n = 0 is the start date), computed from the START each
// time. Stepping a carried cursor with setMonth() overflowed month ends: a sub
// starting Jan 31 was charged Mar 3, Apr 3, ... so February had no charge and
// March had two (audit L-07). addMonthsClamped keeps Jan 31 → Feb 28 → Mar 31.
function nthBillingDate(startYMD: string, cycle: string, n: number): string {
  const c = (cycle || 'monthly').toLowerCase();
  if (c.includes('year') || c.includes('annual')) return addMonthsClamped(startYMD, 12 * n);
  if (c.includes('quarter')) return addMonthsClamped(startYMD, 3 * n);
  if (c.includes('week')) return addDays(startYMD, 7 * n);
  if (c.includes('day')) return addDays(startYMD, n);
  return addMonthsClamped(startYMD, n); // monthly default
}

/**
 * Every subscription charge that has fallen due on/before `asOf`, walking from
 * each subscription's start date by its billing cycle (bounded by end_date).
 * Deriving (instead of inserting rows) means the balance drops exactly on the
 * renewal day with no background job, and editing/cancelling a sub self-corrects.
 */
export function deriveSubscriptionCharges(
  subs: SubscriptionLike[],
  asOf: Date = new Date()
): SubscriptionCharge[] {
  const asOfYMD = dateToYMD(asOf);
  const out: SubscriptionCharge[] = [];
  for (const s of subs) {
    if (!s.start_date) continue;
    let last = s.end_date && s.end_date < asOfYMD ? s.end_date : asOfYMD;
    // A cancelled or paused sub keeps every charge he already paid and stops
    // after it was cancelled. Skipping it outright made Money in hand jump up on
    // the day he cancelled. The row has no cancel date of its own: the end date
    // if he set one, else the day it was last saved (when the status changed).
    if (isInactiveSubStatus(s.status)) {
      const savedAt = s.updated_at || s.created_at;
      const cancelYMD = s.end_date || (savedAt ? dateToYMD(new Date(savedAt)) : null);
      if (cancelYMD && cancelYMD < last) last = cancelYMD;
    }
    const end = last;
    let n = 0;
    let cursor = s.start_date;
    while (cursor <= end && n < 1000) {
      out.push({
        subscription_id: s.id,
        name: s.name,
        amount: Number(s.amount) || 0,
        date: cursor,
        ledger_category_id: s.ledger_category_id ?? null,
      });
      n++;
      cursor = nthBillingDate(s.start_date, s.billing_cycle, n);
    }
  }
  return out;
}

export function sumSubscriptionCharges(charges: SubscriptionCharge[]): number {
  return charges.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
}
