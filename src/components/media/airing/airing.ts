/**
 * The airing countdown (pure; no Supabase import). Picked 2026-12-20 (Figma "Media · B airing",
 * B1 + S): a Watching title that's airing says when its next episode comes, on the card's one
 * status line ("S4 · E21 · E22 Fri") and in the title sheet ("Next: E22 · Fri 18:30 · in 3 days").
 *
 * The date is what NoteHaven already stores: media_source_meta.next_airing, written by the update
 * pass (AniList nextAiringEpisode, TMDB next_episode_to_air, TVmaze) at most every 6 h for linked
 * Watching titles. A show with a structure link takes its airing from that show.
 * airs_at is ISO with a time (AniList, TVmaze airstamp) or a bare YYYY-MM-DD (TMDB): a bare date
 * never shows a time. Once it's past, nothing shows (never "yesterday"): "1 new" takes over
 * when the next check finds it.
 */
import { dateToYMD, parseYMD } from '@/lib/date-utils';
import type { PosterLabel } from '@/components/media/wall/wall-view';

export interface NextAiring { episode: number; season?: number | null; airs_at: string }
export type AiringMap = ReadonlyMap<string, NextAiring>;

export interface AiringItem {
  status: string;
  link_status?: string | null;
  source?: string | null;
  source_id?: string | null;
  structure_source?: string | null;
  structure_id?: string | null;
  current_season?: number | null;
  current_episode?: number | null;
}

export interface Airing {
  episode: number;
  season: number | null;
  /**
   * The episode in HIS numbering: "E22" (his next one) or "S5 E1" (his next season's first).
   * Null when the source counts differently (it says S1 E54, he's on S2 E22; it says E172, he's
   * on E86): then the line says only when ("Next Sat"), never a number that isn't his.
   */
  label: string | null;
  /** ms since epoch: the exact time, or local midnight of a bare date. */
  at: number;
  /** false for a bare date: no time is shown. */
  timed: boolean;
}

const HOUR = 3_600_000;
const BARE = /^\d{4}-\d{2}-\d{2}$/;

/** Only Watching titles with a link can have a countdown. */
export const airingEligible = (i: AiringItem): boolean =>
  i.status === 'Watching' && i.link_status === 'linked' && !!i.source && !!i.source_id;

/** The media_source_meta rows to look in: the structure show first, then the title's own link. */
export function airingKeys(i: AiringItem): string[] {
  if (!airingEligible(i)) return [];
  const own = `${i.source}:${i.source_id}`;
  return i.structure_source && i.structure_id ? [`${i.structure_source}:${i.structure_id}`, own] : [own];
}

/** The next episode still to come, or null (not eligible, nothing stored, or already aired). */
export function airingOf(i: AiringItem, map: AiringMap, now: number): Airing | null {
  for (const k of airingKeys(i)) {
    const n = map.get(k);
    if (!n || !Number.isInteger(n.episode) || n.episode < 1 || typeof n.airs_at !== 'string') continue;
    const season = n.season ?? null;
    const label = hisLabel(i, n.episode, season);
    if (BARE.test(n.airs_at)) {
      // A bare date airs some time that day: it's past only once the day is over.
      if (n.airs_at < dateToYMD(new Date(now))) return null;
      return { episode: n.episode, season, label, at: parseYMD(n.airs_at).getTime(), timed: false };
    }
    const at = Date.parse(n.airs_at);
    if (!Number.isFinite(at)) continue;
    if (at <= now) return null;
    return { episode: n.episode, season, label, at, timed: true };
  }
  return null;
}

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', o);
const weekday = (t: number) => fmt({ weekday: 'short' }).format(t);
const clock = (t: number) => fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t);
const dayMonth = (t: number) => fmt({ day: 'numeric', month: 'short' }).format(t);

/** Whole calendar days from today (local), 0 = today. */
function daysAway(at: number, now: number): number {
  const a = parseYMD(dateToYMD(new Date(at))).getTime();
  const b = parseYMD(dateToYMD(new Date(now))).getTime();
  return Math.round((a - b) / 86_400_000);
}

/** The source's next episode in his numbering, or null when the two don't line up. */
function hisLabel(i: AiringItem, episode: number, season: number | null): string | null {
  const hisSeason = i.current_season || 1;
  const hisEp = i.current_episode ?? 0;
  if (season == null || season === hisSeason) return episode === hisEp + 1 ? `E${episode}` : null;
  return season === hisSeason + 1 && episode === 1 ? `S${season} E1` : null;
}

/** "When" in a few characters: 18:30 later today, Mon 07:30 tomorrow within 24 h, else today / Fri (this week) / 2 Jan. */
function whenShort(a: Airing, now: number): string {
  const d = daysAway(a.at, now);
  // A bare clock is today's; tomorrow's names its day, so 07:30 never reads as this morning.
  if (a.timed && a.at - now < 24 * HOUR) return d <= 0 ? clock(a.at) : `${weekday(a.at)} ${clock(a.at)}`;
  if (d <= 0) return 'today';
  return d < 7 ? weekday(a.at) : dayMonth(a.at);
}

/** The card's part: "E22 Fri" · "E22 18:30" · "E22 Mon 07:30" · "E22 2 Jan" · "S5 E1 Sat" · "Next Sat" (numbering differs). */
export const airingCaption = (a: Airing, now: number): string => `${a.label ?? 'Next'} ${whenShort(a, now)}`;

function inText(a: Airing, now: number): string | null {
  if (a.timed) {
    const ms = a.at - now;
    if (ms < HOUR) return `in ${Math.max(1, Math.round(ms / 60_000))} min`;
    if (ms < 24 * HOUR) { const h = Math.round(ms / HOUR); return `in ${h} hour${h === 1 ? '' : 's'}`; }
  }
  const d = daysAway(a.at, now);
  return d <= 0 ? null : d === 1 ? 'tomorrow' : `in ${d} days`;
}

/**
 * The sheet's line: "Next: E22 · Fri 18:30 · in 3 days" · "Next: E22 · today 18:30 · in 5 hours" ·
 * "Next: E10 · Fri 26 Dec" · "Next: new episode · Sat 18:30 · in 6 days" (numbering differs).
 */
export function airingSheetText(a: Airing, now: number): string {
  const d = daysAway(a.at, now);
  const day = d <= 0 ? 'today' : d === 1 ? 'tomorrow' : d < 7 ? weekday(a.at) : dayMonth(a.at);
  const when = a.timed ? `${day} ${clock(a.at)}` : d >= 2 && d < 7 ? `${weekday(a.at)} ${dayMonth(a.at)}` : day;
  const rel = inText(a, now);
  return [`Next: ${a.label ?? 'new episode'}`, when, rel && rel !== when ? rel : null].filter(Boolean).join(' · ');
}

/**
 * The card line with the countdown (B1): it takes the extra slot only when that slot is free
 * ("N new" and "S5 out" win), and stands in for "Caught up" (being caught up is why it's waiting).
 */
export function withAiring(line: PosterLabel, caption: string | null): PosterLabel & { airing: string | null; airingSpoken: string | null } {
  if (!caption || line.extra) return { ...line, airing: null, airingSpoken: null };
  // Read aloud: "next E22 Fri", "next episode Sat".
  const airingSpoken = caption.startsWith('Next ') ? `next episode ${caption.slice(5)}` : `next ${caption}`;
  return { main: line.main.replace(/ · Caught up$/, ''), extra: null, airing: caption, airingSpoken };
}

/** One media_source_meta row to read. */
export interface AiringPair { source: string; id: string }
/** Ids per request (a PostgREST `in` list stays well inside URL limits). */
export const AIRING_CHUNK = 100;

/** Every (source, id) the countdown could use, structure links included, each once (pure). */
export function airingPairs(items: readonly AiringItem[]): AiringPair[] {
  const seen = new Set<string>();
  const out: AiringPair[] = [];
  for (const i of items) {
    for (const k of airingKeys(i)) {
      if (seen.has(k)) continue;
      seen.add(k);
      const at = k.indexOf(':');
      out.push({ source: k.slice(0, at), id: k.slice(at + 1) });
    }
  }
  return out.sort((a, b) => (a.source + a.id).localeCompare(b.source + b.id));
}
