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

function upstream(opts: { tmdb?: unknown[] } = {}) {
  const calls: Array<{ source: string; body?: string }> = [];
  const pacedFetch = async (source: string, _url: string, init?: RequestInit) => {
    calls.push({ source, body: init?.body ? String(init.body) : undefined });
    if (source === 'anilist') {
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
});
