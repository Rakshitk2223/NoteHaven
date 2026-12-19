// One writer for every Media progress change: the wall's posters, the hero, the
// title sheet and the Dashboard's Media door all go through here.
//
// Why it exists (audit F-M01): progress used to be written as an ABSOLUTE value
// computed from whichever cached copy of the list was on screen, so a +1 from a
// stale copy silently rolled back progress logged elsewhere. Every write here is a
// compare-and-swap against the server's values, matched on EVERY column it changes
// (a season rollover changes season AND episode):
//   UPDATE media_tracker SET season=…, episode=… WHERE id=X AND season=<s> AND episode=<e>
// The target itself comes from nextProgress() (lib/media-progress.ts): rollover,
// clamps and floors live there. The compare-and-swap write + History append live
// in lib/media-progress-write.ts (the import uses the same one); this hook adds the
// optimistic cache patches, the per-title write chain and the toasts.
import { createElement, useCallback, useMemo, useRef, type Dispatch, type SetStateAction } from 'react';
import { ToastAction, type ToastActionElement } from '@/components/ui/toast';
import { createProgressRunner, failedText } from './progress-runner';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/use-toast';
import {
  nextProgress,
  type ProgressBounds,
  type ProgressChange,
  type ProgressPosition,
} from '@/lib/media-progress';
import {
  PROGRESS_COLS,
  ProgressConflictError,
  casProgressWrite,
  posOf,
  type ProgressPlan,
  type ProgressResult,
} from '@/lib/media-progress-write';
import { checkAfterWrite } from '@/lib/media-update';
import { holdReload } from '@/lib/app-update';
import type { MediaItem, ProgressField } from '@/components/media/types';

export type { ProgressChange };
export { ProgressConflictError, type ProgressResult };

interface Options {
  /** Optional: a caller that keeps its own copy of an open title (the Dashboard door). */
  setEditingItem?: Dispatch<SetStateAction<MediaItem | null>>;
  setUpdatingIds: Dispatch<SetStateAction<Set<number>>>;
}

type Plan = ProgressPlan;

// Titles with a save queued or in flight (every mounted copy of the hook): while any is,
// an app update waits, or a reload mid-burst would drop the taps still in the chain.
const saving = new Set<number>();
/** Lists whose in-flight read a save cancelled: read again once every save has settled. */
const cancelledReads = new Set<string>();

export function useProgressMutation({ setEditingItem, setUpdatingIds }: Options) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  // Patch one title in EVERY cached copy: the wall (the whole library in one list) and the
  // Dashboard's Media door (its own short list; a write from anywhere, a Retry too, lands there).
  const patchCachedItem = useCallback((id: number, patch: Partial<MediaItem>) => {
    for (const key of [['mediaWall'], ['dashboardMediaDoor']]) {
      queryClient.setQueryData<MediaItem[]>(key, (old) => old?.map((i) => (i.id === id ? ({ ...i, ...patch } as MediaItem) : i)));
    }
    setEditingItem?.((prev) => (prev && prev.id === id ? ({ ...prev, ...patch } as MediaItem) : prev));
  }, [queryClient, setEditingItem]);

  // The engine lives in progress-runner (no React, tested): optimistic patch, chained
  // compare-and-swap, settle; a failed write rolls back at once and says so with Retry.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const runner = useMemo(() => createProgressRunner({
    write: (item, base, plan, opts) => casProgressWrite(item, base, plan, opts),
    patch: (id, p) => patchCachedItem(id, p as Partial<MediaItem>),
    invalidate: (key, o) => { void queryClient.invalidateQueries({ queryKey: [key], ...(o?.refetch === false ? { refetchType: 'none' as const } : {}) }); },
    cancel: (key) => {
      // A read already in flight (the refresh after an add or a link landing) is cancelled so it can't
      // overwrite the tap, and remembered: the settle patch marks the list fresh, so without a second
      // read the new title's link and cover never arrived (not even after a reload, from the saved copy).
      if (queryClient.getQueryCache().find({ queryKey: [key] })?.state.fetchStatus === 'fetching') cancelledReads.add(key);
      void queryClient.cancelQueries({ queryKey: [key], predicate: (q) => q.state.data !== undefined });
    },
    setBusy: (id, busy) => {
      if (busy) saving.add(id); else saving.delete(id);
      holdReload('media-progress', saving.size > 0);
      if (!busy && saving.size === 0 && cancelledReads.size > 0) {
        const keys = [...cancelledReads];
        cancelledReads.clear();
        for (const k of keys) void queryClient.invalidateQueries({ queryKey: [k] });
      }
      setUpdatingIds((prev) => { const n = new Set(prev); if (busy) n.add(id); else n.delete(id); return n; });
    },
    isOffline: () => typeof navigator !== 'undefined' && navigator.onLine === false,
    notify: (n) => {
      if (n.kind === 'conflict') {
        toastRef.current({
          title: 'Changed on another device',
          description: `It's now at ${n.server[n.field] ?? 'nothing'}${n.field === 'current_episode' && n.server.current_season ? ` (season ${n.server.current_season})` : ''}. Log again if you still want your number.`,
        });
      } else {
        toastRef.current({
          title: failedText(n.offline),
          description: 'Nothing was changed.',
          variant: 'destructive',
          action: createElement(ToastAction, { altText: 'Retry', onClick: () => { void n.retry(); } }, 'Retry') as unknown as ToastActionElement,
        });
      }
    },
  }), [patchCachedItem, queryClient, setUpdatingIds]);

  // Logging after a write past the source's latest asks the source now (never blocks).
  const run = useCallback((item: MediaItem, plan: Plan, opts: { explicit: boolean; kind?: 'log' | 'undo'; quiet?: boolean }) =>
    runner.run(item as never, plan, opts).then((r) => {
      if (r && opts.kind !== 'undo') {
        try { checkAfterWrite(item as unknown as Parameters<typeof checkAfterWrite>[0], r.after); } catch { /* a check never fails a write */ }
      }
      return r;
    }), [runner]);

  /** ±N or set-to-N on one counter, planned by nextProgress() within the source's bounds. */
  const apply = useCallback((
    item: MediaItem,
    field: ProgressField,
    change: ProgressChange,
    opts: { bounds?: ProgressBounds; kind?: 'log' | 'undo'; quiet?: boolean } = {},
  ) => run(item, (base) => {
    const n = nextProgress(base, field, change, opts.bounds ?? {});
    return { patch: n.patch, field, clamped: n.clamped, rolledOver: n.rolledOver };
  }, { explicit: 'set' in change, kind: opts.kind, quiet: opts.quiet }), [run]);

  /** Move to an explicit position (e.g. "S2 · E1", or a tapped episode). Refuses unseen changes. */
  const applyPatch = useCallback((
    item: MediaItem,
    patch: Partial<ProgressPosition>,
    field: ProgressField = patch.current_episode !== undefined ? 'current_episode' : patch.current_chapter !== undefined ? 'current_chapter' : 'current_season',
  ) => run(item, () => ({ patch, field, clamped: false, rolledOver: false }), { explicit: true }), [run]);

  /** Revert a saved change: a compare-and-swap back to `before`, logged as undo rows. */
  const undo = useCallback((item: MediaItem, r: ProgressResult) => {
    const at = { ...item, ...r.after } as MediaItem; // base the swap on what we wrote
    const back: Partial<ProgressPosition> = {};
    for (const c of PROGRESS_COLS) if (r.before[c] !== r.after[c]) back[c] = r.before[c];
    return run(at, () => ({ patch: back, field: r.field, clamped: false, rolledOver: false }), { explicit: true, kind: 'undo' });
  }, [run]);

  return { apply, applyPatch, undo, patchCachedItem };
}
