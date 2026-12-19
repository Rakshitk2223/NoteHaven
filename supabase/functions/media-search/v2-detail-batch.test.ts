import { describe, it, expect, beforeEach } from 'vitest';
import { detailBatch, handleV2, resetPartsColumns } from './v2';

// Invented ids and titles only. A fake upstream that records every call, and a
// fake media_source_meta that records every write.
const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const ani = (id: number, over: Record<string, unknown> = {}) => ({
  id, type: 'ANIME', format: 'TV', status: 'RELEASING', episodes: 24, chapters: null, countryOfOrigin: 'JP', isAdult: false, genres: [],
  siteUrl: `https://anilist.co/anime/${id}`, idMal: null, title: { english: `Invented ${id}` }, coverImage: {}, startDate: { year: 2024 },
  nextAiringEpisode: { episode: 7, airingAt: 1767225600 }, relations: { edges: [] }, ...over,
});
const comic = (id: number) => ani(id, { type: 'MANGA', format: 'MANGA', countryOfOrigin: 'KR', episodes: null, nextAiringEpisode: null });

type Stored = Record<string, { alt_ids?: Record<string, string>; latest_chapter?: number | null; parts?: unknown; parts_complete?: boolean | null }>;
function world(opts: { stored?: Stored; hangTvmaze?: boolean; aniMissing?: number[]; muDown?: boolean } = {}) {
  const calls: Array<{ source: string; url: string; body?: string }> = [];
  const writes: unknown[] = [];
  const pacedFetch = async (source: string, url: string, init?: RequestInit) => {
    calls.push({ source, url, body: init?.body ? String(init.body) : undefined });
    if (source === 'anilist') {
      const { variables } = JSON.parse(String(init?.body));
      const media = (variables.ids as number[]).filter((id) => !(opts.aniMissing ?? []).includes(id)).map((id) =>
        id >= 800 ? comic(id) : id === 666 ? ani(id, { isAdult: true }) : id === 101
          ? ani(id, { relations: { edges: [{ relationType: 'SEQUEL', node: { id: 102, type: 'ANIME' } }] } }) : ani(id));
      return res(200, { data: { Page: { media } } });
    }
    if (source === 'mangaupdates') {
      if (opts.muDown) return res(503, {});
      if (url.includes('/series/search')) return res(200, { results: [{ record: { series_id: 555, title: 'Invented 801', type: 'Manhwa' } }] });
      return res(200, { series_id: Number(url.split('/').pop()), title: 'x', type: 'Manhwa', latest_chapter: 140, status: 'Ongoing', genres: [] });
    }
    if (source === 'mangadex') {
      if (url.includes('/chapter?')) return res(200, { data: [{ id: 'c-1', attributes: { chapter: '88' } }, { id: 'c-2', attributes: { chapter: '12.5' } }] });
      return res(200, { data: [
        { id: 'aaaaaaaa-0000-4000-8000-000000000001', attributes: { title: { en: 'Inv A' }, status: 'ongoing', lastChapter: '', latestUploadedChapter: 'c-1', originalLanguage: 'ko' } },
        { id: 'aaaaaaaa-0000-4000-8000-000000000002', attributes: { title: { en: 'Inv B' }, status: 'completed', lastChapter: '20', latestUploadedChapter: 'c-2', originalLanguage: 'zh' } },
      ] });
    }
    if (source === 'tmdb') return res(200, { id: Number(url.match(/tv\/(\d+)/)?.[1] ?? 1), name: 'Inv Show', first_air_date: '2020-01-01', number_of_seasons: 1, seasons: [{ season_number: 1, episode_count: 10 }] });
    if (source === 'tvmaze') {
      if (opts.hangTvmaze) return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
      return res(200, { id: 9, name: 'Inv Maze', _embedded: { episodes: [] } });
    }
    return res(404, {});
  };
  // A chainable fake of the two reads and the upsert the edge does.
  const supabase = {
    from: () => {
      let ids: string[] = [];
      let one: string | null = null;
      const q = {
        select: () => q,
        eq: (col: string, v: string) => { if (col === 'source_id') one = v; return q; },
        in: (_c: string, v: string[]) => { ids = v; return Promise.resolve({ data: ids.filter((i) => opts.stored?.[i]).map((i) => ({ source_id: i, ...opts.stored![i] })), error: null }); },
        maybeSingle: async () => ({ data: one && opts.stored?.[one] ? opts.stored[one] : null, error: null }),
        upsert: async (rows: unknown) => { writes.push(rows); return { error: null }; },
      };
      return q;
    },
  };
  return { calls, writes, d: { supabase, pacedFetch, env: () => 'k' } };
}
const n = (calls: Array<{ source: string }>, s: string) => calls.filter((c) => c.source === s).length;

beforeEach(() => resetPartsColumns());

describe('detail_batch', () => {
  it('AniList: ONE request answers every AniList item; gone or adult = not_found; results stay aligned', async () => {
    const w = world({ aniMissing: [104] });
    const items = [101, 102, 103, 104, 666].map((id) => ({ source: 'anilist' as const, id: String(id), type: 'anime' as const }));
    const r = await detailBatch(w.d as never, items, true);
    expect(n(w.calls, 'anilist')).toBe(1);
    expect(JSON.parse(w.calls[0].body!).variables.ids).toEqual([101, 102, 103, 104, 666]);
    expect(r.map((x) => `${x.id}:${x.state}`)).toEqual(['101:ok', '102:ok', '103:ok', '104:not_found', '666:not_found']);
    expect(r[0].detail).toMatchObject({ source: 'anilist', source_id: '101', episodes: 24, status: 'ongoing', next_airing: { episode: 7 } });
    expect(r[0].detail).not.toHaveProperty('description'); // latest facts only
  });

  it('AniList comics: a stored MangaUpdates id is used by id (no title search); without one, one search', async () => {
    const w = world({ stored: { '801': { alt_ids: { mu: '42' } } } });
    const r = await detailBatch(w.d as never, [
      { source: 'anilist', id: '801', type: 'manhwa' }, { source: 'anilist', id: '802', type: 'manhwa' },
    ], true);
    expect(n(w.calls, 'anilist')).toBe(1);
    const mu = w.calls.filter((c) => c.source === 'mangaupdates').map((c) => c.url);
    expect(mu.filter((u) => u.endsWith('/series/42'))).toHaveLength(1); // by id
    expect(mu.filter((u) => u.includes('/series/search'))).toHaveLength(1); // only for 802
    expect(r[0].detail).toMatchObject({ latest_chapter: 140, alt_ids: { mu: '42' } });
  });

  it('AniList comics without a stored id: the search plus ONE lookup (its exact match), never an enrich round', async () => {
    const w = world();
    const r = await detailBatch(w.d as never, [{ source: 'anilist', id: '801', type: 'manhwa' }], true);
    const mu = w.calls.filter((c) => c.source === 'mangaupdates').map((c) => c.url);
    expect(mu).toHaveLength(2);
    expect(mu[1]).toMatch(/\/series\/555$/);
    expect(r[0].detail).toMatchObject({ latest_chapter: 140, alt_ids: { mu: '555' } });
  });

  it('a MangaUpdates blip keeps the stored latest chapter instead of writing it blank', async () => {
    const w = world({ muDown: true, stored: { '801': { alt_ids: { mu: '42' }, latest_chapter: 130 } } });
    const r = await detailBatch({ ...w.d, cacheWrites: true } as never, [{ source: 'anilist', id: '801', type: 'manhwa' }]);
    expect(r[0].detail).toMatchObject({ latest_chapter: 130 });
    expect((w.writes[0] as Array<{ latest_chapter: number | null }>)[0].latest_chapter).toBe(130);
  });

  it('parts_stale: a new AniList link not in the stored parts, a walk left incomplete, or none stored', async () => {
    const w = world({ stored: {
      '101': { parts: [{ source_id: '101' }], parts_complete: true }, // 101 now links 102: a new season
      '102': { parts: [{ source_id: '102' }], parts_complete: true }, // nothing new
      '103': { parts: [{ source_id: '103' }], parts_complete: false }, // cut short last time
      '105': { parts: null, parts_complete: null }, // never walked
    } });
    const r = await detailBatch(w.d as never, ['101', '102', '103', '105'].map((id) => ({ source: 'anilist' as const, id, type: 'anime' as const })), true);
    expect(r.map((x) => x.parts_stale)).toEqual([true, false, true, true]);
  });

  it('MangaDex: two requests for the whole group; latest = the newest uploaded chapter or lastChapter, whichever is higher', async () => {
    const w = world();
    const r = await detailBatch(w.d as never, [
      { source: 'mangadex', id: 'aaaaaaaa-0000-4000-8000-000000000001', type: 'manhwa' },
      { source: 'mangadex', id: 'aaaaaaaa-0000-4000-8000-000000000002', type: 'manhua' },
      { source: 'mangadex', id: 'aaaaaaaa-0000-4000-8000-000000000003', type: 'manhua' },
    ], true);
    expect(n(w.calls, 'mangadex')).toBe(2);
    expect(r.map((x) => x.state)).toEqual(['ok', 'ok', 'not_found']);
    expect(r[0].detail!.latest_chapter).toBe(88);
    expect(r[1].detail!.latest_chapter).toBe(20); // lastChapter 20 beats uploaded 12.5
  });

  it('a hanging source is answered as timeout inside the budget; the other sources still answer', async () => {
    const w = world({ hangTvmaze: true });
    const d = { ...w.d, budgets: { batch: 300 } };
    const t = Date.now();
    const r = await detailBatch(d as never, [
      { source: 'tvmaze', id: '9', type: 'series' }, { source: 'tmdb', id: '1', type: 'series' }, { source: 'anilist', id: '103', type: 'anime' },
    ], true);
    expect(Date.now() - t).toBeLessThan(1500);
    expect(r[0]).toMatchObject({ state: 'error', reason: 'timeout', detail: null });
    expect(r[1].state).toBe('ok');
    expect(r[2].state).toBe('ok');
  });

  it('writes: batch-only answers write the latest columns only (alt_ids merged, nothing blanked); dry=1 writes nothing', async () => {
    const w = world({ stored: { '801': { alt_ids: { mu: '42', mal: '7' } } } });
    await detailBatch(w.d as never, [{ source: 'anilist', id: '801', type: 'manhwa' }], false);
    const rows = w.writes[0] as Array<Record<string, unknown>>;
    expect(Object.keys(rows[0]).sort()).toEqual(['alt_ids', 'chapters', 'episodes', 'fetched_at', 'latest_chapter', 'next_airing', 'source', 'source_id', 'status', 'title']);
    expect(rows[0].alt_ids).toMatchObject({ mu: '42', mal: '7', anilist: '801' });
    const dry = world();
    await detailBatch(dry.d as never, [{ source: 'anilist', id: '101', type: 'anime' }, { source: 'tmdb', id: '1', type: 'series' }], true);
    expect(dry.writes).toHaveLength(0);
  });

  it('handleV2: always 200 with aligned results; duplicates share one look; 400 only for a malformed list', async () => {
    const w = world();
    const items = JSON.stringify([{ source: 'tmdb', id: '1', type: 'series' }, { source: 'tmdb', id: '1', type: 'series' }, { source: 'anilist', id: 103, type: 'anime' }]);
    const r = await handleV2('detail_batch', new URL(`https://x/?action=detail_batch&dry=1&items=${encodeURIComponent(items)}`), {}, w.d as never);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.action).toBe('detail_batch');
    expect(body.results.map((x: { id: string; state: string }) => `${x.id}:${x.state}`)).toEqual(['1:ok', '1:ok', '103:ok']);
    expect(n(w.calls, 'tmdb')).toBe(1);
    const tooMany = JSON.stringify(Array.from({ length: 51 }, (_, i) => ({ source: 'tmdb', id: String(i + 1), type: 'series' })));
    for (const bad of [tooMany, '[]', 'nope', JSON.stringify([{ source: 'tmdb', id: 'abc', type: 'series' }]), JSON.stringify([{ source: 'x', id: '1', type: 'series' }])]) {
      const b = await handleV2('detail_batch', new URL(`https://x/?action=detail_batch&items=${encodeURIComponent(bad)}`), {}, w.d as never);
      expect(b.status).toBe(400);
    }
  });
});

describe('action=detail: an AniList comic goes to MangaUpdates by its stored id', () => {
  it('stored id → one series call, no search', async () => {
    const w = world({ stored: { '801': { alt_ids: { mu: '42' } } } });
    const det = (await (await handleV2('detail', new URL('https://x/?action=detail&source=anilist&id=801&type=manhwa&dry=1'), {}, {
      ...w.d,
      pacedFetch: async (source: string, url: string, init?: RequestInit) => {
        if (source === 'anilist') return res(200, { data: { Media: comic(801) } });
        return w.d.pacedFetch(source, url, init);
      },
    } as never)).json()).detail;
    expect(det.latest_chapter).toBe(140);
    expect(w.calls.filter((c) => c.url.includes('/series/search'))).toHaveLength(0);
    expect(w.calls.filter((c) => c.url.endsWith('/series/42'))).toHaveLength(1);
  });
});
