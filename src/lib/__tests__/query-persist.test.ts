import { describe, it, expect, vi, beforeEach } from 'vitest';

// idb-keyval and the session, in memory.
const store = new Map<string, unknown>();
vi.mock('idb-keyval', () => ({
  get: async (k: string) => store.get(k),
  set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); },
  del: async (k: string) => { store.delete(k); },
}));
let uid: string | null = 'u1';
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: uid ? { user: { id: uid } } : null } }) } },
}));
const { createWallPersister, ownedBy, refreshRestoredQueries, shouldPersistQuery, PERSIST_KEY, PERSIST_THROTTLE_MS } = await import('../query-persist');
const { QueryClient, QueryObserver, dehydrate } = await import('@tanstack/react-query');
const { persistQueryClientRestore } = await import('@tanstack/react-query-persist-client');

const client = (data: unknown) => ({ timestamp: 1, buster: 'x', clientState: { mutations: [], queries: [{ queryKey: ['mediaWall'], state: { data } }] } }) as never;
const q = (key: string, status = 'success') => ({ queryKey: [key], state: { status } }) as never;

beforeEach(() => { store.clear(); uid = 'u1'; vi.useRealTimers(); });

describe('the wall cache on this device', () => {
  it('keeps only the Media keys, and only finished ones', () => {
    expect(shouldPersistQuery(q('mediaWall'))).toBe(true);
    expect(shouldPersistQuery(q('linkSourceFacts'))).toBe(true);
    expect(shouldPersistQuery(q('mediaWall', 'pending'))).toBe(false);
    for (const k of ['notes', 'vaultFiles', 'mediaHistory', 'mediaBulkLatest']) expect(shouldPersistQuery(q(k))).toBe(false);
  });

  it('is read back only by the user who saved it', () => {
    const saved = { uid: 'u1', client: client([]) };
    expect(ownedBy(saved, 'u1')).toBeTruthy();
    expect(ownedBy(saved, 'u2')).toBeUndefined();
    expect(ownedBy(saved, null)).toBeUndefined();
    expect(ownedBy(undefined, 'u1')).toBeUndefined();
  });

  it('batches writes, keeps a Map as a Map, and restores for the same user only', async () => {
    vi.useFakeTimers();
    const p = createWallPersister();
    await p.persistClient(client([1]));
    await p.persistClient(client(new Map([['anilist:1', { title: 't' }]])));
    expect(store.has(PERSIST_KEY)).toBe(false);
    await vi.advanceTimersByTimeAsync(PERSIST_THROTTLE_MS);
    vi.useRealTimers();
    const back = await p.restoreClient();
    expect((back as unknown as { clientState: { queries: Array<{ state: { data: unknown } }> } }).clientState.queries[0].state.data).toBeInstanceOf(Map);
    uid = 'u2';
    expect(await p.restoreClient()).toBeUndefined();
  });

  it('never writes once signed out; removeClient drops the copy and a waiting write', async () => {
    vi.useFakeTimers();
    const p = createWallPersister();
    uid = null;
    await p.persistClient(client([1]));
    await vi.advanceTimersByTimeAsync(PERSIST_THROTTLE_MS);
    expect(store.has(PERSIST_KEY)).toBe(false);
    uid = 'u1';
    store.set(PERSIST_KEY, { uid: 'u1', client: client([]) });
    await p.persistClient(client([2]));
    await p.removeClient();
    await vi.advanceTimersByTimeAsync(PERSIST_THROTTLE_MS);
    expect(store.has(PERSIST_KEY)).toBe(false);
  });
});

describe('a repeat open', () => {
  it('paints the restored copy, then refetches it behind (a fresh-looking copy is not trusted)', async () => {
    // A copy saved a minute ago: inside the 5 min staleTime, so without the refresh no mount refetch fires.
    const saver = new QueryClient();
    saver.setQueryData(['mediaWall'], ['deleted title'], { updatedAt: Date.now() - 60_000 });
    saver.setQueryData(['notes'], ['n'], { updatedAt: Date.now() - 60_000 });
    const saved = { timestamp: Date.now(), buster: 'b', clientState: dehydrate(saver) };

    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 5 * 60_000, retry: false } } });
    await persistQueryClientRestore({ queryClient: qc, buster: 'b', persister: { persistClient: async () => {}, restoreClient: async () => saved, removeClient: async () => {} } });
    await refreshRestoredQueries(qc);

    const wallFn = vi.fn(async () => ['his titles']);
    const notesFn = vi.fn(async () => ['n2']);
    const wall = new QueryObserver(qc, { queryKey: ['mediaWall'], queryFn: wallFn });
    const notes = new QueryObserver(qc, { queryKey: ['notes'], queryFn: notesFn });
    expect(wall.getCurrentResult().data).toEqual(['deleted title']); // paints at once
    const offWall = wall.subscribe(() => {});
    const offNotes = notes.subscribe(() => {});
    await vi.waitFor(() => expect(qc.getQueryData(['mediaWall'])).toEqual(['his titles']));
    expect(wallFn).toHaveBeenCalledTimes(1);
    expect(notesFn).not.toHaveBeenCalled(); // only the persisted keys are touched
    offWall(); offNotes();

    // Once per load: a later mount inside staleTime uses the fresh copy.
    const again = new QueryObserver(qc, { queryKey: ['mediaWall'], queryFn: wallFn });
    const offAgain = again.subscribe(() => {});
    await new Promise((r) => setTimeout(r, 10));
    expect(wallFn).toHaveBeenCalledTimes(1);
    offAgain();
  });
});
