// History row labels. PURE; Vitest-covered.

import { logValueText } from '@/components/media/wall/wall-view';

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

export type HistLine<T extends HistRow> = T & { fromText: string; toText: string };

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
      out.push({ ...e, fromText: logValueText('current_episode', e.from_value, s.from_value), toText: logValueText('current_episode', e.to_value, s.to_value) });
      i++;
      continue;
    }
    if (a.field === 'status') {
      out.push({ ...a, fromText: a.from_status || 'No status', toText: a.to_status || 'No status' });
      continue;
    }
    out.push({ ...a, fromText: logValueText(a.field, a.from_value, a.season), toText: logValueText(a.field, a.to_value, a.season) });
  }
  return out;
}
