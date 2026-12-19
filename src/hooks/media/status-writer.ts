// His status change, without React (so it's testable): optimistic, guarded on the
// status he saw (compare-and-swap), rolled back at once when it fails, with Retry,
// and an Undo guarded the same way.
import { failedText } from './save-text';

export type StatusNotice =
  | { kind: 'saved'; from: string; to: string; undo: () => Promise<boolean> }
  | { kind: 'failed'; text: string; retry: () => Promise<boolean> }
  | { kind: 'changed' };

export interface StatusDeps {
  /** CAS: set status = to where it's still `from`; true when a row was updated; throws on a request error. */
  update: (id: number, from: string, to: string) => Promise<boolean>;
  /** Show this status in every copy now. */
  patch: (id: number, status: string) => void;
  notify: (n: StatusNotice) => void;
  isOffline: () => boolean;
  /** After a saved change (History, migration 33): best-effort, never awaited. */
  log?: (id: number, from: string, to: string, kind: 'log' | 'undo') => void;
}

export function createStatusWriter(d: StatusDeps) {
  /** quiet: no "saved" toast (a status that rides along with a +1, whose own toast says so); failures still say so. */
  const write = async (id: number, from: string, to: string, opts: { undo?: boolean; quiet?: boolean } = {}): Promise<boolean> => {
    if (from === to) return false;
    d.patch(id, to);
    let ok = false;
    try {
      ok = await d.update(id, from, to);
    } catch {
      d.patch(id, from); // roll back at once: offline, nothing would refetch
      d.notify({ kind: 'failed', text: failedText(d.isOffline()), retry: () => write(id, from, to, opts) });
      return false;
    }
    if (!ok) { d.patch(id, from); d.notify({ kind: 'changed' }); return false; }
    d.log?.(id, from, to, opts.undo ? 'undo' : 'log');
    if (!opts.undo && !opts.quiet) d.notify({ kind: 'saved', from, to, undo: () => write(id, to, from, { undo: true }) });
    return true;
  };
  return { write };
}
