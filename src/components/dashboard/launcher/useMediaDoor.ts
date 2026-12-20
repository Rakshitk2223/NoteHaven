// The Launcher's Media door: which title to put first, the next few after it,
// and its two update buttons (+1 and Caught up).
//
// "Which title" is Up next's rule (nextUp in components/media/next-up): the door
// leads with Up next's first title. The Media page's hero has another job, the title
// he updated last (hero-pick.ts), so the two may differ on purpose.
// Writes go through the media lane's one progress writer (useProgressMutation →
// casProgressWrite); this hook only keeps its own small list in step.
import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { liveTitles } from '@/lib/media-live';
import type { StripEntry } from '@/lib/media-wall';
import { newThisWeek, nextUp } from '@/components/media/next-up';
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
    liveTitles(supabase.from('media_tracker').select(COLS).eq('user_id', uid))
      .in('status', ['Reading', 'Watching', 'Completed'])
      .gte('latest_changed_at', since)
      .order('latest_changed_at', { ascending: false })
      // Every title that grew this week, so "N new this week" is the wall's number, not a cap.
      // shortcut: stops counting at 300; a count query if a week's growth ever passes ~250.
      .limit(300),
    liveTitles(supabase.from('media_tracker').select(COLS).eq('user_id', uid))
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

  // Up next's own order (same rule, same cap): the door leads with its first title, then the
  // next few; "N new this week" counts what grew in the last 7 days. A link the Media wall judged probably
  // wrong stays out until he says Keep there.
  const next = useMemo(() => nextUp(query.data ?? [], readSuspectIds()), [query.data]);
  const hero: StripEntry<MediaItem> | null = next.hero;
  const rest = useMemo(() => next.strip.filter((e) => e !== next.hero).slice(0, DOOR_MAX - 1), [next]);
  const newCount = useMemo(() => newThisWeek(query.data ?? [], readSuspectIds()), [query.data]);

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
    hero,
    rest,
    newCount,
    busyIds,
    plusOne,
    caughtUp,
    undoUpdate,
  };
}
