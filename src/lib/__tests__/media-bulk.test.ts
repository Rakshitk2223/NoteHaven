import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---- in-memory stand-in: media_tracker, media_bulk_journal, media_progress_log --------
type Row = Record<string, unknown>;
const tracker = new Map<number, Row>();
let journal: Row[] = [];
const logs: Row[] = [];
/** Migration 33: the journal's FK is ON DELETE SET NULL (was CASCADE). */
let setNull = false;
/** media_tracker_touch_activity (00 baseline): any progress / rating / status change stamps NOW(). */
let trigger = false;
const TOUCHES = ['current_episode', 'current_chapter', 'current_season', 'rating', 'status'];

function builder(table: string) {
  const q = {
    _op: 'select' as 'select' | 'update' | 'delete',
    _patch: null as Row | null,
    _filters: [] as Array<[string, string, unknown]>,
    _in: null as null | [string, unknown[]],
    _head: false,
    _limit: Infinity,
    update(patch: Row) { q._op = 'update'; q._patch = patch; return q; },
    delete() { q._op = 'delete'; return q; },
    insert(rows: Row[]) {
      if (table === 'media_progress_log') logs.push(...rows);
      if (table === 'media_bulk_journal') journal.push(...rows.map((r, i) => ({ id: journal.length + i + 1, undone_at: null, ...r })));
      return Promise.resolve({ error: null });
    },
    eq(c: string, v: unknown) { q._filters.push(['eq', c, v]); return q; },
    is(c: string, v: unknown) { q._filters.push(['is', c, v]); return q; },
    in(c: string, v: unknown[]) { q._in = [c, v]; return q.run(); },
    order(_c?: string, o?: { ascending?: boolean }) { if (o?.ascending === false) q._desc = true; return q; },
    _desc: false,
    limit(n: number) { q._limit = n; return q.run(); },
    range() { return q.run(); },
    select(_c?: string, o?: { head?: boolean }) { if (o?.head) q._head = true; return q._op === 'select' ? q : q.run(); },
    then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) { return q.run().then(res, rej); },
    matches(r: Row) { return q._filters.every(([op, c, v]) => (op === 'is' ? (r[c] ?? null) === v : r[c] === v)); },
    run() {
      if (table === 'media_bulk_journal') {
        if (q._op === 'update' && q._in) {
          for (const r of journal) if ((q._in[1] as number[]).includes(r.id as number)) Object.assign(r, q._patch);
          return Promise.resolve({ error: null });
        }
        let rows = journal.filter((r) => q.matches(r));
        if (q._head) return Promise.resolve({ count: rows.length, error: null });
        if (q._desc) rows = [...rows].reverse(); // insertion order = created_at order here
        return Promise.resolve({ data: rows.slice(0, q._limit), error: null });
      }
      // media_tracker select (restorable check)
      if (q._op === 'select') {
        const rows = [...tracker.values()].filter((r) => q.matches(r) && (!q._in || (q._in[1] as unknown[]).includes(r[q._in[0]])));
        return Promise.resolve({ data: rows, error: null });
      }
      // media_tracker update / delete, guarded
      const hit = [...tracker.values()].filter((r) => q.matches(r));
      for (const r of hit) {
        if (q._op === 'update') {
          const next = { ...r, ...q._patch };
          if (trigger && TOUCHES.some((c) => (next[c] ?? null) !== (r[c] ?? null))) next.last_activity_at = 'NOW()';
          tracker.set(r.id as number, next);
        }
        if (q._op === 'delete') {
          tracker.delete(r.id as number);
          if (setNull) for (const j of journal) { if (j.media_id === r.id) j.media_id = null; }
          else journal = journal.filter((j) => j.media_id !== r.id);
        }
      }
      return Promise.resolve({ data: hit.map((r) => ({ id: r.id })), error: null });
    },
  };
  return q;
}
const fake = {
  from: (t: string) => builder(t),
  auth: { getSession: async () => ({ data: { session: { user: { id: 'u' } } } }) },
};
vi.mock('@/integrations/supabase/client', () => ({ supabase: fake }));

const { writeJournal, undoBatch, latestUndoableBatch, undoSummary } = await import('../media-bulk');

beforeEach(() => { tracker.clear(); journal = []; logs.length = 0; setNull = false; trigger = false; });

describe('bulk journal + undo', () => {
  it('restores rows that still hold what the change wrote, and logs a History undo row', async () => {
    tracker.set(1, { id: 1, user_id: 'u', current_chapter: 40, reader_latest_chapter: 45, last_activity_at: '2026-09-01 00:00:00+00' });
    await writeJournal('b1', 'import', [{
      media_id: 1, op: 'update',
      before: { current_chapter: 10, reader_latest_chapter: null, last_activity_at: '2026-01-01T00:00:00Z' },
      after: { current_chapter: 40, reader_latest_chapter: 45, last_activity_at: '2026-09-01T00:00:00.000Z' }, // timestamp text differs: unguarded
    }]);
    const r = await undoBatch('b1');
    expect(r).toEqual({ restored: 1, removed: 0, skipped: 0, deleted: 0, failed: 0 });
    expect(tracker.get(1)).toMatchObject({ current_chapter: 10, reader_latest_chapter: null });
    await Promise.resolve();
    expect(logs[0]).toMatchObject({ media_id: 1, from_value: 40, to_value: 10, kind: 'undo', origin: 'tachimanga' });
    expect(journal.every((j) => j.undone_at)).toBe(true);
  });

  it('an undo ends on his own last activity, not the time of the undo (the trigger re-stamps a status write)', async () => {
    trigger = true;
    const at = '2026-06-22T09:14:03.123456+00:00';
    tracker.set(1, { id: 1, user_id: 'u', status: 'Plan to Watch', last_activity_at: at });
    tracker.set(2, { id: 2, user_id: 'u', status: 'Completed', last_activity_at: '2026-12-20T07:00:00+00:00' }); // changed since
    await writeJournal('b8', 'status', [1, 2].map((media_id) => ({
      media_id, op: 'update' as const,
      before: { status: 'Watching', last_activity_at: at },
      after: { status: 'Plan to Watch', last_activity_at: at },
    })));
    expect(await undoBatch('b8')).toMatchObject({ restored: 1, skipped: 1 });
    expect(tracker.get(1)).toMatchObject({ status: 'Watching', last_activity_at: at });
    expect(tracker.get(2)).toMatchObject({ status: 'Completed', last_activity_at: '2026-12-20T07:00:00+00:00' });
  });

  it('skips a row changed since (a +1 after the import) instead of clobbering it', async () => {
    tracker.set(1, { id: 1, user_id: 'u', current_chapter: 41 });
    await writeJournal('b1', 'import', [{ media_id: 1, op: 'update', before: { current_chapter: 10 }, after: { current_chapter: 40 } }]);
    const r = await undoBatch('b1');
    expect(r.skipped).toBe(1);
    expect(tracker.get(1)!.current_chapter).toBe(41);
    expect(journal[0].undone_at).toBeTruthy(); // the batch closes either way
  });

  it('removes a title the change added, but only if untouched since', async () => {
    tracker.set(7, { id: 7, user_id: 'u', title: 'A', current_chapter: 3 });
    tracker.set(8, { id: 8, user_id: 'u', title: 'B', current_chapter: 9 });
    await writeJournal('b2', 'import', [
      { media_id: 7, op: 'insert', before: {}, after: { title: 'A', current_chapter: 3 } },
      { media_id: 8, op: 'insert', before: {}, after: { title: 'B', current_chapter: 5 } }, // logged since
    ]);
    const r = await undoBatch('b2');
    expect(r).toMatchObject({ removed: 1, skipped: 1 });
    expect(tracker.has(7)).toBe(false);
    expect(tracker.has(8)).toBe(true);
  });

  it('after migration 33 (SET NULL): a removed title’s entry is closed; an entry for a deleted title counts as deleted, not changed', async () => {
    setNull = true;
    tracker.set(7, { id: 7, user_id: 'u', title: 'A', current_chapter: 3 });
    await writeJournal('b5', 'import', [{ media_id: 7, op: 'insert', before: {}, after: { title: 'A', current_chapter: 3 } }]);
    expect(await undoBatch('b5')).toMatchObject({ removed: 1 });
    expect(journal[0]).toMatchObject({ media_id: null });
    expect(journal[0].undone_at).toBeTruthy();
    // A title he deleted himself: its entry stays, pointing nowhere; Undo skips it and closes it.
    journal.push({ id: 9, batch_id: 'b6', kind: 'cover', op: 'update', media_id: null, before: { cover_image: 'a' }, after: { cover_image: 'b' }, undone_at: null });
    expect(await latestUndoableBatch()).toBeNull();
    expect(await undoBatch('b6')).toEqual({ restored: 0, removed: 0, skipped: 0, deleted: 1, failed: 0 });
    expect(journal.find((j) => j.id === 9)!.undone_at).toBeTruthy();
  });

  it('says "deleted since" for a title that is gone, "changed since" only for one that changed', async () => {
    tracker.set(1, { id: 1, user_id: 'u', current_chapter: 40 });
    tracker.set(2, { id: 2, user_id: 'u', current_chapter: 41 }); // a +1 since
    await writeJournal('b7', 'import', [1, 2, 3].map((media_id) => ({ media_id, op: 'update' as const, before: { current_chapter: 10 }, after: { current_chapter: 40 } })));
    const u = await undoBatch('b7'); // title 3 no longer exists
    expect(u).toEqual({ restored: 1, removed: 0, skipped: 1, deleted: 1, failed: 0 });
    expect(undoSummary(u)).toBe('1 put back · 1 changed since, left alone · 1 deleted since');
    expect(undoSummary({ ...u, skipped: 0 })).toBe('1 put back · 1 deleted since');
    expect(undoSummary({ ...u, skipped: 0, deleted: 0 })).toBe('1 put back');
  });

  it('refuses to journal an entry with nothing to guard an undo on', async () => {
    await expect(writeJournal('b3', 'import', [
      { media_id: 1, op: 'insert', before: {}, after: {} },
    ])).rejects.toThrow(/nothing to guard/);
    await expect(writeJournal('b3', 'import', [
      { media_id: 1, op: 'update', before: { last_activity_at: 'x' }, after: { last_activity_at: 'y' } },
    ])).rejects.toThrow(/nothing to guard/);
    expect(journal).toHaveLength(0);
  });

  it('skips (never deletes or rewrites) a stored entry without a guard', async () => {
    tracker.set(9, { id: 9, user_id: 'u', title: 'Edited since', current_chapter: 50 });
    // As if written before the guard check existed.
    journal.push(
      { id: 1, batch_id: 'b4', kind: 'import', op: 'insert', media_id: 9, before: {}, after: {}, undone_at: null },
      { id: 2, batch_id: 'b4', kind: 'import', op: 'update', media_id: 9, before: { title: 'Old' }, after: { reader_checked_at: 'z' }, undone_at: null },
    );
    const r = await undoBatch('b4');
    expect(r).toMatchObject({ removed: 0, restored: 0, skipped: 2 });
    expect(tracker.get(9)).toMatchObject({ title: 'Edited since', current_chapter: 50 });
  });

  it('only touches the batch asked for, and not rows already undone', async () => {
    tracker.set(1, { id: 1, user_id: 'u', current_chapter: 40 });
    tracker.set(2, { id: 2, user_id: 'u', current_chapter: 20 });
    await writeJournal('old', 'import', [{ media_id: 2, op: 'update', before: { current_chapter: 1 }, after: { current_chapter: 20 } }]);
    await writeJournal('new', 'import', [{ media_id: 1, op: 'update', before: { current_chapter: 10 }, after: { current_chapter: 40 } }]);
    await undoBatch('new');
    expect(tracker.get(2)!.current_chapter).toBe(20);
    const again = await undoBatch('new');
    expect(again).toEqual({ restored: 0, removed: 0, skipped: 0, deleted: 0, failed: 0 });
  });

  it('"Undo last bulk change" offers the newest change of any kind, a single cover pick included', async () => {
    tracker.set(1, { id: 1, user_id: 'u', current_chapter: 40 });
    tracker.set(2, { id: 2, user_id: 'u', current_chapter: 9 });
    await writeJournal('imp', 'import', [
      { media_id: 1, op: 'update', before: { current_chapter: 10 }, after: { current_chapter: 40 } },
      { media_id: 2, op: 'update', before: { current_chapter: 3 }, after: { current_chapter: 9 } },
    ]);
    // An OLD-style pick (pin written outside the journal): nothing restorable, so passed over.
    await writeJournal('oldpick', 'cover', [{ media_id: 1, op: 'update', before: { cover_image: null }, after: { cover_image: 'w', cover_pinned: false } }]);
    Object.assign(tracker.get(1)!, { cover_image: 'w', cover_pinned: true });
    expect(await latestUndoableBatch()).toMatchObject({ batch_id: 'imp', kind: 'import', rows: 2 });
    // A pick that journals its pin is the newest change, and is offered.
    await writeJournal('pick', 'cover', [{ media_id: 1, op: 'update', before: { cover_image: 'w', cover_pinned: false }, after: { cover_image: 'x', cover_pinned: true } }]);
    Object.assign(tracker.get(1)!, { cover_image: 'x', cover_pinned: true });
    expect(await latestUndoableBatch()).toMatchObject({ batch_id: 'pick', kind: 'cover', rows: 1 });
    // ...and its Undo works long after the toast: the old cover back, unpinned.
    expect(await undoBatch('pick')).toMatchObject({ restored: 1 });
    expect(tracker.get(1)).toMatchObject({ cover_image: 'w', cover_pinned: false });
    Object.assign(tracker.get(1)!, { cover_image: null, cover_pinned: false });
    // A real bulk cover fix (2+ rows) is a bulk change and does show.
    await writeJournal('fix', 'cover', [
      { media_id: 1, op: 'update', before: { cover_image: 'x' }, after: { cover_image: 'y' } },
      { media_id: 2, op: 'update', before: { cover_image: null }, after: { cover_image: 'z' } },
    ]);
    Object.assign(tracker.get(1)!, { cover_image: 'y' });
    Object.assign(tracker.get(2)!, { cover_image: 'z' });
    expect(await latestUndoableBatch()).toMatchObject({ batch_id: 'fix', kind: 'cover', rows: 2 });
  });

  it('a batch with nothing left to put back (titles deleted, or all changed since) is passed over for the one before', async () => {
    tracker.set(1, { id: 1, user_id: 'u', current_chapter: 40 });
    await writeJournal('older', 'import', [{ media_id: 1, op: 'update', before: { current_chapter: 10 }, after: { current_chapter: 40 } }]);
    tracker.set(5, { id: 5, user_id: 'u', type: 'Manhwa' });
    tracker.set(6, { id: 6, user_id: 'u', type: 'Manhwa' });
    await writeJournal('gone', 'category', [
      { media_id: 5, op: 'update', before: { type: 'Manga' }, after: { type: 'Manhwa' } },
      { media_id: 6, op: 'update', before: { type: 'Manga' }, after: { type: 'Manhwa' } },
    ]);
    expect(await latestUndoableBatch()).toMatchObject({ batch_id: 'gone', rows: 2 });
    tracker.delete(5); // his test titles, deleted (the journal rows are left as they are)
    tracker.set(6, { id: 6, user_id: 'u', type: 'Anime' }); // or changed since
    expect(await latestUndoableBatch()).toMatchObject({ batch_id: 'older', rows: 1 });
    expect(journal.filter((j) => j.batch_id === 'gone')).toHaveLength(2); // nothing deleted
  });

  it('restorableCount: only titles that exist and still hold what the change wrote', async () => {
    const { restorableCount } = await import('../media-bulk');
    const cur = new Map<number, Record<string, unknown>>([[1, { id: 1, current_chapter: 40, last_activity_at: 'x' }], [2, { id: 2, current_chapter: 41 }]]);
    expect(restorableCount([
      { media_id: 1, after: { current_chapter: 40, last_activity_at: 'y' } }, // unguarded timestamp differs: fine
      { media_id: 2, after: { current_chapter: 40 } }, // changed since
      { media_id: 3, after: { current_chapter: 1 } }, // deleted
    ], cur)).toBe(1);
  });
});

describe('undoPrompt names the batch (G12: no silent fall-through)', () => {
  it('names kind, time and count; an older batch after an undo says so', async () => {
    const { undoPrompt } = await import('@/lib/media-bulk');
    const fmt = (iso: string) => iso.slice(11, 16);
    // an insert-only import (21:40) was undone: its journal rows went with its titles,
    // so the "latest" batch is now an older link batch (19:05)
    const link = { batch_id: 'b-link', kind: 'link' as const, created_at: '2026-12-01T19:05:00Z', rows: 3 };
    const p = undoPrompt(link, '2026-12-01T21:40:00Z', fmt);
    expect(p.older).toBe(true);
    expect(p.title).toBe('Undo the linking from 19:05?');
    expect(p.body).toMatch(/^This is an OLDER change than the one you just undid: Linking, 3 titles, 19:05/);
    // nothing undone yet this session: the plain naming
    const imp = { batch_id: 'b-imp', kind: 'import' as const, created_at: '2026-12-01T21:40:00Z', rows: 1 };
    expect(undoPrompt(imp, null, fmt)).toEqual({ title: 'Undo the reader import from 21:40?', body: 'Reader import · 1 title · 21:40. Titles changed since are left alone.', older: false });
  });
});

describe('the ⋯ Undo row names the batch it takes back', () => {
  it('a status move reads as one, never as a category move', async () => {
    const { undoMenuLabel } = await import('@/lib/media-bulk');
    expect(undoMenuLabel('status', 230)).toBe('Undo last status change · 230 titles');
    expect(undoMenuLabel('category', 1)).toBe('Undo last category move · 1 title');
    expect(undoMenuLabel('link', 1214)).toBe('Undo last linking · 1,214 titles');
    expect(undoMenuLabel('merge', 2)).toBe('Undo last merge · 2 titles');
  });
});

describe('"Restore previous cover" (one title, one entry)', () => {
  const entry = (id: number, after: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ({ id, kind: 'cover', op: 'update', media_id: 7, before: { cover_image: 'old', cover_origin: null, cover_pinned: false }, after, created_at: `t${id}`, ...extra }) as never;

  it('offers the newest cover-only change while the title still shows it; never an older one', async () => {
    const { lastCoverChangeOf } = await import('../media-bulk');
    const cur = { id: 7, cover_image: 'new', cover_origin: 'search', cover_pinned: true };
    const pick = entry(2, { cover_image: 'new', cover_origin: 'search', cover_pinned: true });
    expect(lastCoverChangeOf([pick, entry(1, { cover_image: 'old', cover_origin: null, cover_pinned: false })], cur)).toMatchObject({ id: 2 });
    // Changed since (unpinned by hand): the newest isn't restorable, and the older one is NOT offered instead.
    expect(lastCoverChangeOf([pick, entry(1, { cover_image: 'new', cover_origin: 'search', cover_pinned: false })], { ...cur, cover_pinned: false })).toBeNull();
    // A link entry that also wrote a cover is not a cover-only change.
    expect(lastCoverChangeOf([entry(3, { cover_image: 'new', link_status: 'linked' }, { kind: 'link' })], cur)).toBeNull();
  });

  it('puts one title back and closes only its entry (the rest of a Fix all stays undoable)', async () => {
    const { restoreCoverChange } = await import('../media-bulk');
    tracker.set(7, { id: 7, user_id: 'u', cover_image: 'new', cover_origin: 'search', cover_pinned: true });
    tracker.set(8, { id: 8, user_id: 'u', cover_image: 'b2', cover_origin: 'source', cover_pinned: false });
    await writeJournal('fix', 'cover', [
      { media_id: 7, op: 'update', before: { cover_image: 'old', cover_origin: null, cover_pinned: false }, after: { cover_image: 'new', cover_origin: 'search', cover_pinned: true } },
      { media_id: 8, op: 'update', before: { cover_image: 'b1', cover_origin: null, cover_pinned: false }, after: { cover_image: 'b2', cover_origin: 'source', cover_pinned: false } },
    ]);
    const e = journal.find((j) => j.media_id === 7)!;
    expect(await restoreCoverChange({ id: e.id as number, kind: 'cover', entry: e as never, created_at: 'x' })).toBe(true);
    expect(tracker.get(7)).toMatchObject({ cover_image: 'old', cover_pinned: false });
    expect(journal.filter((j) => j.undone_at).map((j) => j.media_id)).toEqual([7]);
    expect(await latestUndoableBatch()).toMatchObject({ batch_id: 'fix', rows: 1 });
    // A second tap after it changed: nothing touched.
    expect(await restoreCoverChange({ id: e.id as number, kind: 'cover', entry: e as never, created_at: 'x' })).toBe(false);
  });
});
