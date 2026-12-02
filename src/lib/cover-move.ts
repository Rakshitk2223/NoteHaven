// "Move covers to my storage": copy every outside cover into NoteHaven storage
// (the existing E2 cover-copy path) and point the title at the copy, so covers
// load where outside image hosts are blocked (his office network).
//
// Nothing new is judged: the same picture, its existing cover_origin, a
// compare-and-swap on the cover he has (setCovers: journaled as 'cover', so
// "Undo last bulk change" puts the outside links back). Pinned covers are his:
// never touched. The server has no daily cap (removed 2026-12-02); if it stops a
// run anyway (copying off, unreachable), the run ends with "N left" and a re-run
// picks up the rest (it selects again from what's still outside).
//
//   coverMoveQueue(rows)        PURE: which titles, in what order (what he sees first)
//   runCoverMove(rows, deps)    the run: copy 10 at a time → setCovers, stop rules

import { isOwnCoverCopy, type CoverOrigin } from '@/lib/cover-medium';

export interface CoverMoveRow {
  id: number;
  title: string;
  status: string;
  cover_image: string | null;
  cover_pinned?: boolean | null;
  cover_origin?: string | null;
  updated_at?: string | null;
  last_activity_at?: string | null;
}

/** A cover that lives on someone else's host (so it doesn't load where they're blocked). */
export const isOffHost = (url: string | null | undefined): url is string =>
  !!url && /^https?:\/\//i.test(url) && !isOwnCoverCopy(url);

export const hostOf = (url: string): string => {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
};

const ms = (s: string | null | undefined) => (s ? Date.parse(s) || 0 : 0);
const FOLLOWING = new Set(['Reading', 'Watching']);

/**
 * The titles to move, the ones he sees most first: Reading / Watching by most
 * recently updated, then everything else the same way. Pinned covers and
 * covers already in his storage are left out (pure).
 */
export function coverMoveQueue<T extends CoverMoveRow>(rows: readonly T[]): T[] {
  const when = (r: T) => Math.max(ms(r.last_activity_at), ms(r.updated_at));
  return rows
    .filter((r) => !r.cover_pinned && isOffHost(r.cover_image))
    .sort((a, b) => Number(FOLLOWING.has(b.status)) - Number(FOLLOWING.has(a.status)) || when(b) - when(a) || a.id - b.id);
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/** The edge's cover_copy reasons (media-cover CopyFailure), grouped by what the run does. */
const STOP_RUN = new Set(['daily_cap', 'busy', 'not_enabled', 'unavailable']);
/** A host problem: skip the row, count it against the host. */
const HOST_FAIL = new Set(['fetch_failed', 'dns_failed', 'too_large', 'not_image', 'blocked_host', 'too_many_redirects', 'private_address']);

export const COPY_STEP = 10;
/** The first run looks at about this many per host, and stops a host whose look all failed. */
export const HOST_PROBE = 10;

export type CopyResult = { url: string } | { url: null; reason: string };

export interface CoverMoveDeps {
  copy: (items: Array<{ mediaId: number; url: string }>) => Promise<CopyResult[]>;
  /** setCovers: compare-and-swap, journaled under `batchId`; returns the ids written. */
  save: (changes: Array<{ id: number; url: string; origin: CoverOrigin; expect: string }>, batchId: string) => Promise<{ written: number[] }>;
  newBatchId: () => string;
  /** Stop between steps (he tapped Stop). */
  cancelled?: () => boolean;
  onProgress?: (p: CoverMoveProgress) => void;
}

export interface CoverMoveProgress {
  total: number;
  done: number;
  moved: number;
  skipped: number;
}

export interface CoverMoveOutcome extends CoverMoveProgress {
  batchId: string | null;
  /** Why it ended early: daily_cap / busy (only from an edge not yet redeployed), cover copying off, the edge away, or his Stop. */
  stopped: null | 'daily_cap' | 'busy' | 'not_enabled' | 'unavailable' | 'cancelled';
  /** Titles still outside after this run. */
  left: number;
  /** Hosts this run gave up on (their first look all failed). */
  hostsStopped: string[];
}

/**
 * `limit` ("Try 5 first"): only the first N of the usual order, through the
 * exact same path (copy, setCovers with expect, one journal batch, Undo).
 */
export async function runCoverMove<T extends CoverMoveRow>(rows: readonly T[], deps: CoverMoveDeps, opts: { firstRun?: boolean; limit?: number } = {}): Promise<CoverMoveOutcome> {
  const all = coverMoveQueue(rows);
  const queue = opts.limit != null && opts.limit > 0 ? all.slice(0, opts.limit) : all;
  const batchId = deps.newBatchId();
  const out: CoverMoveOutcome = { total: queue.length, done: 0, moved: 0, skipped: 0, batchId: null, stopped: null, left: queue.length, hostsStopped: [] };
  const tried = new Map<string, number>();
  const failed = new Map<string, number>();
  const stoppedHosts = new Set<string>();
  const emit = () => deps.onProgress?.({ total: out.total, done: out.done, moved: out.moved, skipped: out.skipped });

  let i = 0;
  while (i < queue.length) {
    if (deps.cancelled?.()) { out.stopped = 'cancelled'; break; }
    // The next step: up to 10 titles from hosts still in play (and, on a first run, within each host's look).
    const step: T[] = [];
    while (i < queue.length && step.length < COPY_STEP) {
      const r = queue[i++];
      const h = hostOf(r.cover_image!);
      if (stoppedHosts.has(h) || (opts.firstRun && (tried.get(h) ?? 0) >= HOST_PROBE)) { out.done += 1; continue; }
      tried.set(h, (tried.get(h) ?? 0) + 1);
      step.push(r);
    }
    if (!step.length) break;

    const got = await deps.copy(step.map((r) => ({ mediaId: r.id, url: r.cover_image! })));
    const changes: Array<{ id: number; url: string; origin: CoverOrigin; expect: string }> = [];
    let stop: CoverMoveOutcome['stopped'] = null;
    step.forEach((r, k) => {
      const g = got[k];
      if (g?.url) { changes.push({ id: r.id, url: g.url, origin: (r.cover_origin ?? null) as CoverOrigin, expect: r.cover_image! }); return; }
      const reason = g && 'reason' in g && g.url === null ? g.reason : 'store_failed';
      if (STOP_RUN.has(reason)) { stop ??= reason as CoverMoveOutcome['stopped']; return; }
      out.skipped += 1;
      out.done += 1;
      if (HOST_FAIL.has(reason)) {
        const h = hostOf(r.cover_image!);
        failed.set(h, (failed.get(h) ?? 0) + 1);
        // A host whose whole first look failed is stopped for this run.
        if ((tried.get(h) ?? 0) >= HOST_PROBE && failed.get(h)! >= HOST_PROBE && !stoppedHosts.has(h)) { stoppedHosts.add(h); out.hostsStopped.push(h); }
      }
    });
    if (changes.length) {
      const saved = await deps.save(changes, batchId);
      const written = new Set(saved.written);
      out.moved += written.size;
      out.skipped += changes.length - written.size;
      out.done += changes.length;
      if (written.size) out.batchId = batchId;
    }
    emit();
    if (stop) { out.stopped = stop; break; }
  }
  // Everything not moved is still outside (a skipped one too, and what a limited run didn't reach).
  out.left = all.length - out.moved;
  return out;
}
