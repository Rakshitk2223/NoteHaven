// "Your week in media": what he read and watched over a week, month or year, from
// media_progress_log. PURE (no Supabase client); Vitest-covered.
//
// Counting rules:
// · Steps are History's lines (historyLines + collapseRuns): a run of +1s is one line, a mis-tap and
//   its fix is none. An Undo whose line mirrors an earlier one cancels it; any other Undo counts nothing.
// · A line counts its forward distance (Ch 96 → 134 is 38 chapters). Going backwards counts nothing.
// · A jump from Not started further than START_JUMP is where he began (adding a title midway, a first
//   import), not reading, so it counts nothing. Small first steps (Ch 0 → 1) count.
// · Chapters and episodes are counted apart and never added together.
// · Days are his local (IST) calendar days, as History shows them.

import { collapseRuns, historyLines, type HistRow } from '@/components/media/history-labels';
import { dateToYMD, parseYMD } from '@/lib/date-utils';

export type StatsRange = 'week' | 'month' | 'year';

export interface StatsTitle {
  id: number;
  title: string;
  type: string | null;
  cover_image: string | null;
  status: string | null;
}

export interface StatsLogRow extends HistRow {
  media_id: number;
  media_tracker?: StatsTitle | null;
}

/** A first step from Not started longer than this is a starting position, not reading. */
export const START_JUMP = 5;

export interface Step {
  media_id: number;
  day: string; // YYYY-MM-DD, local
  chapters: number;
  episodes: number;
  fromText: string;
  toText: string;
  at: string; // created_at
}

/** History's lines, newest first, with mirrored Undo pairs removed. */
function netLines(rows: readonly StatsLogRow[]) {
  const lines = collapseRuns(historyLines([...rows].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)));
  const gone = new Set<number>();
  lines.forEach((u, i) => {
    if (u.kind !== 'undo' || gone.has(i)) return;
    const j = lines.findIndex((l, k) => k > i && !gone.has(k) && l.kind !== 'undo' && l.media_id === u.media_id && l.field === u.field
      && (l.season ?? null) === (u.season ?? null) && l.to_value === u.from_value && l.from_value === u.to_value
      && (l.field !== 'status' || (l.to_status === u.from_status && l.from_status === u.to_status)));
    gone.add(i);
    if (j > 0) gone.add(j);
  });
  return lines.filter((_, i) => !gone.has(i));
}

/** Counted steps (forward reading and watching), newest first. */
export function stepsFrom(rows: readonly StatsLogRow[]): Step[] {
  const out: Step[] = [];
  const lines = netLines(rows);
  lines.forEach((l, i) => {
    if (l.field !== 'current_chapter' && l.field !== 'current_episode') return;
    const from = l.from_value ?? 0;
    const to = l.to_value ?? 0;
    // Into a later season (Start S5, a part move, the Log sheet): the new season counts its episodes
    // from 1, as Catch up's unitsOf does. Without this, S4 E26 → S5 E9 read as going backwards.
    const prev = l.field === 'current_episode' && l.season != null
      ? lines.slice(i + 1).find((o) => o.media_id === l.media_id && o.field === 'current_episode' && o.season != null)
      : undefined;
    const newSeason = prev != null && l.season! > prev.season!;
    // A season + episode pair without an earlier season to compare: its episode numbers aren't comparable.
    const delta = newSeason ? to : l.pair ? (to > from ? to - from : 0) : to - from;
    if (delta <= 0) return;
    if (from <= 0 && delta > START_JUMP) return;
    out.push({
      media_id: l.media_id as number,
      day: dateToYMD(new Date(l.created_at)),
      chapters: l.field === 'current_chapter' ? delta : 0,
      episodes: l.field === 'current_episode' ? delta : 0,
      fromText: l.fromText,
      toText: l.toText,
      at: l.created_at,
    });
  });
  return out;
}

/** Status lines that marked a title Completed (films; migration 33), net of their Undo. */
export function completedLines(rows: readonly StatsLogRow[]): Array<{ media_id: number; day: string }> {
  return netLines(rows)
    .filter((l) => l.field === 'status' && l.kind !== 'undo' && l.to_status === 'Completed')
    .map((l) => ({ media_id: l.media_id as number, day: dateToYMD(new Date(l.created_at)) }));
}

// ---------- Periods ----------

export interface Bucket { key: string; short: string; long: string }

export interface Period {
  range: StatsRange;
  from: string; // inclusive YYYY-MM-DD
  to: string;   // inclusive, may be after today
  today: string;
  label: string;
  buckets: Bucket[];
  /** The period before, for "from last week"; none for a year. */
  prev: { from: string; to: string; name: string } | null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const plusDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export function periodFor(range: StatsRange, now: Date): Period {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayYMD = dateToYMD(today);
  if (range === 'week') {
    const start = plusDays(today, -((today.getDay() + 6) % 7)); // Monday
    const end = plusDays(start, 6);
    const buckets = Array.from({ length: 7 }, (_, i) => {
      const d = plusDays(start, i);
      return { key: dateToYMD(d), short: DAYS[i][0], long: `${DAYS[i]} ${d.getDate()} ${MONTHS[d.getMonth()]}` };
    });
    const label = start.getMonth() === end.getMonth()
      ? `${start.getDate()} – ${end.getDate()} ${MONTHS[end.getMonth()]}`
      : `${start.getDate()} ${MONTHS[start.getMonth()].slice(0, 3)} – ${end.getDate()} ${MONTHS[end.getMonth()].slice(0, 3)}`;
    return { range, from: dateToYMD(start), to: dateToYMD(end), today: todayYMD, label, buckets,
      prev: { from: dateToYMD(plusDays(start, -7)), to: dateToYMD(plusDays(start, -1)), name: 'last week' } };
  }
  if (range === 'month') {
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    const end = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    const buckets = Array.from({ length: end.getDate() }, (_, i) => {
      const d = plusDays(start, i);
      return { key: dateToYMD(d), short: String(i + 1), long: `${DAYS[(d.getDay() + 6) % 7]} ${i + 1} ${MONTHS[d.getMonth()]}` };
    });
    const pStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const pEnd = new Date(today.getFullYear(), today.getMonth(), 0);
    return { range, from: dateToYMD(start), to: dateToYMD(end), today: todayYMD, label: `${MONTHS[today.getMonth()]} ${today.getFullYear()}`, buckets,
      prev: { from: dateToYMD(pStart), to: dateToYMD(pEnd), name: 'last month' } };
  }
  const y = today.getFullYear();
  const buckets = MONTHS.map((m, i) => ({ key: `${y}-${String(i + 1).padStart(2, '0')}`, short: m[0], long: `${m} ${y}` }));
  return { range, from: `${y}-01-01`, to: `${y}-12-31`, today: todayYMD, label: String(y), buckets, prev: null };
}

/** Days of the period that have started (today included): the pace's divisor. */
export function elapsedDays(p: { from: string; to: string }, today: string): number {
  const last = today < p.to ? today : p.to;
  if (last < p.from) return 0;
  return Math.round((parseYMD(last).getTime() - parseYMD(p.from).getTime()) / 864e5) + 1;
}

// ---------- Streak ----------

export interface Streak { current: number; longest: number; longestEnded: string | null }

/**
 * Days in a row with at least one counted step. Today still counts as "in a row" while it's
 * unfinished: a streak through yesterday is current until tonight.
 */
export function streakOf(days: ReadonlySet<string>, today: string): Streak {
  const t = parseYMD(today);
  let cursor = days.has(today) ? t : plusDays(t, -1);
  let current = 0;
  while (days.has(dateToYMD(cursor))) { current++; cursor = plusDays(cursor, -1); }
  let longest = 0, longestEnded: string | null = null;
  for (const d of [...days].sort()) {
    if (days.has(dateToYMD(plusDays(parseYMD(d), -1)))) continue; // not the start of a run
    let n = 0; let c = parseYMD(d);
    while (days.has(dateToYMD(c))) { n++; c = plusDays(c, 1); }
    if (n > longest || (n === longest && n > 0)) { longest = n; longestEnded = dateToYMD(plusDays(c, -1)); }
  }
  return { current, longest, longestEnded };
}

// ---------- The whole view ----------

export interface TitleTotal {
  title: StatsTitle;
  chapters: number;
  episodes: number;
  fromText: string;
  toText: string;
}

export interface Finished { title: StatsTitle; day: string }

export interface MediaStats {
  period: Period;
  chapters: number;
  episodes: number;
  titles: number;
  prevChapters: number | null;
  prevEpisodes: number | null;
  /** Per bucket, in the period's bucket order. */
  chaptersBy: number[];
  episodesBy: number[];
  /** Rounded average per started day; null before the period starts. */
  chaptersPerDay: number | null;
  episodesPerDay: number | null;
  prevChaptersPerDay: number | null;
  mostRead: TitleTotal[];
  finished: Finished[];
  streak: Streak;
}

const inRange = (day: string, p: { from: string; to: string }) => day >= p.from && day <= p.to;

/** rows: newest first or not; any span that covers the period, the period before and the streak. */
export function buildStats(rows: readonly StatsLogRow[], range: StatsRange, now: Date): MediaStats {
  const period = periodFor(range, now);
  const titleOf = new Map<number, StatsTitle>();
  for (const r of rows) if (r.media_tracker) titleOf.set(r.media_id, r.media_tracker);
  const steps = stepsFrom(rows);
  const cur = steps.filter((s) => inRange(s.day, period));
  const prev = period.prev ? steps.filter((s) => inRange(s.day, period.prev!)) : null;
  const sum = (xs: Step[], k: 'chapters' | 'episodes') => xs.reduce((n, s) => n + s[k], 0);

  const bucketOf = (day: string) => (range === 'year' ? day.slice(0, 7) : day);
  const index = new Map(period.buckets.map((b, i) => [b.key, i]));
  const chaptersBy = period.buckets.map(() => 0);
  const episodesBy = period.buckets.map(() => 0);
  for (const s of cur) {
    const i = index.get(bucketOf(s.day));
    if (i === undefined) continue;
    chaptersBy[i] += s.chapters;
    episodesBy[i] += s.episodes;
  }

  // Most read: newest step's "to", oldest step's "from" (cur is newest first).
  const per = new Map<number, TitleTotal>();
  for (const s of cur) {
    const t = titleOf.get(s.media_id);
    if (!t) continue;
    const row = per.get(s.media_id);
    if (!row) per.set(s.media_id, { title: t, chapters: s.chapters, episodes: s.episodes, fromText: s.fromText, toText: s.toText });
    else { row.chapters += s.chapters; row.episodes += s.episodes; row.fromText = s.fromText; }
  }
  const mostRead = [...per.values()]
    .sort((a, b) => (b.chapters + b.episodes) - (a.chapters + a.episodes) || a.title.title.localeCompare(b.title.title))
    .slice(0, 5);

  // Finished: Completed now, and either marked Completed in the period (a film) or read up to it.
  const finishedDay = new Map<number, string>();
  for (const c of completedLines(rows)) if (inRange(c.day, period) && !finishedDay.has(c.media_id)) finishedDay.set(c.media_id, c.day);
  for (const s of cur) if (!finishedDay.has(s.media_id)) finishedDay.set(s.media_id, s.day);
  const finished = [...finishedDay.entries()]
    .map(([id, day]) => ({ title: titleOf.get(id), day }))
    .filter((f): f is Finished => !!f.title && f.title.status === 'Completed')
    .sort((a, b) => b.day.localeCompare(a.day));

  const days = elapsedDays(period, period.today);
  const prevDays = period.prev ? elapsedDays(period.prev, period.today) : 0;
  const chapters = sum(cur, 'chapters');
  const episodes = sum(cur, 'episodes');
  return {
    period,
    chapters,
    episodes,
    titles: per.size,
    prevChapters: prev ? sum(prev, 'chapters') : null,
    prevEpisodes: prev ? sum(prev, 'episodes') : null,
    chaptersBy,
    episodesBy,
    chaptersPerDay: days ? Math.round(chapters / days) : null,
    episodesPerDay: days ? Math.round(episodes / days) : null,
    prevChaptersPerDay: prev && prevDays ? Math.round(sum(prev, 'chapters') / prevDays) : null,
    mostRead,
    finished,
    streak: streakOf(new Set(steps.map((s) => s.day)), period.today),
  };
}

/** "↑ 31 from last week", "Same as last week", or null when there's nothing to compare. */
export function deltaText(now: number, before: number | null, name: string | undefined): string | null {
  if (before === null || !name) return null;
  if (now === before) return `Same as ${name}`;
  return `${now > before ? '↑' : '↓'} ${Math.abs(now - before).toLocaleString()} from ${name}`;
}
