// His own categories never reach the edge by name: every typed call sends the
// built-in the category behaves like (the edge answers 400 to anything else).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { edgeTypeOf, setCustomTypes, type MediaTypeDef } from '@/lib/media-types';

const calls: Array<Record<string, unknown>> = [];
const posted: boolean[] = [];
vi.mock('@/lib/edge-function', () => ({
  mediaSearchCall: async (params: Record<string, unknown>, opts?: { post?: boolean }) => { calls.push(params); posted.push(!!opts?.post); return { ok: true, data: { action: params.action, results: [] } }; },
  mediaSearchGet: async (params: Record<string, unknown>) => { calls.push(params); return null; },
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const { fetchSourceDetail, fetchSourceDetailBatch, searchSources, searchSourcesBatch } = await import('@/lib/media-sources');

const CUSTOM: MediaTypeDef[] = [
  { name: 'zz Donghua', kind: 'episodes', family: 'anime' },
  { name: 'zz Webtoon', kind: 'chapters', family: 'comic', origin: ['KR'] },
  { name: 'zz CN comics', kind: 'chapters', family: 'comic', origin: ['CN'] },
  { name: 'zz Comics', kind: 'chapters', family: 'comic' },
  { name: 'zz Docs', kind: 'episodes', family: 'screen' },
  { name: 'zz Kdocs', kind: 'episodes', family: 'screen', origin: ['KR'] },
  { name: 'zz Shorts', kind: 'one-shot', family: 'screen' },
  { name: 'zz Other', kind: 'one-shot', family: 'other' },
  { name: 'zz Novels', kind: 'chapters', family: 'novel' },
];
afterEach(() => { setCustomTypes([]); calls.length = 0; });

describe('edgeTypeOf', () => {
  it('a built-in is its own lower-case name', () => {
    expect(edgeTypeOf('Manhwa')).toBe('manhwa');
    expect(edgeTypeOf('kdrama')).toBe('kdrama');
    expect(edgeTypeOf('Movie')).toBe('movie');
  });

  it('his category maps by family, kind and origin, never by its name', () => {
    setCustomTypes(CUSTOM);
    expect(edgeTypeOf('zz Donghua')).toBe('anime');
    expect(edgeTypeOf('ZZ DONGHUA')).toBe('anime');
    expect(edgeTypeOf('zz Webtoon')).toBe('manhwa');
    expect(edgeTypeOf('zz CN comics')).toBe('manhua');
    expect(edgeTypeOf('zz Comics')).toBe('manga');
    expect(edgeTypeOf('zz Docs')).toBe('series');
    expect(edgeTypeOf('zz Kdocs')).toBe('kdrama');
    expect(edgeTypeOf('zz Shorts')).toBe('movie');
  });

  it('an other / novel / unknown category: nothing to search; a detail borrows from its linked source', () => {
    setCustomTypes(CUSTOM);
    for (const t of ['zz Other', 'zz Novels', 'never defined']) expect(edgeTypeOf(t)).toBeNull();
    expect(edgeTypeOf('zz Other', 'tmdb')).toBe('movie');
    expect(edgeTypeOf('zz Other', 'anilist')).toBe('anime');
    expect(edgeTypeOf('zz Novels', 'anilist')).toBe('manga');
    expect(edgeTypeOf('zz Novels', 'mangaupdates')).toBe('manga');
    expect(edgeTypeOf('never defined', 'tvmaze')).toBe('series');
  });
});

describe('on the wire', () => {
  it('detail for a title in his anime category asks for anime (the parts walk works)', async () => {
    setCustomTypes(CUSTOM);
    await fetchSourceDetail('anilist', '72', 'zz Donghua' as never);
    expect(calls.at(-1)).toMatchObject({ action: 'detail', source: 'anilist', id: '72', type: 'anime' });
  });

  it('detail for his comic and his "other" categories', async () => {
    setCustomTypes(CUSTOM);
    await fetchSourceDetail('mangaupdates', '9', 'zz Webtoon' as never);
    expect(calls.at(-1)).toMatchObject({ type: 'manhwa' });
    await fetchSourceDetail('tmdb', '5', 'zz Other' as never);
    expect(calls.at(-1)).toMatchObject({ type: 'movie' });
  });

  it('one custom title never spoils a batch: every item carries a type the edge knows', async () => {
    setCustomTypes(CUSTOM);
    await fetchSourceDetailBatch([
      { source: 'anilist', id: '1', type: 'zz Donghua' }, { source: 'anilist', id: '2', type: 'zz Comics' },
      { source: 'tmdb', id: '3', type: 'zz Other' }, { source: 'anilist', id: '4', type: 'Manhwa' },
    ]);
    expect(JSON.parse(String(calls.at(-1)!.items)).map((i: { type: string }) => i.type)).toEqual(['anime', 'manga', 'movie', 'manhwa']);
  });

  it('search and search_batch send the built-in; an unsearchable category sends nothing', async () => {
    setCustomTypes(CUSTOM);
    await searchSources('[audit] q', 'zz Donghua' as never);
    expect(calls.at(-1)).toMatchObject({ action: 'search', type: 'anime' });
    await searchSourcesBatch([{ q: '[audit] a', type: 'zz Webtoon' as never }, { q: '[audit] b', type: 'zz Docs' as never }]);
    expect(JSON.parse(String(calls.at(-1)!.items)).map((i: { type: string }) => i.type)).toEqual(['manhwa', 'series']);
    expect(posted.at(-1)).toBe(true); // reader-import titles travel in a POST body, never a URL
    calls.length = 0;
    await searchSources('[audit] q', 'zz Other' as never);
    expect(calls).toEqual([]);
  });
});

describe('A2: his custom category only takes what fits it', async () => {
  const { inferType, landingCategory } = await import('@/lib/media-types');
  const CN_ANIME: MediaTypeDef = { name: 'zz Donghua', kind: 'episodes', family: 'anime', origin: ['CN'] };
  const anime = (country: string | null) => ({ medium: 'anime', format: 'TV', country });

  it('a Japanese show (or one of unknown country) is never suggested into his CN anime category', () => {
    setCustomTypes([CN_ANIME]);
    expect(inferType(anime('JP'))).toBe('Anime');
    expect(inferType(anime(null))).toBe('Anime');
    expect(inferType(anime('CN'))).toBe('zz Donghua');
  });

  it('standing in his CN category, a Japanese pick lands in Anime, a Chinese one in his category', () => {
    setCustomTypes([CN_ANIME]);
    const jp = { ...anime('JP'), category: inferType(anime('JP')) };
    const cn = { ...anime('CN'), category: inferType(anime('CN')) };
    expect(landingCategory('zz Donghua', jp)).toBe('Anime');
    expect(landingCategory('zz Donghua', cn)).toBe('zz Donghua');
    // a built-in he's standing in still takes its family (Anime takes the Chinese show too)
    expect(landingCategory('Anime', cn)).toBe('Anime');
  });

  it('a film never lands in a show category he is standing in, nor a show in a film one', () => {
    const film = { medium: 'screen', format: 'movie', country: 'US', category: 'Movie' };
    expect(landingCategory('Series', film)).toBe('Movie');
    const show = { medium: 'screen', format: 'TV', country: 'US', category: 'Series' };
    expect(landingCategory('Movie', show)).toBe('Series');
  });

  it('a comic category of his without a country is not suggested over the built-ins', () => {
    setCustomTypes([{ name: 'zz Comics', kind: 'chapters', family: 'comic' }]);
    expect(inferType({ medium: 'comic', format: 'MANGA', country: null })).not.toBe('zz Comics');
  });
});
