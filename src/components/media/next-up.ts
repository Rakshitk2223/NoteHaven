// "Next up": the ONE title the Media hero and the Dashboard's Media door both lead
// with, so the two can never disagree (pure; no Supabase import).
//
// The pick: the first title in the strip that grew this week (new chapters for
// something he follows, or a finished show that came back), newest first; when
// nothing grew, the title he touched last that he's still following and can step.
// A link the wall judged probably wrong is never next up.
import { recentStrip, RECENT_STRIP_MAX, statusMatches, wallSignal, type StripEntry } from '@/lib/media-wall';
import type { ProgressPosition } from '@/lib/media-progress';
import { behindCount } from './progress-view';
import { progressFieldOf, type MediaItem } from './types';
import { heroActions } from './wall/wall-view';

export interface NextUp<T extends MediaItem> {
  /** The title to lead with, or null when nothing is real. */
  hero: StripEntry<T> | null;
  /** The wall's strip (hero included): what grew this week, then what he touched. */
  strip: StripEntry<T>[];
}

const following = (i: MediaItem) => statusMatches(i.status, 'active') && !!progressFieldOf(i);

/** The one "next up" rule. `suspects`: titles whose link is probably wrong (left out). */
export function nextUp<T extends MediaItem>(items: readonly T[], suspects: ReadonlySet<number> = new Set(), max = RECENT_STRIP_MAX): NextUp<T> {
  const strip = recentStrip(items.filter((i) => !suspects.has(i.id)), { behindOf: (i) => behindCount(i as MediaItem, null) }, max);
  const hero = strip.find((x) => x.reason !== 'recent') ?? strip.find((x) => following(x.item)) ?? null;
  return { hero, strip };
}

/**
 * "N new this week": every title that grew in the last 7 days and that he follows (or had
 * finished), minus probably-wrong links. The one count the tray, the rail and the Dashboard
 * door all show; never a list's cap (pure).
 */
export function newThisWeek(items: readonly MediaItem[], suspects: ReadonlySet<number> = new Set()): number {
  const ctx = { behindOf: (i: MediaItem) => behindCount(i, null) };
  return items.filter((i) => !suspects.has(i.id) && wallSignal(i, ctx) != null).length;
}

/** How many titles Up next lists ("See all"). */
export const UP_NEXT_MAX = 20;

/** The one button an Up next row carries: +1, or Start S<n> on a show that came back. */
export type UpNextAction = { kind: 'plus'; label: string } | { kind: 'start'; label: string; patch: Partial<ProgressPosition> };

export function upNextAction(item: MediaItem): UpNextAction | null {
  const a = heroActions(item);
  if (a.startSeason) return { kind: 'start', label: a.startSeason.label, patch: a.startSeason.patch };
  return a.plus ? { kind: 'plus', label: a.plus.label } : null;
}

export interface UpNextList<T extends MediaItem> {
  entries: StripEntry<T>[];
  /** "N new this week" (newThisWeek over his whole list, the hero included, as the door counts). */
  withNew: number;
}

/**
 * Pick A's Up next (the tray on a phone / iPad, the rail on a laptop): the same rule as
 * next-up (what grew this week first, newest first), then every title he is still
 * Reading / Watching by when he last read it, linked or not. Only rows with a +1 or a
 * Start S<n>; never the hero's title (`skip`), so no +1 shows twice (pure).
 */
export function upNext<T extends MediaItem>(items: readonly T[], suspects: ReadonlySet<number> = new Set(), skip: number | null = null, max = UP_NEXT_MAX): UpNextList<T> {
  const pool = items.filter((i) => i.id !== skip && !suspects.has(i.id) && (following(i) || i.status === 'Completed'));
  const strip = recentStrip(pool, { behindOf: (i) => behindCount(i as MediaItem, null) }, pool.length);
  const all = strip.filter((x) => (x.reason !== 'recent' || following(x.item)) && upNextAction(x.item));
  return { entries: all.slice(0, max), withNew: newThisWeek(items, suspects) };
}
