import { describe, expect, it, vi } from 'vitest';
import type { EdgeResult } from '@/lib/edge-function';

const answers = new Map<string, EdgeResult>();
const asked: Array<Record<string, unknown>> = [];
let partialLine: unknown;
vi.mock('@/lib/edge-function', () => ({
  mediaSearchCall: async (params: Record<string, unknown>, opts?: { onPartial?: (d: unknown) => void }) => {
    asked.push(params);
    if (params.action === 'find' && partialLine !== undefined) opts?.onPartial?.(partialLine);
    return answers.get(params.action === 'find' ? 'find' : String(params.type)) ?? { ok: false, reason: 'network', status: null };
  },
  mediaSearchGet: async () => null,
}));
const device: { entries: Array<[string, unknown]>; saves: number } = { entries: [], saves: 0 };
vi.mock('@/lib/find-device-cache', () => ({
  loadFindEntries: async () => device.entries,
  saveFindEntries: async (e: Array<[string, unknown]>) => { device.entries = e; device.saves += 1; },
  onFindCacheReset: () => {},
}));
const { fanOutSearch, findSearch, fromFind, typelessSearch, resetFindState, hydrateFindCache } = await import('@/lib/media-sources');
type FindCandidate = import('@/lib/media-sources').FindCandidate;

const run = async () => {
  const out = new Map<string, unknown>();
  await fanOutSearch.search('solo', ['comic', 'anime', 'tv', 'film'], { onLeg: (leg, o) => out.set(leg, o) });
  return out;
};

describe('fanOutSearch (the typeless adapter today)', () => {
  it('asks one action=search per family, via a type that routes to that family', async () => {
    answers.clear(); asked.length = 0;
    await run();
    expect(asked.map((p) => p.type).sort()).toEqual(['anime', 'manhwa', 'movie', 'series']);
    expect(asked.every((p) => p.action === 'search' && p.q === 'solo')).toBe(true);
    expect(fanOutSearch.sourcesOf('comic')).toEqual(['anilist', 'mangaupdates', 'mangadex']);
    expect(fanOutSearch.sourcesOf('anime')).toEqual(['anilist', 'tmdb']);
    expect(fanOutSearch.sourcesOf('film')).toEqual(['tmdb']);
  });

  it('reads the body of a 429 / 503 search (per-source states) instead of dropping it', async () => {
    answers.clear();
    answers.set('manhwa', { ok: false, reason: 'rate_limited', status: 429, retryAfterMs: 5000, data: {
      action: 'search', candidates: [], sources: [{ source: 'anilist', state: 'rate_limited', count: 0 }, { source: 'mangaupdates', state: 'rate_limited', count: 0 }],
    } });
    answers.set('anime', { ok: false, reason: 'server', status: 503, data: {
      action: 'search', candidates: [], sources: [{ source: 'anilist', state: 'error', count: 0, reason: 'timeout' }],
    } });
    answers.set('series', { ok: true, data: { action: 'search', candidates: [], sources: [{ source: 'tmdb', state: 'empty', count: 0 }] } });
    answers.set('movie', { ok: false, reason: 'unauthenticated', status: 401 });
    const out = await run();
    expect(out.get('comic')).toEqual({ ok: true, candidates: [], sources: [
      { source: 'anilist', state: 'rate_limited', count: 0, retryAfterMs: 5000 },
      { source: 'mangaupdates', state: 'rate_limited', count: 0, retryAfterMs: 5000 },
    ] });
    expect(out.get('anime')).toMatchObject({ ok: true, sources: [{ state: 'error', reason: 'timeout' }] });
    expect(out.get('tv')).toMatchObject({ ok: true });
    expect(out.get('film')).toEqual({ ok: false, reason: 'unauthenticated' });
  });

  it('a 200 that is not a search answer (an old edge) is a server failure', async () => {
    answers.clear();
    for (const t of ['manhwa', 'anime', 'series', 'movie']) answers.set(t, { ok: true, data: { results: [] } });
    const out = await run();
    expect(out.get('comic')).toEqual({ ok: false, reason: 'server' });
  });
});

// ---- action=find ---------------------------------------------------------------
const fc = (over: Partial<FindCandidate>): FindCandidate => ({
  source: 'anilist', source_id: '1', title: '[audit] T', alt_titles: [], cover: null, year: 2020, authors: [], format: 'Manhwa',
  medium: 'comic', country: 'KR', status: 'ongoing', chapters: null, episodes: null, latest_chapter: null, score: null, url: null,
  leg: 'comic', kind: 'chapters', ...over,
});
const findBody = (legs: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ action: 'find', query: 'solo', country: null, cached: false, legs, ...extra });
const runFind = async (legs: Array<'comic' | 'anime' | 'tv' | 'film'> = ['comic', 'anime', 'tv', 'film']) => {
  const out = new Map<string, unknown>();
  await findSearch.search('solo', legs, { onLeg: (leg, o) => out.set(leg, o) });
  return out;
};

describe('fromFind', () => {
  it('a plain candidate drops leg / kind and is otherwise today\'s Candidate', () => {
    const c = fromFind(fc({}));
    expect(c).not.toHaveProperty('leg');
    expect(c).not.toHaveProperty('kind');
    expect(c).toMatchObject({ source: 'anilist', source_id: '1' });
    expect(c).not.toHaveProperty('structure');
  });
  it('a collapsed show links its first AniList season and takes its seasons from the TMDB show', () => {
    const show = fc({
      source: 'tmdb', source_id: '900', title: '[audit] Show', medium: 'anime', format: 'TV', country: 'JP', cover: 'poster', leg: 'anime', kind: 'episodes',
      parts: [
        { source: 'anilist', source_id: '11', title: '[audit] Show', year: 2020, episodes: 12, format: 'TV', status: 'completed', cover: 's1art', url: 'al/11' },
        { source: 'anilist', source_id: '12', title: '[audit] Show Season 2', year: 2022, episodes: 12, format: 'TV', status: 'ongoing', cover: 's2art', url: 'al/12' },
      ],
    });
    expect(fromFind(show)).toMatchObject({
      source: 'anilist', source_id: '11', url: 'al/11', cover: 's1art', title: '[audit] Show',
      alt_titles: ['[audit] Show Season 2'], structure: { source: 'tmdb', source_id: '900' }, seasons: 2,
    });
    expect(fromFind(show).parts?.map((p) => p.source_id)).toEqual(['11', '12']); // "2 parts inside"
    expect(fromFind({ ...show, parts: [{ ...show.parts![0], cover: null }] }).cover).toBe('poster');
  });
  it('an AniList show row (seasons with their own names attached by AniList links) keeps its parts; a TMDB twin gives the structure', () => {
    const part = (id: string, order: number, title: string) => ({ key: `anilist:${id}`, order, source: 'anilist' as const, source_id: id, title, year: 2020 + order, episodes: 12, format: 'TV', status: 'completed' as const, cover: null, url: null });
    const row = fc({
      source: 'anilist', source_id: '21', title: '[audit] First Name', medium: 'anime', format: 'TV', leg: 'anime', kind: 'episodes',
      parts: [part('21', 1, '[audit] First Name'), part('22', 2, '[audit] A Different Second Name'), part('23', 3, '[audit] Third: Subtitle')],
      parts_seen: 3, parts_total: null, also: [{ source: 'tmdb', source_id: '777' }],
    });
    const out = fromFind(row);
    expect(out).toMatchObject({ source: 'anilist', source_id: '21', seasons: 3, structure: { source: 'tmdb', source_id: '777' } });
    expect(out.parts?.map((p) => p.key)).toEqual(['anilist:21', 'anilist:22', 'anilist:23']);
    expect(out).not.toHaveProperty('parts_seen');
    // no TMDB twin: parts, no structure
    expect(fromFind({ ...row, also: undefined })).not.toHaveProperty('structure');
  });
  it('a close match from the relaxed search becomes close: true (match is the resolver\'s score)', () => {
    const out = fromFind(fc({ source: 'anilist', source_id: '9', title: '[audit] Nrauto', leg: 'anime', medium: 'anime', match: 'close' }));
    expect(out).toMatchObject({ close: true });
    expect(out).not.toHaveProperty('match');
    expect(fromFind(fc({ source: 'anilist', source_id: '9', leg: 'anime', medium: 'anime' }))).not.toHaveProperty('close');
  });
  it('a TMDB anime show with no parts is a plain TMDB pick (no structure needed)', () => {
    expect(fromFind(fc({ source: 'tmdb', source_id: '5', medium: 'anime', leg: 'anime' }))).toMatchObject({ source: 'tmdb', source_id: '5' });
    expect(fromFind(fc({ source: 'tmdb', source_id: '5', medium: 'anime', leg: 'anime' }))).not.toHaveProperty('structure');
  });
});

describe('findSearch', () => {
  it('one call for all legs; each leg answered from the body, retry_after per source in ms', async () => {
    resetFindState(); answers.clear(); asked.length = 0;
    answers.set('find', { ok: true, data: findBody({
      comic: { candidates: [fc({})], sources: [{ source: 'anilist', state: 'ok', count: 1 }, { source: 'mangaupdates', state: 'rate_limited', count: 0, retry_after: 4 }, { source: 'mangadex', state: 'empty', count: 0 }] },
      anime: { candidates: [], sources: [{ source: 'anilist', state: 'error', count: 0, reason: 'timeout' }, { source: 'tmdb', state: 'empty', count: 0 }] },
      tv: { candidates: [], sources: [{ source: 'tmdb', state: 'empty', count: 0 }, { source: 'tvmaze', state: 'empty', count: 0 }] },
      film: { candidates: [], sources: [{ source: 'tmdb', state: 'empty', count: 0 }] },
    }) });
    const out = await runFind();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ action: 'find', q: 'solo', legs: 'comic,anime,tv,film' });
    expect(out.get('comic')).toMatchObject({ ok: true, candidates: [{ source_id: '1' }], sources: [{ state: 'ok' }, { state: 'rate_limited', retryAfterMs: 4000 }, { state: 'empty' }] });
    expect(out.get('anime')).toMatchObject({ ok: true, sources: [{ state: 'error', reason: 'timeout' }, { state: 'empty' }] });
    expect(findSearch.sourcesOf('anime')).toEqual(['anilist', 'tmdb']);
  });

  it('cleanly answered legs are kept for an instant repaint; a leg with a failure is not', async () => {
    const hit = findSearch.peek!('  SOLO ', ['tv', 'film']);
    expect(hit?.get('tv')).toMatchObject({ ok: true });
    expect(findSearch.peek!('solo', ['comic'])).toBeNull(); // MangaUpdates was rate-limited
    expect(findSearch.peek!('solo', ['tv', 'comic'])).toBeNull();
    expect(findSearch.peek!('other', ['tv'])).toBeNull();
  });

  it('a 429 / 503 body is still read; the body\'s retry_after reaches the rate-limited sources', async () => {
    resetFindState(); answers.clear();
    answers.set('find', { ok: false, reason: 'rate_limited', status: 429, retryAfterMs: 9000, data: findBody({
      comic: { candidates: [], sources: [{ source: 'anilist', state: 'rate_limited', count: 0 }] },
    }, { retry_after: 9 }) });
    const out = await runFind(['comic']);
    expect(out.get('comic')).toMatchObject({ ok: true, sources: [{ state: 'rate_limited', retryAfterMs: 9000 }] });
  });

  it('asks for the stream; a partial line reaches each leg it holds as partial, first, and is never kept', async () => {
    resetFindState(); answers.clear(); asked.length = 0;
    partialLine = findBody({ comic: { candidates: [fc({ source: 'mangaupdates', source_id: 'm' })], sources: [{ source: 'mangaupdates', state: 'ok', count: 1 }, { source: 'mangadex', state: 'empty', count: 0 }] } }, { partial: true });
    answers.set('find', { ok: true, data: findBody({ comic: { candidates: [], sources: [{ source: 'anilist', state: 'empty', count: 0 }, { source: 'mangaupdates', state: 'error', count: 0 }, { source: 'mangadex', state: 'empty', count: 0 }] } }) });
    const seen: Array<[string, unknown]> = [];
    await findSearch.search('solo', ['comic'], { onLeg: (leg, o) => seen.push([leg, o]) });
    partialLine = undefined;
    expect(asked[0]).toMatchObject({ action: 'find', stream: '1' });
    expect(seen).toHaveLength(2);
    expect(seen[0][1]).toMatchObject({ ok: true, partial: true, candidates: [{ source_id: 'm' }] });
    expect(seen[1][1]).not.toHaveProperty('partial');
    expect(findSearch.peek!('solo', ['comic'])).toBeNull();
  });

  it('clean answers are saved on the device (one write per burst) and come back a day later, not after', async () => {
    vi.useFakeTimers();
    try {
      resetFindState(); answers.clear(); device.entries = []; device.saves = 0;
      answers.set('find', { ok: true, data: findBody({
        tv: { candidates: [fc({ source: 'tmdb', source_id: 't', leg: 'tv', medium: 'screen' })], sources: [{ source: 'tmdb', state: 'ok', count: 1 }, { source: 'tvmaze', state: 'empty', count: 0 }] },
        film: { candidates: [], sources: [{ source: 'tmdb', state: 'error', count: 0 }] },
      }) });
      await findSearch.search('Dark', ['tv', 'film'], { onLeg: () => {} });
      await vi.advanceTimersByTimeAsync(1600);
      expect(device.saves).toBe(1);
      expect(device.entries.map(([k]) => k)).toEqual(['tv|dark']); // the failed film leg is never kept
      // A new visit: memory is empty until the device's copy loads.
      resetFindState();
      expect(findSearch.peek!('dark', ['tv'])).toBeNull();
      await hydrateFindCache();
      expect(findSearch.peek!('  DARK', ['tv'])?.get('tv')).toMatchObject({ ok: true, candidates: [{ source_id: 't' }] });
      // Older than a day: dropped on load.
      vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000 + 1);
      resetFindState();
      await hydrateFindCache();
      expect(findSearch.peek!('dark', ['tv'])).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a failure with no find body fails every asked leg with its reason', async () => {
    resetFindState(); answers.clear();
    answers.set('find', { ok: false, reason: 'timeout', status: null });
    const out = await runFind(['comic', 'tv']);
    expect(out.get('comic')).toEqual({ ok: false, reason: 'timeout' });
    expect(out.get('tv')).toEqual({ ok: false, reason: 'timeout' });
  });

  it('falls back to the fan-out when the edge has no find (400 / 404, or a legacy 200), and stays on it', async () => {
    for (const noFind of [
      { ok: false, reason: 'server', status: 400, data: { error: 'unknown action' } },
      { ok: false, reason: 'server', status: 404 },
      { ok: true, data: { results: [] } },
    ] as EdgeResult[]) {
      resetFindState(); answers.clear(); asked.length = 0;
      answers.set('find', noFind);
      answers.set('manhwa', { ok: true, data: { action: 'search', candidates: [], sources: [{ source: 'anilist', state: 'empty', count: 0 }] } });
      const out = await runFind(['comic']);
      expect(out.get('comic')).toMatchObject({ ok: true });
      expect(asked.map((p) => p.action)).toEqual(['find', 'search']);
      asked.length = 0;
      await runFind(['comic']);
      expect(asked.map((p) => p.action)).toEqual(['search']);
    }
    resetFindState();
  });

  it('is the adapter the add box uses', () => {
    expect(typelessSearch).toBe(findSearch);
  });
});
