// The ONE progress writer (compare-and-swap), shared by useProgressMutation (every
// tap, the Log sheet, Undo) and the Tachimanga import's apply step.
//
// Why compare-and-swap (audit F-M01): progress used to be written as an ABSOLUTE
// value from whichever cached copy was on screen, so a +1 from a stale copy rolled
// back progress logged elsewhere. Every write matches EVERY column it changes (a
// season rollover changes season AND episode) on the base it planned from:
//   UPDATE media_tracker SET season=…, episode=… WHERE id=X AND season=<s> AND episode=<e>
// A lost race re-reads the row: a relative change (±N) re-plans on top of it; an
// explicit target (set-to-N, undo, an import's value) refuses to overwrite a
// position it didn't see. A History row per changed column is appended AFTER the
// update confirms, and never blocks or rolls it back.
//
// No React and no query cache here; the hook owns those.
import { supabase } from '@/integrations/supabase/client';
import type { ProgressPosition } from '@/lib/media-progress';

export const PROGRESS_COLS = ['current_season', 'current_episode', 'current_chapter'] as const;
export type ProgressCol = typeof PROGRESS_COLS[number];
export type ProgressFieldName = 'current_episode' | 'current_chapter' | 'current_season';

export interface ProgressResult {
  field: ProgressFieldName;
  from: number | null;
  to: number;
  /** Position before and after — every column the write changed. */
  before: ProgressPosition;
  after: ProgressPosition;
  /** The request was cut to a bound (latest / total / last episode / floor). */
  clamped: boolean;
  rolledOver: boolean;
}

/** Thrown when an explicit target finds the value changed elsewhere since it was read. */
export class ProgressConflictError extends Error {
  constructor(public readonly server: ProgressPosition) {
    super('Changed on another device');
  }
}

export const posOf = (row: Partial<Record<ProgressCol, number | null>>): ProgressPosition => ({
  current_season: row.current_season ?? null,
  current_episode: row.current_episode ?? null,
  current_chapter: row.current_chapter ?? null,
});

export type ProgressPlan = (base: ProgressPosition) => {
  patch: Partial<ProgressPosition>;
  field: ProgressFieldName;
  clamped: boolean;
  rolledOver: boolean;
};

// media_progress_log arrives with migration 28. Until it's run, skip the history
// insert silently — once per session, not a failing request per tap.
let logTableMissing = false;
const isMissingTable = (e: { code?: string } | null | undefined) =>
  e?.code === 'PGRST205' || e?.code === '42P01';

/**
 * Append one History row per changed column. Best-effort: never throws.
 * `origin` (migration 29) marks rows not logged by hand, e.g. 'tachimanga';
 * omitted for hand-logged rows so pre-29 databases keep working.
 */
export async function appendProgressLog(
  item: { id: number; user_id: string },
  before: ProgressPosition,
  after: ProgressPosition,
  kind: 'log' | 'undo',
  origin?: string,
): Promise<void> {
  if (logTableMissing) return;
  const rows = PROGRESS_COLS.filter((c) => before[c] !== after[c]).map((field) => ({
    user_id: item.user_id,
    media_id: item.id,
    field,
    from_value: before[field],
    to_value: after[field],
    season: field === 'current_episode' ? after.current_season ?? before.current_season ?? null : null,
    kind,
    ...(origin ? { origin } : {}),
  }));
  if (!rows.length) return;
  try {
    const { error } = await supabase.from('media_progress_log' as never).insert(rows as never);
    if (error) {
      if (isMissingTable(error)) logTableMissing = true;
      else console.warn('media_progress_log insert failed (progress itself was saved):', error.message);
    }
  } catch (e) {
    console.warn('media_progress_log insert threw (progress itself was saved):', e);
  }
}

// A status History row (migration 33: field 'status', from_status / to_status).
// Before 33 the insert is refused (the field CHECK, or the columns unknown):
// stop trying for the session, quietly. A status change never waits on this.
let statusLogMissing = false;
const STATUS_LOG_NOT_READY = new Set(['23514', 'PGRST204', '42703', 'PGRST205', '42P01']);

/**
 * Append one History row for a status change (a film marked Watched, its Undo).
 * Best-effort: never throws, never shows an error; the status itself is saved.
 */
export async function appendStatusLog(
  item: { id: number; user_id: string },
  from: string | null,
  to: string,
  kind: 'log' | 'undo',
): Promise<void> {
  if (statusLogMissing || logTableMissing || from === to) return;
  try {
    const { error } = await supabase.from('media_progress_log' as never).insert([{
      user_id: item.user_id, media_id: item.id, field: 'status', from_status: from, to_status: to, kind,
    }] as never);
    if (error) {
      if (STATUS_LOG_NOT_READY.has((error as { code?: string }).code ?? '')) statusLogMissing = true;
      else console.warn('media_progress_log status insert failed (the status itself was saved):', error.message);
    }
  } catch (e) {
    console.warn('media_progress_log status insert threw (the status itself was saved):', e);
  }
}

/** appendStatusLog for the signed-in user (a status change from the wall or the title sheet). */
export async function logStatusChange(id: number, from: string | null, to: string, kind: 'log' | 'undo'): Promise<void> {
  if (statusLogMissing) return;
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user) await appendStatusLog({ id, user_id: session.user.id }, from, to, kind);
}

export interface CasWriteOptions {
  /** Set-to-N, undo, an import value: never overwrite a position it didn't see. */
  explicit: boolean;
  kind?: 'log' | 'undo';
  /** History origin (migration 29), e.g. 'tachimanga'. */
  origin?: string;
  /** Other columns written in the SAME guarded update (e.g. reader_latest_chapter). */
  extra?: Record<string, unknown>;
  /** last_activity_at to write; defaults to now. */
  activityAt?: string;
}

export interface CasWriteOutcome {
  result: ProgressResult;
  /** A row was actually updated (false: already there / clamped to where it is). */
  wrote: boolean;
  /** The last position the server confirmed, or null if it was never read or written. */
  confirmed: ProgressPosition | null;
  /** The History insert (never awaited by the write): settle it to refresh History views. Never rejects. */
  logged?: Promise<void>;
}

/**
 * Plan from `base`, write with compare-and-swap, retry a lost race up to 3 times.
 * Throws ProgressConflictError (explicit targets), or the Supabase error.
 */
export async function casProgressWrite(
  item: { id: number; user_id: string },
  base: ProgressPosition,
  plan: ProgressPlan,
  opts: CasWriteOptions,
): Promise<CasWriteOutcome> {
  let confirmed: ProgressPosition | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const p = plan(base);
    const cols = (Object.keys(p.patch) as ProgressCol[]).filter((c) => p.patch[c] !== base[c]);
    const after: ProgressPosition = { ...base, ...p.patch };
    const result: ProgressResult = {
      field: p.field, from: base[p.field], to: after[p.field] ?? 0, before: base, after, clamped: p.clamped, rolledOver: p.rolledOver,
    };
    if (cols.length === 0) return { result, wrote: false, confirmed }; // already there (or clamped to where it is)

    const update: Record<string, unknown> = { ...(opts.extra ?? {}), last_activity_at: opts.activityAt ?? new Date().toISOString() };
    for (const c of cols) update[c] = p.patch[c];
    let q = supabase.from('media_tracker').update(update as never).eq('id', item.id);
    // Match every changed column (and the season for episode moves) on the base.
    const guard = new Set<ProgressCol>(cols);
    if (cols.includes('current_episode')) guard.add('current_season');
    for (const c of guard) q = base[c] == null ? q.is(c, null) : q.eq(c, base[c] as number);
    const { data, error } = await q.select('id');
    if (error) throw error;
    if (data && data.length > 0) {
      // History never blocks progress: the insert runs on its own; the caller may wait on it to refresh History.
      const logged = appendProgressLog(item, base, after, opts.kind ?? 'log', opts.origin);
      return { result, wrote: true, confirmed: after, logged };
    }
    // Lost the race: read what the server holds now.
    const { data: row, error: readErr } = await supabase
      .from('media_tracker')
      .select('current_season, current_episode, current_chapter')
      .eq('id', item.id)
      .maybeSingle();
    if (readErr) throw readErr;
    if (!row) throw new Error('This title no longer exists.');
    const server = posOf(row as Partial<Record<ProgressCol, number | null>>);
    confirmed = server;
    if (opts.explicit) {
      const target = plan(server);
      const already = (Object.keys(target.patch) as ProgressCol[]).every((c) => target.patch[c] === server[c]);
      if (already) {
        return {
          result: { field: target.field, from: server[target.field], to: server[target.field] ?? 0, before: server, after: server, clamped: false, rolledOver: false },
          wrote: false,
          confirmed: server,
        };
      }
      throw new ProgressConflictError(server);
    }
    base = server; // relative: re-plan on top of the server's position
  }
  throw new Error('Progress kept changing on another device. Try again.');
}

// ---------------------------------------------------------------------------
// Part progress (migration 31: media_tracker.part_progress, media_progress_log.part_key)
// ---------------------------------------------------------------------------
// A show's non-cursor parts (a special, an ONA, a film, a season he marks
// skipped) are counted in part_progress { [part key]: episodes watched }. The
// cursor's season still moves through casProgressWrite above. This is the same
// compare-and-swap discipline on the one JSON column: the update matches the
// whole object it read; a lost race re-reads and re-applies only this key,
// unless this key itself changed meanwhile (then it's a conflict, as for an
// explicit target). One History row per change, with part_key.

export type PartProgressMap = Record<string, number>;

export interface PartWriteOutcome {
  key: string;
  from: number | null;
  to: number | null;
  wrote: boolean;
  /** The map the server holds after the write. */
  confirmed: PartProgressMap | null;
}

/** Thrown when this part's number changed elsewhere since it was read. */
export class PartConflictError extends Error {
  constructor(public readonly server: PartProgressMap | null) {
    super('Changed on another device');
  }
}

const asMap = (v: unknown): PartProgressMap | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as PartProgressMap) : null;

export interface PartWriteDeps {
  read: (id: number, userId: string) => Promise<PartProgressMap | null>;
  /** CAS on the whole object; true when a row was updated. */
  write: (id: number, userId: string, next: PartProgressMap | null, expected: PartProgressMap | null) => Promise<boolean>;
  log: (row: Record<string, unknown>) => Promise<void>;
}

const partDeps: PartWriteDeps = {
  read: async (id, userId) => {
    const { data, error } = await supabase.from('media_tracker').select('part_progress').eq('id', id).eq('user_id', userId).maybeSingle();
    if (error) throw error;
    return asMap((data as { part_progress?: unknown } | null)?.part_progress);
  },
  write: async (id, userId, next, expected) => {
    let q = supabase.from('media_tracker').update({ part_progress: next, last_activity_at: new Date().toISOString() } as never)
      .eq('id', id).eq('user_id', userId);
    q = (expected === null ? q.is('part_progress', null) : q.eq('part_progress', JSON.stringify(expected))) as typeof q;
    const { data, error } = await q.select('id');
    if (error) throw error;
    return (data ?? []).length > 0;
  },
  log: async (row) => {
    if (logTableMissing) return;
    try {
      const { error } = await supabase.from('media_progress_log' as never).insert([row] as never);
      if (error && isMissingTable(error)) logTableMissing = true;
    } catch { /* History never blocks progress */ }
  },
};

/**
 * Set one part's count (`to` = episodes watched; null = forget it, back to
 * "implied by the cursor"). `seen` = the number he was looking at for that part
 * (undefined when it wasn't stored): if the server's differs, it's a conflict.
 */
export async function casPartWrite(
  item: { id: number; user_id: string },
  key: string,
  to: number | null,
  seen: number | undefined,
  opts: { kind?: 'log' | 'undo' } = {},
  deps: Partial<PartWriteDeps> = {},
): Promise<PartWriteOutcome> {
  const d = { ...partDeps, ...deps };
  const target = to == null ? null : Math.max(0, Math.floor(to));
  for (let attempt = 0; attempt < 4; attempt++) {
    const server = await d.read(item.id, item.user_id);
    const had = server && Object.prototype.hasOwnProperty.call(server, key) ? server[key] : undefined;
    if (had !== seen) throw new PartConflictError(server);
    if (had === (target ?? undefined)) return { key, from: had ?? null, to: target, wrote: false, confirmed: server };
    const next: PartProgressMap = { ...(server ?? {}) };
    if (target == null) delete next[key]; else next[key] = target;
    const nextOrNull = Object.keys(next).length ? next : null;
    if (await d.write(item.id, item.user_id, nextOrNull, server)) {
      await d.log({
        user_id: item.user_id, media_id: item.id, field: 'current_episode', from_value: had ?? null, to_value: target,
        season: null, kind: opts.kind ?? 'log', part_key: key,
      });
      return { key, from: had ?? null, to: target, wrote: true, confirmed: nextOrNull };
    }
    // Lost a race on ANOTHER key: re-read and re-apply this one.
  }
  throw new Error('Couldn’t save that part right now. Try again.');
}

// ---------------------------------------------------------------------------
// Moving to the next part of a show (the link follows him)
// ---------------------------------------------------------------------------
// His title is linked to ONE part (an AniList entry); when he moves on (his tap:
// "Start S4", +1 at a part's end, a part picked in the list) the link moves to
// that part in the SAME compare-and-swap UPDATE as his position, so there is
// never a half state. The finished part is recorded in part_progress first (in
// that same update), and the stored latests are cleared with linked_at = now,
// so the update pass takes a first look at the new part (a latest from the old
// part would block every update: "never lowers a latest"). His title, status,
// rating, cover, platform and saved link never move. Undo is the same move
// backwards, restoring every column exactly.

export interface PartMoveState {
  source_id: string;
  current_season: number | null;
  current_episode: number | null;
  part_progress: PartProgressMap | null;
  last_known_latest_season: number | null;
  last_known_latest_episode: number | null;
  last_known_latest_chapter: number | null;
  linked_at: string | null;
}

export interface PartMoveOutcome {
  wrote: boolean;
  before: PartMoveState;
  after: PartMoveState;
}

export interface PartMoveDeps {
  /** CAS: write `after` where the row still holds `before` (every column); true when updated. */
  write: (id: number, userId: string, after: PartMoveState, before: PartMoveState) => Promise<boolean>;
  log: (row: Record<string, unknown>) => Promise<void>;
}

const MOVE_COLS = ['source_id', 'current_season', 'current_episode', 'part_progress', 'last_known_latest_season', 'last_known_latest_episode', 'last_known_latest_chapter', 'linked_at'] as const;

const moveDeps: PartMoveDeps = {
  write: async (id, userId, after, before) => {
    let q = supabase.from('media_tracker').update({ ...after, last_activity_at: new Date().toISOString() } as never)
      .eq('id', id).eq('user_id', userId).eq('link_status', 'linked');
    for (const c of MOVE_COLS) {
      const v = before[c];
      if (v === null) q = q.is(c as never, null) as typeof q;
      else q = q.eq(c as never, (c === 'part_progress' ? JSON.stringify(v) : v) as never) as typeof q;
    }
    const { data, error } = await q.select('id');
    if (error) throw error;
    return (data ?? []).length > 0;
  },
  log: partDeps.log,
};

/** The state after moving from `before` to part `toSourceId` at (season, episode) (pure). */
export function planPartMove(
  before: PartMoveState,
  to: { source_id: string; season: number; episode: number },
  finished: { key: string; episodes: number | null } | null,
  nowIso: string,
): PartMoveState {
  const pp: PartProgressMap = { ...(before.part_progress ?? {}) };
  if (finished && finished.episodes != null) pp[finished.key] = finished.episodes;
  return {
    source_id: to.source_id,
    current_season: to.season,
    current_episode: to.episode,
    part_progress: Object.keys(pp).length ? pp : null,
    last_known_latest_season: null,
    last_known_latest_episode: null,
    last_known_latest_chapter: null,
    linked_at: nowIso,
  };
}

/**
 * One guarded UPDATE from `before` to `after` (a move, or its Undo with the two
 * swapped). Throws ProgressConflictError when the row changed since he looked.
 */
export async function casPartMove(
  item: { id: number; user_id: string },
  before: PartMoveState,
  after: PartMoveState,
  opts: { kind?: 'log' | 'undo'; partKey: string },
  deps: Partial<PartMoveDeps> = {},
): Promise<PartMoveOutcome> {
  const d = { ...moveDeps, ...deps };
  const ok = await d.write(item.id, item.user_id, after, before);
  if (!ok) throw new ProgressConflictError(posOf({ current_season: before.current_season, current_episode: before.current_episode }));
  await d.log({
    user_id: item.user_id, media_id: item.id, field: 'current_episode',
    from_value: before.current_episode, to_value: after.current_episode, season: after.current_season,
    kind: opts.kind ?? 'log', part_key: opts.partKey,
  });
  return { wrote: true, before, after };
}
