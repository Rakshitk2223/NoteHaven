// The Add box's search answers, kept on this device (IndexedDB) for a day, so a
// title he searched yesterday paints at once today, on any visit.
//
// Rules: only complete, successful answers (media-sources decides); public source
// data only (no "in your list" marks: those are worked out when painted); tied to
// the signed-in user id; deleted on sign-out (App.tsx). Best-effort: a private
// window or blocked storage just means no saved copy.
import { del, get, set } from 'idb-keyval';
import { supabase } from '@/integrations/supabase/client';

export const FIND_DEVICE_KEY = 'notehaven.findCache';
/** Bump when a saved outcome's shape changes. */
const SHAPE = 1;

interface Saved<V> { uid: string; shape: number; entries: Array<[string, V]> }

const uidNow = async (): Promise<string | null> => {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.user?.id ?? null;
  } catch {
    return null;
  }
};

/** His saved entries (oldest first), or none. */
export async function loadFindEntries<V>(): Promise<Array<[string, V]>> {
  try {
    const [saved, uid] = await Promise.all([get(FIND_DEVICE_KEY) as Promise<Saved<V> | undefined>, uidNow()]);
    if (!uid || !saved || saved.uid !== uid || saved.shape !== SHAPE || !Array.isArray(saved.entries)) return [];
    return saved.entries;
  } catch {
    return [];
  }
}

export async function saveFindEntries<V>(entries: Array<[string, V]>): Promise<void> {
  const uid = await uidNow();
  if (!uid) return; // signed out meanwhile: never write
  try { await set(FIND_DEVICE_KEY, { uid, shape: SHAPE, entries } satisfies Saved<V>); } catch { /* storage unavailable */ }
}

// The in-memory copy (media-sources) registers here, so sign-out clears it too without
// App.tsx importing the search code: the next account never sees, or saves, these answers.
const memoryResets = new Set<() => void>();
export function onFindCacheReset(fn: () => void): void { memoryResets.add(fn); }

/** Sign-out: the saved answers, the in-memory copy and any write still waiting. */
export async function clearFindDeviceCache(): Promise<void> {
  for (const fn of memoryResets) { try { fn(); } catch { /* keep clearing */ } }
  try { await del(FIND_DEVICE_KEY); } catch { /* storage unavailable */ }
}
