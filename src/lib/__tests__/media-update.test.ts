import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} })); // the pass gets injected deps only

const {
  checksFor, dueForUpdate, latestAired, nextReleaseDate, planUpdate, groupUpdates, createUpdater, UPDATE_MAX_AGE_MS,
  aheadOfLatest, shouldCheckAfterWrite, shouldCheckOnOpen, AHEAD_RECHECK_MS, LOG_AHEAD_MIN_MS, checkAfterWrite, checkOnOpen, SLOW_RECHECK_MS, takeBatch,
} = await import('../media-update');
type UpdateRow = import('../media-update').UpdateRow;
type UpdateDetail = import('../media-update').UpdateDetail;
type UpdateDeps = import('../media-update').UpdateDeps;
type UpdateFeedRow = import('../media-update').UpdateFeedRow;

const NOW = '2026-09-29T12:00:00.000Z';
const NOW_MS = Date.parse(NOW);

let nextId = 1;
const row = (over: Partial<UpdateRow> = {}): UpdateRow => ({
  id: nextId++, type: 'Manhwa', status: 'Reading', link_status: 'linked', source: 'anilist', source_id: '1',
  last_known_latest_chapter: null, last_known_latest_season: null, last_known_latest_episode: null,
  latest_checked_at: null, release_date: null, ...over,
});
const detail = (over: Partial<UpdateDetail> = {}): UpdateDetail => ({
  source: 'anilist', source_id: '1', title: '[audit] X', alt_titles: [], cover: null, year: 2020, authors: [],
  format: null, medium: 'comic', country: 'KR', status: 'ongoing', chapters: null, episodes: null,
  latest_chapter: null, score: null, url: null, description: null, banner: null, genres: [], total_seasons: null,
  seasons: null, episodes_detail: null, cast_members: null, runtime: null, next_airing: null, alt_ids: {},
  fetched_at: NOW, ...over,
} as UpdateDetail);
const ep = (season: number, number: number, air_date: string | null) =>
  ({ season, number, name: '', air_date, runtime: null, overview: null });

describe('dueForUpdate (throttle + scope)', () => {
  it('linked, Watching/Reading, reading or watch types, not checked in 6 h; stalest first', () => {
    const fresh = row({ latest_checked_at: new Date(NOW_MS - 60_000).toISOString() });
    const stale = row({ latest_checked_at: new Date(NOW_MS - UPDATE_MAX_AGE_MS - 1).toISOString() });
    const never = row();
    const out = dueForUpdate([
      fresh, stale, never,
      ...[row({ status: 'Completed' }), row({ status: 'Dropped' }), row({ status: 'On Hold' }), row({ status: 'Plan to Read' }),
        row({ type: 'Movie', status: 'Watching' })].map((r) => ({ ...r, latest_checked_at: stale.latest_checked_at })),
      row({ link_status: 'unlinked' }), row({ source_id: null }),
    ], NOW_MS);
    // A never-checked linked row gets its first look whatever its status (Approve links without details).
    expect(out.map((r) => r.id)).toEqual([never.id, stale.id]);
    const firstLooks = dueForUpdate([row({ status: 'Completed' }), row({ status: 'Plan to Read' }), row({ type: 'Movie', status: 'Completed' })], NOW_MS);
    expect(firstLooks).toHaveLength(3);
    // Checked before it was (re)linked → a first look again; checked after → not.
    const relinked = row({ status: 'Completed', latest_checked_at: new Date(NOW_MS - 120_000).toISOString(), linked_at: new Date(NOW_MS - 60_000).toISOString() });
    const looked = row({ status: 'Completed', latest_checked_at: new Date(NOW_MS - 60_000).toISOString(), linked_at: new Date(NOW_MS - 120_000).toISOString() });
    expect(dueForUpdate([relinked, looked], NOW_MS).map((r) => r.id)).toEqual([relinked.id]);
    expect(dueForUpdate([fresh, stale], NOW_MS, { force: true }).map((r) => r.id)).toEqual([stale.id, fresh.id]);
    // A linked novel is count-less: never checked, not even a first look.
    expect(dueForUpdate([row({ type: 'Novel' }), row({ type: 'Novel', status: 'Completed' })], NOW_MS, { force: true })).toEqual([]);
  });
});

describe('latestAired / nextReleaseDate', () => {
  it("prefers the edge's last_aired; else the highest aired episode; AniList never answers", () => {
    expect(latestAired(detail({ source: 'tmdb', last_aired: { season: 3, episode: 4, air_date: '2026-09-20' } }), new Date(NOW))).toEqual({ season: 3, episode: 4, air_date: '2026-09-20' });
    const tvmaze = detail({ source: 'tvmaze', episodes_detail: [ep(1, 10, '2026-01-01'), ep(2, 2, '2026-09-20'), ep(2, 3, '2026-10-05'), ep(0, 1, '2026-01-01')] as never });
    expect(latestAired(tvmaze, new Date(NOW))).toEqual({ season: 2, episode: 2, air_date: '2026-09-20' });
    expect(latestAired(detail({ source: 'anilist', episodes_detail: [ep(1, 5, '2026-01-01')] as never }), new Date(NOW))).toBeNull();
  });

  it('release_date: next_airing (ISO or date), else the soonest future episode; null when all aired; undefined when unknown', () => {
    expect(nextReleaseDate(detail({ next_airing: { episode: 6, airs_at: '2026-10-02' } }), new Date(NOW))).toBe('2026-10-02');
    expect(nextReleaseDate(detail({ next_airing: { episode: 6, airs_at: '2026-10-02T15:00:00Z' } }), new Date(NOW))).toMatch(/^2026-10-0[23]$/);
    expect(nextReleaseDate(detail({ episodes_detail: [ep(1, 1, '2026-01-01'), ep(1, 3, '2026-10-20'), ep(1, 2, '2026-10-06')] as never }), new Date(NOW))).toBe('2026-10-06');
    expect(nextReleaseDate(detail({ episodes_detail: [ep(1, 1, '2026-01-01')] as never }), new Date(NOW))).toBeNull();
    expect(nextReleaseDate(detail(), new Date(NOW))).toBeUndefined();
  });
});

describe('planUpdate (grow-only, never lower, baseline without a stamp)', () => {
  it('reading: the first observation is a baseline (no latest_changed_at)', () => {
    const p = planUpdate(row(), detail({ latest_chapter: 120 }), NOW);
    expect(p.patch).toEqual({ latest_checked_at: NOW, last_known_latest_chapter: 120 });
    expect(p.grew).toBe(false);
  });

  it('reading: a grow is stamped; a drop or no change writes only the check time', () => {
    expect(planUpdate(row({ last_known_latest_chapter: 120 }), detail({ latest_chapter: 124 }), NOW))
      .toMatchObject({ grew: true, patch: { last_known_latest_chapter: 124, latest_changed_at: NOW } });
    expect(planUpdate(row({ last_known_latest_chapter: 124 }), detail({ latest_chapter: 118 }), NOW).patch).toEqual({ latest_checked_at: NOW });
    expect(planUpdate(row({ last_known_latest_chapter: 124 }), detail({ latest_chapter: 124 }), NOW).patch).toEqual({ latest_checked_at: NOW });
    expect(planUpdate(row({ last_known_latest_chapter: 124 }), detail({ latest_chapter: null }), NOW).patch).toEqual({ latest_checked_at: NOW });
  });

  it('watching: S2E1 after S1E10 is a grow; an older position is ignored; release_date follows next airing', () => {
    const r = row({ type: 'Series', status: 'Watching', source: 'tmdb', last_known_latest_season: 1, last_known_latest_episode: 10 });
    const grew = planUpdate(r, detail({ source: 'tmdb', last_aired: { season: 2, episode: 1, air_date: '2026-09-22' }, next_airing: { episode: 2, airs_at: '2026-10-06' } }), NOW);
    expect(grew).toMatchObject({ grew: true, patch: { last_known_latest_season: 2, last_known_latest_episode: 1, latest_changed_at: NOW, release_date: '2026-10-06' } });
    const older = planUpdate(r, detail({ source: 'tmdb', last_aired: { season: 1, episode: 8, air_date: null } }), NOW);
    expect(older.patch).toEqual({ latest_checked_at: NOW });
    expect(planUpdate({ ...r, release_date: '2026-10-06' }, detail({ source: 'tmdb', episodes_detail: [ep(1, 1, '2026-01-01')] as never }), NOW).patch.release_date).toBeNull(); // ended: clear
  });

  it('the CAS guard is the values it read', () => {
    const r = row({ last_known_latest_chapter: 7 });
    expect(planUpdate(r, detail({ latest_chapter: 9 }), NOW).expected).toEqual({ last_known_latest_chapter: 7, last_known_latest_season: null, last_known_latest_episode: null });
  });

  it('two passes in a row → identical rows (bar the check time)', () => {
    const r = row({ type: 'Anime', status: 'Watching', source: 'tvmaze', last_known_latest_season: 1, last_known_latest_episode: 3 });
    const d = detail({ source: 'tvmaze', last_aired: { season: 1, episode: 5, air_date: '2026-09-25' }, next_airing: { episode: 6, airs_at: '2026-10-02' } });
    const first = planUpdate(r, d, NOW);
    const applied = { ...r, ...first.patch };
    const second = planUpdate(applied, d, '2026-09-29T13:00:00.000Z');
    expect(second.patch).toEqual({ latest_checked_at: '2026-09-29T13:00:00.000Z' });
    expect(second.grew).toBe(false);
  });
});

describe('groupUpdates (the Updates tab)', () => {
  const feed = (over: Partial<UpdateFeedRow>): UpdateFeedRow => ({
    id: nextId++, title: '[audit] T', type: 'Manhwa', status: 'Reading', cover_image: undefined,
    current_chapter: 100, current_episode: undefined, current_season: undefined,
    last_known_latest_chapter: null, reader_latest_chapter: null, last_known_latest_season: null,
    last_known_latest_episode: null, latest_changed_at: NOW, ...over,
  } as UpdateFeedRow);

  it('groups by local day, newest first, with the latest and how far behind HE is', () => {
    const a = feed({ title: '[audit] Reading Ahead', last_known_latest_chapter: 125, reader_latest_chapter: 126, latest_changed_at: '2026-09-29T10:00:00.000Z' });
    const b = feed({ title: '[audit] A Show', type: 'Series', status: 'Watching', current_season: 2, current_episode: 3, current_chapter: undefined, last_known_latest_season: 2, last_known_latest_episode: 5, latest_changed_at: '2026-09-29T08:00:00.000Z' });
    const c = feed({ title: '[audit] Older', last_known_latest_chapter: 50, current_chapter: 50, latest_changed_at: '2026-09-20T08:00:00.000Z' });
    const days = groupUpdates([c, b, a]);
    expect(days.map((d) => d.entries.map((e) => e.title))).toEqual([['[audit] Reading Ahead', '[audit] A Show'], ['[audit] Older']]);
    expect(days[0].entries[0]).toMatchObject({ latest: { chapter: 126 }, behind: 26 }); // max(source, reader) − his 100
    expect(days[0].entries[1]).toMatchObject({ latest: { season: 2, episode: 5 }, behind: 2 });
    expect(days[1].entries[0].behind).toBe(0);
    expect(Object.keys(days[0].entries[0])).not.toContain('from');
  });
});

// ---- the pass, on stubs ---------------------------------------------------------
// A pass holds the shared source lock (src/test/web-locks.ts stands in for Web Locks). A test that
// stopped waiting on a fixed timer while its pass still ran (a busy machine) left the lock held, and
// every later test's run() found it busy: wait for the pass itself, then for the lock to be free.
const { SOURCE_TRAFFIC_LOCK } = await import('../media-resolve');
const lockFree = () => (navigator as Navigator & { locks: LockManager }).locks.request(SOURCE_TRAFFIC_LOCK, () => undefined);
/** Until the updater's pass has ended (done or failed) and its lock is released. */
async function idle(u: { getProgress: () => { state: string } }) {
  await vi.waitFor(() => { if (!['done', 'failed'].includes(u.getProgress().state)) throw new Error('still running'); }, { timeout: 4000, interval: 1 });
  await lockFree();
}
afterEach(async () => { await lockFree(); });

function harness(rows: UpdateRow[], over: Partial<UpdateDeps> = {}) {
  const writes: Array<{ id: number; patch: Record<string, unknown> }> = [];
  const fetched: number[] = [];
  const sleeps: number[] = [];
  let clock = NOW_MS;
  const deps: UpdateDeps = {
    loadRows: async () => rows,
    loadRowsById: async (ids) => rows.filter((r) => ids.includes(r.id)),
    fetchDetail: async (_s, id) => { fetched.push(Number(id)); clock += 400; return detail({ latest_chapter: 130 }); },
    writeRow: async (id, patch) => { writes.push({ id, patch: patch as unknown as Record<string, unknown> }); return true; },
    sleep: (ms) => { sleeps.push(ms); clock += ms; return new Promise((r) => setTimeout(r, 0)); },
    now: () => clock,
    isHidden: () => false,
    isOffline: () => false,
    userSearching: () => false,
    ...over,
  };
  return { updater: createUpdater(deps, { paceMs: 2500, pollMs: 2000 }), writes, fetched, sleeps };
}

describe('checksFor', () => {
  it('primary only without a structure; the show with one; a reading title ignores it', () => {
    expect(checksFor(row({ source: 'anilist', source_id: '1' }))).toEqual([{ source: 'anilist', id: '1' }]);
    const anime = row({ type: 'Anime', source: 'anilist', source_id: '1', structure_source: 'tvmaze', structure_id: '5', latest_checked_at: '2026-01-01T00:00:00Z' });
    expect(checksFor(anime)).toEqual([{ source: 'tvmaze', id: '5' }]);
    expect(checksFor({ ...anime, latest_checked_at: null })).toEqual([{ source: 'anilist', id: '1' }, { source: 'tvmaze', id: '5' }]);
    expect(checksFor(row({ type: 'Manhwa', source: 'anilist', source_id: '1', structure_source: 'tmdb', structure_id: '5', latest_checked_at: '2026-01-01T00:00:00Z' }))).toEqual([{ source: 'anilist', id: '1' }]);
  });
  it('a TMDB show answer moves an anime\'s latest aired (AniList never could)', () => {
    const r = row({ type: 'Anime', status: 'Watching', source: 'anilist', structure_source: 'tmdb', structure_id: '9', last_known_latest_season: 1, last_known_latest_episode: 12 });
    const p = planUpdate(r, detail({ source: 'tmdb' as never, last_aired: { season: 2, episode: 3, air_date: '2026-11-20' } }), NOW);
    expect(p.patch).toMatchObject({ last_known_latest_season: 2, last_known_latest_episode: 3 });
    expect(p.grew).toBe(true);
  });
});

describe('createUpdater', () => {
  it('checks only due rows, by id, paced; counts grows', async () => {
    const due = row({ source_id: '11', last_known_latest_chapter: 120 });
    const baseline = row({ source_id: '12' });
    const fresh = row({ source_id: '13', latest_checked_at: NOW });
    const h = harness([due, baseline, fresh]);
    const p = await h.updater.run();
    expect(h.fetched.sort()).toEqual([11, 12]);
    expect(h.sleeps).toEqual([2100, 2100]);
    expect(p).toMatchObject({ state: 'done', done: 2, total: 2, grew: 1, failed: 0 });
    expect(h.writes.find((w) => w.id === due.id)!.patch).toMatchObject({ last_known_latest_chapter: 130, latest_changed_at: expect.any(String) });
    expect(h.writes.find((w) => w.id === baseline.id)!.patch).not.toHaveProperty('latest_changed_at');
  });

  it('force checks everything in scope (pull-to-refresh)', async () => {
    const h = harness([row({ latest_checked_at: NOW }), row({ latest_checked_at: NOW })]);
    expect((await h.updater.run({ force: true })).done).toBe(2);
  });

  it('a source that fails leaves the row alone and counts it', async () => {
    const h = harness([row()], { fetchDetail: async () => null });
    expect(await h.updater.run()).toMatchObject({ state: 'done', failed: 1, done: 1 });
    expect(h.writes).toEqual([]);
  });

  it('a CAS miss (changed meanwhile) is not counted as a grow', async () => {
    const h = harness([row({ last_known_latest_chapter: 120 })], { writeRow: async () => false });
    expect((await h.updater.run()).grew).toBe(0);
  });

  it('waits while hidden, then continues', async () => {
    let polls = 0;
    const h = harness([row()], { isHidden: () => polls++ < 2 });
    const seen: string[] = [];
    h.updater.subscribe((p) => seen.push(`${p.state}:${p.waitingFor ?? ''}`));
    await h.updater.run();
    expect(seen).toContain('waiting:hidden');
    expect(h.fetched).toHaveLength(1);
  });

  it('waits while he is typing a search, then continues (he never waits for it)', async () => {
    let polls = 0;
    const h = harness([row(), row()], { userSearching: () => polls++ < 3 });
    const seen: string[] = [];
    h.updater.subscribe((p) => seen.push(`${p.state}:${p.waitingFor ?? ''}`));
    await h.updater.run();
    expect(seen).toContain('waiting:search');
    expect(h.fetched).toHaveLength(2);
  });

  it('a structured title is checked against its show, not its primary (first look: both, primary first)', async () => {
    const seen: string[] = [];
    const st = row({ type: 'Anime', status: 'Watching', source: 'anilist', source_id: '77', structure_source: 'tmdb', structure_id: '900', latest_checked_at: '2026-01-01T00:00:00Z' });
    const h = harness([st], { fetchDetail: async (s, id) => { seen.push(`${s}:${id}`); return detail({ source: s as never }); } });
    await h.updater.run();
    expect(seen).toEqual(['tmdb:900']);
    const fresh = row({ type: 'Anime', status: 'Watching', source: 'anilist', source_id: '77', structure_source: 'tmdb', structure_id: '900', latest_checked_at: null });
    seen.length = 0;
    await harness([fresh], { fetchDetail: async (s, id) => { seen.push(`${s}:${id}`); return detail({ source: s as never }); } }).updater.run();
    expect(seen).toEqual(['anilist:77', 'tmdb:900']);
  });

  it('a load failure fails plainly', async () => {
    const h = harness([], { loadRows: async () => { throw new Error('boom'); } });
    const p = await h.updater.run();
    expect(p.state).toBe('failed');
    expect(p.message).toMatch(/Nothing was changed/);
  });

  it('busy when the source lock is held (the resolver is linking)', async () => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { onLine: true, locks: { request: async (_n: string, _o: unknown, cb: (l: unknown) => Promise<void>) => cb(null) } },
    });
    try {
      const h = harness([row()]);
      const p = await h.updater.run();
      expect(p.state).toBe('busy');
      expect(h.fetched).toEqual([]);
    } finally {
      // Put back exactly what was there (Node 20 has no navigator of its own: delete ours).
      if (desc) Object.defineProperty(globalThis, 'navigator', desc); else delete (globalThis as { navigator?: unknown }).navigator;
    }
  });
});

// ---- item 2: log-ahead -----------------------------------------------------------
const ago = (ms: number) => new Date(NOW_MS - ms).toISOString();

describe('aheadOfLatest', () => {
  it('reading: a chapter past the latest out; unknown latest is never ahead', () => {
    const r = row({ last_known_latest_chapter: 531 });
    expect(aheadOfLatest(r, { current_chapter: 532 })).toBe(true);
    expect(aheadOfLatest(r, { current_chapter: 531 })).toBe(false);
    expect(aheadOfLatest(row(), { current_chapter: 9999 })).toBe(false);
  });
  it('watching: a later season, or a later episode in the latest season', () => {
    const r = row({ type: 'Series', status: 'Watching', last_known_latest_season: 2, last_known_latest_episode: 12 });
    expect(aheadOfLatest(r, { current_season: 3, current_episode: 1 })).toBe(true);
    expect(aheadOfLatest(r, { current_season: 3, current_episode: 0 })).toBe(true);
    expect(aheadOfLatest(r, { current_season: 2, current_episode: 13 })).toBe(true);
    expect(aheadOfLatest(r, { current_season: 2, current_episode: 12 })).toBe(false);
    expect(aheadOfLatest(r, { current_season: 1, current_episode: 40 })).toBe(false);
  });
  it('a one-shot is never ahead', () => {
    expect(aheadOfLatest(row({ type: 'Movie', last_known_latest_chapter: 1 }), { current_chapter: 5 })).toBe(false);
  });
  it('a source that lists the show as ONE season (S1 · E111) against five 26-episode parts: S2 · E8 is episode 34, not ahead', async () => {
    const { absoluteEpisode } = await import('@/lib/show-parts');
    const parts = [1, 2, 3, 4, 5].map((n) => ({ key: `tmdb:s${n}`, order: n, source: 'tmdb', source_id: '1', title: `Season ${n}`, year: 2020 + n, episodes: 26, format: 'TV', status: 'finished', cover: null, url: null }));
    const abs = (s: number, e: number) => absoluteEpisode(parts, s, e);
    const r = row({ type: 'Anime', status: 'Watching', last_known_latest_season: 1, last_known_latest_episode: 111 });
    expect(aheadOfLatest(r, { current_season: 2, current_episode: 8 })).toBe(true); // without the parts: the old false claim
    expect(aheadOfLatest(r, { current_season: 2, current_episode: 8 }, abs)).toBe(false); // 34 vs 111
    expect(aheadOfLatest(r, { current_season: 5, current_episode: 7 }, abs)).toBe(false); // 111 vs 111: caught up, not ahead
    expect(aheadOfLatest(r, { current_season: 5, current_episode: 8 }, abs)).toBe(true); // 112 > 111: really ahead
    // Same numbering on both sides: the same answer as before.
    const same = row({ type: 'Anime', status: 'Watching', last_known_latest_season: 2, last_known_latest_episode: 12 });
    expect(aheadOfLatest(same, { current_season: 2, current_episode: 13 }, abs)).toBe(true);
    expect(aheadOfLatest(same, { current_season: 2, current_episode: 12 }, abs)).toBe(false);
    // A count it doesn't know: falls back to the season-then-episode rule.
    const unknown = (s: number, e: number) => absoluteEpisode(parts.map((p) => (p.order === 1 ? { ...p, episodes: null } : p)), s, e);
    expect(aheadOfLatest(r, { current_season: 2, current_episode: 8 }, unknown)).toBe(true);
  });
});

describe('shouldCheckAfterWrite / shouldCheckOnOpen', () => {
  const base = row({ last_known_latest_chapter: 100, latest_checked_at: ago(LOG_AHEAD_MIN_MS + 1) });
  it('a write past the latest checks now, once per 10 minutes', () => {
    expect(shouldCheckAfterWrite(base, { current_chapter: 101 }, NOW_MS)).toBe(true);
    expect(shouldCheckAfterWrite(base, { current_chapter: 100 }, NOW_MS)).toBe(false);
    expect(shouldCheckAfterWrite({ ...base, latest_checked_at: ago(60_000) }, { current_chapter: 101 }, NOW_MS)).toBe(false);
  });
  it('an unlinked title never asks a source', () => {
    expect(shouldCheckAfterWrite({ ...base, link_status: 'unlinked' }, { current_chapter: 101 }, NOW_MS)).toBe(false);
    expect(shouldCheckOnOpen({ ...base, link_status: 'unlinked', latest_checked_at: null }, NOW_MS)).toBe(false);
  });
  it('opening a title checks it when the last check is older than 6 h (or never)', () => {
    expect(shouldCheckOnOpen({ ...base, latest_checked_at: ago(UPDATE_MAX_AGE_MS + 1) }, NOW_MS)).toBe(true);
    expect(shouldCheckOnOpen({ ...base, latest_checked_at: null }, NOW_MS)).toBe(true);
    expect(shouldCheckOnOpen({ ...base, latest_checked_at: ago(60_000) }, NOW_MS)).toBe(false);
  });
});

describe('dueForUpdate: titles he is ahead of', () => {
  it('are due hourly whatever the status (not Dropped), ahead of the stale in-progress ones', () => {
    const stale = row({ latest_checked_at: ago(UPDATE_MAX_AGE_MS * 3) });
    const ahead = row({ status: 'Completed', last_known_latest_chapter: 50, current_chapter: 52, latest_checked_at: ago(AHEAD_RECHECK_MS + 1) });
    const aheadRecent = row({ last_known_latest_chapter: 50, current_chapter: 52, latest_checked_at: ago(60_000) });
    const dropped = row({ status: 'Dropped', last_known_latest_chapter: 50, current_chapter: 52, latest_checked_at: ago(AHEAD_RECHECK_MS * 5) });
    expect(dueForUpdate([stale, ahead, aheadRecent, dropped], NOW_MS).map((r) => r.id)).toEqual([ahead.id, stale.id]);
  });
});

describe('checkSoon', () => {
  it('a title queued while idle is checked at once, alone, and stops', async () => {
    const a = row({ source_id: '21', latest_checked_at: NOW });
    const b = row({ source_id: '22' }); // due, but checkSoon runs only what it was given
    const h = harness([a, b]);
    const states: string[] = [];
    h.updater.subscribe((p) => states.push(`${p.state}:${p.current ?? ''}`));
    h.updater.checkSoon([a.id]);
    await idle(h.updater);
    expect(h.fetched).toEqual([21]);
    expect(states).toContain(`running:${a.id}`);
    expect(h.updater.getProgress()).toMatchObject({ state: 'done', urgent: [], current: null });
  });

  it('a running pass takes the queued title next, and does not check it twice', async () => {
    const rows = [row({ source_id: '31' }), row({ source_id: '32' }), row({ source_id: '33' })];
    const h = harness(rows);
    let queued = false;
    const updater = h.updater;
    updater.subscribe((p) => {
      if (!queued && p.current === rows[0].id) { queued = true; updater.checkSoon([rows[2].id]); }
    });
    await updater.run();
    expect(h.fetched).toEqual([31, 33, 32]);
  });

  it('an unlinked or missing id is skipped quietly', async () => {
    const r = row({ source_id: '41', link_status: 'unlinked' });
    const h = harness([r]);
    h.updater.checkSoon([r.id, 99999]);
    await idle(h.updater);
    expect(h.fetched).toEqual([]);
    expect(h.updater.getProgress().state).toBe('done');
  });

  it('waits for his search like the pass does', async () => {
    let polls = 0;
    const r = row({ source_id: '51' });
    const h = harness([r], { userSearching: () => polls++ < 2 });
    const seen: string[] = [];
    h.updater.subscribe((p) => seen.push(`${p.state}:${p.waitingFor ?? ''}`));
    h.updater.checkSoon([r.id]);
    await idle(h.updater);
    expect(seen).toContain('waiting:search');
    expect(h.fetched).toEqual([51]);
  });
});

describe('checkAfterWrite / checkOnOpen (the triggers the page calls)', () => {
  it('queue the title only when it should be checked', () => {
    const queued: number[][] = [];
    const u = { checkSoon: (ids: number[]) => { queued.push(ids); } };
    const held = { id: 7, type: 'Manhwa', link_status: 'linked', source: 'anilist', source_id: '1', last_known_latest_chapter: 100, latest_checked_at: ago(LOG_AHEAD_MIN_MS * 2) };
    expect(checkAfterWrite(held, { current_chapter: 101 }, u, NOW_MS)).toBe(true);
    expect(checkAfterWrite(held, { current_chapter: 99 }, u, NOW_MS)).toBe(false);
    expect(checkOnOpen(held, u, NOW_MS)).toBe(false); // checked 20 minutes ago
    expect(checkOnOpen({ ...held, latest_checked_at: null }, u, NOW_MS)).toBe(true);
    expect(checkOnOpen({ id: 8, type: 'Manhwa' }, u, NOW_MS)).toBe(false); // unlinked (columns missing)
    expect(queued).toEqual([[7], [7]]);
  });
});

// ---- item 3: finished shows get a slow recheck --------------------------------------
describe('dueForUpdate: the weekly look', () => {
  it('Completed, On Hold and Plan to … are checked weekly, behind what he follows; Dropped never', () => {
    const week = ago(SLOW_RECHECK_MS + 1);
    const following = row({ latest_checked_at: ago(UPDATE_MAX_AGE_MS + 1) });
    const done = row({ type: 'Series', status: 'Completed', latest_checked_at: ago(SLOW_RECHECK_MS * 3) });
    const hold = row({ status: 'On Hold', latest_checked_at: week });
    const plan = row({ status: 'Plan to Read', latest_checked_at: week });
    const dropped = row({ status: 'Dropped', latest_checked_at: ago(SLOW_RECHECK_MS * 9) });
    const recent = row({ status: 'Completed', latest_checked_at: ago(SLOW_RECHECK_MS - 60_000) });
    const movie = row({ type: 'Movie', status: 'Completed', latest_checked_at: week });
    const out = dueForUpdate([plan, dropped, recent, movie, hold, done, following], NOW_MS);
    expect(out.map((r) => r.id)).toEqual([following.id, done.id, hold.id, plan.id]);
  });
  it('force (pull-to-refresh) never hurries the weekly look', () => {
    const done = row({ status: 'Completed', latest_checked_at: ago(UPDATE_MAX_AGE_MS * 2) });
    expect(dueForUpdate([done], NOW_MS, { force: true })).toEqual([]);
  });
  it('a finished show gaining a season is a grow (new season), and its status is never written', () => {
    const r = row({ type: 'Series', status: 'Completed', last_known_latest_season: 3, last_known_latest_episode: 10 });
    const p = planUpdate(r, detail({ source: 'tmdb' as never, last_aired: { season: 4, episode: 1, air_date: '2026-09-28' } }), NOW);
    expect(p.grew).toBe(true);
    expect(p.patch).toMatchObject({ last_known_latest_season: 4, last_known_latest_episode: 1, latest_changed_at: NOW });
    expect(Object.keys(p.patch)).not.toContain('status');
  });
});

// ---- item 4: batch when the edge has it -------------------------------------------
describe('takeBatch', () => {
  const checked = ago(UPDATE_MAX_AGE_MS + 1);
  it('takes consecutive routine rows, stops at a first look, skips seen ones', () => {
    const a = row({ latest_checked_at: checked }), b = row({ latest_checked_at: checked });
    const first = row(), c = row({ latest_checked_at: checked });
    expect(takeBatch([a, b, first, c], 0)).toEqual({ group: [a, b], next: 2 });
    expect(takeBatch([a, b, c], 0, (r) => r.id === b.id).group).toEqual([a, c]);
    expect(takeBatch([first, a], 0).group).toEqual([]);
  });
  it('at most 50 checks and 20 MangaUpdates a call', () => {
    const many = Array.from({ length: 60 }, () => row({ type: 'Anime', status: 'Watching', latest_checked_at: checked }));
    expect(takeBatch(many, 0).group).toHaveLength(50);
    const mu = Array.from({ length: 30 }, () => row({ source: 'mangaupdates', latest_checked_at: checked }));
    const out = takeBatch(mu, 0);
    expect(out).toMatchObject({ next: 20 });
    expect(out.group).toHaveLength(20);
  });
  it('AniList comics count with MangaUpdates (≤ 20); AniList anime up to 50; TMDB / TVmaze ≤ 20', () => {
    const comics = Array.from({ length: 30 }, () => row({ type: 'Manhwa', source: 'anilist', latest_checked_at: checked }));
    expect(takeBatch(comics, 0).group).toHaveLength(20);
    const anime = Array.from({ length: 60 }, () => row({ type: 'Anime', status: 'Watching', source: 'anilist', latest_checked_at: checked }));
    expect(takeBatch(anime, 0).group).toHaveLength(50);
    const shows = Array.from({ length: 30 }, () => row({ type: 'Series', status: 'Watching', source: 'tmdb', latest_checked_at: checked }));
    expect(takeBatch(shows, 0).group).toHaveLength(20);
    const mixed = [...Array.from({ length: 15 }, () => row({ type: 'Manhwa', source: 'anilist', latest_checked_at: checked })),
      ...Array.from({ length: 10 }, () => row({ source: 'mangaupdates', latest_checked_at: checked }))];
    expect(takeBatch(mixed, 0).group).toHaveLength(20);
  });
});

describe('createUpdater with detail_batch', () => {
  const checked = ago(UPDATE_MAX_AGE_MS + 1);
  it('routine rechecks go in one call; first looks stay one by one; answers line up', async () => {
    const first = row({ source_id: '1' });
    const a = row({ source_id: '2', last_known_latest_chapter: 100, latest_checked_at: checked });
    const b = row({ source_id: '3', last_known_latest_chapter: 100, latest_checked_at: checked });
    const gone = row({ source_id: '4', last_known_latest_chapter: 100, latest_checked_at: checked });
    const calls: string[][] = [];
    const h = harness([first, a, b, gone], {
      fetchDetailBatch: async (items) => {
        calls.push(items.map((it) => it.id));
        return items.map((it) => it.id === '4'
          ? { state: 'not_found' as const, detail: null }
          : { state: 'ok' as const, detail: detail({ latest_chapter: Number(it.id) + 100 }) });
      },
    });
    const p = await h.updater.run();
    expect(h.fetched).toEqual([1]); // the first look, singly
    expect(calls).toEqual([['2', '3', '4']]);
    expect(p).toMatchObject({ done: 4, grew: 2, failed: 1 });
    expect(h.writes.find((w) => w.id === a.id)!.patch).toMatchObject({ last_known_latest_chapter: 102 });
    expect(h.writes.find((w) => w.id === b.id)!.patch).toMatchObject({ last_known_latest_chapter: 103 });
    expect(h.writes.find((w) => w.id === gone.id)).toBeUndefined();
  });

  it('an edge without detail_batch: one try, then one by one for the session', async () => {
    const rows = [1, 2, 3].map((n) => row({ source_id: String(n), latest_checked_at: checked }));
    let batchCalls = 0;
    const h = harness(rows, { fetchDetailBatch: async () => { batchCalls++; return 'unsupported' as const; } });
    expect(await h.updater.run()).toMatchObject({ done: 3, failed: 0 });
    expect(batchCalls).toBe(1);
    expect(h.fetched).toEqual([1, 2, 3]);
    await h.updater.run({ force: true });
    expect(batchCalls).toBe(1);
  });

  it('a batch call that fails is checked one by one this time, and batched again next time', async () => {
    const rows = [1, 2].map((n) => row({ source_id: String(n), latest_checked_at: checked }));
    let batchCalls = 0;
    const h = harness(rows, { fetchDetailBatch: async () => { batchCalls++; return null; } });
    await h.updater.run();
    expect(h.fetched).toEqual([1, 2]);
    await h.updater.run({ force: true });
    expect(batchCalls).toBe(2);
  });

  it('a structured title reads its show\'s answer (the last of its checks)', async () => {
    const st = row({ type: 'Anime', status: 'Watching', source: 'anilist', source_id: '7', structure_source: 'tmdb', structure_id: '70', last_known_latest_season: 1, last_known_latest_episode: 12, latest_checked_at: checked });
    const other = row({ source_id: '8', last_known_latest_chapter: 10, latest_checked_at: checked });
    const h = harness([st, other], {
      fetchDetailBatch: async (items) => items.map((it) => ({ state: 'ok' as const, detail: it.source === 'tmdb'
        ? detail({ source: 'tmdb' as never, last_aired: { season: 2, episode: 1, air_date: '2026-09-20' } })
        : detail({ latest_chapter: 11 }) })),
    });
    await h.updater.run();
    expect(h.writes.find((w) => w.id === st.id)!.patch).toMatchObject({ last_known_latest_season: 2, last_known_latest_episode: 1 });
  });
});

describe('parts_stale', () => {
  it('a batched anime whose parts need a walk gets one action=detail at the end of the pass', async () => {
    const checked = ago(UPDATE_MAX_AGE_MS + 1);
    const a = row({ type: 'Anime', status: 'Watching', source: 'anilist', source_id: '61', latest_checked_at: checked });
    const b = row({ type: 'Anime', status: 'Watching', source: 'anilist', source_id: '62', latest_checked_at: checked });
    const h = harness([a, b], {
      fetchDetailBatch: async (items) => items.map((it) => ({ state: 'ok' as const, detail: detail(), ...(it.id === '62' ? { parts_stale: true } : {}) })),
    });
    const p = await h.updater.run();
    expect(h.fetched).toEqual([62]);
    expect(p).toMatchObject({ state: 'done', done: 2 });
  });
});

describe('walkPartsSoon (a show opened without its parts)', () => {
  it('fetches the AniList entry\'s full detail at once, even for a structured show; then stops', async () => {
    const fetched: string[] = [];
    const st = row({ type: 'Anime', status: 'Watching', source: 'anilist', source_id: '71', structure_source: 'tmdb', structure_id: '700', latest_checked_at: NOW });
    const tv = row({ type: 'Series', status: 'Watching', source: 'tvmaze', source_id: '9', structure_source: 'tmdb', structure_id: '800', latest_checked_at: NOW });
    const h = harness([st, tv], { fetchDetail: async (s, id) => { fetched.push(`${s}:${id}`); return detail(); } });
    h.updater.walkPartsSoon([st.id, tv.id]);
    await idle(h.updater);
    expect(fetched).toEqual(['anilist:71', 'tmdb:800']);
    expect(h.writes).toEqual([]); // a parts walk writes no latest: the edge stores the parts
    expect(h.updater.getProgress()).toMatchObject({ state: 'done', urgent: [] });
    // Both walks ENDED (the sheet stops its spinner even if the source's list stays incomplete).
    expect([...(h.updater.getProgress().walked ?? [])].sort()).toEqual([st.id, tv.id].sort());
  });

  it('a title that can\'t be walked (no longer linked) still ends: never a spinner with nothing behind it', async () => {
    const r = row({ type: 'Anime', status: 'Watching', source: null as never, source_id: null as never, link_status: 'unlinked' as never, latest_checked_at: NOW });
    const h = harness([r], { fetchDetail: async () => detail() });
    h.updater.walkPartsSoon([r.id]);
    await idle(h.updater);
    expect(h.updater.getProgress()).toMatchObject({ urgent: [], walked: [r.id] });
    h.updater.walkPartsSoon([r.id]); // asking again: in flight again until it ends
    expect(h.updater.getProgress().walked).toEqual([]);
  });
});

describe('a walk that ended is not rerun on every open', () => {
  it('asked again within the tier: no new call (it ends at once); "Check for more parts" (force) walks again', async () => {
    let calls = 0;
    const r = row({ type: 'Anime', status: 'Watching', source: 'anilist', source_id: '73', latest_checked_at: NOW });
    const h = harness([r], { fetchDetail: async () => { calls += 1; return detail(); } });
    h.updater.walkPartsSoon([r.id]);
    await idle(h.updater);
    expect(calls).toBe(1);
    h.updater.walkPartsSoon([r.id]); // he reopened the title
    await idle(h.updater);
    expect(calls).toBe(1);
    expect(h.updater.getProgress().walked).toEqual([r.id]);
    h.updater.walkPartsSoon([r.id], { force: true });
    await idle(h.updater);
    expect(calls).toBe(2);
  });
});

describe('a failed parts walk is reported once, never retried in a loop', () => {
  it('the source refuses: one call, the title is flagged walkFailed; asking again clears it and tries once more', async () => {
    let calls = 0;
    let answer: UpdateDetail | null = null;
    const r = row({ type: 'Donghua', status: 'Watching', source: 'anilist', source_id: '72', latest_checked_at: NOW });
    const h = harness([r], { fetchDetail: async () => { calls += 1; return answer; } });
    h.updater.walkPartsSoon([r.id]);
    await idle(h.updater);
    expect(calls).toBe(1);
    expect(h.updater.getProgress()).toMatchObject({ state: 'done', walkFailed: [r.id] });
    await idle(h.updater);
    expect(calls).toBe(1); // nothing re-queues it by itself
    answer = detail();
    h.updater.walkPartsSoon([r.id]); // Retry on tap
    await idle(h.updater);
    expect(calls).toBe(2);
    expect(h.updater.getProgress().walkFailed).toEqual([]);
  });
});
