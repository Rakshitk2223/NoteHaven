// Media · the one-time merge pass, part 2: apply the pairs he approved (a soft
// merge, migration 34). His principle: a clean-up run once, not a Merge button.
//
// Per pair, in this order, every write a compare-and-swap on what was just read:
//   1. read both rows; both still live (merged_into null), the pick recomputed
//      from what's there now (planMerge, his keepId, his title if he gave one);
//   2. the other row: merged_into = kept id, and its link let go (Remove link's
//      fields), guarded on merged_into null and the link it held;
//   3. the kept row: his English title, and the other row's link when only that
//      one had a link (copied as the update pass left it: the same work);
//   4. the kept row's progress: the higher of the two, through casProgressWrite
//      (an explicit target, so it's logged, and a race is a conflict, not a clobber);
//   5. the kept row's last_activity_at: the later of the two rows' own times, not
//      "now" (the activity trigger stamps NOW() on a progress change, so this is
//      a second update of that column alone, as in the 230 move);
//   6. both rows journaled in the pass's ONE batch (kind 'merge') before the pair
//      counts as merged; a pair that can't be journaled is put back and the pass
//      stops (no journal, no more merges). A pair that fails midway is put back too.
// Undo is undoBatch(batchId) as it stands: merged_into back to null, the link,
// title and progress back (the progress restore logs its own 'undo' row), and
// last_activity_at back to the kept row's own time.
//
// The merged-away row keeps everything else (title, status, progress, History,
// cover, tags), so nothing is lost and Undo re-inserts nothing.
import { supabase } from '@/integrations/supabase/client';
import { newBatchId, restoreEntries, writeJournal, type JournalEntry } from '@/lib/media-bulk';
import { casProgressWrite, posOf, PROGRESS_COLS, ProgressConflictError, type ProgressPlan } from '@/lib/media-progress-write';
import { RELEASE } from '@/components/media/link/move-link';
import { comparePosition, planMerge, type DupRow, type MergePlan } from '@/lib/media-duplicates';
import type { ProgressPosition } from '@/lib/media-progress';

/** One pair he approved. `title` overrides the display name the plan picks. */
export interface MergeRequest { keepId: number; otherId: number; title?: string }

export type MergeResultKind = 'merged' | 'changed' | 'failed';

export interface MergeResult {
  keepId: number;
  otherId: number;
  outcome: MergeResultKind;
  /** 'gone': a row was deleted or already merged; 'moved': a row changed since it was read. */
  why?: 'gone' | 'moved' | 'error' | 'journal';
}

export interface MergePassOutcome {
  /** The pass's one journal batch (Undo = undoBatch(batchId)); null when nothing was merged. */
  batchId: string | null;
  merged: number;
  changed: number;
  failed: number;
  /** The pass stopped early (the journal couldn't be written); later pairs weren't tried. */
  stopped: boolean;
  results: MergeResult[];
}

/** The columns read for a pair: what the plan needs, the guards, and the link a move copies. */
export const MERGE_COLS = [
  'id', 'title', 'type', 'status', 'link_status', 'source', 'source_id', 'alt_ids', 'linked_at',
  'structure_source', 'structure_id', 'last_known_latest_chapter', 'last_known_latest_season',
  'last_known_latest_episode', 'latest_checked_at', 'latest_changed_at',
  'current_season', 'current_episode', 'current_chapter', 'last_activity_at', 'merged_into',
] as const;

export type MergeRow = DupRow & Record<string, unknown>;

/** The link fields a move copies to the kept row: Remove link's list, set to the other row's values. */
const LINK_COLS = Object.keys(RELEASE);

export interface MergeDeps {
  userId: () => Promise<string>;
  read: (userId: string, ids: number[]) => Promise<Map<number, MergeRow>>;
  /** UPDATE … SET patch WHERE id AND user AND every guard column equals (null = IS NULL); true when a row changed. */
  update: (userId: string, id: number, patch: Record<string, unknown>, guard: Record<string, unknown>) => Promise<boolean>;
  progress: typeof casProgressWrite;
  /** last_activity_at = at, alone (the trigger leaves it be), guarded on the progress just written. */
  restamp: (userId: string, id: number, at: string, guard: Record<string, unknown>) => Promise<void>;
  /** Tag ids on a title. */
  tagsOf: (id: number) => Promise<number[]>;
  addTags: (id: number, tagIds: number[]) => Promise<void>;
  journal: (batchId: string, entries: JournalEntry[]) => Promise<void>;
  rollback: (entries: JournalEntry[], userId: string) => Promise<unknown>;
  newBatchId: () => string;
}

const guarded = <Q extends { eq: (k: string, v: unknown) => Q; is: (k: string, v: null) => Q }>(q: Q, guard: Record<string, unknown>): Q => {
  let g = q;
  for (const [k, v] of Object.entries(guard)) g = v == null ? g.is(k, null) : g.eq(k, v);
  return g;
};

const defaultDeps: MergeDeps = {
  userId: async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) throw new Error('Not signed in');
    return session.user.id;
  },
  read: async (userId, ids) => {
    const { data, error } = await supabase.from('media_tracker').select(MERGE_COLS.join(', ') as never)
      .eq('user_id', userId).in('id', ids);
    if (error) throw error;
    return new Map(((data ?? []) as unknown as MergeRow[]).map((r) => [r.id, r]));
  },
  update: async (userId, id, patch, guard) => {
    const q = guarded(supabase.from('media_tracker').update(patch as never).eq('id', id).eq('user_id', userId) as never, guard) as unknown as
      { select: (c: string) => Promise<{ data: unknown[] | null; error: unknown }> };
    const { data, error } = await q.select('id');
    if (error) throw error;
    return !!data?.length;
  },
  progress: casProgressWrite,
  restamp: async (userId, id, at, guard) => {
    const q = guarded(supabase.from('media_tracker').update({ last_activity_at: at } as never).eq('id', id).eq('user_id', userId) as never, guard) as unknown as
      { select: (c: string) => Promise<{ error: unknown }> };
    const { error } = await q.select('id');
    if (error) throw error;
  },
  tagsOf: async (id) => {
    const { data, error } = await supabase.from('media_tags').select('tag_id').eq('media_id', id);
    if (error) throw error;
    return (data ?? []).map((r) => (r as { tag_id: number }).tag_id);
  },
  addTags: async (id, tagIds) => {
    const { error } = await supabase.from('media_tags').insert(tagIds.map((tag_id) => ({ media_id: id, tag_id })) as never);
    if (error) throw error;
  },
  journal: (batchId, entries) => writeJournal(batchId, 'merge', entries),
  rollback: (entries, userId) => restoreEntries(entries, 'merge', userId),
  newBatchId,
};

const isLinked = (r: MergeRow) => r.link_status === 'linked' && !!r.source && !!r.source_id;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const later = (a: string | null | undefined, b: string | null | undefined): string | null => {
  const x = Date.parse(a ?? ''), y = Date.parse(b ?? '');
  if (!Number.isFinite(x)) return Number.isFinite(y) ? b! : null;
  return Number.isFinite(y) && y > x ? b! : a!;
};

/** The guard on the link a row holds (what step 2 / 3 compare on). */
const linkGuard = (r: MergeRow) => ({ link_status: r.link_status ?? null, source: r.source ?? null, source_id: r.source_id ?? null });

/** What the other row's write is: merged_into, plus its link let go (pure). */
export function otherWrite(other: MergeRow, keepId: number): { patch: Record<string, unknown>; before: Record<string, unknown> } {
  const patch: Record<string, unknown> = { merged_into: keepId };
  const before: Record<string, unknown> = { merged_into: null };
  if (isLinked(other)) {
    for (const [k, v] of Object.entries(RELEASE)) {
      if (k in other && !same(other[k], v)) { patch[k] = v; before[k] = other[k] ?? null; }
    }
  }
  return { patch, before };
}

/** What the kept row's first write is: the display name and a moved link (pure). Empty when neither changes. */
export function keptWrite(keep: MergeRow, other: MergeRow, plan: MergePlan): { patch: Record<string, unknown>; before: Record<string, unknown> } {
  const patch: Record<string, unknown> = {};
  const before: Record<string, unknown> = {};
  const set = (k: string, v: unknown) => { if (!same(keep[k], v)) { patch[k] = v ?? null; before[k] = keep[k] ?? null; } };
  if (plan.title !== keep.title) set('title', plan.title);
  if (plan.moveLink) {
    for (const k of LINK_COLS) set(k, other[k] ?? null);
    // One show's structure goes with its link, unless the kept row already has its own.
    if (!keep.structure_id && other.structure_id) { set('structure_source', other.structure_source); set('structure_id', other.structure_id); }
  }
  return { patch, before };
}

/**
 * Explicit target: the higher place, taken whole. A target with no season is season 1,
 * so a kept "S1" isn't rewritten to "no season" for nothing.
 */
const toPlace = (target: ProgressPosition): ProgressPlan => (base) => {
  const field = target.current_chapter != null && target.current_episode == null ? 'current_chapter' : 'current_episode';
  const patch: Partial<ProgressPosition> = { ...target };
  if (target.current_season == null && base.current_season === 1) delete patch.current_season;
  return { patch, field, clamped: false, rolledOver: false };
};

async function mergeOne(d: MergeDeps, userId: string, batchId: string, req: MergeRequest): Promise<MergeResult> {
  const base = { keepId: req.keepId, otherId: req.otherId };
  if (req.keepId === req.otherId) return { ...base, outcome: 'changed', why: 'gone' };
  let rows: Map<number, MergeRow>;
  try { rows = await d.read(userId, [req.keepId, req.otherId]); } catch { return { ...base, outcome: 'failed', why: 'error' }; }
  const keep = rows.get(req.keepId), other = rows.get(req.otherId);
  if (!keep || !other || keep.merged_into != null || other.merged_into != null) return { ...base, outcome: 'changed', why: 'gone' };

  const plan = planMerge(keep, other, keep.id);
  if (req.title && req.title.trim()) plan.title = req.title.trim();
  const done: JournalEntry[] = [];
  // `done` is newest first (the kept row's writes, then the other row's): put back in that order.
  const putBack = async () => { if (done.length) await d.rollback(done, userId).catch(() => undefined); };

  try {
    // 2. The other row steps aside.
    const o = otherWrite(other, keep.id);
    if (!(await d.update(userId, other.id, o.patch, { merged_into: null, ...linkGuard(other) }))) return { ...base, outcome: 'changed', why: 'moved' };
    done.push({ media_id: other.id, op: 'update', before: o.before, after: o.patch });

    // 3. The kept row: name and link.
    const k = keptWrite(keep, other, plan);
    const keptBefore: Record<string, unknown> = { ...k.before };
    const keptAfter: Record<string, unknown> = { ...k.patch };
    const keptEntry: JournalEntry = { media_id: keep.id, op: 'update', before: keptBefore, after: keptAfter };
    if (Object.keys(k.patch).length) {
      if (!(await d.update(userId, keep.id, k.patch, { merged_into: null, title: keep.title, ...linkGuard(keep) }))) {
        await putBack();
        return { ...base, outcome: 'changed', why: 'moved' };
      }
      done.unshift(keptEntry);
    }

    // 4. The kept row's place: the higher of the two.
    const from = posOf(keep);
    if (comparePosition(plan.progress, from) > 0) {
      const w = await d.progress({ id: keep.id, user_id: userId }, from, toPlace(plan.progress), { explicit: true });
      if (w.wrote) {
        for (const c of PROGRESS_COLS) {
          if (!same(from[c], w.result.after[c])) { keptBefore[c] = from[c]; keptAfter[c] = w.result.after[c]; }
        }
        if (!done.includes(keptEntry)) done.unshift(keptEntry);
      }
    }

    // 5. His time, not "now": the later of the two rows' own (only with a change to guard it on).
    const at = later(keep.last_activity_at, other.last_activity_at);
    if (done.includes(keptEntry) && at) {
      keptBefore.last_activity_at = keep.last_activity_at ?? null;
      keptAfter.last_activity_at = at;
      const progressNow = Object.fromEntries(PROGRESS_COLS.filter((c) => c in keptAfter).map((c) => [c, keptAfter[c]]));
      // Best-effort: a time that can't be put back leaves the title on top of Last read, nothing worse.
      try { await d.restamp(userId, keep.id, at, { merged_into: null, ...progressNow }); } catch (e) { console.error('Could not put last activity back:', e); }
    }
  } catch (e) {
    await putBack();
    return { ...base, outcome: e instanceof ProgressConflictError ? 'changed' : 'failed', why: e instanceof ProgressConflictError ? 'moved' : 'error' };
  }

  // 6. Journal the pair before it counts. Kept first, so Undo lets go of a moved link before giving it back.
  try {
    await d.journal(batchId, done);
  } catch {
    await putBack();
    return { ...base, outcome: 'failed', why: 'journal' };
  }

  // Tags: the union, best-effort.
  // shortcut: added tags aren't journaled (the journal records media_tracker columns only), so Undo
  // leaves them on the kept title; harmless while media_tags holds no rows (0 on 2026-12-20), journal
  // them (or skip the union) the day any title has a tag.
  try {
    const have = new Set(await d.tagsOf(keep.id));
    const add = (await d.tagsOf(other.id)).filter((t) => !have.has(t));
    if (add.length) await d.addTags(keep.id, add);
  } catch (e) { console.error('Could not copy tags in a merge:', e); }

  return { ...base, outcome: 'merged' };
}

/** Merge the approved pairs, as one batch. Never throws for a pair; only for no session. */
export async function mergeTitles(requests: readonly MergeRequest[], deps: Partial<MergeDeps> = {}): Promise<MergePassOutcome> {
  const d = { ...defaultDeps, ...deps };
  const userId = await d.userId();
  const batchId = d.newBatchId();
  const out: MergePassOutcome = { batchId: null, merged: 0, changed: 0, failed: 0, stopped: false, results: [] };
  // A row may be in one pair only: a second pair touching it would merge against a stale read.
  const seen = new Set<number>();
  for (const req of requests) {
    if (out.stopped) break;
    if (seen.has(req.keepId) || seen.has(req.otherId)) {
      out.results.push({ keepId: req.keepId, otherId: req.otherId, outcome: 'changed', why: 'gone' });
      out.changed += 1;
      continue;
    }
    seen.add(req.keepId); seen.add(req.otherId);
    const r = await mergeOne(d, userId, batchId, req);
    out.results.push(r);
    out[r.outcome] += 1;
    if (r.outcome === 'merged') out.batchId = batchId;
    if (r.why === 'journal') out.stopped = true;
  }
  return out;
}
