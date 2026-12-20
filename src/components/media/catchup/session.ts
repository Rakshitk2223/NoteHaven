// Catch up's rules, pure (no Supabase import): which titles it walks through, what
// +5 does, and how the session's writes add up for the Done screen.

import type { ProgressPosition } from '@/lib/media-progress';
import { latestOf } from '@/components/media/progress-view';
import { isReadable, isWatchable, type MediaItem } from '@/components/media/types';
import { upNextAction } from '@/components/media/next-up';

/** The titles Catch up walks: Up next's order, only those with a +1 or a Start S<n>. */
export function catchUpQueue<T extends MediaItem>(items: readonly T[]): T[] {
  return items.filter((i) => upNextAction(i) != null);
}

/**
 * "+5": five more, never past the latest when it's known (three new → up to the latest).
 * Null when there's nothing to add (a film, a show that came back: that's Start S<n>).
 */
export function plusFive(item: MediaItem): Partial<ProgressPosition> | null {
  if (upNextAction(item)?.kind === 'start') return null;
  const latest = latestOf(item, null);
  const cap = (n: number) => (latest != null ? Math.min(n, latest) : n);
  if (isReadable(item)) {
    const now = item.current_chapter ?? 0;
    const to = cap(now + 5);
    return to > now ? { current_chapter: to } : null;
  }
  if (isWatchable(item)) {
    const now = item.current_episode ?? 0;
    const to = cap(now + 5);
    return to > now ? { current_episode: to } : null;
  }
  return null;
}

/** One title's change across the session, first position to last. */
export interface TitleChange {
  before: ProgressPosition;
  after: ProgressPosition;
}

/** Chapters or episodes a change logged (a new season counts its episodes from 1). */
export function unitsOf(c: TitleChange): { chapters: number; episodes: number } {
  const ch = Math.max(0, (c.after.current_chapter ?? 0) - (c.before.current_chapter ?? 0));
  const sameSeason = (c.after.current_season ?? 1) === (c.before.current_season ?? 1);
  const ep = sameSeason
    ? Math.max(0, (c.after.current_episode ?? 0) - (c.before.current_episode ?? 0))
    : Math.max(0, c.after.current_episode ?? 0);
  return { chapters: ch, episodes: ep };
}

export interface SessionTotals { chapters: number; episodes: number; titles: number }

export function sessionTotals(changes: readonly TitleChange[]): SessionTotals {
  let chapters = 0, episodes = 0, titles = 0;
  for (const c of changes) {
    const u = unitsOf(c);
    if (u.chapters + u.episodes > 0) titles++;
    chapters += u.chapters;
    episodes += u.episodes;
  }
  return { chapters, episodes, titles };
}

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

/** "37 chapters across 12 titles" / "37 chapters and 4 episodes across 13 titles" / "Nothing logged". */
export function doneLine(t: SessionTotals): string {
  const parts = [t.chapters ? plural(t.chapters, 'chapter') : null, t.episodes ? plural(t.episodes, 'episode') : null].filter(Boolean);
  if (!parts.length) return 'Nothing logged';
  return `${parts.join(' and ')} across ${plural(t.titles, 'title')}`;
}

/** What "Undo all" says: the units it takes back (or the titles, when only seasons moved). */
export function undoCount(t: SessionTotals): number {
  return t.chapters + t.episodes || t.titles;
}
