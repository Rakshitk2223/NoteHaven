import { supabase } from '@/integrations/supabase/client';
import { dateToYMD } from '@/lib/date-utils';
import type { Database } from '@/integrations/supabase/types';

export type BucketStatus = 'dreaming' | 'planned' | 'achieved';

export type BucketItem = Database['public']['Tables']['bucket_list']['Row'];

export interface BucketDraft {
  title: string;
  description: string;
  category: string;
  status: BucketStatus;
  image_url: string;
  target_date: string; // YMD or ''
}

// --------------------------------------------
// Categories. Keep the keys stable (they're stored on the row); the page maps
// each to a lucide icon for the picture-less card.
// --------------------------------------------
export interface CategoryMeta {
  label: string;
}

export const BUCKET_CATEGORIES: Record<string, CategoryMeta> = {
  Travel:        { label: 'Travel' },
  Adventure:     { label: 'Adventure' },
  Skills:        { label: 'Skills' },
  Experiences:   { label: 'Experiences' },
  Health:        { label: 'Health' },
  Career:        { label: 'Career' },
  Relationships: { label: 'Relationships' },
  Finance:       { label: 'Finance' },
  Other:         { label: 'Other' },
};

export const CATEGORY_ORDER = Object.keys(BUCKET_CATEGORIES);

export function categoryMeta(category: string): CategoryMeta {
  return BUCKET_CATEGORIES[category] ?? BUCKET_CATEGORIES.Other;
}

export const STATUS_META: Record<BucketStatus, { label: string }> = {
  dreaming: { label: 'Dreaming' },
  planned:  { label: 'Planned' },
  achieved: { label: 'Lived' },
};

export const STATUS_ORDER: BucketStatus[] = ['dreaming', 'planned', 'achieved'];

// --------------------------------------------
// Data access (RLS scopes everything by user_id)
// --------------------------------------------
export async function fetchBucketItems(): Promise<BucketItem[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error('Not authenticated');

  const { data, error } = await supabase
    .from('bucket_list')
    .select('*')
    .eq('user_id', user.id)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data as BucketItem[]) || [];
}

function draftToRow(draft: BucketDraft) {
  return {
    title: draft.title.trim(),
    description: draft.description.trim() || null,
    category: draft.category,
    status: draft.status,
    image_url: draft.image_url.trim() || null,
    target_date: draft.target_date || null,
    achieved_at: draft.status === 'achieved' ? dateToYMD(new Date()) : null,
  };
}

export async function createBucketItem(draft: BucketDraft): Promise<BucketItem> {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error('Not authenticated');

  const { data, error } = await supabase
    .from('bucket_list')
    .insert([{ ...draftToRow(draft), user_id: user.id }])
    .select('*')
    .single();

  if (error) throw error;
  return data as BucketItem;
}

export async function updateBucketItem(id: number, draft: BucketDraft, existing: BucketItem): Promise<BucketItem> {
  const row = draftToRow(draft);
  // Preserve the original achieved date when it was already achieved (don't reset it on every edit).
  const achieved_at =
    draft.status === 'achieved'
      ? existing.achieved_at ?? dateToYMD(new Date())
      : null;

  const { data, error } = await supabase
    .from('bucket_list')
    .update({ ...row, achieved_at })
    .eq('id', id)
    .select('*')
    .single();

  if (error) throw error;
  return data as BucketItem;
}

export async function setBucketStatus(item: BucketItem, status: BucketStatus): Promise<BucketItem> {
  const achieved_at = status === 'achieved' ? (item.achieved_at ?? dateToYMD(new Date())) : null;
  const { data, error } = await supabase
    .from('bucket_list')
    .update({ status, achieved_at })
    .eq('id', item.id)
    .select('*')
    .single();

  if (error) throw error;
  return data as BucketItem;
}

export async function deleteBucketItem(id: number): Promise<void> {
  const { error } = await supabase.from('bucket_list').delete().eq('id', id);
  if (error) throw error;
}

/** Undo a delete: the same row again (a new id; nothing else points at it). */
/**
 * Gives a saved item the photo found after Save. Only fills a blank: if a photo was
 * chosen in the meantime, nothing changes and null comes back.
 */
export async function attachBucketImage(id: number, url: string): Promise<BucketItem | null> {
  const { data, error } = await supabase
    .from('bucket_list')
    .update({ image_url: url })
    .eq('id', id)
    .is('image_url', null)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  return (data as BucketItem | null) ?? null;
}

export async function restoreBucketItem(item: BucketItem): Promise<BucketItem> {
  const { id: _id, ...row } = item;
  const { data, error } = await supabase.from('bucket_list').insert([row]).select('*').single();
  if (error) throw error;
  return data as BucketItem;
}

// --------------------------------------------
// Keyless image suggestion (Openverse — CC-licensed, no API key). Best-effort:
// any failure (offline / CORS / no result) returns null and the card falls back
// to its category icon tile.
// --------------------------------------------
export async function suggestImage(query: string, timeoutMs = 6000): Promise<string | null> {
  const q = query.trim();
  if (!q) return null;
  try {
    const res = await fetch(
      `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=12&mature=false&aspect_ratio=wide`,
      // Openverse is a free public API and can hang. Without a deadline this
      // await sat in the middle of save(), leaving the dialog stuck on "Saving…"
      // with no way out.
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) },
    );
    if (!res.ok) return null;
    const json = await res.json();
    const results: Array<{ url?: string; thumbnail?: string }> = json?.results ?? [];
    const hit = results.find((r) => r.url || r.thumbnail);
    // The thumbnail first: the original was a 5000 px photo hot-linked into a 320 px card.
    return hit?.thumbnail || hit?.url || null;
  } catch {
    return null;
  }
}
