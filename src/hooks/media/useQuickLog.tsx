// The wall's quick log, for anywhere that logs a +1 / −1 or a set position (the
// wall, the Up next tray, the title sheet, ⌘K, Catch up): one implementation, so
// every surface has the same bounds, the same D1 reopen, and joins the same toast.
//
// Writes go through useProgressMutation → casProgressWrite (the one progress writer).

import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ToastAction } from '@/components/ui/toast';
import { toast as showToast, useToast } from '@/components/ui/use-toast';
import { useProgressMutation, type ProgressResult } from '@/hooks/media/useProgressMutation';
import { useStatusSetter } from '@/hooks/media/useStatusSetter';
import { boundsFor } from '@/components/media/progress-view';
import { progressFieldOf, type MediaItem, type ProgressField } from '@/components/media/types';
import { moveLine, positionText, reopenStatus } from '@/components/media/wall/wall-view';
import { TAP_PAUSE_MS, burstResult } from '@/lib/media-wall';
import type { ProgressPosition } from '@/lib/media-progress';

type Flip = { from: string; to: string } | null;
type StatusSetter = ReturnType<typeof useStatusSetter>;
type Undo = ReturnType<typeof useProgressMutation>['undo'];
type BurstEntry = { item: MediaItem; first: ProgressResult; merged: ProgressResult; reopened: Flip; set: boolean; undo: Undo; status: StatusSetter };

// ONE toast for a burst of taps, across titles AND surfaces (a +1 from ⌘K joins the wall's):
// one title reads "Ch 12 → Ch 15"; several read "Logged 5 titles" with the last change under
// it, and "Undo all". Shorter-lived than other Undo toasts (5 s; a later tap starts a fresh
// one), so a run of +1s never stacks toasts over the wall. Each entry keeps the undo of the
// surface that logged it, so Undo all still works after that surface closed.
let burst: { handle: ReturnType<typeof showToast>; last: number; titles: Map<number, BurstEntry> } | null = null;

/** A status that rode along with a +1 goes back (Undo, or +1 then −1). */
const putBack = (e: { item: MediaItem; reopened: Flip; status: StatusSetter }) => {
  if (e.reopened) void e.status.set({ id: e.item.id, status: e.reopened.to }, e.reopened.from, { quiet: true });
};

export interface QuickLogOptions {
  /** Every tap, before its write (the wall holds its order here). */
  onTap?: () => void;
  /** The caller's "saving" set, for a busy state. Optional. */
  setUpdatingIds?: Dispatch<SetStateAction<Set<number>>>;
}

export function useQuickLog({ onTap, setUpdatingIds }: QuickLogOptions = {}) {
  const [, setOwnIds] = useState<Set<number>>(new Set());
  const { toast, toasts } = useToast();
  // Read through a ref: the open toasts change often, the callbacks below must not.
  const toastsNow = useRef(toasts);
  toastsNow.current = toasts;
  const { apply, applyPatch, undo } = useProgressMutation({ setUpdatingIds: setUpdatingIds ?? setOwnIds });
  const status = useStatusSetter();

  const toastResult = useCallback((item: MediaItem, r: ProgressResult | null, reopened: Flip = null, set = false) => {
    if (!r) return;
    const now = Date.now();
    const b = burst;
    const live = b && now - b.last < TAP_PAUSE_MS + 2000 && toastsNow.current.some((t) => t.id === b.handle.id && t.open !== false) ? b : null;
    const titles = live?.titles ?? new Map<number, BurstEntry>();
    const had = titles.get(item.id);
    const merged = burstResult(had?.first ?? null, r);
    const back = had?.reopened ?? reopened;
    titles.delete(item.id); // re-added last: the newest change is the one shown
    if (JSON.stringify(merged.before) === JSON.stringify(merged.after)) {
      // +1 then −1: back where he started, nothing to undo (a status the +1 changed goes back too).
      putBack({ item, reopened: back, status: had?.status ?? status });
    } else {
      titles.set(item.id, { item, first: had?.first ?? r, merged, reopened: back, set: had?.set ?? set, undo: had?.undo ?? undo, status: had?.status ?? status });
    }
    if (titles.size === 0) {
      if (live) live.handle.dismiss();
      burst = null;
      return;
    }
    const lineOf = (e: BurstEntry) => {
      const pos = (p: ProgressResult['before']) => positionText(e.merged.field, p, e.merged.rolledOver, e.item.status);
      return moveLine(pos(e.merged.before), pos(e.merged.after), e.set);
    };
    const entries = [...titles.values()];
    const newest = entries[entries.length - 1];
    const many = entries.length > 1;
    const props = {
      title: many ? `Logged ${entries.length} titles` : lineOf(newest),
      description: many
        ? `${newest.item.title} · ${lineOf(newest)}`
        : newest.reopened ? `${newest.item.title} · back to ${newest.reopened.to}` : newest.item.title,
      duration: 5000,
      action: <ToastAction altText={many ? 'Undo all' : 'Undo'} onClick={() => {
        burst = null;
        for (const e of entries) { void e.undo(e.item, e.merged); putBack(e); }
      }}>{many ? 'Undo all' : 'Undo'}</ToastAction>,
    };
    if (live) {
      live.handle.update({ ...props, id: live.handle.id, open: true });
      live.last = now;
    } else {
      burst = { handle: toast(props), last: now, titles };
    }
  }, [toast, undo, status]);

  /** D1: flip a Completed title that grew back to Reading / Watching as he logs on. */
  const reopen = useCallback((item: MediaItem): Flip => {
    const to = reopenStatus(item);
    if (!to) return null;
    void status.set(item, to, { quiet: true });
    return { from: item.status, to };
  }, [status]);
  /** …and put it back if the log didn't land. */
  const unlessSaved = useCallback((item: MediaItem, flip: Flip, r: ProgressResult | null) => {
    if (flip && !r) void status.set({ id: item.id, status: flip.to }, flip.from, { quiet: true });
  }, [status]);

  /** Resolves with what was saved (null = nothing), for a caller that keeps its own Undo (Catch up). */
  const step = useCallback((item: MediaItem, delta: 1 | -1, field?: ProgressField): Promise<ProgressResult | null> => {
    const f = field ?? progressFieldOf(item);
    if (!f) return Promise.resolve(null);
    onTap?.();
    const flip = delta === 1 && f !== 'current_season' ? reopen(item) : null;
    return apply(item, f, { delta }, { bounds: boundsFor(item, null) }).then((r) => { unlessSaved(item, flip, r); toastResult(item, r, flip); return r; });
  }, [apply, toastResult, onTap, reopen, unlessSaved]);

  const set = useCallback((item: MediaItem, patch: Partial<ProgressPosition>, opts: { reopen?: boolean } = {}): Promise<ProgressResult | null> => {
    onTap?.();
    const flip = opts.reopen ? reopen(item) : null;
    return applyPatch(item, patch).then((r) => { unlessSaved(item, flip, r); toastResult(item, r, flip, true); return r; });
  }, [applyPatch, toastResult, onTap, reopen, unlessSaved]);

  return { step, set };
}
