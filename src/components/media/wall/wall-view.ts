// Poster wall display logic (PURE: no Supabase, no React; Vitest-covered).
//
// The page is for UPDATING, not reading (his correction on the approved frames):
// every primary action logs progress through casProgressWrite. Nothing here
// blocks logging ahead of the source (CLAUDE.md #24, never-block).
//
//   posterLabel(item)   "Ch 134 · 2 new", "S4 · E20 · E21 out", "Completed · S4 out"
//   heroActions(item)   "+1 · Ch 135" and "Caught up · 136", or "Start S4" on a returning show
//   barPercent(item)    the thin progress bar under a poster (null: no bar)

import type { ProgressPosition } from '@/lib/media-progress';
import { behindCount, latestOf, numLabel } from '@/components/media/progress-view';
import { type MediaItem, isReadable, isWatchable } from '@/components/media/types';

export interface PosterLabel {
  /** Where he is: "Ch 134", "S4 · E20", "Completed". */
  main: string;
  /** What's waiting, in the accent colour: "2 new", "E21 out", "S4 out". */
  extra: string | null;
}

/** A watch title whose latest aired season is past the one he's on (a new season). */
export function newSeasonOf(item: MediaItem): number | null {
  if (!isWatchable(item)) return null;
  const latest = item.last_known_latest_season;
  const mine = item.current_season || 1;
  return latest != null && latest > mine ? latest : null;
}

export function posterLabel(item: MediaItem): PosterLabel {
  const season = newSeasonOf(item);
  if (item.status === 'Completed') {
    return { main: 'Completed', extra: season ? `S${season} out` : extraFor(item) };
  }
  const main = numLabel(item);
  if (season) return { main: main || 'Not started', extra: `S${season} out` };
  return { main, extra: extraFor(item) };
}

function extraFor(item: MediaItem): string | null {
  const behind = behindCount(item, null);
  if (behind == null || behind <= 0) return null;
  if (isReadable(item)) return `${behind} new`;
  const latest = latestOf(item, null);
  return behind === 1 && latest != null ? `E${latest} out` : `${behind} new`;
}

export interface HeroActions {
  /** "+1 · Ch 135" / "+1 · E21": the one-tap log. Null for a film. */
  plus: { label: string } | null;
  /** "Caught up · 136": set him to the stored latest in one tap. Null when he's there or it's unknown. */
  caughtUp: { label: string; patch: Partial<ProgressPosition> } | null;
  /** "Start S4": a Completed (or caught-up) show with a new season. Replaces +1. */
  startSeason: { label: string; patch: Partial<ProgressPosition> } | null;
}

export function heroActions(item: MediaItem): HeroActions {
  const season = newSeasonOf(item);
  // Only a finished show, or one he's finished a season of (S3 · E0), jumps to the new season;
  // mid-season he keeps +1 (the new season doesn't make him skip).
  if (season && (item.status === 'Completed' || (item.current_episode ?? 0) === 0)) {
    return { plus: null, caughtUp: null, startSeason: { label: `Start S${season}`, patch: { current_season: season, current_episode: 1 } } };
  }
  if (isReadable(item)) {
    const next = (item.current_chapter ?? 0) + 1;
    const latest = latestOf(item, null);
    const caughtUp = latest != null && latest > next
      ? { label: `Caught up · ${latest}`, patch: { current_chapter: latest } }
      : null;
    return { plus: { label: `+1 · Ch ${next}` }, caughtUp, startSeason: null };
  }
  if (isWatchable(item)) {
    const next = (item.current_episode ?? 0) + 1;
    const latest = latestOf(item, null);
    const caughtUp = latest != null && latest > next
      ? { label: `Caught up · E${latest}`, patch: { current_episode: latest } }
      : null;
    return { plus: { label: `+1 · E${next}` }, caughtUp, startSeason: null };
  }
  return { plus: null, caughtUp: null, startSeason: null };
}

/** How far along, 0–100, against the latest known; null when there's no honest bar. */
export function barPercent(item: MediaItem): number | null {
  if (!isReadable(item) && !isWatchable(item)) return null;
  const latest = latestOf(item, null);
  const at = isReadable(item) ? item.current_chapter ?? 0 : item.current_episode ?? 0;
  if (latest == null || latest <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((at / latest) * 100)));
}
