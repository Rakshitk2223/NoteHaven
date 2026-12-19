// Tachimanga import · the weekly path (PURE: no network, no Supabase; Vitest-covered).
//
// Drop the backup → one summary ("N updated · N new · N skipped") → Apply → Undo.
// This module decides everything that summary says, before Apply, from:
//   · shelf rules   each reader shelf is ONE of: a category shelf (its titles are
//                   Manga / Manhwa / Manhua / one of his own), a plain list (a
//                   favourites / weekly / finished shelf that cuts across kinds:
//                   it decides nothing), or "Don't sync" (its titles are left out
//                   entirely). Nothing has to be answered: a shelf named like a
//                   category is that category, one named like a status gives that
//                   status, every other shelf is a list until he says otherwise.
//   · matches       each NEW title's best source match (found by the import's
//                   paced search): it says which work to link, which category the
//                   work belongs in when no shelf says so, and when it's a work
//                   he already has linked, that it isn't new at all.
//   · tie memory    a fuzzy match he answered "not this one" (add as new) or
//                   "skip": remembered by origin_key so it never asks weekly.
//   · picks / set-backs he makes inside an expanded summary line this time.
//
// Rules: Don't sync wins over every other shelf, and a title in such a shelf is
// left alone completely (never deleted, never status-changed by that fact). A new
// title's category: his pick on the line → its first category shelf → its match's
// kind → the reader source's language → Manga. Status: the first shelf (by order)
// that names one, else Reading if a chapter was read, else Plan to Read. Existing rows keep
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

/** The fallback category for a new title nothing else places. */
export const FALLBACK_CATEGORY = 'Manga';

/** The rules key for titles that sit on no shelf (can't collide with a shelf name a person types). */
export const NO_SHELF = '\u0000no-shelf';
/** Adding more than this many titles in one run asks once first (a first import, or a wrong rule). */
export const BIG_ADD_CONFIRM = 50;

/** A status a shelf can give its NEW titles (an existing title's status is always his). */
export type ShelfStatus = 'Reading' | 'Plan to Read' | 'Completed' | 'On Hold';
export const SHELF_STATUSES: readonly ShelfStatus[] = ['Reading', 'Plan to Read', 'Completed', 'On Hold'];
/** `status` unset = as before: Reading if he's read any of it, else Plan to Read. */
export type ShelfRule =
  | { kind: 'category'; category: string; status?: ShelfStatus }
  /** A list that cuts across kinds (favourites, this week, finished): synced, decides no category. */
  | { kind: 'list'; status?: ShelfStatus }
  /** Don't sync: its titles are left out entirely. */
  | { kind: 'never' };
export type ShelfRules = Record<string, ShelfRule>;
/** origin_key → what he answered for a fuzzy tie (a pick becomes an import-map key instead). */
export type TieMemory = Record<string, 'new' | 'skip'>;

/** The categories a shelf can map to: every reading (chapter-counted) comic category, his own included. */
export const shelfCategories = (): string[] =>
  typeNames().filter((t) => isReadingType(t) && familyOf(t) === 'comic');

const statusOk = (st: ShelfStatus | undefined) => st === undefined || SHELF_STATUSES.includes(st);
/** A rule still usable: Never, a list, or a category that still exists and counts chapters. */
export const ruleIsValid = (r: ShelfRule | undefined): r is ShelfRule =>
  !!r && (r.kind === 'never'
    || (r.kind === 'list' && statusOk(r.status))
    || (r.kind === 'category' && isKnownType(r.category) && isReadingType(r.category) && statusOk(r.status)));

/**
 * A shelf he hasn't set: named like one of his reading categories → that category;
 * named like a status → a list giving that status; anything else → a plain list.
 */
export function defaultRule(key: string): ShelfRule {
  if (key === NO_SHELF) return { kind: 'list' };
  const n = key.trim().toLowerCase();
  const cat = shelfCategories().find((c) => c.toLowerCase() === n);
  if (cat) return { kind: 'category', category: cat };
  const st = SHELF_STATUSES.find((x) => x.toLowerCase() === n);
  return st ? { kind: 'list', status: st } : { kind: 'list' };
}

/** The rule in force for a shelf: his, when still valid, else the default. */
export const ruleOf = (key: string, rules: ShelfRules): ShelfRule => (ruleIsValid(rules[key]) ? rules[key] : defaultRule(key));

/** The rule keys a title sits under: its shelves by order, or NO_SHELF. */
export const shelfKeysOf = (t: Pick<ReaderTitle, 'categories'>): string[] =>
  t.categories.length ? [...t.categories].sort((a, b) => a.order - b.order).map((c) => c.name) : [NO_SHELF];

/**
 * Where a title goes: never (any of its shelves says Don't sync), else synced,
 * with the category of its first category shelf (null when only lists hold it)
 * and the status of its first shelf that names one.
 */
export function ruleFor(t: Pick<ReaderTitle, 'categories'>, rules: ShelfRules): { kind: 'never' } | { kind: 'sync'; category: string | null; status?: ShelfStatus } {
  const all = shelfKeysOf(t).map((k) => ruleOf(k, rules));
  if (all.some((r) => r.kind === 'never')) return { kind: 'never' };
  const cat = all.find((r): r is Extract<ShelfRule, { kind: 'category' }> => r.kind === 'category');
  const status = all.map((r) => (r.kind === 'never' ? undefined : r.status)).find(Boolean);
  return { kind: 'sync', category: cat?.category ?? null, ...(status ? { status } : {}) };
}

export interface ShelfToAsk {
  /** The rules key (a shelf name, or NO_SHELF). */
  key: string;
  /** Null for NO_SHELF ("Not on a shelf"). */
  name: string | null;
  count: number;
}

/**
 * Shelves he hasn't set a rule for (in-library shelves, and "no shelf" if any
 * title has none). Nothing waits on them (each has a default); the first import
 * shows them pre-filled, later ones just say "N new shelves". With rules = {}:
 * every shelf. Order: his shelf order, "no shelf" last.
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
  /** Each new title's best source match, by origin_key (absent = not searched yet). */
  matches?: ReadonlyMap<string, NewMatch>;
  /** Categories he picked on a new line, by origin_key. */
  categories?: ReadonlyMap<string, string>;
  /** New lines whose link he flipped from its default (a sure match links, an unsure one doesn't). */
  linkFlip?: ReadonlySet<string>;
  now?: string;
}

/** A new title's best match, reduced to what the plan needs (the hook keeps the full candidate). */
export interface NewMatch {
  /** null = searched, nothing plausible. */
  best: { title: string; source: string; source_id: string } | null;
  /** A confident match (the resolver's 'auto' band): linked unless he says no. */
  sure: boolean;
  /** The category the matched work belongs in (its kind and country), when one of his fits. */
  category: string | null;
  /** One of his titles is already linked to this work: the reader title isn't new. */
  existingId: number | null;
}

/** Where a new title's category came from (shown small on its line). */
export type CategoryFrom = 'you' | 'shelf' | 'match' | 'reader' | 'guess';

export type SkipReason =
  /** NoteHaven's chapter is ahead of the reader's: his number stays. */
  | 'ahead'
  /** A fuzzy match he hasn't answered: pick one, "not this one" (add as new), or skip. */
  | 'tie';

export interface WeeklyPlan {
  /** What apply runs: the planner's plan, cut down to exactly what the summary says. */
  applyPlan: ImportPlan;
  sel: ImportSelection;
  /** New titles going in, with their category and whether their match gets linked. */
  adds: Array<NewTitleRow & { category: string; categoryFrom: CategoryFrom; link: boolean; match: NewMatch | null }>;
  ahead: PlanRow[];
  ties: NeedsMatchRow[];
  ignored: { never: number; rememberedSkips: number; nsfw: number };
  /** Matched rows with nothing to write. */
  unchanged: number;
  /**
   * D2 (2026-12-19): a new title whose match is NOT sure but is a work one of his
   * titles is linked to updates that title by default, shown plainly ("Updates
   * <his title>") with one tap for "Add as new" before Import.
   */
  guessed: Array<{ origin_key: string; reader_title: string; media_id: number; title: string }>;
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
  // A match to a work one of his titles is already linked to: that title, not a new one. A sure one
  // silently; an unsure one too unless he said "Add as new" (D2), listed in `guessed` so he sees it.
  const allPicks = new Map(input.picks ?? []);
  const guessedIds = new Map<string, number>();
  for (const [k, m] of input.matches ?? new Map<string, NewMatch>()) {
    if (m.existingId == null || allPicks.has(k) || ties[k] === 'skip') continue;
    if (m.sure) allPicks.set(k, m.existingId);
    else if (ties[k] !== 'new') { allPicks.set(k, m.existingId); guessedIds.set(k, m.existingId); }
  }
  const picks: PlanImportMapRow[] = [...allPicks].map(([origin_key, media_id]) => ({ origin_key, media_id, reader_cover: null }));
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
  for (const n of [...plan.notInNoteHaven, ...tieAsNew]) {
    const k = n.reader.origin_key;
    if (ties[k] === 'skip') { rememberedSkips += 1; continue; }
    const r = ruleFor(n.reader, input.rules);
    if (r.kind === 'never') continue; // kept[] already left these out
    const m = input.matches?.get(k) ?? null;
    const mine = input.categories?.get(k);
    const usable = (c: string | null | undefined): c is string => !!c && isKnownType(c) && isReadingType(c);
    const [category, categoryFrom]: [string, CategoryFrom] = usable(mine) ? [mine, 'you']
      : usable(r.category) ? [r.category, 'shelf']
        : usable(m?.category) ? [m!.category!, 'match']
          : usable(n.guessed_type) ? [n.guessed_type!, 'reader']
            : [FALLBACK_CATEGORY, 'guess'];
    const link = !!m?.best && (m.sure !== !!input.linkFlip?.has(k));
    // A shelf's status applies to NEW titles only; none set → as before (Reading if started).
    adds.push({ ...n, category, categoryFrom, link, match: m, ...(r.status ? { status: r.status } : {}) });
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
  const pickMap = [...allPicks].map(([origin_key, media_id]) => ({ origin_key, media_id, reader_cover: thumbOf.get(origin_key) ?? null }));

  const titleOf = new Map(input.titles.map((t) => [t.origin_key, t.title]));
  const rowTitle = new Map(input.rows.map((r) => [r.id, r.title]));
  const guessed = [...guessedIds].map(([origin_key, media_id]) => ({
    origin_key, reader_title: titleOf.get(origin_key) ?? '', media_id, title: rowTitle.get(media_id) ?? '',
  }));

  return { applyPlan, sel, adds, ahead, ties: openTies, ignored: { never, rememberedSkips, nsfw: plan.hidden.nsfw }, unchanged, pickMap, guessed };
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
export interface NewLine {
  origin_key: string; title: string; category: string; categoryFrom: CategoryFrom; chapter: number | null; status: string;
  /** undefined = not searched yet; null = nothing found. */
  match: NewMatch | null | undefined;
  /** This line's match will be linked on Import. */
  link: boolean;
}
export type SkippedLine =
  | { reason: 'ahead'; media_id: number; title: string; noteHaven: number | null; reader: number | null }
  | { reason: 'tie'; origin_key: string; title: string; candidates: NeedsMatchRow['candidates'] };

export interface WeeklySummary {
  updated: number;
  new: number;
  skipped: number;
  lines: { updated: UpdatedLine[]; new: NewLine[]; skipped: SkippedLine[]; guessed: WeeklyPlan['guessed'] };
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
    origin_key: a.reader.origin_key, title: a.reader.title, category: a.category, categoryFrom: a.categoryFrom,
    chapter: a.progress, status: a.status, match: a.match ?? undefined, link: a.link,
  }));
  const skipped: SkippedLine[] = [
    ...w.ahead.map((r): SkippedLine => ({ reason: 'ahead', media_id: r.media_id, title: r.title, noteHaven: r.from, reader: r.to })),
    ...w.ties.map((n): SkippedLine => ({ reason: 'tie', origin_key: n.reader.origin_key, title: n.reader.title, candidates: n.candidates })),
  ];
  return {
    updated: updated.length,
    new: added.length,
    skipped: skipped.length,
    lines: { updated, new: added, skipped, guessed: w.guessed },
    ignored: w.ignored,
    unchanged: w.unchanged,
    bigAdd: added.length > BIG_ADD_CONFIRM,
    nothingToDo: updated.length === 0 && added.length === 0,
  };
}
