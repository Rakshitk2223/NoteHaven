// Tachimanga import · what he has ticked in the preview. PURE (no React, no
// Supabase), so the rules are Vitest-covered: the defaults are exactly the
// planner's proposals, and nothing he didn't see gets applied.
import type { ImportPlan, NewTitleRow, PlanRow } from '@/lib/tachimanga/types';
import { rowWrites } from '@/lib/tachimanga/plan';

/** A reading category name (Manga / Manhwa / Manhua, or one of his own). */
export type NewTitleType = string;

export interface ImportSelection {
  /** media_id → apply the progress change (forward: ticked; NoteHaven ahead: "Set back", off). */
  progress: Set<number>;
  /** media_id → apply the status proposal. */
  status: Set<number>;
  /** media_id → apply the cover proposal. */
  cover: Set<number>;
  /** "New chapters out" rows (plan.latestOnly) he's leaving ticked (all, by default). */
  latest: Set<number>;
  /** Which rows ARE in that group (it has no tick flag of its own on the row). */
  latestGroup: Set<number>;
  /** reader origin_key → the row he picked for an uncertain match (absent = Skip). */
  matches: Map<string, number>;
  /** reader origin_key → add as a new title of this type (absent = don't add; a tick needs a type). */
  adds: Map<string, NewTitleType | null>;
}

/** Every matched row, whatever group it's in. */
export const matchedRows = (plan: ImportPlan): PlanRow[] =>
  [...plan.forward, ...plan.same, ...(plan.latestOnly ?? []), ...plan.noteHavenAhead];

/** The planner's defaults, unchanged: forward progress, ticked statuses and covers. Everything else off. */
export function initialSelection(plan: ImportPlan): ImportSelection {
  const progress = new Set<number>();
  const status = new Set<number>();
  const cover = new Set<number>();
  for (const r of matchedRows(plan)) {
    if (r.ticked && r.progress) progress.add(r.media_id);
    if (r.status?.ticked && !r.status.conflict) status.add(r.media_id);
    if (r.cover?.ticked) cover.add(r.media_id);
  }
  const latestGroup = new Set((plan.latestOnly ?? []).map((r) => r.media_id));
  return { progress, status, cover, latest: new Set(latestGroup), latestGroup, matches: new Map(), adds: new Map() };
}

export const toggled = <T,>(set: Set<T>, key: T, on: boolean): Set<T> => {
  const n = new Set(set);
  if (on) n.add(key); else n.delete(key);
  return n;
};

/** A new title can only be added once it has a type (the planner's guess or his pick). */
export const addIsReady = (row: NewTitleRow, sel: ImportSelection): boolean =>
  sel.adds.has(row.reader.origin_key) && !!sel.adds.get(row.reader.origin_key);

/** Ticked adds still waiting for a type: Apply stays disabled while any remain. */
export const addsMissingType = (sel: ImportSelection): number =>
  [...sel.adds.values()].filter((t) => !t).length;

/** The row as he's ticked it now (the planner's rowWrites reads the row's own flags). */
export function withTicks(r: PlanRow, sel: ImportSelection): PlanRow {
  return {
    ...r,
    ticked: sel.progress.has(r.media_id),
    status: r.status ? { ...r.status, ticked: sel.status.has(r.media_id) } : null,
    cover: r.cover ? { ...r.cover, ticked: sel.cover.has(r.media_id) } : null,
  };
}

/** Apply writes this row at all: the planner's one rule, with his current ticks. */
export const rowApplies = (r: PlanRow, sel: ImportSelection): boolean =>
  sel.latestGroup.has(r.media_id) && !sel.latest.has(r.media_id) ? false : rowWrites(withTicks(r, sel));

/** How many rows apply would touch, for the Approve button. */
export function selectedCount(plan: ImportPlan, sel: ImportSelection): number {
  const ids = new Set<number>();
  // Exactly the rows apply writes (plan.writes uses the same rowWrites rule).
  for (const r of matchedRows(plan)) if (rowApplies(r, sel)) ids.add(r.media_id);
  return ids.size + sel.matches.size + [...sel.adds.values()].filter(Boolean).length;
}

/**
 * After re-planning with his "Needs a match" picks as import-map entries: rows
 * he already saw keep his ticks; rows the picks matched take the planner's
 * defaults (he chose the match knowing the reader's chapter). Adds carry over.
 */
export function withPicks(finalPlan: ImportPlan, prev: ImportSelection, pickedKeys: Set<string>): ImportSelection {
  const init = initialSelection(finalPlan);
  const picked = new Set(matchedRows(finalPlan)
    .filter((r) => r.readers.some((x) => pickedKeys.has(x.origin_key)))
    .map((r) => r.media_id));
  const merge = (mine: Set<number>, planner: Set<number>) =>
    new Set([...[...mine].filter((id) => !picked.has(id)), ...[...planner].filter((id) => picked.has(id))]);
  return {
    progress: merge(prev.progress, init.progress),
    status: merge(prev.status, init.status),
    cover: merge(prev.cover, init.cover),
    latest: merge(new Set([...prev.latest].filter((id) => init.latestGroup.has(id))), init.latest),
    latestGroup: init.latestGroup,
    matches: new Map(),
    adds: new Map(prev.adds),
  };
}
