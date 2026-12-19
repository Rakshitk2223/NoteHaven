// One way to run the library update pass from the UI: Media open, after an
// Approve, and when a linking run ends. The pass refreshes what the grid and the
// detail read, so those caches are invalidated once it has checked anything.
import type { QueryClient } from '@tanstack/react-query';
import { loadWallRow, mergeWallRow, WALL_KEY, type WallRow } from '@/hooks/media/useWallLibrary';

const TOUCHED = ['mediaWall', 'dashboardMediaDoor', 'showParts', 'sourceMetaOne'];

export async function runUpdatePass(queryClient: QueryClient, opts: { wait?: boolean } = {}): Promise<void> {
  try {
    const { getUpdater } = await import('@/lib/media-update');
    const p = await getUpdater().run(opts);
    if (p.state === 'done' && p.done > 0) for (const key of TOUCHED) void queryClient.invalidateQueries({ queryKey: [key] });
  } catch (e) {
    console.warn('Library update pass failed:', e);
  }
}

/** What one title's check touches besides its wall row: its open sheet's parts and source facts, and the Dashboard door (two small reads; a grown title may join it). */
const ONE_TITLE = ['showParts', 'sourceMetaOne', 'dashboardMediaDoor'];

/**
 * Each time a single title finishes checking (checkSoon: log-ahead, a stale title
 * opened, a parts walk), re-read THAT row into the wall, never the whole library
 * (it used to refetch all ~1,255 rows per title). Returns the unsubscribe.
 */
export function watchTitleChecks(queryClient: QueryClient): () => void {
  let stop = () => {};
  let dead = false;
  void import('@/lib/media-update').then(({ getUpdater }) => {
    if (dead) return;
    let last: number | null = null;
    stop = getUpdater().subscribe((p) => {
      if (last != null && p.current !== last) refreshOne(queryClient, last);
      last = p.current;
    });
  });
  return () => { dead = true; stop(); };
}

function refreshOne(queryClient: QueryClient, id: number): void {
  for (const key of ONE_TITLE) void queryClient.invalidateQueries({ queryKey: [key] });
  void loadWallRow(id).then((fresh) => {
    if (!fresh) { void queryClient.invalidateQueries({ queryKey: WALL_KEY }); return; } // gone: the list catches up
    queryClient.setQueryData<WallRow[]>(WALL_KEY, (list) => mergeWallRow(list, fresh));
  }).catch(() => undefined); // a missed refresh is caught by the next load
}

/** Opening a title whose last check is older than 6 h: check it now (a no-op otherwise). */
export function checkTitleOnOpen(item: { id: number; type: string }): void {
  void import('@/lib/media-update').then(({ checkOnOpen }) => {
    try { checkOnOpen(item as Parameters<typeof checkOnOpen>[0]); } catch { /* never in his way */ }
  });
}

const partsAsked = new Set<number>();
/**
 * A linked show opened with no stored parts (or an incomplete walk): ask the
 * update pass for its full detail once this session (same lock, same yields);
 * the edge stores the parts and watchTitleChecks re-reads them. True when asked now.
 */
export function walkPartsOnOpen(id: number): boolean {
  if (partsAsked.has(id)) return false;
  partsAsked.add(id);
  void import('@/lib/media-update').then(({ getUpdater }) => getUpdater().walkPartsSoon([id])).catch(() => undefined);
  return true;
}

/** Retry on tap after a failed parts walk: ask again now (bypasses the once-per-session guard). */
export function retryPartsWalk(id: number): void {
  partsAsked.add(id);
  void import('@/lib/media-update').then(({ getUpdater }) => getUpdater().walkPartsSoon([id], { force: true })).catch(() => undefined);
}

export interface WalkState {
  /** Queued or running right now: a request is behind the spinner. */
  pending: boolean;
  /** Its walk ended this session (answered, failed or skipped). */
  ended: boolean;
  /** The source couldn't answer (the sheet shows a message and Retry). */
  failed: boolean;
}

/** This title's parts walk, live. Returns the unsubscribe. */
export function watchWalk(id: number, fn: (s: WalkState) => void): () => void {
  let stop = () => {};
  let dead = false;
  void import('@/lib/media-update').then(({ getUpdater }) => {
    if (dead) return;
    stop = getUpdater().subscribe((p) => fn({
      pending: p.current === id || !!p.urgent?.includes(id),
      ended: !!p.walked?.includes(id),
      failed: !!p.walkFailed?.includes(id),
    }));
  }).catch(() => undefined);
  return () => { dead = true; stop(); };
}
