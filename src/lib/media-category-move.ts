// Moving titles between categories, and suggesting moves from hard facts.
//
//   suggestMove(row, facts)   PURE: a LINKED title whose source says it's from a
//                             country one of his categories is made for (an
//                             Anime-typed title the source calls CN → Donghua,
//                             if he has it; a Manhwa-typed comic from JP → Manga).
//                             Never guesses from the name, never moves an
//                             unlinked title, never crosses a family.
//   moveTitles(moves)         the bulk write: a compare-and-swap UPDATE of
//                             `type` per chunk, journaled (media_bulk_journal
//                             kind 'category') BEFORE it reports done; a chunk
//                             that can't be journaled is rolled back. Undo is
//                             "Undo last bulk change" (lib/media-bulk undoBatch).
//
// Renaming one of his categories is the same move for every title in it.

import { supabase } from '@/integrations/supabase/client';
import { familyOf, findType, isKnownType, kindOf, typeNames, type MediaTypeDef } from '@/lib/media-types';
import { newBatchId, restoreEntries, writeJournal, type JournalEntry } from '@/lib/media-bulk';

/** What the linked source says about a title (media_source_meta). */
export interface SourceFacts { country: string | null; format: string | null; medium: string | null }

export interface MoveRow { id: number; title: string; type: string; link_status?: string | null; status?: string | null }

/**
 * His status in the target category's words (pure): a move between a reading
 * and a watching category maps Plan to Watch ↔ Plan to Read and Watching ↔
 * Reading; Completed / Dropped / On Hold (and anything else) stay. Only between
 * two KNOWN categories: a rename's new name isn't one yet, and keeps the status.
 */
export function statusForCategory(status: string, from: string, to: string): string {
  if (!isKnownType(from) || !isKnownType(to)) return status;
  const reading = kindOf(to) === 'chapters';
  if (reading === (kindOf(from) === 'chapters')) return status;
  if (reading) return status === 'Watching' ? 'Reading' : status === 'Plan to Watch' ? 'Plan to Read' : status;
  return status === 'Reading' ? 'Watching' : status === 'Plan to Read' ? 'Plan to Watch' : status;
}

const MEDIUM_FAMILY: Record<string, string> = { comic: 'comic', anime: 'anime', screen: 'screen', novel: 'novel' };
/** Origins never used to suggest a move (his call: a US / unknown origin says nothing about the category). */
const NEVER_FROM = new Set(['US', 'XX', 'ZZ']);

/**
 * The category this title belongs in by its source's country, or null. Only
 * when a category of the SAME family is made for that country (its origin
 * lists it) and the title's current category isn't: an origin-less category
 * (Anime, Series) is never "wrong", it's just the general one.
 */
export function suggestMove(row: MoveRow, facts: SourceFacts | null, defs: readonly MediaTypeDef[] = typeNames().map((n) => findType(n)!)): string | null {
  if (row.link_status !== 'linked' || !facts) return null;
  const country = (facts.country ?? '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country) || NEVER_FROM.has(country)) return null;
  const fam = familyOf(row.type);
  if (!fam || MEDIUM_FAMILY[facts.medium ?? ''] !== fam) return null; // a medium mismatch is a link problem, not a category one
  const current = findType(row.type);
  if (current?.origin?.includes(country)) return null; // already the right one
  const kind = current?.kind;
  const fits = defs.filter((d) => d.family === fam && d.origin?.includes(country) && (!kind || d.kind === kind));
  if (fits.length !== 1) return null; // none, or two that both claim it: leave it to him
  return fits[0].name.toLowerCase() === row.type.trim().toLowerCase() ? null : fits[0].name;
}

export interface MoveSuggestion<T extends MoveRow = MoveRow> { row: T; to: string }

/** One group in the sheet: "73 in Manhua that the source calls KR → Manhwa". */
export interface MoveGroup<T extends MoveRow = MoveRow> {
  /** Stable id for the group (and for "Leave as is"). */
  key: string;
  from: string;
  to: string;
  /** What the source says (ISO country). */
  country: string;
  items: MoveSuggestion<T>[];
}

/** "Leave as is" memory key for one title and one target (pure). */
export const leaveKey = (row: Pick<MoveRow, 'id'>, to: string): string => `${row.id}>${to.toLowerCase()}`;

/**
 * Every suggestion over his library, grouped by (his category, the source's
 * country, the target), biggest group first. Titles he said "Leave as is" to
 * (for that target) never come back (pure).
 */
export function groupSuggestions<T extends MoveRow>(
  rows: readonly T[],
  factsOf: (r: T) => SourceFacts | null,
  left: ReadonlySet<string> = new Set(),
): MoveGroup<T>[] {
  const by = new Map<string, MoveGroup<T>>();
  for (const row of rows) {
    const facts = factsOf(row);
    const to = suggestMove(row, facts);
    if (!to || left.has(leaveKey(row, to))) continue;
    const country = (facts!.country ?? '').trim().toUpperCase();
    const key = `${row.type.toLowerCase()}|${country}|${to.toLowerCase()}`;
    const g = by.get(key) ?? { key, from: row.type, to, country, items: [] };
    g.items.push({ row, to });
    by.set(key, g);
  }
  return [...by.values()].sort((a, b) => b.items.length - a.items.length || a.key.localeCompare(b.key));
}

const LEAVE_KEY = 'notehaven.mediaMoveLeave:v1';

/** The titles he chose to leave where they are (per target). Browser-local, like his other Media choices. */
export function readLeftAsIs(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(LEAVE_KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch { return new Set(); }
}

export function rememberLeftAsIs(keys: Iterable<string>): void {
  try {
    const all = readLeftAsIs();
    for (const k of keys) all.add(k);
    localStorage.setItem(LEAVE_KEY, JSON.stringify([...all]));
  } catch { /* blocked storage: it just asks again next time */ }
}

// ---------------------------------------------------------------------------
// The bulk move
// ---------------------------------------------------------------------------

export const MOVE_CHUNK = 50;

export interface MoveOutcome {
  batchId: string;
  moved: number;
  /** Changed since he looked (a different type now): left alone. */
  skipped: number;
  /** Couldn't be journaled and were put back, or the write failed. */
  failed: number;
}

export interface MoveDeps {
  userId: () => Promise<string>;
  /**
   * CAS: set type = to where id in ids and type = from; returns the ids updated.
   * With a status pair, the status moves in the SAME write (guarded on the old one).
   */
  update: (userId: string, ids: number[], from: string, to: string, status?: { from: string; to: string }) => Promise<number[]>;
  journal: (batchId: string, entries: JournalEntry[]) => Promise<void>;
  rollback: (entries: JournalEntry[], userId: string) => Promise<unknown>;
}

const defaultDeps: MoveDeps = {
  userId: async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) throw new Error('Not signed in');
    return session.user.id;
  },
  update: async (userId, ids, from, to, status) => {
    let q = supabase.from('media_tracker').update((status ? { type: to, status: status.to } : { type: to }) as never)
      .eq('user_id', userId).in('id', ids).eq('type', from);
    if (status) q = q.eq('status', status.from);
    const { data, error } = await q.select('id');
    if (error) throw error;
    return (data ?? []).map((r) => (r as { id: number }).id);
  },
  journal: (batchId, entries) => writeJournal(batchId, 'category', entries),
  rollback: (entries, userId) => restoreEntries(entries, 'category', userId),
};

/**
 * Move each row to its target. Rows are grouped by (from, to) and written in
 * chunks; each chunk is journaled right after its write, and rolled back if the
 * journal insert fails, so nothing is ever reported moved without its Undo.
 */
export async function moveTitles(moves: ReadonlyArray<{ row: MoveRow; to: string }>, deps: Partial<MoveDeps> = {}): Promise<MoveOutcome> {
  const d = { ...defaultDeps, ...deps };
  const userId = await d.userId();
  const batchId = newBatchId();
  const out: MoveOutcome = { batchId, moved: 0, skipped: 0, failed: 0 };
  const groups = new Map<string, { from: string; to: string; status?: { from: string; to: string }; ids: number[] }>();
  for (const m of moves) {
    if (m.row.type === m.to) continue;
    // Across kinds (a film → a comic) the status follows: never "Plan to Watch" on a Manhwa.
    const st = m.row.status ? statusForCategory(m.row.status, m.row.type, m.to) : null;
    const status = m.row.status && st && st !== m.row.status ? { from: m.row.status, to: st } : undefined;
    const k = `${m.row.type}\u0000${m.to}\u0000${status ? `${status.from}\u0000${status.to}` : ''}`;
    const g = groups.get(k) ?? { from: m.row.type, to: m.to, status, ids: [] };
    g.ids.push(m.row.id);
    groups.set(k, g);
  }
  for (const g of groups.values()) {
    for (let i = 0; i < g.ids.length; i += MOVE_CHUNK) {
      const ids = g.ids.slice(i, i + MOVE_CHUNK);
      let done: number[];
      try { done = await d.update(userId, ids, g.from, g.to, g.status); } catch { out.failed += ids.length; continue; }
      // Undo puts both back (guarded on both).
      const before = g.status ? { type: g.from, status: g.status.from } : { type: g.from };
      const after = g.status ? { type: g.to, status: g.status.to } : { type: g.to };
      const entries: JournalEntry[] = done.map((id) => ({ media_id: id, op: 'update', before, after }));
      if (entries.length) {
        try {
          await d.journal(batchId, entries);
        } catch {
          await d.rollback(entries, userId).catch(() => undefined);
          out.failed += entries.length;
          out.skipped += ids.length - done.length;
          continue;
        }
      }
      out.moved += done.length;
      out.skipped += ids.length - done.length;
    }
  }
  return out;
}
