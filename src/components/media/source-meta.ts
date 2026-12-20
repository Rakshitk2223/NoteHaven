// A linked entry's SourceDetail (media_source_meta) in the MediaMeta shape the
// detail view, progress bounds and behind-badge logic already read.
import type { MediaMeta } from '@/lib/media-metadata';
import type { SourceDetail } from '@/lib/media-sources';
import { familyOf, isReadingType, isWatchingType } from '@/lib/media-types';

/** What the legacy title-matched cache may still fill on a LINKED title: descriptions only. */
const DESCRIPTIVE: Array<keyof MediaMeta> = ['description', 'genres', 'banner_image', 'cast_members', 'rating', 'runtime'];
const isEmpty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * A LINKED title's meta: the source alone decides its counts, latest and status
 * (chapters, episodes, seasons, episode lists, status); the legacy cache may
 * only fill descriptive blanks. (A junk legacy row, chapters 1 / 'upcoming',
 * used to fill a source's unknown total: "134 of 1".)
 */
export function linkedMeta(legacy: MediaMeta | null, source: MediaMeta): MediaMeta {
  const out = { ...source } as Record<string, unknown>;
  if (legacy) for (const k of DESCRIPTIVE) if (isEmpty(out[k]) && !isEmpty(legacy[k])) out[k] = legacy[k];
  return out as unknown as MediaMeta;
}

// ---------------------------------------------------------------------------
// One show, many seasons (migration 31)
// ---------------------------------------------------------------------------
// AniList (and MAL) list every season as its own entry, so a show he tracks as
// ONE title, linked to "season 1", has the wrong totals, latest and "new" once
// he's past it. A second, optional link describes only the show's STRUCTURE
// (seasons, episode counts, airing): structure_source + structure_id, a TMDB or
// TVmaze show. The primary link keeps the art, description and score. The
// columns may not exist yet (migration 31 not pasted): every reader treats them
// as possibly undefined, and absent means exactly today's behaviour.

export const STRUCTURE_SOURCES = ['tmdb', 'tvmaze'] as const;
export type StructureSource = typeof STRUCTURE_SOURCES[number];

export interface StructureFields {
  structure_source?: string | null;
  structure_id?: string | null;
}

/** A row's show-structure link, or null (unset, half-set, another source, or not a watch type). */
export function structureOf(r: StructureFields & { type?: string | null }): { source: StructureSource; source_id: string } | null {
  const src = r.structure_source;
  const id = r.structure_id;
  if (!src || !id || !(STRUCTURE_SOURCES as readonly string[]).includes(src)) return null;
  if (r.type != null && !isWatchingType(r.type)) return null;
  return { source: src as StructureSource, source_id: id };
}

/** What the structure link decides: everything about seasons, episodes and airing. */
const STRUCTURAL: Array<keyof MediaMeta> = ['episodes', 'total_seasons', 'seasons', 'episodes_detail', 'status'];

/**
 * A structured title's meta: the primary's art and description, the structure's
 * seasons, episodes and airing status. A structure that hasn't been fetched yet
 * (null) makes those UNKNOWN, never the primary's season-1 numbers.
 */
export function withStructure(primary: MediaMeta | null, structure: MediaMeta | null): MediaMeta {
  const out = { ...(primary ?? structure ?? {}) } as Record<string, unknown>;
  for (const k of STRUCTURAL) out[k] = structure ? (structure[k] ?? null) : null;
  return out as unknown as MediaMeta;
}

export interface SeasonsHintRow extends StructureFields {
  type: string;
  link_status?: string | null;
  source?: string | null;
  current_season?: number | null;
  current_episode?: number | null;
}

/**
 * "This entry looks logged past what it's linked to": drives a quiet per-title
 * "use <show> for seasons?" he can take or ignore (never applied for him).
 *   past-season    he's on season 2+ of an entry that is one season
 *   past-episodes  season 1, but more episodes than the linked entry has
 * Null when not a linked watch title, already structured, or linked to a source
 * that is already show-shaped (TMDB / TVmaze).
 */
export function seasonsHint(row: SeasonsHintRow, primary: MediaMeta | null | undefined): 'past-season' | 'past-episodes' | null {
  if (!isWatchingType(row.type) || row.link_status !== 'linked' || !row.source) return null;
  if (structureOf(row) || (STRUCTURE_SOURCES as readonly string[]).includes(row.source)) return null;
  const season = row.current_season ?? 1;
  const ep = row.current_episode ?? 0;
  if (season > Math.max(1, primary?.total_seasons ?? 1)) return 'past-season';
  if (season <= 1 && primary?.episodes != null && primary.episodes > 0 && ep > primary.episodes) return 'past-episodes';
  return null;
}

export interface PlausibilityItem {
  type: string;
  current_chapter?: number | null;
  current_episode?: number | null;
  current_season?: number | null;
}

/**
 * For EVERY title: a total below where he already is can't be right, so it's
 * unknown (shown as "Ch 134", never "134 of 1", and never clamping his logging);
 * and "upcoming" on something he's started is a junk status. Pure; no network.
 */
export function plausibleMeta(item: PlausibilityItem, meta: MediaMeta | null | undefined): MediaMeta | null {
  if (!meta) return null;
  const out: MediaMeta = { ...meta };
  const reading = isReadingType(item.type);
  const ch = item.current_chapter ?? 0;
  const ep = item.current_episode ?? 0;
  const season = item.current_season ?? 0;
  if (reading && out.chapters != null && out.chapters < ch) out.chapters = null;
  // A novel is count-less (MangaUpdates' numbers count volumes or a translator's run, not his chapters).
  if (familyOf(item.type) === 'novel') out.chapters = null;
  if (!reading) {
    if (out.total_seasons != null && out.total_seasons < season) out.total_seasons = null;
    if (!out.seasons?.length && out.episodes != null && (season || 1) === 1 && out.episodes < ep) out.episodes = null;
    const cur = out.seasons?.find((s) => s.season_number === (season || 1));
    if (cur && cur.episode_count != null && cur.episode_count < ep) out.seasons = null;
  }
  if (out.status === 'upcoming' && (reading ? ch : ep) > 0) out.status = null;
  return out;
}

/**
 * One meta per title, for everything that reads it (grid, rails, genre filter,
 * sorts, progress bounds, list rows, stats). LINKED titles: linkedMeta (the
 * source decides counts; legacy fills descriptions). STRUCTURED titles (a key in
 * `structure`; value null = not fetched yet): withStructure over that. Unlinked:
 * legacy. Then, for every title in `items`, plausibleMeta against his progress.
 */
export function buildMetaIndex(
  legacy: Map<number, MediaMeta>,
  source: Map<number, MediaMeta>,
  items: Array<PlausibilityItem & { id: number }> = [],
  structure: Map<number, MediaMeta | null> = new Map(),
): Map<number, MediaMeta> {
  if (source.size === 0 && items.length === 0 && structure.size === 0) return legacy;
  const out = new Map(legacy);
  for (const [id, m] of source) out.set(id, linkedMeta(legacy.get(id) ?? null, m));
  for (const [id, m] of structure) out.set(id, withStructure(out.get(id) ?? null, m));
  for (const it of items) {
    const m = out.get(it.id);
    if (m) out.set(it.id, plausibleMeta(it, m)!);
  }
  return out;
}

export function detailToMeta(d: SourceDetail): MediaMeta {
  return {
    description: d.description,
    episodes: d.episodes,
    chapters: d.chapters,
    total_seasons: d.total_seasons,
    seasons: d.seasons,
    banner_image: d.banner,
    rating: d.score,
    status: d.status,
    genres: d.genres,
    episodes_detail: d.episodes_detail,
    cast_members: d.cast_members,
    runtime: d.runtime,
  };
}

/**
 * A linked title's meta: the source's fields win where it has them; anything
 * it leaves empty (e.g. a manhwa source with no cast) keeps the older
 * title-matched metadata, so linking never blanks a section.
 */
export function mergeMeta(base: MediaMeta | null, over: MediaMeta): MediaMeta {
  if (!base) return over;
  const out = { ...base } as Record<string, unknown>;
  for (const [k, v] of Object.entries(over)) {
    if (v == null || (Array.isArray(v) && v.length === 0) || v === '') continue;
    out[k] = v;
  }
  return out as unknown as MediaMeta;
}
