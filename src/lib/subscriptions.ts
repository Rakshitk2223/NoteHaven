import { supabase } from '@/integrations/supabase/client';
import { dateToYMD, addMonthsClamped } from '@/lib/date-utils';
import { formatCurrency } from '@/lib/ledger';
import { subscriptionInsertRow } from '@/lib/subscription-row';
import type {
  Subscription,
  SubscriptionCategory,
  SubscriptionSummary,
  UpcomingRenewal,
  BillingCycle
} from '@/integrations/supabase/types';

export type { Subscription, SubscriptionCategory, SubscriptionSummary, UpcomingRenewal, BillingCycle };

// ============================================
// CATEGORY OPERATIONS
// ============================================

export async function fetchSubscriptionCategories(): Promise<SubscriptionCategory[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error('Not authenticated');

  const { data, error } = await supabase
    .from('subscription_categories')
    .select('*')
    .eq('user_id', user.id)
    .order('name', { ascending: true });

  if (error) throw error;
  return (data as SubscriptionCategory[]) || [];
}

// ============================================
// SUBSCRIPTION OPERATIONS
// ============================================

/** One cache for the list: Subscriptions and Money Ledger both read it. */
export const SUBSCRIPTIONS_KEY = ['subscriptions', 'list'] as const;
export const SUBSCRIPTION_CATEGORIES_KEY = ['subscriptions', 'categories'] as const;

export async function fetchSubscriptions(): Promise<Subscription[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error('Not authenticated');

  const { data, error } = await supabase
    .from('subscriptions')
    .select('*, category:subscription_categories(*)')
    .eq('user_id', user.id)
    .order('next_renewal_date', { ascending: true });

  if (error) throw error;
  return (data as unknown as Subscription[]) || [];
}

export async function createSubscription(
  subscription: Omit<Subscription, 'id' | 'user_id' | 'created_at' | 'updated_at' | 'ledger_entry_id'>
): Promise<Subscription> {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error('Not authenticated');

  // Validation: Either start_date or end_date must be provided
  if (!subscription.start_date && !subscription.end_date) {
    throw new Error('Either start date or end date is required');
  }

  // Calculate next renewal date if not provided
  if (!subscription.next_renewal_date) {
    const refDate = subscription.start_date || subscription.end_date;
    if (refDate) {
      subscription.next_renewal_date = calculateNextRenewalDate(
        refDate,
        subscription.billing_cycle as BillingCycle
      );
    } else {
      // Default to 1 month/year from today if no dates provided
      const today = new Date();
      if (subscription.billing_cycle === 'monthly') {
        today.setMonth(today.getMonth() + 1);
      } else {
        today.setFullYear(today.getFullYear() + 1);
      }
      subscription.next_renewal_date = dateToYMD(today);
    }
  }

  const { data, error } = await supabase
    .from('subscriptions')
    .insert([{
      ...subscription,
      user_id: user.id
    }])
    .select('*, category:subscription_categories(*)')
    .single();

  if (error) throw error;

  // No ledger row is written here. Each renewal's expense is derived at read
  // time by deriveSubscriptionCharges() in lib/ledger.ts, so editing or
  // cancelling a subscription self-corrects retroactively.
  return data as unknown as Subscription;
}

/** Undo of a delete: the same subscription back (a new id), so its charges return to the ledger. */
export async function restoreSubscription(sub: Subscription): Promise<Subscription> {
  // Real columns only: a display row's extra keys turned this insert into a 400.
  const row = subscriptionInsertRow(sub as unknown as Record<string, unknown>);
  const { data, error } = await supabase
    .from('subscriptions')
    .insert([row as never])
    .select('*, category:subscription_categories(*)')
    .single();
  if (error) throw error;
  return data as unknown as Subscription;
}

/** Writable columns only — `category` is joined in, not stored. */
export type SubscriptionUpdate = Partial<
  Omit<Subscription, 'id' | 'user_id' | 'created_at' | 'updated_at' | 'category'>
>;

export async function updateSubscription(
  id: number,
  updates: SubscriptionUpdate
): Promise<void> {
  const { error } = await supabase
    .from('subscriptions')
    .update(updates)
    .eq('id', id);

  if (error) throw error;

  // Subscriptions no longer write ledger rows. Migration 15 dropped the
  // auto-ledger triggers; the expense for each renewal is derived at read time
  // by deriveSubscriptionCharges() in lib/ledger.ts.
}

export async function deleteSubscription(id: number): Promise<void> {
  // The BEFORE DELETE trigger that used to clean up a linked ledger row was
  // dropped in migration 15 — it caused Postgres error 27000 and blocked
  // deletion entirely. Derived charges need no cleanup.
  const { error } = await supabase
    .from('subscriptions')
    .delete()
    .eq('id', id);

  if (error) throw error;
}

// ============================================
// RENEWAL OPERATIONS
// ============================================

export async function getUpcomingRenewals(days: number = 4): Promise<UpcomingRenewal[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error('Not authenticated');

  const { data, error } = await supabase
    .rpc('get_upcoming_renewals', {
      p_user_id: user.id,
      p_days: days
    });

  if (error) throw error;
  return (data as UpcomingRenewal[]) || [];
}

export function calculateNextRenewalDate(refDate: string, billingCycle: 'monthly' | 'yearly'): string {
  // First renewal strictly after today, stepping from `refDate` itself with
  // month-end clamping (addMonthsClamped). This used setMonth(+1) on a carried
  // date, so a Jan 31 renewal overflowed to Mar 3 and stayed on the 3rd forever
  // (audit F-L04). Signature unchanged: Subscriptions and Dashboard call it on read.
  const today = dateToYMD(new Date());
  const step = billingCycle === 'monthly' ? 1 : 12;
  let n = 0;
  let next = refDate;
  while (next <= today && n < 12000) {
    n += 1;
    next = addMonthsClamped(refDate, n * step);
  }
  return next;
}

// ============================================
// SUMMARY & ANALYTICS
// ============================================

export function calculateSubscriptionSummary(subscriptions: Subscription[]): SubscriptionSummary {
  const activeSubscriptions = subscriptions.filter(s => s.status === 'active' || s.status === 'renew');
  
  const monthlyTotal = activeSubscriptions.reduce((total, sub) => {
    if (sub.billing_cycle === 'monthly') {
      return total + Number(sub.amount);
    } else {
      // Convert yearly to monthly
      return total + (Number(sub.amount) / 12);
    }
  }, 0);

  const yearlyTotal = activeSubscriptions.reduce((total, sub) => {
    if (sub.billing_cycle === 'yearly') {
      return total + Number(sub.amount);
    } else {
      // Convert monthly to yearly
      return total + (Number(sub.amount) * 12);
    }
  }, 0);

  return {
    monthlyTotal,
    yearlyTotal,
    activeCount: activeSubscriptions.length,
    upcomingRenewals: 0 // Will be populated separately
  };
}

export function formatAmount(amount: number, cycle: BillingCycle): string {
  // Uses the shared currency formatter so this respects the user's Region
  // preference, instead of hardcoding en-IN/INR as it did before.
  const formatted = formatCurrency(amount);
  return cycle === 'monthly' ? `${formatted}/month` : `${formatted}/year`;
}

export function getStatusLabel(status: string): string {
  switch (status) {
    case 'active':
      return 'Active';
    case 'renew': // legacy: means the same as Active
      return 'Active';
    case 'cancel':
      return 'Will cancel';
    case 'cancelled':
      return 'Cancelled';
    default:
      return status;
  }
}

