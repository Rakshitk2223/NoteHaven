import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candidate } from '@/lib/media-sources';

// ---- stubs: Supabase (media_tracker insert/select/delete), the link writer, storage ----
type Row = Record<string, unknown>;
const db = { rows: [] as Row[], nextId: 100, insertError: null as null | { message: string } };
const fake = {
  auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
  from: () => {
    const q = {
      _mode: 'select' as 'select' | 'insert' | 'delete',
      _ins: null as Row | null,
      _eq: {} as Row,
      select() { return q; },
      insert(rows: Row[]) { q._mode = 'insert'; q._ins = rows[0]; return q; },
      delete() { q._mode = 'delete'; return q; },
      eq(col: string, v: unknown) { q._eq[col] = v; return q; },
      async limit() {
        const hits = db.rows.filter((r) => Object.entries(q._eq).every(([k, v]) => r[k] === v));
        return { data: hits.map((r) => ({ id: r.id })), error: null };
      },
      async single() {
        if (db.insertError) return { data: null, error: db.insertError };
        const row = { ...q._ins!, id: db.nextId++ };
        db.rows.push(row);
        return { data: { id: row.id }, error: null };
      },
      then(res: (v: { error: null }) => unknown) {
        if (q._mode === 'delete') db.rows = db.rows.filter((r) => !Object.entries(q._eq).every(([k, v]) => r[k] === v));
        return Promise.resolve({ error: null }).then(res);
      },
    };
    return q;
  },
};
vi.mock('@/integrations/supabase/client', () => ({ supabase: fake }));

const linkEntry = vi.fn();
const refreshLinked = vi.fn();
const setStructure = vi.fn();
vi.mock('@/lib/media-link', () => ({
  linkEntry: (...a: unknown[]) => linkEntry(...a),
  refreshLinked: (...a: unknown[]) => refreshLinked(...a),
  setStructure: (...a: unknown[]) => setStructure(...a),
}));
const fetchSourceDetail = vi.fn();
vi.mock('@/lib/media-sources', () => ({ fetchSourceDetail: (...a: unknown[]) => fetchSourceDetail(...a) }));
const reloadHolds = new Set<string>();
vi.mock('@/lib/app-update', () => ({ holdReload: (k: string, on: boolean) => { if (on) reloadHolds.add(k); else reloadHolds.delete(k); } }));

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v); },
  removeItem: (k: string) => { store.delete(k); },
});

const m = await import('@/lib/media-add');

const cand = (over: Partial<Candidate> = {}): Candidate => ({
  source: 'anilist', source_id: '42', title: 'Solo Leveling', alt_titles: [], cover: 'https://s4.anilist.co/file/anilistcdn/media/manga/cover/x.jpg',
  year: 2018, authors: [], format: 'Manhwa', medium: 'comic', country: 'KR', status: 'completed', chapters: 200, episodes: null,
  latest_chapter: 200, score: 8, url: null, fit: 'exact', ...over,
});
/** Let the background job run. */
const settle = () => new Promise((r) => setTimeout(r, 0));
/** A promise we resolve by hand. */
function deferred<T>() { let resolve!: (v: T) => void; const p = new Promise<T>((r) => { resolve = r; }); return { p, resolve }; }

beforeEach(() => {
  db.rows = []; db.nextId = 100; db.insertError = null;
  store.clear(); reloadHolds.clear();
  linkEntry.mockReset(); refreshLinked.mockReset(); setStructure.mockReset(); fetchSourceDetail.mockReset();
  // The details read behind a link answers by default (a test that wants it to fail says so).
  refreshLinked.mockResolvedValue({ ok: true, detail: {}, latestGrew: false, latestChanged: false, undo: async () => true });
  m.resetLinkJobs();
});

describe('buildInsert', () => {
  it('puts progress where the category counts it; no cover', () => {
    expect(m.buildInsert('u', { title: '  Solo   Leveling ', type: 'Manhwa', progress: 12 })).toEqual({
      user_id: 'u', title: 'Solo Leveling', type: 'Manhwa', status: 'Reading',
      current_chapter: 12, current_episode: null, current_season: null,
    });
    expect(m.buildInsert('u', { title: 'F', type: 'Anime', progress: 3 })).toMatchObject({ status: 'Watching', current_episode: 3, current_season: 1, current_chapter: null });
    // a film goes on the list to watch
    expect(m.buildInsert('u', { title: 'F', type: 'Movie' })).toMatchObject({ status: 'Plan to Watch', current_episode: null, current_season: null });
    expect(m.buildInsert('u', { title: 'F', type: 'Movie', status: 'Completed' })).toMatchObject({ status: 'Completed' });
    expect(m.buildInsert('u', { title: 'F', type: 'Manga', status: 'Completed', platform: null })).toMatchObject({ status: 'Completed', platform: null });
    expect(m.buildInsert('u', { title: 'F', type: 'Manga' })).not.toHaveProperty('cover_image');
  });
});

describe('addEntry', () => {
  it('the row exists before the link finishes; the job shows "linking" meanwhile', async () => {
    const link = deferred<unknown>();
    linkEntry.mockReturnValue(link.p);
    const r = await m.addEntry({ title: 'Solo Leveling', type: 'Manhwa', candidate: cand() });
    expect(r).toEqual({ kind: 'added', id: 100, title: 'Solo Leveling', linking: true });
    expect(db.rows).toHaveLength(1);
    expect(m.getLinkJob(100)).toMatchObject({ state: 'linking', title: 'Solo Leveling' });
    expect(linkEntry).toHaveBeenCalledWith(100, expect.objectContaining({ source_id: '42' }), { isNew: true, fromProposal: true, coverBehind: true });
    expect(reloadHolds.has('media-add-link-100')).toBe(true);

    const linked = vi.fn();
    m.onLinked(linked);
    link.resolve({ ok: true, detail: { description: 'd' }, undo: async () => true });
    await settle();
    expect(m.getLinkJob(100)).toBeUndefined();
    expect(linked).toHaveBeenCalledWith(100);
    expect(reloadHolds.size).toBe(0);
  });

  it('a link that fails stays on the title as data, with retry that links again', async () => {
    linkEntry.mockResolvedValueOnce({ ok: false, reason: 'error', message: 'boom' });
    await m.addEntry({ title: 'Solo Leveling', type: 'Manhwa', candidate: cand() });
    await settle();
    expect(m.getLinkJob(100)).toMatchObject({ state: 'failed', message: 'Couldn’t link: boom' });

    linkEntry.mockResolvedValueOnce({ ok: true, detail: {}, undo: async () => true });
    await m.retryLink(100);
    expect(linkEntry).toHaveBeenCalledTimes(2);
    expect(m.getLinkJob(100)).toBeUndefined();
  });

  it('linked at once from the result; a details read that fails → "no-details"; retry fetches details by id', async () => {
    linkEntry.mockResolvedValueOnce({ ok: true, detail: null, undo: async () => true });
    refreshLinked.mockResolvedValueOnce({ ok: false, reason: 'source-unavailable' });
    await m.addEntry({ title: 'Solo Leveling', type: 'Manhwa', candidate: cand() });
    await settle();
    expect(m.getLinkJob(100)).toMatchObject({ state: 'no-details', message: 'Couldn’t fetch details.' });

    refreshLinked.mockResolvedValueOnce({ ok: false, reason: 'source-unavailable' });
    await m.retryLink(100);
    expect(m.getLinkJob(100)?.state).toBe('no-details');
    refreshLinked.mockResolvedValueOnce({ ok: true, detail: {}, latestGrew: false, latestChanged: true, undo: async () => true });
    await m.retryLink(100);
    expect(refreshLinked).toHaveBeenCalledTimes(3); // behind the link, then each retry
    expect(linkEntry).toHaveBeenCalledTimes(1);
    expect(m.getLinkJob(100)).toBeUndefined();
  });

  it('links in one write, without waiting for the source: the job clears before the details read lands', async () => {
    linkEntry.mockResolvedValueOnce({ ok: true, detail: null, undo: async () => true });
    const details = deferred<unknown>();
    refreshLinked.mockReturnValueOnce(details.p);
    const linked = vi.fn();
    m.onLinked(linked);
    await m.addEntry({ title: 'Solo Leveling', type: 'Manhwa', candidate: cand() });
    await settle();
    expect(m.getLinkJob(100)).toBeUndefined(); // the poster shows it linked now
    expect(linked).toHaveBeenCalledTimes(1);
    expect(reloadHolds.has('media-add-link-100')).toBe(true); // still finishing behind it
    details.resolve({ ok: true, detail: {}, latestGrew: false, latestChanged: true, undo: async () => true });
    await settle();
    expect(linked).toHaveBeenCalledTimes(2); // and again once the counts are in
    expect(reloadHolds.size).toBe(0);
    expect(m.canUndoLink(100)).toBe(true);
  });

  it('a thrown link is a failed job, not an unhandled rejection', async () => {
    linkEntry.mockRejectedValueOnce(new Error('offline'));
    await m.addEntry({ title: 'X', type: 'Manhwa', candidate: cand() });
    await settle();
    expect(m.getLinkJob(100)).toMatchObject({ state: 'failed', message: 'Couldn’t link: offline' });
  });

  it('the same source entry already tracked → exists, nothing inserted', async () => {
    db.rows.push({ id: 7, user_id: 'u1', source: 'anilist', source_id: '42' });
    expect(await m.addEntry({ title: 'S', type: 'Manhwa', candidate: cand() })).toEqual({ kind: 'exists', id: 7 });
    expect(db.rows).toHaveLength(1);
    expect(linkEntry).not.toHaveBeenCalled();
  });

  it('an insert error throws its message; no job starts', async () => {
    db.insertError = { message: 'new row violates check constraint' };
    await expect(m.addEntry({ title: 'S', type: 'Manhwa', candidate: cand() })).rejects.toThrow('new row violates check constraint');
    expect(m.linkJobs().size).toBe(0);
  });

  it('a blank title is refused before the database', async () => {
    await expect(m.addEntry({ title: '   ', type: 'Manhwa' })).rejects.toThrow('A title is needed');
    expect(db.rows).toHaveLength(0);
  });
});

describe('saveBare and the remembered category', () => {
  it('saves unlinked in his last category; defaults to the first type', async () => {
    expect(m.lastCategory()).toBe('Manhwa');
    await m.addEntry({ title: 'A', type: 'Anime' });
    expect(m.lastCategory()).toBe('Anime');
    const r = await m.saveBare('Some show');
    expect(r).toMatchObject({ kind: 'added', linking: false });
    expect(db.rows.at(-1)).toMatchObject({ title: 'Some show', type: 'Anime', status: 'Watching' });
    expect(linkEntry).not.toHaveBeenCalled();
    await m.saveBare('Other', 'Manga');
    expect(db.rows.at(-1)).toMatchObject({ type: 'Manga', status: 'Reading' });
  });

  it('an unknown remembered category falls back to the first type', () => {
    store.set('notehaven.mediaLastCategory', 'Nope');
    expect(m.lastCategory()).toBe('Manhwa');
  });
});

describe('jobs across a reload', () => {
  it('a link left half done stays "Linking…" (never "Can\'t update") and finishes on the next app open', async () => {
    linkEntry.mockReturnValue(new Promise(() => {})); // the page goes away mid-link
    await m.addEntry({ title: 'Solo Leveling', type: 'Manhwa', candidate: cand() });
    expect(JSON.parse(store.get('notehaven.mediaLinkJobs')!)).toHaveLength(1);
    m.resetLinkJobs(); // "reload"
    expect(m.getLinkJob(100)).toMatchObject({ state: 'linking', candidate: { source_id: '42' } });
    // next open, long after: resumed, linked, the job clears
    linkEntry.mockReset();
    linkEntry.mockResolvedValue({ ok: true, detail: {}, undo: async () => true });
    const later = Date.now() + m.LINK_STALE_MS + 1;
    expect(await m.resumeLinkJobs(later, () => {})).toBe(1);
    expect(linkEntry).toHaveBeenCalledWith(100, expect.objectContaining({ source_id: '42' }), { isNew: true, fromProposal: true, coverBehind: true });
    expect(m.getLinkJob(100)).toBeUndefined();
  });

  it('a link another tab may still be running is left alone now and looked at again when it would turn stale', async () => {
    linkEntry.mockReturnValue(new Promise(() => {}));
    await m.addEntry({ title: 'Solo Leveling', type: 'Manhwa', candidate: cand() });
    m.resetLinkJobs();
    linkEntry.mockReset();
    const waits: number[] = [];
    expect(await m.resumeLinkJobs(Date.now(), (_fn, ms) => { waits.push(ms); })).toBe(0);
    expect(linkEntry).not.toHaveBeenCalled();
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThan(m.LINK_STALE_MS - 5000);
  });

  it('corrupt storage starts empty', () => {
    store.set('notehaven.mediaLinkJobs', '{not json');
    m.resetLinkJobs();
    expect(m.linkJobs().size).toBe(0);
  });

  it('dismiss and undo clear the job (and storage)', async () => {
    linkEntry.mockResolvedValue({ ok: false, reason: 'error' });
    await m.addEntry({ title: 'A', type: 'Manhwa', candidate: cand() });
    await settle();
    m.dismissLink(100);
    expect(m.getLinkJob(100)).toBeUndefined();
    expect(store.has('notehaven.mediaLinkJobs')).toBe(false);

    await m.addEntry({ title: 'B', type: 'Manhwa', candidate: cand({ source_id: '43' }) });
    await settle();
    expect(m.getLinkJob(101)?.state).toBe('failed');
    expect(await m.removeAdded(101)).toBe(true);
    expect(db.rows.some((r) => r.id === 101)).toBe(false);
    expect(m.getLinkJob(101)).toBeUndefined();
  });

  it('subscribers hear every change, with a stable snapshot between changes', async () => {
    const seen: number[] = [];
    m.subscribeLinkJobs(() => seen.push(m.linkJobs().size));
    const a = m.linkJobs();
    expect(m.linkJobs()).toBe(a);
    linkEntry.mockResolvedValue({ ok: true, detail: {}, undo: async () => true });
    await m.addEntry({ title: 'A', type: 'Manhwa', candidate: cand() });
    await settle();
    expect(seen).toEqual([1, 0]);
  });
});

describe('a collapsed show: art link and season structure in one add', () => {
  const show = () => ({ ...cand({ medium: 'anime', format: 'TV', country: 'JP' }), structure: { source: 'tmdb' as const, source_id: '900' } });

  it('links the art entry, then sets the show and fetches its seasons once', async () => {
    linkEntry.mockResolvedValue({ ok: true, detail: {}, undo: async () => true });
    setStructure.mockResolvedValue({ ok: true, undo: async () => true });
    fetchSourceDetail.mockResolvedValue({ seasons: [] });
    await m.addEntry({ title: 'Show', type: 'Anime', candidate: show() });
    await settle();
    expect(linkEntry).toHaveBeenCalledWith(100, expect.objectContaining({ source_id: '42' }), { isNew: true, fromProposal: true, coverBehind: true });
    expect(setStructure).toHaveBeenCalledWith(100, { source: 'tmdb', source_id: '900' });
    expect(fetchSourceDetail).toHaveBeenCalledWith('tmdb', '900', 'Series');
    expect(m.getLinkJob(100)).toBeUndefined();
  });

  it('before migration 31 the structure is skipped quietly; the title still links', async () => {
    linkEntry.mockResolvedValue({ ok: true, detail: {}, undo: async () => true });
    setStructure.mockResolvedValue({ ok: false, reason: 'needs-migration' });
    await m.addEntry({ title: 'Show', type: 'Anime', candidate: show() });
    await settle();
    expect(fetchSourceDetail).not.toHaveBeenCalled();
    expect(m.getLinkJob(100)).toBeUndefined();
  });

  it('a structure that won\'t save or fetch shows on the title, and retry does it again', async () => {
    linkEntry.mockResolvedValue({ ok: true, detail: {}, undo: async () => true });
    setStructure.mockResolvedValueOnce({ ok: false, reason: 'error' });
    await m.addEntry({ title: 'Show', type: 'Anime', candidate: show() });
    await settle();
    expect(m.getLinkJob(100)).toMatchObject({ state: 'no-details', message: 'Couldn’t save the season list.' });
    refreshLinked.mockResolvedValue({ ok: true, detail: {}, latestGrew: false, latestChanged: false, undo: async () => true });
    setStructure.mockResolvedValueOnce({ ok: true, undo: async () => true });
    fetchSourceDetail.mockResolvedValueOnce(null);
    await m.retryLink(100);
    expect(m.getLinkJob(100)).toMatchObject({ state: 'no-details', message: 'Couldn’t fetch the season list.' });
    setStructure.mockResolvedValueOnce({ ok: true, undo: async () => true });
    fetchSourceDetail.mockResolvedValueOnce({ seasons: [] });
    await m.retryLink(100);
    expect(m.getLinkJob(100)).toBeUndefined();
  });

  it('a plain candidate never touches the structure', async () => {
    linkEntry.mockResolvedValue({ ok: true, detail: {}, undo: async () => true });
    await m.addEntry({ title: 'S', type: 'Manhwa', candidate: cand() });
    await settle();
    expect(setStructure).not.toHaveBeenCalled();
  });
});

describe('linkExisting ("Can’t update · tap to link")', () => {
  it('links a title he already has, not as new; a failure retries the same way', async () => {
    linkEntry.mockResolvedValueOnce({ ok: false, reason: 'error', message: 'boom' });
    await m.linkExisting(55, '[audit] Old Title', cand());
    expect(linkEntry).toHaveBeenCalledWith(55, expect.objectContaining({ source_id: '42' }), { isNew: false, fromProposal: true, coverBehind: true });
    expect(m.getLinkJob(55)).toMatchObject({ state: 'failed', existing: true, title: '[audit] Old Title' });
    linkEntry.mockResolvedValueOnce({ ok: true, detail: { description: 'd' }, undo: async () => true });
    await m.retryLink(55);
    expect(linkEntry).toHaveBeenLastCalledWith(55, expect.anything(), { isNew: false, fromProposal: true, coverBehind: true });
    expect(m.getLinkJob(55)).toBeUndefined();
    expect(db.rows).toHaveLength(0); // no row inserted: it's his existing title
  });
  it('a second tap while linking does nothing', async () => {
    const link = deferred<unknown>();
    linkEntry.mockReturnValue(link.p);
    void m.linkExisting(56, '[audit] T', cand());
    await m.linkExisting(56, '[audit] T', cand());
    expect(linkEntry).toHaveBeenCalledTimes(1);
    link.resolve({ ok: true, detail: {}, undo: async () => true });
    await settle();
  });
});

describe('a single link has its own Undo', () => {
  it('linkExisting reports linked; undoLink runs the link’s own undo (cover included) and clears the job', async () => {
    const undo = vi.fn(async () => true);
    linkEntry.mockResolvedValueOnce({ ok: true, detail: { description: 'd' }, undo });
    expect(await m.linkExisting(77, '[audit] Mine', cand())).toEqual({ linked: true });
    expect(m.canUndoLink(77)).toBe(true);
    expect(await m.undoLink(77)).toBe(true);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(m.canUndoLink(77)).toBe(false);
    expect(await m.undoLink(77)).toBe(false); // nothing left to undo
  });
  it('reports linked as soon as the link is written; the details follow behind (they can queue for seconds)', async () => {
    const details = deferred<unknown>();
    refreshLinked.mockReturnValueOnce(details.p);
    linkEntry.mockResolvedValueOnce({ ok: true, detail: {}, undo: async () => true });
    expect(await m.linkExisting(79, '[audit] Mine', cand())).toEqual({ linked: true });
    expect(refreshLinked).toHaveBeenCalledWith(79); // asked for, not waited on
    expect(m.canUndoLink(79)).toBe(true);
    details.resolve({ ok: true, detail: {}, latestGrew: false, latestChanged: false, undo: async () => true });
    await settle();
    expect(m.getLinkJob(79)).toBeUndefined();
  });
  it('a failed link reports not linked (it shows on the poster with Retry)', async () => {
    linkEntry.mockResolvedValueOnce({ ok: false, reason: 'error', message: 'boom' });
    expect(await m.linkExisting(78, '[audit] Mine', cand())).toEqual({ linked: false });
    expect(m.getLinkJob(78)).toMatchObject({ state: 'failed' });
  });
});

describe('the search row\'s parts are kept for the first open', () => {
  it('adding a show row stores its parts by the new title\'s id', async () => {
    linkEntry.mockResolvedValueOnce({ ok: true, detail: {}, undo: async () => true });
    const parts = [{ key: 'anilist:1', order: 1, source: 'anilist', source_id: '1', title: '[audit] Sky Song', episodes: 12 }];
    await m.addEntry({ title: '[audit] Sky Song', type: 'Anime', candidate: { ...cand({ medium: 'anime' }), parts } as never });
    await settle();
    expect(m.findPartsOf(100)).toEqual(parts);
    expect(m.findPartsOf(999)).toBeNull();
  });
});

describe('a landed link refreshes the wall and an open sheet (page-level, not the closed add sheet)', () => {
  it('add, link to yours and Retry all invalidate the wall, the parts and the description', async () => {
    const keys: string[] = [];
    const stop = m.watchLinked((k) => keys.push(k));
    // + Add on a show row
    linkEntry.mockResolvedValueOnce({ ok: true, detail: { description: 'd' }, undo: async () => true });
    await m.addEntry({ title: '[audit] Sky Song', type: 'Anime', candidate: cand({ medium: 'anime' }) });
    await settle();
    expect(keys).toEqual(expect.arrayContaining(['mediaWall', 'dashboardMediaDoor', 'showParts', 'sourceMetaOne']));
    // Link to yours / tap to link
    keys.length = 0;
    linkEntry.mockResolvedValueOnce({ ok: true, detail: {}, undo: async () => true });
    await m.linkExisting(300, '[audit] Mine', cand());
    expect(keys).toContain('mediaWall');
    await settle(); // its details land behind it
    // A failed link, then Retry
    keys.length = 0;
    linkEntry.mockResolvedValueOnce({ ok: false, reason: 'error', message: 'boom' });
    await m.linkExisting(301, '[audit] Mine 2', cand());
    expect(keys).toEqual([]); // nothing landed yet
    linkEntry.mockResolvedValueOnce({ ok: true, detail: {}, undo: async () => true });
    await m.retryLink(301);
    expect(keys).toContain('mediaWall');
    stop();
  });
});
