import { describe, it, expect, beforeEach } from 'vitest';
import { collapseFranchises, find, handleV2, resetFindCache, searchAll } from './v2';

// Public, well-known franchises, shaped like the live answers of 2026-12-01
// (AniList splits a show into entries; TMDB lists the show once).
const al = (id: number, title: string, format: string, year: number | null, episodes: number | null, country = 'JP', alt: string[] = []) => ({
  source: 'anilist' as const, source_id: String(id), title, alt_titles: [title, ...alt], cover: `https://img/al/${id}`, cover_copy_from: null,
  year, authors: [], format, medium: 'anime' as const, country, status: 'completed' as const, chapters: null, episodes,
  latest_chapter: null, score: null, url: `https://anilist.co/anime/${id}`,
});
const tv = (id: number, title: string, year: number, country = 'JP', alt: string[] = []) => ({
  source: 'tmdb' as const, source_id: String(id), title, alt_titles: [title, ...alt], cover: `https://img/tmdb/${id}`, cover_copy_from: null,
  year, authors: [], format: 'TV', medium: 'anime' as const, country, status: null, chapters: null, episodes: null,
  latest_chapter: null, score: null, url: `https://www.themoviedb.org/tv/${id}`,
});

describe('collapseFranchises (one show, not one row per season)', () => {
  it('folds a show\'s TV seasons into the TMDB show; movies and OVAs stay their own rows', () => {
    const out = collapseFranchises([
      al(16498, 'Attack on Titan', 'TV', 2013, 25),
      al(110277, 'Attack on Titan Final Season', 'TV', 2020, 16),
      al(20958, 'Attack on Titan Season 2', 'TV', 2017, 12),
      al(18397, 'Attack on Titan OVA', 'OVA', 2013, 3),
      al(119113, 'Attack on Titan ~Chronicle~', 'Movie', 2020, 1),
      al(21281, 'Attack on Titan: Junior High', 'TV', 2015, 12),
    ], [tv(1429, 'Attack on Titan', 2013), tv(63510, 'Attack on Titan: Junior High', 2015)]);
    const show = out.find((c) => c.source_id === '1429')!;
    expect(show.parts!.map((p) => p.source_id)).toEqual(['16498', '20958', '110277']); // oldest first
    expect(out.find((c) => c.source_id === '63510')!.parts!.map((p) => p.source_id)).toEqual(['21281']); // longest title wins
    expect(out.map((c) => c.source_id)).toEqual(['1429', '18397', '119113', '63510']); // the show takes S1's place
  });

  it('a donghua folds through its native title; a sequel series with its own TMDB show keeps it', () => {
    const out = collapseFranchises([
      al(101920, 'Soul Land', 'ONA', 2018, 26, 'CN', ['斗罗大陆']),
      al(129348, 'Douluo Dalu: Qian Hua Xi Jin', 'ONA', 2020, 13, 'CN', ['斗罗大陆：千花细锦']),
      al(500001, 'Douluo Dalu 2', 'ONA', 2023, 26, 'CN', ['斗罗大陆2绝世唐门']),
    ], [tv(76572, 'Soul Land', 2018, 'CN', ['斗罗大陆']), tv(228429, 'Soul Land 2: The Peerless Tang Clan', 2023, 'CN', ['斗罗大陆2绝世唐门'])]);
    expect(out.find((c) => c.source_id === '76572')!.parts!.map((p) => p.source_id)).toEqual(['101920', '129348']);
    expect(out.find((c) => c.source_id === '228429')!.parts!.map((p) => p.source_id)).toEqual(['500001']);
  });

  it('never folds across countries, into an older-titled stranger, or on a word that merely starts the same', () => {
    const out = collapseFranchises([
      al(1, 'Link Click', 'ONA', 2021, 11, 'CN'),
      al(2, 'Monster Hunter', 'TV', 2010, 10, 'JP'),
      al(3, 'Lupin III', 'TV', 1971, 23, 'JP'),
    ], [tv(10, 'Link', 2020, 'CN'), tv(11, 'Monster', 2004, 'US'), tv(12, 'Lupin III', 2015, 'JP')]);
    expect(out.every((c) => !c.parts)).toBe(true);
  });

  it('a one-episode ONA is a special; shows of the same name split by start year', () => {
    const out = collapseFranchises([
      al(126403, 'Link Click', 'ONA', 2021, 11, 'CN'),
      al(136145, 'LINK CLICK Episode 5.5', 'ONA', 2021, 1, 'CN'),
      al(191832, 'Link Click Season 3', 'ONA', 2026, 12, 'CN'),
    ], [tv(123542, 'LINK CLICK', 2021, 'CN'), tv(314000, 'Link Click', 2026, 'CN')]);
    expect(out.find((c) => c.source_id === '123542')!.parts!.map((p) => p.source_id)).toEqual(['126403']);
    expect(out.find((c) => c.source_id === '314000')!.parts!.map((p) => p.source_id)).toEqual(['191832']);
    expect(out.some((c) => c.source_id === '136145' && !c.parts)).toBe(true);
  });

  it('with no TMDB show, AniList entries pass through untouched', () => {
    const rows = [al(1, 'A', 'TV', 2020, 12), al(2, 'A Season 2', 'TV', 2021, 12)];
    expect(collapseFranchises(rows, [])).toEqual(rows);
  });
});

// A fake upstream for find: counts calls per source.
const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function upstream(opts: { tmdbDown?: boolean; hold?: Partial<Record<string, Promise<void>>> } = {}) {
  const calls: Array<{ source: string; url: string; body?: string }> = [];
  const pacedFetch = async (source: string, url: string, init?: RequestInit) => {
    calls.push({ source, url, body: init?.body ? String(init.body) : undefined });
    await opts.hold?.[source];
    if (source === 'anilist') {
      const q = String(init?.body ?? '');
      const media = (type: 'ANIME' | 'MANGA') => type === 'ANIME'
        ? [{ id: 16498, title: { english: 'Attack on Titan' }, format: 'TV', countryOfOrigin: 'JP', episodes: 25, coverImage: {}, startDate: { year: 2013 }, synonyms: [] },
           { id: 20958, title: { english: 'Attack on Titan Season 2' }, format: 'TV', countryOfOrigin: 'JP', episodes: 12, coverImage: {}, startDate: { year: 2017 }, synonyms: [] }]
        : [{ id: 53390, title: { english: 'Attack on Titan' }, format: 'MANGA', countryOfOrigin: 'JP', coverImage: {}, startDate: { year: 2009 }, synonyms: [] },
           // A novel that slipped past the source filter: the comic leg must still drop it.
           { id: 86000, title: { english: 'Attack on Titan: Before the Fall' }, format: 'NOVEL', countryOfOrigin: 'JP', coverImage: {}, startDate: { year: 2011 }, synonyms: [] }];
      const novels = [{ id: 86000, title: { english: 'Attack on Titan: Before the Fall' }, format: 'NOVEL', countryOfOrigin: 'JP', coverImage: {}, startDate: { year: 2011 }, synonyms: [] }];
      const data: Record<string, unknown> = {};
      if (q.includes('anime: Page')) data.anime = { media: media('ANIME') };
      if (q.includes('comic: Page')) data.comic = { media: media('MANGA') };
      if (q.includes('novel: Page')) data.novel = { media: novels };
      return res(200, { data });
    }
    if (source === 'tmdb') {
      if (opts.tmdbDown) return res(500, {});
      return res(200, { results: [
        { media_type: 'tv', id: 1429, name: 'Attack on Titan', original_name: '進撃の巨人', first_air_date: '2013-04-07', origin_country: ['JP'], genre_ids: [16, 10759] },
        { media_type: 'tv', id: 999, name: 'Attack on Titan (live talk show)', first_air_date: '2019-01-01', origin_country: ['US'], genre_ids: [10767] },
        { media_type: 'movie', id: 7, title: 'Attack on Titan', release_date: '2015-08-01', original_language: 'ja', genre_ids: [28] },
        { media_type: 'person', id: 5, name: 'Someone' },
      ] });
    }
    if (source === 'mangaupdates') return res(200, { results: [
      { record: { series_id: 9, title: 'Attack on Titan', type: 'Manga' } },
      { record: { series_id: 10, title: 'Attack on Titan: Before the Fall', type: 'Novel' } },
    ] });
    if (source === 'mangadex') return res(200, { data: [] });
    if (source === 'tvmaze') return res(200, [{ show: { id: 919, name: 'Attack on Titan', premiered: '2013-04-07', language: 'Japanese', status: 'Ended' } }]);
    return res(404, {});
  };
  return { calls, d: { supabase: null, pacedFetch, env: () => 'k', cacheWrites: false } };
}
const count = (calls: Array<{ source: string }>, s: string) => calls.filter((c) => c.source === s).length;

beforeEach(() => resetFindCache());

describe('find (the add box, one call)', () => {
  it('all four legs cost one AniList request, one TMDB request, and no MangaUpdates lookups', async () => {
    const u = upstream();
    const r = await find(u.d as never, 'Attack on Titan', ['comic', 'anime', 'tv', 'film'], 6);
    expect(count(u.calls, 'anilist')).toBe(1);
    expect(count(u.calls, 'tmdb')).toBe(1);
    expect(count(u.calls, 'mangaupdates')).toBe(1); // the search only; details come on tap
    expect(u.calls.some((c) => c.source === 'jikan')).toBe(false);
    // anime: the TMDB show, with AniList's seasons folded in
    const anime = r.legs.anime!.candidates;
    expect(anime).toHaveLength(1);
    expect(anime[0]).toMatchObject({ source: 'tmdb', source_id: '1429', leg: 'anime', kind: 'episodes', medium: 'anime' });
    expect(anime[0].parts!.map((p) => p.source_id)).toEqual(['16498', '20958']);
    // tv: the animated show went to anime, not here twice; film: the movie; comic: chapters
    // (his exact title first: the TVmaze listing outranks the talk show of a longer name)
    expect(r.legs.tv!.candidates.map((c) => `${c.source}:${c.source_id}`)).toEqual(['tvmaze:919', 'tmdb:999']);
    expect(r.legs.film!.candidates[0]).toMatchObject({ source_id: '7', kind: 'one-shot', leg: 'film' });
    expect(r.legs.comic!.candidates.every((c) => c.kind === 'chapters')).toBe(true);
  });

  it('a scoped search asks only that family\'s sources', async () => {
    const u = upstream();
    const r = await find(u.d as never, 'Attack on Titan', ['comic'], 6);
    expect(Object.keys(r.legs)).toEqual(['comic']);
    expect(count(u.calls, 'tmdb') + count(u.calls, 'tvmaze')).toBe(0);
    expect(u.calls.find((c) => c.source === 'anilist')!.body).not.toContain('anime: Page');
  });

  it('screen alone keeps an animated show in tv (nobody asked for the anime leg)', async () => {
    const u = upstream();
    const r = await find(u.d as never, 'Attack on Titan', ['tv', 'film'], 6);
    expect(r.legs.tv!.candidates.some((c) => c.source_id === '1429')).toBe(true);
  });

  it('country narrows AniList at the source and filters the rest', async () => {
    const u = upstream();
    const r = await find(u.d as never, 'Attack on Titan', ['anime', 'tv'], 6, 'CN');
    expect(u.calls.find((c) => c.source === 'anilist')!.body).toContain('countryOfOrigin: $c');
    expect(r.legs.tv!.candidates).toHaveLength(0); // US and JP shows are out of scope
  });

  it('a failed source is reported per leg; the other legs still answer', async () => {
    const u = upstream({ tmdbDown: true });
    const r = await find(u.d as never, 'Attack on Titan', ['anime', 'film'], 6);
    expect(r.legs.anime!.sources.find((s) => s.source === 'tmdb')!.state).toBe('error');
    expect(r.legs.anime!.candidates.length).toBe(2); // AniList's seasons, uncollapsed
    expect(r.legs.film!.sources[0].state).toBe('error');
  });

  it('handleV2 find: a repeat is served from the cache; an incomplete answer is not cached', async () => {
    const url = (q: Record<string, string>) => new URL(`https://x/?${new URLSearchParams(q)}`);
    const u = upstream();
    const first = await (await handleV2('find', url({ action: 'find', q: 'Attack on Titan', family: 'all' }), {}, u.d as never)).json();
    const n = u.calls.length;
    const again = await (await handleV2('find', url({ action: 'find', q: '  attack on  titan ', family: 'all' }), {}, u.d as never)).json();
    expect(first.cached).toBe(false);
    expect(again.cached).toBe(true);
    expect(u.calls.length).toBe(n);
    expect(again.legs).toEqual(first.legs);

    const down = upstream({ tmdbDown: true });
    await handleV2('find', url({ action: 'find', q: 'x', family: 'screen' }), {}, down.d as never);
    const r = await handleV2('find', url({ action: 'find', q: 'x', family: 'screen' }), {}, down.d as never);
    expect((await r.json()).cached).toBe(false);
  });

  it('onPartial: while AniList waits, the others\' answers go out first, AniList\'s lane left out', async () => {
    let open!: () => void;
    const u = upstream({ hold: { anilist: new Promise<void>((r) => { open = r; }) } });
    const partials: Array<Parameters<NonNullable<Parameters<typeof find>[5]>>[0]> = [];
    const done = find(u.d as never, 'Attack on Titan', ['comic', 'anime', 'tv', 'film'], 6, null, (p) => partials.push(p));
    await new Promise((r) => setTimeout(r, 20));
    expect(partials).toHaveLength(1);
    const p = partials[0].legs;
    expect(p.comic!.sources.map((s) => s.source)).toEqual(['mangaupdates', 'mangadex']);
    expect(p.comic!.candidates.every((c) => c.source !== 'anilist')).toBe(true);
    expect(p.anime!.sources.map((s) => s.source)).toEqual(['tmdb']);
    expect(p.tv!.sources.map((s) => s.source)).toEqual(['tmdb', 'tvmaze']); // no AniList lane: already final
    open();
    const r = await done;
    expect(partials).toHaveLength(1);
    expect(r.legs.comic!.sources.map((s) => s.source)).toContain('anilist');
    expect(r.legs.anime!.candidates[0].parts!.map((x) => x.source_id)).toEqual(['16498', '20958']);
  });

  it('onPartial: none when AniList answers before the others, or when AniList isn\'t asked', async () => {
    let open!: () => void;
    const u = upstream({ hold: { tmdb: new Promise<void>((r) => { open = r; }) } });
    const partials: unknown[] = [];
    const done = find(u.d as never, 'Attack on Titan', ['comic', 'anime'], 6, null, (p) => partials.push(p));
    await new Promise((r) => setTimeout(r, 20));
    open();
    await done;
    expect(partials).toHaveLength(0);
    const v = upstream();
    await find(v.d as never, 'Attack on Titan', ['tv', 'film'], 6, null, (p) => partials.push(p));
    expect(partials).toHaveLength(0);
  });

  it('handleV2 find stream=1: NDJSON, the partial line then the complete one (status inside); only the complete one is cached', async () => {
    const url = (q: Record<string, string>) => new URL(`https://x/?${new URLSearchParams(q)}`);
    let open!: () => void;
    const u = upstream({ hold: { anilist: new Promise<void>((r) => { open = r; }) } });
    const res1 = await handleV2('find', url({ action: 'find', q: 'Attack on Titan', family: 'all', stream: '1' }), {}, u.d as never);
    expect(res1.headers.get('Content-Type')).toBe('application/x-ndjson');
    setTimeout(() => open(), 20);
    const lines = (await res1.text()).trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ action: 'find', partial: true });
    expect(lines[0].legs.comic.sources.some((s: { source: string }) => s.source === 'anilist')).toBe(false);
    expect(lines[1]).toMatchObject({ action: 'find', status: 200, cached: false });
    expect(lines[1].partial).toBeUndefined();
    // The repeat is a plain JSON cache hit, whatever was asked.
    const again = await handleV2('find', url({ action: 'find', q: 'Attack on Titan', family: 'all', stream: '1' }), {}, u.d as never);
    expect(again.headers.get('Content-Type')).toBe('application/json');
    expect((await again.json()).cached).toBe(true);
  });

  it('novel leg: one AniList request (novel alias only), one MangaUpdates search, nothing else', async () => {
    const u = upstream();
    const r = await find(u.d as never, 'Attack on Titan', ['novel'], 6);
    expect(count(u.calls, 'anilist')).toBe(1);
    expect(count(u.calls, 'mangaupdates')).toBe(1);
    expect(count(u.calls, 'tmdb') + count(u.calls, 'mangadex') + count(u.calls, 'tvmaze')).toBe(0);
    const body = u.calls.find((c) => c.source === 'anilist')!.body!;
    expect(body).toContain('format_in: [NOVEL]');
    expect(body).not.toContain('comic: Page');
    // MU can't be narrowed at the source here: a wider page, routed by type.
    expect(JSON.parse(u.calls.find((c) => c.source === 'mangaupdates')!.body!).perpage).toBe(25);
    expect(Object.keys(r.legs)).toEqual(['novel']);
    expect(r.legs.novel!.candidates.map((c) => `${c.source}:${c.source_id}`)).toEqual(['anilist:86000', 'mangaupdates:10']);
    expect(r.legs.novel!.candidates.every((c) => c.leg === 'novel' && c.kind === 'chapters' && c.medium === 'novel')).toBe(true);
    expect(r.legs.novel!.sources.map((s) => s.source)).toEqual(['anilist', 'mangaupdates']);
  });

  it('comic leg never shows a novel, from any source; the AniList comic alias excludes NOVEL', async () => {
    const u = upstream();
    const r = await find(u.d as never, 'Attack on Titan', ['comic', 'novel'], 6);
    expect(count(u.calls, 'anilist')).toBe(1); // both aliases in the same request
    expect(count(u.calls, 'mangaupdates')).toBe(1);
    expect(u.calls.find((c) => c.source === 'anilist')!.body).toContain('format_not_in: [NOVEL]');
    expect(r.legs.comic!.candidates.some((c) => c.medium === 'novel')).toBe(false);
    expect(r.legs.comic!.candidates.map((c) => `${c.source}:${c.source_id}`)).toEqual(['anilist:53390', 'mangaupdates:9']);
    expect(r.legs.novel!.candidates).toHaveLength(2);
  });

  it('handleV2 find: family=novel answers (no 400); family=all stays the four legs', async () => {
    const u = upstream();
    const nov = await handleV2('find', new URL('https://x/?action=find&q=Attack%20on%20Titan&family=novel'), {}, u.d as never);
    expect(nov.status).toBe(200);
    expect(Object.keys((await nov.json()).legs)).toEqual(['novel']);
    const all = await handleV2('find', new URL('https://x/?action=find&q=Attack%20on%20Titan&family=all'), {}, u.d as never);
    expect(Object.keys((await all.json()).legs)).toEqual(['comic', 'anime', 'tv', 'film']);
    const other = await handleV2('find', new URL('https://x/?action=find&q=a&family=other'), {}, u.d as never);
    expect(other.status).toBe(400); // 'other' never searches
  });

  it('handleV2 find: legs or family required; unknown legs ignored', async () => {
    const u = upstream();
    const bad = await handleV2('find', new URL('https://x/?action=find&q=a&legs=nope'), {}, u.d as never);
    expect(bad.status).toBe(400);
    const ok = await handleV2('find', new URL('https://x/?action=find&q=a&legs=film,nope'), {}, u.d as never);
    expect(Object.keys((await ok.json()).legs)).toEqual(['film']);
  });
});

describe('anime\'s second source in action=search', () => {
  it('type=anime also asks TMDB, keeping animated shows from anime countries only', async () => {
    const u = upstream();
    // searchTMDB uses /search/tv; the fake answers any TMDB call with the same rows.
    const r = await searchAll(u.d as never, 'Attack on Titan', 'anime', 6);
    const t = r.candidates.filter((c) => c.source === 'tmdb');
    expect(t.map((c) => c.source_id)).toEqual(['1429']);
    expect(t[0].medium).toBe('anime');
    expect(r.sources.map((s) => s.source)).toEqual(['anilist', 'tmdb']);
  });
});

describe('detail dry=1', () => {
  it('fetches and returns, but writes nothing', async () => {
    let upserts = 0;
    const supabase = { from: () => ({ upsert: async () => { upserts++; return { error: null }; } }) };
    const pacedFetch = async () => res(200, { id: 919, name: 'Attack on Titan', premiered: '2013-04-07', _embedded: { episodes: [] } });
    const d = { supabase, pacedFetch, env: () => 'k' };
    const go = (dry: boolean) => handleV2('detail', new URL(`https://x/?action=detail&source=tvmaze&id=919&type=anime${dry ? '&dry=1' : ''}`), {}, d as never);
    expect((await (await go(true)).json()).detail.source_id).toBe('919');
    expect(upserts).toBe(0);
    await go(false);
    expect(upserts).toBe(1);
  });
});
