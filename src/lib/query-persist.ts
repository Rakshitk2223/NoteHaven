// The Media wall's queries, kept on this device (IndexedDB) between visits, so a
// repeat open paints his titles, the hero and "New for you" from the saved copy
// at once and refreshes behind it, and an offline open shows the saved wall
// ("Offline · showing what was saved") instead of an error.
//
// Rules (his data, his device):
//   · only the keys in PERSISTED_KEYS (the wall, his categories, the link facts,
//     the Dashboard's Media door); nothing else in the cache is ever written
//   · tied to the signed-in user id: another account on this browser never reads it
//   · deleted on sign-out (App.tsx QueryCacheAuthReset), and dropped by the persist
//     client whenever PERSIST_SHAPE changes (bump it when a persisted query's data
//     shape changes: WALL_COLS, LinkSourceFacts, the door's rows)
//   · IndexedDB stores structured clones, so a Map (the link facts) survives as a Map
import { del, get, set } from 'idb-keyval';
import type { PersistedClient, Persister } from '@tanstack/react-query-persist-client';
import type { Query, QueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

export const PERSIST_KEY = 'notehaven.queryCache';
/** The persisted data's shape. Bump on any change to what a persisted query returns. */
export const PERSIST_SHAPE = 'media-wall-1';
/** A saved copy older than this is not used. */
export const PERSIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Writes are batched: at most one per this many ms (a burst of +1 taps is one write). */
export const PERSIST_THROTTLE_MS = 2000;

export const PERSISTED_KEYS: ReadonlySet<string> = new Set(['mediaWall', 'mediaCategories', 'linkSourceFacts', 'dashboardMediaDoor']);

/**
 * After a restore: mark the restored copies stale, so the open paints from them AND
 * refetches behind them. A restored query keeps the dataUpdatedAt it was saved with,
 * so inside the 5 min staleTime it would count as fresh and no mount refetch fires
 * (a title deleted elsewhere stayed on the wall across reloads). Once per app load,
 * not on every route switch (which `refetchOnMount: 'always'` would do).
 */
export const refreshRestoredQueries = (qc: QueryClient): Promise<void> =>
  qc.invalidateQueries({ predicate: (q) => PERSISTED_KEYS.has(String(q.queryKey[0])) });

/** Persist only finished, successful queries under the listed keys (pure). */
export const shouldPersistQuery = (q: Pick<Query, 'queryKey' | 'state'>): boolean =>
  q.state.status === 'success' && PERSISTED_KEYS.has(String(q.queryKey[0]));

interface Saved { uid: string; client: PersistedClient }

/** The stored copy is his only if it was saved under his user id (pure). */
export const ownedBy = (saved: unknown, uid: string | null | undefined): PersistedClient | undefined => {
  const s = saved as Partial<Saved> | null | undefined;
  return uid && s && s.uid === uid && s.client ? s.client : undefined;
};

const uidNow = async (): Promise<string | null> => {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.user?.id ?? null;
  } catch {
    return null;
  }
};

/**
 * The signed-in user's id read straight from the session supabase-js keeps in localStorage (no await).
 * getSession() reads the same entry, but its promise waits behind the app's first render, which held the
 * restore (and the wall) back ~250 ms on a phone. null when there's no stored session: then uidNow() decides.
 */
const storedUid = (): string | null => {
  try {
    const key = (supabase.auth as unknown as { storageKey?: string }).storageKey;
    const raw = key ? localStorage.getItem(key) : null;
    const id = raw ? (JSON.parse(raw) as { user?: { id?: unknown } } | null)?.user?.id : null;
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
};

/** IndexedDB, best-effort: a private window or blocked storage just means no saved copy. */
export function createWallPersister(): Persister {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: PersistedClient | null = null;
  const flush = async () => {
    timer = null;
    const client = pending;
    pending = null;
    if (!client) return;
    const uid = await uidNow();
    if (!uid) return; // signed out meanwhile: never write
    try { await set(PERSIST_KEY, { uid, client } satisfies Saved); } catch { /* storage unavailable */ }
  };
  return {
    persistClient: async (client) => {
      pending = client;
      if (!timer) timer = setTimeout(() => { void flush(); }, PERSIST_THROTTLE_MS);
    },
    restoreClient: async () => {
      try {
        const [saved, uid] = await Promise.all([get(PERSIST_KEY), storedUid() ?? uidNow()]);
        return ownedBy(saved, uid);
      } catch {
        return undefined;
      }
    },
    removeClient: async () => {
      pending = null;
      try { await del(PERSIST_KEY); } catch { /* storage unavailable */ }
    },
  };
}

/** The app's one persister. */
export const wallPersister = createWallPersister();

/** Sign-out: the saved copy (and any write still waiting) goes with the session. */
export const clearPersistedQueries = (): Promise<void> => wallPersister.removeClient() as Promise<void>;
