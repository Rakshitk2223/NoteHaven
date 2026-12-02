// The "Edit details…" writer: a compare-and-swap UPDATE of only the changed
// columns, guarded on the values he saw, with an Undo guarded the same way on
// what it wrote. A change made elsewhere since (another device, an import)
// is never overwritten: 'changed'.
import { supabase } from '@/integrations/supabase/client';
import type { DetailsRow } from '@/lib/media-details';

export type DetailsWrite =
  | { ok: true; undo: () => Promise<boolean> }
  | { ok: false; reason: 'changed' | 'error'; message?: string };

type Filterable = { eq(c: string, v: unknown): Filterable; is(c: string, v: null): Filterable; select(c: string): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> };

async function guardedUpdate(id: number, userId: string, set: Partial<DetailsRow>, expect: Partial<DetailsRow>): Promise<'ok' | 'changed' | { error: string }> {
  let q = supabase.from('media_tracker').update(set as never).eq('id', id).eq('user_id', userId) as unknown as Filterable;
  for (const [k, v] of Object.entries(expect)) q = v == null ? q.is(k, null) : q.eq(k, v);
  const { data, error } = await q.select('id');
  if (error) return { error: error.message };
  return data?.length ? 'ok' : 'changed';
}

export async function saveDetails(id: number, before: DetailsRow, patch: Partial<DetailsRow>): Promise<DetailsWrite> {
  const keys = Object.keys(patch) as Array<keyof DetailsRow>;
  if (!keys.length) return { ok: true, undo: async () => true };
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return { ok: false, reason: 'error', message: 'Not signed in' };
  const was = Object.fromEntries(keys.map((k) => [k, before[k] ?? null])) as Partial<DetailsRow>;
  const r = await guardedUpdate(id, uid, patch, was);
  if (r === 'changed') return { ok: false, reason: 'changed' };
  if (r !== 'ok') return { ok: false, reason: 'error', message: r.error };
  return { ok: true, undo: async () => (await guardedUpdate(id, uid, was, patch)) === 'ok' };
}
