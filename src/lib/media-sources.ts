// Media v2 · source search / detail — the typed client over the
// media-search edge function's new actions (action=search|detail).
//
// Contract for the UI (Writer A). Shapes are final for Phase 1; fields only get
// ADDED later. Until the edge actions are deployed (B3), every call degrades to
// "unavailable" (empty results + per-source status), never throws for that.
//
// Rules the edge side guarantees (B3), so the UI can rely on them:
//   - Candidates always carry their OWN id (source + source_id); nothing is
//     persisted from a search.
//   - Unknown is null — never 0, '' or 'upcoming' as a placeholder.
//   - Statuses are normalised to SourceStatus.
//   - Only type-correct sources are asked (see sourcesForType).
//   - Adult entries are excluded at the source; covers are never MangaDex hotlinks.

import { mediaSearchCall, mediaSearchGet, type EdgeFailure } from '@/lib/edge-function';
import { typeFit } from '@/lib/media-match';
import { sourcesFor } from '@/lib/media-types';
import type { SeasonInfo, EpisodeDetail, CastMember } from '@/lib/media-progress';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type MediaSource = 'anilist' | 'mangaupdates' | 'mangadex' | 'jikan' | 'tmdb' | 'tvmaze';

/** The tracker's own type values (media_tracker.type CHECK). */
export type TrackerType = 'Manga' | 'Manhwa' | 'Manhua' | 'Anime' | 'Series' | 'KDrama' | 'JDrama' | 'Movie';

export type SourceStatus = 'ongoing' | 'completed' | 'hiatus' | 'cancelled' | 'upcoming';

/** What a candidate IS, independent of what the user asked for. */
export type SourceMedium = 'comic' | 'novel' | 'anime' | 'screen' | 'other';

/**
 * How well the candidate's own type fits the requested tracker type:
 *   exact    — same type (a manhwa for a Manhwa entry)
 *   family   — same family, different dialect (a manga for a Manhwa entry)
 *   mismatch — another medium (a light NOVEL for a Manhwa entry): show dimmed
 */
export type TypeFit = 'exact' | 'family' | 'mismatch';

export type AltIdKey = 'anilist' | 'mal' | 'mu' | 'mangadex' | 'tmdb' | 'tvmaze' | 'tvdb' | 'imdb';
export type AltIds = Partial<Record<AltIdKey, string>>;

/** One search hit, as shown in the Browse / Fix-match picker. */
export interface Candidate {
  source: MediaSource;
  /** The source's own id, always a string (MangaDex uses uuids). */
  source_id: string;
  title: string;
  /** Other names: romaji, English, native, MangaUpdates aliases... (may be empty). */
  alt_titles: string[];
  /** Cover URL, or null. Never a MangaDex hotlink. */
  cover: string | null;
  year: number | null;
  /** Authors/artists for comics, studios for anime, network/creators for TV (may be empty). */
  authors: string[];
  /** The source's own format label, for display: "Manhwa", "Novel", "TV", "Movie", "One-shot"... */
  format: string | null;
  medium: SourceMedium;
  /** Country of origin, ISO-3166 alpha-2 when known ("KR", "CN", "JP", "TW", "US"...). */
  country: string | null;
  status: SourceStatus | null;
  /** FINAL chapter count — only when finished. Null while ongoing (sources don't publish one). */
  chapters: number | null;
  episodes: number | null;
  /** Latest released chapter (reading types), when a source publishes it. */
  latest_chapter: number | null;
  /** 0–10. */
  score: number | null;
  /** The work's page on the source, for "via AniList ↗". */
  url: string | null;
  /** Computed client-side against the requested type (see typeFit). */
  fit: TypeFit;
  /** Filled by media-match (B4) when available: 0–1 confidence vs the query. */
  match?: number;
}

/** Everything the source knows, by id. Also cached server-side in media_source_meta. */
export interface SourceDetail extends Omit<Candidate, 'fit' | 'match'> {
  /** Plain text (tags stripped), not truncated for display — clamp in the UI. */
  description: string | null;
  banner: string | null;
  genres: string[];
  total_seasons: number | null;
  seasons: SeasonInfo[] | null;
  episodes_detail: EpisodeDetail[] | null;
  cast_members: CastMember[] | null;
  /** Minutes per episode (or the film). */
  runtime: number | null;
  /** Anime: the next episode to air, when scheduled. */
  next_airing: { episode: number; airs_at: string } | null;
  /** Ids of the same work on other sources (e.g. AniList's idMal). */
  alt_ids: AltIds;
  /** ISO timestamp of the fetch (edge side). */
  fetched_at: string;
}

export type SourceState = 'ok' | 'empty' | 'error' | 'rate_limited' | 'unavailable';

export interface SearchResult {
  /** All candidates, grouped order = sourcesForType(type), each source's own relevance order. */
  candidates: Candidate[];
  /**
   * Per-source outcome, for column/row states in the picker (loading is the UI's own).
   * `reason` (edge, newer): 'timeout' on an 'error' (that source didn't answer in
   * time), 'breaker_open' on an 'unavailable' (skipped after repeated failures).
   */
  sources: Array<{ source: MediaSource; state: SourceState; count: number; reason?: string }>;
}

// ---------------------------------------------------------------------------
// Static helpers (safe to use anywhere, no network)
// ---------------------------------------------------------------------------

export const SOURCE_LABEL: Record<MediaSource, string> = {
  anilist: 'AniList',
  mangaupdates: 'MangaUpdates',
  mangadex: 'MangaDex',
  jikan: 'MyAnimeList',
  tmdb: 'TMDB',
  tvmaze: 'TVmaze',
};

/**
 * The sources searched for a type, in display order (matches the edge side).
 * Never empty: a type media-types doesn't know gets one source per family.
 */
export function sourcesForType(type: TrackerType | string): MediaSource[] {
  return sourcesFor(type);
}

// typeFit lives in media-match.ts (pure, Vitest-covered); re-exported here so
// UI code can keep importing it from media-sources.
export { typeFit };

// ---------------------------------------------------------------------------
// Network (edge actions)
// ---------------------------------------------------------------------------

type EdgeSearch = { action?: string; candidates?: Omit<Candidate, 'fit'>[]; sources?: SearchResult['sources'] };

const unavailable = (type: TrackerType): SearchResult => ({
  candidates: [],
  sources: sourcesForType(type).map((source) => ({ source, state: 'unavailable' as const, count: 0 })),
});

/**
 * Live search across the type-correct sources. Nothing is persisted.
 * Empty query → empty result (no network).
 */
export async function searchSources(
  query: string,
  type: TrackerType,
  opts: { limit?: number; signal?: AbortSignal } = {},
): Promise<SearchResult> {
  const q = query.trim();
  if (!q) return { candidates: [], sources: sourcesForType(type).map((source) => ({ source, state: 'empty' as const, count: 0 })) };
  const data = await mediaSearchGet(
    { action: 'search', q, type: type.toLowerCase(), limit: opts.limit ?? 8 },
    opts.signal,
  ) as EdgeSearch | null;
  if (!data || data.action !== 'search' || !Array.isArray(data.candidates)) return unavailable(type);
  return {
    candidates: data.candidates.map((c) => ({ ...c, fit: typeFit(c, type) })),
    sources: Array.isArray(data.sources) ? data.sources : unavailable(type).sources,
  };
}

/**
 * Up to 10 titles in one edge call (action=search_batch: one AniList request for
 * all of them). Results line up with `items`. Null when the edge doesn't have
 * the action yet (not redeployed) or the call failed: callers search one by one.
 */
export async function searchSourcesBatch(
  items: Array<{ q: string; type: TrackerType }>,
  opts: { limit?: number; signal?: AbortSignal } = {},
): Promise<SearchResult[] | null> {
  if (!items.length) return [];
  const data = await mediaSearchGet(
    {
      action: 'search_batch',
      items: JSON.stringify(items.map((it) => ({ q: it.q.trim().slice(0, 200), type: it.type.toLowerCase() }))),
      limit: opts.limit ?? 5,
    },
    opts.signal,
  ) as { action?: string; results?: EdgeSearch[] } | null;
  if (!data || data.action !== 'search_batch' || !Array.isArray(data.results) || data.results.length !== items.length) return null;
  return data.results.map((r, i) => ({
    candidates: Array.isArray(r.candidates) ? r.candidates.map((c) => ({ ...c, fit: typeFit(c, items[i].type) })) : [],
    sources: Array.isArray(r.sources) ? r.sources : unavailable(items[i].type).sources,
  }));
}

/**
 * Everything the source knows about one work, by id. The edge side also upserts
 * it into media_source_meta. Null when unavailable or not found.
 */
export async function fetchSourceDetail(
  source: MediaSource,
  sourceId: string,
  type: TrackerType,
  opts: { signal?: AbortSignal } = {},
): Promise<SourceDetail | null> {
  const data = await mediaSearchGet(
    { action: 'detail', source, id: sourceId, type: type.toLowerCase() },
    opts.signal,
  ) as { action?: string; detail?: SourceDetail | null } | null;
  if (!data || data.action !== 'detail') return null;
  return data.detail ?? null;
}

// ---------------------------------------------------------------------------
// Typeless search (the add box): every family at once
// ---------------------------------------------------------------------------
// The edge's action=search wants a type, and a type picks the sources and the
// AniList medium (ANIME vs MANGA) and TMDB endpoint (tv vs movie). So "search
// everything" is four legs today, one edge call each, answered as they land.
// When the edge gets a one-call typeless action, write a second adapter with
// the same shape and swap it in (typelessSearch); nothing above it changes.

export type SearchLeg = 'comic' | 'anime' | 'tv' | 'film';

/** Each leg, and the tracker type whose edge routing it borrows. */
export const SEARCH_LEGS: ReadonlyArray<{ leg: SearchLeg; via: TrackerType }> = [
  { leg: 'comic', via: 'Manhwa' }, // AniList (MANGA), MangaUpdates, MangaDex
  { leg: 'anime', via: 'Anime' },  // AniList (ANIME), MyAnimeList
  { leg: 'tv', via: 'Series' },    // TMDB (tv), TVmaze
  { leg: 'film', via: 'Movie' },   // TMDB (movie)
];

export type LegOutcome =
  | { ok: true; candidates: Array<Omit<Candidate, 'fit'>>; sources: SearchResult['sources'] }
  | { ok: false; reason: EdgeFailure; retryAfterMs?: number };

export interface TypelessSearchAdapter {
  /** The sources each leg asks, in display order. */
  sourcesOf(leg: SearchLeg): MediaSource[];
  /**
   * Search `legs` for `q`; `onLeg` fires once per leg as each answers (in any
   * order). Resolves when every leg has answered. Never throws.
   */
  search(q: string, legs: readonly SearchLeg[], opts: {
    signal?: AbortSignal;
    limit?: number;
    onLeg: (leg: SearchLeg, outcome: LegOutcome) => void;
  }): Promise<void>;
}

const viaOf = (leg: SearchLeg) => SEARCH_LEGS.find((l) => l.leg === leg)!.via;

/** Today's adapter: one action=search call per leg, side by side. */
export const fanOutSearch: TypelessSearchAdapter = {
  sourcesOf: (leg) => sourcesForType(viaOf(leg)),
  async search(q, legs, { signal, limit = 6, onLeg }) {
    await Promise.all(legs.map(async (leg) => {
      const via = viaOf(leg);
      const r = await mediaSearchCall({ action: 'search', q: q.trim(), type: via.toLowerCase(), limit }, { signal });
      // A 429 / 503 from search still carries every source's state (and any candidates): use it.
      const body = r.data as EdgeSearch | null | undefined;
      if (r.ok === false && !(body && body.action === 'search' && Array.isArray(body.sources))) {
        onLeg(leg, { ok: false, reason: r.reason, ...(r.retryAfterMs !== undefined ? { retryAfterMs: r.retryAfterMs } : {}) });
        return;
      }
      const data = body ?? null;
      // A 200 that isn't a search answer: an edge from before action=search.
      if (!data || data.action !== 'search' || !Array.isArray(data.candidates)) { onLeg(leg, { ok: false, reason: 'server' }); return; }
      const retryAfterMs = r.ok === false ? r.retryAfterMs : undefined;
      const sources = (Array.isArray(data.sources) ? data.sources : [])
        .map((s) => (retryAfterMs !== undefined && s.state === 'rate_limited' ? { ...s, retryAfterMs } : s));
      onLeg(leg, { ok: true, candidates: data.candidates, sources });
    }));
  },
};

/** The adapter the add box uses. Swap for the one-call adapter when the edge has it. */
export const typelessSearch: TypelessSearchAdapter = fanOutSearch;
