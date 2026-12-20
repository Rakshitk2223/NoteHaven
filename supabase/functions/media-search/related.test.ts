import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  aniListItem, clearRelatedCache, handleRelated, muItem, muRecIds, parseAniListRecs, related, RELATED_MAX, RELATED_VERIFY,
  type RelatedDeps,
} from './related';

const node = (id: number, rating: number, extra: Record<string, unknown> = {}) => ({
  rating,
  mediaRecommendation: {
    id, type: 'ANIME', format: 'TV', countryOfOrigin: 'JP', isAdult: false, genres: ['Action'],
    title: { romaji: `Romaji ${id}`, english: `English ${id}` }, coverImage: { large: `https://img/${id}.jpg` }, startDate: { year: 2024 },
    ...extra,
  },
});
const alBody = (nodes: unknown[]) => ({ data: { Media: { id: 1, recommendations: { nodes } } } });
const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => clearRelatedCache());

describe('AniList recommendations', () => {
  it('best rated first; drops adult (flag or genre), voted-down, itself and duplicates', () => {
    const items = parseAniListRecs(alBody([
      node(10, 5), node(11, 40), node(12, 9, { isAdult: true }), node(13, 9, { genres: ['Hentai'] }),
      node(14, 0), node(15, -3), node(1, 50), node(11, 2), { rating: 7, mediaRecommendation: null },
    ]), '1');
    expect(items.map((i) => i.id)).toEqual(['11', '10']);
    expect(items[0]).toEqual({ source: 'anilist', id: '11', title: 'English 11', kind: 'anime', format: 'TV', country: 'JP', year: 2024, cover: 'https://img/11.jpg' });
  });

  it('names comics by country and novels as novels; falls back to romaji', () => {
    expect(aniListItem({ ...node(2, 1).mediaRecommendation, type: 'MANGA', format: 'MANGA', countryOfOrigin: 'KR', title: { romaji: 'Only Romaji' } }))
      .toMatchObject({ kind: 'comic', format: 'Manhwa', title: 'Only Romaji' });
    expect(aniListItem({ ...node(3, 1).mediaRecommendation, type: 'MANGA', format: 'NOVEL' })).toMatchObject({ kind: 'novel', format: 'Novel' });
    expect(aniListItem({ ...node(4, 1).mediaRecommendation, title: {} })).toBeNull();
  });

  it('caps at RELATED_MAX', () => {
    expect(parseAniListRecs(alBody(Array.from({ length: 30 }, (_, i) => node(100 + i, 30 - i))))).toHaveLength(RELATED_MAX);
  });
});

describe('MangaUpdates recommendations', () => {
  it('heaviest first, then category picks, no repeats, never itself', () => {
    expect(muRecIds({
      recommendations: [{ series_id: 5, weight: 1 }, { series_id: 6, weight: 9 }, { series_id: 'x' }],
      category_recommendations: [{ series_id: 6, weight: 3 }, { series_id: 7, weight: 2 }, { series_id: 99, weight: 8 }],
    }, '99')).toEqual(['6', '5', '7']);
  });

  it('a pick is shown only after its own page passes the adult filter', () => {
    expect(muItem({ series_id: 6, title: 'A', type: 'Manhwa', year: '2021', genres: [{ genre: 'Action' }], image: { url: { original: 'https://mu/6.jpg' } } }))
      .toEqual({ source: 'mangaupdates', id: '6', title: 'A', kind: 'comic', format: 'Manhwa', country: 'KR', year: 2021, cover: 'https://mu/6.jpg' });
    expect(muItem({ series_id: 7, title: 'B', genres: [{ genre: 'Smut' }] })).toBeNull();
    expect(muItem({ series_id: 8, title: 'C', type: 'Novel', genres: [] })).toMatchObject({ kind: 'novel', format: 'Novel' });
  });
});

describe('related()', () => {
  const deps = (fetch: RelatedDeps['pacedFetch']): RelatedDeps => ({ userId: 'u', pacedFetch: vi.fn(fetch), owns: async () => true, now: () => 1_000 });

  it('AniList: one request, then the isolate cache', async () => {
    const d = deps(async () => ok(alBody([node(10, 5)])));
    expect(await related(d, 'anilist', '1')).toMatchObject({ state: 'ok', items: [{ id: '10' }] });
    await related(d, 'anilist', '1');
    expect(d.pacedFetch).toHaveBeenCalledTimes(1);
    expect((d.pacedFetch as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('anilist');
  });

  it('MangaUpdates: checks at most RELATED_VERIFY picks, through the mangaupdates pace, and leaves out one it cannot read', async () => {
    const recs = Array.from({ length: 15 }, (_, i) => ({ series_id: 200 + i, weight: 50 - i }));
    const d = deps(async (_s, url) => {
      const id = url.split('/').pop();
      if (id === '1') return ok({ series_id: 1, title: 'Mine', genres: [], recommendations: recs });
      if (id === '201') return new Response('down', { status: 503 });
      if (id === '202') return ok({ series_id: 202, title: 'X', genres: [{ genre: 'Adult' }] });
      return ok({ series_id: Number(id), title: `T${id}`, type: 'Manga', genres: [] });
    });
    const a = await related(d, 'mangaupdates', '1');
    const calls = (d.pacedFetch as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls).toHaveLength(1 + RELATED_VERIFY);
    expect(calls.every((c) => c[0] === 'mangaupdates')).toBe(true);
    expect(a.items.map((i) => i.id)).not.toContain('201');
    expect(a.items.map((i) => i.id)).not.toContain('202');
    expect(a.items).toHaveLength(RELATED_VERIFY - 2);
  });

  it('his own explicit work gets no picks; a 429 says rate_limited with the wait and is not cached', async () => {
    const d1 = deps(async () => ok({ series_id: 1, title: 'M', genres: [{ genre: 'Hentai' }], recommendations: [{ series_id: 5 }] }));
    expect(await related(d1, 'mangaupdates', '1')).toEqual({ state: 'empty', items: [] });
    expect(d1.pacedFetch).toHaveBeenCalledTimes(1);
    let n = 0;
    const d2 = deps(async () => (++n === 1 ? new Response('', { status: 429, headers: { 'Retry-After': '30' } }) : ok(alBody([node(10, 5)]))));
    expect(await related(d2, 'anilist', '2')).toEqual({ state: 'rate_limited', items: [], retry_after: 30 });
    expect((await related(d2, 'anilist', '2')).state).toBe('ok');
  });
});

describe('handleRelated', () => {
  const url = (q: string) => new URL(`https://edge/?action=related&${q}`);
  const base: RelatedDeps = { userId: 'u', pacedFetch: async () => ok(alBody([node(10, 5)])), owns: async () => true };

  it('signed-in only, a valid source and id, and only for a work he has linked', async () => {
    expect((await handleRelated(url('source=anilist&id=1'), {}, { ...base, userId: null })).status).toBe(401);
    expect((await handleRelated(url('source=tmdb&id=1'), {}, base)).status).toBe(400);
    expect((await handleRelated(url('source=anilist&id=1;drop'), {}, base)).status).toBe(400);
    const owns = vi.fn(async () => false);
    const r = await handleRelated(url('source=anilist&id=1'), {}, { ...base, owns });
    expect(r.status).toBe(403);
    expect(owns).toHaveBeenCalledWith('u', 'anilist', '1');
    const okR = await handleRelated(url('source=anilist&id=1'), { 'Access-Control-Allow-Origin': '*' }, base);
    expect(okR.status).toBe(200);
    expect(await okR.json()).toMatchObject({ action: 'related', source: 'anilist', id: '1', state: 'ok' });
  });
});
