import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { deriveSubscriptionCharges, type SubscriptionLike } from '../ledger';

const asOf = new Date(2026, 11, 19); // 19 Dec 2026, local
const sub = (over: Partial<SubscriptionLike>): SubscriptionLike => ({
  id: 1, name: 'Stream', amount: 500, billing_cycle: 'monthly', start_date: '2026-09-05', end_date: null, ...over,
});
const dates = (s: SubscriptionLike) => deriveSubscriptionCharges([s], asOf).map((c) => c.date);

describe('deriveSubscriptionCharges · cancelled subscriptions', () => {
  it('an active sub is charged every cycle up to today', () => {
    expect(dates(sub({ status: 'active' }))).toEqual(['2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05']);
  });

  it('a cancelled sub keeps the charges before its cancel date and none after', () => {
    // Cancelled (last saved) on 20 Nov: Sep, Oct and Nov were paid; Dec never comes.
    const s = sub({ status: 'cancel', updated_at: '2026-11-20T10:00:00+05:30' });
    expect(dates(s)).toEqual(['2026-09-05', '2026-10-05', '2026-11-05']);
  });

  it('an end date set on a cancelled sub is the cancel date', () => {
    const s = sub({ status: 'cancelled', end_date: '2026-10-10', updated_at: '2026-12-01T00:00:00Z' });
    expect(dates(s)).toEqual(['2026-09-05', '2026-10-05']);
  });

  it('a charge on the cancel day itself still counts', () => {
    const s = sub({ status: 'cancel', updated_at: '2026-11-05T18:00:00+05:30' });
    expect(dates(s)).toEqual(['2026-09-05', '2026-10-05', '2026-11-05']);
  });

  it('falls back to created_at, and a paused sub behaves the same', () => {
    const s = sub({ status: 'paused', updated_at: null, created_at: '2026-10-01T09:00:00+05:30' });
    expect(dates(s)).toEqual(['2026-09-05']);
  });

  it('cancelling never removes money already spent: total before and after cancel agree up to the cancel date', () => {
    const active = deriveSubscriptionCharges([sub({ status: 'active' })], new Date(2026, 10, 20));
    const cancelled = deriveSubscriptionCharges([sub({ status: 'cancel', updated_at: '2026-11-20T10:00:00+05:30' })], asOf);
    expect(cancelled.reduce((t, c) => t + c.amount, 0)).toBe(active.reduce((t, c) => t + c.amount, 0));
  });
});
