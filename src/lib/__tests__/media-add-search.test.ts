import { afterEach, describe, expect, it } from 'vitest';
import { createAddSearch, enterAction, mergeWorks, matchLibrary, type LibraryEntry, type SearchScope } from '@/lib/media-add-search';
import type { Candidate, LegOutcome, MediaSource, SearchLeg, TypelessSearchAdapter } from '@/lib/media-sources';
import { setCustomTypes } from '@/lib/media-types';

// ---- a hand-driven adapter and clock ----------------------------------------
const SOURCES: Record<SearchLeg, MediaSource[]> = {
  comic: ['anilist', 'mangaupdates', 'mangadex'],
  anime: ['anilist', 'tmdb'],
  tv: ['tmdb', 'tvmaze'],
  film: ['tmdb'],
  novel: ['anilist', 'mangaupdates'],
};
type Call = { q: string; leg: SearchLeg; signal: AbortSignal; answer: (o: LegOutcome) => void };

function harness(opts: { library?: LibraryEntry[]; scope?: SearchScope; peek?: TypelessSearchAdapter['peek'] } = {}) {
  const calls: Call[] = [];
  let searches = 0;
  const timers: Array<{ fn: () => void; cancelled: boolean }> = [];
  let holds = 0;
  const adapter: TypelessSearchAdapter = {
    sourcesOf: (leg) => SOURCES[leg],
    peek: opts.peek,
    search: (q, legs, { signal, onLeg }) => new Promise<void>((done) => {
      searches += 1;
      let left = legs.length;
      for (const leg of legs) {
        calls.push({ q, leg, signal, answer: (o) => { onLeg(leg, o); if (!(o.ok && o.partial) && --left === 0) done(); } });
      }
    }),
  };
  const s = createAddSearch({
    adapter,
    defaultCategory: () => 'Manhwa',
    scope: opts.scope,
    schedule: (fn) => { const t = { fn, cancelled: false }; timers.push(t); return () => { t.cancelled = true; }; },
    holdSources: () => { holds += 1; let done = false; return () => { if (!done) { done = true; holds -= 1; } }; },
  });
  if (opts.library) s.setLibrary(opts.library);
  return {
    s,
    calls,
    flush: () => { for (const t of timers.splice(0)) if (!t.cancelled) t.fn(); },
    holds: () => holds,
    searches: () => searches,
    leg: (leg: SearchLeg, q?: string) => calls.filter((c) => c.leg === leg && (q === undefined || c.q === q)).at(-1)!,
  };
}

const cand = (over: Partial<Candidate>): Omit<Candidate, 'fit'> => ({
  source: 'anilist', source_id: '1', title: 'T', alt_titles: [], cover: null, year: null, authors: [],
  format: null, medium: 'comic', country: null, status: null, chapters: null, episodes: null,
  latest_chapter: null, score: null, url: null, ...over,
});
const ok = (candidates: Array<Omit<Candidate, 'fit'>>, sources: Array<[MediaSource, 'ok' | 'empty' | 'error' | 'rate_limited' | 'unavailable']>): LegOutcome =>
  ({ ok: true, candidates, sources: sources.map(([source, state]) => ({ source, state, count: candidates.filter((c) => c.source === source).length })) });
const answerAllEmpty = (h: ReturnType<typeof harness>, q?: string) => {
  for (const leg of ['comic', 'anime', 'tv', 'film', 'novel'] as SearchLeg[]) {
    h.leg(leg, q).answer(ok([], SOURCES[leg].map((src) => [src, 'empty'])));
  }
};

afterEach(() => setCustomTypes([]));

describe('matchLibrary', () => {
  const rows = [
    { id: 1, title: 'My Solo Leveling Side', type: 'Manhwa' },
    { id: 2, title: 'Solo Leveling', type: 'Manhwa' },
    { id: 3, title: 'Sólo Leveling: Ragnarok', type: 'Manhwa' },
    { id: 4, title: 'Frieren', type: 'Anime' },
  ];
  it('starts-with first (shortest first), then contains; ignores case and accents', () => {
    expect(matchLibrary(rows, 'solo lev').map((r) => r.id)).toEqual([2, 3, 1]);
    expect(matchLibrary(rows, 'FRIE').map((r) => r.id)).toEqual([4]);
    expect(matchLibrary(rows, '  ')).toEqual([]);
    expect(matchLibrary(rows, 'l', 2)).toHaveLength(2);
  });
});

describe('createAddSearch', () => {
  it('one character: library matches and the bare row at once, no source call', () => {
    const h = harness({ library: [{ id: 9, title: 'Omniscient Reader', type: 'Manhwa' }] });
    h.s.setQuery('o');
    h.flush();
    expect(h.calls).toHaveLength(0);
    expect(h.s.getState()).toMatchObject({ phase: 'short', lanes: [], bare: { title: 'o', category: 'Manhwa' } });
    expect(h.s.getState().library.map((r) => r.id)).toEqual([9]);
    expect(h.holds()).toBe(0);
  });

  it('empty box is idle with nothing to save', () => {
    const h = harness();
    h.s.setQuery('ab'); h.s.setQuery('   ');
    expect(h.s.getState()).toMatchObject({ phase: 'idle', bare: null, lanes: [], results: [] });
  });

  it('two characters: every family is asked once, after the pause', () => {
    const h = harness();
    h.s.setQuery('so');
    expect(h.calls).toHaveLength(0);
    expect(h.s.getState().phase).toBe('searching');
    expect(h.s.getState().lanes.map((l) => l.id)).toEqual([
      'comic:anilist', 'comic:mangaupdates', 'comic:mangadex', 'anime:anilist', 'anime:tmdb', 'tv:tmdb', 'tv:tvmaze', 'film:tmdb',
      'novel:anilist', 'novel:mangaupdates',
    ]);
    expect(h.s.getState().lanes.every((l) => l.status === 'searching')).toBe(true);
    h.flush();
    expect(h.calls.map((c) => c.leg).sort()).toEqual(['anime', 'comic', 'film', 'novel', 'tv']);
  });

  it('a pause only fires for the last thing typed', () => {
    const h = harness();
    h.s.setQuery('so'); h.s.setQuery('sol'); h.s.setQuery('solo');
    h.flush();
    expect(new Set(h.calls.map((c) => c.q))).toEqual(new Set(['solo']));
    expect(h.calls).toHaveLength(5);
  });

  it('holds the sources from the first keystroke until every lane answered', () => {
    const h = harness();
    h.s.setQuery('solo');
    expect(h.holds()).toBe(1);
    h.flush();
    h.leg('comic').answer(ok([], [['anilist', 'empty'], ['mangaupdates', 'empty'], ['mangadex', 'empty']]));
    expect(h.holds()).toBe(1);
    answerAllEmpty(h);
    expect(h.s.getState().phase).toBe('settled');
    expect(h.holds()).toBe(0);
  });

  it('maps each answer to lane states and infers the category of each result', () => {
    setCustomTypes([{ name: 'Donghua', kind: 'episodes', family: 'anime', origin: ['CN'] }]);
    const h = harness();
    h.s.setQuery('solo');
    h.flush();
    h.leg('comic').answer(ok(
      [cand({ source: 'anilist', source_id: '10', format: 'Manhwa', country: 'KR' }), cand({ source: 'mangadex', source_id: 'x', medium: 'novel', format: 'Novel' })],
      [['anilist', 'ok'], ['mangaupdates', 'rate_limited'], ['mangadex', 'ok']],
    ));
    h.leg('anime').answer(ok([cand({ source: 'anilist', source_id: '20', medium: 'anime', format: 'ONA', country: 'CN' })], [['anilist', 'ok'], ['tmdb', 'error']]));
    h.leg('tv').answer({ ok: false, reason: 'timeout' });
    h.leg('film').answer({ ok: false, reason: 'rate_limited', retryAfterMs: 9000 });
    h.leg('novel').answer(ok([], [['anilist', 'empty'], ['mangaupdates', 'empty']]));
    const st = h.s.getState();
    const lane = (id: string) => st.lanes.find((l) => l.id === id)!;
    expect(lane('comic:anilist')).toMatchObject({ status: 'found', count: 1 });
    expect(lane('comic:mangaupdates').status).toBe('busy');
    expect(lane('anime:tmdb').status).toBe('down');
    expect(lane('tv:tmdb')).toMatchObject({ status: 'timeout', failure: 'timeout' });
    expect(lane('film:tmdb')).toMatchObject({ status: 'busy', retryAfterMs: 9000 });
    expect(st.results.map((r) => [r.source_id, r.category, r.fit])).toEqual([
      ['10', 'Manhwa', 'exact'],
      ['x', 'Novel', 'exact'], // a novel that strays into the comic leg lands in Novel, labelled as one
      ['20', 'Donghua', 'exact'],
    ]);
    expect(st).toMatchObject({ phase: 'settled', canRetry: true });
  });

  it('an early (partial) answer paints the sources that are in; the rest keep searching until the complete one', () => {
    const h = harness();
    h.s.setQuery('solo'); h.flush();
    const comic = h.leg('comic');
    comic.answer({ ...(ok([cand({ source: 'mangaupdates', source_id: 'm1' })], [['mangaupdates', 'ok'], ['mangadex', 'empty']]) as Extract<LegOutcome, { ok: true }>), partial: true });
    let st = h.s.getState();
    const lane = (id: string) => h.s.getState().lanes.find((l) => l.id === id)!;
    expect(lane('comic:anilist').status).toBe('searching');
    expect(lane('comic:mangaupdates')).toMatchObject({ status: 'found', count: 1 });
    expect(lane('comic:mangadex').status).toBe('nothing');
    expect(st.results.map((r) => r.source_id)).toEqual(['m1']);
    expect(st.phase).toBe('searching');
    expect(h.holds()).toBe(1);
    // The complete answer for the same call still lands (the partial didn't close the leg).
    comic.answer(ok([cand({ source: 'anilist', source_id: 'a1', title: 'Other Work' }), cand({ source: 'mangaupdates', source_id: 'm1' })], [['anilist', 'ok'], ['mangaupdates', 'ok'], ['mangadex', 'empty']]));
    st = h.s.getState();
    expect(lane('comic:anilist')).toMatchObject({ status: 'found', count: 1 });
    expect(st.results.map((r) => r.source_id).sort()).toEqual(['a1', 'm1']);
    for (const leg of ['anime', 'tv', 'film', 'novel'] as SearchLeg[]) h.leg(leg).answer(ok([], SOURCES[leg].map((src) => [src, 'empty'])));
    expect(h.s.getState().phase).toBe('settled');
    expect(h.holds()).toBe(0);
  });

  it('the edge\'s per-source reasons: error+timeout is a timeout lane, a breaker skip is down', () => {
    const h = harness();
    h.s.setQuery('solo'); h.flush();
    h.leg('comic').answer({ ok: true, candidates: [], sources: [
      { source: 'anilist', state: 'error', count: 0, reason: 'timeout' },
      { source: 'mangaupdates', state: 'unavailable', count: 0, reason: 'breaker_open' },
      { source: 'mangadex', state: 'rate_limited', count: 0, retryAfterMs: 4000 } as never,
    ] });
    const lane = (id: string) => h.s.getState().lanes.find((l) => l.id === id)!;
    expect(lane('comic:anilist').status).toBe('timeout');
    expect(lane('comic:mangaupdates').status).toBe('down');
    expect(lane('comic:mangadex')).toMatchObject({ status: 'busy', retryAfterMs: 4000 });
  });

  it('a signed-out call is "down" with the reason, so the UI can say sign in', () => {
    const h = harness();
    h.s.setQuery('solo'); h.flush();
    h.leg('comic').answer({ ok: false, reason: 'unauthenticated' });
    expect(h.s.getState().lanes.find((l) => l.id === 'comic:anilist')).toMatchObject({ status: 'down', failure: 'unauthenticated' });
  });

  it('results never carry across queries, and a late answer for an older query never paints', () => {
    const h = harness();
    h.s.setQuery('solo'); h.flush();
    h.leg('comic', 'solo').answer(ok([cand({ source_id: '1' })], [['anilist', 'ok'], ['mangaupdates', 'empty'], ['mangadex', 'empty']]));
    expect(h.s.getState().results).toHaveLength(1);
    const old = h.leg('anime', 'solo');
    h.s.setQuery('solo lev');
    expect(h.s.getState().results).toEqual([]);
    expect(old.signal.aborted).toBe(true);
    old.answer(ok([cand({ source_id: 'late', medium: 'anime' })], [['anilist', 'ok'], ['tmdb', 'empty']]));
    expect(h.s.getState().results).toEqual([]);
    expect(h.s.getState().lanes.every((l) => l.status === 'searching')).toBe(true);
  });

  it('an "aborted" outcome is ignored, never shown as a failure', () => {
    const h = harness();
    h.s.setQuery('solo'); h.flush();
    h.leg('comic').answer({ ok: false, reason: 'aborted' });
    expect(h.s.getState().lanes.filter((l) => l.leg === 'comic').every((l) => l.status === 'searching')).toBe(true);
  });

  it('retry re-asks only the failed legs and keeps what worked', () => {
    const h = harness();
    h.s.setQuery('solo'); h.flush();
    h.leg('comic').answer(ok([cand({ source: 'anilist', source_id: '1' })], [['anilist', 'ok'], ['mangaupdates', 'error'], ['mangadex', 'empty']]));
    h.leg('anime').answer(ok([], [['anilist', 'empty'], ['tmdb', 'empty']]));
    h.leg('tv').answer({ ok: false, reason: 'timeout' });
    h.leg('film').answer(ok([], [['tmdb', 'empty']]));
    h.leg('novel').answer(ok([], [['anilist', 'empty'], ['mangaupdates', 'empty']]));
    expect(h.s.getState().canRetry).toBe(true);
    const before = h.calls.length;
    h.s.retry();
    expect(h.calls.slice(before).map((c) => c.leg).sort()).toEqual(['comic', 'tv']);
    const st = h.s.getState();
    expect(st.phase).toBe('searching');
    expect(st.lanes.find((l) => l.id === 'comic:anilist')!.status).toBe('found');
    expect(st.lanes.find((l) => l.id === 'comic:mangaupdates')!.status).toBe('searching');
    expect(st.results.map((r) => r.source_id)).toEqual(['1']);
    expect(h.holds()).toBe(1);

    // AniList fails this time: its earlier results stay; MangaUpdates now answers.
    h.leg('comic').answer(ok([cand({ source: 'mangaupdates', source_id: 'mu9', title: 'A Different Work' })], [['anilist', 'error'], ['mangaupdates', 'ok'], ['mangadex', 'empty']]));
    h.leg('tv').answer(ok([cand({ source: 'tmdb', source_id: 't1', medium: 'screen', format: 'TV', country: 'KR' })], [['tmdb', 'ok'], ['tvmaze', 'empty']]));
    const end = h.s.getState();
    expect(end.lanes.find((l) => l.id === 'comic:anilist')!.status).toBe('found');
    expect(end.lanes.find((l) => l.id === 'comic:mangaupdates')!.status).toBe('found');
    expect(end.results.map((r) => [r.source_id, r.category])).toEqual([['1', 'Manhwa'], ['mu9', 'Manhwa'], ['t1', 'KDrama']]);
    expect(end).toMatchObject({ phase: 'settled', canRetry: false });
    expect(h.holds()).toBe(0);
  });

  it('retry does nothing while searching or when nothing failed', () => {
    const h = harness();
    h.s.setQuery('solo'); h.flush();
    h.s.retry();
    expect(h.calls).toHaveLength(5);
    answerAllEmpty(h);
    h.s.retry();
    expect(h.calls).toHaveLength(5);
  });

  it('a result he already has opens it; a same-named title of his that isn\'t linked is offered "Link to yours"', () => {
    const h = harness({ library: [
      { id: 5, title: 'Linked One', type: 'Manhwa', source: 'anilist', source_id: '10', link_status: 'linked' },
      { id: 6, title: 'Solo Leveling', type: 'Manhwa', link_status: 'unlinked' },
      { id: 7, title: 'Solo Leveling', type: 'Anime', link_status: 'unlinked' },
    ] });
    h.s.setQuery('solo'); h.flush();
    h.leg('comic').answer(ok([
      cand({ source: 'anilist', source_id: '10', title: 'Other name', format: 'Manhwa' }),
      cand({ source: 'mangaupdates', source_id: '11', title: 'Na Honjaman Level-up', alt_titles: ['Solo Leveling'], country: 'KR', year: 2018 }),
      cand({ source: 'mangadex', source_id: '12', title: 'Solo Leveling', country: 'JP', year: 2030 }), // lands in Manga: same kind (comics) as his Manhwa
    ], [['anilist', 'ok'], ['mangaupdates', 'ok'], ['mangadex', 'ok']]));
    const r = h.s.getState().results;
    expect(r.map((x) => [x.inLibraryId, x.linkToId])).toEqual([[5, undefined], [undefined, 6], [undefined, 6]]);
    h.s.setLibrary([]);
    expect(h.s.getState().results.every((x) => x.inLibraryId === undefined && x.linkToId === undefined)).toBe(true);
  });

  it('his unlinked "Naruto" (Anime) meets a Naruto anime result: Link to yours, never + Add', () => {
    const h = harness({ library: [{ id: 40, title: 'Naruto', type: 'Anime', link_status: 'unlinked' }] });
    h.s.setQuery('naruto'); h.flush();
    h.leg('anime').answer(ok([cand({ source: 'anilist', source_id: '20', title: 'Naruto', medium: 'anime', format: 'TV', country: 'JP' })], [['anilist', 'ok']]));
    expect(h.s.getState().results[0]).toMatchObject({ linkToId: 40 });
    expect(h.s.getState().results[0].inLibraryId).toBeUndefined();
  });

  it('his "Naruto" already linked (to this source, or another): Open, no Add at all', () => {
    for (const lib of [
      { id: 41, title: 'Naruto', type: 'Anime', source: 'anilist', source_id: '20', link_status: 'linked' },
      { id: 42, title: 'Naruto', type: 'Anime', source: 'tmdb', source_id: '46260', link_status: 'linked' },
    ]) {
      const h = harness({ library: [lib] });
      h.s.setQuery('naruto'); h.flush();
      h.leg('anime').answer(ok([cand({ source: 'anilist', source_id: '20', title: 'Naruto', medium: 'anime', format: 'TV', country: 'JP' })], [['anilist', 'ok']]));
      expect(h.s.getState().results[0]).toMatchObject({ inLibraryId: lib.id });
      expect(h.s.getState().results[0].linkToId).toBeUndefined();
    }
  });

  it('dispose stops calls, drops answers and lets go of the sources', () => {
    const h = harness();
    h.s.setQuery('solo'); h.flush();
    const c = h.leg('comic');
    h.s.dispose();
    expect(c.signal.aborted).toBe(true);
    expect(h.holds()).toBe(0);
  });

  it('after dispose the box is empty and still works (React StrictMode re-runs effects)', () => {
    const h = harness();
    const seen: string[] = [];
    h.s.subscribe((st) => seen.push(st.phase));
    h.s.setQuery('solo'); h.flush();
    h.s.dispose();
    expect(h.s.getState()).toMatchObject({ query: '', phase: 'idle', results: [], lanes: [] });
    h.s.setQuery('frieren'); h.flush();
    expect(h.calls.filter((c) => c.q === 'frieren')).toHaveLength(5);
    expect(seen.at(-1)).toBe('searching');
  });

  it('scoped to a family it asks only that family; one tap widens and re-asks', () => {
    const h = harness({ scope: 'screen' });
    h.s.setQuery('solo'); h.flush();
    expect(h.calls.map((c) => c.leg).sort()).toEqual(['film', 'tv']);
    expect(h.s.getState().lanes.map((l) => l.id)).toEqual(['tv:tmdb', 'tv:tvmaze', 'film:tmdb']);
    expect(h.s.getState().groups.map((g) => g.family)).toEqual(['screen']);
    const old = h.leg('tv');
    h.s.setScope('all');
    expect(old.signal.aborted).toBe(true);
    expect(h.s.getState()).toMatchObject({ scope: 'all', phase: 'searching', results: [] });
    h.flush();
    expect(h.calls.filter((c) => !c.signal.aborted).map((c) => c.leg).sort()).toEqual(['anime', 'comic', 'film', 'novel', 'tv']);
  });

  it('groups results by kind in a fixed order: comics, anime, TV and film together, novels last', () => {
    const h = harness();
    h.s.setQuery('solo'); h.flush();
    h.leg('film').answer(ok([cand({ source: 'tmdb', source_id: 'f', medium: 'screen', format: 'Movie' })], [['tmdb', 'ok']]));
    h.leg('comic').answer(ok([cand({ source_id: 'c' })], [['anilist', 'ok'], ['mangaupdates', 'empty'], ['mangadex', 'empty']]));
    h.leg('tv').answer(ok([cand({ source: 'tvmaze', source_id: 't', medium: 'screen', format: 'TV' })], [['tmdb', 'empty'], ['tvmaze', 'ok']]));
    const g = h.s.getState().groups;
    expect(g.map((x) => [x.family, x.results.map((r) => r.source_id)])).toEqual([['comic', ['c']], ['anime', []], ['screen', ['t', 'f']], ['novel', []]]);
  });

  it('asks the adapter ONCE per run for every leg (find answers them together)', () => {
    const h = harness();
    h.s.setQuery('solo'); h.flush();
    expect(h.searches()).toBe(1);
    expect(h.calls).toHaveLength(5);
    expect(new Set(h.calls.map((c) => c.signal)).size).toBe(1);
  });

  it('answers already in hand paint at once: no pause, no request, no hold, never a "searching" frame', () => {
    const answer = new Map<SearchLeg, LegOutcome>([
      ['comic', ok([cand({ source_id: 'c1' })], [['anilist', 'ok'], ['mangaupdates', 'empty'], ['mangadex', 'empty']])],
      ['anime', ok([], [['anilist', 'empty'], ['tmdb', 'empty']])],
      ['tv', ok([], [['tmdb', 'empty'], ['tvmaze', 'empty']])],
      ['film', ok([], [['tmdb', 'empty']])],
      ['novel', ok([], [['anilist', 'empty'], ['mangaupdates', 'empty']])],
    ]);
    const h = harness({ peek: (q) => (q === 'solo' ? answer : null) });
    const phases: string[] = [];
    h.s.subscribe((st) => phases.push(st.phase));
    h.s.setQuery('solo');
    expect(h.s.getState()).toMatchObject({ phase: 'settled' });
    expect(h.s.getState().results.map((r) => r.source_id)).toEqual(['c1']);
    expect(phases).not.toContain('searching');
    h.flush();
    expect(h.searches()).toBe(0);
    expect(h.holds()).toBe(0);
    h.s.setQuery('solo l');
    expect(h.s.getState().phase).toBe('searching');
  });

  it('answers that land during the pause (the device\'s saved searches) paint without a request', () => {
    let known: Map<SearchLeg, LegOutcome> | null = null;
    const h = harness({ peek: () => known });
    h.s.setQuery('dark');
    expect(h.s.getState().phase).toBe('searching');
    known = new Map((['comic', 'anime', 'tv', 'film', 'novel'] as SearchLeg[]).map((leg) => [leg, ok([], SOURCES[leg].map((src) => [src, 'empty']))]));
    h.flush();
    expect(h.searches()).toBe(0);
    expect(h.s.getState().phase).toBe('settled');
    expect(h.holds()).toBe(0);
  });

  it('a collapsed show keeps its structure and season count through to the result', () => {
    const h = harness();
    h.s.setQuery('frieren'); h.flush();
    h.leg('anime').answer({ ok: true, candidates: [{ ...cand({ source: 'anilist', source_id: '1', medium: 'anime', format: 'TV', country: 'JP' }), structure: { source: 'tmdb', source_id: '9' }, seasons: 2 }], sources: [{ source: 'anilist', state: 'ok', count: 1 }, { source: 'tmdb', state: 'ok', count: 1 }] });
    expect(h.s.getState().results[0]).toMatchObject({ structure: { source: 'tmdb', source_id: '9' }, seasons: 2, category: 'Anime' });
  });

  it('the bare row collapses spaces and follows the default category', () => {
    const h = harness();
    h.s.setQuery('  solo   leveling ');
    expect(h.s.getState().bare).toEqual({ title: 'solo leveling', category: 'Manhwa' });
  });
});

describe('mergeWorks (comics: one row per work)', () => {
  const c = (over: Partial<Candidate> & { category?: string }) => ({
    ...cand(over), fit: 'exact' as const, lane: `comic:${over.source}`, category: over.category ?? 'Manhwa',
  });
  it('the same work from three sources is one row; the category\'s first source wins; the rest are "also on"', () => {
    const out = mergeWorks([
      c({ source: 'mangadex', source_id: 'md', title: 'Solo Leveling', year: 2018 }),
      c({ source: 'mangaupdates', source_id: 'mu', title: 'Na Honjaman Level Up', alt_titles: ['Solo Leveling'], year: 2018 }),
      c({ source: 'anilist', source_id: 'al', title: 'Solo Leveling', year: 2018 }),
      c({ source: 'anilist', source_id: 'other', title: 'A Different Work', year: 2018 }),
    ] as never);
    expect(out.map((x) => [x.source, x.source_id, x.alsoOn])).toEqual([
      ['anilist', 'al', ['mangaupdates', 'mangadex']], ['anilist', 'other', undefined],
    ]);
  });
  it('a library match on any merged row carries over; years far apart stay separate works', () => {
    const out = mergeWorks([
      c({ source: 'anilist', source_id: 'al', title: 'Remake', year: 2001 }),
      { ...c({ source: 'mangaupdates', source_id: 'mu', title: 'Remake', year: 2002 }), inLibraryId: 9 },
      c({ source: 'mangadex', source_id: 'md', title: 'Remake', year: 2019 }),
    ] as never);
    expect(out.map((x) => [x.source_id, x.inLibraryId])).toEqual([['al', 9], ['md', undefined]]);
  });
});

describe('close matches in the add box', () => {
  it('a close match keeps its flag through to the result (the sheet lists it apart)', () => {
    const h = harness();
    h.s.setQuery('nrauto'); h.flush();
    h.leg('anime').answer(ok([{ ...cand({ source: 'anilist', source_id: '20', title: 'Naruto', medium: 'anime', format: 'TV' }), close: true } as never], [['anilist', 'ok']]));
    expect(h.s.getState().results[0]).toMatchObject({ title: 'Naruto', close: true });
  });
});

describe('enterAction (D15: Enter does what the Save-as-typed row says)', () => {
  it('saves only when no row is listed; never in link mode; never on an empty box', () => {
    expect(enterAction({ query: 'my title', rowsListed: 0, linkMode: false })).toBe('save');
    expect(enterAction({ query: 'my title', rowsListed: 3, linkMode: false })).toBe('none');
    expect(enterAction({ query: 'my title', rowsListed: 0, linkMode: true })).toBe('none');
    expect(enterAction({ query: '   ', rowsListed: 0, linkMode: false })).toBe('none');
  });
});

describe('A6 and exact titles', async () => {
  const { orderResults, pickedTitle } = await import('@/lib/media-add-search');
  const row = (title: string, over: Record<string, unknown> = {}) => ({ title, source: 'anilist', source_id: title, ...over }) as never;

  it('a picked result is saved under the name on the row, never the search text', () => {
    expect(pickedTitle({ title: '[audit] The Real Name' })).toBe('[audit] The Real Name');
    expect(pickedTitle({ title: '[audit] The Real Name' }, '  [audit] My Name ')).toBe('[audit] My Name');
    expect(pickedTitle({ title: '[audit] The Real Name' }, '   ')).toBe('[audit] The Real Name');
  });

  it('the kind holding his exact title comes first; exact rows lead their kind; close matches next (above unrelated rows) and never exact', () => {
    const groups = [
      { family: 'comic' as const, results: [row('[audit] c1'), row('[audit] c2', { close: true })] },
      { family: 'screen' as const, results: [row('[audit] s1'), row('[audit] Exact', { exact: true, close: true })] },
    ];
    const out = orderResults(groups);
    expect(out.map((g) => g.family)).toEqual(['screen', 'comic']);
    expect(out[0].results.map((c) => [c.title, !!c.close])).toEqual([['[audit] Exact', false], ['[audit] s1', false]]);
    // A close match only exists when nothing near his text was found first time: it beats the unrelated rows.
    expect(out[1].results.map((c) => c.title)).toEqual(['[audit] c2', '[audit] c1']);
  });

  it('every kind: novels last even with an exact title; on a category its own kind leads', () => {
    const groups = [
      { family: 'comic' as const, results: [row('[audit] c1')] },
      { family: 'anime' as const, results: [row('[audit] a1')] },
      { family: 'novel' as const, results: [row('[audit] Exact', { exact: true })] },
    ];
    expect(orderResults(groups).map((g) => g.family)).toEqual(['comic', 'anime', 'novel']);
    expect(orderResults(groups, 'anime').map((g) => g.family)).toEqual(['anime', 'comic', 'novel']);
    expect(orderResults(groups, 'novel').map((g) => g.family)).toEqual(['novel', 'comic', 'anime']);
  });
});

describe('link mode: the sheet is about one title', async () => {
  const { linkModeRows } = await import('@/lib/media-add-search');
  const row = (title: string, over: Record<string, unknown> = {}) => ({ title, source: 'tmdb', source_id: title, ...over }) as never;

  it('no row opens another title of his (a same-named KDrama of his): every row links', () => {
    const groups = [{ family: 'screen' as const, results: [row('[audit] Same', { category: 'KDrama', inLibraryId: 7, linkToId: 8 })] }];
    const out = linkModeRows(groups, 'Movie');
    expect(out.groups[0].results[0]).toMatchObject({ inLibraryId: undefined, linkToId: undefined });
  });

  it('a single exact match of the same kind leads as Best match; a same-named drama never does for a film', () => {
    const film = row('[audit] Same', { category: 'Movie', exact: true, year: 2019 });
    const drama = row('[audit] Same', { category: 'KDrama', exact: true, inLibraryId: 7 });
    const other = row('[audit] Other', { category: 'Movie' });
    const out = linkModeRows([{ family: 'screen' as const, results: [drama, other, film] }], 'Movie');
    expect(out.best).toMatchObject({ title: '[audit] Same', category: 'Movie', year: 2019 });
    expect(out.groups[0].results.map((c) => c.category)).toEqual(['KDrama', 'Movie']);
  });

  it('two exact matches of the kind: the top-ranked one is labelled Best match, the other stays listed', () => {
    const a = row('[audit] Same', { category: 'Movie', exact: true, source_id: 'a' });
    const b = row('[audit] Same', { category: 'Movie', exact: true, source_id: 'b' });
    const out = linkModeRows([{ family: 'screen' as const, results: [a, b] }], 'Movie');
    expect(out.best).toMatchObject({ source_id: 'a' });
    expect(out.groups[0].results.map((c) => c.source_id)).toEqual(['b']);
  });

  it('no exact match: the top result of his kind leads; a close match or another kind never does', () => {
    const x = row('[audit] X', { category: 'Movie', source_id: 'x' });
    expect(linkModeRows([{ family: 'screen' as const, results: [x] }], 'Movie').best).toMatchObject({ source_id: 'x' });
    const typo = row('[audit] Xx', { category: 'Movie', close: true });
    const drama = row('[audit] X', { category: 'KDrama' });
    expect(linkModeRows([{ family: 'screen' as const, results: [drama, typo] }], 'Movie').best).toBeNull();
  });

  it('only his kind of work is listed: no comic under his Donghua; anime and TV are both video', async () => {
    const { setCustomTypes } = await import('@/lib/media-types');
    setCustomTypes([{ name: 'Donghua', kind: 'episodes', family: 'anime', origin: ['CN'] }]);
    try {
      const comic = row('[audit] Same', { category: 'Manhua', source: 'mangaupdates' });
      const anime = row('[audit] Same Anime', { category: 'Anime', source: 'anilist' });
      const tv = row('[audit] Same TV', { category: 'Series', source: 'tmdb' });
      const out = linkModeRows([{ family: 'comic' as const, results: [comic] }, { family: 'anime' as const, results: [anime, tv] }], 'Donghua');
      expect([out.best, ...out.groups.flatMap((g) => g.results)].map((c) => c?.category)).toEqual(['Anime', 'Series']);
      expect(out.groups.some((g) => g.family === 'comic')).toBe(false);
    } finally {
      setCustomTypes([]);
    }
  });
});

describe('Add says where a pick lands and what it searches', async () => {
  const { addScopeLine } = await import('@/lib/media-add-search');
  it('standing in a category: adds there, searches its kind, one switch to every kind (and back)', () => {
    expect(addScopeLine('Manhwa', 'comic', 'comic')).toEqual({ adds: 'Adds to Manhwa', searching: 'Searching comics only', switchTo: 'all', switchLabel: 'Search every kind' });
    expect(addScopeLine('Manhwa', 'all', 'comic')).toMatchObject({ adds: 'Adds to Manhwa', searching: 'Searching every kind, comics first', switchTo: 'comic', switchLabel: 'Only comics' });
  });
  it('on All: each result says where it lands, novels included (no second switch); a by-name category has nothing to search', () => {
    expect(addScopeLine(null, 'all', null)).toMatchObject({ adds: 'Adds to the category each result shows', searching: 'Searching every kind', switchTo: null });
    expect(addScopeLine(null, 'novel', null)).toMatchObject({ adds: 'Adds to Novel', searching: 'Searching novels only', switchTo: 'all' });
    expect(addScopeLine('zz Novels', 'all', null)).toMatchObject({ adds: 'Adds to zz Novels', switchTo: null });
  });
});

describe('K: the right labels in the add box', async () => {
  const { workLabel, preferOrigin, splitLibraryHits, isDoujin, asksForDoujin, titleKey, libraryIndex } = await import('@/lib/media-add-search');

  it('a row says what the source says it is, never the category he is standing in', () => {
    expect(workLabel({ medium: 'screen', format: 'TV', country: 'US' })).toBe('TV');
    expect(workLabel({ medium: 'screen', format: 'Movie', country: 'JP' })).toBe('Film');
    expect(workLabel({ medium: 'anime', format: 'TV', country: 'JP' })).toBe('Anime');
    expect(workLabel({ medium: 'comic', format: 'Manhwa', country: null })).toBe('Manhwa');
    expect(workLabel({ medium: 'comic', format: 'Doujinshi', country: 'JP' })).toBe('Manga'); // from the country, consistently
    expect(workLabel({ medium: 'comic', format: null, country: 'CN' })).toBe('Manhua');
  });

  it('under a country category (KDrama) works made there come first; close matches stay last', () => {
    const r = (id: string, country: string | null, close = false) => ({ source: 'tmdb', source_id: id, country, close }) as never;
    const g = preferOrigin([{ family: 'screen', results: [r('us', 'US'), r('jp', 'JP'), r('kr', 'KR'), r('kr2', 'KR', true)] }], 'KDrama');
    expect(g[0].results.map((c) => c.source_id)).toEqual(['kr', 'us', 'jp', 'kr2']);
    expect(preferOrigin([{ family: 'screen', results: [r('us', 'US'), r('kr', 'KR')] }], 'Series')[0].results.map((c) => c.source_id)).toEqual(['us', 'kr']);
  });

  it('his own titles on a category: its kind on top, the other kinds below under "Also in your list"', () => {
    const hits = [{ id: 1, title: 'A', type: 'Anime' }, { id: 2, title: 'A', type: 'Manga' }, { id: 3, title: 'A', type: 'Manhwa' }];
    expect(splitLibraryHits(hits, 'Manga')).toEqual({ top: [hits[1], hits[2]], also: [hits[0]] });
    expect(splitLibraryHits(hits, null)).toEqual({ top: hits, also: [] });
  });

  it('the same show on TMDB and TVmaze (same title, same year) is one row, TMDB first', () => {
    const tv = (source: 'tmdb' | 'tvmaze', year: number | null) => ({ ...cand({ source, source_id: `${source}${year}`, title: 'Harbor Lights', medium: 'screen', format: 'TV', year }), fit: 'exact' as const, lane: `tv:${source}`, category: 'Series' });
    const out = mergeWorks([tv('tvmaze', 2017), tv('tmdb', 2017)] as never, { sameYear: true });
    expect(out.map((x) => [x.source, x.alsoOn])).toEqual([['tmdb', ['tvmaze']]]);
    expect(mergeWorks([tv('tmdb', 2017), tv('tvmaze', 1994)] as never, { sameYear: true })).toHaveLength(2); // a remake stays apart
    expect(mergeWorks([tv('tmdb', 2017), tv('tvmaze', null)] as never, { sameYear: true })).toHaveLength(2);
  });

  it('"in your list" ignores a leading article, apostrophes, punctuation and spaces', () => {
    expect(titleKey("The Ocean's Eleven")).toBe(titleKey('Oceans Eleven'));
    const find = libraryIndex([{ id: 5, title: "Ocean's Eleven", type: 'Movie', link_status: 'linked', source: 'tmdb', source_id: '161' }]);
    expect(find({ source: 'tmdb', source_id: 'other', title: 'The Oceans Eleven', alt_titles: [] }, 'Movie')).toEqual({ open: 5 });
    expect(matchLibrary([{ id: 5, title: "Ocean's Eleven", type: 'Movie' }], 'oceans')).toHaveLength(1);
  });

  it('doujinshi are dropped unless he asks for them', () => {
    expect(isDoujin({ format: 'Doujinshi' })).toBe(true);
    expect(isDoujin({ format: 'Manga' })).toBe(false);
    expect(asksForDoujin('ember pact dj')).toBe(true);
    expect(asksForDoujin('ember pact doujinshi')).toBe(true);
    expect(asksForDoujin('djinn tales')).toBe(true); // a word starting "dj" counts: he sees them, never loses a title
    expect(asksForDoujin('ember pact')).toBe(false);
    const h = harness();
    h.s.setQuery('ember pact'); h.flush();
    h.leg('comic').answer(ok([
      cand({ source: 'mangaupdates', source_id: 'w', title: 'Ember Pact', format: 'Manhwa' }),
      cand({ source: 'mangaupdates', source_id: 'd', title: 'Ember Pact (Doujinshi)', format: 'Doujinshi' }),
    ], [['mangaupdates', 'ok']]));
    expect(h.s.getState().results.map((r) => r.source_id)).toEqual(['w']);
  });
});

describe('a result found under another name says which', async () => {
  const { matchedAlias } = await import('@/lib/media-add-search');
  it('names the alt title his text matched, never when the main title matches', () => {
    const c = { title: '[audit] Beseech the Devil', alt_titles: ['[audit] Beseech the Devil', 'Qiu Mo', '[audit] Pursuit of the Truth'] };
    expect(matchedAlias(c, 'pursuit of the truth')).toBe('[audit] Pursuit of the Truth');
    expect(matchedAlias(c, 'beseech')).toBeNull();
    expect(matchedAlias(c, 'truth pursuit')).toBe('[audit] Pursuit of the Truth');
    expect(matchedAlias(c, 'something else entirely')).toBeNull();
    expect(matchedAlias({ title: 'X', alt_titles: [] }, 'y')).toBeNull();
  });
});
