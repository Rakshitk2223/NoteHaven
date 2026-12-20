// Media v2 · the bulk-change journal (migration 29's media_bulk_journal) and its
// one Undo. Every bulk change (the Tachimanga import today; Phase 2 linking and
// cover passes later) writes a before/after per row BEFORE it's reported done, so
// "Undo last bulk change" is a single compare-and-swap restore:
//   · op 'update' → put `before` back, only where the row still holds `after`.
//   · op 'insert' → the change created the row; delete it, under the same guard.
// A row changed since (a +1 logged after the import, an edit) is skipped and
// counted, never clobbered. Undo is append-only for History: a progress restore
// writes its own kind='undo' rows. Journal rows are only ever marked undone.
import { supabase } from '@/integrations/supabase/client';
import { appendProgressLog, posOf, PROGRESS_COLS } from '@/lib/media-progress-write';

/** 'category': a category move or rename (migration 31 widened the journal's CHECK).
 *  'merge' and 'status' (a soft merge; a bulk status change): migration 34. */
export type BulkKind = 'link' | 'import' | 'cover' | 'category' | 'merge' | 'status';

export interface JournalEntry {
  media_id: number;
  op: 'update' | 'insert';
  /** The stored values of exactly the columns the change wrote ({} for an insert). */
  before: Record<string, unknown>;
  /** What the change wrote. Undo only acts while the row still matches this. */
  after: Record<string, unknown>;
}

export interface BulkBatch {
  batch_id: string;
  kind: BulkKind;
  created_at: string;
  rows: number;
}

export interface UndoOutcome {
  restored: number;
  removed: number;
  /** Changed since the bulk change: left as they are. */
  skipped: number;
  /** The title itself was deleted since: nothing to put back (not "changed"). */
  deleted: number;
  failed: number;
}

// Timestamps come back from Postgres in another text form than the one we wrote,
// so an equality guard on them would always miss. They're bookkeeping, not user
// values; they're restored, but not compared.
// JSON columns (alt_ids) can't be equality-guarded through PostgREST either.
// last_known_latest_chapter is bookkeeping the library-update pass moves on its
// own within hours: guarding on it would make a link Undo skip everything.
export const UNGUARDED_COLUMNS = new Set([
  'last_activity_at', 'reader_checked_at', 'latest_checked_at', 'latest_changed_at', 'linked_at', 'updated_at', 'alt_ids',
  'last_known_latest_chapter',
]);

const CHUNK = 500;

/**
 * An entry's undo is only safe with at least one comparable column in `after`:
 * without one the guard is empty, and undo would delete or rewrite the row by id
 * alone, whatever he changed since.
 */
export const hasGuard = (after: Record<string, unknown>): boolean =>
  Object.keys(after).some((k) => !UNGUARDED_COLUMNS.has(k));

export const newBatchId = (): string => crypto.randomUUID();

/**
 * Can this session write the journal right now? The weekly import's safeguard
 * instead of a manual export: no journal, no apply (every change it makes must
 * have its Undo). A cheap read of his own rows; false on any error.
 */
export async function journalReachable(): Promise<boolean> {
  try {
    const { error } = await supabase.from('media_bulk_journal' as never).select('id').limit(1);
    return !error;
  } catch {
    return false;
  }
}

/** Record a bulk change. Throws on failure: a change that can't be undone must not be reported as done. */
export async function writeJournal(batchId: string, kind: BulkKind, entries: JournalEntry[]): Promise<void> {
  const unguarded = entries.filter((e) => !hasGuard(e.after));
  if (unguarded.length) throw new Error(`${unguarded.length} journal entr${unguarded.length === 1 ? 'y has' : 'ies have'} nothing to guard an undo on`);
  for (let i = 0; i < entries.length; i += CHUNK) {
    const rows = entries.slice(i, i + CHUNK).map((e) => ({ batch_id: batchId, kind, ...e }));
    const { error } = await supabase.from('media_bulk_journal' as never).insert(rows as never);
    if (error) throw error;
  }
}

/**
 * How many of a batch's entries Undo could still put back (pure): the title
 * still exists and still holds every guarded value the change wrote. Deleted
 * titles and rows he changed since don't count.
 */
export function restorableCount(
  entries: ReadonlyArray<Pick<JournalEntry, 'media_id' | 'after'>>,
  current: ReadonlyMap<number, Record<string, unknown>>,
): number {
  const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null) || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  return entries.filter((e) => {
    const row = current.get(e.media_id);
    if (!row || !hasGuard(e.after)) return false;
    return Object.entries(e.after).every(([k, v]) => UNGUARDED_COLUMNS.has(k) || same(row[k], v));
  }).length;
}

/** A batch's open entries and the titles they touch, read for restorableCount. */
async function restorableIn(batchId: string): Promise<number> {
  const { data, error } = await supabase.from('media_bulk_journal' as never)
    .select('media_id, after').eq('batch_id', batchId).is('undone_at', null).limit(2000);
  if (error) throw error;
  const entries = (data ?? []) as unknown as Array<Pick<JournalEntry, 'media_id' | 'after'>>;
  const cols = new Set<string>(['id']);
  for (const e of entries) for (const k of Object.keys(e.after ?? {})) if (!UNGUARDED_COLUMNS.has(k)) cols.add(k);
  // Migration 33: an entry whose title was deleted keeps media_id null (nothing to restore).
  const ids = [...new Set(entries.map((e) => e.media_id).filter((m): m is number => m != null))];
  const current = new Map<number, Record<string, unknown>>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data: rows, error: e2 } = await supabase.from('media_tracker').select([...cols].join(', ') as never).in('id', ids.slice(i, i + 200));
    if (e2) throw e2;
    for (const r of (rows ?? []) as unknown as Array<Record<string, unknown>>) current.set(r.id as number, r);
  }
  return restorableCount(entries, current);
}

/** Batches looked at before giving up (each costs a couple of reads). */
const UNDO_LOOKBACK = 10;

/**
 * The newest change of ANY kind that hasn't been undone and still has something
 * to put back, or null. A single cover pick counts (since a pick journals its pin,
 * its Undo works after the toast is gone); an older pick that journaled no pin
 * holds nothing restorable and is passed over.
 */
export async function latestUndoableBatch(): Promise<BulkBatch | null> {
  const { data, error } = await supabase
    .from('media_bulk_journal' as never)
    .select('batch_id, kind, created_at')
    .is('undone_at', null)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error || !data?.length) return null;
  const seen = new Set<string>();
  for (const r of data as unknown as Array<Omit<BulkBatch, 'rows'>>) {
    if (seen.has(r.batch_id)) continue;
    seen.add(r.batch_id);
    if (seen.size > UNDO_LOOKBACK) break;
    const { count } = await supabase
      .from('media_bulk_journal' as never)
      .select('id', { count: 'exact', head: true })
      .eq('batch_id', r.batch_id)
      .is('undone_at', null);
    // A batch with nothing Undo could still put back (its titles deleted, or all changed since)
    // isn't offered: the previous one is. Its journal rows stay as they are.
    let rows: number;
    try { rows = await restorableIn(r.batch_id); } catch { rows = count ?? 0; }
    if (rows === 0) continue;
    return { ...r, rows };
  }
  return null;
}

// ---------------------------------------------------------------------------
// "Restore previous cover" (the title sheet): one title's last cover change
// ---------------------------------------------------------------------------

/** How long a title sheet offers "Restore previous cover" after a cover change. */
export const COVER_RESTORE_WINDOW_MS = 7 * 24 * 3600_000;

const COVER_COLS = new Set(['cover_image', 'cover_origin', 'cover_pinned']);

/** An entry that changed this title's cover and nothing else (a pick, a fix, an import's cover). */
export const isCoverOnly = (e: Pick<JournalEntry, 'op' | 'after'>) =>
  e.op === 'update' && 'cover_image' in (e.after ?? {}) && Object.keys(e.after).every((k) => COVER_COLS.has(k));

export interface CoverChangeEntry { id: number; kind: BulkKind; entry: JournalEntry; created_at: string }

/**
 * Pure: of a title's open journal entries (newest first), its last cover change,
 * if the title still shows exactly what that change wrote. Never an older one:
 * once he has changed the cover again, the change before isn't "previous".
 */
export function lastCoverChangeOf(
  rows: ReadonlyArray<StoredEntry & { created_at: string }>,
  current: Record<string, unknown>,
): CoverChangeEntry | null {
  const last = rows.find((r) => isCoverOnly(r));
  if (!last || last.media_id == null) return null;
  const ok = restorableCount([last], new Map([[last.media_id, current]])) === 1;
  return ok ? { id: last.id, kind: last.kind, entry: last, created_at: last.created_at } : null;
}

/** This title's last cover change inside the window that Undo could still put back, or null. */
export async function lastCoverChange(mediaId: number, current: Record<string, unknown>): Promise<CoverChangeEntry | null> {
  const since = new Date(Date.now() - COVER_RESTORE_WINDOW_MS).toISOString();
  const { data, error } = await supabase
    .from('media_bulk_journal' as never)
    .select('id, kind, op, media_id, before, after, created_at')
    .eq('media_id', mediaId)
    .is('undone_at', null)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(5);
  if (error) throw error;
  return lastCoverChangeOf((data ?? []) as unknown as Array<StoredEntry & { created_at: string }>, { ...current, id: mediaId });
}

/**
 * Put ONE title's cover change back (compare-and-swap, like any Undo) and close
 * only that entry: the rest of its batch (a "Fix all", an import) stays undoable.
 */
export async function restoreCoverChange(c: CoverChangeEntry): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  if (!userId) throw new Error('Not signed in');
  const r = await restoreEntry(c.entry, c.kind, userId);
  if (r !== 'restored') return false;
  const { error } = await supabase.from('media_bulk_journal' as never)
    .update({ undone_at: new Date().toISOString() } as never).in('id', [c.id]);
  if (error) console.error('Could not mark the cover change undone:', error);
  return true;
}

// Structural type for a filter chain whose column names are runtime values.
type Guarded = {
  eq(col: string, v: unknown): Guarded;
  is(col: string, v: null): Guarded;
  select(cols: string): PromiseLike<{ data: unknown[] | null; error: unknown }>;
};

/** The row still holds what the change wrote (bookkeeping timestamps aside). */
function guardOn(q: Guarded, after: Record<string, unknown>): Guarded {
  for (const [k, v] of Object.entries(after)) {
    if (UNGUARDED_COLUMNS.has(k)) continue;
    q = v === null || v === undefined ? q.is(k, null) : q.eq(k, v);
  }
  return q;
}

interface StoredEntry extends JournalEntry {
  id: number;
  kind: BulkKind;
}

/**
 * Put one entry back, compare-and-swap: 'restored' (update), 'removed' (insert),
 * or 'skipped' (changed since, or nothing to guard on). Throws on a request error.
 */
export async function restoreEntry(e: JournalEntry, kind: BulkKind, userId: string): Promise<'restored' | 'removed' | 'skipped'> {
  // Never act without a guard (a row written before hasGuard existed, say), and
  // never on an entry whose title was deleted (migration 33 keeps it, media_id null).
  if (!hasGuard(e.after) || e.media_id == null) return 'skipped';
  if (e.op === 'insert') {
    // The change created this title: remove it, unless it's been touched since.
    // Tags live in media_tags (deleting would cascade them away): any tag = his now.
    const { count, error: tagErr } = await supabase.from('media_tags').select('media_id', { count: 'exact', head: true }).eq('media_id', e.media_id);
    if (tagErr) throw tagErr;
    if ((count ?? 0) > 0) return 'skipped';
    const q = guardOn(
      supabase.from('media_tracker').delete().eq('id', e.media_id).eq('user_id', userId) as unknown as Guarded,
      e.after,
    );
    const { data, error } = await q.select('id');
    if (error) throw error;
    return data?.length ? 'removed' : 'skipped';
  }
  const q = guardOn(
    supabase.from('media_tracker').update(e.before as never).eq('id', e.media_id).eq('user_id', userId) as unknown as Guarded,
    e.after,
  );
  const { data, error } = await q.select('id');
  if (error) throw error;
  if (!data?.length) return 'skipped';
  // The activity trigger (00 baseline) stamps NOW() on any progress / rating / status change, even
  // in the UPDATE that also sets last_activity_at. Written alone it's left be: put his own time back,
  // guarded on what was just restored.
  if (e.before && 'last_activity_at' in e.before) {
    const restored = Object.fromEntries(Object.entries(e.before).filter(([k]) => k !== 'last_activity_at'));
    const back = guardOn(
      supabase.from('media_tracker').update({ last_activity_at: e.before.last_activity_at } as never)
        .eq('id', e.media_id).eq('user_id', userId) as unknown as Guarded,
      restored,
    );
    const { error: atErr } = await back.select('id');
    if (atErr) console.error('Could not put last activity back:', atErr);
  }
  // History is append-only: a progress restore gets its own undo rows.
  if (PROGRESS_COLS.some((c) => c in e.after)) {
    const pick = (o: Record<string, unknown>) =>
      Object.fromEntries(PROGRESS_COLS.filter((c) => c in e.after).map((c) => [c, (o[c] ?? null) as number | null]));
    void appendProgressLog(
      { id: e.media_id, user_id: userId },
      posOf(pick(e.after)),
      posOf(pick(e.before)),
      'undo',
      kind === 'import' ? 'tachimanga' : undefined,
    );
  }
  return 'restored';
}

/** Roll back changes that never reached the journal (e.g. its insert failed). Best-effort, CAS. */
export async function restoreEntries(entries: JournalEntry[], kind: BulkKind, userId: string): Promise<UndoOutcome> {
  const out: UndoOutcome = { restored: 0, removed: 0, skipped: 0, deleted: 0, failed: 0 };
  for (const e of entries) {
    try { out[await restoreEntry(e, kind, userId)] += 1; } catch { out.failed += 1; }
  }
  return out;
}

/** A skipped entry's title is gone (media_id null since migration 33, or no such row). Unsure = false. */
async function titleDeleted(mediaId: number | null, userId: string): Promise<boolean> {
  if (mediaId == null) return true;
  try {
    const { data, error } = await supabase.from('media_tracker').select('id').eq('id', mediaId).eq('user_id', userId).limit(1);
    return !error && Array.isArray(data) && data.length === 0;
  } catch { return false; }
}

/** The Undo toast's line (pure): only the parts that happened. */
export function undoSummary(u: UndoOutcome): string {
  return [
    `${u.restored + u.removed} put back`,
    u.skipped ? `${u.skipped} changed since, left alone` : '',
    u.deleted ? `${u.deleted} deleted since` : '',
  ].filter(Boolean).join(' · ');
}

/** Undo one batch, row by row, compare-and-swap. */
export async function undoBatch(batchId: string): Promise<UndoOutcome> {
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  if (!userId) throw new Error('Not signed in');

  const entries: StoredEntry[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('media_bulk_journal' as never)
      .select('id, kind, op, media_id, before, after')
      .eq('batch_id', batchId)
      .is('undone_at', null)
      .order('id')
      .range(from, from + 999);
    if (error) throw error;
    const page = (data ?? []) as unknown as StoredEntry[];
    entries.push(...page);
    if (page.length < 1000) break;
  }

  const out: UndoOutcome = { restored: 0, removed: 0, skipped: 0, deleted: 0, failed: 0 };
  const handled: number[] = [];
  const unlinked: number[] = [];
  for (const e of entries) {
    try {
      const r = await restoreEntry(e, e.kind, userId);
      out[r === 'skipped' && (await titleDeleted(e.media_id, userId)) ? 'deleted' : r] += 1;
      if (r === 'restored' && e.kind === 'link') unlinked.push(e.media_id);
      // A removed title's entry: before migration 33 it went with the row (CASCADE)
      // and this marks nothing; after 33 it stays (media_id null) and is closed here.
      handled.push(e.id);
    } catch (err) {
      console.error('Bulk undo failed for one row:', err);
      out.failed += 1;
    }
  }

  // An undone link is undecided again: its proposal goes back to the queue / auto list.
  for (let i = 0; i < unlinked.length; i += CHUNK) {
    const { error } = await supabase.from('media_link_proposals' as never)
      .update({ decision: null, decided_at: null } as never).in('media_id', unlinked.slice(i, i + CHUNK));
    if (error) console.error('Could not reopen proposals after undo:', error);
  }

  // Close the batch: every row we acted on or had to skip is done with (a skipped
  // row can't be undone later either). Failed rows stay open for a retry.
  for (let i = 0; i < handled.length; i += CHUNK) {
    const { error } = await supabase
      .from('media_bulk_journal' as never)
      .update({ undone_at: new Date().toISOString() } as never)
      .in('id', handled.slice(i, i + CHUNK));
    if (error) console.error('Could not mark journal rows undone:', error);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Naming the batch an Undo will undo (no silent fall-through to an older one)
// ---------------------------------------------------------------------------

const KIND_LABEL: Record<BulkKind, string> = { import: 'Reader import', link: 'Linking', cover: 'Cover change', category: 'Category move', merge: 'Merge', status: 'Status change' };

/** The Media ⋯ row for the batch Undo would take back: "Undo last status change · 230 titles" (pure). */
export function undoMenuLabel(kind: BulkKind, rows: number): string {
  return `Undo last ${KIND_LABEL[kind].toLowerCase()} · ${rows.toLocaleString()} title${rows === 1 ? '' : 's'}`;
}

export interface UndoPrompt {
  title: string;
  body: string;
  /** This batch is OLDER than one already undone this session (an insert-only batch leaves no rows after its undo). */
  older: boolean;
}

/**
 * What the Undo confirm says (pure): the kind, the date and time, how many
 * titles; and, when an Undo earlier this session already took a newer change
 * back, that this one is the change BEFORE it.
 */
export function undoPrompt(b: BulkBatch, lastUndoneAt: string | null, fmt: (iso: string) => string): UndoPrompt {
  const n = `${b.rows} title${b.rows === 1 ? '' : 's'}`;
  const older = !!lastUndoneAt && Date.parse(b.created_at) < Date.parse(lastUndoneAt);
  return {
    title: `Undo the ${KIND_LABEL[b.kind].toLowerCase()} from ${fmt(b.created_at)}?`,
    body: older
      ? `This is an OLDER change than the one you just undid: ${KIND_LABEL[b.kind]}, ${n}, ${fmt(b.created_at)}. Titles changed since are left alone.`
      : `${KIND_LABEL[b.kind]} · ${n} · ${fmt(b.created_at)}. Titles changed since are left alone.`,
    older,
  };
}
