// The poster wall's data: his whole library in ONE cached list (1,255 rows is
// small), so search, chips, status and sort run in memory on every keystroke
// (lib/media-wall.ts), plus his own categories, handed to the type registry.
//
// Only the columns the wall reads; paged past the 1000-row cap. Kept in the
// ['mediaWall'] cache, which useProgressMutation patches in place on every tap
// and the add flow / update pass invalidate like the other Media lists.

import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { fetchAllRows } from '@/lib/fetch-all';
import { loadCategories, toTypeDefs, type MediaCategory } from '@/lib/media-categories';
import { setCustomTypes } from '@/lib/media-types';
import { normalizeMediaItem, type MediaItem } from '@/components/media/types';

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

async function loadWall(): Promise<WallRow[]> {
  return withDeadline(loadWallRows(), WALL_DEADLINE_MS);
}

async function loadWallRows(): Promise<WallRow[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return [];
  // Give up on a page after 8 s (a blocked or dead network otherwise hangs ~15 s before failing).
  const rows = await fetchAllRows<WallRow>(() => supabase.from('media_tracker')
    .select(WALL_COLS).eq('user_id', uid).order('id').abortSignal(AbortSignal.timeout(8000)) as never);
  return rows.map((r) => normalizeMediaItem(r) as WallRow);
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

export function useWallLibrary() {
  const categories = useQuery<MediaCategory[]>({ queryKey: CATEGORIES_KEY, queryFn: loadCategories, staleTime: 10 * 60_000 });
  // His categories join the registry before anything reads a type (chips, counters, the add sheet).
  useEffect(() => { setCustomTypes(toTypeDefs(categories.data ?? [])); }, [categories.data]);

  // One quick retry, then he gets the error and a Retry button (not a long silent wait).
  const wall = useQuery<WallRow[]>({ queryKey: WALL_KEY, queryFn: loadWall, retry: wallRetry });
  const ownNames = useMemo(() => (categories.data ?? []).map((c) => c.name), [categories.data]);
  return {
    items: wall.data ?? [],
    loading: wall.isLoading,
    /** True once the list has arrived: counts are shown only then (never "0 titles" while loading). */
    loaded: wall.isSuccess,
    error: wall.error as Error | null,
    refetch: wall.refetch,
    categories: categories.data ?? [],
    ownNames,
  };
}
