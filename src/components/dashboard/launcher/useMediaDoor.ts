// The Launcher's Media door: which title to put first, the next few after it,
// and its two update buttons (+1 and Caught up).
//
// "Which title" is the poster wall's own rule (recentStrip in lib/media-wall):
// what grew in the last week that he follows, newest first, then what he touched.
// Writes go through the media lane's one progress writer (useProgressMutation →
// casProgressWrite); this hook only keeps its own small list in step.
import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { RECENT_STRIP_MAX, recentStrip, type StripEntry } from '@/lib/media-wall';
import { readSuspectIds } from '@/lib/link-keep';
import type { ProgressChange } from '@/lib/media-progress';
import { behindCount, boundsFor, latestOf } from '@/components/media/progress-view';
import { progressFieldOf, type MediaItem } from '@/components/media/types';
import { useProgressMutation, type ProgressResult } from '@/hooks/media/useProgressMutation';

// One literal (not concatenated) so the generated types can parse it.
const COLS = 'id, user_id, title, type, status, created_at, updated_at, last_activity_at, latest_changed_at, current_season, current_episode, current_chapter, cover_image, link_status, last_known_latest_chapter, reader_latest_chapter, last_known_latest_season, last_known_latest_episode';

const KEY = ['dashboardMediaDoor'] as const;
const WEEK_MS = 7 * 24 * 3600_000;
/** The hero plus the strip after it. */
const DOOR_MAX = 6;

/** Two small reads, not the library: what grew this week, and what he touched last. */
async function fetchDoorItems(): Promise<MediaItem[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) throw new Error('Not signed in');
  const since = new Date(Date.now() - WEEK_MS).toISOString();
  const [fresh, touched] = await Promise.all([
    supabase.from('media_tracker').select(COLS).eq('user_id', uid)
      .in('status', ['Reading', 'Watching', 'Completed'])
      .gte('latest_changed_at', since)
      .order('latest_changed_at', { ascending: false })
      .limit(40),
    supabase.from('media_tracker').select(COLS).eq('user_id', uid)
      .order('last_activity_at', { ascending: false, nullsFirst: false })
      .limit(12),
  ]);
  if (fresh.error) throw fresh.error;
  if (touched.error) throw touched.error;
  const byId = new Map<number, MediaItem>();
  // Row columns are `T | null` where MediaItem says `T?`: the same shape the Media page reads.
  for (const row of [...(fresh.data ?? []), ...(touched.data ?? [])]) byId.set(row.id, row as MediaItem);
  return [...byId.values()];
}

export const behindOf = (item: MediaItem): number | null => behindCount(item, null);
/** The known latest, only when it's ahead of him (a Caught up target). */
export const caughtUpTarget = (item: MediaItem): number | null => {
  const field = progressFieldOf(item);
  const latest = latestOf(item, null);
  if (!field || latest == null) return null;
  return latest > (item[field] ?? 0) ? latest : null;
};

export function useMediaDoor() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: KEY, queryFn: fetchDoorItems });

  // The writer wants these two setters; the door has no drawer, and shows
  // "saving" from its own set.
  const [, setEditingItem] = useState<MediaItem | null>(null);
  const [busyIds, setBusyIds] = useState<Set<number>>(new Set());
  const { apply, undo } = useProgressMutation({ setEditingItem, setUpdatingIds: setBusyIds });

  // The wall's own strip (same rule, same cap): the door shows its first few, and its
  // "N have something new" is the count the wall's hero + New for you show.
  const strip: StripEntry<MediaItem>[] = useMemo(
    // A link the Media wall judged probably wrong stays out of the door until he says Keep there.
    () => {
      if (!query.data) return [];
      const suspects = readSuspectIds();
      return recentStrip(query.data.filter((i) => !suspects.has(i.id)), { behindOf: (i) => behindOf(i as MediaItem) }, RECENT_STRIP_MAX);
    },
    [query.data],
  );
  const entries = useMemo(() => strip.slice(0, DOOR_MAX), [strip]);
  const newCount = strip.filter((e) => e.reason !== 'recent').length;

  const patch = useCallback((id: number, p: Partial<MediaItem>) => {
    queryClient.setQueryData<MediaItem[]>(KEY, (old) => old?.map((i) => (i.id === id ? { ...i, ...p } : i)));
  }, [queryClient]);

  const settle = useCallback((item: MediaItem, r: ProgressResult | null) => {
    if (r) patch(item.id, r.after as Partial<MediaItem>);
    else void queryClient.invalidateQueries({ queryKey: KEY });
    return r;
  }, [patch, queryClient]);

  const update = useCallback(async (item: MediaItem, change: ProgressChange) => {
    const field = progressFieldOf(item);
    if (!field) return null;
    const now = item[field] ?? 0;
    patch(item.id, { [field]: 'set' in change ? change.set : now + change.delta });
    const r = settle(item, await apply(item, field, change, { bounds: boundsFor(item, null) }));
    // Not saved (offline, an error): the door shows the number the database still holds, at once.
    if (!r) patch(item.id, { [field]: now });
    return r;
  }, [apply, patch, settle]);

  const plusOne = useCallback((item: MediaItem) => update(item, { delta: 1 }), [update]);
  const caughtUp = useCallback((item: MediaItem, latest: number) => update(item, { set: latest }), [update]);
  const undoUpdate = useCallback(async (item: MediaItem, r: ProgressResult) => {
    patch(item.id, r.before as Partial<MediaItem>);
    return settle(item, await undo(item, r));
  }, [patch, settle, undo]);

  return {
    loading: query.isLoading,
    failed: query.isError,
    entries,
    newCount,
    busyIds,
    plusOne,
    caughtUp,
    undoUpdate,
  };
}
