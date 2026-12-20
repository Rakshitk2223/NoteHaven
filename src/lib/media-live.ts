// Media · his live titles. A row merged away (migration 34: merged_into points
// at the row he kept) is not a title of his any more: every LIST of his titles
// leaves it out, through this one filter. The row itself stays (its History,
// cover and progress), so the merge can be undone.
//
//   liveTitles(q)     every list read: … WHERE merged_into IS NULL
//   foldMerged(rows)  the wall's in-memory form (one read for both): the live rows,
//                     each kept row carrying the titles merged into it (also_titles),
//                     so a search for an old name still finds it
//   mergedTargets     merged row → the row it lives on as (chains followed), for the
//                     reader import's map entries
//
// A read of one title by id (a guard, a refresh, an undo) is not a list and stays as it is.
import { supabase } from '@/integrations/supabase/client';

/** The one filter on every list of his titles. */
export function liveTitles<Q extends { is: (column: string, value: null) => Q }>(q: Q): Q {
  return q.is('merged_into', null);
}

export interface MergedRow { id: number; title: string; merged_into: number | null }

/** Merged row id → the live row it ended up in (follows A → B → C; a loop or a dangling pointer maps nowhere). Pure. */
export function mergedTargets(rows: readonly Pick<MergedRow, 'id' | 'merged_into'>[]): Map<number, number> {
  const next = new Map<number, number>();
  for (const r of rows) if (r.merged_into != null) next.set(r.id, r.merged_into);
  const out = new Map<number, number>();
  for (const id of next.keys()) {
    let at = id;
    const seen = new Set<number>([id]);
    while (next.has(at)) {
      at = next.get(at)!;
      if (seen.has(at)) { at = -1; break; }
      seen.add(at);
    }
    if (at !== -1) out.set(id, at);
  }
  return out;
}

/** Kept row id → the titles merged into it, oldest row first (pure). */
export function mergedNames(rows: readonly MergedRow[]): Map<number, string[]> {
  const targets = mergedTargets(rows);
  const out = new Map<number, string[]>();
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    const to = targets.get(r.id);
    const t = (r.title ?? '').trim();
    if (to == null || !t) continue;
    const list = out.get(to) ?? [];
    if (!list.some((x) => x.toLowerCase() === t.toLowerCase())) list.push(t);
    out.set(to, list);
  }
  return out;
}

/**
 * The live rows, each kept row with `also_titles` (the names merged into it), in the
 * input's order (pure). A kept row's own title is never repeated as an "also".
 */
export function foldMerged<T extends MergedRow>(rows: readonly T[]): Array<T & { also_titles?: string[] }> {
  const names = mergedNames(rows);
  const out: Array<T & { also_titles?: string[] }> = [];
  for (const r of rows) {
    if (r.merged_into != null) continue;
    const also = (names.get(r.id) ?? []).filter((t) => t.toLowerCase() !== (r.title ?? '').trim().toLowerCase());
    out.push(also.length ? { ...r, also_titles: also } : r);
  }
  return out;
}

/** His merged-away rows (id, title, where they went): a small read, for the import's map. */
export async function loadMergedRows(userId: string): Promise<MergedRow[]> {
  const { data, error } = await supabase.from('media_tracker').select('id, title, merged_into')
    .eq('user_id', userId).not('merged_into', 'is', null).order('id').limit(5000);
  if (error) throw error;
  return (data ?? []) as unknown as MergedRow[];
}
