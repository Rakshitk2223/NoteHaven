// Tachimanga import · Apply on the weekly path. No manual export: the journal is
// the safeguard (every change gets its Undo, and a chunk that can't be journaled
// is rolled back), so Apply refuses when the journal can't be reached. The
// summary returned is the one shown before Apply, recomputed from the same plan.
//
// New titles whose match he kept are linked right after they're inserted, by the
// one bulk linker (applyLinks: journaled as its own 'link' batch). The import's
// Undo takes the links back first, then the import (an inserted row is removed
// only while it's exactly as added, i.e. unlinked again).
import { journalReachable, undoBatch, type UndoOutcome } from '@/lib/media-bulk';
import type { Candidate } from '@/lib/media-sources';
import type { PlanTrackerRow } from '@/lib/tachimanga/types';
import { summarizeWeekly, type WeeklyPlan, type WeeklySummary } from '@/lib/tachimanga/weekly';
import { applyImport, type ApplyOutcome } from './apply';
import { applyLinks, type LinkOutcome } from '@/components/media/link/apply-links';

export type WeeklyOutcome = ApplyOutcome & { linked: number; linkBatchId: string | null };

export type WeeklyApplyResult =
  | { ok: true; outcome: WeeklyOutcome; summary: WeeklySummary }
  /** journal: the undo record can't be written right now, so nothing was applied. */
  | { ok: false; reason: 'journal-unreachable' | 'needs-confirm' | 'nothing-to-do' };

export async function applyWeekly(
  w: WeeklyPlan,
  rows: PlanTrackerRow[],
  opts: {
    confirmBigAdd?: boolean;
    preflight?: () => Promise<boolean>;
    /** The full match to link, by origin_key (only lines whose `link` is on are used). */
    candidates?: ReadonlyMap<string, Candidate>;
    link?: typeof applyLinks;
  } = {},
): Promise<WeeklyApplyResult> {
  const summary = summarizeWeekly(w);
  if (summary.nothingToDo) return { ok: false, reason: 'nothing-to-do' };
  if (summary.bigAdd && !opts.confirmBigAdd) return { ok: false, reason: 'needs-confirm' };
  if (!(await (opts.preflight ?? journalReachable)())) return { ok: false, reason: 'journal-unreachable' };
  const outcome = await applyImport(w.applyPlan, w.sel, rows, w.pickMap);

  const items = w.adds.flatMap((a) => {
    const key = a.reader.origin_key;
    const id = outcome.addedIds[key];
    const candidate = opts.candidates?.get(key);
    return a.link && id != null && candidate
      ? [{ mediaId: id, candidate, expect: { title: a.reader.title.trim(), type: a.category } }]
      : [];
  });
  let links: LinkOutcome | null = null;
  if (items.length && !outcome.stoppedEarly) {
    try { links = await (opts.link ?? applyLinks)(items); } catch { links = null; }
  }
  return { ok: true, outcome: { ...outcome, linked: links?.linked ?? 0, linkBatchId: links?.batchId ?? null }, summary };
}

/** Undo an import: its links first (so its new rows are as added again), then the import. */
export async function undoWeekly(o: Pick<WeeklyOutcome, 'batchId' | 'linkBatchId'>): Promise<UndoOutcome> {
  if (o.linkBatchId) await undoBatch(o.linkBatchId).catch(() => null);
  return undoBatch(o.batchId);
}
