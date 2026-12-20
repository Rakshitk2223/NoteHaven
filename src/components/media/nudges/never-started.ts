/**
 * The one-shot tidy offer (pure; no Supabase import): Watching titles he never started.
 * His approval (2026-12-20, via the butler): move them to Plan to Watch in one journaled step.
 *
 * "Never started", all of: status Watching · no episode and no chapter logged (null or 0) ·
 * season null or 1 (a show sitting at S3 E0 has watched S1–S2: started) · untouched for
 * NEVER_STARTED_IDLE_DAYS by his own last_activity_at · no media_progress_log row ever.
 * Reading titles are never included.
 */
import type { JournalEntry } from '@/lib/media-bulk';

export const NEVER_STARTED_IDLE_DAYS = 60;
export const OFFER_KEY = 'mediaNeverStartedOffer:v1';
export const FROM_STATUS = 'Watching';
export const TO_STATUS = 'Plan to Watch';

const DAY = 86_400_000;

export interface NeverStartedRow {
  id: number;
  status: string;
  current_episode?: number | null;
  current_chapter?: number | null;
  current_season?: number | null;
  last_activity_at?: string | null;
}

const none = (v: number | null | undefined) => v == null || v === 0;

export function neverStarted<T extends NeverStartedRow>(rows: readonly T[], logged: ReadonlySet<number>, now: number): T[] {
  return rows.filter((r) => {
    if (r.status !== FROM_STATUS) return false;
    if (!none(r.current_episode) || !none(r.current_chapter)) return false;
    if (r.current_season != null && r.current_season > 1) return false;
    const t = r.last_activity_at ? Date.parse(r.last_activity_at) : NaN;
    if (!Number.isFinite(t) || now - t <= NEVER_STARTED_IDLE_DAYS * DAY) return false;
    return !logged.has(r.id);
  });
}

/**
 * The journal rows for moving these ids: Undo puts Watching back only where it still says Plan to
 * Watch. Both sides carry his own last_activity_at (`was`): the move puts it back after the status
 * write, so after = before for it, and Undo restores it too.
 */
export const statusEntries = (ids: readonly number[], was: ReadonlyMap<number, string | null> = new Map()): JournalEntry[] =>
  ids.map((id) => {
    const at = was.has(id) ? { last_activity_at: was.get(id) ?? null } : {};
    return { media_id: id, op: 'update', before: { status: FROM_STATUS, ...at }, after: { status: TO_STATUS, ...at } };
  });

/** Ids grouped by the last_activity_at to put back: one write per distinct time (nulls left alone). */
export function byActivity(ids: readonly number[], was: ReadonlyMap<number, string | null>): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const id of ids) {
    const at = was.get(id);
    if (!at) continue;
    const g = out.get(at);
    if (g) g.push(id); else out.set(at, [id]);
  }
  return out;
}

/** Move (whether or not he undoes it) or × ends the offer for good on this device. */
export type OfferState = { state: 'done' | 'dismissed' } | null;

export function parseOffer(raw: string | null): OfferState {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { state?: unknown } | null;
    return v?.state === 'done' || v?.state === 'dismissed' ? { state: v.state } : null;
  } catch {
    return null;
  }
}

/** Whether the offer may show. */
export const offerOpen = (s: OfferState): boolean => !s;

export const offerText = (n: number): string =>
  `${n.toLocaleString()} ${n === 1 ? 'title' : 'titles'} marked Watching ${n === 1 ? 'was' : 'were'} never started`;

/** The toast after the move: "Moved 230 to Plan to Watch", plus any left alone. */
export function movedText(moved: number, skipped: number, failed: number): { title: string; description?: string } {
  const title = `Moved ${moved.toLocaleString()} to ${TO_STATUS}`;
  const rest = [
    skipped ? `${skipped.toLocaleString()} changed since, left as they were` : null,
    failed ? `${failed.toLocaleString()} couldn’t be moved` : null,
  ].filter(Boolean);
  return rest.length ? { title, description: `${rest.join(' · ')}.` } : { title };
}
