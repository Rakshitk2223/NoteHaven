import { describe, it, expect } from 'vitest';
import { runCoverRestore, scanCoverRestore, type RestoreJournalEntry, type RestoreRow } from '@/lib/cover-restore';

const OLD = 'https://cdn.old-site.example/covers/1.jpg';
const ART = 'https://s4.anilist.co/file/anilistcdn/media/manga/cover/large/bx1.jpg';
const COPY = 'https://proj.supabase.co/storage/v1/object/public/media-covers/' + 'a'.repeat(64) + '.jpg';
const MINE = 'https://cdn.reader-site.example/thumb/9.jpg';

let seq = 0;
const entry = (media_id: number, kind: string, before: Record<string, unknown>, after: Record<string, unknown>, over: Partial<RestoreJournalEntry> = {}): RestoreJournalEntry =>
  ({ id: ++seq, media_id, kind, before, after, created_at: '2026-10-02T09:00:00Z', undone_at: null, ...over });
const link = (id: number, old: string | null, art = ART) =>
  entry(id, 'link', { cover_image: old, cover_origin: null, cover_pinned: false, link_status: 'unlinked' }, { cover_image: art, cover_origin: 'source', cover_pinned: false, link_status: 'linked' });
const row = (id: number, over: Partial<RestoreRow> = {}): RestoreRow =>
  ({ id, title: `[audit] Title ${id}`, type: 'Manhwa', status: 'Completed', cover_image: ART, cover_pinned: false, ...over });

describe('scanCoverRestore', () => {
  it('offers a title whose link replaced a real cover and that still shows the link’s art', () => {
    const s = scanCoverRestore([link(1, OLD)], [row(1)]);
    expect(s.candidates).toEqual([expect.objectContaining({ id: 1, old: OLD, current: ART })]);
    expect(s.replaced).toBe(1);
  });

  it('follows the same art moved into his storage (same origin, unpinned): the guard is the copy', () => {
    const first = link(1, OLD);
    const move = entry(1, 'cover', { cover_image: ART, cover_origin: 'source', cover_pinned: false }, { cover_image: COPY, cover_origin: 'source', cover_pinned: false });
    const s = scanCoverRestore([first, move], [row(1, { cover_image: COPY })]);
    expect(s.candidates[0]).toMatchObject({ old: OLD, current: COPY });
  });

  it('never offers a title he pinned, picked other art for, or changed outside the journal', () => {
    const pick = entry(2, 'cover', { cover_image: ART, cover_origin: 'source' }, { cover_image: MINE, cover_origin: 'reader', cover_pinned: false });
    const s = scanCoverRestore(
      [link(1, OLD), link(2, OLD), pick, link(3, OLD)],
      [row(1, { cover_pinned: true }), row(2, { cover_image: MINE }), row(3, { cover_image: 'https://elsewhere.example/x.jpg' })],
    );
    expect(s.candidates).toEqual([]);
    expect(s).toMatchObject({ replaced: 3, pinned: 1, changedSince: 2 });
  });

  it('a link that found no cover (or not a web image) has nothing to bring back; a deleted title is gone', () => {
    const s = scanCoverRestore([link(1, null), link(2, 'data:image/png;base64,xx'), link(3, OLD)], [row(1), row(2)]);
    expect(s).toMatchObject({ candidates: [], noOldCover: 2, gone: 1, replaced: 3 });
  });

  it('ignores undone entries and links that left the cover alone', () => {
    const undone = { ...link(1, OLD), undone_at: '2026-10-03T00:00:00Z' };
    const same = entry(2, 'link', { cover_image: ART, link_status: 'unlinked' }, { cover_image: ART, link_status: 'linked' });
    const noCover = entry(3, 'link', { link_status: 'unlinked' }, { link_status: 'linked' });
    expect(scanCoverRestore([undone, same, noCover], [row(1), row(2), row(3)])).toMatchObject({ candidates: [], replaced: 0 });
  });

  it('a relink keeps the FIRST old cover; a restore he undid offers the title again', () => {
    const first = link(1, OLD);
    const relink = entry(1, 'link', { cover_image: ART, cover_origin: 'source' }, { cover_image: COPY, cover_origin: 'source' });
    expect(scanCoverRestore([first, relink], [row(1, { cover_image: COPY })]).candidates[0]).toMatchObject({ old: OLD, current: COPY });
    const restore = entry(1, 'cover', { cover_image: ART, cover_origin: 'source', cover_pinned: false }, { cover_image: COPY, cover_origin: 'manual', cover_pinned: true });
    expect(scanCoverRestore([first, restore], [row(1, { cover_image: COPY, cover_pinned: true })]).candidates).toEqual([]);
    const undone = { ...restore, undone_at: '2026-12-03T00:00:00Z' };
    expect(scanCoverRestore([first, undone], [row(1)]).candidates).toHaveLength(1);
  });

  it('lists Reading / Watching first, then A to Z', () => {
    const s = scanCoverRestore([link(1, OLD), link(2, OLD), link(3, OLD)], [
      row(1, { title: 'b' }), row(2, { title: 'a' }), row(3, { title: 'z', status: 'Reading' }),
    ]);
    expect(s.candidates.map((c) => c.id)).toEqual([3, 2, 1]);
  });
});

describe('runCoverRestore', () => {
  const cands = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, title: `t${i}`, type: 'Manga', status: 'Reading', old: `${OLD}?${i + 1}`, current: ART, replacedAt: '' }));

  it('copies, saves PINNED as his pick with the current cover as the guard; counts what couldn’t be fetched', async () => {
    const saved: unknown[] = [];
    const out = await runCoverRestore(cands(3), {
      copy: async (items) => items.map((it) => (it.mediaId === 2 ? { url: null, reason: 'fetch_failed' } : { url: COPY })),
      save: async (changes, batchId) => { saved.push({ changes, batchId }); return { written: changes.filter((c) => c.id !== 3).map((c) => c.id) }; },
      newBatchId: () => 'b1',
    });
    expect(saved).toEqual([{ batchId: 'b1', changes: [
      { id: 1, url: COPY, origin: 'manual', expect: ART },
      { id: 3, url: COPY, origin: 'manual', expect: ART },
    ] }]);
    expect(out).toMatchObject({ restored: 1, unfetchable: 1, changed: 1, done: 3, left: 0, stopped: null, batchId: 'b1' });
  });

  it('stops when copying is off or unreachable: never saves the outside link, says how many weren’t reached', async () => {
    let saves = 0;
    const out = await runCoverRestore(cands(25), {
      copy: async (items) => items.map(() => ({ url: null, reason: 'not_enabled' })),
      save: async () => { saves += 1; return { written: [] }; },
      newBatchId: () => 'b',
    });
    expect(saves).toBe(0);
    expect(out).toMatchObject({ stopped: 'not_enabled', restored: 0, left: 25, batchId: null });
  });

  it('Try 5 first: the same path on the first five only, one batch', async () => {
    const saved: Array<{ batchId: string; ids: number[] }> = [];
    const out = await runCoverRestore(cands(30), {
      copy: async (items) => items.map(() => ({ url: COPY })),
      save: async (changes, batchId) => { saved.push({ batchId, ids: changes.map((c) => c.id) }); return { written: changes.map((c) => c.id) }; },
      newBatchId: () => 'try',
    }, { limit: 5 });
    expect(saved).toEqual([{ batchId: 'try', ids: [1, 2, 3, 4, 5] }]);
    expect(out).toMatchObject({ total: 5, restored: 5, left: 0, batchId: 'try' });
  });

  it('Stop ends between steps of 10', async () => {
    let calls = 0;
    const out = await runCoverRestore(cands(25), {
      copy: async (items) => { calls += 1; return items.map(() => ({ url: COPY })); },
      save: async (changes) => ({ written: changes.map((c) => c.id) }),
      newBatchId: () => 'b',
      cancelled: () => calls >= 1,
    });
    expect(out).toMatchObject({ stopped: 'cancelled', restored: 10, left: 15 });
  });
});
