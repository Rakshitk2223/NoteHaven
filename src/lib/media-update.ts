// Library update pass (U4): keeps LINKED titles' "latest" current by id, so "N behind" and the Updates tab fill themselves in and he never
// presses Refresh.
//
//   · Scope: link_status 'linked'. Watching / Reading are checked at most once
//     per 6 h. Every other status except Dropped (Completed, On Hold, Plan to …)
//     gets a SLOW recheck every 7 days, behind the in-progress ones: a finished
//     show's new season or a finished comic's new chapters surface the same way
//     (latest grows → latest_changed_at), and his status is never touched. The 6 h
//     window (latest_checked_at) is skipped when forced (pull-to-refresh on
//     Updates); the weekly one never is. Plus,
//     once, every title linked since its last check, whatever its status:
//     Approve links from the search result alone, and this first look is what
//     fills its details (media_source_meta) and its latest.
//   · By id: action=detail through fetchSourceDetail, never a title search.
//   · Reading: the source's latest chapter → last_known_latest_chapter.
//     Watching: the latest AIRED season + episode (TMDB / TVmaze; AniList splits
//     seasons into separate entries, so an AniList-linked anime has no episode
//     latest) → last_known_latest_season / _episode. Its next air date →
//     release_date (the Calendar's "Media Releases"; formerly written only by
//     Refresh Library).
//   · A stored latest is NEVER lowered when a source drops (§B.9), and
//     latest_changed_at is stamped only when a KNOWN latest GROWS: the first
//     observation is a baseline, not an update.
//   · Bookkeeping columns only (never a user-owned field), each write guarded on
//     the values it read, so a concurrent pass can't double-stamp. Not
//     journaled: this isn't a bulk USER change.
//   · One show, many seasons (migration 31): a watch title with a structure link
//     (structure_source / structure_id: a TMDB or TVmaze show) is checked against
//     THAT, not its primary link, for latest aired and next airing. That also
//     takes those anime off AniList's budget. Its first look after linking still
//     fetches the primary once (art, description), then the structure.
//   · Log-ahead (item 2): when he logs past the stored latest, or opens a title
//     whose last check is older than 6 h, checkSoon(id) puts that title at the
//     FRONT of the queue: checked right away in this tab's pass (or a one-title
//     run), through the same lock and the same yields. A title he's ahead of is
//     also due every hour until the source catches up.
//   · Batched (item 4): routine rechecks go up to 50 titles a call through
//     action=detail_batch (a latest-only answer; ≤ 20 MangaUpdates + AniList
//     comics and ≤ 20 TMDB / TVmaze a call, the ones the edge paces inside);
//     first looks and checkSoon titles stay one by one (they want the full
//     detail, or they want it now). An edge without detail_batch answers
//     "unknown action" once, and the pass goes one by one for the session.
//   · Paced (2.5 s start to start) and single-flight across tabs and devices,
//     sharing one Web Lock with the "Link your library" resolver, so the two
//     never hit the sources at the same time.
//
// Import lazily (it pulls in the Supabase client).

import { supabase } from '@/integrations/supabase/client';
import { liveTitles } from '@/lib/media-live';
import { fetchAllRows } from '@/lib/fetch-all';
import { dateToYMD } from '@/lib/date-utils';
import {
  DETAIL_BATCH_MAX, DETAIL_BATCH_MU_MAX, DETAIL_BATCH_SCREEN_MAX, fetchSourceDetail, fetchSourceDetailBatch,
  type BatchItem, type BatchState, type MediaSource, type SourceDetail, type TrackerType,
} from '@/lib/media-sources';
import { behindCount, latestOf } from '@/components/media/progress-view';
import { structureOf, type StructureFields } from '@/components/media/source-meta';
import type { MediaItem } from '@/components/media/types';
import type { MediaMeta } from '@/lib/media-metadata';
import { SOURCE_TRAFFIC_LOCK, onTakeOver } from '@/lib/media-resolve';
import { familyOf, isReadingType, isWatchingType } from '@/lib/media-types';
import { sourcesYielding } from '@/lib/source-yield';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** The media_tracker columns the pass reads (structure_*: migration 31, may be absent). */
export interface UpdateRow extends StructureFields {
  id: number;
  type: string;
  status: string | null;
  link_status: string | null;
  source: string | null;
  source_id: string | null;
  last_known_latest_chapter: number | null;
  last_known_latest_season: number | null;
  last_known_latest_episode: number | null;
  latest_checked_at: string | null;
  release_date: string | null;
  linked_at?: string | null;
  /** His position (read only, to know when he's ahead of the source). */
  current_chapter?: number | null;
  current_season?: number | null;
  current_episode?: number | null;
}

/** An aired episode position. */
export interface AiredEpisode { season: number; episode: number; air_date: string | null }

/**
 * v2 detail, plus what the edge adds for watch types (supabase v2.ts, final
 * deploy): `last_aired` (TMDB last_episode_to_air / TVmaze's latest aired) and
 * `next_airing` with a `season`. Older edge responses simply lack them.
 */
export type UpdateDetail = SourceDetail & {
  last_aired?: AiredEpisode | null;
  next_airing?: (SourceDetail['next_airing'] & { season?: number | null }) | null;
};

/** Exactly what one row's update writes. Undefined keys are not written. */
export interface UpdatePatch {
  last_known_latest_chapter?: number;
  last_known_latest_season?: number;
  last_known_latest_episode?: number;
  latest_changed_at?: string;
  latest_checked_at: string;
  release_date?: string | null;
}

export interface UpdatePlan {
  patch: UpdatePatch;
  /** A known latest grew (→ latest_changed_at, and an Updates entry). */
  grew: boolean;
  /** The CAS guard: the values this plan was computed from. */
  expected: Pick<UpdateRow, 'last_known_latest_chapter' | 'last_known_latest_season' | 'last_known_latest_episode'>;
}

export type LatestValue = { chapter: number } | { season: number; episode: number };

export type UpdateState = 'idle' | 'running' | 'waiting' | 'done' | 'failed' | 'busy';

export interface UpdateProgress {
  state: UpdateState;
  done: number;
  total: number;
  /** Titles whose latest grew in this pass. */
  grew: number;
  /** Titles the source couldn't answer for (left as they were). */
  failed: number;
  /** The title being checked right now (the wall's "Checking the source now"). */
  current: number | null;
  /** Titles queued by checkSoon and not checked yet. */
  urgent: number[];
  /** search: he's typing a search in the add sheet; the pass waits for him (source-yield.ts). */
  waitingFor: 'hidden' | 'offline' | 'search' | null;
  /** state 'failed': a plain sentence. state 'busy': another pass or the resolver holds the source lock. */
  message: string | null;
  /** Titles whose parts walk (walkPartsSoon) the source couldn't answer this session: the sheet says so, with Retry. */
  walkFailed?: number[];
  /** Titles whose parts walk ENDED this session (answered, failed or skipped): nothing is in flight for them. */
  walked?: number[];
}

export interface UpdateDeps {
  loadRows: () => Promise<UpdateRow[]>;
  /** Those rows (linked or not; the pass skips what it can't check). */
  loadRowsById: (ids: number[]) => Promise<UpdateRow[]>;
  fetchDetail: (source: MediaSource, id: string, type: TrackerType) => Promise<UpdateDetail | null>;
  /** Many at once (aligned results); 'unsupported' = no batch on this edge; null = that call failed. Absent = never batch. */
  fetchDetailBatch?: (items: BatchItem[]) => Promise<Array<{ state: BatchState; detail: UpdateDetail | null; parts_stale?: boolean }> | 'unsupported' | null>;
  /** Write `patch` to row `id` only if it still holds `expected`; true when a row was updated. */
  writeRow: (id: number, patch: UpdatePatch, expected: UpdatePlan['expected']) => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  isHidden: () => boolean;
  isOffline: () => boolean;
  /** A user search holds the sources right now. */
  userSearching: () => boolean;
}

export const UPDATE_MAX_AGE_MS = 6 * 60 * 60 * 1000;
export const UPDATE_PACE_MS = 2500;
/** A title he's ahead of is rechecked at most this often until the source catches up. */
export const AHEAD_RECHECK_MS = 60 * 60 * 1000;
/** Linked titles he isn't following right now (Completed, On Hold, Plan to …): checked weekly. */
export const SLOW_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;
/** A log-ahead never re-asks a source answered this recently (a burst of taps is one check). */
export const LOG_AHEAD_MIN_MS = 10 * 60 * 1000;

const IN_PROGRESS: ReadonlySet<string> = new Set(['Watching', 'Reading']);

// ---------------------------------------------------------------------------
// Pure parts (Vitest-covered)
// ---------------------------------------------------------------------------

/**
 * What one check of this row asks, in order. The LAST answer is what the plan
 * reads; earlier ones only fill media_source_meta (the primary's first look on a
 * structured title).
 */
export function checksFor(row: UpdateRow): Array<{ source: MediaSource; id: string }> {
  const primary = { source: row.source as MediaSource, id: row.source_id! };
  const st = structureOf(row);
  if (!st) return [primary];
  const shape = { source: st.source as MediaSource, id: st.source_id };
  return needsFirstLook(row) ? [primary, shape] : [shape];
}

/**
 * Where a show's parts come from: its AniList entry (the franchise walk), else
 * its structure show (TMDB seasons), else its primary link (pure).
 */
export function partsChecks(row: Pick<UpdateRow, 'source' | 'source_id' | 'structure_source' | 'structure_id'>): Array<{ source: MediaSource; id: string }> {
  if (row.source === 'anilist' && row.source_id) return [{ source: 'anilist', id: row.source_id }];
  if (row.structure_source && row.structure_id) return [{ source: row.structure_source as MediaSource, id: row.structure_id }];
  return row.source && row.source_id ? [{ source: row.source as MediaSource, id: row.source_id }] : [];
}

/** Linked since its last check (or never checked): its details haven't been fetched yet. */
export const needsFirstLook = (r: Pick<UpdateRow, 'latest_checked_at' | 'linked_at'>): boolean =>
  !r.latest_checked_at || (!!r.linked_at && Date.parse(r.linked_at) > Date.parse(r.latest_checked_at));

const checkedMs = (r: Pick<UpdateRow, 'latest_checked_at'>) => (r.latest_checked_at ? Date.parse(r.latest_checked_at) || 0 : 0);

/** A position, for comparing against the stored latest. */
export interface Position { current_chapter?: number | null; current_season?: number | null; current_episode?: number | null }

/**
 * He's past what the source last said: a chapter beyond the latest out, or a
 * season / episode beyond the latest aired. Unknown latests are never "ahead"
 * (the first look fills them).
 */
export function aheadOfLatest(
  row: Pick<UpdateRow, 'type' | 'last_known_latest_chapter' | 'last_known_latest_season' | 'last_known_latest_episode'>,
  pos: Position,
  /**
   * The show's parts, as absolute episodes (show-parts absoluteEpisode), when known. The link's
   * source and the parts may number seasons differently (a donghua the source lists as ONE
   * season of 111 episodes, the parts as five seasons of 26): then S2 · E8 (episode 34) is NOT
   * ahead of S1 · E111. Both sides are compared as episodes from the start whenever both can be.
   */
  absolute?: (season: number, episode: number) => number | null,
): boolean {
  if (isReadingType(row.type)) {
    const latest = row.last_known_latest_chapter;
    return latest != null && pos.current_chapter != null && pos.current_chapter > latest;
  }
  if (isWatchingType(row.type)) {
    const ls = row.last_known_latest_season, le = row.last_known_latest_episode;
    if (ls == null || le == null) return false;
    const s = pos.current_season ?? 1, e = pos.current_episode ?? 0;
    const mine = absolute?.(s, e) ?? null;
    const theirs = absolute?.(ls, le) ?? null;
    if (mine != null && theirs != null) return mine > theirs;
    return s > ls || (s === ls && e > le);
  }
  return false;
}

/**
 * After a progress write: check this title's source now? Yes when it's linked,
 * the write put him past the stored latest, and the source wasn't asked in the
 * last 10 minutes (a burst of taps is one check).
 */
export function shouldCheckAfterWrite(row: UpdateRow, after: Position, nowMs: number): boolean {
  if (row.link_status !== 'linked' || !row.source || !row.source_id) return false;
  if (!aheadOfLatest(row, after)) return false;
  return nowMs - checkedMs(row) >= LOG_AHEAD_MIN_MS;
}

/** Opening a title: check it now when it's linked and its last check is older than the 6 h window. */
export function shouldCheckOnOpen(row: Pick<UpdateRow, 'link_status' | 'source' | 'source_id' | 'latest_checked_at'>, nowMs: number, maxAgeMs = UPDATE_MAX_AGE_MS): boolean {
  if (row.link_status !== 'linked' || !row.source || !row.source_id) return false;
  return nowMs - checkedMs(row) >= maxAgeMs;
}

/**
 * Rows this pass should check now, in order: first looks (linked since the last
 * check, any status), titles he's logged past the source on (hourly), the
 * in-progress ones older than 6 h (or forced), then the weekly look at the rest
 * (not Dropped). Stalest first within each.
 */
export function dueForUpdate(rows: UpdateRow[], nowMs: number, opts: { maxAgeMs?: number; force?: boolean } = {}): UpdateRow[] {
  const maxAge = opts.maxAgeMs ?? UPDATE_MAX_AGE_MS;
  const checked = checkedMs;
  const counted = (r: UpdateRow) => isReadingType(r.type) || isWatchingType(r.type);
  const ahead = (r: UpdateRow) => counted(r) && r.status !== 'Dropped' && aheadOfLatest(r, r) && nowMs - checked(r) >= AHEAD_RECHECK_MS;
  const following = (r: UpdateRow) => IN_PROGRESS.has(r.status ?? '') && counted(r) && (opts.force || nowMs - checked(r) >= maxAge);
  // Not followed right now, not given up on: a weekly look (force doesn't hurry it).
  const slow = (r: UpdateRow) => !IN_PROGRESS.has(r.status ?? '') && r.status !== 'Dropped' && counted(r) && nowMs - checked(r) >= SLOW_RECHECK_MS;
  // First looks, then titles he's ahead of, then what he follows, then the weekly ones; stalest first in each.
  const tier = (r: UpdateRow) => (needsFirstLook(r) ? 0 : ahead(r) ? 1 : following(r) ? 2 : 3);
  return rows
    .filter((r) => r.link_status === 'linked' && r.source && r.source_id)
    // Novels are count-less (MangaUpdates gives no chapter count): nothing to check, he logs by hand.
    .filter((r) => familyOf(r.type) !== 'novel')
    .filter((r) => needsFirstLook(r) || ahead(r) || following(r) || slow(r))
    .sort((a, b) => tier(a) - tier(b) || checked(a) - checked(b) || a.id - b.id);
}

/**
 * The rows one detail_batch call checks, starting at `start`: consecutive rows
 * that aren't first looks (those want the full detail), skipping `skip`, up to
 * DETAIL_BATCH_MAX checks with at most DETAIL_BATCH_MU_MAX from MangaUpdates.
 * `next` is where the following call starts. Always takes at least one row
 * when the first one fits.
 */
export function takeBatch(rows: UpdateRow[], start: number, skip: (r: UpdateRow) => boolean = () => false): { group: UpdateRow[]; next: number } {
  const group: UpdateRow[] = [];
  let checks = 0, slow = 0, screen = 0, i = start;
  for (; i < rows.length; i++) {
    const r = rows[i];
    if (skip(r)) continue;
    if (needsFirstLook(r)) break;
    const cs = checksFor(r);
    // Paced one by one inside a call (backend's sizing): MangaUpdates, and an
    // AniList comic (its latest comes from MangaUpdates by stored id), share ≤ 20;
    // TMDB / TVmaze share ≤ 20. AniList anime and MangaDex only count toward 50.
    const s = cs.filter((c) => c.source === 'mangaupdates' || (c.source === 'anilist' && isReadingType(r.type))).length;
    const t = cs.filter((c) => c.source === 'tmdb' || c.source === 'tvmaze').length;
    if (checks + cs.length > DETAIL_BATCH_MAX || slow + s > DETAIL_BATCH_MU_MAX || screen + t > DETAIL_BATCH_SCREEN_MAX) break;
    group.push(r); checks += cs.length; slow += s; screen += t;
  }
  return { group, next: i };
}

const beforeOrAt = (iso: string | null | undefined, now: Date) => {
  if (!iso) return false;
  // A bare date ("2026-09-28") counts as aired on that local day.
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso <= dateToYMD(now);
  const t = Date.parse(iso);
  return Number.isFinite(t) && t <= now.getTime();
};
const later = (a: AiredEpisode, b: AiredEpisode) => a.season > b.season || (a.season === b.season && a.episode > b.episode);

/**
 * The latest AIRED episode for a watch-type detail: the edge's `last_aired`
 * when present, else the highest (season, episode) in episodes_detail that has
 * aired. AniList never answers this (it splits seasons into separate entries).
 */
export function latestAired(detail: UpdateDetail, now: Date): AiredEpisode | null {
  if (detail.source === 'anilist') return null;
  if (detail.last_aired && detail.last_aired.season > 0 && detail.last_aired.episode > 0) return detail.last_aired;
  let best: AiredEpisode | null = null;
  for (const e of detail.episodes_detail ?? []) {
    if (!(e?.season > 0) || !(e?.number > 0) || !beforeOrAt(e.air_date, now)) continue;
    const cur = { season: e.season, episode: e.number, air_date: e.air_date };
    if (!best || later(cur, best)) best = cur;
  }
  return best;
}

/**
 * The next air date (YYYY-MM-DD) for release_date: `next_airing`, else the
 * soonest future episode. undefined = nothing to say (leave the column alone);
 * null = it has episode dates but none upcoming, so clear a stale date.
 */
export function nextReleaseDate(detail: UpdateDetail, now: Date): string | null | undefined {
  const at = detail.next_airing?.airs_at;
  if (at) {
    const ymd = /^\d{4}-\d{2}-\d{2}$/.test(at) ? at : Number.isFinite(Date.parse(at)) ? dateToYMD(new Date(at)) : null;
    if (ymd) return ymd;
  }
  const eps = detail.episodes_detail ?? [];
  const dated = eps.filter((e) => e?.air_date);
  if (!dated.length) return undefined;
  const future = dated.filter((e) => !beforeOrAt(e.air_date, now)).map((e) => String(e.air_date).slice(0, 10)).sort();
  return future[0] ?? null;
}

/** One row + its fresh detail → what to write. Never lowers a stored latest. */
export function planUpdate(row: UpdateRow, detail: UpdateDetail, nowIso: string): UpdatePlan {
  const now = new Date(nowIso);
  const patch: UpdatePatch = { latest_checked_at: nowIso };
  const expected = {
    last_known_latest_chapter: row.last_known_latest_chapter,
    last_known_latest_season: row.last_known_latest_season,
    last_known_latest_episode: row.last_known_latest_episode,
  };
  let grew = false;

  if (isReadingType(row.type)) {
    const src = detail.latest_chapter;
    const prev = row.last_known_latest_chapter;
    if (src != null && Number.isFinite(src) && (prev == null || src > prev)) {
      patch.last_known_latest_chapter = src;
      grew = prev != null;
    }
  } else if (isWatchingType(row.type)) {
    const aired = latestAired(detail, now);
    const prev = row.last_known_latest_season != null && row.last_known_latest_episode != null
      ? { season: row.last_known_latest_season, episode: row.last_known_latest_episode, air_date: null }
      : null;
    if (aired && (!prev || later(aired, prev))) {
      patch.last_known_latest_season = aired.season;
      patch.last_known_latest_episode = aired.episode;
      grew = prev != null;
    }
    const next = nextReleaseDate(detail, now);
    if (next !== undefined && next !== (row.release_date ?? null)) patch.release_date = next;
  }
  if (grew) patch.latest_changed_at = nowIso;
  return { patch, grew, expected };
}

// ---- Updates feed -------------------------------------------------------------

/** The media_tracker columns the Updates feed reads. */
export interface UpdateFeedRow extends Pick<MediaItem, 'id' | 'title' | 'type' | 'status' | 'cover_image' | 'current_chapter' | 'current_episode' | 'current_season'> {
  last_known_latest_chapter: number | null;
  reader_latest_chapter: number | null;
  last_known_latest_season: number | null;
  last_known_latest_episode: number | null;
  latest_changed_at: string;
}

export interface UpdateEntry {
  id: number;
  title: string;
  type: string;
  cover_image: string | null;
  changed_at: string;
  /** Reading: the chapter now out ("Ch 125"); watching: the latest aired episode ("S2 · E5"). */
  latest: LatestValue | null;
  /** How far behind HE is: progress-view's behindCount vs his own progress (null = unknown). */
  behind: number | null;
}

export interface UpdateDay { day: string; entries: UpdateEntry[] }

/** latestOf reads watch-type latests from meta.episodes_detail; feed it the stored position. */
function metaFromColumns(r: UpdateFeedRow): MediaMeta | null {
  if (!isWatchingType(r.type) || r.last_known_latest_season == null || r.last_known_latest_episode == null) return null;
  const aired = dateToYMD(new Date(r.latest_changed_at));
  return {
    episodes_detail: [{ season: r.last_known_latest_season, number: r.last_known_latest_episode, name: '', air_date: aired, runtime: null, overview: null }],
  } as unknown as MediaMeta;
}

/** Rows → entries grouped by LOCAL day, newest first. */
export function groupUpdates(rows: UpdateFeedRow[]): UpdateDay[] {
  const byDay = new Map<string, UpdateEntry[]>();
  const sorted = [...rows].sort((a, b) => Date.parse(b.latest_changed_at) - Date.parse(a.latest_changed_at) || a.id - b.id);
  for (const r of sorted) {
    const item = r as unknown as MediaItem;
    const meta = metaFromColumns(r);
    const latestN = latestOf(item, meta);
    const latest: LatestValue | null = isReadingType(r.type)
      ? (latestN != null ? { chapter: latestN } : null)
      : r.last_known_latest_season != null && r.last_known_latest_episode != null
        ? { season: r.last_known_latest_season, episode: r.last_known_latest_episode } : null;
    const day = dateToYMD(new Date(r.latest_changed_at));
    const list = byDay.get(day) ?? [];
    list.push({
      id: r.id, title: r.title, type: r.type, cover_image: r.cover_image ?? null, changed_at: r.latest_changed_at,
      latest, behind: behindCount(item, meta),
    });
    byDay.set(day, list);
  }
  return [...byDay.entries()].map(([day, entries]) => ({ day, entries }));
}

// ---------------------------------------------------------------------------
// I/O
// ---------------------------------------------------------------------------

async function sessionUserId(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) throw new Error('Not signed in');
  return session.user.id;
}

const ROW_COLS = 'id, type, status, link_status, source, source_id, last_known_latest_chapter, last_known_latest_season, last_known_latest_episode, latest_checked_at, release_date, linked_at, current_chapter, current_season, current_episode';

/** Load with the structure columns; without them if migration 31 isn't there (today's behaviour). */
async function withStructureCols<T>(load: (cols: string) => Promise<T>): Promise<T> {
  try {
    return await load(`${ROW_COLS}, structure_source, structure_id`);
  } catch (e) {
    const code = (e as { code?: string } | null)?.code;
    if (code === '42703' || code === 'PGRST204') return load(ROW_COLS);
    throw e;
  }
}

const defaultDeps: UpdateDeps = {
  loadRows: async () => {
    const uid = await sessionUserId();
    return withStructureCols((cols) => fetchAllRows<UpdateRow>(() => liveTitles(supabase.from('media_tracker')
      .select(cols).eq('user_id', uid).eq('link_status', 'linked')).order('id') as never));
  },
  loadRowsById: async (ids) => {
    if (!ids.length) return [];
    const uid = await sessionUserId();
    return withStructureCols(async (cols) => {
      const { data, error } = await supabase.from('media_tracker').select(cols).eq('user_id', uid).in('id', ids);
      if (error) throw error;
      return (data ?? []) as unknown as UpdateRow[];
    });
  },
  fetchDetail: (source, id, type) => fetchSourceDetail(source, id, type) as Promise<UpdateDetail | null>,
  fetchDetailBatch: (items) => fetchSourceDetailBatch(items) as ReturnType<NonNullable<UpdateDeps['fetchDetailBatch']>>,
  writeRow: async (id, patch, expected) => {
    const uid = await sessionUserId();
    let q = supabase.from('media_tracker').update(patch as never).eq('id', id).eq('user_id', uid);
    for (const [col, v] of Object.entries(expected)) q = (v == null ? q.is(col as never, null) : q.eq(col as never, v as never)) as typeof q;
    const { data, error } = await q.select('id');
    if (error) throw error;
    return (data ?? []).length > 0;
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
  isHidden: () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  isOffline: () => typeof navigator !== 'undefined' && navigator.onLine === false,
  userSearching: () => sourcesYielding(),
};

/** Titles whose latest grew since `since` (ISO), grouped by local day, for the Updates tab. */
export async function fetchUpdates(opts: { since: string; limit?: number }): Promise<UpdateDay[]> {
  const uid = await sessionUserId();
  const { data, error } = await liveTitles(supabase.from('media_tracker')
    .select('id, title, type, status, cover_image, current_chapter, current_episode, current_season, last_known_latest_chapter, reader_latest_chapter, last_known_latest_season, last_known_latest_episode, latest_changed_at')
    .eq('user_id', uid)).gte('latest_changed_at', opts.since)
    .order('latest_changed_at', { ascending: false }).limit(opts.limit ?? 300);
  if (error) throw error;
  return groupUpdates((data ?? []) as unknown as UpdateFeedRow[]);
}

// ---------------------------------------------------------------------------
// The pass
// ---------------------------------------------------------------------------

export interface LibraryUpdater {
  /**
   * Run one pass (force = ignore the 6 h throttle: pull-to-refresh). Resolves when it ends.
   * wait = queue for the source lock instead of giving up (after an Approve: the
   * first looks run as soon as linking lets go of the sources).
   */
  run(opts?: { force?: boolean; wait?: boolean }): Promise<UpdateProgress>;
  /**
   * Check these titles first, now (log-ahead, or opening a stale title). A
   * running pass in this tab takes them next; otherwise a pass starts for them
   * alone. If another tab or the resolver holds the sources, they wait at the
   * front for this tab's next pass.
   */
  checkSoon(ids: number[]): void;
  /** A show opened without its parts (or with an incomplete walk): fetch its full detail now, so the edge stores them. */
  /** force: his "Check for more parts" tap (a walk that ended within UPDATE_MAX_AGE_MS is otherwise not rerun). */
  walkPartsSoon(ids: number[], opts?: { force?: boolean }): void;
  cancel(): void;
  getProgress(): UpdateProgress;
  subscribe(fn: (p: UpdateProgress) => void): () => void;
}

export function createUpdater(overrides: Partial<UpdateDeps> = {}, opts: { paceMs?: number; pollMs?: number } = {}): LibraryUpdater {
  const d: UpdateDeps = { ...defaultDeps, ...overrides };
  const paceMs = opts.paceMs ?? UPDATE_PACE_MS;
  const pollMs = opts.pollMs ?? 2000;
  let progress: UpdateProgress = { state: 'idle', done: 0, total: 0, grew: 0, failed: 0, current: null, urgent: [], waitingFor: null, message: null, walkFailed: [], walked: [] };
  /** checkSoon's queue, oldest first. */
  const urgent: number[] = [];
  /** walkPartsSoon's queue (one full detail each). */
  const partsQueue: number[] = [];
  const subs = new Set<(p: UpdateProgress) => void>();
  const emit = (patch: Partial<UpdateProgress>) => {
    progress = { ...progress, ...patch };
    for (const fn of subs) { try { fn(progress); } catch { /* a bad subscriber can't stop the pass */ } }
  };
  let running = false;
  let cancelled = false;
  // "Link here" in another tab: this pass stops (it runs again on the next Media open).
  if (typeof window !== 'undefined') onTakeOver(() => { if (running) cancelled = true; }, { includeSelf: true });

  const checkable = (r: UpdateRow | undefined): r is UpdateRow => !!r && r.link_status === 'linked' && !!r.source && !!r.source_id;

  /** The next urgent row (checkSoon), loaded fresh: his write may be newer than the pass's list. */
  async function nextUrgent(): Promise<UpdateRow | null> {
    while (urgent.length) {
      const id = urgent.shift()!;
      emit({ urgent: [...urgent] });
      const [row] = await d.loadRowsById([id]).catch(() => [] as UpdateRow[]);
      if (checkable(row)) return row;
    }
    return null;
  }

  /** One row's answer → its write (or a failure, left as it was and tried again next pass). */
  async function settle(row: UpdateRow, detail: UpdateDetail | null): Promise<void> {
    if (!detail) {
      emit({ done: progress.done + 1, failed: progress.failed + 1 });
      return;
    }
    const nowIso = new Date(d.now()).toISOString();
    const plan = planUpdate(row, detail, nowIso);
    const wrote = await d.writeRow(row.id, plan.patch, plan.expected);
    emit({ done: progress.done + 1, grew: progress.grew + (wrote && plan.grew ? 1 : 0) });
  }

  const pace = async (started: number) => {
    const left = paceMs - (d.now() - started);
    if (left > 0) await d.sleep(left);
  };

  async function checkRow(row: UpdateRow): Promise<void> {
    const started = d.now();
    emit({ current: row.id });
    let detail: UpdateDetail | null = null;
    for (const c of checksFor(row)) {
      try { detail = await d.fetchDetail(c.source, c.id, row.type as TrackerType); } catch { detail = null; }
    }
    await settle(row, detail);
    emit({ current: null });
    await pace(started);
  }

  /** No batch on this edge (or none given): one by one for the rest of this updater's life. */
  let batchOff = !d.fetchDetailBatch;
  /** Batched titles whose parts need one full action=detail, at the end of the pass. */
  const partsStale: UpdateRow[] = [];

  const endWalk = (id: number) => [...(progress.walked ?? []).filter((x) => x !== id), id];
  /** When each title's walk last ended this session: not rerun within UPDATE_MAX_AGE_MS unless he forces it. */
  const walkedAt = new Map<number, number>();
  /** Titles he asked to walk again by hand ("Check for more parts"). */
  const forceWalk = new Set<number>();

  /** The full detail for a parts-stale title: fills its parts in media_source_meta; its latest is already written. */
  async function walkParts(row: UpdateRow): Promise<void> {
    const forced = forceWalk.delete(row.id);
    const last = walkedAt.get(row.id);
    if (!forced && last !== undefined && d.now() - last < UPDATE_MAX_AGE_MS) { emit({ walked: endWalk(row.id) }); return; }
    const started = d.now();
    emit({ current: row.id });
    let ok = true;
    for (const c of partsChecks(row)) {
      let got: UpdateDetail | null = null;
      try { got = await d.fetchDetail(c.source, c.id, row.type as TrackerType); } catch { got = null; }
      if (!got) ok = false;
    }
    // One failure is reported once (never retried in a loop): the sheet offers Retry.
    const failed = (progress.walkFailed ?? []).filter((x) => x !== row.id);
    if (ok) walkedAt.set(row.id, d.now()); // a failed walk may be asked again any time
    emit({ current: null, walkFailed: ok ? failed : [...failed, row.id], walked: endWalk(row.id) });
    await pace(started);
  }

  /** Up to 50 titles in one call. False when the group must be checked one by one instead. */
  async function checkGroup(group: UpdateRow[]): Promise<boolean> {
    const started = d.now();
    const plan = group.map((row) => ({ row, checks: checksFor(row) }));
    const items: BatchItem[] = plan.flatMap(({ row, checks }) => checks.map((c) => ({ source: c.source, id: c.id, type: row.type })));
    let res: Awaited<ReturnType<NonNullable<UpdateDeps['fetchDetailBatch']>>>;
    try { res = await d.fetchDetailBatch!(items); } catch { res = null; }
    if (res === 'unsupported') { batchOff = true; return false; }
    if (!res || res.length !== items.length) { await pace(started); return false; }
    let k = 0;
    for (const { row, checks } of plan) {
      const mine = res.slice(k, k + checks.length);
      k += checks.length;
      const last = mine[mine.length - 1]; // the answer the plan reads (a structured title's show)
      await settle(row, last.state === 'ok' ? last.detail : null);
      // Its parts need a full walk (never walked, cut short, a new season): one action=detail later in this pass.
      if (mine.some((r) => r.parts_stale)) partsStale.push(row);
    }
    await pace(started);
    return true;
  }

  /** Wait while hidden / offline / he's searching; false when cancelled. */
  async function mayGo(): Promise<boolean> {
    for (;;) {
      if (cancelled) return false;
      const why = d.isOffline() ? 'offline' : d.isHidden() ? 'hidden' : d.userSearching() ? 'search' : null;
      if (!why) break;
      if (progress.waitingFor !== why) emit({ state: 'waiting', waitingFor: why });
      await d.sleep(pollMs);
    }
    if (progress.state !== 'running') emit({ state: 'running', waitingFor: null });
    return true;
  }

  /** urgentOnly: a pass started by checkSoon; it checks the queued titles and stops. */
  async function pass(force: boolean, urgentOnly: boolean): Promise<void> {
    const rows = urgentOnly ? [] : dueForUpdate(await d.loadRows(), d.now(), { force });
    const seen = new Set<number>();
    emit({ total: rows.length + urgent.length, done: 0, grew: 0, failed: 0 });
    let i = 0;
    for (;;) {
      if (!(await mayGo())) return;
      const hot = await nextUrgent();
      if (hot) {
        seen.add(hot.id);
        await checkRow(hot);
        continue;
      }
      if (partsQueue.length) {
        const id = partsQueue.shift()!;
        emit({ urgent: [...urgent, ...partsQueue] });
        const [row] = await d.loadRowsById([id]).catch(() => [] as UpdateRow[]);
        if (checkable(row)) await walkParts(row);
        else emit({ walked: endWalk(id) }); // nothing to ask: the sheet stops waiting
        continue;
      }
      // Skip a row an urgent check already covered in this pass.
      while (i < rows.length && seen.has(rows[i].id)) { i += 1; emit({ done: progress.done + 1 }); }
      if (i >= rows.length) {
        const stale = partsStale.shift();
        if (!stale) return;
        await walkParts(stale);
        continue;
      }
      if (!batchOff && !needsFirstLook(rows[i])) {
        const { group, next } = takeBatch(rows, i, (r) => seen.has(r.id));
        if (group.length > 1) {
          for (const r of group) seen.add(r.id);
          if (await checkGroup(group)) { i = next; continue; }
          for (const r of group) seen.delete(r.id); // fall through: one by one from here
        }
      }
      await checkRow(rows[i++]);
    }
  }

  return {
    async run(runOpts = {}) {
      return start(!!runOpts.force, !!runOpts.wait, false);
    },
    walkPartsSoon(ids, opts = {}) {
      let added = false;
      if (opts.force) for (const id of ids) if (Number.isFinite(id)) forceWalk.add(id);
      for (const id of ids) if (Number.isFinite(id) && !partsQueue.includes(id)) { partsQueue.push(id); added = true; }
      if (!added) return;
      emit({ urgent: [...urgent, ...partsQueue], walkFailed: (progress.walkFailed ?? []).filter((x) => !ids.includes(x)), walked: (progress.walked ?? []).filter((x) => !ids.includes(x)) });
      if (!running) void start(false, false, true);
    },
    checkSoon(ids) {
      let added = false;
      for (const id of ids) if (Number.isFinite(id) && !urgent.includes(id)) { urgent.push(id); added = true; }
      if (!added) return;
      emit({ urgent: [...urgent], total: progress.total + (running ? 1 : 0) });
      if (!running) void start(false, false, true);
    },
    cancel() { cancelled = true; },
    getProgress: () => progress,
    subscribe(fn) { subs.add(fn); fn(progress); return () => { subs.delete(fn); }; },
  };

  async function start(force: boolean, wait: boolean, urgentOnly: boolean): Promise<UpdateProgress> {
      if (running) return progress;
      running = true;
      cancelled = false;
      emit({ state: 'running', message: null, waitingFor: null });
      const body = async () => {
        try {
          await pass(force, urgentOnly);
          emit({ state: 'done', waitingFor: null });
        } catch {
          emit({ state: 'failed', waitingFor: null, message: "Couldn't check for new chapters and episodes. Nothing was changed." });
        } finally {
          running = false;
        }
      };
      const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
      if (!locks) await body();
      else {
        try {
          await locks.request(SOURCE_TRAFFIC_LOCK, { ifAvailable: !wait }, async (lock) => {
            if (!lock) {
              running = false;
              emit({ state: 'busy', message: 'Linking or another update is using the sources right now.' });
              return;
            }
            await body();
          });
        } catch (e) {
          // Stolen by "Link here": the pass was told to stop; it runs again next time.
          if ((e as { name?: string } | null)?.name !== 'AbortError') throw e;
        }
      }
      return progress;
  }
}

let shared: LibraryUpdater | null = null;
/** The app's one updater (Media open and pull-to-refresh share it). */
export function getUpdater(): LibraryUpdater {
  shared ??= createUpdater();
  return shared;
}

/** A row as the page holds it (select('*')): the columns the triggers read. */
type HeldRow = Partial<UpdateRow> & Pick<UpdateRow, 'id' | 'type'>;
const asRow = (r: HeldRow): UpdateRow => ({
  status: null, link_status: null, source: null, source_id: null, last_known_latest_chapter: null,
  last_known_latest_season: null, last_known_latest_episode: null, latest_checked_at: null, release_date: null, ...r,
});

/** After a saved progress write: he's past what the source said, so ask it now. */
export function checkAfterWrite(row: HeldRow, after: Position, updater: Pick<LibraryUpdater, 'checkSoon'> = getUpdater(), nowMs = Date.now()): boolean {
  if (!shouldCheckAfterWrite(asRow(row), after, nowMs)) return false;
  updater.checkSoon([row.id]);
  return true;
}

/** Opening a title: refresh it when its last check is older than the 6 h window. */
export function checkOnOpen(row: HeldRow, updater: Pick<LibraryUpdater, 'checkSoon'> = getUpdater(), nowMs = Date.now()): boolean {
  if (!shouldCheckOnOpen(asRow(row), nowMs)) return false;
  updater.checkSoon([row.id]);
  return true;
}
