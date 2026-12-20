// The Notes list's read, shared by the Notes page and the route warm-up (lib/route-prefetch).
// Memory only: the warm-up fills the same query key the page reads, never anything on disk.
import type { QueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { orderNotes } from '@/lib/notes-view';
import type { Tag } from '@/lib/tags';

/** The Notes list in the query cache (one key; nothing persisted to disk). */
export const NOTES_KEY = ['notes', 'list'] as const;

/** Saves that failed before the page was left (UX-48); the Notes page re-applies them on its next read. */
export const UNSAVED_KEY = 'notehaven_unsaved_notes_v1';

/** True when a failed save is parked on this device. The warm-up then leaves the list alone, so a copy
 *  without the re-applied edit can never be what the editor opens. */
export function hasParkedNoteSaves(): boolean {
  try {
    const raw = localStorage.getItem(UNSAVED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return true; // unreadable: assume there is one
  }
}

/** Every note with its tags embedded, pinned first, newest first. Throws on error. */
export async function fetchNoteRows<N>(): Promise<N[]> {
  // Tags come embedded in the same request — this used to be a second, sequential
  // `note_tags … .in('note_id', <every id>)` round trip whose error was ignored (P-01).
  const { data, error } = await supabase
    .from('notes')
    .select('*, note_tags(tags(*))')
    .order('is_pinned', { ascending: false })
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(({ note_tags, ...note }) => ({
    ...note,
    tags: ((note_tags ?? []) as unknown as { tags: Tag | null }[])
      .map((nt) => nt.tags)
      .filter((t): t is Tag => !!t),
  })) as unknown as N[];
}

/** The route warm-up: the list in the page's own order (Inbox first), so a first visit opens what the
 *  page would. Leaves the cache alone while a failed save is parked, when a copy is already there, or
 *  when there's no Inbox yet (the page's read creates it; a warm-up never writes). */
export async function warmNoteList(qc: QueryClient): Promise<void> {
  if (hasParkedNoteSaves() || qc.getQueryData(NOTES_KEY)) return;
  const rows = await fetchNoteRows<{ id: number; title: string; updated_at: string; is_pinned?: boolean }>();
  const inbox = rows.find((n) => (n.title || '') === 'Inbox');
  if (!inbox || qc.getQueryData(NOTES_KEY)) return;
  qc.setQueryData(NOTES_KEY, orderNotes(rows, inbox));
}
