import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---- in-memory Supabase: tracker rows, the journal, proposals --------------------
type Row = Record<string, unknown>;
const tracker = new Map<number, Row>();
let journal: Row[] = [];
const decided: number[] = [];
const reopened: number[] = [];
let failJournal = false;

function builder(table: string) {
  const q = {
    _op: 'select' as 'select' | 'update' | 'delete',
    _patch: null as Row | null,
    _filters: [] as Array<[string, string, unknown]>,
    _in: null as null | [string, unknown[]],
    update(p: Row) { q._op = 'update'; q._patch = p; return q; },
    delete() { q._op = 'delete'; return q; },
    insert(rows: Row[]) {
      if (table === 'media_bulk_journal') {
        if (failJournal) return Promise.resolve({ error: { message: 'journal down' } });
        journal.push(...rows.map((r, i) => ({ id: journal.length + i + 1, undone_at: null, ...r })));
      }
      return Promise.resolve({ error: null });
    },
    eq(c: string, v: unknown) { q._filters.push(['eq', c, v]); return q; },
    is(c: string, v: unknown) { q._filters.push(['is', c, v]); return q; },
    neq(c: string, v: unknown) { q._filters.push(['neq', c, v]); return q; },
    limit() { return q.run(); },
    in(c: string, v: unknown[]) {
      q._in = [c, v];
      if (table === 'media_link_proposals') { (q._patch?.decision === null ? reopened : decided).push(...(v as number[])); return Promise.resolve({ error: null }); }
      return q.run();
    },
    order() { return q; },
    range() { return q.run(); },
    maybeSingle() { const id = Number(q._filters.find(([, c]) => c === 'id')?.[2]); return Promise.resolve({ data: tracker.get(id) ? { ...tracker.get(id) } : null, error: null }); },
    select(_c?: string, o?: { head?: boolean }) {
      if (table === 'media_tags') return { eq: () => Promise.resolve({ count: 0, error: null }) };
      if (o?.head) return q;
      return q._op === 'select' ? q : q.run();
    },
    matches(r: Row) { return q._filters.every(([op, c, v]) => (op === 'is' ? (r[c] ?? null) === v : op === 'neq' ? r[c] !== v : r[c] === v)); },
    run() {
      if (table === 'media_bulk_journal') {
        if (q._op === 'update' && q._in) { for (const r of journal) if ((q._in[1] as number[]).includes(r.id as number)) Object.assign(r, q._patch); return Promise.resolve({ error: null }); }
        return Promise.resolve({ data: journal.filter((r) => q.matches(r)), error: null });
      }
      const hit = [...tracker.values()].filter((r) => q.matches(r) && (!q._in || q._in[1].includes(r[q._in[0]])));
      if (q._op === 'select') return Promise.resolve({ data: hit.map((r) => ({ ...r })), error: null });
      for (const r of hit) if (q._op === 'update') tracker.set(r.id as number, { ...r, ...q._patch });
      return Promise.resolve({ data: hit.map((r) => ({ id: r.id })), error: null });
    },
  };
  return q;
}
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: (t: string) => builder(t), auth: { getSession: async () => ({ data: { session: { user: { id: 'u' } } } }) } },
}));
vi.mock('@/lib/media-link', () => ({
  linkEntry: vi.fn(),
  readLinkRows: async (ids: number[]) => new Map(ids.filter((id) => tracker.has(id)).map((id) => [id, { ...tracker.get(id)! }])),
}));

const { moveLinkHere } = await import('../link/move-link');
const { undoBatch } = await import('@/lib/media-bulk');

const base = (id: number, over: Row = {}): Row => ({
  id, user_id: 'u', title: `[audit] ${id}`, type: 'Anime', source: null, source_id: null, alt_ids: null,
  link_status: 'unlinked', linked_at: null, cover_pinned: false, cover_image: 'https://mine/c.jpg', cover_origin: 'manual',
  last_known_latest_chapter: null, latest_checked_at: null, latest_changed_at: null, last_known_latest_season: null, last_known_latest_episode: null,
  current_episode: 5, ...over,
});
const cand = { source: 'anilist', source_id: '7', title: 'Work', cover: 'https://src/c.jpg' } as never;
const held = (id: number) => base(id, { title: '[audit] Special', source: 'anilist', source_id: '7', link_status: 'linked', linked_at: 'then', last_known_latest_episode: 1, current_episode: 1, cover_image: 'https://src/special.jpg', cover_origin: 'source' });
let linkFails: false | 'changed' | 'error' = false;
const fakeLink = vi.fn(async (id: number) => {
  if (linkFails) return { ok: false as const, reason: linkFails };
  const r = tracker.get(id)!;
  const written = { source: 'anilist', source_id: '7', link_status: 'linked', linked_at: 'now', cover_image: 'https://src/c.jpg', cover_origin: 'source' };
  tracker.set(id, { ...r, ...written });
  return { ok: true as const, undo: async () => true, detail: null, coverChanged: true, before: r, written };
});

beforeEach(() => { tracker.clear(); journal = []; failJournal = false; linkFails = false; fakeLink.mockClear(); });

describe('moveLinkHere (one work, one title: the link moves)', () => {
  it('the holder lets go (keeping its title, progress and cover), this title takes it; one batch of two', async () => {
    tracker.set(1, held(1));
    tracker.set(2, base(2, { title: '[audit] Show' }));
    const r = await moveLinkHere(2, 1, cand, { link: fakeLink as never });
    expect(r.ok).toBe(true);
    expect(tracker.get(1)).toMatchObject({ link_status: 'unlinked', source: null, source_id: null, last_known_latest_episode: null, title: '[audit] Special', current_episode: 1, cover_image: 'https://src/special.jpg' });
    expect(tracker.get(2)).toMatchObject({ link_status: 'linked', source: 'anilist', source_id: '7', current_episode: 5 });
    expect(journal).toHaveLength(2);
    expect(new Set(journal.map((j) => j.batch_id)).size).toBe(1);
    expect(journal.map((j) => [j.kind, j.media_id])).toEqual([['link', 1], ['link', 2]]);
    // The new link is guarded on the row as read.
    expect(fakeLink).toHaveBeenCalledWith(2, cand, expect.objectContaining({ fromProposal: true, expect: expect.objectContaining({ title: '[audit] Show', link_status: 'unlinked' }) }));
  });

  it('Undo puts both back', async () => {
    tracker.set(1, held(1));
    tracker.set(2, base(2));
    const r = await moveLinkHere(2, 1, cand, { link: fakeLink as never });
    if (r.ok !== true) throw new Error('moved');
    const u = await undoBatch(r.batchId);
    expect(u.restored).toBe(2);
    expect(tracker.get(1)).toMatchObject({ link_status: 'linked', source: 'anilist', source_id: '7', last_known_latest_episode: 1 });
    expect(tracker.get(2)).toMatchObject({ link_status: 'unlinked', source: null, cover_image: 'https://mine/c.jpg', cover_origin: 'manual' });
  });

  it('a holder that no longer holds the work: nothing written, "not-held"', async () => {
    tracker.set(1, base(1));
    tracker.set(2, base(2));
    expect(await moveLinkHere(2, 1, cand, { link: fakeLink as never })).toEqual({ ok: false, reason: 'not-held' });
    expect(fakeLink).not.toHaveBeenCalled();
    expect(journal).toHaveLength(0);
  });

  it('this title changed meanwhile: the holder gets its link back, nothing journaled', async () => {
    tracker.set(1, held(1));
    tracker.set(2, base(2));
    linkFails = 'changed';
    expect(await moveLinkHere(2, 1, cand, { link: fakeLink as never })).toEqual({ ok: false, reason: 'changed' });
    expect(tracker.get(1)).toMatchObject({ link_status: 'linked', source: 'anilist', source_id: '7' });
    expect(journal).toHaveLength(0);
  });

  it('no journal, no move: both are put back', async () => {
    tracker.set(1, held(1));
    tracker.set(2, base(2));
    failJournal = true;
    expect(await moveLinkHere(2, 1, cand, { link: fakeLink as never })).toEqual({ ok: false, reason: 'failed' });
    expect(tracker.get(1)).toMatchObject({ link_status: 'linked', source_id: '7' });
    expect(tracker.get(2)).toMatchObject({ link_status: 'unlinked', source: null, cover_image: 'https://mine/c.jpg' });
  });
});
