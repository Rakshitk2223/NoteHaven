import { describe, it, expect, vi } from 'vitest';
import type { Candidate, SearchResult, TrackerType } from '@/lib/media-sources';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} })); // the engine gets injected deps only

const {
  classify, pendingRows, orderQueue, tally, findDuplicates, createResolver,
} = await import('../media-resolve');
type ResolveRow = import('../media-resolve').ResolveRow;
type ProposalRow = import('../media-resolve').ProposalRow;
type ResolverDeps = import('../media-resolve').ResolverDeps;
type ResolverProgress = import('../media-resolve').ResolverProgress;

// ---- builders (all "[audit]" / invented) ----------------------------------------
const cand = (title: string, over: Partial<Candidate> = {}): Candidate => ({
  source: 'anilist', source_id: String(Math.abs(hash(title + (over.source ?? '')))), title, alt_titles: [], cover: null,
  year: 2020, authors: [], format: 'Manhwa', medium: 'comic', country: 'KR', status: 'ongoing', chapters: null,
  episodes: null, latest_chapter: 150, score: 8, url: null, fit: 'exact', ...over,
});
function hash(s: string) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return h; }
const ok = (candidates: Candidate[], sources: SearchResult['sources'] = [{ source: 'anilist', state: 'ok', count: candidates.length }]): SearchResult => ({ candidates, sources });

let nextId = 1;
const row = (title: string, over: Partial<ResolveRow> = {}): ResolveRow => ({
  id: nextId++, title, type: 'Manhwa' as TrackerType, current_chapter: 10, current_episode: null,
  link_status: 'unlinked', updated_at: '2026-09-01T00:00:00.000Z', last_activity_at: '2026-09-01T00:00:00.000Z', ...over,
});
const proposal = (r: ResolveRow, over: Partial<ProposalRow> = {}): ProposalRow => ({
  media_id: r.id, input_title: r.title, input_type: r.type, input_progress: 10, band: 'auto', candidates: [],
  sources: [], resolved_at: '2026-09-02T00:00:00.000Z', decision: null, decided_at: null, ...over,
});

// ---------------------------------------------------------------------------------
describe('classify (the dry run\'s rules, via pickLink)', () => {
  it('a unique confident match → auto', () => {
    const r = row('[audit] Lightning Cat');
    const out = classify(r, ok([cand('[audit] Lightning Cat'), cand('[audit] Something Else Entirely')]));
    expect(out.band).toBe('auto');
    expect(out.candidates[0].title).toBe('[audit] Lightning Cat');
    expect(out.candidates[0].match).toBeGreaterThanOrEqual(0.9);
  });

  it('the same work on two sources is NOT a rival, and is stored once', () => {
    const r = row('[audit] Lightning Cat');
    const out = classify(r, ok([cand('[audit] Lightning Cat'), cand('[audit] Lightning Cat', { source: 'mangaupdates', source_id: '77' })]));
    expect(out.band).toBe('auto');
    expect(out.candidates.filter((c) => c.title === '[audit] Lightning Cat')).toHaveLength(1);
  });

  it('two DIFFERENT works with the same title on one source → review (a near tie)', () => {
    const r = row('[audit] Twin Title');
    const out = classify(r, ok([cand('[audit] Twin Title', { source_id: '1' }), cand('[audit] Twin Title', { source_id: '2', year: 2012 })]));
    expect(out.band).toBe('review');
    expect(out.candidates).toHaveLength(2);
  });

  it('0.6–0.9 → review; below → none; nothing found → none', () => {
    expect(classify(row("[audit] Frieren"), ok([cand("[audit] Frieren: Beyond Journey's End")])).band).toBe('review');
    expect(classify(row('[audit] Solo Leveling'), ok([cand('[audit] Completely Different Book')])).band).toBe('none');
    expect(classify(row('[audit] Nothing'), ok([], [{ source: 'anilist', state: 'empty', count: 0 }])).band).toBe('none');
  });

  it('a failed source never turns into "not found": → error (retried)', () => {
    const failed = ok([], [{ source: 'anilist', state: 'error', count: 0 }, { source: 'mangaupdates', state: 'empty', count: 0 }]);
    expect(classify(row('[audit] Outage'), failed).band).toBe('error');
    expect(classify(row('[audit] Outage'), ok([], [{ source: 'anilist', state: 'unavailable', count: 0 }])).band).toBe('error');
    // …but a confident answer from the working sources still stands.
    const partial = ok([cand('[audit] Outage')], [{ source: 'anilist', state: 'ok', count: 1 }, { source: 'mangadex', state: 'error', count: 0 }]);
    expect(classify(row('[audit] Outage'), partial).band).toBe('auto');
  });

  it('keeps at most 3 distinct works, best first', () => {
    const cs = ['A', 'B', 'C', 'D'].map((x, i) => cand(`[audit] Lightning Cat ${x}`, { source_id: String(i + 10), year: 2000 + i * 5 }));
    const out = classify(row('[audit] Lightning Cat'), ok(cs));
    expect(out.candidates).toHaveLength(3);
    expect(out.candidates.map((c) => c.match)).toEqual([...out.candidates.map((c) => c.match)].sort((a, b) => b - a));
  });
});

describe('pendingRows (idempotent re-runs)', () => {
  const a = row('[audit] Never Proposed');
  const b = row('[audit] Already Proposed');
  const c = row('[audit] Linked', { link_status: 'linked' });
  const d = row('[audit] Renamed Later');
  const e = row('[audit] Errored');
  const f = row('[audit] He Skipped It');
  const g = row('[audit] Read A Chapter Since', { updated_at: '2026-09-20T00:00:00.000Z' });
  const props = [
    proposal(b), proposal(d, { input_title: '[audit] Old Name' }), proposal(e, { band: 'error' }),
    proposal(f, { decision: 'skipped', band: 'review' }), proposal(g), proposal(c),
  ];
  const pending = pendingRows([a, b, c, d, e, f, g], props).map((r) => r.title);

  it('includes: no proposal, a renamed/retyped row, an error', () => {
    expect(pending).toEqual(expect.arrayContaining(['[audit] Never Proposed', '[audit] Renamed Later', '[audit] Errored']));
  });
  it('excludes: linked, a current proposal, a decided one, and a mere progress change', () => {
    for (const t of ['[audit] Linked', '[audit] Already Proposed', '[audit] He Skipped It', '[audit] Read A Chapter Since']) expect(pending).not.toContain(t);
  });
  it('a retyped row is re-proposed', () => {
    const r = row('[audit] Retyped', { type: 'Manga' });
    expect(pendingRows([r], [proposal(r, { input_type: 'Manhwa' })])).toHaveLength(1);
  });
});

describe('orderQueue', () => {
  it('watch types and unmapped reading rows first, mapped reading rows next, errors last; recent first within', () => {
    const mapped = row('[audit] Mapped Manhwa', { last_activity_at: '2026-09-28T00:00:00.000Z' });
    const unmappedOld = row('[audit] Unmapped Old', { last_activity_at: '2026-01-01T00:00:00.000Z' });
    const anime = row('[audit] An Anime', { type: 'Anime', last_activity_at: '2026-06-01T00:00:00.000Z' });
    const errored = row('[audit] Errored Before', { last_activity_at: '2026-09-29T00:00:00.000Z' });
    const out = orderQueue([mapped, errored, unmappedOld, anime], new Set([mapped.id]), [proposal(errored, { band: 'error' })]);
    expect(out.map((r) => r.title)).toEqual(['[audit] An Anime', '[audit] Unmapped Old', '[audit] Mapped Manhwa', '[audit] Errored Before']);
  });
});

describe('tally + findDuplicates', () => {
  it('counts unlinked rows only, and stale proposals as not done', () => {
    const r1 = row('[audit] T1'); const r2 = row('[audit] T2'); const r3 = row('[audit] T3'); const r4 = row('[audit] T4');
    const r5 = row('[audit] T5', { link_status: 'linked' }); const r6 = row('[audit] T6');
    const t = tally([r1, r2, r3, r4, r5, r6], [
      proposal(r1, { band: 'auto' }), proposal(r2, { band: 'review' }), proposal(r3, { band: 'none', resolved_at: '2026-12-03T00:00:00Z' }),
      proposal(r4, { band: 'error' }), proposal(r6, { input_title: '[audit] stale' }),
    ]);
    expect(t).toEqual({ done: 4, total: 5, auto: 1, review: 1, unlinked: 1, errors: 1 });
  });

  it('groups rows whose best candidate is the same work', () => {
    const r1 = row('[audit] Dup A'); const r2 = row('[audit] Dup B'); const r3 = row('[audit] Single');
    const same = { ...cand('[audit] Dup'), source_id: '555', match: 0.95 };
    const dups = findDuplicates([
      proposal(r1, { candidates: [same] }), proposal(r2, { band: 'review', candidates: [same] }),
      proposal(r3, { candidates: [{ ...cand('[audit] Single'), match: 1 }] }),
    ]);
    expect([...dups.entries()]).toEqual([['anilist:555', [r1.id, r2.id]]]);
  });
});

// ---------------------------------------------------------------------------------
// The engine, on stubs
// ---------------------------------------------------------------------------------

function harness(rows: ResolveRow[], over: Partial<ResolverDeps> = {}, existing: ProposalRow[] = []) {
  const saved: ProposalRow[] = [...existing];
  const searched: string[] = [];
  const sleeps: number[] = [];
  let clock = 1_790_000_000_000;
  const deps: ResolverDeps = {
    search: async (q) => { searched.push(q); clock += 300; return ok([cand(q)]); },
    loadRows: async () => rows,
    loadProposals: async () => saved.map((p) => ({ ...p })),
    loadMappedIds: async () => new Set(),
    saveProposal: async (p) => { const i = saved.findIndex((x) => x.media_id === p.media_id); if (i >= 0) saved[i] = p; else saved.push(p); },
    sleep: (ms) => { sleeps.push(ms); clock += ms; return new Promise((r) => setTimeout(r, 0)); }, // a real macrotask: lets tests act
    now: () => clock,
    isHidden: () => false,
    isOffline: () => false,
    userSearching: () => false,
    ...over,
  };
  const states: ResolverProgress[] = [];
  const resolver = createResolver(deps, { paceMs: 2500, backoffMs: 60_000, pollMs: 2000 });
  resolver.subscribe((p) => states.push(p));
  return { resolver, saved, searched, sleeps, states };
}

describe('createResolver', () => {
  it('proposes every unlinked row once, paced ≥ 2.5 s start to start, and never touches anything else', async () => {
    const rows = [row('[audit] One'), row('[audit] Two'), row('[audit] Three'), row('[audit] Linked', { link_status: 'linked' })];
    const h = harness(rows);
    await h.resolver.start();
    expect(h.searched).toEqual(expect.arrayContaining(['[audit] One', '[audit] Two', '[audit] Three']));
    expect(h.searched).toHaveLength(3);
    expect(h.saved.every((p) => p.band === 'auto' && p.decision === null && p.candidates.length === 1)).toBe(true);
    expect(h.sleeps).toEqual([2200, 2200, 2200]); // 2500 minus the 300 ms each search took
    expect(h.resolver.getProgress()).toMatchObject({ state: 'done', done: 3, total: 3, auto: 3 });
  });

  it('resumes from the server: a second run with the saved proposals searches nothing', async () => {
    const rows = [row('[audit] A'), row('[audit] B')];
    const first = harness(rows);
    await first.resolver.start();
    const second = harness(rows, {}, first.saved);
    await second.resolver.start();
    expect(second.searched).toEqual([]);
    expect(second.resolver.getProgress()).toMatchObject({ state: 'done', done: 2, total: 2 });
  });

  it('pause stops before the next title; resume continues', async () => {
    const rows = [row('[audit] P1'), row('[audit] P2'), row('[audit] P3')];
    const ref: { h?: ReturnType<typeof harness> } = {}; // the stub needs the harness it's passed into
    const h = harness(rows, {
      saveProposal: async (p) => { ref.h!.saved.push(p); if (ref.h!.saved.length === 1) ref.h!.resolver.pause(); },
    });
    ref.h = h;
    const run = h.resolver.start();
    await vi.waitFor(() => expect(h.resolver.getProgress().state).toBe('paused'));
    await new Promise((r) => setTimeout(r, 20));
    expect(h.searched).toHaveLength(1); // nothing searched while paused
    h.resolver.resume();
    await run;
    expect(h.searched).toHaveLength(3);
    expect(h.resolver.getProgress().state).toBe('done');
  });

  it('cancel stops for good (saved proposals stay)', async () => {
    const rows = [row('[audit] C1'), row('[audit] C2'), row('[audit] C3')];
    const ref: { h?: ReturnType<typeof harness> } = {};
    const h = harness(rows, { saveProposal: async (p) => { ref.h!.saved.push(p); ref.h!.resolver.cancel(); } });
    ref.h = h;
    await h.resolver.start();
    expect(h.saved).toHaveLength(1);
    expect(h.resolver.getProgress().state).toBe('cancelled');
  });

  it('a rate limit waits 60 s; a failed title is retried once at the end', async () => {
    const r1 = row('[audit] Flaky'); const r2 = row('[audit] Fine');
    let calls = 0;
    const h = harness([r1, r2], {
      search: async (q) => {
        if (q === '[audit] Flaky' && calls++ === 0) return ok([], [{ source: 'anilist', state: 'rate_limited', count: 0 }]);
        return ok([cand(q)]);
      },
    });
    await h.resolver.start();
    expect(h.sleeps).toContain(60_000);
    expect(h.states.some((s) => s.waitingFor === 'rate_limited')).toBe(true);
    expect(h.saved.find((p) => p.media_id === r1.id)?.band).toBe('auto'); // the retry succeeded
    expect(h.resolver.getProgress()).toMatchObject({ state: 'done', errors: 0, auto: 2 });
  });

  it('waits while the tab is hidden or offline, without searching', async () => {
    let polls = 0;
    const h = harness([row('[audit] Hidden')], { isHidden: () => polls++ < 2 });
    await h.resolver.start();
    expect(h.states.some((s) => s.state === 'waiting' && s.waitingFor === 'hidden')).toBe(true);
    expect(h.searched).toHaveLength(1);
    const off = harness([row('[audit] Offline')], { isOffline: (() => { let n = 0; return () => n++ < 1; })() });
    await off.resolver.start();
    expect(off.states.some((s) => s.waitingFor === 'offline')).toBe(true);
  });

  it('hidden for 15 s, it lets go (a visible tab carries on); started again, it continues where it stopped', async () => {
    let hidden = true;
    const rows = [row('[audit] Left'), row('[audit] Right')];
    const h = harness(rows, { isHidden: () => hidden });
    await h.resolver.start(); // hidden from the start: 2 s polls until 15 s, then hand off
    expect(h.searched).toHaveLength(0);
    expect(h.resolver.isRunning()).toBe(false);
    expect(h.resolver.getProgress()).toMatchObject({ state: 'waiting', waitingFor: 'hidden' });
    hidden = false;
    await h.resolver.start();
    expect(h.searched).toHaveLength(2);
    expect(h.resolver.getProgress().state).toBe('done');
  });

  it('batches: 25 titles take 3 calls of ≤ 10, paced per call; every title gets its proposal', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => row(`[audit] B${i}`));
    const batches: number[] = [];
    const h = harness(rows, {
      searchBatch: async (items) => { batches.push(items.length); return items.map((it) => ok([cand(it.q)])); },
    });
    await h.resolver.start();
    expect(batches).toEqual([10, 10, 5]);
    expect(h.searched).toHaveLength(0);
    expect(h.saved).toHaveLength(25);
    expect(h.saved.every((p) => p.band === 'auto')).toBe(true);
    expect(h.sleeps).toEqual([2500, 2500, 2500]);
  });

  it('an edge without batch search (null) falls back to one title per call, nothing lost', async () => {
    const rows = Array.from({ length: 4 }, (_, i) => row(`[audit] F${i}`));
    let tried = 0;
    const h = harness(rows, { searchBatch: async () => { tried += 1; return null; } });
    await h.resolver.start();
    expect(tried).toBe(1);
    expect(h.searched).toHaveLength(4);
    expect(h.saved).toHaveLength(4);
  });

  it('a rate-limited batch backs off 60 s', async () => {
    const h = harness([row('[audit] R1'), row('[audit] R2')], {
      searchBatch: async (items) => items.map(() => ok([], [{ source: 'anilist', state: 'rate_limited', count: 0 }])),
    });
    await h.resolver.start();
    expect(h.sleeps).toContain(60_000);
  });

  it('a save that fails (migration 29 missing) fails loudly, with no title in the message', async () => {
    const h = harness([row('[audit] Secret Title')], {
      saveProposal: async () => { throw { code: 'PGRST205', message: 'no table' }; },
    });
    await h.resolver.start();
    const p = h.resolver.getProgress();
    expect(p.state).toBe('failed');
    expect(p.message).toMatch(/migration 29/);
    expect(p.message).not.toMatch(/Secret/);
  });

  it('a search that throws becomes an error proposal (retried), never a crash', async () => {
    const h = harness([row('[audit] Throws')], { search: async () => { throw new Error('network'); } });
    await h.resolver.start();
    expect(h.saved[0].band).toBe('error');
    expect(h.resolver.getProgress()).toMatchObject({ state: 'done', errors: 1 });
  });

  it('single-flight: when another tab holds the lock, this one does not run', async () => {
    const nav = globalThis.navigator as Navigator & { locks?: unknown };
    const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { ...nav, onLine: true, locks: { request: async (_n: string, _o: unknown, cb: (l: unknown) => Promise<void>) => cb(null) } },
    });
    try {
      const h = harness([row('[audit] Locked')]);
      await h.resolver.start();
      expect(h.searched).toEqual([]);
      expect(h.resolver.getProgress()).toMatchObject({ state: 'idle', runningElsewhere: true });
    } finally {
      // Put back exactly what was there (Node 20 has no navigator of its own: delete ours).
      if (desc) Object.defineProperty(globalThis, 'navigator', desc); else delete (globalThis as { navigator?: unknown }).navigator;
    }
  });
});

// ---- anime via find: one row per show, linked to the part that matches his season --------
describe('anime titles propose the SHOW, linked to his season\'s part', () => {
  const part = (id: string, order: number, title: string, format = 'TV') => ({ key: `anilist:${id}`, order, source: 'anilist', source_id: id, title, year: 2020 + order, episodes: 12, format, status: 'finished', cover: `art-${id}`, url: null });
  // Seasons with their own names: a title search for the show's name only matches season 1's entry.
  const show = cand('[audit] Sky Academy', {
    source: 'anilist', source_id: '501', format: 'TV', medium: 'anime', country: 'JP', episodes: 12,
    parts: [part('501', 1, '[audit] Sky Academy'), part('502', 2, '[audit] Second Year: Wind Trials'), part('509', 3, '[audit] Festival Night', 'SPECIAL'), part('503', 4, '[audit] The Sunken Archive')],
    structure: { source: 'tmdb', source_id: '9000' },
  } as Partial<Candidate>);

  it('one find call per anime; the proposal links season 3\'s entry and keeps the show\'s name and structure', async () => {
    const r = row('[audit] Sky Academy', { type: 'Anime' as TrackerType, current_chapter: null, current_episode: 5, current_season: 3 });
    const comic = row('[audit] A Comic');
    const shows: string[] = [];
    const batched: string[][] = [];
    const h = harness([r, comic], {
      searchShows: async (q) => { shows.push(q); return ok([show], [{ source: 'anilist', state: 'ok', count: 1 }]); },
      searchBatch: async (items) => { batched.push(items.map((i) => i.q)); return items.map(() => ok([cand('[audit] A Comic')])); },
    });
    await h.resolver.start();
    expect(shows).toEqual(['[audit] Sky Academy']);
    expect(batched).toEqual([['[audit] A Comic']]); // anime never rides the batch
    const p = h.saved.find((x) => x.media_id === r.id)!;
    expect(p.candidates[0]).toMatchObject({
      title: '[audit] Sky Academy', source: 'anilist', source_id: '503', cover: 'art-503',
      part_key: 'anilist:503', part_title: '[audit] The Sunken Archive', structure: { source: 'tmdb', source_id: '9000' },
    });
  });

  it('no find on this edge: the anime title is searched the old way', async () => {
    const r = row('[audit] Sky Academy', { type: 'Anime' as TrackerType, current_episode: 1, current_season: 1 });
    const searched: string[] = [];
    const h = harness([r], {
      searchShows: async () => null,
      search: async (q) => { searched.push(q); return ok([cand('[audit] Sky Academy', { medium: 'anime', format: 'TV' })]); },
    });
    await h.resolver.start();
    expect(searched).toEqual(['[audit] Sky Academy']);
  });
});

describe('close matches (the edge\'s relaxed search)', () => {
  it('a confident-looking close match is never auto: it waits for his pick', () => {
    const r = row('[audit] Lightning Cat');
    const exact = classify(r, ok([cand('[audit] Lightning Cat')]));
    expect(exact.band).toBe('auto');
    const close = classify(r, ok([{ ...cand('[audit] Lightning Cat'), close: true } as Candidate]));
    expect(close.band).toBe('review');
  });
});

describe('a "nothing found" from before the typo-tolerant search is asked again once', async () => {
  const { isCurrent, SEARCH_REVISED_AT } = await import('@/lib/media-resolve');
  const row = { title: '[audit] T', type: 'Anime' } as never;
  const p = (over: Record<string, unknown>) => ({ input_title: '[audit] T', input_type: 'Anime', band: 'none', decision: null, ...over }) as never;
  it('old none → re-asked; new none, answered none, or an old auto → kept', () => {
    expect(isCurrent(p({ resolved_at: '2026-10-02T00:00:00Z' }), row)).toBe(false);
    expect(isCurrent(p({ resolved_at: SEARCH_REVISED_AT.replace('17:30', '18:30') }), row)).toBe(true);
    expect(isCurrent(p({ resolved_at: '2026-10-02T00:00:00Z', decision: 'skipped' }), row)).toBe(true);
    expect(isCurrent(p({ resolved_at: '2026-10-02T00:00:00Z', band: 'auto' }), row)).toBe(true);
  });
});

describe('a near miss is his pick, never "nothing found"', async () => {
  const { classify } = await import('@/lib/media-resolve');
  const c = (title: string, over: Record<string, unknown> = {}) => ({
    source: 'anilist', source_id: title, title, alt_titles: [], cover: null, year: 2020, authors: [], format: 'TV', medium: 'anime',
    country: 'JP', status: 'completed', chapters: null, episodes: 12, latest_chapter: null, score: 7, url: null, fit: 'exact', ...over,
  }) as never;
  const res = (cands: unknown[]) => ({ candidates: cands, sources: [{ source: 'anilist', state: 'ok', count: cands.length }] }) as never;
  const row = (title: string) => ({ title, type: 'Anime', current_chapter: null, current_episode: 3 }) as never;
  it('a letter off, or all his words inside a longer title → review; an unrelated title stays none', () => {
    expect(classify(row('[audit] Glepnir'), res([c('[audit] Gleipnir')])).band).toBe('review');
    expect(classify(row('[audit] Nagatoro'), res([c("[audit] Don't Toy With Me, Miss Nagatoro")])).band).toBe('review');
    expect(classify(row('[audit] Ember Pact'), res([c('[audit] Glass Orchard')])).band).toBe('none');
  });
  it('the edge\'s close match (typo pass) → review even when its words differ', () => {
    expect(classify(row('[audit] Skeleton Soldier Elsewhere'), res([c('[audit] Bone Knight Abroad', { close: true })])).band).toBe('review');
  });
});
