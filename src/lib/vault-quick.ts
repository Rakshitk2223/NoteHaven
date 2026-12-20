// Vault's "Starred & recent" strip on the phone. Pure: no Supabase, no DOM.
//
// Order: starred files (newest change first), then the files he opened last on this
// device, then the newest uploads, without repeats, up to `max`.

import { differenceInCalendarDays } from 'date-fns';

export interface QuickFile {
  id: number;
  is_starred?: boolean | null;
  created_at?: string | null;
  updated_at?: string | null;
}

/** One file he opened on this device, newest first in the stored list. */
export interface RecentOpen { id: number; at: number }

export type QuickWhy = { kind: 'starred' } | { kind: 'opened'; at: number } | { kind: 'added'; at: number };

export interface QuickPick<T> { file: T; why: QuickWhy }

const time = (iso?: string | null) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : 0;
};

export function quickPicks<T extends QuickFile>(files: T[], recents: RecentOpen[], max = 6): QuickPick<T>[] {
  const byId = new Map(files.map(f => [f.id, f]));
  const out: QuickPick<T>[] = [];
  const seen = new Set<number>();
  const add = (file: T | undefined, why: QuickWhy) => {
    if (!file || seen.has(file.id) || out.length >= max) return;
    seen.add(file.id);
    out.push({ file, why });
  };
  files.filter(f => f.is_starred)
    .sort((a, b) => time(b.updated_at ?? b.created_at) - time(a.updated_at ?? a.created_at))
    .forEach(f => add(f, { kind: 'starred' }));
  [...recents].sort((a, b) => b.at - a.at).forEach(r => add(byId.get(r.id), { kind: 'opened', at: r.at }));
  [...files].sort((a, b) => time(b.created_at) - time(a.created_at))
    .forEach(f => add(f, { kind: 'added', at: time(f.created_at) }));
  return out;
}

/** "Today", "Yesterday", "3 days ago", then a short date; by calendar day on this device. */
export function dayLabel(at: number, now: number = Date.now()): string {
  const d = differenceInCalendarDays(now, at);
  if (d <= 0) return 'Today';
  if (d === 1) return 'Yesterday';
  if (d < 7) return `${d} days ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** The line under a tile: "Starred", "Opened today", "Added 3 days ago". */
export function whyLabel(why: QuickWhy, now: number = Date.now()): string {
  if (why.kind === 'starred') return 'Starred';
  const day = dayLabel(why.at, now);
  const word = day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : day;
  return `${why.kind === 'opened' ? 'Opened' : 'Added'} ${word}`;
}

/** Keep the newest opens, one per file. */
export function pushRecent(list: RecentOpen[], id: number, at: number, keep = 12): RecentOpen[] {
  return [{ id, at }, ...list.filter(r => r.id !== id)].slice(0, keep);
}

/** Parse the stored list defensively: anything malformed is dropped. */
export function parseRecents(raw: unknown): RecentOpen[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((r): r is RecentOpen =>
    !!r && typeof r === 'object' && Number.isInteger((r as RecentOpen).id) && Number.isFinite((r as RecentOpen).at));
}
