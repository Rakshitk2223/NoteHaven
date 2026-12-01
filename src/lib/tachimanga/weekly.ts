// Tachimanga import · the weekly path (PURE: no network, no Supabase; Vitest-covered).
//
// Drop the backup → one summary ("N updated · N new · N skipped") → Apply → Undo.
// This module decides everything that summary says, before Apply, from:
//   · shelf rules   each reader shelf → a reading category (Manga / Manhwa /
//                   Manhua / one of his own) or "Never import"; plus a rule for
//                   titles on no shelf. Asked once, and again only for a NEW shelf.
//   · tie memory    a fuzzy match he answered "not this one" (add as new) or
//                   "skip": remembered by origin_key so it never asks weekly.
//   · picks / set-backs he makes inside an expanded summary line this time.
//
// Rules: Never wins over any mapped shelf, and a title in a Never shelf is left
// alone completely (never deleted, never status-changed by that fact). New
// titles in a mapped shelf are added into that category (Reading if a chapter
// was read, else Plan to Read, at the reader's chapter). Existing rows keep
// their category (the planner never writes type). "NoteHaven ahead" is left
// alone and counted as skipped unless he sets one back. Status changes come
// only from the planner's built-in (Plan to Read + started → Reading).
//
// summarizeWeekly(plan) is what the sheet shows, and what apply then does: it
// counts rows with the same rule apply uses (selection.rowApplies).
//
// PRIVACY: shelf names and reader titles stay in this object and in his
// browser (localStorage rules); never logged, toasted, sent or stored.

import { planImport } from './plan';
import type { ImportMapWrite, ImportPlan, NeedsMatchRow, NewTitleRow, PlanImportMapRow, PlanRow, PlanTrackerRow, ReaderTitle } from './types';
import { type ImportSelection, matchedRows, rowApplies } from '@/components/media/import/selection';
import { familyOf, isKnownType, isReadingType, typeNames } from '@/lib/media-types';

/** The rules key for titles that sit on no shelf (can't collide with a shelf name a person types). */
export const NO_SHELF = '\u0000no-shelf';
/** Adding more than this many titles in one run asks once first (a first import, or a wrong rule). */
export const BIG_ADD_CONFIRM = 50;

/** A status a shelf can give its NEW titles (an existing title's status is always his). */
export type ShelfStatus = 'Reading' | 'Plan to Read' | 'Completed' | 'On Hold';
export const SHELF_STATUSES: readonly ShelfStatus[] = ['Reading', 'Plan to Read', 'Completed', 'On Hold'];
/** `status` unset = as before: Reading if he's read any of it, else Plan to Read. */
export type ShelfRule = { kind: 'category'; category: string; status?: ShelfStatus } | { kind: 'never' };
export type ShelfRules = Record<string, ShelfRule>;
/** origin_key → what he answered for a fuzzy tie (a pick becomes an import-map key instead). */
export type TieMemory = Record<string, 'new' | 'skip'>;

/** The categories a shelf can map to: every reading (chapter-counted) comic category, his own included. */
export const shelfCategories = (): string[] =>
  typeNames().filter((t) => isReadingType(t) && familyOf(t) === 'comic');

/** A rule still usable: Never, or a category that still exists and counts chapters. */
export const ruleIsValid = (r: ShelfRule | undefined): r is ShelfRule =>
  !!r && (r.kind === 'never' || (r.kind === 'category' && isKnownType(r.category) && isReadingType(r.category)
    && (r.status === undefined || SHELF_STATUSES.includes(r.status))));

/** The rule keys a title sits under: its shelves by order, or NO_SHELF. */
export const shelfKeysOf = (t: Pick<ReaderTitle, 'categories'>): string[] =>
  t.categories.length ? [...t.categories].sort((a, b) => a.order - b.order).map((c) => c.name) : [NO_SHELF];

/**
 * Where a title goes: never (any shelf says Never), a category (the first shelf
 * by order with a valid category rule), or unknown (no shelf of it has a rule yet).
 */
export function ruleFor(t: Pick<ReaderTitle, 'categories'>, rules: ShelfRules): { kind: 'never' } | { kind: 'category'; category: string; status?: ShelfStatus } | { kind: 'unknown' } {
  const keys = shelfKeysOf(t);
  const valid = keys.map((k) => rules[k]).filter(ruleIsValid);
  if (valid.some((r) => r.kind === 'never')) return { kind: 'never' };
  const cat = valid.find((r): r is Extract<ShelfRule, { kind: 'category' }> => r.kind === 'category');
  return cat ? { kind: 'category', category: cat.category, ...(cat.status ? { status: cat.status } : {}) } : { kind: 'unknown' };
}

export interface ShelfToAsk {
  /** The rules key (a shelf name, or NO_SHELF). */
  key: string;
  /** Null for NO_SHELF ("Not on a shelf"). */
  name: string | null;
  count: number;
}

/**
 * The shelves the rules screen must ask about: in-library shelves (and "no
 * shelf", if any title has none) without a valid rule. Empty = go straight to
 * the summary. Order: his shelf order, "no shelf" last.
 */
export function shelvesToAsk(titles: readonly Pick<ReaderTitle, 'categories'>[], rules: ShelfRules): ShelfToAsk[] {
  const counts = new Map<string, { order: number; count: number }>();
  for (const t of titles) {
    if (!t.categories.length) {
      const c = counts.get(NO_SHELF) ?? { order: Number.POSITIVE_INFINITY, count: 0 };
      c.count += 1; counts.set(NO_SHELF, c);
      continue;
    }
    for (const s of t.categories) {
      const c = counts.get(s.name) ?? { order: s.order, count: 0 };
      c.count += 1; counts.set(s.name, c);
    }
  }
  return [...counts.entries()]
    .filter(([key]) => !ruleIsValid(rules[key]))
    .sort((a, b) => a[1].order - b[1].order)
    .map(([key, v]) => ({ key, name: key === NO_SHELF ? null : key, count: v.count }));
}

// ---------------------------------------------------------------------------
// The weekly plan
// ---------------------------------------------------------------------------

export interface WeeklyInput {
  titles: readonly ReaderTitle[];
  rows: PlanTrackerRow[];
  map: PlanImportMapRow[];
  rules: ShelfRules;
  ties?: TieMemory;
  /** This run's picks for fuzzy ties: origin_key → his row. */
  picks?: ReadonlyMap<string, number>;
  /** This run's "NoteHaven ahead" rows he chose to set back to the reader's chapter. */
  setBack?: ReadonlySet<number>;
  now?: string;
}

export type SkipReason =
  /** NoteHaven's chapter is ahead of the reader's: his number stays. */
  | 'ahead'
  /** A fuzzy match he hasn't answered: pick one, "not this one" (add as new), or skip. */
  | 'tie'
  /** New, but none of its shelves has a category yet (only when rules are incomplete). */
  | 'no-rule';

export interface WeeklyPlan {
  /** What apply runs: the planner's plan, cut down to exactly what the summary says. */
  applyPlan: ImportPlan;
  sel: ImportSelection;
  /** New titles going in, with their category. */
  adds: Array<NewTitleRow & { category: string }>;
  ahead: PlanRow[];
  ties: NeedsMatchRow[];
  noRule: NewTitleRow[];
  ignored: { never: number; rememberedSkips: number; nsfw: number };
  /** Matched rows with nothing to write. */
  unchanged: number;
  /**
   * His picks for fuzzy ties, saved as import-map keys whether or not that row
   * writes anything (apply otherwise saves keys only with a row that writes, so
   * a pick on an unchanged title would be asked again next week).
   */
  pickMap: ImportMapWrite[];
}

/** Build the weekly plan. Nothing here writes; tie answers and rules are the caller's to remember. */
export function planWeekly(input: WeeklyInput): WeeklyPlan {
  const ties = input.ties ?? {};
  const setBack = input.setBack ?? new Set<number>();
  const kept: ReaderTitle[] = [];
  let never = 0;
  for (const t of input.titles) {
    if (ruleFor(t, input.rules).kind === 'never') never += 1;
    else kept.push(t);
  }
  const picks: PlanImportMapRow[] = [...(input.picks ?? new Map())].map(([origin_key, media_id]) => ({ origin_key, media_id, reader_cover: null }));
  // No category map: shelves don't set status on the weekly path.
  const plan = planImport(kept, input.rows, [...input.map, ...picks], { now: input.now });

  // Fuzzy ties: a remembered "not this one" becomes a new title, a remembered skip drops out.
  const openTies: NeedsMatchRow[] = [];
  const tieAsNew: NewTitleRow[] = [];
  let rememberedSkips = 0;
  for (const n of plan.needsMatch) {
    const memo = ties[n.reader.origin_key];
    if (memo === 'skip') { rememberedSkips += 1; continue; }
    if (memo === 'new') {
      tieAsNew.push({
        reader: n.reader, guessed_type: null, ticked: false,
        progress: n.reader.read_max === null ? null : Math.floor(n.reader.read_max),
        status: n.reader.read_max !== null ? 'Reading' : 'Plan to Read',
      });
      continue;
    }
    openTies.push(n);
  }

  const adds: WeeklyPlan['adds'] = [];
  const noRule: NewTitleRow[] = [];
  for (const n of [...plan.notInNoteHaven, ...tieAsNew]) {
    const r = ruleFor(n.reader, input.rules);
    // A shelf's status applies to NEW titles only; none set → as before (Reading if started).
    if (r.kind === 'category') adds.push({ ...n, category: r.category, ...(r.status ? { status: r.status } : {}) }); else noRule.push(n);
  }

  const aheadKept = plan.noteHavenAhead.filter((r) => setBack.has(r.media_id));
  const ahead = plan.noteHavenAhead.filter((r) => !setBack.has(r.media_id));
  const applyPlan: ImportPlan = { ...plan, noteHavenAhead: aheadKept, needsMatch: [], notInNoteHaven: adds };

  const progress = new Set<number>();
  const status = new Set<number>();
  const cover = new Set<number>();
  for (const r of matchedRows(applyPlan)) {
    if ((r.ticked || setBack.has(r.media_id)) && r.progress) progress.add(r.media_id);
    if (r.status?.ticked && !r.status.conflict) status.add(r.media_id);
    if (r.cover?.ticked) cover.add(r.media_id);
  }
  const latestGroup = new Set((applyPlan.latestOnly ?? []).map((r) => r.media_id));
  const sel: ImportSelection = {
    progress, status, cover, latest: new Set(latestGroup), latestGroup, matches: new Map(),
    adds: new Map(adds.map((a) => [a.reader.origin_key, a.category])),
  };
  const unchanged = matchedRows(applyPlan).filter((r) => !rowApplies(r, sel)).length;

  const thumbOf = new Map(input.titles.map((t) => [t.origin_key, t.thumbnail_url]));
  const pickMap = [...(input.picks ?? new Map())].map(([origin_key, media_id]) => ({ origin_key, media_id, reader_cover: thumbOf.get(origin_key) ?? null }));

  return { applyPlan, sel, adds, ahead, ties: openTies, noRule, ignored: { never, rememberedSkips, nsfw: plan.hidden.nsfw }, unchanged, pickMap };
}

// ---------------------------------------------------------------------------
// The summary (what the sheet binds to)
// ---------------------------------------------------------------------------

export interface UpdatedLine {
  media_id: number;
  title: string;
  chapter?: { from: number | null; to: number };
  status?: { from: string | null; to: string };
  cover?: true;
  latest?: { from: number | null; to: number };
}
export interface NewLine { origin_key: string; title: string; category: string; chapter: number | null; status: string }
export type SkippedLine =
  | { reason: 'ahead'; media_id: number; title: string; noteHaven: number | null; reader: number | null }
  | { reason: 'tie'; origin_key: string; title: string; candidates: NeedsMatchRow['candidates'] }
  | { reason: 'no-rule'; origin_key: string; title: string };

export interface WeeklySummary {
  updated: number;
  new: number;
  skipped: number;
  lines: { updated: UpdatedLine[]; new: NewLine[]; skipped: SkippedLine[] };
  /** Left out on purpose; not "skipped" (that's for things he might act on). */
  ignored: WeeklyPlan['ignored'];
  unchanged: number;
  /** More than BIG_ADD_CONFIRM new titles: ask once before applying. */
  bigAdd: boolean;
  /** Nothing to apply at all. */
  nothingToDo: boolean;
}

/** The summary, from the plan alone. Counted with apply's own rule, so it says what Apply will do. */
export function summarizeWeekly(w: WeeklyPlan): WeeklySummary {
  const updated: UpdatedLine[] = [];
  for (const r of matchedRows(w.applyPlan)) {
    if (!rowApplies(r, w.sel)) continue;
    const line: UpdatedLine = { media_id: r.media_id, title: r.title };
    if (w.sel.progress.has(r.media_id) && r.progress?.current_chapter != null) line.chapter = { from: r.from, to: r.progress.current_chapter };
    if (w.sel.status.has(r.media_id) && r.status) line.status = { from: r.status.from, to: r.status.to };
    if (w.sel.cover.has(r.media_id) && r.cover) line.cover = true;
    if (r.latest) line.latest = r.latest;
    updated.push(line);
  }
  const added: NewLine[] = w.adds.map((a) => ({
    origin_key: a.reader.origin_key, title: a.reader.title, category: a.category, chapter: a.progress, status: a.status,
  }));
  const skipped: SkippedLine[] = [
    ...w.ahead.map((r): SkippedLine => ({ reason: 'ahead', media_id: r.media_id, title: r.title, noteHaven: r.from, reader: r.to })),
    ...w.ties.map((n): SkippedLine => ({ reason: 'tie', origin_key: n.reader.origin_key, title: n.reader.title, candidates: n.candidates })),
    ...w.noRule.map((n): SkippedLine => ({ reason: 'no-rule', origin_key: n.reader.origin_key, title: n.reader.title })),
  ];
  return {
    updated: updated.length,
    new: added.length,
    skipped: skipped.length,
    lines: { updated, new: added, skipped },
    ignored: w.ignored,
    unchanged: w.unchanged,
    bigAdd: added.length > BIG_ADD_CONFIRM,
    nothingToDo: updated.length === 0 && added.length === 0,
  };
}
