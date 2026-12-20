// Media v2 · binding a tracker entry to a source id, and refreshing by that id.
//
// Contract for the UI (Writer A):
//   - These functions write ONLY link-owned / source-owned fields on
//     media_tracker (source, source_id, alt_ids, link_status, linked_at,
//     cover_pinned, cover_image under the cover rules below, and the latest-
//     chapter mirror). The user's fields — title, type, status, rating,
//     progress, tags, platform, resume_url — are never touched here.
//   - Every write returns `undo()`, which restores exactly the previous values
//     of the fields it wrote (and nothing else).
//   - Cover rules: never when cover_pinned; for a NEW entry, or when the
//     current cover fails isUsableCover (wrong medium / hotlink-blocked), the
//     source's cover is used; otherwise the current cover stays unless the user
//     explicitly chose "use new cover" (opts.useNewCover).
//   - Before migration 28 is applied, calls resolve { ok: false, reason:
//     'needs-migration' } instead of throwing (see detectMediaV2Schema).

import { supabase } from '@/integrations/supabase/client';
import { isMissingTableError } from '@/lib/work';
import { urlToSave } from '@/lib/cover-copy';
import { coverVerdict } from '@/lib/cover-medium';
import { familyOf } from '@/lib/media-types';
import {
  fetchSourceDetail,
  type Candidate,
  type MediaSource,
  type SourceDetail,
  type TrackerType,
} from '@/lib/media-sources';
import type { Json, Tables, TablesUpdate } from '@/integrations/supabase/types';

export type LinkStatus = 'unlinked' | 'linked' | 'review';

export type MediaLinkFailure = 'needs-migration' | 'not-found' | 'not-linked' | 'source-unavailable' | 'error'
  /** Guarded (bulk) mode only: the row changed since he looked, so nothing was written. A skip, not an error. */
  | 'changed';

export type LinkOutcome<T = object> =
  | ({ ok: true; undo: () => Promise<boolean> } & T)
  | { ok: false; reason: MediaLinkFailure; message?: string };

/** The link/source-owned slice of a media_tracker row. */
export interface LinkFields {
  source: MediaSource | null;
  source_id: string | null;
  alt_ids: Json | null;
  link_status: LinkStatus;
  linked_at: string | null;
  cover_pinned: boolean;
  cover_image: string | null;
  /** Migration 29: who set the cover ('source' when a link sets it). */
  cover_origin?: string | null;
  last_known_latest_chapter: number | null;
  latest_checked_at: string | null;
  latest_changed_at: string | null;
  /** Migration 29: a show's latest aired season / episode (the "N new" for watch types). */
  last_known_latest_season?: number | null;
  last_known_latest_episode?: number | null;
}

const LINK_COLS =
  'id, title, type, source, source_id, alt_ids, link_status, linked_at, cover_pinned, cover_image, cover_origin, last_known_latest_chapter, latest_checked_at, latest_changed_at, last_known_latest_season, last_known_latest_episode';

export type TrackerLinkRow = LinkFields & { id: number; title: string; type: string | null };

/**
 * Bulk / guarded mode for linkEntry: the row as he saw it when he approved.
 * The link is written only while the row still matches, so a rename, a retype,
 * a Fix match or a pin made during the (paced, seconds-long) detail fetch is
 * never overwritten.
 */
export interface LinkExpect {
  title: string;
  type: string | null;
  link_status: string | null;
  cover_pinned: boolean;
  cover_image: string | null;
}

// ---------------------------------------------------------------------------
// Schema detection (migration 28)
// ---------------------------------------------------------------------------

export interface MediaV2Schema { sourceLinks: boolean; progressLog: boolean; importLink: boolean }
let schemaProbe: Promise<MediaV2Schema> | null = null;

/**
 * Whether migration 28 is live (the link columns on media_tracker and the
 * media_progress_log table) and migration 29 (importLink: media_import_map, which
 * ships with the Dropped / On Hold status CHECK). Cached per page load. Use it to
 * HIDE (not empty) surfaces that need it — e.g. the History tab.
 */
export function detectMediaV2Schema(): Promise<MediaV2Schema> {
  if (!schemaProbe) {
    schemaProbe = (async () => {
      const [links, log, imp] = await Promise.all([
        supabase.from('media_tracker').select('link_status').limit(0),
        supabase.from('media_progress_log').select('id').limit(0),
        supabase.from('media_import_map' as never).select('media_id').limit(0),
      ]);
      // 42703 = undefined column (link columns missing); PGRST205/42P01 = table missing.
      const missingCol = (e: unknown) => (e as { code?: string } | null)?.code === '42703' || (e as { code?: string } | null)?.code === 'PGRST204';
      return {
        sourceLinks: !links.error || !(missingCol(links.error) || isMissingTableError(links.error)),
        progressLog: !log.error || !isMissingTableError(log.error),
        // Strict: only a clean answer counts. A false positive here would offer a
        // status the database's CHECK then rejects.
        importLink: !imp.error,
      };
    })().catch(() => ({ sourceLinks: false, progressLog: false, importLink: false }));
  }
  return schemaProbe;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

const isMissing = (e: unknown) => {
  const code = (e as { code?: string } | null)?.code;
  return isMissingTableError(e) || code === '42703' || code === 'PGRST204';
};

async function readLinkRow(trackerId: number): Promise<TrackerLinkRow | MediaLinkFailure> {
  const { data, error } = await supabase
    .from('media_tracker')
    .select(LINK_COLS)
    .eq('id', trackerId)
    .maybeSingle();
  if (error) return isMissing(error) ? 'needs-migration' : 'error';
  if (!data) return 'not-found';
  return data as unknown as TrackerLinkRow;
}

/** Several rows' link slices in one read (bulk Approve): his rows only, by RLS. Missing ids are absent. */
export async function readLinkRows(ids: number[]): Promise<Map<number, TrackerLinkRow>> {
  const out = new Map<number, TrackerLinkRow>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from('media_tracker').select(LINK_COLS).in('id', ids.slice(i, i + 100));
    if (error) throw error;
    for (const r of (data ?? []) as unknown as TrackerLinkRow[]) out.set(r.id, r);
  }
  return out;
}

/** Write `patch`, and build an undo that restores `before`'s values for exactly those keys. */
async function writeWithUndo(
  trackerId: number,
  before: TrackerLinkRow,
  patch: Partial<LinkFields>,
): Promise<{ ok: true; undo: () => Promise<boolean> } | { ok: false; reason: MediaLinkFailure; message?: string }> {
  const keys = Object.keys(patch) as Array<keyof LinkFields>;
  if (keys.length === 0) return { ok: true, undo: async () => true };
  const { error } = await supabase
    .from('media_tracker')
    .update(patch as TablesUpdate<'media_tracker'>)
    .eq('id', trackerId);
  if (error) return { ok: false, reason: isMissing(error) ? 'needs-migration' : 'error', message: error.message };
  const restore: Partial<LinkFields> = {};
  for (const k of keys) (restore as Record<string, unknown>)[k] = before[k];
  return {
    ok: true,
    undo: async () => {
      const { error: e } = await supabase
        .from('media_tracker')
        .update(restore as TablesUpdate<'media_tracker'>)
        .eq('id', trackerId);
      return !e;
    },
  };
}

const coverOf = (detail: SourceDetail | null, candidate?: Candidate | null): string | null =>
  detail?.cover ?? candidate?.cover ?? null;

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Bind an entry to a source work. Writes link fields, fetches detail by id
 * (which also caches it in media_source_meta), mirrors the latest chapter, and
 * applies the cover rules. `isNew`: the entry was just created by the picker.
 * `keepCover`: leave the cover exactly as it is, whatever the rules would do
 * (e.g. he unticked "use the source cover" in the Link-your-library queue).
 * `expect` (bulk runs): write only while the row still looks like this (see
 * LinkExpect); otherwise resolve { ok: false, reason: 'changed' }. If only the
 * cover changed (he pinned or picked one meanwhile), it links WITHOUT touching
 * the cover. Single-title Fix match leaves it unset: today's behaviour.
 */
export async function linkEntry(
  trackerId: number,
  candidate: Candidate,
  opts: {
    useNewCover?: boolean; isNew?: boolean; keepCover?: boolean; expect?: LinkExpect;
    /** Bulk Approve: link from the search result already in hand, with no source call. alt_ids and the
     * latest mirror are left for the update pass (which fetches detail by id, paced, under the source lock). */
    fromProposal?: boolean;
    /** The row as just read (bulk Approve reads them in one query); skips the per-title read. */
    before?: TrackerLinkRow;
    /** A single tapped link (not with `expect`): write the link at once and copy the cover right
     * behind it (the copy is an edge round-trip that held the link write ~2 s). Same rule, guarded
     * on the cover he saw; `coverBehind` says whether it landed, and `undo` takes back both. */
    coverBehind?: boolean;
  } = {},
): Promise<LinkOutcome<{ detail: SourceDetail | null; coverChanged: boolean; before: TrackerLinkRow; written: Partial<LinkFields>; coverBehind?: Promise<boolean> }>> {
  const before = opts.before ?? await readLinkRow(trackerId);
  if (typeof before === 'string') return { ok: false, reason: before };
  const x = opts.expect;
  // Cheap early check (the UPDATE re-checks after the slow fetch).
  if (x && (before.title !== x.title || (before.type ?? null) !== (x.type ?? null) || !linkStatusOk(before.link_status, x))) {
    return { ok: false, reason: 'changed' };
  }

  const type = (before.type || 'Manga') as TrackerType;
  const detail = opts.fromProposal ? null : await fetchSourceDetail(candidate.source, candidate.source_id, type);

  const now = new Date().toISOString();
  const patch: Partial<LinkFields> = {
    source: candidate.source,
    source_id: candidate.source_id,
    link_status: 'linked',
    linked_at: now,
  };
  if (!opts.fromProposal) {
    patch.alt_ids = (detail?.alt_ids ?? {}) as Json;
    const latest = detail?.latest_chapter ?? candidate.latest_chapter ?? null;
    // A novel stays count-less: MangaUpdates' "latest" isn't a chapter count he can log against.
    if (latest != null && familyOf(type) !== 'novel') {
      patch.last_known_latest_chapter = latest;
      patch.latest_checked_at = now;
    }
  }

  // Cover rules (see header), judged by the one judge (cover-medium coverVerdict).
  // E2: the source's art is COPIED into NoteHaven storage before it's saved; that's
  // how a MangaDex-linked title (whose art only exists as copy-only cover_copy_from)
  // gets a cover at all. Before his deploy the copy is 'unavailable': a hotlinkable
  // cover is saved as today, a copy-only one isn't.
  const hotlink = coverOf(detail, candidate);
  // Copy-only art (MangaDex) rides on the search result too, so a link made from the proposal keeps it.
  const copyFrom = (detail as { cover_copy_from?: string | null } | null)?.cover_copy_from
    ?? (candidate as Candidate & { cover_copy_from?: string | null }).cover_copy_from ?? null;
  const newCover = hotlink ?? copyFrom;
  const copyOnly = !hotlink && !!copyFrom;
  const pinned = x ? x.cover_pinned || before.cover_pinned : before.cover_pinned;
  let coverChanged = false;
  const loads = (url: string, origin: string | null | undefined) => {
    const v = coverVerdict(url, type, (origin ?? null) as never);
    return v !== 'wrong-medium' && v !== 'blocked';
  };
  const wantsCover = !opts.keepCover && !pinned && !!newCover && (copyOnly || loads(newCover, 'source')) && newCover !== before.cover_image
    && (opts.useNewCover || opts.isNew || !before.cover_image || !loads(before.cover_image, before.cover_origin));
  const behind = wantsCover && !!opts.coverBehind && !x;
  if (wantsCover && !behind && newCover) {
    const { copyCover } = await import('@/lib/media-cover'); // dynamic: media-cover imports this module
    const to = await urlToSave(copyCover, trackerId, newCover, { copyOnly });
    if (!('reason' in to) && loads(to.url, 'source')) {
      patch.cover_image = to.url;
      patch.cover_origin = 'source';
      coverChanged = true;
    }
  }

  if (!x) {
    const res = await writeWithUndo(trackerId, before, patch);
    if (res.ok === false) return res;
    if (behind && newCover) {
      let undone = false; // an Undo before the copy lands: the cover is never written
      const cover = coverAfterLink(trackerId, before, candidate, newCover, copyOnly, (u) => loads(u, 'source'), () => !undone).catch(() => null);
      const undo = async () => {
        undone = true;
        const back = await cover; // the cover first, then the link
        const okCover = back ? await back() : true;
        return (await res.undo()) && okCover;
      };
      return { ok: true, undo, detail, coverChanged, before, written: patch, coverBehind: cover.then((u) => !!u) };
    }
    return { ...res, detail, coverChanged, before, written: patch };
  }

  // Guarded write: title, type and link state as he saw them; the cover only
  // while unpinned and still the one he saw. If just the cover moved, link anyway.
  let written = patch;
  let res = await writeGuarded(trackerId, before, patch, x);
  if (res.ok === false && res.reason === 'changed' && coverChanged) {
    const { cover_image: _c, cover_origin: _o, ...linkOnly } = patch;
    written = linkOnly;
    res = await writeGuarded(trackerId, before, linkOnly, x);
    coverChanged = false;
  }
  if (res.ok === false) return res;
  return { ...res, detail, coverChanged, before, written };
}

/**
 * linkEntry's cover rule, run right after a single link landed: copy the source's art into his
 * storage, then save it only while the title is still linked to this work, unpinned and showing
 * the cover he saw. Resolves with its own undo (guarded on the cover it wrote), or null.
 */
async function coverAfterLink(
  trackerId: number, before: TrackerLinkRow, candidate: Candidate, newCover: string, copyOnly: boolean, loads: (url: string) => boolean,
  wanted: () => boolean,
): Promise<(() => Promise<boolean>) | null> {
  const { copyCover } = await import('@/lib/media-cover'); // dynamic: media-cover imports this module
  const to = await urlToSave(copyCover, trackerId, newCover, { copyOnly });
  if ('reason' in to || !loads(to.url) || !wanted()) return null;
  let q = supabase.from('media_tracker').update({ cover_image: to.url, cover_origin: 'source' } as TablesUpdate<'media_tracker'>)
    .eq('id', trackerId).eq('source', candidate.source).eq('source_id', candidate.source_id).eq('cover_pinned', false);
  q = (before.cover_image == null ? q.is('cover_image', null) : q.eq('cover_image', before.cover_image)) as typeof q;
  const { data, error } = await q.select('id');
  if (error || !data?.length) return null;
  return async () => {
    const { error: e } = await supabase.from('media_tracker')
      .update({ cover_image: before.cover_image, cover_origin: before.cover_origin } as TablesUpdate<'media_tracker'>)
      .eq('id', trackerId).eq('cover_image', to.url);
    return !e;
  };
}

function linkStatusOk(current: string | null, x: LinkExpect): boolean {
  // An unlinked row may be linked; relinking a linked one needs him to have seen it linked.
  return x.link_status === 'linked' ? current === 'linked' : current !== 'linked';
}

/** writeWithUndo, but only while the row still matches `x` (0 rows → 'changed'). */
async function writeGuarded(
  trackerId: number,
  before: TrackerLinkRow,
  patch: Partial<LinkFields>,
  x: LinkExpect,
): Promise<{ ok: true; undo: () => Promise<boolean> } | { ok: false; reason: MediaLinkFailure; message?: string }> {
  const keys = Object.keys(patch) as Array<keyof LinkFields>;
  if (keys.length === 0) return { ok: true, undo: async () => true };
  let q = supabase.from('media_tracker').update(patch as TablesUpdate<'media_tracker'>).eq('id', trackerId).eq('title', x.title);
  q = (x.type == null ? q.is('type', null) : q.eq('type', x.type)) as typeof q;
  q = (x.link_status === 'linked' ? q.eq('link_status', 'linked') : q.neq('link_status', 'linked')) as typeof q;
  if ('cover_image' in patch) {
    q = q.eq('cover_pinned', false) as typeof q;
    q = (x.cover_image == null ? q.is('cover_image', null) : q.eq('cover_image', x.cover_image)) as typeof q;
  }
  const { data, error } = await q.select('id');
  if (error) return { ok: false, reason: isMissing(error) ? 'needs-migration' : 'error', message: error.message };
  if (!data?.length) return { ok: false, reason: 'changed' };
  const restore: Partial<LinkFields> = {};
  for (const k of keys) (restore as Record<string, unknown>)[k] = before[k];
  return {
    ok: true,
    undo: async () => {
      const { error: e } = await supabase.from('media_tracker').update(restore as TablesUpdate<'media_tracker'>).eq('id', trackerId);
      return !e;
    },
  };
}

/**
 * Remove the binding: the link fields, and the latest that came from the wrong
 * work (no stale "N new" or "Latest 300" left behind). The title as he named it,
 * his progress and his cover stay. Undo puts every one of them back.
 */
export async function unlinkEntry(trackerId: number): Promise<LinkOutcome> {
  const before = await readLinkRow(trackerId);
  if (typeof before === 'string') return { ok: false, reason: before };
  return writeWithUndo(trackerId, before, {
    source: null,
    source_id: null,
    alt_ids: null,
    link_status: 'unlinked',
    linked_at: null,
    last_known_latest_chapter: null,
    last_known_latest_season: null,
    last_known_latest_episode: null,
    latest_checked_at: null,
    latest_changed_at: null,
  });
}

/**
 * Pin (or unpin) the cover. `cover` optionally sets it in the same write:
 * `{ pinned: true, cover: url }` = "keep this one"; `{ pinned: true, cover: null }`
 * = "no cover wanted" (Remove cover). Pinned covers are never replaced by
 * linking, refresh, sweeps or background fills.
 */
export async function setCoverPinned(
  trackerId: number,
  pinned: boolean,
  opts: { cover?: string | null } = {},
): Promise<LinkOutcome> {
  const before = await readLinkRow(trackerId);
  if (typeof before === 'string') return { ok: false, reason: before };
  const patch: Partial<LinkFields> = { cover_pinned: pinned };
  if ('cover' in opts) patch.cover_image = opts.cover ?? null;
  return writeWithUndo(trackerId, before, patch);
}

/**
 * Refresh a LINKED entry by id: fetch detail (the edge upserts
 * media_source_meta) and update the latest-chapter mirror. Never touches the
 * cover or any user field. Idempotent: running it twice gives identical rows
 * apart from the bookkeeping timestamps latest_checked_at / fetched_at;
 * latest_changed_at only moves when the latest actually grows.
 */
export async function refreshLinked(
  trackerId: number,
): Promise<LinkOutcome<{ detail: SourceDetail; latestGrew: boolean; latestChanged: boolean }>> {
  const before = await readLinkRow(trackerId);
  if (typeof before === 'string') return { ok: false, reason: before };
  if (before.link_status !== 'linked' || !before.source || !before.source_id) return { ok: false, reason: 'not-linked' };

  const detail = await fetchSourceDetail(before.source, before.source_id, (before.type || 'Manga') as TrackerType);
  if (!detail) return { ok: false, reason: 'source-unavailable' };

  const now = new Date().toISOString();
  const patch: Partial<LinkFields> = {};
  const latest = detail.latest_chapter ?? null;
  const prev = before.last_known_latest_chapter;
  // A novel stays count-less (its latest is unknown; he logs chapters by hand).
  const counted = familyOf(before.type) !== 'novel';
  const latestGrew = counted && latest != null && prev != null && latest > prev;
  // Never LOWER a stored latest when a source drops (review §B.9): a latest
  // only fills an unknown or grows. A source that forgets chapters can't
  // shrink "N behind".
  if (counted && latest != null && (prev == null || latest > prev)) patch.last_known_latest_chapter = latest;
  if (latestGrew) patch.latest_changed_at = now;
  patch.latest_checked_at = now;

  const res = await writeWithUndo(trackerId, before, patch);
  if (res.ok === false) return res;
  return { ...res, detail, latestGrew, latestChanged: patch.last_known_latest_chapter !== undefined };
}

type MetaRow = Tables<'media_source_meta'>;

/** media_source_meta row → SourceDetail (column names differ in two places: source_url → url). */
export function metaRowToDetail(row: MetaRow): SourceDetail {
  return {
    source: row.source as MediaSource,
    source_id: row.source_id,
    title: row.title,
    alt_titles: row.alt_titles ?? [],
    cover: row.cover,
    year: row.year,
    authors: row.authors ?? [],
    format: row.format,
    medium: (row.medium as SourceDetail['medium']) ?? 'other',
    country: row.country,
    status: (row.status as SourceDetail['status']) ?? null,
    chapters: row.chapters,
    episodes: row.episodes,
    latest_chapter: row.latest_chapter,
    score: row.score,
    url: row.source_url,
    description: row.description,
    banner: row.banner,
    genres: row.genres ?? [],
    total_seasons: row.total_seasons,
    seasons: (row.seasons as unknown as SourceDetail['seasons']) ?? null,
    episodes_detail: (row.episodes_detail as unknown as SourceDetail['episodes_detail']) ?? null,
    cast_members: (row.cast_members as unknown as SourceDetail['cast_members']) ?? null,
    runtime: row.runtime,
    next_airing: (row.next_airing as unknown as SourceDetail['next_airing']) ?? null,
    alt_ids: (row.alt_ids as SourceDetail['alt_ids']) ?? {},
    fetched_at: row.fetched_at,
  };
}

/** Cached source detail for display (no network to the edge; public read). */
export async function readSourceMeta(source: MediaSource, sourceId: string): Promise<SourceDetail | null> {
  const { data, error } = await supabase
    .from('media_source_meta')
    .select('*')
    .eq('source', source)
    .eq('source_id', sourceId)
    .maybeSingle();
  if (error || !data) return null;
  return metaRowToDetail(data);
}

/** Batch read for the grid: one request, keyed "source:source_id". */
/**
 * The grid's slim select: what cards, rails, filters and sorts read. The heavy
 * per-episode lists, cast and banner stay for the detail view (readSourceMeta).
 */
export const SOURCE_META_SLIM =
  'source, source_id, title, genres, status, score, chapters, episodes, total_seasons, seasons, latest_chapter, description, runtime, next_airing, cover';

export async function readSourceMetaBatch(
  pairs: Array<{ source: MediaSource; source_id: string }>,
  cols = '*',
): Promise<Map<string, SourceDetail>> {
  const out = new Map<string, SourceDetail>();
  const bySource = new Map<MediaSource, string[]>();
  for (const p of pairs) bySource.set(p.source, [...(bySource.get(p.source) ?? []), p.source_id]);
  await Promise.all([...bySource.entries()].map(async ([source, ids]) => {
    for (let i = 0; i < ids.length; i += 100) {
      const { data } = await supabase
        .from('media_source_meta')
        .select(cols)
        .eq('source', source)
        .in('source_id', ids.slice(i, i + 100));
      for (const row of (data ?? []) as unknown as MetaRow[]) out.set(`${row.source}:${row.source_id}`, metaRowToDetail(row));
    }
  }));
  return out;
}

// ---------------------------------------------------------------------------
// One show, many seasons (migration 31): the structure link
// ---------------------------------------------------------------------------

export type { StructureLink } from '@/lib/media-sources';
import type { StructureLink } from '@/lib/media-sources';

const STRUCTURE_COLS = 'structure_source, structure_id, last_known_latest_season, last_known_latest_episode, latest_checked_at';
type StructureRow = {
  structure_source: string | null; structure_id: string | null;
  last_known_latest_season: number | null; last_known_latest_episode: number | null; latest_checked_at: string | null;
};

/**
 * Set (or clear, with null) the show a title takes its seasons and airing from.
 * Never touches the primary link, art, description or any user field. A new
 * structure resets the aired-latest bookkeeping (another show's numbers don't
 * carry over; the next check is a baseline, not "new") and asks the update pass
 * for a first look. Guarded on the structure it read; Undo restores all five.
 * Before migration 31: { ok: false, reason: 'needs-migration' }, nothing written.
 */
export async function setStructure(trackerId: number, link: StructureLink | null): Promise<LinkOutcome> {
  const { data, error } = await supabase.from('media_tracker').select(STRUCTURE_COLS).eq('id', trackerId).maybeSingle();
  if (error) return { ok: false, reason: isMissing(error) ? 'needs-migration' : 'error', message: error.message };
  if (!data) return { ok: false, reason: 'not-found' };
  const before = data as unknown as StructureRow;
  if ((before.structure_source ?? null) === (link?.source ?? null) && (before.structure_id ?? null) === (link?.source_id ?? null)) {
    return { ok: true, undo: async () => true };
  }
  const patch: StructureRow = {
    structure_source: link?.source ?? null,
    structure_id: link?.source_id ?? null,
    last_known_latest_season: null,
    last_known_latest_episode: null,
    latest_checked_at: null,
  };
  const guard = (q: unknown, row: StructureRow) => {
    let g = q as { eq: (c: string, v: unknown) => typeof g; is: (c: string, v: null) => typeof g; select: (c: string) => PromiseLike<{ data: unknown[] | null; error: unknown }> };
    g = row.structure_source == null ? g.is('structure_source', null) : g.eq('structure_source', row.structure_source);
    g = row.structure_id == null ? g.is('structure_id', null) : g.eq('structure_id', row.structure_id);
    return g.select('id');
  };
  const res = await guard(supabase.from('media_tracker').update(patch).eq('id', trackerId), before);
  if (res.error) return { ok: false, reason: isMissing(res.error) ? 'needs-migration' : 'error', message: (res.error as { message?: string }).message };
  if (!res.data?.length) return { ok: false, reason: 'changed' };
  return {
    ok: true,
    undo: async () => {
      const back = await guard(supabase.from('media_tracker').update(before).eq('id', trackerId), patch);
      return !back.error && !!back.data?.length;
    },
  };
}
