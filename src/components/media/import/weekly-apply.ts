// Tachimanga import · Apply on the weekly path. No manual export: the journal is
// the safeguard (every change gets its Undo, and a chunk that can't be journaled
// is rolled back), so Apply refuses when the journal can't be reached. The
// summary returned is the one shown before Apply, recomputed from the same plan.
import { journalReachable } from '@/lib/media-bulk';
import type { PlanTrackerRow } from '@/lib/tachimanga/types';
import { summarizeWeekly, type WeeklyPlan, type WeeklySummary } from '@/lib/tachimanga/weekly';
import { applyImport, type ApplyOutcome } from './apply';

export type WeeklyApplyResult =
  | { ok: true; outcome: ApplyOutcome; summary: WeeklySummary }
  /** journal: the undo record can't be written right now, so nothing was applied. */
  | { ok: false; reason: 'journal-unreachable' | 'needs-confirm' | 'nothing-to-do' };

export async function applyWeekly(
  w: WeeklyPlan,
  rows: PlanTrackerRow[],
  opts: { confirmBigAdd?: boolean; preflight?: () => Promise<boolean> } = {},
): Promise<WeeklyApplyResult> {
  const summary = summarizeWeekly(w);
  if (summary.nothingToDo) return { ok: false, reason: 'nothing-to-do' };
  if (summary.bigAdd && !opts.confirmBigAdd) return { ok: false, reason: 'needs-confirm' };
  if (!(await (opts.preflight ?? journalReachable)())) return { ok: false, reason: 'journal-unreachable' };
  const outcome = await applyImport(w.applyPlan, w.sel, rows, w.pickMap);
  return { ok: true, outcome, summary };
}
