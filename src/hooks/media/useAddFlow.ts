// The React side of "Find or add a title" (no JSX: the sheet sits on top).
//
//   useAddSearch(library)  the box: query in → library hits, per-source lanes, results, bare row
//   useAddEntry()          add a picked result / save as typed / undo, with the library caches refreshed
//   useLinkJob(id)         that title's background link: linking · no-details · failed (+ retry)
//
// Logic lives in lib/media-add-search.ts (pure) and lib/media-add.ts.

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createAddSearch, pickedTitle, type AddCandidate, type AddSearch, type LibraryEntry, type SearchScope } from '@/lib/media-add-search';
import { hydrateFindCache, typelessSearch } from '@/lib/media-sources';
import {
  addEntry, dismissLink, getLinkJob, lastCategory, linkExisting, linkJobs, onLinked, removeAdded, retryLink, saveBare, undoLink,
  subscribeLinkJobs, type AddInput, type AddOutcome, type LinkJob,
} from '@/lib/media-add';

/** Every cache that lists his titles. */
const LIST_KEYS = ['mediaWall', 'dashboardMediaDoor'] as const;

/** `scope`: the family of the category he's standing in ('all' when none); setScope('all') widens. */
export function useAddSearch<T extends LibraryEntry>(library: readonly T[], scope: SearchScope = 'all') {
  const ref = useRef<AddSearch<T> | null>(null);
  ref.current ??= createAddSearch<T>({ adapter: typelessSearch, defaultCategory: lastCategory, scope });
  const box = ref.current;
  const state = useSyncExternalStore(
    useCallback((fn: () => void) => box.subscribe(fn), [box]),
    () => box.getState(),
  );
  // Yesterday's searches, from this device: in memory before he's done typing.
  useEffect(() => { void hydrateFindCache(); }, []);
  useEffect(() => { box.setLibrary(library); }, [box, library]);
  // Moving to another category re-scopes the box.
  useEffect(() => { box.setScope(scope); }, [box, scope]);
  // Closing the sheet (unmount) stops the calls and lets the update pass carry on.
  useEffect(() => () => box.dispose(), [box]);
  return {
    ...state,
    setQuery: box.setQuery,
    retry: box.retry,
    setScope: box.setScope,
    /** Empty the box (after a save). */
    clear: useCallback(() => box.setQuery(''), [box]),
  };
}

export function useAddEntry() {
  const qc = useQueryClient();
  const refresh = useCallback(() => {
    for (const key of LIST_KEYS) void qc.invalidateQueries({ queryKey: [key] });
  }, [qc]);

  // A link landing (cover, latest, description) refreshes the lists that show it.
  useEffect(() => onLinked(() => refresh()), [refresh]);

  /** A tapped result: its category unless he changed it, and the name on the row he tapped (never his search text). */
  const addPicked = useCallback(async (c: AddCandidate, opts: Partial<Omit<AddInput, 'candidate'>> = {}): Promise<AddOutcome> => {
    const r = await addEntry({
      title: pickedTitle(c, opts.title),
      type: opts.type ?? c.category ?? lastCategory(),
      status: opts.status,
      progress: opts.progress,
      platform: opts.platform,
      resume_url: opts.resume_url,
      candidate: c,
    });
    if (r.kind === 'added') refresh();
    return r;
  }, [refresh]);

  const addBare = useCallback(async (title: string, category?: string): Promise<AddOutcome> => {
    const r = await saveBare(title, category);
    if (r.kind === 'added') refresh();
    return r;
  }, [refresh]);

  const add = useCallback(async (input: AddInput): Promise<AddOutcome> => {
    const r = await addEntry(input);
    if (r.kind === 'added') refresh();
    return r;
  }, [refresh]);

  const undo = useCallback(async (id: number) => {
    const ok = await removeAdded(id);
    if (ok) refresh();
    return ok;
  }, [refresh]);

  /** "Can't update · tap to link": bind a title he already has to the result he picked. */
  const linkTo = useCallback((id: number, title: string, c: AddCandidate) => linkExisting(id, title, c), []);
  /** Take a single link off again (link fields and cover back, structure removed). */
  const unlink = useCallback(async (id: number) => {
    const ok = await undoLink(id);
    refresh();
    return ok;
  }, [refresh]);

  /** "Move it here": the work another of his titles holds goes to this one (one batch; Undo puts both back). */
  const moveHere = useCallback(async (toId: number, fromId: number, c: AddCandidate) => {
    const { moveLinkHere } = await import('@/components/media/link/move-link');
    const r = await moveLinkHere(toId, fromId, c);
    refresh();
    // Its details and counts follow behind the move, as after any pick.
    if (r.ok) void import('@/lib/media-link').then(({ refreshLinked }) => refreshLinked(toId)).then(refresh, () => {});
    return r;
  }, [refresh]);
  const undoMove = useCallback(async (batchId: string) => {
    const { undoBatch } = await import('@/lib/media-bulk');
    const r = await undoBatch(batchId).catch(() => null);
    refresh();
    return !!r && r.failed === 0 && r.skipped === 0;
  }, [refresh]);

  return { add, addPicked, addBare, undo, linkTo, unlink, moveHere, undoMove };
}

/** One title's background link, or undefined when there's nothing to show. */
export function useLinkJob(id: number | null | undefined): (LinkJob & { retry: () => Promise<void>; dismiss: () => void }) | undefined {
  const job = useSyncExternalStore(subscribeLinkJobs, () => (id == null ? undefined : getLinkJob(id)));
  if (!job) return undefined;
  return { ...job, retry: () => retryLink(job.id), dismiss: () => dismissLink(job.id) };
}

/** Every open job (a "N titles couldn't fetch details" line, say). */
export function useLinkJobs(): ReadonlyMap<number, LinkJob> {
  return useSyncExternalStore(subscribeLinkJobs, linkJobs);
}
