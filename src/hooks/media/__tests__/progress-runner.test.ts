import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
const { createProgressRunner, failedText } = await import('@/hooks/media/progress-runner');
const { nextProgress } = await import('@/lib/media-progress');
type RunnerNotice = import('@/hooks/media/progress-runner').RunnerNotice;
type Pos = { current_season: number | null; current_episode: number | null; current_chapter: number | null };

function harness(write: (base: Pos) => Promise<unknown>, offline = false) {
  const shown = new Map<number, Partial<Pos>>();
  const notices: RunnerNotice[] = [];
  const r = createProgressRunner({
    write: async (_i, base, plan) => {
      await write(base);
      const p = plan(base);
      const after = { ...base, ...p.patch };
      return { result: { field: p.field, from: base[p.field], to: after[p.field] ?? 0, before: base, after, clamped: false, rolledOver: false }, wrote: true, confirmed: after };
    },
    patch: (id, p) => shown.set(id, { ...(shown.get(id) ?? {}), ...p }),
    invalidate: () => {}, cancel: () => {}, setBusy: () => {},
    notify: (n) => notices.push(n),
    isOffline: () => offline,
  });
  return { r, shown, notices };
}
const item = { id: 1, user_id: 'u', current_season: null, current_episode: null, current_chapter: 7 };
const step = (delta: number) => (base: Pos) => { const n = nextProgress(base, 'current_chapter', { delta }, {}); return { patch: n.patch, field: 'current_chapter' as const, clamped: n.clamped, rolledOver: n.rolledOver }; };
const setTo = (to: number) => () => ({ patch: { current_chapter: to }, field: 'current_chapter' as const, clamped: false, rolledOver: false });
const offlineErr = () => Promise.reject(new TypeError('Failed to fetch'));

describe('a failed write rolls back at once (J04)', () => {
  for (const [name, plan, explicit] of [['+1', step(1), false], ['−', step(-1), false], ['Caught up', setTo(12), true]] as const) {
    it(`${name}: the optimistic number goes back to 7 and he is told, with Retry`, async () => {
      const h = harness(offlineErr, true);
      const p = h.r.run(item, plan, { explicit });
      expect(h.shown.get(1)?.current_chapter).not.toBe(7); // optimistic
      expect(await p).toBeNull();
      expect(h.shown.get(1)?.current_chapter).toBe(7); // rolled back, not left at the optimistic value
      expect(h.notices).toEqual([expect.objectContaining({ kind: 'failed', offline: true })]);
    });
  }
  it('Retry runs the same change again and, online, saves it', async () => {
    let fail = true;
    const h = harness(() => (fail ? offlineErr() : Promise.resolve()), true);
    await h.r.run(item, step(1), { explicit: false });
    fail = false;
    const n = h.notices[0] as Extract<RunnerNotice, { kind: 'failed' }>;
    const res = await n.retry();
    expect(res?.after.current_chapter).toBe(8);
    expect(h.shown.get(1)?.current_chapter).toBe(8);
  });
  it('quiet writes (an import) roll back without a toast', async () => {
    const h = harness(offlineErr);
    await h.r.run(item, step(1), { explicit: false, quiet: true });
    expect(h.shown.get(1)?.current_chapter).toBe(7);
    expect(h.notices).toEqual([]);
  });
  it('plain words', () => {
    expect(failedText(true)).toBe('Couldn’t save · you’re offline');
    expect(failedText(false)).toBe('Couldn’t save · try again');
  });
});

describe('a write landing (first try or Retry) reaches every copy, the Dashboard door included', () => {
  it('the door\'s cache is among the keys refreshed after a saved write', async () => {
    const { LIST_KEYS } = await import('@/hooks/media/progress-runner');
    expect(LIST_KEYS).toContain('dashboardMediaDoor');
    const invalidated: string[] = [];
    let fail = true;
    const r = createProgressRunner({
      write: async (_i, base, plan) => {
        if (fail) throw new TypeError('Failed to fetch');
        const p = plan(base); const after = { ...base, ...p.patch };
        return { result: { field: p.field, from: base[p.field], to: after[p.field] ?? 0, before: base, after, clamped: false, rolledOver: false }, wrote: true, confirmed: after };
      },
      patch: () => {}, invalidate: (k) => invalidated.push(k), cancel: () => {}, setBusy: () => {},
      notify: (n) => { if (n.kind === 'failed') retry = n.retry; }, isOffline: () => true,
    });
    let retry: (() => Promise<unknown>) | null = null;
    await r.run(item, step(1), { explicit: false });
    invalidated.length = 0;
    fail = false;
    await retry!();
    expect(invalidated).toEqual(expect.arrayContaining(['mediaWall', 'dashboardMediaDoor']));
  });
});
