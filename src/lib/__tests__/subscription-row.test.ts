import { describe, expect, it } from 'vitest';
import { SUBSCRIPTION_COLUMNS, subscriptionInsertRow } from '@/lib/subscription-row';

const stored = {
  id: 42, user_id: 'u1', name: 'Netflix', amount: 649, billing_cycle: 'monthly', category_id: 3,
  start_date: '2025-01-22', end_date: null, next_renewal_date: '2026-11-22', status: 'active', notes: null,
  ledger_category_id: null, ledger_entry_id: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
};

describe('subscriptionInsertRow', () => {
  it('keeps every stored column except id, unchanged', () => {
    const row = subscriptionInsertRow(stored);
    const { id: _id, ...rest } = stored;
    expect(row).toEqual(rest);
    expect(Object.keys(row).sort()).toEqual([...SUBSCRIPTION_COLUMNS].sort());
  });

  it('drops display-only keys that would fail the insert', () => {
    const display = { ...stored, category: { id: 3, name: 'Streaming' }, ended: false, stopping: false };
    const row = subscriptionInsertRow(display);
    expect(row).not.toHaveProperty('category');
    expect(row).not.toHaveProperty('ended');
    expect(row).not.toHaveProperty('stopping');
    expect(row).not.toHaveProperty('id');
  });

  it('does not invent columns the row lacks', () => {
    expect(subscriptionInsertRow({ name: 'x' })).toEqual({ name: 'x' });
  });
});
