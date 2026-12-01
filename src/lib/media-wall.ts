// The poster wall's list logic (PURE: no Supabase, no React; Vitest-covered).
//
// The whole library is in memory (1,255 titles is small), so filter, search and
// sort run on every keystroke, on the phone, without a request:
//   wallView(items, filter, ctx)   category → status → search → sort
//   recentStrip(items, ctx)        the strip on top: new chapters first, then what he touched
//   categoryChips(items)           every category with a title, plus his own empty ones
//   foldTitle / matchesQuery       the search: every word he typed, in any order, accents ignored
//
// "N behind" needs source meta the page holds, so it comes in through ctx.

import { typeNames } from '@/lib/media-types';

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
}

export type WallStatus = 'all' | 'active' | 'planned' | 'completed' | 'on-hold' | 'dropped';
export type WallSort = 'updated' | 'behind' | 'added' | 'title';

export const WALL_STATUSES: ReadonlyArray<{ id: WallStatus; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'In progress' },
  { id: 'planned', label: 'Planned' },
  { id: 'completed', label: 'Completed' },
  { id: 'on-hold', label: 'On hold' },
  { id: 'dropped', label: 'Dropped' },
];

export const WALL_SORTS: ReadonlyArray<{ id: WallSort; label: string }> = [
  { id: 'updated', label: 'Recently updated' },
  { id: 'behind', label: 'Most behind' },
  { id: 'added', label: 'Recently added' },
  { id: 'title', label: 'Title A–Z' },
];

export interface WallFilter {
  query: string;
  /** A category name, or 'all'. */
  category: string;
  status: WallStatus;
  sort: WallSort;
}

export const DEFAULT_WALL_FILTER: WallFilter = { query: '', category: 'all', status: 'all', sort: 'updated' };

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

const ms = (s: string | null | undefined): number => (s ? Date.parse(s) || 0 : 0);

/** When the title last changed for him: a new chapter out, or his own tap. */
export const updatedAt = (i: WallItem): number =>
  Math.max(ms(i.latest_changed_at), ms(i.last_activity_at), ms(i.updated_at), ms(i.created_at));

const byTitle = (a: WallItem, b: WallItem) =>
  a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }) || a.id - b.id;

/** Fold cache: titles don't change between keystrokes, so fold each once. */
const folded = new WeakMap<WallItem, string>();
const foldOf = (i: WallItem): string => {
  let f = folded.get(i);
  if (f === undefined) { f = foldTitle(i.title); folded.set(i, f); }
  return f;
};

export function wallView<T extends WallItem>(items: readonly T[], f: WallFilter, ctx: WallContext = {}): T[] {
  const cat = f.category === 'all' ? null : f.category.trim().toLowerCase();
  const words = queryWords(f.query);
  const out = items.filter((i) =>
    (!cat || i.type.trim().toLowerCase() === cat)
    && statusMatches(i.status, f.status)
    && (!words.length || matchesQuery(foldOf(i), words)));

  if (f.sort === 'title') return out.sort(byTitle);
  if (f.sort === 'added') return out.sort((a, b) => ms(b.created_at) - ms(a.created_at) || byTitle(a, b));
  if (f.sort === 'behind') {
    const behind = new Map(out.map((i) => [i.id, ctx.behindOf?.(i) ?? null]));
    // Unknown sorts after zero: "most behind" is about what he knows is waiting.
    const key = (i: T) => behind.get(i.id) ?? -1;
    return out.sort((a, b) => key(b) - key(a) || updatedAt(b) - updatedAt(a) || byTitle(a, b));
  }
  return out.sort((a, b) => updatedAt(b) - updatedAt(a) || byTitle(a, b));
}

export const RECENT_STRIP_MAX = 12;
export const NEW_WINDOW_MS = 7 * 24 * 3600_000;

export interface StripEntry<T> { item: T; reason: 'new' | 'recent' }

/**
 * The strip on top of the wall. First: titles he follows (Reading / Watching)
 * whose latest grew in the last week and that he's behind on, newest first.
 * Then the titles he touched most recently. No title twice; parked and planned
 * titles only get in by his own recent activity.
 */
export function recentStrip<T extends WallItem>(items: readonly T[], ctx: WallContext = {}, max = RECENT_STRIP_MAX): StripEntry<T>[] {
  const now = ctx.now ?? Date.now();
  const fresh = items
    .filter((i) => STATUS_SET.active.has(i.status)
      && ms(i.latest_changed_at) > now - NEW_WINDOW_MS
      && (ctx.behindOf?.(i) ?? 1) > 0)
    .sort((a, b) => ms(b.latest_changed_at) - ms(a.latest_changed_at) || byTitle(a, b))
    .slice(0, max);
  const seen = new Set(fresh.map((i) => i.id));
  const touched = items
    .filter((i) => !seen.has(i.id) && ms(i.last_activity_at ?? i.updated_at) > 0)
    .sort((a, b) => ms(b.last_activity_at ?? b.updated_at) - ms(a.last_activity_at ?? a.updated_at) || byTitle(a, b))
    .slice(0, Math.max(0, max - fresh.length));
  return [
    ...fresh.map((item) => ({ item, reason: 'new' as const })),
    ...touched.map((item) => ({ item, reason: 'recent' as const })),
  ];
}

export interface CategoryChip { name: string; count: number }

/**
 * The category chips: every defined category in picker order (built-ins that
 * hold a title, then all of his own, even empty), then any stray type a row
 * carries that nothing defines (so no title is unreachable).
 */
export function categoryChips(items: readonly WallItem[], custom: readonly string[] = []): CategoryChip[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const i of items) {
    const k = i.type.trim().toLowerCase();
    const c = counts.get(k);
    if (c) c.count += 1; else counts.set(k, { name: i.type.trim(), count: 1 });
  }
  const own = new Set(custom.map((n) => n.trim().toLowerCase()));
  const out: CategoryChip[] = [];
  const used = new Set<string>();
  for (const name of typeNames()) {
    const k = name.toLowerCase();
    const n = counts.get(k)?.count ?? 0;
    if (n > 0 || own.has(k)) { out.push({ name, count: n }); used.add(k); }
  }
  for (const [k, c] of counts) if (!used.has(k)) out.push(c);
  return out;
}
