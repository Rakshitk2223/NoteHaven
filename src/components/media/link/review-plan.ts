// The one-time link review (2026-12-20): an auditor checked every link and
// proposed fixes; he approves the list; the DEV runner (src/dev/link-review.ts)
// applies it as ONE journaled batch. This module is the pure half: from the
// approved list and his rows as read NOW, which rows change and which are left
// alone (and why). No Supabase import (pure-module rule).
//
//   planReview(items, rows)   → steps (link / relink / unlink) + skips with reasons
//   journalFor(before, final) → the one journal entry per row (Undo = undoBatch)

/** One row of the auditor's links-review.json. */
export interface ReviewItem {
  id: number;
  title: string;
  type: string | null;
  /** The link as the auditor read it (null = unlinked). */
  current: { source: string; source_id: string } | null;
  verdict: string;
  proposed: { source: string; source_id: string; title?: string } | null;
  action?: string | null;
  confidence?: number | string | null;
}

/** His row as read right before the run. */
export interface ReviewRow {
  id: number;
  title: string;
  type: string | null;
  link_status: string | null;
  source: string | null;
  source_id: string | null;
}

export type StepKind = 'link' | 'relink' | 'unlink';
export interface ReviewStep {
  kind: StepKind;
  item: ReviewItem;
  row: ReviewRow;
  /** The work to link (link / relink). */
  target: { source: string; source_id: string } | null;
}

export type SkipReason =
  /** The auditor says the link is right, or proposes nothing. */
  | 'no-change'
  /** Unsure rows are never applied, whatever the action says. */
  | 'unsure'
  /** The row isn't there any more. */
  | 'gone'
  /** Renamed, retyped or relinked since the auditor read it. */
  | 'changed'
  /** Another of his titles holds the proposed work and keeps it (a merge pair, not a link fix). */
  | 'held'
  /** Two rows in the list want the same work. */
  | 'same-target';

export interface ReviewPlan {
  steps: ReviewStep[];
  skipped: Array<{ id: number; reason: SkipReason; heldBy?: number }>;
}

const key = (w: { source: string | null; source_id: string | null } | null | undefined) =>
  w && w.source && w.source_id ? `${w.source}:${w.source_id}` : null;

const NO_ACTION = new Set(['keep', 'none', 'skip', 'no-op', 'noop']);

/** The approved list against his rows as they are now (pure). */
export function planReview(items: readonly ReviewItem[], rows: ReadonlyMap<number, ReviewRow>, allRows: readonly ReviewRow[] = [...rows.values()]): ReviewPlan {
  const out: ReviewPlan = { steps: [], skipped: [] };
  const candidates: ReviewStep[] = [];
  for (const it of items) {
    const verdict = (it.verdict ?? '').toUpperCase();
    if (verdict === 'UNSURE') { out.skipped.push({ id: it.id, reason: 'unsure' }); continue; }
    const now = key(it.current), want = key(it.proposed);
    if (verdict === 'RIGHT' || NO_ACTION.has((it.action ?? '').toLowerCase()) || now === want) {
      out.skipped.push({ id: it.id, reason: 'no-change' }); continue;
    }
    const row = rows.get(it.id);
    if (!row) { out.skipped.push({ id: it.id, reason: 'gone' }); continue; }
    // Compare-and-swap on what the auditor read: the title, its category and its link.
    const rowLink = row.link_status === 'linked' ? key(row) : null;
    if (row.title !== it.title || (row.type ?? null) !== (it.type ?? null) || rowLink !== now) {
      out.skipped.push({ id: it.id, reason: 'changed' }); continue;
    }
    const kind: StepKind = !want ? 'unlink' : now ? 'relink' : 'link';
    candidates.push({ kind, item: it, row, target: it.proposed ? { source: it.proposed.source, source_id: it.proposed.source_id } : null });
  }

  // One work, one title, judged on the state AFTER the run: rows this list moves
  // off a work let go of it; everyone else keeps what they hold.
  const leaving = new Set(candidates.map((s) => s.row.id));
  const holder = new Map<string, number>();
  for (const r of allRows) {
    const k = r.link_status === 'linked' ? key(r) : null;
    if (k && !leaving.has(r.id)) holder.set(k, r.id);
  }
  const wanted = new Map<string, number>();
  for (const s of candidates) { const k = key(s.target); if (k) wanted.set(k, (wanted.get(k) ?? 0) + 1); }
  for (const s of candidates) {
    const k = key(s.target);
    if (k && (wanted.get(k) ?? 0) > 1) { out.skipped.push({ id: s.row.id, reason: 'same-target' }); continue; }
    if (k && holder.has(k)) { out.skipped.push({ id: s.row.id, reason: 'held', heldBy: holder.get(k) }); continue; }
    out.steps.push(s);
  }
  return out;
}

/** Remove link's fields: what letting go of a work writes (the same as move-link's RELEASE). */
export const RELEASE_FIELDS: Readonly<Record<string, unknown>> = {
  source: null, source_id: null, alt_ids: null, link_status: 'unlinked', linked_at: null,
  last_known_latest_chapter: null, last_known_latest_season: null, last_known_latest_episode: null,
  latest_checked_at: null, latest_changed_at: null,
};

/**
 * The source's numbers: restored by an Undo but never guarded on, since the
 * update pass fills them for the new work within hours (a guard on them would
 * make the Undo skip every relinked row).
 */
const BOOKKEEPING = new Set(['last_known_latest_season', 'last_known_latest_episode']);

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * One row's journal entry for the whole step (release, then link): `before` is
 * the row as read, `after` what it ended as, for exactly the keys that changed.
 * A changed cover also records cover_pinned: false in `after`, so an Undo leaves
 * a cover he has pinned since (as Approve's entries do). Null when nothing changed.
 */
export function journalFor(before: Record<string, unknown>, final: Record<string, unknown>): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(final)) {
    if (k === 'cover_pinned' || same(before[k], v)) continue;
    b[k] = before[k] ?? null;
    if (!BOOKKEEPING.has(k)) a[k] = v ?? null;
  }
  if ('cover_image' in a) { a.cover_pinned = false; b.cover_pinned = before.cover_pinned ?? false; }
  return Object.keys(a).length ? { before: b, after: a } : null;
}

/** The dry run's one-screen count (pure). */
export function planSummary(p: ReviewPlan): Record<string, number> {
  const out: Record<string, number> = { link: 0, relink: 0, unlink: 0 };
  for (const s of p.steps) out[s.kind] += 1;
  for (const s of p.skipped) out[`skip:${s.reason}`] = (out[`skip:${s.reason}`] ?? 0) + 1;
  return out;
}
