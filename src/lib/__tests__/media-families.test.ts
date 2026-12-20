// novel / other families: other has no search and no link; novel is searched on its own (2026-12-20).
// Neither has its cover judged as a comic's, and Link your library skips both.
import { afterEach, describe, expect, it, vi } from 'vitest';

const edgeCalls: unknown[] = [];
vi.mock('@/lib/edge-function', () => ({
  mediaSearchGet: async (params: unknown) => { edgeCalls.push(params); return null; },
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const {
  TYPE_FAMILIES, familyOf, inferType, isReadingType, isSearchable, searchScopeOf, setCustomTypes, sourcesFor,
} = await import('@/lib/media-types');
const { typeFit } = await import('@/lib/media-match');
const { coverFitsType, coverVerdict } = await import('@/lib/cover-medium');
const { searchSources, searchSourcesBatch } = await import('@/lib/media-sources');
const { pendingRows, tally } = await import('@/lib/media-resolve');
type ResolveRow = import('@/lib/media-resolve').ResolveRow;
type TrackerType = import('@/lib/media-sources').TrackerType;
const custom = (name: string) => name as TrackerType; // custom categories are plain strings in the database

const NOVEL = { name: 'Novel', kind: 'chapters' as const, family: 'novel' as const, tone: 'amber' as const };
const ZINE = { name: 'Zines', kind: 'one-shot' as const, family: 'other' as const };
const COMIC_COVER = 'https://s4.anilist.co/file/anilistcdn/media/manga/cover/large/bx1.jpg';
const SCREEN_COVER = 'https://image.tmdb.org/t/p/w500/abc.jpg';

afterEach(() => { setCustomTypes([]); edgeCalls.length = 0; });

describe('the family vocabulary', () => {
  it('is the five strings the database check allows', () => {
    expect([...TYPE_FAMILIES]).toEqual(['comic', 'anime', 'screen', 'novel', 'other']);
  });
});

describe('other is added by name; novel searches its own leg', () => {
  it('other has no sources and no search scope; Novel is built in and searches novels only', () => {
    setCustomTypes([ZINE]);
    expect(sourcesFor('Zines')).toEqual([]);
    expect(searchScopeOf('Zines')).toBeNull();
    expect(sourcesFor('Novel')).toEqual(['mangaupdates', 'anilist']);
    expect(isSearchable('Novel')).toBe(true);
    expect(searchScopeOf('Novel')).toBe('novel');
  });

  it('leave the searchable families alone', () => {
    expect(searchScopeOf('Manhwa')).toBe('comic');
    expect(searchScopeOf('Anime')).toBe('anime');
    expect(searchScopeOf('Movie')).toBe('screen');
    expect(searchScopeOf('Whatever nobody defined')).toBe('all');
    expect(isSearchable('Whatever nobody defined')).toBe(true);
  });

  it('a novel counts chapters, but is not a comic', () => {
    setCustomTypes([NOVEL]);
    expect(isReadingType('Novel')).toBe(true);
    expect(familyOf('Novel')).toBe('novel');
  });

  it('searchSources makes no request for them (only find has a novel leg); the batch refuses them', async () => {
    setCustomTypes([ZINE]);
    expect((await searchSources('[audit] Some Title', custom('Novel'))).candidates).toEqual([]);
    expect(await searchSourcesBatch([{ q: '[audit] A', type: 'Manhwa' }, { q: '[audit] B', type: custom('Zines') }])).toBeNull();
    expect(await searchSourcesBatch([{ q: '[audit] A', type: 'Manhwa' }, { q: '[audit] C', type: custom('Novel') }])).toBeNull();
    expect(edgeCalls).toHaveLength(0);
  });
});

describe('cover checks never judge them as comics', () => {
  it('any cover fits a novel or other, from any host', () => {
    setCustomTypes([NOVEL, ZINE]);
    for (const t of ['Novel', 'Zines']) {
      expect(coverFitsType(COMIC_COVER, t)).toBe(true);
      expect(coverFitsType(SCREEN_COVER, t)).toBe(true);
      expect(coverVerdict(SCREEN_COVER, t)).toBe('ok');
      expect(coverVerdict('https://example.org/his-own.jpg', t, 'manual')).toBe('ok');
    }
    // the comic rule still holds for comics
    expect(coverFitsType(SCREEN_COVER, 'Manhwa')).toBe(false);
  });
});

describe('type fit and inference', () => {
  const ln = { medium: 'novel', format: 'Light Novel', country: 'JP' } as const;
  it('a light novel fits a novel category; a comic does not', () => {
    setCustomTypes([NOVEL]);
    expect(typeFit(ln, 'Novel')).toBe('exact');
    expect(typeFit({ medium: 'comic', format: 'Manga', country: 'JP' }, 'Novel')).toBe('mismatch');
  });
  it('other never mismatches', () => {
    setCustomTypes([ZINE]);
    expect(typeFit({ medium: 'screen', format: 'movie', country: 'US' }, 'Zines')).toBe('family');
  });
  it('a light novel or web novel lands in Novel', () => {
    expect(inferType(ln)).toBe('Novel');
    expect(inferType({ medium: 'novel', format: 'Novel', country: 'CN' })).toBe('Novel');
  });
  it('nothing is ever inferred into other', () => {
    setCustomTypes([ZINE]);
    expect(inferType({ medium: 'other', format: null, country: null })).toBeNull();
  });
});

describe('Link your library skips them', () => {
  let id = 1;
  const row = (title: string, type: string): ResolveRow => ({
    id: id++, title, type, current_chapter: 3, current_episode: null, link_status: 'unlinked',
    updated_at: '2026-11-01T00:00:00.000Z', last_activity_at: '2026-11-01T00:00:00.000Z',
  } as ResolveRow);
  it('never proposes or counts a novel / other row', () => {
    setCustomTypes([ZINE]);
    const rows = [row('[audit] Comic', 'Manhwa'), row('[audit] Book', 'Novel'), row('[audit] Zine', 'Zines')];
    expect(pendingRows(rows, []).map((r) => r.title)).toEqual(['[audit] Comic']);
    expect(tally(rows, []).total).toBe(1);
  });
});
