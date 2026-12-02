import { describe, it, expect, vi } from 'vitest';

// History rows for a status change (migration 33). Its own file: the "not
// pasted yet" memory is module state.
type Row = Record<string, unknown>;
const inserts: Row[][] = [];
let answer: { error: { code: string; message: string } | null } = { error: null };
const fake = {
  from: () => ({ insert: (rows: Row[]) => { inserts.push(rows); return Promise.resolve(answer); } }),
  auth: { getSession: async () => ({ data: { session: { user: { id: 'u' } } } }) },
};
vi.mock('@/integrations/supabase/client', () => ({ supabase: fake }));
const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
const { appendStatusLog, logStatusChange } = await import('../media-progress-write');

describe('status History rows (migration 33)', () => {
  it('after the paste: one status row with both statuses and the kind', async () => {
    await logStatusChange(7, 'Plan to Watch', 'Completed', 'log');
    expect(inserts.at(-1)).toEqual([{ user_id: 'u', media_id: 7, field: 'status', from_status: 'Plan to Watch', to_status: 'Completed', kind: 'log' }]);
  });

  it('nothing to log when nothing changed', async () => {
    const n = inserts.length;
    await appendStatusLog({ id: 7, user_id: 'u' }, 'Completed', 'Completed', 'log');
    expect(inserts).toHaveLength(n);
  });

  it('before the paste: the refused insert is silent, and it stops trying for the session', async () => {
    answer = { error: { code: '23514', message: 'violates check constraint' } };
    const n = inserts.length;
    await logStatusChange(7, 'Plan to Watch', 'Completed', 'log');
    await logStatusChange(8, 'Plan to Watch', 'Completed', 'log');
    expect(inserts).toHaveLength(n + 1);
    expect(warn).not.toHaveBeenCalled();
  });
});
