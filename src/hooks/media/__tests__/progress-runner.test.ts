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

describe('fast taps all count (the steppers never disable while a save is in flight)', () => {
  // A server that holds the row, applies each write as a compare-and-swap from `base`, and logs it.
  function server(start: number) {
    const db = { current_season: null, current_episode: null, current_chapter: start } as Pos;
    const log: Array<{ from: number | null; to: number | null }> = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const shown = new Map<number, Partial<Pos>>();
    const busy: boolean[] = [];
    const r = createProgressRunner({
      write: async (_i, base, plan) => {
        await gate; // the first save is still in flight while he taps
        if (base.current_chapter !== db.current_chapter) throw new Error('CAS miss');
        const p = plan(base);
        const after = { ...base, ...p.patch };
        log.push({ from: base.current_chapter, to: after.current_chapter });
        db.current_chapter = after.current_chapter;
        return { result: { field: p.field, from: base[p.field], to: after[p.field] ?? 0, before: base, after, clamped: false, rolledOver: false }, wrote: true, confirmed: { ...after } };
      },
      patch: (id, p) => shown.set(id, { ...(shown.get(id) ?? {}), ...p }),
      invalidate: () => {}, cancel: () => {}, setBusy: (_id, b) => busy.push(b),
      notify: () => {}, isOffline: () => false,
    });
    return { r, db, log, shown, busy, release: () => release() };
  }

  it('three +1 taps inside one save → +3 on the server, three History rows in order, the screen ends on 13', async () => {
    const s = server(10);
    const at = () => ({ ...item, current_chapter: (s.shown.get(1)?.current_chapter ?? 10) as number });
    // Each tap sees what the screen shows (the optimistic number from the tap before).
    const taps = [s.r.run(at(), step(1), { explicit: false })];
    expect(s.shown.get(1)?.current_chapter).toBe(11);
    taps.push(s.r.run(at(), step(1), { explicit: false }));
    expect(s.shown.get(1)?.current_chapter).toBe(12);
    taps.push(s.r.run(at(), step(1), { explicit: false }));
    expect(s.shown.get(1)?.current_chapter).toBe(13);
    s.release();
    await Promise.all(taps);
    expect(s.db.current_chapter).toBe(13);
    expect(s.log).toEqual([{ from: 10, to: 11 }, { from: 11, to: 12 }, { from: 12, to: 13 }]);
    expect(s.shown.get(1)?.current_chapter).toBe(13);
    expect(s.busy.at(-1)).toBe(false);
  });

  it('even taps that saw a stale number (before the screen repainted) each add one on the server', async () => {
    const s = server(10);
    const stale = { ...item, current_chapter: 10 };
    const taps = [1, 2, 3].map(() => s.r.run(stale, step(1), { explicit: false }));
    s.release();
    await Promise.all(taps);
    expect(s.db.current_chapter).toBe(13);
    expect(s.log.map((l) => l.to)).toEqual([11, 12, 13]);
    expect(s.shown.get(1)?.current_chapter).toBe(13); // settles on what the server holds
  });
});

describe('a failure in the middle of a burst', () => {
  it('the failed tap is rolled back and reported with Retry; the taps around it still land; Retry adds it back', async () => {
    const db = { current_season: null, current_episode: null, current_chapter: 10 } as Pos;
    let calls = 0;
    const shown = new Map<number, Partial<Pos>>();
    const notices: RunnerNotice[] = [];
    const r = createProgressRunner({
      // Like casProgressWrite for a step: on a compare-and-swap miss it re-reads and re-plans on the server's value.
      write: async (_i, _base, plan) => {
        calls += 1;
        if (calls === 2) throw new TypeError('Failed to fetch');
        const base = { ...db };
        const p = plan(base);
        const after = { ...base, ...p.patch };
        db.current_chapter = after.current_chapter;
        return { result: { field: p.field, from: base[p.field], to: after[p.field] ?? 0, before: base, after, clamped: false, rolledOver: false }, wrote: true, confirmed: { ...after } };
      },
      patch: (id, p) => shown.set(id, { ...(shown.get(id) ?? {}), ...p }),
      invalidate: () => {}, cancel: () => {}, setBusy: () => {},
      notify: (n) => notices.push(n), isOffline: () => true,
    });
    const at = () => ({ ...item, current_chapter: (shown.get(1)?.current_chapter ?? 10) as number });
    const taps = [r.run(at(), step(1), { explicit: false })];
    taps.push(r.run(at(), step(1), { explicit: false }));
    taps.push(r.run(at(), step(1), { explicit: false }));
    await Promise.all(taps);
    expect(db.current_chapter).toBe(12); // taps 1 and 3 landed; tap 2 didn't
    expect(shown.get(1)?.current_chapter).toBe(12); // the screen shows what the server holds, never 13
    expect(notices).toEqual([expect.objectContaining({ kind: 'failed', offline: true })]);
    await (notices[0] as Extract<RunnerNotice, { kind: 'failed' }>).retry();
    expect(db.current_chapter).toBe(13);
    expect(shown.get(1)?.current_chapter).toBe(13);
  });
});

describe('a typed position, then a +1 burst while it saves', () => {
  it('rides the same per-title chain: set to 10, then three steps → 13, History null→10, 10→11, 11→12, 12→13', async () => {
    const db = { current_season: null, current_episode: null, current_chapter: null } as Pos;
    const log: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const shown = new Map<number, Partial<Pos>>();
    const r = createProgressRunner({
      write: async (_i, base, plan, opts) => {
        await gate; // the typed save is still in flight while he taps
        if (base.current_chapter !== db.current_chapter) throw new Error(`CAS miss (${opts.explicit ? 'set' : 'step'})`);
        const p = plan(base);
        const after = { ...base, ...p.patch };
        log.push(`${base.current_chapter}→${after.current_chapter}`);
        db.current_chapter = after.current_chapter;
        return { result: { field: p.field, from: base[p.field], to: after[p.field] ?? 0, before: base, after, clamped: false, rolledOver: false }, wrote: true, confirmed: { ...after } };
      },
      patch: (id, p) => shown.set(id, { ...(shown.get(id) ?? {}), ...p }),
      invalidate: () => {}, cancel: () => {}, setBusy: () => {}, notify: () => {}, isOffline: () => false,
    });
    const fresh = { ...item, current_chapter: null };
    const runs = [r.run(fresh, setTo(10), { explicit: true })];
    expect(shown.get(1)?.current_chapter).toBe(10); // the typed number shows at once
    const at = () => ({ ...item, current_chapter: (shown.get(1)?.current_chapter ?? null) as number });
    for (let k = 0; k < 3; k++) runs.push(r.run(at(), step(1), { explicit: false }));
    release();
    await Promise.all(runs);
    expect(db.current_chapter).toBe(13);
    expect(log).toEqual(['null→10', '10→11', '11→12', '12→13']);
    expect(shown.get(1)?.current_chapter).toBe(13);
  });
});
