import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const locks = () => (globalThis as unknown as { navigator: { locks: { request: (n: string, o: unknown, cb?: unknown) => Promise<unknown> } } }).navigator.locks;

describe('the test runtime\'s Web Locks (Node 20 and 24 alike)', () => {
  it('exclusive: a second ifAvailable request gets null while the first holds it', async () => {
    let release!: () => void;
    const first = locks().request('t1', {}, () => new Promise<void>((r) => { release = r; }));
    await new Promise((r) => setTimeout(r, 0));
    const second = await locks().request('t1', { ifAvailable: true }, (l: unknown) => l);
    expect(second).toBeNull();
    release();
    await first;
    expect(await locks().request('t1', { ifAvailable: true }, (l: { name: string } | null) => l?.name)).toBe('t1');
  });
  it('steal: the holder\'s request rejects with AbortError, the stealer runs', async () => {
    const first = locks().request('t2', {}, () => new Promise(() => {}));
    const stolen = await locks().request('t2', { steal: true }, () => 'mine');
    expect(stolen).toBe('mine');
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('a plain request waits its turn', async () => {
    const order: string[] = [];
    let release!: () => void;
    const a = locks().request('t3', {}, () => new Promise<void>((r) => { release = () => { order.push('a'); r(); }; }));
    const b = locks().request('t3', {}, () => { order.push('b'); });
    await new Promise((r) => setTimeout(r, 0)); // the callback runs a tick later, as in the real API
    release();
    await Promise.all([a, b]);
    expect(order).toEqual(['a', 'b']);
  });
});

describe('with no Web Locks at all (an old browser): the passes run unlocked, never stuck on busy', () => {
  it('the update pass runs to done', async () => {
    const nav = (globalThis as unknown as { navigator?: Record<string, unknown> }).navigator!;
    const saved = Object.getOwnPropertyDescriptor(nav, 'locks');
    delete nav.locks;
    try {
      const { createUpdater } = await import('@/lib/media-update');
      const row = { id: 1, type: 'Manhwa', status: 'Reading', link_status: 'linked', source: 'anilist', source_id: '1', last_known_latest_chapter: 1, last_known_latest_season: null, last_known_latest_episode: null, latest_checked_at: null, release_date: null };
      const u = createUpdater({
        loadRows: async () => [row], loadRowsById: async () => [row],
        fetchDetail: async () => ({ source: 'anilist', latest_chapter: 2 }) as never,
        writeRow: async () => true, sleep: async () => {}, now: () => 0,
        isHidden: () => false, isOffline: () => false, userSearching: () => false,
      }, { paceMs: 0 });
      expect((await u.run()).state).toBe('done');
    } finally {
      if (saved) Object.defineProperty(nav, 'locks', saved);
    }
  });
});
