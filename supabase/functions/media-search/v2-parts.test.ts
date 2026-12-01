import { describe, it, expect, beforeEach } from 'vitest';
import { collapseFranchises, handleV2, resetPartsColumns, walkParts } from './v2';
import { FRANCHISE_RELATIONS, franchiseEdges, isClosed, linkGroups, reachable, startKey, type AniRel } from './parts';

// Invented franchises (no real titles): later seasons carry their OWN names,
// sharing nothing with season 1, which is exactly what the name fold misses.
const al = (id: number, title: string, format: string, year: number, episodes: number | null = 12, country = 'JP') => ({
  source: 'anilist' as const, source_id: String(id), title, alt_titles: [title], cover: `https://img/al/${id}`, cover_copy_from: null,
  year, authors: [], format, medium: 'anime' as const, country, status: 'completed' as const, chapters: null, episodes,
  latest_chapter: null, score: null, url: `https://anilist.co/anime/${id}`,
});
const tv = (id: number, title: string, year: number, country = 'JP') => ({
  source: 'tmdb' as const, source_id: String(id), title, alt_titles: [title], cover: `https://img/tmdb/${id}`, cover_copy_from: null,
  year, authors: [], format: 'TV', medium: 'anime' as const, country, status: null, chapters: null, episodes: null,
  latest_chapter: null, score: null, url: `https://www.themoviedb.org/tv/${id}`,
});
// Built the way find builds it (franchiseEdges' filter): a spin-off link never counts.
const rel = (entries: Array<[number, number, Array<[string, number]>]>) =>
  new Map<string, AniRel>(entries.map(([id, start, es]) => [String(id), { start, edges: es.filter(([type]) => FRANCHISE_RELATIONS.has(type)).map(([type, to]) => ({ type, id: String(to) })) }]));

// "Lantern Court": S1, then "Ember Pact" (S2), a movie "Night of Ash", an OVA
// "Lantern Tales", and a spin-off "Chibi Court!" that is NOT part of the show.
const LANTERN = rel([
  [9001, 20190405, [['SEQUEL', 9002], ['SIDE_STORY', 9004], ['SPIN_OFF', 9005]]],
  [9002, 20210110, [['PREQUEL', 9001], ['SEQUEL', 9003]]],
  [9003, 20220701, [['PREQUEL', 9002]]],
  [9004, 20200301, [['PARENT', 9001]]],
  [9005, 20200801, [['PARENT', 9001]]], // a spin-off's own link back: must not pull it in
]);
const lanternPage = [
  al(9002, 'Ember Pact', 'TV', 2021), al(9001, 'Lantern Court', 'TV', 2019), al(9003, 'Night of Ash', 'Movie', 2022, 1),
  al(9004, 'Lantern Tales', 'OVA', 2020, 2), al(9005, 'Chibi Court!', 'TV Short', 2020),
];

describe('parts.ts (pure)', () => {
  it('franchiseEdges keeps sequel / prequel / side story / parent / summary to anime only', () => {
    const m = { relations: { edges: [
      { relationType: 'SEQUEL', node: { id: 2, type: 'ANIME' } },
      { relationType: 'SPIN_OFF', node: { id: 3, type: 'ANIME' } },
      { relationType: 'ADAPTATION', node: { id: 4, type: 'MANGA' } },
      { relationType: 'SUMMARY', node: { id: 5, type: 'ANIME' } },
      { relationType: 'SEQUEL', node: { id: 2, type: 'ANIME' } },
    ] } };
    expect(franchiseEdges(m)).toEqual([{ type: 'SEQUEL', id: '2' }, { type: 'SUMMARY', id: '5' }]);
  });
  it('startKey sorts by full date; unknown sorts last', () => {
    expect(startKey({ year: 2021, month: 1, day: 10 })).toBe(20210110);
    expect(startKey({ year: 2021 })).toBeLessThan(startKey({ year: 2021, month: 2 }));
    expect(startKey(null)).toBe(Number.MAX_SAFE_INTEGER);
  });
  it('linkGroups, isClosed and reachable', () => {
    const e = new Map([['a', [{ type: 'SEQUEL', id: 'b' }]], ['b', [{ type: 'PREQUEL', id: 'a' }, { type: 'SEQUEL', id: 'z' }]], ['c', []]]);
    expect(linkGroups(['a', 'b', 'c'], e)).toEqual([['a', 'b'], ['c']]);
    expect(isClosed(['a', 'b'], e)).toBe(false); // b goes on to z
    expect(isClosed(['a'], new Map([['a', []]]))).toBe(true);
    expect(isClosed(['a', 'q'], e)).toBe(false); // q's links unknown: never claim a total
    expect(reachable('a', e)).toEqual({ members: ['a', 'b', 'z'], frontier: ['z'] });
  });
});

describe('find: the link fold (one row per show, whatever the seasons are called)', () => {
  it('a season, a movie and an OVA with their own names join the show; the spin-off stays its own row', () => {
    const out = collapseFranchises(lanternPage, [tv(5001, 'Lantern Court', 2019)], LANTERN);
    const show = out.find((c) => c.source_id === '5001')!;
    expect(show.parts!.map((p) => p.source_id)).toEqual(['9001', '9004', '9002', '9003']); // release order
    expect(show.parts!.map((p) => p.order)).toEqual([1, 2, 3, 4]);
    expect(show.parts![2]).toMatchObject({ key: 'anilist:9002', title: 'Ember Pact', format: 'TV', cover: 'https://img/al/9002', year: 2021, episodes: 12 });
    expect(show.parts_seen).toBe(4);
    expect(show.parts_total).toBe(4); // every link stays inside: the page saw it all
    expect(out.map((c) => c.source_id)).toEqual(['5001', '9005']); // the show takes its best-ranked member's place
  });

  it('a sequel outside the page: the parts seen are folded, and NO total is claimed', () => {
    const page = lanternPage.filter((c) => c.source_id !== '9003');
    const show = collapseFranchises(page, [tv(5001, 'Lantern Court', 2019)], LANTERN).find((c) => c.source_id === '5001')!;
    expect(show.parts!.map((p) => p.source_id)).toEqual(['9001', '9004', '9002']);
    expect(show.parts_seen).toBe(3);
    expect(show.parts_total).toBeNull();
  });

  it('no TMDB show (a donghua TMDB does not list): linked entries still become one row, led by season 1', () => {
    const page = [al(9102, 'Crimson Tides of Yunlan', 'ONA', 2022, 26, 'CN'), al(9101, 'Jade Rivers', 'ONA', 2020, 26, 'CN'), al(9200, 'Unrelated Show', 'ONA', 2021, 12, 'CN')];
    const r = rel([[9101, 20200101, [['SEQUEL', 9102]]], [9102, 20220101, [['PREQUEL', 9101]]], [9200, 20210101, []]]);
    const out = collapseFranchises(page, [], r);
    expect(out.map((c) => c.source_id)).toEqual(['9101', '9200']);
    expect(out[0].parts!.map((p) => p.source_id)).toEqual(['9101', '9102']);
    expect(out[0].parts_total).toBe(2);
    expect(out[1].parts).toBeUndefined();
  });

  it('one show TMDB lists twice under the same name merges when its parts are linked; a differently named sequel show stays apart', () => {
    const page = [al(126403, 'Link Click', 'ONA', 2021, 11, 'CN'), al(191832, 'Link Click Season 3', 'ONA', 2026, 12, 'CN')];
    const r = rel([[126403, 20210430, [['SEQUEL', 191832]]], [191832, 20260101, [['PREQUEL', 126403]]]]);
    const out = collapseFranchises(page, [tv(123542, 'LINK CLICK', 2021, 'CN'), tv(314000, 'Link Click', 2026, 'CN')], r);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ source_id: '123542', also: [{ source: 'tmdb', source_id: '314000' }] });
    expect(out[0].parts!.map((p) => p.source_id)).toEqual(['126403', '191832']);

    const sl = [al(101920, 'Soul Land', 'ONA', 2018, 26, 'CN'), al(500001, 'Douluo Dalu 2', 'ONA', 2023, 26, 'CN')];
    const slr = rel([[101920, 20180120, [['SEQUEL', 500001]]], [500001, 20230624, [['PREQUEL', 101920]]]]);
    const kept = collapseFranchises(sl, [tv(76572, 'Soul Land', 2018, 'CN'), tv(228429, 'Soul Land 2: The Peerless Tang Clan', 2023, 'CN')], slr);
    expect(kept.map((c) => c.source_id).sort()).toEqual(['228429', '76572']);
  });

  it('without links (an older edge, a failed field) the name fold behaves exactly as before', () => {
    const out = collapseFranchises(lanternPage, [tv(5001, 'Lantern Court', 2019)]);
    expect(out.find((c) => c.source_id === '5001')!.parts!.map((p) => p.source_id)).toEqual(['9001']);
    expect(out.find((c) => c.source_id === '5001')!.parts_total).toBeNull();
  });
});

// A fake AniList for the walk: a six-part chain 1 → 6 plus an adult side story.
const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const CHAIN: Record<number, { links: Array<[string, number]>; start: number; format: string; adult?: boolean }> = {
  1: { links: [['SEQUEL', 2], ['SIDE_STORY', 7]], start: 2015, format: 'TV' },
  2: { links: [['PREQUEL', 1], ['SEQUEL', 3]], start: 2016, format: 'TV' },
  3: { links: [['PREQUEL', 2], ['SEQUEL', 4]], start: 2017, format: 'MOVIE' },
  4: { links: [['PREQUEL', 3], ['SEQUEL', 5]], start: 2018, format: 'TV' },
  5: { links: [['PREQUEL', 4], ['SEQUEL', 6]], start: 2019, format: 'ONA' },
  6: { links: [['PREQUEL', 5]], start: 2020, format: 'SPECIAL' },
  7: { links: [['PARENT', 1]], start: 2015, format: 'OVA', adult: true },
};
const idsOnly = (id: number) => ({ id, type: 'ANIME', relations: undefined });
const full = (id: number, depth: number): unknown => ({
  id, type: 'ANIME', format: CHAIN[id].format, episodes: 12, status: 'FINISHED', isAdult: !!CHAIN[id].adult,
  siteUrl: `https://anilist.co/anime/${id}`, countryOfOrigin: 'JP', title: { english: `Invented Part ${id}` },
  coverImage: { large: `https://img/al/${id}` }, startDate: { year: CHAIN[id].start, month: 1, day: 1 },
  relations: { edges: CHAIN[id].links.map(([t, to]) => ({ relationType: t, node: depth > 0 ? full(to, depth - 1) : idsOnly(to) })) },
});
function fakeAniList(opts: { failWalk?: 'rate' } = {}) {
  const calls: number[][] = [];
  const pacedFetch = async (_s: string, _u: string, init?: RequestInit) => {
    const { variables } = JSON.parse(String(init?.body));
    if (variables.ids) {
      calls.push(variables.ids);
      if (opts.failWalk === 'rate') return res(429, {});
      return res(200, { data: { Page: { media: variables.ids.map((id: number) => full(id, 1)) } } });
    }
    calls.push([variables.id]);
    return res(200, { data: { Media: { ...(full(variables.id, 1) as object), genres: [], description: 'x' } } });
  };
  return { calls, d: { supabase: null, pacedFetch, env: () => 'k', cacheWrites: false } };
}

describe('detail: the parts walk', () => {
  it('walks a six-part chain two rings per request, in release order; the adult side story is never a part', async () => {
    const f = fakeAniList();
    const root = full(1, 1);
    const w = await walkParts(f.d as never, root, Date.now() + 60_000);
    expect(w.parts.map((p) => p.source_id)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(w.parts.map((p) => p.format)).toEqual(['TV', 'TV', 'Movie', 'TV', 'ONA', 'Special']);
    expect(w.parts[0]).toMatchObject({ key: 'anilist:1', order: 1, title: 'Invented Part 1', cover: 'https://img/al/1' });
    expect(w).toMatchObject({ complete: true, reason: null });
    expect(f.calls.length).toBe(2); // ids [3] then [5]: two requests for four more parts
  });

  it('out of time: the parts found so far, marked incomplete, with the reason', async () => {
    const f = fakeAniList();
    const w = await walkParts(f.d as never, full(1, 1), Date.now()); // no time for another call
    expect(w.parts.map((p) => p.source_id)).toEqual(['1', '2']);
    expect(w).toMatchObject({ complete: false, reason: 'budget' });
    expect(f.calls.length).toBe(0);
  });

  it('rate-limited mid-walk: usable parts, reason rate_limited', async () => {
    const f = fakeAniList({ failWalk: 'rate' });
    const w = await walkParts(f.d as never, full(1, 1), Date.now() + 60_000);
    expect(w.parts.map((p) => p.source_id)).toEqual(['1', '2']);
    expect(w).toMatchObject({ complete: false, reason: 'rate_limited' });
  });

  it('handleV2 detail (anime): parts in the reply; the walk runs inside the one detail answer', async () => {
    const f = fakeAniList();
    const r = await (await handleV2('detail', new URL('https://x/?action=detail&source=anilist&id=1&type=anime&dry=1'), {}, f.d as never)).json();
    expect(r.detail.parts.map((p: { source_id: string }) => p.source_id)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(r.detail.parts_complete).toBe(true);
  });
});

describe('detail: TMDB seasons as parts; the write survives a database without migration 32', () => {
  const tmdbShow = {
    id: 5001, name: 'Lantern Court', first_air_date: '2019-04-05', origin_country: ['JP'], genres: [{ id: 16 }],
    number_of_seasons: 2, number_of_episodes: 24,
    seasons: [
      { season_number: 0, name: 'Specials', episode_count: 3, air_date: '2020-01-01', poster_path: '/s0.jpg' },
      { season_number: 1, name: 'Season 1', episode_count: 12, air_date: '2019-04-05', poster_path: '/s1.jpg' },
      { season_number: 2, name: 'Ember Pact', episode_count: 12, air_date: '2021-01-10', poster_path: null },
      { season_number: 3, name: 'Season 3', episode_count: 0, air_date: null },
    ],
  };
  beforeEach(() => resetPartsColumns());

  function db(opts: { noPartsColumn?: boolean; stored?: { parts: unknown[]; parts_complete: boolean } } = {}) {
    const writes: Array<Record<string, unknown>> = [];
    const supabase = {
      from: () => ({
        upsert: async (row: Record<string, unknown>) => {
          if (opts.noPartsColumn && 'parts' in row) return { error: { code: 'PGRST204', message: "Could not find the 'parts' column of 'media_source_meta' in the schema cache" } };
          writes.push(row);
          return { error: null };
        },
        select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: opts.stored ?? null, error: null }) }) }) }),
      }),
    };
    return { writes, supabase };
  }
  const go = (supabase: unknown, pacedFetch: unknown, q = 'source=tmdb&id=5001&type=anime') =>
    handleV2('detail', new URL(`https://x/?action=detail&${q}`), {}, { supabase, pacedFetch, env: () => 'k' } as never);

  it('every season is a part with its own name and poster; specials last; `seasons` stays 1..N', async () => {
    const { writes, supabase } = db();
    const r = await (await go(supabase, async () => res(200, tmdbShow))).json();
    expect(r.detail.seasons.map((s: { season_number: number }) => s.season_number)).toEqual([1, 2]);
    expect(r.detail.parts.map((p: { key: string }) => p.key)).toEqual(['tmdb:s1', 'tmdb:s2', 'tmdb:s0']);
    expect(r.detail.parts[1]).toMatchObject({ title: 'Ember Pact', episodes: 12, year: 2021, format: 'Season', cover: null });
    expect(r.detail.parts[2]).toMatchObject({ format: 'Specials', cover: 'https://image.tmdb.org/t/p/w342/s0.jpg' });
    expect(writes[0]).toMatchObject({ parts_complete: true });
    expect((writes[0].parts as unknown[]).length).toBe(3);
  });

  it('before migration 32: the row is written without parts (once learned, no retry per call)', async () => {
    const { writes, supabase } = db({ noPartsColumn: true });
    await go(supabase, async () => res(200, tmdbShow));
    await go(supabase, async () => res(200, tmdbShow));
    expect(writes).toHaveLength(2);
    expect(writes.every((w) => !('parts' in w))).toBe(true);
    expect(writes[0]).toMatchObject({ source: 'tmdb', source_id: '5001' });
  });

  it('a walk cut short never shrinks a stored list that a full walk built', async () => {
    const { writes, supabase } = db({ stored: { parts: [1, 2, 3, 4, 5, 6], parts_complete: true } });
    const f = fakeAniList({ failWalk: 'rate' });
    const r = await (await go(supabase, f.d.pacedFetch, 'source=anilist&id=1&type=anime')).json();
    expect(r.detail.parts_complete).toBe(false);
    expect(r.detail.parts_pending_reason).toBe('rate_limited');
    expect(writes).toHaveLength(1);
    expect('parts' in writes[0]).toBe(false); // stored complete list kept
  });
});

describe('find asks for the links in the same single request', () => {
  it('the anime page carries relations and full start dates; the comic page does not', async () => {
    const { find, resetFindCache } = await import('./v2');
    resetFindCache();
    const bodies: string[] = [];
    const pacedFetch = async (source: string, _u: string, init?: RequestInit) => {
      if (source === 'anilist') bodies.push(String(init?.body));
      // One hit per page, so the relaxed second search (only when a page is empty) stays out of it.
      const one = { media: [{ id: 1, title: { english: 'Lantern Court' }, format: 'TV', coverImage: {}, startDate: { year: 2019 } }] };
      return res(200, source === 'anilist' ? { data: { anime: one, comic: one } } : { results: [], data: [] });
    };
    await find({ supabase: null, pacedFetch, env: () => 'k', cacheWrites: false } as never, 'Lantern Court', ['comic', 'anime'], 6);
    expect(bodies).toHaveLength(1);
    const q = JSON.parse(bodies[0]).query as string;
    const anime = q.slice(q.indexOf('anime: Page'), q.indexOf('fragment F'));
    const comic = q.slice(q.indexOf('comic: Page'), q.indexOf('anime: Page'));
    expect(anime).toContain('relationType(version: 2)');
    expect(anime).toContain('startDate { year month day }');
    expect(comic).not.toContain('relations');
  });
});

describe('a warm isolate notices migration 32 once it is pasted', () => {
  it('"no parts column" is re-checked after 10 minutes, then parts are written', async () => {
    const { vi } = await import('vitest');
    resetPartsColumns();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let hasColumn = false;
      const writes: Array<Record<string, unknown>> = [];
      const supabase = { from: () => ({
        upsert: async (row: Record<string, unknown>) => {
          if (!hasColumn && 'parts' in row) return { error: { code: 'PGRST204', message: "Could not find the 'parts' column" } };
          writes.push(row); return { error: null };
        },
      }) };
      const show = { id: 7, name: 'Inv', first_air_date: '2020-01-01', seasons: [{ season_number: 1, episode_count: 10 }] };
      const call = () => handleV2('detail', new URL('https://x/?action=detail&source=tmdb&id=7&type=anime'), {},
        { supabase, pacedFetch: async () => res(200, show), env: () => 'k' } as never);
      await call();
      expect('parts' in writes[0]).toBe(false);
      hasColumn = true; // he pastes 32
      await call();
      expect('parts' in writes[1]).toBe(false); // still inside the window: no retry per call
      vi.setSystemTime(Date.now() + 11 * 60_000);
      await call();
      expect(writes[2]).toMatchObject({ parts_complete: true });
      expect((writes[2].parts as unknown[]).length).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
