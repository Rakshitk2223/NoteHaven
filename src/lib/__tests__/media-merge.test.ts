import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { mergeTitles, otherWrite, keptWrite, type MergeDeps, type MergeRow } from '@/lib/media-merge';
import { planMerge } from '@/lib/media-duplicates';
import { ProgressConflictError, PROGRESS_COLS, type ProgressPlan } from '@/lib/media-progress-write';
import type { JournalEntry } from '@/lib/media-bulk';
import type { ProgressPosition } from '@/lib/media-progress';

const UNGUARDED = new Set(['last_activity_at', 'linked_at', 'latest_checked_at', 'latest_changed_at', 'alt_ids', 'last_known_latest_chapter']);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const base = (p: Partial<MergeRow> & { id: number; title: string }): MergeRow => ({
  type: 'Anime', status: 'Watching', link_status: 'unlinked', source: null, source_id: null, alt_ids: null, linked_at: null,
  structure_source: null, structure_id: null, last_known_latest_chapter: null, last_known_latest_season: null,
  last_known_latest_episode: null, latest_checked_at: null, latest_changed_at: null,
  current_season: null, current_episode: null, current_chapter: null, last_activity_at: null, merged_into: null, ...p,
});
const LINK = (source: string, source_id: string, extra: Partial<MergeRow> = {}) => ({
  link_status: 'linked', source, source_id, alt_ids: { mal: '1' }, linked_at: '2026-10-01T00:00:00Z',
  last_known_latest_episode: 12, latest_checked_at: '2026-12-19T00:00:00Z', ...extra,
});

/** An in-memory media_tracker with the same compare-and-swap rules as the real one. */
function fakeDb(rows: MergeRow[], opts: { failJournal?: boolean; tags?: Record<number, number[]>; trigger?: boolean } = {}) {
  const db = new Map(rows.map((r) => [r.id, { ...r }]));
  const journal: Array<{ batchId: string; entries: JournalEntry[] }> = [];
  const tags = new Map(Object.entries(opts.tags ?? {}).map(([k, v]) => [Number(k), [...v]]));
  const logged: Array<{ id: number; from: ProgressPosition; to: ProgressPosition }> = [];
  const matches = (r: Record<string, unknown>, guard: Record<string, unknown>) =>
    Object.entries(guard).every(([k, v]) => UNGUARDED.has(k) || same(r[k], v));
  const NOW = '2026-12-20T12:00:00.000Z';
  const deps: MergeDeps = {
    userId: async () => 'u1',
    read: async (_u, ids) => new Map(ids.filter((i) => db.has(i)).map((i) => [i, { ...db.get(i)! }])),
    update: async (_u, id, patch, guard) => {
      const r = db.get(id);
      if (!r || !matches(r, guard)) return false;
      Object.assign(r, patch);
      return true;
    },
    progress: (async (item: { id: number }, from: ProgressPosition, plan: ProgressPlan) => {
      const r = db.get(item.id)!;
      const p = plan(from);
      const server = { current_season: r.current_season, current_episode: r.current_episode, current_chapter: r.current_chapter } as ProgressPosition;
      if (PROGRESS_COLS.some((c) => !same(server[c], from[c]))) throw new ProgressConflictError(server);
      const after = { ...from, ...p.patch };
      Object.assign(r, p.patch);
      if (opts.trigger !== false) r.last_activity_at = NOW; // the activity trigger
      logged.push({ id: item.id, from, to: after });
      return { result: { field: p.field, from: null, to: 0, before: from, after, clamped: false, rolledOver: false }, wrote: true, confirmed: after };
    }) as MergeDeps['progress'],
    restamp: async (_u, id, at, guard) => { const r = db.get(id); if (r && matches(r, guard)) r.last_activity_at = at; },
    tagsOf: async (id) => tags.get(id) ?? [],
    addTags: async (id, t) => { tags.set(id, [...(tags.get(id) ?? []), ...t]); },
    journal: async (batchId, entries) => {
      if (opts.failJournal) throw new Error('journal down');
      journal.push({ batchId, entries: entries.map((e) => JSON.parse(JSON.stringify(e))) });
    },
    rollback: async (entries) => { for (const e of entries) undoEntry(e); },
    newBatchId: () => 'batch-1',
  };
  /** restoreEntry's rule: put `before` back where the row still holds `after`, then the time alone. */
  function undoEntry(e: JournalEntry) {
    const r = db.get(e.media_id);
    if (!r || !matches(r, e.after)) return 'skipped';
    Object.assign(r, e.before);
    return 'restored';
  }
  const undo = () => { for (const b of journal) for (const e of b.entries) undoEntry(e); };
  return { db, deps, journal, tags, logged, undo, NOW };
}

describe('mergeTitles', () => {
  it('merges a pair: merged_into, the link let go, the English name, the higher place, his own time', async () => {
    const keep = base({ id: 1, title: 'Jiu Men Ge', current_season: 1, current_episode: 45, last_activity_at: '2026-12-01T00:00:00.000Z', ...LINK('anilist', '7') });
    const other = base({ id: 2, title: 'Ballad of the Ninth Gate', current_season: 1, current_episode: 40, last_activity_at: '2026-12-10T00:00:00.000Z', ...LINK('tmdb', '9') });
    const f = fakeDb([keep, other]);
    const out = await mergeTitles([{ keepId: 1, otherId: 2 }], f.deps);

    expect(out).toMatchObject({ batchId: 'batch-1', merged: 1, changed: 0, failed: 0, stopped: false });
    const k = f.db.get(1)!, o = f.db.get(2)!;
    expect(o).toMatchObject({ merged_into: 1, link_status: 'unlinked', source: null, source_id: null, title: 'Ballad of the Ninth Gate', current_episode: 40 });
    expect(k).toMatchObject({ title: 'Ballad of the Ninth Gate', source: 'anilist', source_id: '7', current_episode: 45, merged_into: null });
    expect(k.last_activity_at).toBe('2026-12-10T00:00:00.000Z');
    // One batch, the kept row first.
    expect(f.journal).toHaveLength(1);
    expect(f.journal[0].entries.map((e) => e.media_id)).toEqual([1, 2]);
    expect(f.logged).toEqual([]); // the kept row was already further: no progress write
  });

  it('raises the kept row to the higher place through the progress writer, and keeps his time, not now', async () => {
    const keep = base({ id: 1, title: 'Velvet Engine', current_season: 1, current_episode: 3, last_activity_at: '2026-11-01T00:00:00.000Z' });
    const other = base({ id: 2, title: 'velvet engine', current_season: 2, current_episode: 1, last_activity_at: '2026-11-05T00:00:00.000Z' });
    const f = fakeDb([keep, other]);
    await mergeTitles([{ keepId: 1, otherId: 2 }], f.deps);
    expect(f.db.get(1)).toMatchObject({ current_season: 2, current_episode: 1, last_activity_at: '2026-11-05T00:00:00.000Z' });
    expect(f.logged).toHaveLength(1);
    const kEntry = f.journal[0].entries[0];
    expect(kEntry.before).toMatchObject({ current_season: 1, current_episode: 3, last_activity_at: '2026-11-01T00:00:00.000Z' });
    expect(kEntry.after).toMatchObject({ current_season: 2, current_episode: 1 });
  });

  it('a higher place with no season is season 1: a kept "S1" stays S1', async () => {
    const f = fakeDb([base({ id: 1, title: 'Velvet Engine', current_season: 1, current_episode: 3 }), base({ id: 2, title: 'velvet engine', current_episode: 10 })]);
    await mergeTitles([{ keepId: 1, otherId: 2 }], f.deps);
    expect(f.db.get(1)).toMatchObject({ current_season: 1, current_episode: 10 });
  });

  it('moves the link when only the other row had one, and Undo gives it back', async () => {
    const keep = base({ id: 1, title: 'Paper Lantern', current_episode: 7 });
    const other = base({ id: 2, title: 'Paper Lantern!', ...LINK('anilist', '5', { structure_source: 'tmdb', structure_id: '50' }) });
    const f = fakeDb([keep, other]);
    const before = new Map([...f.db].map(([k, v]) => [k, { ...v }]));
    await mergeTitles([{ keepId: 1, otherId: 2 }], f.deps);
    expect(f.db.get(1)).toMatchObject({ link_status: 'linked', source: 'anilist', source_id: '5', alt_ids: { mal: '1' }, last_known_latest_episode: 12, structure_id: '50' });
    expect(f.db.get(2)).toMatchObject({ merged_into: 1, link_status: 'unlinked', source: null });
    f.undo();
    for (const id of [1, 2]) expect(f.db.get(id)).toEqual(before.get(id));
  });

  it('Undo puts every column back, his times included', async () => {
    const keep = base({ id: 1, title: 'Kanata no Sora', current_episode: 2, last_activity_at: '2026-10-01T00:00:00.000Z' });
    const other = base({ id: 2, title: 'Sky Beyond', current_episode: 9, last_activity_at: '2026-09-01T00:00:00.000Z', ...LINK('anilist', '8') });
    const f = fakeDb([keep, other]);
    const before = new Map([...f.db].map(([k, v]) => [k, { ...v }]));
    await mergeTitles([{ keepId: 1, otherId: 2 }], f.deps);
    expect(f.db.get(1)).toMatchObject({ title: 'Sky Beyond', current_episode: 9, source: 'anilist', last_activity_at: '2026-10-01T00:00:00.000Z' });
    f.undo();
    for (const id of [1, 2]) expect(f.db.get(id)).toEqual(before.get(id));
  });

  it('his title wins over the plan', async () => {
    const f = fakeDb([base({ id: 1, title: 'mha' }), base({ id: 2, title: 'My Hero Academy' })]);
    await mergeTitles([{ keepId: 1, otherId: 2, title: 'My Hero (his)' }], f.deps);
    expect(f.db.get(1)!.title).toBe('My Hero (his)');
  });

  it('a row that changed since it was read is left alone, and nothing is journaled', async () => {
    const f = fakeDb([base({ id: 1, title: 'A' }), base({ id: 2, title: 'A2', ...LINK('anilist', '1') })]);
    const realRead = f.deps.read;
    f.deps.read = async (u, ids) => { const m = await realRead(u, ids); f.db.get(2)!.source_id = '99'; return m; };
    const out = await mergeTitles([{ keepId: 1, otherId: 2 }], f.deps);
    expect(out.results[0]).toMatchObject({ outcome: 'changed', why: 'moved' });
    expect(f.db.get(2)!.merged_into).toBeNull();
    expect(f.journal).toEqual([]);
    expect(out.batchId).toBeNull();
  });

  it('a kept row that changed since puts the other row back', async () => {
    const f = fakeDb([base({ id: 1, title: 'Kanata no Sora' }), base({ id: 2, title: 'Sky Beyond', ...LINK('anilist', '8') })]);
    const realRead = f.deps.read;
    f.deps.read = async (u, ids) => { const m = await realRead(u, ids); f.db.get(1)!.title = 'renamed meanwhile'; return m; };
    const out = await mergeTitles([{ keepId: 1, otherId: 2 }], f.deps);
    expect(out.results[0].outcome).toBe('changed');
    expect(f.db.get(2)).toMatchObject({ merged_into: null, source: 'anilist', source_id: '8', link_status: 'linked' });
  });

  it('a progress race is a conflict: both rows go back', async () => {
    const f = fakeDb([base({ id: 1, title: 'Velvet Engine', current_episode: 1 }), base({ id: 2, title: 'velvet engine', current_episode: 1, current_season: 2 })]);
    const realRead = f.deps.read;
    f.deps.read = async (u, ids) => { const m = await realRead(u, ids); f.db.get(1)!.current_episode = 4; return m; };
    const out = await mergeTitles([{ keepId: 1, otherId: 2 }], f.deps);
    expect(out.results[0]).toMatchObject({ outcome: 'changed', why: 'moved' });
    expect(f.db.get(2)!.merged_into).toBeNull();
    expect(f.db.get(1)!.current_episode).toBe(4);
  });

  it('no journal, no merge: the pair is put back and the pass stops', async () => {
    const f = fakeDb([
      base({ id: 1, title: 'A', current_episode: 1 }), base({ id: 2, title: 'a', current_episode: 5, ...LINK('anilist', '1') }),
      base({ id: 3, title: 'B' }), base({ id: 4, title: 'b' }),
    ], { failJournal: true });
    const out = await mergeTitles([{ keepId: 1, otherId: 2 }, { keepId: 3, otherId: 4 }], f.deps);
    expect(out).toMatchObject({ merged: 0, failed: 1, stopped: true, batchId: null });
    expect(out.results).toHaveLength(1);
    expect(f.db.get(2)).toMatchObject({ merged_into: null, source: 'anilist' });
    expect(f.db.get(1)!.current_episode).toBe(1);
    expect(f.db.get(4)!.merged_into).toBeNull();
  });

  it('skips a row already merged, gone, or in a second pair', async () => {
    const f = fakeDb([base({ id: 1, title: 'A' }), base({ id: 2, title: 'a', merged_into: 9 }), base({ id: 3, title: 'B' }), base({ id: 4, title: 'b' })]);
    const out = await mergeTitles([{ keepId: 1, otherId: 2 }, { keepId: 3, otherId: 4 }, { keepId: 4, otherId: 1 }, { keepId: 5, otherId: 6 }], f.deps);
    expect(out.results.map((r) => r.outcome)).toEqual(['changed', 'merged', 'changed', 'changed']);
    expect(out.merged).toBe(1);
  });

  it('unions the tags onto the kept row', async () => {
    const f = fakeDb([base({ id: 1, title: 'A' }), base({ id: 2, title: 'a' })], { tags: { 1: [10], 2: [10, 11] } });
    await mergeTitles([{ keepId: 1, otherId: 2 }], f.deps);
    expect(f.tags.get(1)).toEqual([10, 11]);
  });
});

describe('the writes (pure)', () => {
  it('the other row: merged_into, and only the link fields it really holds', () => {
    const o = base({ id: 2, title: 'x', ...LINK('anilist', '1') });
    const w = otherWrite(o, 1);
    expect(w.patch).toMatchObject({ merged_into: 1, link_status: 'unlinked', source: null, source_id: null });
    expect(w.before).toMatchObject({ merged_into: null, link_status: 'linked', source: 'anilist' });
    expect(otherWrite(base({ id: 3, title: 'y' }), 1)).toEqual({ patch: { merged_into: 1 }, before: { merged_into: null } });
  });

  it('the kept row: nothing to write when the name stays and nothing moves', () => {
    const k = base({ id: 1, title: 'Same', current_episode: 9 });
    const o = base({ id: 2, title: 'same' });
    expect(keptWrite(k, o, planMerge(k, o, 1))).toEqual({ patch: {}, before: {} });
  });
});
