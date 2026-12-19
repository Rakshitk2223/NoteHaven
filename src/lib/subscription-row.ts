// Pure (no Supabase import): the stored columns of a subscription, for Undo of a delete.

/** Every column of `subscriptions` except `id`, which the database assigns again. */
export const SUBSCRIPTION_COLUMNS = [
  'user_id', 'name', 'amount', 'billing_cycle', 'category_id', 'start_date', 'end_date',
  'next_renewal_date', 'status', 'notes', 'ledger_category_id', 'ledger_entry_id',
  'created_at', 'updated_at',
] as const;

export type SubscriptionColumn = typeof SUBSCRIPTION_COLUMNS[number];

/**
 * The row to insert when a deleted subscription comes back: only real columns, so a
 * display copy (the joined `category`, or derived `ended` / `stopping` flags) can't
 * reach the insert and fail it, and `next_renewal_date` is the stored value, never a
 * rolled-forward one.
 */
export function subscriptionInsertRow(row: Record<string, unknown>): Partial<Record<SubscriptionColumn, unknown>> {
  const out: Partial<Record<SubscriptionColumn, unknown>> = {};
  for (const col of SUBSCRIPTION_COLUMNS) {
    if (col in row) out[col] = row[col];
  }
  return out;
}
