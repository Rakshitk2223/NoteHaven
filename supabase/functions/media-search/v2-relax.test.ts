import { describe, it, expect, beforeEach } from 'vitest';
import { find, handleV2, resetFindCache } from './v2';

// Invented titles only. AniList's own search returns nothing for a typo; the
// relaxed second request asks shorter forms and a close TMDB hit's titles.
const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const media = (id: number, english: string, type: 'ANIME' | 'MANGA' = 'ANIME', romaji?: string) => ({
  id, title: { english, romaji }, format: type === 'ANIME' ? 'TV' : 'MANHWA', countryOfOrigin: type === 'ANIME' ? 'JP' : 'KR',
  episodes: 12, coverImage: {}, startDate: { year: 2020 }, synonyms: [], relations: { edges: [] },
});
// What AniList "knows": it answers a query only when it is a word-prefix of a known title.
const KNOWN = { ANIME: [media(9001, 'Lantern Court Chronicles'), media(9002, 'Glass Orchard', 'ANIME', 'Garasu no Kajuen')], MANGA: [media(8001, 'Ember Pact Saga', 'MANGA')] };
const lookup = (q: string, type: 'ANIME' | 'MANGA') =>
  KNOWN[type].filter((m) => [m.title.english, m.title.romaji].filter(Boolean).some((t) => norm(t!).startsWith(norm(q))));

function upstream(opts: { tmdb?: unknown[]; failRelax?: boolean } = {}) {
  const calls: Array<{ source: string; body?: string }> = [];
  const pacedFetch = async (source: string, _url: string, init?: RequestInit) => {
    calls.push({ source, body: init?.body ? String(init.body) : undefined });
    if (source === 'anilist') {
      if (opts.failRelax && calls.filter((c) => c.source === 'anilist').length % 2 === 0) return res(500, {});
      const { query, variables } = JSON.parse(String(init?.body));
      const data: Record<string, unknown> = {};
      for (const m of (query as string).matchAll(/(\w+): Page\(perPage: \S+\) \{ media\(search: \$(\w+), type: (ANIME|MANGA)/g)) {
        data[m[1]] = { media: lookup(variables[m[2]], m[3] as 'ANIME' | 'MANGA') };
      }
      return res(200, { data });
    }
    if (source === 'tmdb') return res(200, { results: opts.tmdb ?? [] });
    if (source === 'mangaupdates') return res(200, { results: [] });
    if (source === 'mangadex') return res(200, { data: [] });
    return res(404, {});
  };
  return { calls, d: { supabase: null, pacedFetch, env: () => 'k', cacheWrites: false } };
}
const aniCalls = (calls: Array<{ source: string }>) => calls.filter((c) => c.source === 'anilist').length;

beforeEach(() => resetFindCache());

describe('find: the relaxed second search', () => {
  it('a typo AniList finds nothing for: one more request, shorter forms, a close match marked as such', async () => {
    const u = upstream();
    const r = await find(u.d as never, 'Lantern Court Chronicels', ['anime'], 6); // two letters swapped
    expect(aniCalls(u.calls)).toBe(2);
    const second = JSON.parse(u.calls.filter((c) => c.source === 'anilist')[1].body!);
    expect(Object.values(second.variables)).toContain('lantern court'); // the shorter form drops the misspelt word
    expect(r.legs.anime!.relaxed).toBe(true);
    expect(r.legs.anime!.candidates.map((c) => `${c.source_id}:${c.match}`)).toEqual(['9001:close']);
  });

  it('only close matches are kept: an unrelated title the short query also hits is dropped', async () => {
    const u = upstream();
    const r = await find(u.d as never, 'Glass Orchestra Tales', ['anime'], 6); // "glass" hits Glass Orchard
    expect(aniCalls(u.calls)).toBe(2);
    expect(r.legs.anime!.candidates).toEqual([]);
    expect(r.legs.anime!.relaxed).toBeUndefined();
  });

  it('never runs when the first pass found something', async () => {
    const u = upstream();
    const r = await find(u.d as never, 'Lantern Court', ['anime'], 6);
    expect(aniCalls(u.calls)).toBe(1);
    expect(r.legs.anime!.candidates[0].match).toBeUndefined();
    expect(r.legs.anime!.relaxed).toBeUndefined();
  });

  it('a close TMDB hit lends its titles: his English typo finds the entry AniList lists under its romaji name', async () => {
    const u = upstream({ tmdb: [
      { media_type: 'tv', id: 77, name: 'The Glass Orchard', original_name: 'Garasu no Kajuen', first_air_date: '2020-01-01', origin_country: ['US'], genre_ids: [16] },
    ] });
    const r = await find(u.d as never, 'The Glass Orchad', ['anime'], 6); // a letter dropped
    const second = JSON.parse(u.calls.filter((c) => c.source === 'anilist')[1].body!);
    expect(Object.values(second.variables)).toContain('Garasu no Kajuen');
    expect(r.legs.anime!.candidates.some((c) => c.source_id === '9002' && c.match === 'close')).toBe(true);
  });

  it('comics too, from the shorter forms alone (no TMDB call for a comic search)', async () => {
    const u = upstream();
    const r = await find(u.d as never, 'Ember Pact Sagas', ['comic'], 6);
    expect(u.calls.some((c) => c.source === 'tmdb')).toBe(false);
    expect(aniCalls(u.calls)).toBe(2);
    expect(r.legs.comic!.candidates.filter((c) => c.source === 'anilist').map((c) => `${c.source_id}:${c.match}`)).toEqual(['8001:close']);
  });

  it('handleV2: the relaxed answer is a normal 200 and says so per leg', async () => {
    const u = upstream();
    const body = await (await handleV2('find', new URL('https://x/?action=find&q=Lantern%20Court%20Chronicels&family=anime'), {}, u.d as never)).json();
    expect(body.legs.anime.relaxed).toBe(true);
    expect(body.legs.anime.candidates[0].match).toBe('close');
  });

  it('a relaxed search that fails is not cached: the same typo asks again instead of "nothing" for 10 min', async () => {
    const u = upstream({ failRelax: true });
    const ask = async () => (await handleV2('find', new URL('https://x/?action=find&q=Lantern%20Court%20Chronicels&family=anime'), {}, u.d as never)).json();
    expect((await ask()).cached).toBe(false);
    expect((await ask()).cached).toBe(false);
    expect(aniCalls(u.calls)).toBe(4);
  });
});

describe('find: exact titles first, and no second pass when one is already found', () => {
  const anilistStub = (pages: Record<string, unknown[]>) => {
    const calls: Array<{ source: string; body?: string }> = [];
    const pacedFetch = async (source: string, url: string, init?: RequestInit) => {
      calls.push({ source, body: init?.body ? String(init.body) : undefined });
      if (source === 'anilist') {
        const { query } = JSON.parse(String(init?.body));
        const data: Record<string, unknown> = {};
        for (const m of (query as string).matchAll(/(\w+): Page\(/g)) data[m[1]] = { media: pages[m[1]] ?? [] };
        return res(200, { data });
      }
      if (source === 'tmdb') return res(200, { results: pages.tmdb ?? [] });
      if (source === 'mangaupdates') return res(200, { results: pages.mu ?? [] });
      if (source === 'tvmaze') return res(200, pages.tvmaze ?? []);
      return res(200, { data: [] });
    };
    return { calls, d: { supabase: null, pacedFetch, env: () => 'k', cacheWrites: false } };
  };

  it('a film typed by its English name: the exact film is first, marked exact, above the source\'s own #1', async () => {
    const u = anilistStub({ anime: [
      { id: 501, title: { english: 'Mountain Spring Water Special' }, synonyms: ['Your Name'], format: 'SPECIAL', countryOfOrigin: 'JP', coverImage: {}, startDate: { year: 2016 } },
      { id: 502, title: { english: 'Your Name.' }, format: 'MOVIE', countryOfOrigin: 'JP', coverImage: {}, startDate: { year: 2016 } },
    ] });
    const r = await find(u.d as never, 'Your Name', ['anime'], 6);
    // Both carry the typed name, one only as a synonym (the production case on v32):
    // the row whose OWN title it is comes first, whatever the source's order.
    expect(r.legs.anime!.candidates.every((c) => c.exact === true)).toBe(true);
    expect(r.legs.anime!.candidates.map((c) => c.source_id)).toEqual(['502', '501']);
    resetFindCache();
    const r2 = await find(u.d as never, 'your name.', ['anime'], 6);
    expect(r2.legs.anime!.candidates.map((c) => c.source_id)).toEqual(['502', '501']);
    const only = anilistStub({ anime: [
      { id: 501, title: { english: 'Mountain Spring Water Special' }, format: 'SPECIAL', countryOfOrigin: 'JP', coverImage: {}, startDate: { year: 2016 } },
      { id: 502, title: { english: 'Your Name.' }, format: 'MOVIE', countryOfOrigin: 'JP', coverImage: {}, startDate: { year: 2016 } },
    ] });
    resetFindCache();
    const r3 = await find(only.d as never, 'Your Name', ['anime'], 6);
    expect(r3.legs.anime!.candidates.map((c) => `${c.source_id}:${c.exact ?? '-'}`)).toEqual(['502:true', '501:-']);
  });

  it('a famous series typed unscoped: its tv row is exact; the comic leg holds no exact row; no second AniList request', async () => {
    const u = anilistStub({
      tmdb: [{ media_type: 'tv', id: 1396, name: 'Breaking Bad', original_name: 'Breaking Bad', first_air_date: '2008-01-20', origin_country: ['US'], genre_ids: [18] }],
      mu: [{ record: { series_id: 1, title: 'Breaking News', type: 'Manhwa' } }, { record: { series_id: 2, title: 'The Breaking', type: 'Manga' } }],
    });
    const r = await find(u.d as never, 'Breaking Bad', ['comic', 'anime', 'tv', 'film'], 6);
    expect(r.legs.tv!.candidates[0]).toMatchObject({ source_id: '1396', exact: true });
    expect(r.legs.comic!.candidates.some((c) => c.exact)).toBe(false);
    expect(u.calls.filter((c) => c.source === 'anilist')).toHaveLength(1); // comic + anime were empty, but the exact tv row means no relaxed pass
    expect(r.legs.anime!.relaxed).toBeUndefined();
  });

  it('the relaxed pass still runs when nothing anywhere is exact; and an exact row it finds is never "close"', async () => {
    const u = upstream();
    const r = await find(u.d as never, 'Lantern Court Chronicels', ['anime', 'tv'], 6);
    expect(u.calls.filter((c) => c.source === 'anilist')).toHaveLength(2);
    expect(r.legs.anime!.candidates[0]).toMatchObject({ source_id: '9001', match: 'close' });
    // AniList's first pass misses (punctuation), the relaxed pass finds the very title: exact, never "close".
    const v = anilistStub({ anime: [], r0_anime: [
      { id: 9301, title: { english: 'Lantern Court: Ember!' }, format: 'TV', countryOfOrigin: 'JP', coverImage: {}, startDate: { year: 2020 } },
    ] });
    resetFindCache();
    const e = await find(v.d as never, 'Lantern Court Ember', ['anime'], 6);
    expect(e.legs.anime!.relaxed).toBe(true);
    expect(e.legs.anime!.candidates[0]).toMatchObject({ source_id: '9301', exact: true });
    expect(e.legs.anime!.candidates[0].match).toBeUndefined();
  });
});

describe('find: Kitsu lends the spelling, and unrelated first-pass rows still trigger the second pass', () => {
  // Invented titles. AniList answers a query only for a word-prefix of a known title (as above).
  const kitsuStub = (kitsu: Record<string, unknown[]>, first: Record<string, unknown[]> = {}) => {
    const calls: Array<{ source: string; url: string; body?: string }> = [];
    const pacedFetch = async (source: string, url: string, init?: RequestInit) => {
      calls.push({ source, url, body: init?.body ? String(init.body) : undefined });
      if (source === 'anilist') {
        const { query, variables } = JSON.parse(String(init?.body));
        const data: Record<string, unknown> = {};
        for (const m of (query as string).matchAll(/(\w+): Page\(perPage: \S+\) \{ media\(search: \$(\w+), type: (ANIME|MANGA)/g)) {
          data[m[1]] = { media: first[m[1]] ?? lookup(variables[m[2]], m[3] as 'ANIME' | 'MANGA') };
        }
        return res(200, { data });
      }
      if (source === 'kitsu') {
        const text = decodeURIComponent(new URL(url).searchParams.get('filter[text]') ?? '');
        return res(200, { data: (kitsu[text] ?? []).map((t) => ({ attributes: t })) });
      }
      if (source === 'tmdb') return res(200, { results: [] });
      if (source === 'mangaupdates') return res(200, { results: [] });
      return res(200, { data: [] });
    };
    return { calls, d: { supabase: null, pacedFetch, env: () => 'k', cacheWrites: false } };
  };

  it('a typo no shorter form fixes (a missing space): Kitsu\'s close hit is asked for by name and found', async () => {
    const u = kitsuStub({ Glasorchard: [{ canonicalTitle: 'Glass Orchard', titles: { en_jp: 'Garasu no Kajuen' } }] });
    const r = await find(u.d as never, 'Glasorchard', ['anime'], 6);
    const second = JSON.parse(u.calls.filter((c) => c.source === 'anilist')[1].body!);
    expect(Object.values(second.variables)).toContain('Glass Orchard');
    expect(r.legs.anime!.candidates.map((c) => `${c.source_id}:${c.match}`)).toEqual(['9002:close']);
  });

  it('a dictionary-word typo ("orchad" for the title) whose first pass returns OTHER titles still gets the second pass, close rows first', async () => {
    const other = { id: 7777, title: { english: 'I Like Orchards' }, format: 'TV', countryOfOrigin: 'JP', coverImage: {}, startDate: { year: 2001 }, relations: { edges: [] } };
    const u = kitsuStub({ Glassorchrd: [{ canonicalTitle: 'Glass Orchard', titles: { en: 'Glass Orchard' } }] }, { anime: [other] });
    const r = await find(u.d as never, 'Glassorchrd', ['anime'], 6);
    expect(u.calls.filter((c) => c.source === 'kitsu').length).toBeGreaterThan(0);
    expect(u.calls.filter((c) => c.source === 'anilist')).toHaveLength(2);
    const ids = r.legs.anime!.candidates.map((c) => `${c.source_id}:${c.match ?? '-'}`);
    expect(ids[0]).toBe('9002:close');
    expect(ids).toContain('7777:-'); // the first pass's other title is kept, below
  });

  it('Kitsu\'s #1 lends even when his wording differs; it comes back as a close match, never exact', async () => {
    const u = kitsuStub({ 'Crystal Grove Story': [{ canonicalTitle: 'Glass Orchard', titles: { en: 'Glass Orchard' } }] });
    const r = await find(u.d as never, 'Crystal Grove Story', ['anime'], 6);
    expect(r.legs.anime!.candidates.map((c) => `${c.source_id}:${c.match ?? '-'}:${c.exact ?? '-'}`)).toEqual(['9002:close:-']);
  });

  it('Kitsu down: the second pass still runs on the shorter forms alone', async () => {
    const u = upstream(); // answers kitsu with a 404
    const r = await find(u.d as never, 'Lantern Court Chronicels', ['anime'], 6);
    expect(r.legs.anime!.candidates[0]).toMatchObject({ source_id: '9001', match: 'close' });
  });
});
