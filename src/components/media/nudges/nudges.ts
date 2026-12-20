/**
 * Tidy-up nudges (unit E), the pure half: which Watching / Reading titles get a gentle
 * "Still reading X?" and when. No Supabase import (the React side does the one write).
 *
 * - "Untouched" is his own last_activity_at (a trigger bumps it only on progress, rating or
 *   status changes he makes), never the update pass's bookkeeping columns.
 * - A batch is at most NUDGE_BATCH titles, oldest first, picked at most once every
 *   NUDGE_EVERY_DAYS. It is live for NUDGE_LIVE_HOURS after it first shows, so the nudge
 *   appears on one day of the week, not on every open; × ends it early.
 * - One title at a time. "Keep it" snoozes that title for SNOOZE_DAYS.
 */
export const NUDGE_IDLE_DAYS = 60;
export const NUDGE_BATCH = 5;
export const NUDGE_EVERY_DAYS = 7;
export const NUDGE_LIVE_HOURS = 24;
export const SNOOZE_DAYS = 90;
export const SNOOZE_KEY = 'mediaNudgeSnooze:v1';
export const BATCH_KEY = 'mediaNudgeBatch:v1';

const DAY = 86_400_000;

export interface NudgeRow {
  id: number;
  title: string;
  status: string;
  last_activity_at?: string | null;
}

/** title id → snoozed until (ms). */
export type Snooze = Record<string, number>;

export interface NudgeBatch {
  /** When the batch was first shown (ms). */
  at: number;
  ids: number[];
  /** Answered (paused or kept): never shown again in this batch. */
  done: number[];
  /** × "not now": the rest of the batch is skipped. */
  closed: boolean;
}

export interface Nudge<T extends NudgeRow> {
  item: T;
  /** 1-based place in this week's batch. */
  index: number;
  total: number;
}

const inProgress = (status: string) => status === 'Watching' || status === 'Reading';

const idleSince = (r: NudgeRow): number | null => {
  const t = r.last_activity_at ? Date.parse(r.last_activity_at) : NaN;
  return Number.isFinite(t) ? t : null;
};

const isStale = (r: NudgeRow, now: number, snooze: Snooze): boolean => {
  if (!inProgress(r.status)) return false;
  const t = idleSince(r);
  if (t === null || now - t < NUDGE_IDLE_DAYS * DAY) return false;
  return !((snooze[String(r.id)] ?? 0) > now);
};

/** Watching / Reading titles untouched for NUDGE_IDLE_DAYS, not snoozed: oldest first, ties by id. */
export function staleTitles<T extends NudgeRow>(items: readonly T[], now: number, snooze: Snooze): T[] {
  return items
    .filter((r) => isStale(r, now, snooze))
    .sort((a, b) => (idleSince(a)! - idleSince(b)!) || a.id - b.id);
}

/** Stored snoozes, with anything malformed or expired dropped. */
export function parseSnooze(raw: string | null, now: number): Snooze {
  if (!raw) return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Snooze = {};
    for (const [k, until] of Object.entries(v as Record<string, unknown>)) {
      if (/^\d+$/.test(k) && typeof until === 'number' && until > now) out[k] = until;
    }
    return out;
  } catch {
    return {};
  }
}

export const snoozeTitle = (s: Snooze, id: number, now: number): Snooze => ({ ...s, [String(id)]: now + SNOOZE_DAYS * DAY });

export function parseBatch(raw: string | null): NudgeBatch | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<NudgeBatch> | null;
    const nums = (x: unknown) => Array.isArray(x) && x.every((n) => Number.isInteger(n));
    if (!v || typeof v.at !== 'number' || !nums(v.ids) || !nums(v.done ?? [])) return null;
    return { at: v.at, ids: v.ids as number[], done: (v.done ?? []) as number[], closed: v.closed === true };
  } catch {
    return null;
  }
}

/**
 * The batch for now: the stored one while it's this week's, otherwise a fresh pick (null when
 * nothing is stale). A fresh pick is stamped `now`, so the caller must store it.
 */
export function batchFor<T extends NudgeRow>(prev: NudgeBatch | null, items: readonly T[], now: number, snooze: Snooze): NudgeBatch | null {
  if (prev && now >= prev.at && now - prev.at < NUDGE_EVERY_DAYS * DAY) return prev;
  const ids = staleTitles(items, now, snooze).slice(0, NUDGE_BATCH).map((r) => r.id);
  return ids.length ? { at: now, ids, done: [], closed: false } : null;
}

/** The one title to ask about now, or null (batch closed, past its day, or nothing left that still qualifies). */
export function currentNudge<T extends NudgeRow>(batch: NudgeBatch | null, items: readonly T[], now: number, snooze: Snooze): Nudge<T> | null {
  if (!batch || batch.closed || now - batch.at >= NUDGE_LIVE_HOURS * 3_600_000) return null;
  const byId = new Map(items.map((r) => [r.id, r]));
  for (let i = 0; i < batch.ids.length; i++) {
    const id = batch.ids[i];
    if (batch.done.includes(id)) continue;
    const item = byId.get(id);
    // Deleted, logged, paused or snoozed since the pick: it no longer needs asking.
    if (item && isStale(item, now, snooze)) return { item, index: i + 1, total: batch.ids.length };
  }
  return null;
}

export const markDone = (b: NudgeBatch, id: number): NudgeBatch => (b.done.includes(id) ? b : { ...b, done: [...b.done, id] });
export const closeBatch = (b: NudgeBatch): NudgeBatch => ({ ...b, closed: true });

/** "Still reading" for a Reading title, "Still watching" for a Watching one. */
export const nudgeVerb = (status: string): string => (status === 'Reading' ? 'Still reading' : 'Still watching');

/** How long ago he last touched it, in words: "2 months ago", "a year ago", "3 years ago". */
export function idleText(lastActivity: string | null | undefined, now: number): string {
  const t = lastActivity ? Date.parse(lastActivity) : NaN;
  if (!Number.isFinite(t)) return '';
  const days = Math.max(0, (now - t) / DAY);
  if (days < 365) {
    const months = Math.max(1, Math.floor(days / 30.44));
    return months === 1 ? 'a month ago' : `${months} months ago`;
  }
  const years = Math.floor(days / 365);
  return years === 1 ? 'a year ago' : `${years} years ago`;
}
