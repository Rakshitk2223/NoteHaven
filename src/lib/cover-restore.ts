// "Restore my old covers": put back the covers a link Approve replaced with the
// source's art (the 2026-10-02 run did this to about 197 unpinned titles), from
// the `before` values media_bulk_journal kept. PURE; Vitest-covered.
//
// What a link wrote, title by title (the journal, oldest first):
//   · a 'link' entry whose cover changed starts the trail: old = before, head = after.
//   · a later 'cover' entry that only moved that same art (the same cover_origin
//     on both sides, unpinned: "Move covers to my storage" copying it) moves the head.
//   · any other cover change (his pick, a fix to other art, a pin) ends the trail:
//     he changed it since, so it is not offered.
// A title is offered only while it is unpinned and still shows the trail's head,
// and the old cover was a real picture. The run copies each old cover into his
// storage (E2), then writes it through setCovers PINNED (one journal batch, so
// "Undo last bulk change" unpins and puts the link's art back). An old cover
// whose site no longer serves it is skipped and counted, never left blank.
//
//   scanCoverRestore(entries, rows)   which titles, and why the rest aren't offered
//   runCoverRestore(cands, deps)      copy 10 at a time → setCovers(pin), stop rules

import type { CopyResult } from '@/lib/cover-move';

export interface RestoreJournalEntry {
  id: number;
  media_id: number | null;
  kind: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  created_at: string;
  undone_at?: string | null;
}

export interface RestoreRow {
  id: number;
  title: string;
  type: string | null;
  status: string | null;
  cover_image: string | null;
  cover_pinned: boolean | null;
}

export interface RestoreCandidate {
  id: number;
  title: string;
  type: string | null;
  status: string | null;
  /** The cover before the link replaced it. */
  old: string;
  /** What he sees now (the link's art, or its copy in his storage): the compare-and-swap guard. */
  current: string;
  /** When the link replaced it. */
  replacedAt: string;
}

export interface RestoreScan {
  candidates: RestoreCandidate[];
  /** Titles a link gave new cover art. */
  replaced: number;
  /** Pinned since (his cover now). */
  pinned: number;
  /** Changed since by anything else (a pick, a fix, an import), or already back. */
  changedSince: number;
  /** The link found no picture there (no cover, or not a web image). */
  noOldCover: number;
  /** Deleted since. */
  gone: number;
}

const FOLLOWING = new Set(['Reading', 'Watching']);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const isWebImage = (u: string | null): u is string => !!u && /^https?:\/\/[^/\s]+/i.test(u);
const touchesCover = (e: RestoreJournalEntry) => !!e.after && 'cover_image' in e.after;

interface Trail { old: string | null; head: string | null; at: string }

/** The titles to offer (Reading / Watching first, then A to Z), and why the rest aren't. */
export function scanCoverRestore(entries: readonly RestoreJournalEntry[], rows: readonly RestoreRow[]): RestoreScan {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const byMedia = new Map<number, RestoreJournalEntry[]>();
  for (const e of entries) {
    if (e.undone_at || e.media_id == null || !touchesCover(e)) continue;
    if (e.kind !== 'link' && e.kind !== 'cover') continue;
    byMedia.set(e.media_id, [...(byMedia.get(e.media_id) ?? []), e]);
  }

  const out: RestoreScan = { candidates: [], replaced: 0, pinned: 0, changedSince: 0, noOldCover: 0, gone: 0 };
  for (const [mediaId, list] of byMedia) {
    list.sort((a, b) => a.id - b.id);
    let trail: Trail | null = null;
    let linked = false;
    for (const e of list) {
      const b = str(e.before?.cover_image), a = str(e.after?.cover_image);
      if (e.kind === 'link') {
        if (b === a) continue;
        linked = true;
        // A link that replaced the art it put there itself keeps the first old cover.
        trail = trail && trail.head === b ? { ...trail, head: a } : { old: b, head: a, at: e.created_at };
        continue;
      }
      if (!trail || b !== trail.head) continue; // not on the trail: the final check catches any drift
      const sameArt = (e.before?.cover_origin ?? null) === (e.after?.cover_origin ?? null) && e.after?.cover_pinned !== true;
      trail = sameArt ? { ...trail, head: a } : null;
    }
    if (!linked) continue;
    out.replaced += 1;
    const row = byId.get(mediaId);
    if (!row) { out.gone += 1; continue; }
    if (row.cover_pinned) { out.pinned += 1; continue; }
    if (!trail || (row.cover_image ?? null) !== trail.head || !trail.head) { out.changedSince += 1; continue; }
    if (!isWebImage(trail.old)) { out.noOldCover += 1; continue; }
    if (trail.old === row.cover_image) { out.changedSince += 1; continue; }
    out.candidates.push({ id: row.id, title: row.title, type: row.type, status: row.status, old: trail.old, current: trail.head, replacedAt: trail.at });
  }
  out.candidates.sort((x, y) => Number(FOLLOWING.has(y.status ?? '')) - Number(FOLLOWING.has(x.status ?? ''))
    || x.title.localeCompare(y.title) || x.id - y.id);
  return out;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/** Copy reasons that end the run (nothing more can be copied now). */
const STOP_RUN = new Set(['daily_cap', 'busy', 'not_enabled', 'unavailable']);
export const RESTORE_STEP = 10;

export interface RestoreDeps {
  copy: (items: Array<{ mediaId: number; url: string }>) => Promise<CopyResult[]>;
  /** setCovers(…, { batchId, kind: 'cover', pin: true }): compare-and-swap on `expect`, journaled; the ids written. */
  save: (changes: Array<{ id: number; url: string; origin: 'manual'; expect: string }>, batchId: string) => Promise<{ written: number[] }>;
  newBatchId: () => string;
  cancelled?: () => boolean;
  onProgress?: (p: RestoreProgress) => void;
}

export interface RestoreProgress {
  total: number;
  done: number;
  restored: number;
}

export interface RestoreOutcome extends RestoreProgress {
  batchId: string | null;
  /** The old cover's site no longer serves it (or the copy failed): left as it is. */
  unfetchable: number;
  /** Changed or pinned while the run was going: left as it is. */
  changed: number;
  stopped: null | 'daily_cap' | 'busy' | 'not_enabled' | 'unavailable' | 'cancelled';
  /** Not reached (a stop). */
  left: number;
}

/**
 * `limit` ("Try 5 first"): only the first N, through the exact same path (copy,
 * setCovers pinned, one journal batch: 5 rows, so "Undo last bulk change" offers it).
 */
export async function runCoverRestore(all: readonly RestoreCandidate[], deps: RestoreDeps, opts: { limit?: number } = {}): Promise<RestoreOutcome> {
  const cands = opts.limit != null && opts.limit > 0 ? all.slice(0, opts.limit) : all;
  const batchId = deps.newBatchId();
  const out: RestoreOutcome = { total: cands.length, done: 0, restored: 0, unfetchable: 0, changed: 0, batchId: null, stopped: null, left: cands.length };
  for (let i = 0; i < cands.length; i += RESTORE_STEP) {
    if (deps.cancelled?.()) { out.stopped = 'cancelled'; break; }
    const step = cands.slice(i, i + RESTORE_STEP);
    const got = await deps.copy(step.map((c) => ({ mediaId: c.id, url: c.old })));
    const changes: Array<{ id: number; url: string; origin: 'manual'; expect: string }> = [];
    let stop: RestoreOutcome['stopped'] = null;
    step.forEach((c, k) => {
      const g = got[k];
      if (g?.url) { changes.push({ id: c.id, url: g.url, origin: 'manual', expect: c.current }); return; }
      const reason = g && 'reason' in g && g.url === null ? g.reason : 'unavailable';
      if (STOP_RUN.has(reason)) { stop ??= reason as RestoreOutcome['stopped']; return; }
      out.unfetchable += 1;
      out.done += 1;
    });
    if (changes.length) {
      const { written } = await deps.save(changes, batchId);
      const w = new Set(written);
      out.restored += w.size;
      out.changed += changes.length - w.size;
      out.done += changes.length;
      if (w.size) out.batchId = batchId;
    }
    deps.onProgress?.({ total: out.total, done: out.done, restored: out.restored });
    if (stop) { out.stopped = stop; break; }
  }
  out.left = out.total - out.done;
  return out;
}
