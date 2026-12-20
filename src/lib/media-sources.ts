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
import { loadFindEntries, onFindCacheReset, saveFindEntries } from '@/lib/find-device-cache';
import { typeFit } from '@/lib/media-match';
import { edgeTypeOf, isSearchable, sourcesFor } from '@/lib/media-types';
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
 * Empty for novel / other (nothing searches them); a type media-types doesn't
 * know gets one source per family.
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
  // Nothing searches a novel / other category: no request, an empty answer.
  // His own categories go as the built-in they behave like (the edge knows no custom name: a 400).
  const edgeType = edgeTypeOf(type);
  if (!q || !isSearchable(type) || !edgeType) return { candidates: [], sources: sourcesForType(type).map((source) => ({ source, state: 'empty' as const, count: 0 })) };
  const data = await mediaSearchGet(
    { action: 'search', q, type: edgeType, limit: opts.limit ?? 8 },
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
  // The edge knows no novel / other leg (it answers 400): those are never batched.
  if (items.some((it) => !isSearchable(it.type) || !edgeTypeOf(it.type))) return null;
  // POST: these are often reader-import titles, which stay out of URLs (and so out of request logs).
  // An edge without POST search_batch answers something else, and the caller searches one by one.
  const r = await mediaSearchCall(
    {
      action: 'search_batch',
      items: JSON.stringify(items.map((it) => ({ q: it.q.trim().slice(0, 200), type: edgeTypeOf(it.type) }))),
      limit: opts.limit ?? 5,
    },
    { signal: opts.signal, timeoutMs: 30_000, retry: false, post: true },
  );
  const data = (r.ok ? r.data : null) as { action?: string; results?: EdgeSearch[] } | null;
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
  const edgeType = edgeTypeOf(type, source);
  if (!edgeType) return null;
  const data = await mediaSearchGet(
    { action: 'detail', source, id: sourceId, type: edgeType },
    opts.signal,
  ) as { action?: string; detail?: SourceDetail | null } | null;
  if (!data || data.action !== 'detail') return null;
  return data.detail ?? null;
}

// ---------------------------------------------------------------------------
// Batched latest-only detail (action=detail_batch, backend Unit 5)
// ---------------------------------------------------------------------------
// GET ?action=detail_batch&items=[{source,id,type},…]: up to 50 titles, mixed
// sources, answered in ONE call (always 200; per-title states). Each 'ok' brings
// a LATEST-ONLY subset of action=detail (latest_chapter, last_aired,
// next_airing, seasons, episodes_detail…), enough for the update pass; the full
// detail (description, cast, covers) stays with action=detail at link time.
// An edge deployed before Unit 5 answers 400 "unknown action": the caller then
// goes one by one for the rest of the session.

export const DETAIL_BATCH_MAX = 50;
/** MangaUpdates (and AniList comics, whose latest comes from MU) are fetched one by one inside a call. */
export const DETAIL_BATCH_MU_MAX = 20;
/** TMDB / TVmaze are fetched one by one inside a call too. */
export const DETAIL_BATCH_SCREEN_MAX = 20;

export interface BatchItem { source: MediaSource; id: string; type: TrackerType | string }
export type BatchState = 'ok' | 'not_found' | 'error' | 'unavailable' | 'rate_limited';
export interface BatchDetailResult {
  source: MediaSource;
  id: string;
  state: BatchState;
  reason?: string;
  retry_after?: number;
  /** Set only when state is 'ok'. */
  detail: SourceDetail | null;
  /** AniList anime whose parts were never walked, cut short, or gained a season: call action=detail once. */
  parts_stale?: boolean;
}

/**
 * Results aligned with `items`; 'unsupported' when the deployed edge has no
 * detail_batch; null when the call itself failed (network, timeout, a bad
 * request): check those titles one by one this time.
 */
export async function fetchSourceDetailBatch(
  items: BatchItem[],
  opts: { signal?: AbortSignal } = {},
): Promise<BatchDetailResult[] | 'unsupported' | null> {
  if (!items.length) return [];
  const r = await mediaSearchCall({
    action: 'detail_batch',
    // Never a custom category's name: one bad type makes the edge refuse the whole batch.
    items: JSON.stringify(items.slice(0, DETAIL_BATCH_MAX).map((it) => ({ source: it.source, id: it.id, type: edgeTypeOf(String(it.type), it.source) ?? 'manga' }))),
  }, { signal: opts.signal, timeoutMs: 30_000, retry: false });
  if (r.ok === false) {
    const err = (r.data as { error?: unknown } | undefined)?.error;
    if (r.status === 400 && typeof err === 'string' && /unknown action/i.test(err)) return 'unsupported';
    return null;
  }
  const data = r.data as { action?: string; results?: unknown } | null;
  if (!data || data.action !== 'detail_batch' || !Array.isArray(data.results) || data.results.length !== Math.min(items.length, DETAIL_BATCH_MAX)) return null;
  return (data.results as Array<Partial<BatchDetailResult>>).map((x, i) => ({
    source: items[i].source,
    id: items[i].id,
    state: (x?.state ?? 'error') as BatchState,
    reason: x?.reason,
    retry_after: x?.retry_after,
    detail: x?.state === 'ok' ? (x.detail ?? null) : null,
    ...(x?.parts_stale ? { parts_stale: true } : {}),
  }));
}

// ---------------------------------------------------------------------------
// Typeless search (the add box): every family at once
// ---------------------------------------------------------------------------
// The edge's action=search wants a type, and a type picks the sources and the
// AniList medium (ANIME vs MANGA) and TMDB endpoint (tv vs movie). So "search
// everything" is four legs today, one edge call each, answered as they land.
// When the edge gets a one-call typeless action, write a second adapter with
// the same shape and swap it in (typelessSearch); nothing above it changes.

/** novel is only ever searched on its own (the edge never puts it inside "every kind"). */
export type SearchLeg = 'comic' | 'anime' | 'tv' | 'film' | 'novel';

/** Each leg, and the tracker type whose edge routing it borrows. */
export const SEARCH_LEGS: ReadonlyArray<{ leg: SearchLeg; via: TrackerType }> = [
  { leg: 'comic', via: 'Manhwa' }, // AniList (MANGA), MangaUpdates, MangaDex
  { leg: 'anime', via: 'Anime' },  // AniList (ANIME), MyAnimeList
  { leg: 'tv', via: 'Series' },    // TMDB (tv), TVmaze
  { leg: 'film', via: 'Movie' },   // TMDB (movie)
  { leg: 'novel', via: 'Novel' as TrackerType },  // find only (action=search has no novel type)
];

export type LegOutcome =
  /**
   * `partial`: an early answer from the sources that are in; a source missing
   * from `sources` hasn't answered yet (the complete answer follows).
   */
  | { ok: true; candidates: Array<Omit<Candidate, 'fit'> & ShowExtras>; sources: SearchResult['sources']; partial?: true }
  | { ok: false; reason: EdgeFailure; retryAfterMs?: number };

/** The show a title takes its seasons and airing from (migration 31). */
export interface StructureLink { source: 'tmdb' | 'tvmaze'; source_id: string }

/** What a typeless search adds to a candidate: a collapsed show's structure and season count. */
export interface ShowExtras {
  structure?: StructureLink | null;
  /** A collapsed show: how many seasons (entries) it folded. */
  seasons?: number;
  /** A collapsed show's parts (seasons, specials, films), for "N parts inside". */
  parts?: FindPart[];
  /** A close match from the edge's relaxed search: shown apart, never linked or proposed as certain. */
  close?: boolean;
  /** The edge's `exact`: what he typed equals its title, an alt title or a part's title (case and punctuation ignored). */
  exact?: boolean;
  /** The franchise's part count when the search page provably saw it whole; null = maybe more. */
  partsTotal?: number | null;
  /** The same work, also on these sources. */
  alsoOn?: MediaSource[];
}

export interface TypelessSearchAdapter {
  /** The sources each leg asks, in display order. */
  sourcesOf(leg: SearchLeg): MediaSource[];
  /** Answers already in hand for exactly these legs (paint at once, no request). Null = ask. */
  peek?(q: string, legs: readonly SearchLeg[]): Map<SearchLeg, LegOutcome> | null;
  /**
   * Search `legs` for `q`; `onLeg` fires once per leg as each answers (in any
   * order), after zero or more `partial` outcomes for it. Resolves when every
   * leg has answered. Never throws.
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
      if (leg === 'novel') { onLeg(leg, { ok: false, reason: 'server' }); return; } // only action=find has a novel leg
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

// ---- action=find: every leg in one call ------------------------------------------

/** A `find` part: an AniList entry a TMDB anime show absorbed (oldest first). */
export interface FindPart {
  /** Stable across walks: 'anilist:<id>' or 'tmdb:s<n>' (part progress is keyed on it). Absent from older edges. */
  key?: string;
  /** 1-based release order within the show. */
  order?: number;
  source: MediaSource; source_id: string; title: string; year: number | null; episodes: number | null;
  format: string | null; status: SourceStatus | null; cover: string | null; url: string | null;
}
/** A `find` candidate: today's Candidate + its leg and kind (+ parts on a show that folded its seasons). */
export type FindCandidate = Omit<Candidate, 'fit' | 'match'> & {
  leg: SearchLeg;
  kind: 'chapters' | 'episodes' | 'one-shot';
  parts?: FindPart[];
  /** How many parts the search page held; parts_total only when it provably saw the whole franchise. */
  parts_seen?: number;
  parts_total?: number | null;
  /** The same show listed by another source, merged into this row. */
  also?: Array<{ source: MediaSource; source_id: string }>;
  /** 'close': from the edge's relaxed second search (a typo, a half-remembered title): never an exact match. */
  match?: 'close';
  exact?: boolean;
};
/** On the client a close match is `close: true` (`match` is the resolver's numeric score). */
type FindSource = { source: MediaSource; state: SourceState; count: number; reason?: string; retry_after?: number };
type FindBody = {
  action?: string; cached?: boolean; retry_after?: number;
  legs?: Partial<Record<SearchLeg, { candidates?: FindCandidate[]; sources?: FindSource[] }>>;
};

/**
 * A find candidate in the add box's shape. A collapsed show (a TMDB anime show
 * that absorbed AniList seasons) LINKS to its first AniList season (art,
 * description, score, and "in library" for a title already linked to it) and
 * takes its seasons from the TMDB show (structure). Its picture is the art the
 * link will actually save: the first season's cover, else the show's poster.
 */
export function fromFind(c: FindCandidate): Omit<Candidate, 'fit'> & ShowExtras {
  const { leg: _leg, kind: _kind, parts, parts_seen: _seen, parts_total, also, match, ...rest } = c;
  // An exact row is never a close match, whatever else it carries.
  const base = match === 'close' && !rest.exact ? { ...rest, close: true } : rest;
  const first = parts?.find((p) => p.source === 'anilist') ?? parts?.[0];
  if (!first || !parts?.length) return base;
  const total = parts_total !== undefined ? { partsTotal: parts_total } : {};
  if (c.source !== 'tmdb') {
    // An AniList show row with its seasons attached through AniList's own links;
    // a TMDB twin merged into it gives the seasons and airing (structure).
    const tv = also?.find((a) => a.source === 'tmdb' || a.source === 'tvmaze');
    const alsoOn = [...new Set((also ?? []).map((a) => a.source))].filter((x) => x !== c.source);
    return {
      ...base, parts, seasons: parts.length, ...total, ...(alsoOn.length ? { alsoOn } : {}),
      ...(tv ? { structure: { source: tv.source as 'tmdb' | 'tvmaze', source_id: tv.source_id } } : {}),
    };
  }
  return {
    ...base,
    source: 'anilist',
    source_id: first.source_id,
    url: first.url ?? base.url,
    cover: first.cover ?? base.cover,
    alt_titles: [...new Set([...base.alt_titles, ...parts!.map((p) => p.title)].filter((t) => t && t !== base.title))],
    structure: { source: 'tmdb', source_id: c.source_id },
    seasons: parts!.length,
    parts,
    ...total,
    // The row now links to AniList; TMDB is still where it was found (its seasons / airing).
    alsoOn: ['tmdb'],
  };
}

const secs = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : undefined);

/** One leg of a find body → the outcome the add box reads. */
function legOutcome(body: FindBody, leg: SearchLeg, fallbackWait?: number): LegOutcome {
  const l = body.legs?.[leg];
  const wait = secs(body.retry_after) ?? fallbackWait;
  return {
    ok: true,
    candidates: (l?.candidates ?? []).map(fromFind),
    sources: (l?.sources ?? []).map(({ retry_after, ...s }) => {
      const ms = secs(retry_after) ?? (s.state === 'rate_limited' ? wait : undefined);
      return ms !== undefined ? { ...s, retryAfterMs: ms } : s;
    }),
  };
}

// Answers he's already had (re-typing, backspacing, reopening the box, yesterday's
// search): painted at once. Only complete, successful answers are kept, for a day,
// in memory and on this device (lib/find-device-cache: his user id, cleared on sign-out).
const FIND_TTL_MS = 24 * 60 * 60 * 1000;
/** Leg answers kept (≈50 searches of four kinds). */
const FIND_CACHE_MAX = 200;
type FindEntry = { at: number; outcome: LegOutcome };
const findCache = new Map<string, FindEntry>();
const cacheKey = (q: string, leg: SearchLeg) => `${leg}|${q.trim().toLowerCase().replace(/\s+/g, ' ')}`;
const legAnsweredCleanly = (o: LegOutcome) => o.ok && o.sources.every((s) => s.state === 'ok' || s.state === 'empty');

let hydrating: Promise<void> | null = null;
/**
 * Load the device's saved answers into memory, once (the add box calls it on open).
 * Answers from this session win over saved ones of the same search.
 */
export function hydrateFindCache(): Promise<void> {
  hydrating ??= loadFindEntries<FindEntry>().then((saved) => {
    const now = Date.now();
    const mine = [...findCache];
    findCache.clear();
    for (const [k, e] of saved) if (e && typeof e.at === 'number' && now - e.at <= FIND_TTL_MS && e.outcome?.ok) findCache.set(k, e);
    for (const [k, e] of mine) { findCache.delete(k); findCache.set(k, e); }
    while (findCache.size > FIND_CACHE_MAX) findCache.delete(findCache.keys().next().value!);
  });
  return hydrating;
}
let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** One device write per burst of searches. */
const saveSoon = () => {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const now = Date.now();
    void saveFindEntries([...findCache].filter(([, e]) => now - e.at <= FIND_TTL_MS));
  }, 1500);
};
const remember = (q: string, leg: SearchLeg, outcome: LegOutcome) => {
  const k = cacheKey(q, leg);
  findCache.delete(k); // newest last: the cap drops the oldest
  findCache.set(k, { at: Date.now(), outcome });
  while (findCache.size > FIND_CACHE_MAX) findCache.delete(findCache.keys().next().value!);
  saveSoon();
};

/** Sign-out (through find-device-cache) and tests: nothing of this session's answers stays. */
export function resetFindState(): void { findCache.clear(); findMissing = false; hydrating = null; if (saveTimer) clearTimeout(saveTimer); saveTimer = null; }
onFindCacheReset(resetFindState);

/** The deployed edge has no action=find (it's his deploy to make): use the fan-out for the session. */
let findMissing = false;

const LEG_ORDER: readonly SearchLeg[] = ['comic', 'anime', 'tv', 'film', 'novel'];
const FIND_SOURCES: Record<SearchLeg, MediaSource[]> = {
  comic: ['anilist', 'mangaupdates', 'mangadex'],
  anime: ['anilist', 'tmdb'],
  tv: ['tmdb', 'tvmaze'],
  film: ['tmdb'],
  // Same order as the edge's novel leg. AniList has light novels; MangaUpdates the Chinese web novels.
  novel: ['anilist', 'mangaupdates'],
};

/** The one-call adapter: action=find, with the fan-out as its fallback until find is deployed. */
export const findSearch: TypelessSearchAdapter = {
  sourcesOf: (leg) => (findMissing ? fanOutSearch.sourcesOf(leg) : [...FIND_SOURCES[leg]]),
  peek(q, legs) {
    const now = Date.now();
    const out = new Map<SearchLeg, LegOutcome>();
    for (const leg of legs) {
      const hit = findCache.get(cacheKey(q, leg));
      if (!hit || now - hit.at > FIND_TTL_MS) return null;
      out.set(leg, hit.outcome);
    }
    return out;
  },
  async search(q, legs, opts) {
    if (findMissing) return fanOutSearch.search(q, legs, opts);
    const { signal, limit = 6, onLeg } = opts;
    const ordered = LEG_ORDER.filter((l) => legs.includes(l));
    // stream=1: what TMDB / MangaUpdates / MangaDex / TVmaze found paints while
    // AniList waits for its slot. An edge without streaming answers plain JSON.
    const onPartial = (data: unknown) => {
      const b = data as FindBody | null;
      if (!b || b.action !== 'find' || !b.legs || typeof b.legs !== 'object' || signal?.aborted) return;
      for (const leg of ordered) {
        if (!b.legs[leg]) continue;
        const o = legOutcome(b, leg);
        if (o.ok) onLeg(leg, { ...o, partial: true });
      }
    };
    const r = await mediaSearchCall({ action: 'find', q: q.trim(), legs: ordered.join(','), limit, stream: '1' }, { signal, onPartial });
    const body = r.data as FindBody | null | undefined;
    const isFind = !!body && body.action === 'find' && !!body.legs && typeof body.legs === 'object';
    if (!isFind) {
      // No find on this edge: an unknown action answers 400/404, or the legacy path answers 200 in another shape.
      if ((r.ok === true) || (r.ok === false && (r.status === 400 || r.status === 404))) {
        findMissing = true;
        return fanOutSearch.search(q, legs, opts);
      }
      if (r.ok === false) for (const leg of ordered) onLeg(leg, { ok: false, reason: r.reason, ...(r.retryAfterMs !== undefined ? { retryAfterMs: r.retryAfterMs } : {}) });
      return;
    }
    const wait = r.ok === false ? r.retryAfterMs : undefined;
    for (const leg of ordered) {
      const o = legOutcome(body!, leg, wait);
      if (legAnsweredCleanly(o)) remember(q, leg, o);
      onLeg(leg, o);
    }
  },
};

/** The adapter the add box uses: one find call, falling back to the per-family fan-out. */
export const typelessSearch: TypelessSearchAdapter = findSearch;

/** A find candidate as Link your library keeps it: a show row plus the part it links to. */
export type ShowCandidate = Candidate & ShowExtras & { part_key?: string; part_title?: string };

/**
 * Anime for Link your library: ONE find call (family anime), so a show comes
 * back as one row with its seasons attached instead of a row per AniList
 * season. Null when find isn't there or the call failed: the caller searches
 * the old way.
 */
export async function searchAnimeShows(q: string, opts: { limit?: number; signal?: AbortSignal } = {}): Promise<SearchResult | null> {
  let out: LegOutcome | null = null;
  await findSearch.search(q, ['anime'], { limit: opts.limit ?? 5, signal: opts.signal, onLeg: (_leg, o) => { if (!(o.ok && o.partial)) out = o; } });
  const o = out as LegOutcome | null;
  if (!o || o.ok === false || findMissing) return null;
  return { candidates: o.candidates.map((c) => ({ ...c, fit: typeFit(c, 'Anime') })), sources: o.sources };
}
