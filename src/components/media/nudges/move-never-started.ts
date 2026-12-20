/**
 * The bulk write behind the tidy offer: Watching → Plan to Watch for the given ids, in chunks.
 * Each chunk is a compare-and-swap on the status he saw (Watching), journaled
 * (media_bulk_journal kind 'status', migration 34) right after its write; a chunk that can't be
 * journaled is put back, so nothing is reported moved without its Undo (undoBatch).
 *
 * His last_activity_at survives the move: the activity trigger (00 baseline,
 * media_tracker_touch_activity) stamps NOW() on any status change, which would make one of these
 * titles his hero and put all of them on top of "Last read". So each chunk reads the times first,
 * and after the status write sets them back with a second UPDATE of that column alone (the
 * trigger leaves it be), guarded on id + the new status.
 */
import { supabase } from '@/integrations/supabase/client';
import { newBatchId, restoreEntries, writeJournal, type JournalEntry } from '@/lib/media-bulk';
import { FROM_STATUS, TO_STATUS, byActivity, statusEntries } from './never-started';

export const STATUS_CHUNK = 50;

export interface StatusMoveOutcome { batchId: string; moved: number; skipped: number; failed: number; movedIds: number[] }

export interface StatusMoveDeps {
  userId: () => Promise<string>;
  /** last_activity_at of the ids still Watching, read just before the write. */
  activity: (userId: string, ids: number[]) => Promise<Map<number, string | null>>;
  /** CAS: status = to where id in ids and status = from; returns the ids updated. */
  update: (userId: string, ids: number[]) => Promise<number[]>;
  /** last_activity_at = at where id in ids and status = to (the column alone: no trigger bump). */
  restamp: (userId: string, at: string, ids: number[]) => Promise<void>;
  journal: (batchId: string, entries: JournalEntry[]) => Promise<void>;
  rollback: (entries: JournalEntry[], userId: string) => Promise<unknown>;
}

const defaultDeps: StatusMoveDeps = {
  userId: async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) throw new Error('Not signed in');
    return session.user.id;
  },
  activity: async (userId, ids) => {
    const { data, error } = await supabase.from('media_tracker').select('id, last_activity_at')
      .eq('user_id', userId).in('id', ids).eq('status', FROM_STATUS);
    if (error) throw error;
    return new Map((data ?? []).map((r) => [(r as { id: number }).id, (r as { last_activity_at: string | null }).last_activity_at]));
  },
  update: async (userId, ids) => {
    const { data, error } = await supabase.from('media_tracker').update({ status: TO_STATUS } as never)
      .eq('user_id', userId).in('id', ids).eq('status', FROM_STATUS).select('id');
    if (error) throw error;
    return (data ?? []).map((r) => (r as { id: number }).id);
  },
  restamp: async (userId, at, ids) => {
    const { error } = await supabase.from('media_tracker').update({ last_activity_at: at } as never)
      .eq('user_id', userId).in('id', ids).eq('status', TO_STATUS);
    if (error) throw error;
  },
  journal: (batchId, entries) => writeJournal(batchId, 'status', entries),
  rollback: (entries, userId) => restoreEntries(entries, 'status', userId),
};

export async function moveNeverStarted(ids: readonly number[], deps: Partial<StatusMoveDeps> = {}): Promise<StatusMoveOutcome> {
  const d = { ...defaultDeps, ...deps };
  const userId = await d.userId();
  const out: StatusMoveOutcome = { batchId: newBatchId(), moved: 0, skipped: 0, failed: 0, movedIds: [] };
  for (let i = 0; i < ids.length; i += STATUS_CHUNK) {
    const chunk = ids.slice(i, i + STATUS_CHUNK);
    let was: Map<number, string | null>;
    let done: number[];
    // No times, no move: a status write without them would bump all of these to "just now".
    try { was = await d.activity(userId, chunk); } catch { out.failed += chunk.length; continue; }
    try { done = await d.update(userId, chunk); } catch { out.failed += chunk.length; continue; }
    for (const [at, group] of byActivity(done, was)) {
      // Best-effort: a time that can't be put back leaves a title on top of Last read, nothing worse.
      try { await d.restamp(userId, at, group); } catch (e) { console.error('Could not put last activity back:', e); }
    }
    const entries = statusEntries(done, was);
    if (entries.length) {
      try {
        await d.journal(out.batchId, entries);
      } catch {
        await d.rollback(entries, userId).catch(() => undefined);
        out.failed += entries.length;
        out.skipped += chunk.length - done.length;
        continue;
      }
    }
    out.moved += done.length;
    out.skipped += chunk.length - done.length;
    out.movedIds.push(...done);
  }
  return out;
}
