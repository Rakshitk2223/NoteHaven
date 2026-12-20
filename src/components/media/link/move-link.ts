// "Move it here": the work he picked for one title is held by another of his titles
// (an anime's special got the show's link, say). One work, one title, so the link
// MOVES: the holder lets go and this title takes it, as one journaled batch whose
// Undo (undoBatch) puts both back.
//
//   read both rows → the holder still holds that work? → unlink it (compare-and-swap
//   on that link) → link this title (linkEntry, from the result in hand, guarded) →
//   journal both (kind 'link') → done. Any step that fails puts back what was done.
//
// The holder keeps everything he owns: title, status, progress, tags, rating and its
// cover (a cover is his poster now, pinned or not). Only the link fields and the
// source's numbers go (as Remove link does).
import { supabase } from '@/integrations/supabase/client';
import { linkEntry, readLinkRows, setStructure, type TrackerLinkRow } from '@/lib/media-link';
import { newBatchId, restoreEntries, writeJournal, type JournalEntry } from '@/lib/media-bulk';
import type { Candidate, StructureLink } from '@/lib/media-sources';

export type MoveOutcome =
  | { ok: true; batchId: string }
  /** 'not-held': the holder no longer holds that work (link this title the usual way). 'changed': a row moved since. */
  | { ok: false; reason: 'not-held' | 'changed' | 'failed' };

export interface MoveDeps {
  link: typeof linkEntry;
  structure?: typeof setStructure;
}

/** What letting go of a link writes on the holder (Remove link's fields). */
export const RELEASE: Readonly<Record<string, unknown>> = {
  source: null, source_id: null, alt_ids: null, link_status: 'unlinked', linked_at: null,
  last_known_latest_chapter: null, last_known_latest_season: null, last_known_latest_episode: null,
  latest_checked_at: null, latest_changed_at: null,
};

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Move `candidate`'s link from `fromId` (the holder) to `toId`. Never throws for a row that changed. */
export async function moveLinkHere(
  toId: number,
  fromId: number,
  candidate: Candidate,
  deps: MoveDeps = { link: linkEntry, structure: setStructure },
): Promise<MoveOutcome> {
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, reason: 'failed' };
  if (toId === fromId) return { ok: false, reason: 'not-held' };

  const rows = await readLinkRows([fromId, toId]).catch(() => null);
  if (!rows) return { ok: false, reason: 'failed' };
  const holder = rows.get(fromId), target = rows.get(toId);
  if (!target) return { ok: false, reason: 'changed' };
  if (!holder || holder.link_status !== 'linked' || holder.source !== candidate.source || holder.source_id !== candidate.source_id) {
    return { ok: false, reason: 'not-held' };
  }

  // 1. The holder lets go, only while it still holds this work.
  const was = holder as unknown as Record<string, unknown>;
  const release: Record<string, unknown> = {};
  const releasedFrom: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(RELEASE)) if (k in was && !same(was[k], v)) { release[k] = v; releasedFrom[k] = was[k] ?? null; }
  const { data: freed, error } = await supabase.from('media_tracker').update(release as never)
    .eq('id', fromId).eq('link_status', 'linked').eq('source', candidate.source).eq('source_id', candidate.source_id).select('id');
  if (error) return { ok: false, reason: 'failed' };
  if (!freed?.length) return { ok: false, reason: 'changed' };
  const holderEntry: JournalEntry = { media_id: fromId, op: 'update', before: releasedFrom, after: release };

  // 2. This title takes it, from the result in hand (details follow from the update pass).
  const putBackHolder = () => restoreEntries([holderEntry], 'link', userId).catch(() => null);
  let entry: JournalEntry;
  try {
    const res = await deps.link(toId, candidate, {
      fromProposal: true,
      before: target,
      expect: {
        title: target.title, type: target.type, link_status: target.link_status,
        cover_pinned: !!target.cover_pinned, cover_image: target.cover_image ?? null,
      },
    });
    if (res.ok === false) { await putBackHolder(); return { ok: false, reason: res.reason === 'changed' ? 'changed' : 'failed' }; }
    entry = linkedEntry(toId, target, res.written);
    const st = (candidate as Candidate & { structure?: StructureLink | null }).structure;
    if (st && deps.structure) {
      const r = await deps.structure(toId, st).catch(() => null);
      if (r && r.ok) {
        entry.before.structure_source = null; entry.before.structure_id = null;
        entry.after.structure_source = st.source; entry.after.structure_id = st.source_id;
      }
    }
  } catch {
    await putBackHolder();
    return { ok: false, reason: 'failed' };
  }

  // 3. Both in one batch before it's reported done; a batch that can't be journaled is put back.
  const batchId = newBatchId();
  const entries = [holderEntry, ...(Object.keys(entry.after).length ? [entry] : [])];
  try {
    await writeJournal(batchId, 'link', entries);
  } catch {
    await restoreEntries(entries, 'link', userId).catch(() => null);
    return { ok: false, reason: 'failed' };
  }
  return { ok: true, batchId };
}

/** The target's journal entry: what the link wrote, against the row as read (as Approve records it). */
function linkedEntry(id: number, before: TrackerLinkRow, written: Record<string, unknown>): JournalEntry {
  const was = before as unknown as Record<string, unknown>;
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(written)) {
    if (k === 'cover_pinned') continue;
    if (!same(was[k], v)) { b[k] = was[k] ?? null; a[k] = v ?? null; }
  }
  // A cover this link changed is only undone while still unpinned (a pin since is his decision).
  if ('cover_image' in a) { a.cover_pinned = false; b.cover_pinned = before.cover_pinned ?? false; }
  return { media_id: id, op: 'update', before: b, after: a };
}
