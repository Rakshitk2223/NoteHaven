// The progress write engine behind useProgressMutation, without React (so its
// behaviour is testable): optimistic patch → per-title chained compare-and-swap
// write (casProgressWrite) → settle every copy on what the server holds.
//
// A FAILED write (offline, a server error) rolls the optimistic value back at
// once, in every copy (wall, rails, open sheet, hero), and says so in plain words
// with Retry. A lost race on an explicit target (changed on another device)
// shows the server's value. Nothing is ever left showing a number the database
// doesn't hold.
import { ProgressConflictError, type CasWriteOutcome, type ProgressPlan, type ProgressResult } from '@/lib/media-progress-write';
import type { ProgressPosition } from '@/lib/media-progress';
import { posOf } from '@/lib/media-progress-write';

export type RunnerItem = { id: number; user_id: string } & Partial<Record<'current_season' | 'current_episode' | 'current_chapter', number | null>>;

export type RunnerNotice =
  | { kind: 'conflict'; server: ProgressPosition; field: 'current_chapter' | 'current_episode' | 'current_season' }
  | { kind: 'failed'; offline: boolean; retry: () => Promise<ProgressResult | null> };

export interface RunnerDeps {
  write: (item: RunnerItem, base: ProgressPosition, plan: ProgressPlan, opts: { explicit: boolean; kind?: 'log' | 'undo' }) => Promise<CasWriteOutcome>;
  /** Patch this title in every cached copy. */
  patch: (id: number, patch: Partial<ProgressPosition>) => void;
  /** Mark lists stale (they refetch when they can). */
  invalidate: (key: string, opts?: { refetch?: boolean }) => void;
  /** Cancel in-flight list fetches that read before this write. */
  cancel: (key: string) => void;
  setBusy: (id: number, busy: boolean) => void;
  notify: (n: RunnerNotice) => void;
  isOffline: () => boolean;
}

/** Every cache that shows a title's progress: the old lists, the wall, and the Dashboard's Media door. */
export const LIST_KEYS = ['mediaItems', 'mediaRails', 'mediaWall', 'dashboardMediaDoor'];

export function createProgressRunner(d: RunnerDeps) {
  const chain = new Map<number, Promise<unknown>>();
  const confirmed = new Map<number, ProgressPosition>();
  const pending = new Map<number, number>();

  function run(item: RunnerItem, plan: ProgressPlan, opts: { explicit: boolean; kind?: 'log' | 'undo'; quiet?: boolean }): Promise<ProgressResult | null> {
    const shown = posOf(item);
    for (const k of LIST_KEYS) d.cancel(k);

    const optimistic = plan(shown);
    if (Object.keys(optimistic.patch).length === 0) return Promise.resolve(null);
    d.patch(item.id, optimistic.patch);
    pending.set(item.id, (pending.get(item.id) ?? 0) + 1);
    d.setBusy(item.id, true);

    const write = async (): Promise<ProgressResult | null> => {
      const base = confirmed.get(item.id) ?? shown;
      try {
        const out = await d.write(item, base, plan, { explicit: opts.explicit, kind: opts.kind });
        if (out.confirmed) confirmed.set(item.id, out.confirmed);
        if (out.wrote) {
          for (const k of LIST_KEYS) d.invalidate(k, { refetch: false });
          // History refreshes once its row is in (the insert runs after the write, on its own).
          void (out.logged ?? Promise.resolve()).then(() => d.invalidate('mediaHistory'));
        }
        return out.result;
      } catch (e) {
        if (e instanceof ProgressConflictError) confirmed.set(item.id, e.server);
        throw e;
      }
    };

    const out = (chain.get(item.id) ?? Promise.resolve())
      .catch(() => undefined)
      .then(write)
      .then(
        (saved) => {
          if (saved === null && !confirmed.has(item.id)) for (const k of LIST_KEYS) d.invalidate(k);
          return saved;
        },
        (e: unknown) => {
          if (e instanceof ProgressConflictError) {
            d.notify({ kind: 'conflict', server: e.server, field: optimistic.field });
          } else {
            // Roll back NOW to what the server last confirmed (or what was on screen before this tap):
            // offline, nothing will refetch, so waiting for a refresh would leave a number the database doesn't hold.
            const back = confirmed.get(item.id) ?? shown;
            confirmed.delete(item.id);
            d.patch(item.id, back);
            for (const k of LIST_KEYS) d.invalidate(k);
            if (!opts.quiet) d.notify({ kind: 'failed', offline: d.isOffline(), retry: () => run(item, plan, opts) });
          }
          return null;
        },
      )
      .finally(() => {
        const left = (pending.get(item.id) ?? 1) - 1;
        if (left > 0) {
          pending.set(item.id, left);
        } else {
          pending.delete(item.id);
          const c = confirmed.get(item.id);
          if (c) d.patch(item.id, c);
          d.setBusy(item.id, false);
        }
      });
    chain.set(item.id, out);
    return out;
  }

  return { run };
}

/** The failure toast in his words. */
export { failedText } from './save-text';
