import { describe, expect, it } from 'vitest';
import { createStatusWriter, type StatusNotice } from '@/hooks/media/status-writer';

function harness(update: (id: number, from: string, to: string) => Promise<boolean>, offline = true) {
  const shown = new Map<number, string>([[1, 'Watching']]);
  const notices: StatusNotice[] = [];
  const w = createStatusWriter({ update, patch: (id, s) => shown.set(id, s), notify: (n) => notices.push(n), isOffline: () => offline });
  return { w, shown, notices };
}

describe('status changes: rollback, Retry, Undo', () => {
  it('History (migration 33): a saved change logs once, its Undo logs as undo; a failed or changed one logs nothing', async () => {
    const logged: unknown[] = [];
    let mode: 'ok' | 'throw' | 'changed' = 'ok';
    const notices: StatusNotice[] = [];
    const w = createStatusWriter({
      update: async () => { if (mode === 'throw') throw new TypeError('Failed to fetch'); return mode === 'ok'; },
      patch: () => {}, notify: (n) => notices.push(n), isOffline: () => false,
      log: (...a) => { logged.push(a); },
    });
    await w.write(1, 'Plan to Watch', 'Completed');
    await (notices[0] as Extract<StatusNotice, { kind: 'saved' }>).undo();
    expect(logged).toEqual([[1, 'Plan to Watch', 'Completed', 'log'], [1, 'Completed', 'Plan to Watch', 'undo']]);
    mode = 'throw'; await w.write(1, 'Plan to Watch', 'Completed');
    mode = 'changed'; await w.write(1, 'Plan to Watch', 'Completed');
    expect(logged).toHaveLength(2);
  });

  it('offline: rolls back at once and offers Retry; Retry online saves', async () => {
    let fail = true;
    const h = harness(async () => { if (fail) throw new TypeError('Failed to fetch'); return true; });
    expect(await h.w.write(1, 'Watching', 'Completed')).toBe(false);
    expect(h.shown.get(1)).toBe('Watching');
    const n = h.notices[0] as Extract<StatusNotice, { kind: 'failed' }>;
    expect(n).toMatchObject({ kind: 'failed', text: 'Couldn’t save · you’re offline' });
    fail = false;
    expect(await n.retry()).toBe(true);
    expect(h.shown.get(1)).toBe('Completed');
    expect(h.notices.at(-1)).toMatchObject({ kind: 'saved', from: 'Watching', to: 'Completed' });
  });
  it('changed on another device: rolled back, told, never overwritten', async () => {
    const h = harness(async () => false);
    expect(await h.w.write(1, 'Watching', 'Dropped')).toBe(false);
    expect(h.shown.get(1)).toBe('Watching');
    expect(h.notices).toEqual([{ kind: 'changed' }]);
  });
  it('Undo goes back, guarded on the new status, with no second Undo toast', async () => {
    const calls: Array<[string, string]> = [];
    const h = harness(async (_i, from, to) => { calls.push([from, to]); return true; }, false);
    await h.w.write(1, 'Watching', 'On Hold');
    const saved = h.notices[0] as Extract<StatusNotice, { kind: 'saved' }>;
    await saved.undo();
    expect(calls).toEqual([['Watching', 'On Hold'], ['On Hold', 'Watching']]);
    expect(h.shown.get(1)).toBe('Watching');
    expect(h.notices).toHaveLength(1);
  });
});
