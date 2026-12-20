// The poster wall's list logic (PURE: no Supabase, no React; Vitest-covered).
//
// The whole library is in memory (1,255 titles is small), so filter, search and
// sort run on every keystroke, on the phone, without a request:
//   wallView(items, filter, ctx)   category → status → search → sort
//   recentStrip(items, ctx)        the strip on top: new chapters first, then what he touched
//   categoryChips(items)           every category with a title, plus his own empty ones
//   foldTitle / matchesQuery       the search: every word he typed, in any order, accents ignored
//   wallSearch(items, filter, here) a search over his WHOLE list: other lists + close matches (typos)
//
// "N behind" needs source meta the page holds, so it comes in through ctx.

import { familyOf, isReadingType, isSearchable, isWatchingType, typeNames } from '@/lib/media-types';
import { closeTitleMatches, FUZZY_MAX_RESULTS } from '@/lib/wall-fuzzy';

/** The fields the wall reads (MediaItem fits). */
export interface WallItem {
  id: number;
  title: string;
  type: string;
  status: string;
  created_at: string;
  updated_at?: string | null;
  last_activity_at?: string | null;
  latest_changed_at?: string | null;
  /** For updateTruth (item 5). */
  link_status?: string | null;
  latest_checked_at?: string | null;
  /** Titles merged into this one (migration 34): a search for an old name finds it. */
  also_titles?: string[];
}

export type WallStatus = 'all' | 'active' | 'planned' | 'completed' | 'on-hold' | 'dropped';
export type WallSort = 'updated' | 'behind' | 'added' | 'title';

export const WALL_STATUSES: ReadonlyArray<{ id: WallStatus; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Reading & watching' },
  { id: 'planned', label: 'Not started' },
  { id: 'completed', label: 'Finished' },
  { id: 'on-hold', label: 'Paused' },
  { id: 'dropped', label: 'Dropped' },
];

export const WALL_SORTS: ReadonlyArray<{ id: WallSort; label: string }> = [
  { id: 'updated', label: 'Last read' },
  { id: 'behind', label: 'Most behind' },
  { id: 'added', label: 'Recently added' },
  { id: 'title', label: 'Title A–Z' },
];

/**
 * The status filter in the card's words (pick A, rules panel #9): "Reading" under a reading
 * category, "Watching" under any other, "Reading & watching" under All. The ids stay (saved filters).
 */
export function wallStatusLabel(status: WallStatus, category: string): string {
  if (status === 'active' && category !== 'all') return isReadingType(category) ? 'Reading' : 'Watching';
  return WALL_STATUSES.find((s) => s.id === status)?.label ?? 'All';
}

/** The sort in the same words: "Last read", or "Last watched" under a watching category. */
export function wallSortLabel(sort: WallSort, category: string): string {
  if (sort === 'updated' && category !== 'all' && !isReadingType(category)) return 'Last watched';
  return WALL_SORTS.find((s) => s.id === sort)?.label ?? 'Last read';
}

export interface WallFilter {
  query: string;
  /** A category name, or 'all'. */
  category: string;
  status: WallStatus;
  sort: WallSort;
}

export const DEFAULT_WALL_FILTER: WallFilter = { query: '', category: 'all', status: 'all', sort: 'updated' };

/**
 * The saved filter (localStorage), checked field by field: an unknown status or
 * sort falls back to the default, a search is never restored. First visit (or
 * nothing usable): In progress, most recently updated first.
 */
export function savedWallFilter(raw: unknown): WallFilter {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const status = WALL_STATUSES.some((s) => s.id === v.status) ? (v.status as WallStatus) : 'active';
  const sort = WALL_SORTS.some((s) => s.id === v.sort) ? (v.sort as WallSort) : DEFAULT_WALL_FILTER.sort;
  const category = typeof v.category === 'string' && v.category.trim() ? v.category.trim() : 'all';
  return { query: '', category, status, sort };
}

/**
 * A selected category that no longer exists (deleted, renamed on another
 * device) falls back to All; a case difference takes the current spelling.
 * `names` = the chips plus his own categories (an empty one is still real).
 */
export function filterOnChips(f: WallFilter, names: readonly string[]): WallFilter {
  if (f.category === 'all') return f;
  const hit = names.find((n) => n.trim().toLowerCase() === f.category.trim().toLowerCase());
  const category = hit ? hit.trim() : 'all';
  return category === f.category ? f : { ...f, category };
}

/** A category renamed (`to`) or deleted (`to` = null): a selection on it follows at once. */
export function followCategory(f: WallFilter, from: string, to: string | null): WallFilter {
  if (f.category.trim().toLowerCase() !== from.trim().toLowerCase()) return f;
  return { ...f, category: to?.trim() || 'all' };
}

/** At most this many plain hits in his whole list and the close matches (typos) show too. */
export const FEW_EXACT = 3;
/** Close matches shown before "Show more". */
export const CLOSE_SHOWN = 8;

export interface WallSearch<T> {
  /** Matches outside the chip / status he's on ("In your other lists"), in the wall's sort. */
  others: T[];
  /** Typo-tolerant matches from his whole list when the plain search found few: what he follows first, then closest (≤ 20). */
  close: T[];
}

/**
 * A search always looks at his WHOLE list, never only the chip / status he's
 * on. `here` = what the wall shows for the filter (wallView). Empty with no search.
 */
export function wallSearch<T extends WallItem>(items: readonly T[], f: WallFilter, here: readonly T[], ctx: WallContext = {}): WallSearch<T> {
  if (!f.query.trim()) return { others: [], close: [] };
  const all = f.category === 'all' && f.status === 'all' ? [...here] : wallView(items, { ...f, category: 'all', status: 'all' }, ctx);
  const hereIds = new Set(here.map((i) => i.id));
  const others = all.filter((i) => !hereIds.has(i.id));
  if (all.length > FEW_EXACT) return { others, close: [] };
  const hitIds = new Set(all.map((i) => i.id));
  const exclude = new Set<number>();
  items.forEach((i, idx) => { if (hitIds.has(i.id)) exclude.add(idx); });
  // Every close title, then what he's following (Reading / Watching) first, closeness kept within each part.
  const ranked = closeTitleMatches(f.query, items.map((i) => i.title), exclude, Infinity).map((m) => items[m.index]);
  const following = (i: T) => statusMatches(i.status, 'active');
  const close = [...ranked.filter(following), ...ranked.filter((i) => !following(i))].slice(0, FUZZY_MAX_RESULTS);
  return { others, close };
}

/**
 * Why the wall is empty: `library` (he truly has no titles), `query` (his search
 * found nothing), `filter` (the category / status match nothing: offer Show all).
 */
export function wallEmptyReason(total: number, f: WallFilter): 'library' | 'query' | 'filter' {
  if (total === 0) return 'library';
  return f.query.trim() ? 'query' : 'filter';
}

export interface WallContext {
  /** Chapters / episodes out that he hasn't read or watched; null when unknown. */
  behindOf?: (item: WallItem) => number | null;
  now?: number;
}

const STATUS_SET: Record<Exclude<WallStatus, 'all'>, ReadonlySet<string>> = {
  active: new Set(['Reading', 'Watching']),
  planned: new Set(['Plan to Read', 'Plan to Watch']),
  completed: new Set(['Completed']),
  'on-hold': new Set(['On Hold']),
  dropped: new Set(['Dropped']),
};

export const statusMatches = (status: string, f: WallStatus): boolean =>
  f === 'all' || STATUS_SET[f].has(status);

/** Lower-case, accents off, anything that isn't a letter or digit becomes one space. */
export function foldTitle(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .normalize('NFC') // put Hangul syllables (split by NFKD) back together
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Every word of the query appears in the title (as a word start or anywhere inside). */
export function matchesQuery(folded: string, words: readonly string[]): boolean {
  for (const w of words) if (!folded.includes(w)) return false;
  return true;
}

const queryWords = (q: string): string[] => foldTitle(q).split(' ').filter(Boolean);

// Timestamps repeat across renders (the wall re-sorts on every +1): parse each string once.
const parsedAt = new Map<string, number>();
const ms = (s: string | null | undefined): number => {
  if (!s) return 0;
  let v = parsedAt.get(s);
  if (v === undefined) {
    v = Date.parse(s) || 0;
    if (parsedAt.size > 20_000) parsedAt.clear(); // bounded: a library is ~1,300 rows × a few stamps
    parsedAt.set(s, v);
  }
  return v;
};

/** When the title last changed for him: a new chapter out, or his own tap. */
/**
 * "Recently updated" = what HE did lately: last_activity_at (written only by his
 * own progress, part and status changes and the reader import's real chapter
 * changes), else when he added it. Never updated_at: bookkeeping (a cover move,
 * a link refresh, the update pass, a category move) bumps that on hundreds of
 * rows and would reorder his wall.
 */
export const updatedAt = (i: WallItem): number => ms(i.last_activity_at) || ms(i.created_at);

// One collator, not localeCompare with options: that builds a collator per comparison, and sorting
// 1,300 titles (many sharing an import timestamp) cost ~100 ms per +1 on a phone-speed CPU.
const titleCollator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const byTitle = (a: WallItem, b: WallItem) => titleCollator.compare(a.title, b.title) || a.id - b.id;
/** Sort by a number computed ONCE per item (Date.parse per comparison was the other hot spot), newest first, then title. */
function sortByDesc<T extends WallItem>(list: T[], key: (i: T) => number): T[] {
  const k = new Map<T, number>();
  for (const i of list) k.set(i, key(i));
  return list.sort((a, b) => k.get(b)! - k.get(a)! || byTitle(a, b));
}

/** Fold cache: titles don't change between keystrokes, so fold each once. */
const folded = new WeakMap<WallItem, string>();
const foldOf = (i: WallItem): string => {
  let f = folded.get(i);
  if (f === undefined) { f = foldTitle(i.title); folded.set(i, f); }
  return f;
};
const foldedAlso = new WeakMap<WallItem, string[]>();
/** His title, or any one name merged into it, holds every word (never words spread across two names). */
const matchesItem = (i: WallItem, words: readonly string[]): boolean => {
  if (matchesQuery(foldOf(i), words)) return true;
  if (!i.also_titles?.length) return false;
  let also = foldedAlso.get(i);
  if (also === undefined) { also = i.also_titles.map(foldTitle); foldedAlso.set(i, also); }
  return also.some((f) => matchesQuery(f, words));
};

export function wallView<T extends WallItem>(items: readonly T[], f: WallFilter, ctx: WallContext = {}): T[] {
  const cat = f.category === 'all' ? null : f.category.trim().toLowerCase();
  const words = queryWords(f.query);
  const out = items.filter((i) =>
    (!cat || i.type.trim().toLowerCase() === cat)
    && statusMatches(i.status, f.status)
    && (!words.length || matchesItem(i, words)));

  if (f.sort === 'title') return out.sort(byTitle);
  if (f.sort === 'added') return sortByDesc(out, (i) => ms(i.created_at));
  if (f.sort === 'behind') {
    const behind = new Map(out.map((i) => [i.id, ctx.behindOf?.(i) ?? null]));
    // Unknown sorts after zero: "most behind" is about what he knows is waiting.
    const key = (i: T) => behind.get(i.id) ?? -1;
    const up = new Map(out.map((i) => [i.id, updatedAt(i)]));
    return out.sort((a, b) => key(b) - key(a) || up.get(b.id)! - up.get(a.id)! || byTitle(a, b));
  }
  return sortByDesc<T>(out, updatedAt);
}

export const RECENT_STRIP_MAX = 12;
export const NEW_WINDOW_MS = 7 * 24 * 3600_000;

/**
 * new       he follows it (Reading / Watching) and new chapters / episodes are out
 * returned  he finished it and it came back (a new season, new chapters): "Start S4"
 * recent    he touched it lately
 */
export type StripReason = 'new' | 'returned' | 'recent';
export interface StripEntry<T> { item: T; reason: StripReason }

/** "Grew in the last week" for one title: what the poster's marker and the strip both read. */
export function wallSignal(i: WallItem, ctx: WallContext = {}): 'new' | 'returned' | null {
  const now = ctx.now ?? Date.now();
  if (ms(i.latest_changed_at) <= now - NEW_WINDOW_MS) return null;
  if ((ctx.behindOf?.(i) ?? 1) <= 0) return null;
  if (STATUS_SET.active.has(i.status)) return 'new';
  if (i.status === 'Completed') return 'returned';
  return null;
}

/**
 * The strip on top of the wall ("New for you"). First: what grew in the last
 * week that he follows or had finished (a returning show), newest first. Then
 * the titles he touched most recently. No title twice; parked and planned
 * titles only get in by his own recent activity. Empty when nothing is real:
 * the page then renders no row at all.
 */
export function recentStrip<T extends WallItem>(items: readonly T[], ctx: WallContext = {}, max = RECENT_STRIP_MAX): StripEntry<T>[] {
  const now = ctx.now ?? Date.now();
  const signal = new Map<number, 'new' | 'returned'>();
  for (const i of items) { const s = wallSignal(i, { ...ctx, now }); if (s) signal.set(i.id, s); }
  const fresh = items
    .filter((i) => signal.has(i.id))
    .sort((a, b) => ms(b.latest_changed_at) - ms(a.latest_changed_at) || byTitle(a, b))
    .slice(0, max);
  const seen = new Set(fresh.map((i) => i.id));
  const touched = items
    // "Touched" is his own activity only (never a bookkeeping write, never just being added long ago).
    .filter((i) => !seen.has(i.id) && ms(i.last_activity_at) > 0)
    .sort((a, b) => ms(b.last_activity_at) - ms(a.last_activity_at) || byTitle(a, b))
    .slice(0, Math.max(0, max - fresh.length));
  return [
    ...fresh.map((item) => ({ item, reason: signal.get(item.id)! })),
    ...touched.map((item) => ({ item, reason: 'recent' as const })),
  ];
}

export interface CategoryChip { name: string; count: number }

/**
 * The category chips: every defined category in picker order (built-ins that
 * hold a title, then all of his own, even empty), then any stray type a row
 * carries that nothing defines (so no title is unreachable).
 */
export function categoryChips(items: readonly WallItem[], custom: readonly string[] = [], selected?: string): CategoryChip[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const i of items) {
    const k = i.type.trim().toLowerCase();
    const c = counts.get(k);
    if (c) c.count += 1; else counts.set(k, { name: i.type.trim(), count: 1 });
  }
  const own = new Set(custom.map((n) => n.trim().toLowerCase()));
  // The chip he's on shows even with nothing in it yet (Novel opened from New category, before his first novel).
  const on = (selected ?? '').trim().toLowerCase();
  const out: CategoryChip[] = [];
  const used = new Set<string>();
  for (const name of typeNames()) {
    const k = name.toLowerCase();
    const n = counts.get(k)?.count ?? 0;
    if (n > 0 || own.has(k) || k === on) { out.push({ name, count: n }); used.add(k); }
  }
  for (const [k, c] of counts) if (!used.has(k)) out.push(c);
  return out;
}

// ---------------------------------------------------------------------------
// Item 5: the truth about one title's updates, in his words
// ---------------------------------------------------------------------------

/**
 * by-name    a novel / other category: added by name, nothing to check
 * unlinked   can't update until he links it (one tap opens the link flow)
 * dropped    linked, but Dropped titles aren't checked
 * one-shot   linked, nothing to count (a film)
 * checking   being checked right now (log-ahead, opened stale)
 * pending    linked, never checked yet
 * checked    last checked `at`
 */
export type UpdateTruthKind = 'by-name' | 'unlinked' | 'dropped' | 'one-shot' | 'checking' | 'pending' | 'checked';

export interface UpdateTruth {
  kind: UpdateTruthKind;
  /** One short line for the poster or the detail ("Checked 3 h ago"). */
  text: string;
  /** Show the "tap to link" action. */
  canLink: boolean;
  at?: number;
}

/** "just now", "12 min ago", "3 h ago", "yesterday", "9 d ago". */
export function agoText(at: number, now: number): string {
  const m = Math.max(0, Math.floor((now - at) / 60_000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  if (h < 48) return 'yesterday';
  return `${Math.floor(h / 24)} d ago`;
}

export function updateTruth(i: WallItem, ctx: { now?: number; checking?: ReadonlySet<number> } = {}): UpdateTruth {
  const now = ctx.now ?? Date.now();
  if (!isSearchable(i.type)) return { kind: 'by-name', text: 'Added by name · doesn’t update', canLink: false };
  if (i.link_status !== 'linked') return { kind: 'unlinked', text: 'Can’t update · tap to link', canLink: true };
  if (ctx.checking?.has(i.id)) return { kind: 'checking', text: 'Checking the source now', canLink: false };
  if (!isReadingType(i.type) && !isWatchingType(i.type)) return { kind: 'one-shot', text: 'Linked', canLink: false };
  // Linked for its cover and name; the sources give a novel no chapter counts, so he logs it by hand.
  if (familyOf(i.type) === 'novel') return { kind: 'one-shot', text: 'Linked · you log chapters by hand', canLink: false };
  if (i.status === 'Dropped') return { kind: 'dropped', text: 'Not checked while dropped', canLink: false };
  const at = ms(i.latest_checked_at);
  if (!at) return { kind: 'pending', text: 'Not checked yet', canLink: false };
  return { kind: 'checked', text: `Checked ${agoText(at, now)}`, canLink: false, at };
}

/**
 * What gave a comic its latest chapter: the weekly reader import (its number is
 * the higher one) or the source (the update pass). Null when neither is known,
 * and for anything not counted in chapters (pure).
 */
export function latestBy(i: { type: string; reader_latest_chapter?: number | null; last_known_latest_chapter?: number | null }): 'the import' | 'the source' | null {
  if (!isReadingType(i.type)) return null;
  const reader = i.reader_latest_chapter ?? null;
  const source = i.last_known_latest_chapter ?? null;
  if (reader != null && (source == null || reader > source)) return 'the import';
  return source != null ? 'the source' : null;
}

// ---------------------------------------------------------------------------
// Fast taps: nothing moves under his thumb
// ---------------------------------------------------------------------------

/**
 * While he's tapping, the wall keeps the order it had when he started (a +1
 * makes a title "recently updated", which would fly it to the top): titles in
 * the held order first, then anything new in the view's own order. The page
 * re-sorts on the next load or after a pause.
 */
export function holdOrder<T extends { id: number }>(view: readonly T[], held: readonly number[] | null): T[] {
  if (!held) return view as T[];
  const at = new Map(held.map((id, i) => [id, i]));
  const kept = view.filter((v) => at.has(v.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!);
  return [...kept, ...view.filter((v) => !at.has(v.id))];
}

/** A burst of taps on one title is ONE change: from where the burst started to where it is now (Undo undoes all of it). */
export function burstResult<R extends { before: unknown }>(first: R | null, latest: R): R {
  return first ? { ...latest, before: first.before } : latest;
}

/** How long after his last tap the wall may re-sort, and a burst's toast keeps growing. */
export const TAP_PAUSE_MS = 4000;
