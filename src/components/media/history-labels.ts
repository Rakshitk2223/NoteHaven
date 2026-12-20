// History row labels. PURE; Vitest-covered.

import { logValueText, statusName } from '@/components/media/wall/wall-view';

/** Who wrote a History row besides him (media_progress_log.origin, migration 29). Null = logged by hand. */
const ORIGIN_LABEL: Record<string, string> = { tachimanga: 'via Tachimanga' };

export const originLabel = (origin: string | null | undefined): string | null =>
  (origin && ORIGIN_LABEL[origin]) || null;

/** The fields a History line needs (media_progress_log). */
export interface HistRow {
  id: number;
  media_id?: number;
  field: string;
  from_value: number | null;
  to_value: number | null;
  season: number | null;
  kind: string;
  origin?: string | null;
  /** field 'status' (migration 33): a film marked Watched, its Undo. */
  from_status?: string | null;
  to_status?: string | null;
  created_at: string;
}

export type HistLine<T extends HistRow> = T & {
  fromText: string; toText: string;
  /** a season + episode pair read as one line */ pair?: boolean;
  /** a step into the next season ("S4 · E26 → S5 · E1"): its own line on every view */ crossing?: boolean;
};

/** Migration 33's status columns, selected when they exist. */
export const STATUS_COLS = 'from_status, to_status';

/** The select named a column this database doesn't have yet (a migration not pasted). */
export const isMissingColumn = (error: unknown): boolean => {
  const code = (error as { code?: string } | null)?.code;
  return code === '42703' || code === 'PGRST204';
};

/**
 * History lines, newest first. One write that moved both the season and the
 * episode (adding a show midway at S2 · E7, a Log sheet jump) is logged as two
 * rows in the same instant: they read as ONE line ("Not started → S2 · E7"),
 * never as two lines in an order that looks backwards.
 */
export function historyLines<T extends HistRow>(rows: readonly T[]): HistLine<T>[] {
  const sameWrite = (a: T, b: T) => a.created_at === b.created_at && a.kind === b.kind
    && (a.origin ?? null) === (b.origin ?? null) && (a.media_id ?? null) === (b.media_id ?? null);
  const out: HistLine<T>[] = [];
  for (let i = 0; i < rows.length; i++) {
    const a = rows[i], b = rows[i + 1];
    if (b && sameWrite(a, b) && new Set([a.field, b.field]).size === 2 && [a.field, b.field].every((f) => f === 'current_season' || f === 'current_episode')) {
      const s = a.field === 'current_season' ? a : b;
      const e = a.field === 'current_season' ? b : a;
      out.push({ ...e, fromText: logValueText('current_episode', e.from_value, s.from_value), toText: logValueText('current_episode', e.to_value, s.to_value), pair: true });
      i++;
      continue;
    }
    if (a.field === 'status') {
      out.push({ ...a, fromText: statusName(a.from_status), toText: statusName(a.to_status) });
      continue;
    }
    out.push({ ...a, fromText: logValueText(a.field, a.from_value, a.season), toText: logValueText(a.field, a.to_value, a.season) });
  }
  return out;
}

/** Taps on one title further apart than this are separate sittings (separate lines). */
export const BURST_GAP_MS = 3 * 3600_000;

/**
 * History as he'd tell it (pure; the log itself stays append-only): a run of
 * steps on one title, each picking up where the last left off (+1 ×10, a +1 and
 * its −1, an Undo), reads as ONE line from where he started to where he ended.
 * A run that ends where it began (a mis-tap and its fix), or a status change
 * reversed right after, shows nothing. Season + episode pairs and lines written by
 * an import stay as they are.
 * `lines` are newest first, as historyLines returns them.
 */
export function collapseRuns<T extends HistRow>(lines: readonly HistLine<T>[]): HistLine<T>[] {
  const out: HistLine<T>[] = [];
  const steppable = (l: HistLine<T>) => !l.pair && !l.origin && (l.field === 'current_chapter' || l.field === 'current_episode');
  // A line into another season (Start S5, a part move): it's logged under the NEW season, but its
  // from_value is the old season's episode. It never joins a run (S4 E26 → S5 E1, then +1s to E9,
  // read as "E26 → E9"), and it names the season it came from.
  const crossed = lines.map((l, i) => {
    if (l.pair || l.field !== 'current_episode' || l.season == null) return null;
    const o = lines.slice(i + 1).find((x) => (x.media_id ?? null) === (l.media_id ?? null) && x.field === 'current_episode' && x.season != null);
    return o && o.season !== l.season ? o.season : null;
  });
  const used = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    if (used.has(i)) continue;
    const newest = lines[i];
    const run = [i];
    let oldest = newest;
    // The same title's older lines, skipping other titles' lines in between (the all-titles History).
    for (let j = i + 1; steppable(newest) && j < lines.length; j++) {
      const older = lines[j];
      if (used.has(j) || (older.media_id ?? null) !== (newest.media_id ?? null)) continue;
      const joins = crossed[j] == null && steppable(older) && older.field === oldest.field && (older.season ?? null) === (oldest.season ?? null)
        && older.to_value === oldest.from_value
        && Date.parse(oldest.created_at) - Date.parse(older.created_at) <= BURST_GAP_MS;
      if (!joins) break;
      oldest = older;
      run.push(j);
    }
    // A status change and its reversal right after (Watched, then Undo): nothing happened either.
    if (newest.field === 'status') {
      const j = lines.findIndex((l, k) => k > i && !used.has(k) && (l.media_id ?? null) === (newest.media_id ?? null));
      const older = j > 0 ? lines[j] : null;
      if (older && older.field === 'status' && older.from_status === newest.to_status && older.to_status === newest.from_status
        && Date.parse(newest.created_at) - Date.parse(older.created_at) <= BURST_GAP_MS) {
        used.add(i); used.add(j);
        continue;
      }
    }
    for (const k of run) used.add(k);
    if (run.length === 1) {
      const from = crossed[i];
      out.push(from == null ? newest : { ...newest, fromText: logValueText(newest.field, newest.from_value, from), crossing: true });
      continue;
    }
    if ((oldest.from_value ?? 0) === (newest.to_value ?? 0)) continue; // a mis-tap and its fix: nothing happened
    out.push({
      ...newest,
      kind: run.every((k) => lines[k].kind === 'undo') ? 'undo' : 'log',
      from_value: oldest.from_value,
      fromText: logValueText(newest.field, oldest.from_value, newest.season),
      toText: logValueText(newest.field, newest.to_value, newest.season),
    });
  }
  return out;
}

/** One History row on the title sheet (pick A, rules #8): one per day per kind of step. */
export interface DayRow { key: string; day: string; text: string; count: string | null; via: string | null }

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const localDay = (ms: number) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };

/** "Today", "Yesterday", else "Mon 15 Dec" (his local calendar). */
export function dayLabel(ms: number, now = Date.now()): string {
  const days = Math.round((localDay(now) - localDay(ms)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  const d = new Date(ms);
  return `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/**
 * One title's History, one row per day (pure; the log stays append-only): a day's
 * steps on the same counter read "Ch 131 → 134 · 4 chapters"; a day that ends where
 * it began shows nothing. Status changes and season + episode jumps keep their own row.
 * `lines` are newest first and already collapsed (collapseRuns).
 */
export function dayRows<T extends HistRow>(lines: readonly HistLine<T>[], now = Date.now()): DayRow[] {
  const out: DayRow[] = [];
  // A season crossing is never summed with that season's +1s (its from is the OLD season's episode).
  const steppable = (l: HistLine<T>) => !l.pair && !l.crossing && (l.field === 'current_chapter' || l.field === 'current_episode');
  for (let i = 0; i < lines.length; i++) {
    const newest = lines[i];
    const at = Date.parse(newest.created_at);
    const day = dayLabel(at, now);
    const via = originLabel(newest.origin);
    if (!steppable(newest)) {
      out.push({ key: String(newest.id), day, text: `${newest.fromText} → ${newest.toText}`, count: null, via });
      continue;
    }
    let oldest = newest;
    while (i + 1 < lines.length) {
      const o = lines[i + 1];
      if (!steppable(o) || o.field !== newest.field || (o.season ?? null) !== (newest.season ?? null)
        || (o.origin ?? null) !== (newest.origin ?? null) || localDay(Date.parse(o.created_at)) !== localDay(at)) break;
      oldest = o;
      i++;
    }
    const from = oldest.from_value ?? 0, to = newest.to_value ?? 0;
    if (from === to) continue;
    const n = to - from;
    const unit = newest.field === 'current_chapter' ? 'chapter' : 'episode';
    out.push({
      key: String(newest.id), day, via,
      // "Ch 131 → 134": the unit is said once.
      text: `${oldest.fromText} → ${oldest.fromText.startsWith('Ch ') && newest.toText.startsWith('Ch ') ? newest.toText.slice(3) : newest.toText}`,
      count: n > 0 ? `${n} ${unit}${n === 1 ? '' : 's'}` : `${-n} back`,
    });
  }
  return out;
}
