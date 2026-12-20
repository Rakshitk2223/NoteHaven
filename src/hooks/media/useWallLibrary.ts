// The poster wall's data: his whole library in ONE cached list (1,255 rows is
// small), so search, chips, status and sort run in memory on every keystroke
// (lib/media-wall.ts), plus his own categories, handed to the type registry.
//
// Only the columns the wall reads; paged past the 1000-row cap. Kept in the
// ['mediaWall'] cache, which useProgressMutation patches in place on every tap
// and the add flow / update pass invalidate like the other Media lists.

import { useEffect, useMemo, useState } from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { fetchAllRows } from '@/lib/fetch-all';
import { loadCategories, toTypeDefs, type MediaCategory } from '@/lib/media-categories';
import { setCustomTypes } from '@/lib/media-types';
import { normalizeMediaItem, type MediaItem } from '@/components/media/types';
import { startWallFacts } from '@/lib/wall-facts';
import { foldMerged } from '@/lib/media-live';

export const WALL_KEY = ['mediaWall'] as const;
export const CATEGORIES_KEY = ['mediaCategories'] as const;

const WALL_COLS = [
  'id', 'user_id', 'title', 'type', 'status', 'rating', 'cover_image', 'cover_pinned', 'cover_origin',
  'current_chapter', 'current_season', 'current_episode',
  'created_at', 'updated_at', 'last_activity_at', 'latest_changed_at', 'latest_checked_at',
  'last_known_latest_chapter', 'last_known_latest_season', 'last_known_latest_episode', 'reader_latest_chapter',
  'link_status', 'source', 'source_id', 'resume_url', 'platform',
  // Migration 31: a show's structure link and his per-part counts; linked_at for the part move.
  'structure_source', 'structure_id', 'part_progress', 'linked_at',
  // Migration 34: merged rows are read too, but only so their titles fold into the row he kept.
  'merged_into',
].join(', ');

export type WallRow = MediaItem & { last_activity_at?: string | null; latest_checked_at?: string | null };

/** The whole load (session read included) gives up after this: the error + Retry shows within 10 s. */
export const WALL_DEADLINE_MS = 9000;

/** `p`, or a TimeoutError after `ms` (pure helper; exported for tests). */
export function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('Timed out'), { name: 'TimeoutError' })), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

export const isTimeout = (e: unknown): boolean => {
  const n = (e as { name?: string } | null)?.name;
  return n === 'TimeoutError' || n === 'AbortError';
};

/**
 * No automatic retry: a retry after a fast failure could run a second 9 s load
 * and push the error past 10 s. His Retry button is one tap away.
 */
export const wallRetry = (_failures: number, _e: unknown): boolean => false;

/** How long the link facts stay fresh (useLinkSuspects' staleTime); a fresh copy needs no early read. */
const FACTS_FRESH_MS = 6 * 60 * 60_000;

async function loadWall({ client }: { client: QueryClient }): Promise<WallRow[]> {
  // His link facts in one read, alongside the wall (migration 35), unless a fresh copy is cached already.
  const fresh = client.getQueryCache().findAll({ queryKey: ['linkSourceFacts'] })
    .some((q) => q.state.data !== undefined && Date.now() - q.state.dataUpdatedAt < FACTS_FRESH_MS);
  if (!fresh) startWallFacts();
  return withDeadline(loadWallRows(), WALL_DEADLINE_MS);
}

async function loadWallRows(): Promise<WallRow[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return [];
  // Give up on a page after 8 s (a blocked or dead network otherwise hangs ~15 s before failing).
  const rows = await fetchAllRows<WallRow & { merged_into: number | null }>(() => supabase.from('media_tracker')
    .select(WALL_COLS).eq('user_id', uid).order('id').abortSignal(AbortSignal.timeout(8000)) as never);
  // One read for both: the live titles (liveTitles' rule, in memory), each with the names merged into it.
  return foldMerged(rows).map((r) => normalizeMediaItem(r) as WallRow);
}

/** One title's wall row, fresh (a single check landed): null when it's gone or unreadable. */
export async function loadWallRow(id: number): Promise<WallRow | null> {
  const { data, error } = await supabase.from('media_tracker').select(WALL_COLS).eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? (normalizeMediaItem(data as never) as WallRow) : null;
}

/**
 * The fresh row patched into the wall's list (pure). His progress columns stay as the
 * list has them: the update pass never writes them, and a +1 in flight is newer.
 */
export function mergeWallRow(list: WallRow[] | undefined, fresh: WallRow): WallRow[] | undefined {
  return list?.map((i) => (i.id === fresh.id ? {
    ...fresh,
    current_chapter: i.current_chapter, current_season: i.current_season, current_episode: i.current_episode,
    part_progress: (i as { part_progress?: unknown }).part_progress,
    also_titles: i.also_titles,
  } as WallRow : i));
}

/**
 * A load failure in his words (never a raw "TypeError: Failed to fetch"):
 *   the browser says it's offline        → "You're offline…"
 *   the load hit its deadline            → "…took too long to load…"
 *   a request couldn't reach the server  → "Couldn't reach NoteHaven…" (Supabase returns these as
 *                                           a plain { message: 'TypeError: Failed to fetch' }, not an Error)
 *   anything else (a server refusal…)    → "Couldn't load your library. Try again."
 */
export function wallLoadError(e: unknown, online: boolean = typeof navigator === 'undefined' || navigator.onLine !== false): string {
  if (!online) return 'You’re offline. Reconnect, then tap Retry.';
  const name = (e as { name?: string } | null)?.name;
  const msg = typeof (e as { message?: unknown } | null)?.message === 'string' ? (e as { message: string }).message : String(e ?? '');
  if (name === 'TimeoutError' || name === 'AbortError' || /abort|timed? ?out/i.test(msg)) return 'Your library took too long to load. Check the connection and try again.';
  if (/failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(msg)) return 'Couldn’t reach NoteHaven. Check the connection and try again.';
  return 'Couldn’t load your library. Try again.';
}

export type WallStatus = 'ready' | 'offline-cached' | 'offline' | 'error' | 'loading';

/**
 * What the wall shows (pure):
 *   data + online → ready · data + offline → "Offline · showing what was saved"
 *   no data + offline → "You're offline. Reconnect, then tap Retry." (never endless skeletons)
 *   no data + error → the plain error + Retry · else skeletons.
 */
export function wallStatus(x: { hasData: boolean; isError: boolean; online: boolean }): WallStatus {
  if (x.hasData) return x.online ? 'ready' : 'offline-cached';
  if (!x.online) return 'offline';
  return x.isError ? 'error' : 'loading';
}

/** navigator.onLine, live. */
function useOnline(): boolean {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

/**
 * Warm the wall before he gets there (route-prefetch, on a /media hover or focus): the same keys,
 * fetchers and options as useWallLibrary, so the page finds them in the cache. A fresh copy is reused.
 */
export function prefetchWall(qc: QueryClient): Promise<void> {
  return Promise.all([
    qc.prefetchQuery({ queryKey: WALL_KEY, queryFn: loadWall, retry: wallRetry, networkMode: 'offlineFirst' }),
    qc.prefetchQuery({ queryKey: CATEGORIES_KEY, queryFn: loadCategories, staleTime: 10 * 60_000, retry: 0 }),
  ]).then(() => undefined);
}

export function useWallLibrary() {
  const categories = useQuery<MediaCategory[]>({ queryKey: CATEGORIES_KEY, queryFn: loadCategories, staleTime: 10 * 60_000, retry: 0 });
  // His categories join the registry before anything reads a type (chips, counters, the add sheet).
  useEffect(() => { setCustomTypes(toTypeDefs(categories.data ?? [])); }, [categories.data]);

  // offlineFirst: one attempt even offline (the app's offline cache may answer it); never a silent
  // "paused" query stuck on skeletons. No automatic retry (the error + Retry shows within 9 s).
  const wall = useQuery<WallRow[]>({ queryKey: WALL_KEY, queryFn: loadWall, retry: wallRetry, networkMode: 'offlineFirst' });
  const online = useOnline();
  // Back online after a failed or offline load: load by itself.
  useEffect(() => { if (online && (wall.isError || wall.fetchStatus === 'paused')) void wall.refetch(); }, [online]); // eslint-disable-line react-hooks/exhaustive-deps
  const ownNames = useMemo(() => (categories.data ?? []).map((c) => c.name), [categories.data]);
  return {
    items: wall.data ?? [],
    loading: wall.isLoading,
    online,
    /** What the wall shows: its list, a saved copy offline, "You're offline", an error, or skeletons. */
    status: wallStatus({ hasData: !!wall.data, isError: wall.isError, online }),
    /** True once the list has arrived: counts are shown only then (never "0 titles" while loading). */
    loaded: wall.isSuccess,
    /** This visit's own read has landed (not just the copy saved on the device). */
    fresh: wall.isFetchedAfterMount && wall.isSuccess,
    /** A load is running (the first, or a refresh behind a cached list). */
    fetching: wall.isFetching,
    error: wall.error as Error | null,
    refetch: wall.refetch,
    categories: categories.data ?? [],
    /** True once his categories have arrived (an empty one of his is a real chip). */
    categoriesLoaded: !!categories.data,
    ownNames,
  };
}
