// Poster wall display logic (PURE: no Supabase, no React; Vitest-covered).
//
// The page is for UPDATING, not reading (his correction on the approved frames):
// every primary action logs progress through casProgressWrite. Nothing here
// blocks logging ahead of the source (CLAUDE.md #24, never-block).
//
//   cardLine(item)      the card's status line: "Ch 134 · 148 new", "Not started", "Finished", "Paused · Ch 40"
//   posterLabel(item)   "Ch 134 · 2 new", "S4 · E20 · E21 out", "Completed · S4 out"
//   heroActions(item)   "+1 · Ch 135" and "Caught up · 136", or "Start S4" on a returning show

import type { ProgressPosition } from '@/lib/media-progress';
import { behindCount, latestOf, numLabel } from '@/components/media/progress-view';
import { type MediaItem, isReadable, isWatchable } from '@/components/media/types';
import { kindOf } from '@/lib/media-types';

/** A film (any one-shot category) not marked watched yet: its one action is "Watched" (sets Completed, Undo). */
export const canMarkWatched = (item: Pick<MediaItem, 'type' | 'status'>): boolean =>
  kindOf(item.type) === 'one-shot' && item.status !== 'Completed' && item.status !== 'Dropped';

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

const PLAN_TO = new Set(['Plan to Watch', 'Plan to Read']);
export const isPlanTo = (status: string | null | undefined): boolean => PLAN_TO.has(status ?? '');

/** With nothing logged, the label follows his status; only a Plan-to title reads "Not started". */
function statusWord(status: string | null | undefined): string {
  if (isPlanTo(status)) return 'Not started';
  if (status === 'Completed') return 'Completed';
  if (status === 'On Hold') return 'On hold';
  if (status === 'Dropped') return 'Dropped';
  return ''; // Watching / Reading with nothing logged: no progress text at all
}

type ProgressFields = Pick<MediaItem, 'type' | 'status' | 'current_season' | 'current_episode' | 'current_chapter'>;

/**
 * Where he is, never more than his data says (pure). Many entries were kept the
 * sticky-note way: a season with no episode, or nothing on a finished show.
 *   chapter / episode logged     → "Ch 134", "S4 · E20", "E5"
 *   a season, no episode         → "Season 6" (Plan-to: "Season 6 · not started")
 *   nothing logged               → his status: Completed / On hold / Dropped / "" (Watching, Reading);
 *                                  only a Plan-to title reads "Not started"
 */
export function progressText(i: ProgressFields): string {
  if (isReadable(i)) return (i.current_chapter ?? 0) > 0 ? `Ch ${i.current_chapter}` : statusWord(i.status);
  if (isWatchable(i)) {
    const ep = i.current_episode ?? 0;
    const season = i.current_season ?? null;
    if (ep > 0) return season && season > 1 ? `S${season} · E${ep}` : `E${ep}`;
    if (season != null && season >= 1) return isPlanTo(i.status) ? (season > 1 ? `Season ${season} · not started` : 'Not started') : `Season ${season}`;
    return statusWord(i.status);
  }
  return statusWord(i.status);
}

export function posterLabel(item: MediaItem): PosterLabel {
  const season = newSeasonOf(item);
  if (item.status === 'Completed') {
    return { main: 'Completed', extra: season ? `S${season} out` : extraFor(item) };
  }
  const main = progressText(item);
  // "Not started" only for a Plan-to title: a Watching one with nothing logged makes no claim.
  if (season) return { main: main || (isPlanTo(item.status) ? 'Not started' : ''), extra: `S${season} out` };
  return { main, extra: extraFor(item) };
}

function extraFor(item: MediaItem): string | null {
  // A title he hasn't started has nothing "new": every chapter is ahead of him.
  if (isPlanTo(item.status)) return null;
  const behind = behindCount(item, null);
  if (behind == null || behind <= 0) return null;
  if (isReadable(item)) return `${behind} new`;
  const latest = latestOf(item, null);
  return behind === 1 && latest != null ? `E${latest} out` : `${behind} new`;
}

/** His status in the rules panel's words (#9): the stored value stays, only the name he sees changes. */
export function statusName(status: string | null | undefined): string {
  if (isPlanTo(status)) return 'Not started';
  if (status === 'Completed') return 'Finished';
  if (status === 'On Hold') return 'Paused';
  return status || 'No status';
}

/**
 * The card's one status line (pick A, rules panel #9): one name per state, everywhere.
 *   Reading / Watching  → where he is ("Ch 134", "S4 · E20"), else "Reading" / "Watching";
 *                         then "148 new" or "S5 out" (the only place "new" appears), or
 *                         "Caught up" at the newest the source knows
 *   Plan to …           → "Not started" (never "new")
 *   Completed           → "Finished" (a show that came back adds "S5 out", a comic "14 more out")
 *   On Hold / Dropped   → "Paused" / "Dropped", with where he stopped
 * `extra` is drawn plain semibold, never in a colour (pure).
 */
export function cardLine(item: MediaItem): PosterLabel {
  const season = newSeasonOf(item);
  if (isPlanTo(item.status)) return { main: 'Not started', extra: null };
  if (item.status === 'Completed') {
    // Finished, then the source went on: say what's out, never "new" (that word is for what he follows).
    const more = season ? null : behindCount(item, null);
    return { main: 'Finished', extra: season ? `S${season} out` : more != null && more > 0 ? `${more} more out` : null };
  }
  const pos = progressText({ ...item, status: 'Watching' }); // "" when nothing is logged
  if (item.status === 'On Hold' || item.status === 'Dropped') {
    const word = item.status === 'On Hold' ? 'Paused' : 'Dropped';
    return { main: pos ? `${word} · ${pos}` : word, extra: null };
  }
  const main = pos || (isReadable(item) ? 'Reading' : 'Watching');
  if (season) return { main, extra: `S${season} out` };
  const behind = behindCount(item, null);
  if (behind != null && behind > 0) return { main, extra: `${behind} new` };
  if (behind === 0 && pos) return { main: `${main} · Caught up`, extra: null };
  return { main, extra: null };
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
  // "Start S<n>" is only ever the NEXT season after the one he finished (a Completed show that came
  // back), never the latest: S3 done with S5 out starts S4. With nothing logged (S1 · E0) or at the
  // start of a season (S3 · E0) he gets "+1 · E1", never a jump past seasons he hasn't watched.
  const next = (item.current_season || 1) + 1;
  if (item.status === 'Completed' && newSeasonOf(item) && (item.last_known_latest_season ?? 0) >= next) {
    return { plus: null, caughtUp: null, startSeason: { label: `Start S${next}`, patch: { current_season: next, current_episode: 1 } } };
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

/**
 * What a title that grew is called: a show's "New season", a comic's
 * "N new chapters" (a comic never says "season") (pure).
 */
export function growthLabel(item: MediaItem): string {
  if (isWatchable(item) && newSeasonOf(item)) return 'New season';
  const n = behindCount(item, null);
  if (isReadable(item)) return n && n > 0 ? `${n} new chapter${n === 1 ? '' : 's'}` : 'New chapters';
  return n && n > 0 ? `${n} new episode${n === 1 ? '' : 's'}` : 'New episodes';
}

/**
 * The buttons under (or over) a poster:
 *   wall: − / +1 for what he follows; NOTHING on a Completed title (it's done).
 *   row ("New for you") / hero: a Completed show that came back → "Start S4";
 *   a Completed comic that grew → "+1 · Ch N"; otherwise − / +1 (pure).
 */
export type PosterControls = { kind: 'steps' } | { kind: 'start'; label: string } | { kind: 'plus'; label: string } | { kind: 'watched' } | null;
export function posterControls(item: MediaItem, where: 'wall' | 'row'): PosterControls {
  // A film: one button, "Watched"; nothing once it's watched. Never a stepper.
  if (kindOf(item.type) === 'one-shot') return canMarkWatched(item) ? { kind: 'watched' } : null;
  const a = heroActions(item);
  if (!a.plus && !a.startSeason) return null;
  if (item.status === 'Completed') {
    if (where === 'wall') return null;
    if (a.startSeason) return { kind: 'start', label: a.startSeason.label };
    return a.plus ? { kind: 'plus', label: a.plus.label } : null;
  }
  if (a.startSeason) return { kind: 'start', label: a.startSeason.label };
  return { kind: 'steps' };
}

/**
 * D1 (2026-12-19): logging forward on a Completed title that has something new
 * means he's following it again: the status he goes back to, or null (pure).
 * A +1 when new chapters / episodes are out, or Start S<n> on a show that came back.
 */
export function reopenStatus(item: MediaItem): 'Reading' | 'Watching' | null {
  if (item.status !== 'Completed') return null;
  const grew = (behindCount(item, null) ?? 0) > 0 || newSeasonOf(item) != null;
  if (!grew) return null;
  return isReadable(item) ? 'Reading' : isWatchable(item) ? 'Watching' : null;
}

/**
 * His chapter is so far past what the linked source lists (73 against 13) that
 * the link is more likely the wrong work than the source lagging: say so, and
 * offer to change the link (pure). Only for a linked comic with a known latest.
 */
export function suspectLink(item: MediaItem): boolean {
  if (!isReadable(item) || item.link_status !== 'linked') return false;
  const latest = item.last_known_latest_chapter;
  const at = item.current_chapter ?? 0;
  return latest != null && latest > 0 && at - latest >= 20 && at > latest * 2;
}

/**
 * One side of a History row ("Ch 12", "S2 · E7", "Season 2"), by progressText's
 * rule: never "E0" or "Ch 0". Episode 0 of season 2+ is "Season 2"; nothing at
 * all is "Not started" (pure).
 */
export function logValueText(field: string, value: number | null, season: number | null): string {
  if (field === 'current_season') return `Season ${value ?? 1}`;
  const v = value ?? 0;
  if (field === 'current_chapter') return v > 0 ? `Ch ${v}` : 'Not started';
  if (v > 0) return season && season > 1 ? `S${season} · E${v}` : `E${v}`;
  return season && season > 1 ? `Season ${season}` : 'Not started';
}

/**
 * A toast's move line: "Ch 12 → Ch 13"; from nothing it is just "Ch 5", or "Set to Ch 5" when
 * he typed the place (never "Nothing logged → Ch 5") (pure).
 */
export function moveLine(from: string, to: string, set = false): string {
  if (from === 'Nothing logged' || from === 'Not started') return set ? `Set to ${to}` : to;
  return `${from} → ${to}`;
}

/**
 * A position in a toast ("Ch 12 → Ch 13", "S2 · E4 → S2 · E5"), by the same rule
 * as progressText: never "E0", and never more than the data says (pure).
 */
export function positionText(
  field: 'current_chapter' | 'current_episode' | 'current_season',
  p: { current_season: number | null; current_episode: number | null; current_chapter: number | null },
  showSeason: boolean,
  status?: string | null,
): string {
  if (field === 'current_season') return `Season ${p.current_season ?? 1}`;
  const type = field === 'current_chapter' ? 'Manga' : 'Series';
  const text = progressText({ type, status: status ?? 'Watching', ...p } as ProgressFields);
  if (field === 'current_episode' && showSeason && (p.current_episode ?? 0) > 0 && (p.current_season ?? 1) <= 1) return `S${p.current_season ?? 1} · E${p.current_episode}`;
  // Season 1 with no episode is nothing logged yet, as Ch 0 is: the toast reads "E2", not "Season 1 → E2".
  if (field === 'current_episode' && (p.current_episode ?? 0) === 0 && (p.current_season ?? 1) <= 1 && text === 'Season 1') return 'Nothing logged';
  return text || 'Nothing logged';
}

/**
 * What a category move does to his numbers, said BEFORE he confirms (pure). The
 * numbers are never dropped: each lives in its own column (chapter; season +
 * episode) and stays there; only what the counter shows changes. Null when the
 * count type doesn't change.
 */
export function categoryMoveNote(item: Pick<MediaItem, 'type' | 'current_chapter' | 'current_season' | 'current_episode'>, to: string): string | null {
  const from = kindOf(item.type), next = kindOf(to);
  if (from === next) return null;
  const ch = item.current_chapter ?? 0, ep = item.current_episode ?? 0, s = item.current_season ?? 1;
  const mine = from === 'chapters' ? (ch > 0 ? `chapter ${ch}` : null) : from === 'episodes' ? (ep > 0 ? `S${s} · E${ep}` : null) : null;
  const shows = next === 'chapters' ? `chapters${ch > 0 ? ` (Ch ${ch})` : ''}` : next === 'episodes' ? `seasons and episodes${ep > 0 ? ` (S${s} · E${ep})` : ''}` : 'watched / not watched';
  const kept = mine ? `Your ${mine} is kept, not shown there; moving back shows it again.` : 'Nothing logged is lost.';
  return `${to} counts ${shows}. ${kept}`;
}
