// His own Media categories (migration 31's media_categories): load, create,
// rename, delete. A category is a type name his titles carry in
// media_tracker.type, plus what it IS (kind, family, origin, tone) so the
// registry (lib/media-types) can count, search and badge it.
//
// Degrades quietly: before the table exists every call answers as if he had
// none (load → [], writes → 'needs-migration'), and the built-ins still work.
//
// Rename rewrites `type` on every title in the category, a bulk write, so it
// journals first (media_bulk_journal kind 'category', CLAUDE.md #21) and is
// undoable from "Undo last bulk change". Delete only removes an EMPTY category.

import { supabase } from '@/integrations/supabase/client';
import { moveTitles, type MoveOutcome, type MoveRow } from '@/lib/media-category-move';
import { isKnownType, BUILTIN_TYPE_NAMES, type MediaTypeDef, type TypeFamily, type TypeKind, type TypeTone } from '@/lib/media-types';

export interface MediaCategory {
  id: number;
  name: string;
  kind: TypeKind;
  family: TypeFamily;
  origin: string[] | null;
  tone: TypeTone | null;
  sort_order: number;
}

const COLS = 'id, name, kind, family, origin, tone, sort_order';

/** Postgres / PostgREST "no such table / column": migration 31 isn't there. */
export const isMissingSchema = (e: unknown): boolean => {
  const code = (e as { code?: string } | null)?.code;
  return code === '42P01' || code === 'PGRST205' || code === '42703' || code === 'PGRST204';
};

export async function loadCategories(): Promise<MediaCategory[]> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) return [];
  const { data, error } = await supabase.from('media_categories').select(COLS)
    .eq('user_id', session.user.id).order('sort_order').order('id');
  if (error) {
    if (isMissingSchema(error)) return [];
    throw error;
  }
  return (data ?? []) as unknown as MediaCategory[];
}

/** Rows → registry definitions (pure). */
export function toTypeDefs(rows: readonly MediaCategory[]): MediaTypeDef[] {
  return rows.map((r) => ({
    name: r.name,
    kind: r.kind,
    family: r.family,
    ...(r.origin?.length ? { origin: r.origin } : {}),
    tone: r.tone ?? 'neutral',
  }));
}

const BUILTIN = new Set(BUILTIN_TYPE_NAMES.map((n) => n.toLowerCase()));

/** The built-in a typed name is ("novel" → "Novel"), else null (pure): New category opens it instead. */
export function builtinNamed(name: string): string | null {
  const k = name.trim().replace(/\s+/g, ' ').toLowerCase();
  return BUILTIN_TYPE_NAMES.find((n) => n.toLowerCase() === k) ?? null;
}

/** Why a name can't be used, in his words; null when it's fine (pure). */
export function nameProblem(name: string, existing: readonly string[], except?: string): string | null {
  const n = name.trim().replace(/\s+/g, ' ');
  if (!n) return 'Give it a name.';
  if (n.length > 40) return 'Keep it under 40 characters.';
  const k = n.toLowerCase();
  if (BUILTIN.has(k)) return `${n} is already a built-in category.`;
  if (existing.some((e) => e.trim().toLowerCase() === k && e.trim().toLowerCase() !== except?.trim().toLowerCase())) return `You already have ${n}.`;
  return null;
}

export type CategoryWrite =
  | { ok: true; category: MediaCategory }
  | { ok: false; reason: 'needs-migration' | 'invalid' | 'error'; message: string };

export async function createCategory(input: Omit<MediaCategory, 'id' | 'sort_order'> & { sort_order?: number }, existing: readonly string[]): Promise<CategoryWrite> {
  const problem = nameProblem(input.name, existing);
  if (problem) return { ok: false, reason: 'invalid', message: problem };
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) return { ok: false, reason: 'error', message: 'Not signed in' };
  const row = {
    user_id: session.user.id,
    name: input.name.trim().replace(/\s+/g, ' '),
    kind: input.kind,
    family: input.family,
    origin: input.origin?.length ? input.origin.map((c) => c.toUpperCase()) : null,
    tone: input.tone ?? null,
    sort_order: input.sort_order ?? existing.length,
  };
  const { data, error } = await supabase.from('media_categories').insert([row]).select(COLS).single();
  if (error) {
    if (isMissingSchema(error)) return { ok: false, reason: 'needs-migration', message: 'Categories need the latest database update.' };
    return { ok: false, reason: 'error', message: error.message };
  }
  return { ok: true, category: data as unknown as MediaCategory };
}

/** Delete an EMPTY category. `inUse` = how many of his titles carry it (the caller counts). */
export async function deleteCategory(c: Pick<MediaCategory, 'id' | 'name'>, inUse: number): Promise<{ ok: true } | { ok: false; message: string }> {
  if (inUse > 0) return { ok: false, message: `${inUse} title${inUse === 1 ? '' : 's'} use ${c.name}. Move them first.` };
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) return { ok: false, message: 'Not signed in' };
  const { error } = await supabase.from('media_categories').delete().eq('id', c.id).eq('user_id', session.user.id);
  if (error) return { ok: false, message: isMissingSchema(error) ? 'Categories need the latest database update.' : error.message };
  return { ok: true };
}

/** A type string that's his own category (not a built-in) and still defined. */
export const isOwnCategory = (type: string): boolean => isKnownType(type) && !BUILTIN.has(type.trim().toLowerCase());

/**
 * Rename one of his categories: move every title in it first (journaled, kind
 * 'category', undoable), then rename the category itself. If the rename can't
 * be saved, the titles are moved back so nothing ends up in a category that
 * doesn't exist. `titles` = his titles in the old category (the caller has them).
 */
export async function renameCategory(
  c: Pick<MediaCategory, 'id' | 'name'>,
  to: string,
  titles: readonly MoveRow[],
  existing: readonly string[],
): Promise<{ ok: true; moved: MoveOutcome } | { ok: false; message: string }> {
  const name = to.trim().replace(/\s+/g, ' ');
  if (name === c.name) return { ok: true, moved: { batchId: '', moved: 0, skipped: 0, failed: 0 } };
  const problem = nameProblem(name, existing, c.name);
  if (problem) return { ok: false, message: problem };
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) return { ok: false, message: 'Not signed in' };
  const moved = await moveTitles(titles.map((row) => ({ row, to: name })));
  if (moved.failed) return { ok: false, message: `${moved.failed} title${moved.failed === 1 ? '' : 's'} couldn’t be moved; nothing was renamed. Undo last bulk change puts the others back.` };
  const { error } = await supabase.from('media_categories').update({ name } as never).eq('id', c.id).eq('user_id', session.user.id);
  if (error) {
    // Put the titles back under the old name (the category row still has it).
    await moveTitles(titles.map((row) => ({ row: { ...row, type: name }, to: c.name }))).catch(() => undefined);
    return { ok: false, message: isMissingSchema(error) ? 'Categories need the latest database update.' : error.message };
  }
  rememberRename(moved.batchId, { id: c.id, from: c.name, to: name });
  return { ok: true, moved };
}

// ---------------------------------------------------------------------------
// Undoing a rename: the titles (the journal) AND the category's own name
// ---------------------------------------------------------------------------

const RENAMES_KEY = 'notehaven.mediaCategoryRenames:v1';
type RenameRecord = { id: number; from: string; to: string };

function readRenames(): Record<string, RenameRecord> {
  try { const v = JSON.parse(localStorage.getItem(RENAMES_KEY) ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
function rememberRename(batchId: string, r: RenameRecord) {
  if (!batchId) return;
  try { localStorage.setItem(RENAMES_KEY, JSON.stringify({ ...readRenames(), [batchId]: r })); } catch { /* the titles' Undo still works */ }
}

/**
 * After a category batch's titles were put back ("Undo last bulk change", or
 * the rename toast): rename the category back too, guarded on the name it got.
 * The rename that was put back ({ from, to }: `to` was the new name), or null
 * when nothing was restored or this batch wasn't a rename.
 */
export async function undoCategoryRename(batchId: string): Promise<{ from: string; to: string } | null> {
  const all = readRenames();
  const r = all[batchId];
  if (!r) return null;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) return null;
  const { data, error } = await supabase.from('media_categories').update({ name: r.from } as never)
    .eq('id', r.id).eq('user_id', session.user.id).eq('name', r.to).select('id');
  if (error) return null;
  delete all[batchId];
  try { localStorage.setItem(RENAMES_KEY, JSON.stringify(all)); } catch { /* ignore */ }
  return (data ?? []).length > 0 ? { from: r.from, to: r.to } : null;
}
