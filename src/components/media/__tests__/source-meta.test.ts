import { describe, it, expect } from 'vitest';
import type { MediaMeta } from '@/lib/media-metadata';
import { buildMetaIndex, mergeMeta } from '../source-meta';

const meta = (m: Partial<MediaMeta>): MediaMeta => ({
  description: null, episodes: null, chapters: null, total_seasons: null, seasons: null, banner_image: null,
  rating: null, status: null, genres: null, episodes_detail: null, cast_members: null, runtime: null, ...m,
});

describe('metaFor: one meta per title (source wins for linked rows, legacy fills blanks)', () => {
  it('lets the source override what it has, and keeps legacy where the source is empty', () => {
    const legacy = new Map([[1, meta({ description: 'wrong novel synopsis', genres: ['Novel'], cast_members: [{ name: 'X' } as never], rating: 6 })]]);
    const source = new Map([[1, meta({ description: 'the manhwa', genres: ['Action'], cast_members: [], rating: null, chapters: 140 })]]);
    const m = buildMetaIndex(legacy, source).get(1)!;
    expect(m).toMatchObject({ description: 'the manhwa', genres: ['Action'], chapters: 140, rating: 6 });
    expect(m.cast_members).toHaveLength(1); // an empty source list never blanks a section
  });
  it('leaves unlinked titles on legacy, and adds linked titles legacy never had', () => {
    const legacy = new Map([[1, meta({ description: 'legacy' })]]);
    const idx = buildMetaIndex(legacy, new Map([[2, meta({ description: 'source only' })]]));
    expect(idx.get(1)!.description).toBe('legacy');
    expect(idx.get(2)!.description).toBe('source only');
  });
  it('is the legacy map itself when nothing is linked (no copy, no churn)', () => {
    const legacy = new Map([[1, meta({})]]);
    expect(buildMetaIndex(legacy, new Map())).toBe(legacy);
  });
  it('mergeMeta ignores empty strings and nulls from the source', () => {
    expect(mergeMeta(meta({ description: 'keep' }), meta({ description: '' })).description).toBe('keep');
  });
});

describe('Hand Jumper fix: linked counts from the source only; implausible totals are unknown', () => {
  it('(a) a junk legacy total never fills a linked title’s unknown count; descriptions still fill', async () => {
    const { linkedMeta } = await import('../source-meta');
    const legacy = meta({ chapters: 1, status: 'upcoming', description: 'legacy synopsis', genres: ['Action'] });
    const source = meta({ chapters: null, status: 'ongoing', description: null, genres: [] });
    const m = linkedMeta(legacy, source);
    expect(m.chapters).toBeNull();          // not legacy's 1
    expect(m.status).toBe('ongoing');       // not legacy's 'upcoming'
    expect(m.description).toBe('legacy synopsis');
    expect(m.genres).toEqual(['Action']);
  });
  it('(b) a total below his progress is unknown (no "134 of 1", no clamp)', async () => {
    const { plausibleMeta } = await import('../source-meta');
    const { computeProgress } = await import('@/lib/media-progress');
    const item = { id: 1, type: 'Manhwa', current_chapter: 134 };
    const m = plausibleMeta(item, meta({ chapters: 1 }))!;
    expect(m.chapters).toBeNull();
    expect(computeProgress(item as never, m).total).toBe(0);   // renders "Ch 134", no "of"
    expect(plausibleMeta(item, meta({ chapters: 200 }))!.chapters).toBe(200);
    const w = { id: 2, type: 'Anime', current_season: 3, current_episode: 5 };
    expect(plausibleMeta(w, meta({ total_seasons: 1 }))!.total_seasons).toBeNull();
    // A novel is count-less: "Ch 40", never "40 of 12" from MangaUpdates' volume count.
    expect(plausibleMeta({ type: 'Novel', current_chapter: 4 }, meta({ chapters: 12 }))!.chapters).toBeNull();
  });
  it('(c) "upcoming" on a title he has started is junk; kept for one he has not', async () => {
    const { plausibleMeta } = await import('../source-meta');
    expect(plausibleMeta({ type: 'Manhwa', current_chapter: 134 }, meta({ status: 'upcoming' }))!.status).toBeNull();
    expect(plausibleMeta({ type: 'Manhwa', current_chapter: 0 }, meta({ status: 'upcoming' }))!.status).toBe('upcoming');
  });
  it('the index applies both to every loaded title', () => {
    const idx = buildMetaIndex(
      new Map([[1, meta({ chapters: 1, status: 'upcoming', description: 'd' })]]),
      new Map([[1, meta({ chapters: null, status: 'ongoing' })]]),
      [{ id: 1, type: 'Manhwa', current_chapter: 134 }],
    );
    expect(idx.get(1)).toMatchObject({ chapters: null, status: 'ongoing', description: 'd' });
  });
  it('(b) a latest below his progress is unknown too; the update pass’s stored episode latest counts', async () => {
    const { latestOf, boundsFor } = await import('../progress-view');
    const item = { id: 1, user_id: 'u', title: 't', type: 'Manhwa', status: 'Reading', current_chapter: 134, last_known_latest_chapter: 1 } as never;
    expect(latestOf(item)).toBeNull();
    expect(boundsFor(item).latest_chapter).toBeNull();          // never clamps his logging to 1
    const anime = { id: 2, user_id: 'u', title: 'a', type: 'Anime', status: 'Watching', current_season: 2, current_episode: 3, last_known_latest_season: 2, last_known_latest_episode: 8 } as never;
    expect(latestOf(anime)).toBe(8);
  });
});

// ---- one show, many seasons (migration 31) ------------------------------------
import { seasonsHint, structureOf, withStructure } from '../source-meta';

describe('structure link', () => {
  const season1 = meta({ description: 'the art entry', episodes: 12, total_seasons: null, seasons: null, status: 'completed', rating: 8 });
  const show = meta({
    description: 'a TV listing', episodes: 36, total_seasons: 3, status: 'ongoing',
    seasons: [1, 2, 3].map((n) => ({ season_number: n, episode_count: 12, air_date: null, name: `S${n}` })),
  });

  it('structureOf: both columns, a show source, a watch type; absent columns are just "none"', () => {
    expect(structureOf({ type: 'Anime', structure_source: 'tmdb', structure_id: '42' })).toEqual({ source: 'tmdb', source_id: '42' });
    expect(structureOf({ type: 'Anime' })).toBeNull();
    expect(structureOf({ type: 'Anime', structure_source: 'tmdb', structure_id: null })).toBeNull();
    expect(structureOf({ type: 'Anime', structure_source: 'anilist', structure_id: '1' })).toBeNull();
    expect(structureOf({ type: 'Manhwa', structure_source: 'tmdb', structure_id: '1' })).toBeNull();
  });

  it('seasons, episodes and airing from the show; art, description and score from the primary', () => {
    const m = withStructure(season1, show);
    expect(m).toMatchObject({ description: 'the art entry', rating: 8, episodes: 36, total_seasons: 3, status: 'ongoing' });
    expect(m.seasons).toHaveLength(3);
  });

  it('a show not fetched yet makes those unknown, never season 1\'s numbers', () => {
    expect(withStructure(season1, null)).toMatchObject({ description: 'the art entry', episodes: null, total_seasons: null, seasons: null, status: null });
  });

  it('buildMetaIndex: structured titles take the show; others stay exactly as before', () => {
    const idx = buildMetaIndex(new Map(), new Map([[1, season1], [2, season1]]), [], new Map([[1, show]]));
    expect(idx.get(1)).toMatchObject({ episodes: 36, total_seasons: 3, description: 'the art entry' });
    expect(idx.get(2)).toMatchObject({ episodes: 12, total_seasons: null });
  });

  it('never corrects his numbers: a show that can\'t hold his season / episode makes totals unknown', () => {
    const idx = buildMetaIndex(new Map(), new Map([[1, season1]]), [{ id: 1, type: 'Anime', current_season: 5, current_episode: 3 }], new Map([[1, show]]));
    expect(idx.get(1)!.total_seasons).toBeNull();
    const idx2 = buildMetaIndex(new Map(), new Map([[1, season1]]), [{ id: 1, type: 'Anime', current_season: 2, current_episode: 20 }], new Map([[1, show]]));
    expect(idx2.get(1)!.seasons).toBeNull();
    expect(idx2.get(1)!.total_seasons).toBe(3);
  });

  it('seasonsHint: past the linked entry → a suggestion; otherwise none', () => {
    const row = { type: 'Anime', link_status: 'linked', source: 'anilist', current_season: 1, current_episode: 5 };
    expect(seasonsHint(row, season1)).toBeNull();
    expect(seasonsHint({ ...row, current_season: 2, current_episode: 1 }, season1)).toBe('past-season');
    expect(seasonsHint({ ...row, current_episode: 13 }, season1)).toBe('past-episodes');
    expect(seasonsHint({ ...row, current_episode: 13 }, meta({ episodes: null }))).toBeNull();
    expect(seasonsHint({ ...row, current_season: 2, structure_source: 'tmdb', structure_id: '9' }, season1)).toBeNull();
    expect(seasonsHint({ ...row, current_season: 2, source: 'tmdb' }, season1)).toBeNull();
    expect(seasonsHint({ ...row, current_season: 2, link_status: 'unlinked' }, season1)).toBeNull();
    expect(seasonsHint({ ...row, type: 'Manhwa', current_season: 2 }, season1)).toBeNull();
    expect(seasonsHint({ ...row, current_season: 2 }, meta({ total_seasons: 3 }))).toBeNull();
  });
});
