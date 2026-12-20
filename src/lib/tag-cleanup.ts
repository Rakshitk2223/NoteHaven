// Tag clean-up on /tags/:name: rename, delete an unused tag, merge one tag into another.
// Writes only his own rows (RLS: tags and every *_tags table are scoped to auth.uid()).
// usage_count is kept by triggers on the junction tables (migrations 00 and 26).

import { supabase } from '@/integrations/supabase/client';
import { validateTagName, type Tag } from '@/lib/tags';
import { emptyLinks, mergePlan, TAG_JUNCTIONS, type TagLinks } from '@/lib/tag-merge';

async function userId(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) throw new Error('Not signed in');
  return session.user.id;
}

/** The things carrying a tag, per junction table (six reads in parallel). */
export async function tagLinks(tagId: number): Promise<TagLinks> {
  const out = emptyLinks();
  await Promise.all(TAG_JUNCTIONS.map(async ({ table, key }) => {
    const { data, error } = await supabase.from(table as never).select(key).eq('tag_id', tagId);
    if (error) throw error;
    out[table] = ((data ?? []) as unknown as Array<Record<string, number>>).map((r) => r[key]);
  }));
  return out;
}

/** A name he could save, or why not. Names are stored lowercase, one space between words. */
export function checkTagName(name: string, others: readonly Tag[], selfId?: number): { ok: string } | { error: string } {
  const normal = validateTagName(name);
  if (!normal) return { error: 'Use letters, numbers, spaces or hyphens, up to 30 characters.' };
  const clash = others.find((t) => t.name === normal && t.id !== selfId);
  if (clash) return { error: `“${normal}” already exists. Merge into it instead.` };
  return { ok: normal };
}

export async function renameTag(id: number, name: string): Promise<void> {
  const uid = await userId();
  const { error } = await supabase.from('tags').update({ name }).eq('id', id).eq('user_id', uid);
  if (error) throw error;
}

/**
 * Deletes a tag only while nothing carries it (re-checked here, not trusted from the screen).
 * Returns what Undo needs: the name and colour (the tag comes back with a new id).
 */
export async function deleteUnusedTag(tag: Tag): Promise<{ name: string; color: string }> {
  const links = await tagLinks(tag.id);
  if (TAG_JUNCTIONS.some((j) => links[j.table].length > 0)) throw new Error('Something still carries this tag. Merge it instead.');
  const uid = await userId();
  const { error } = await supabase.from('tags').delete().eq('id', tag.id).eq('user_id', uid);
  if (error) throw error;
  return { name: tag.name, color: tag.color };
}

export async function restoreTag(t: { name: string; color: string }): Promise<void> {
  const uid = await userId();
  const { error } = await supabase.from('tags').insert([{ user_id: uid, name: t.name, color: t.color }]);
  if (error) throw error;
}

/**
 * Merge `from` into `into`: add `into` wherever `from` is and `into` isn't, then remove the
 * `from` links, then delete `from`. Nothing is removed until every add has landed, so a
 * failure part-way loses no tag from anything, and running it again finishes the job.
 */
export async function mergeTags(from: Tag, into: Tag): Promise<void> {
  if (from.id === into.id) throw new Error('Pick a different tag to merge into.');
  const [fromLinks, intoLinks] = await Promise.all([tagLinks(from.id), tagLinks(into.id)]);
  const add = mergePlan(fromLinks, intoLinks);
  for (const { table, key } of TAG_JUNCTIONS) {
    if (add[table].length === 0) continue;
    const { error } = await supabase.from(table as never).insert(add[table].map((id) => ({ [key]: id, tag_id: into.id })) as never);
    if (error) throw error;
  }
  for (const { table } of TAG_JUNCTIONS) {
    if (fromLinks[table].length === 0) continue;
    const { error } = await supabase.from(table as never).delete().eq('tag_id', from.id);
    if (error) throw error;
  }
  const uid = await userId();
  const { error } = await supabase.from('tags').delete().eq('id', from.id).eq('user_id', uid);
  if (error) throw error;
}
