import { describe, it, expect, vi, beforeEach } from 'vitest';

// A single tapped link writes at once; the cover is copied right behind it (coverBehind).
// One tracker row; updates honour their eq / is filters, as PostgREST would.
type Row = Record<string, unknown>;
let row: Row;
const writes: Row[] = [];
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      const filters: Array<[string, unknown]> = [];
      const q = {
        _patch: null as Row | null,
        select: () => q, limit: () => q,
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        is: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        update: (p: Row) => { q._patch = p; return q; },
        maybeSingle: async () => ({ data: row, error: null }),
        then: (res: (v: unknown) => unknown) => {
          let data: Row[] = [];
          if (q._patch) {
            const hit = filters.every(([k, v]) => (row[k] ?? null) === (v ?? null));
            if (hit) { writes.push(q._patch); row = { ...row, ...q._patch }; data = [{ id: row.id }]; }
          }
          return Promise.resolve({ data, error: null }).then(res);
        },
      };
      return q;
    },
  },
}));
vi.mock('@/lib/media-sources', async (orig) => ({ ...(await orig<object>()), fetchSourceDetail: async () => null }));
const STORE = 'https://proj.supabase.co/storage/v1/object/public/media-covers/abc.jpg';
let copy: { resolve: (v: unknown) => void; p: Promise<unknown> };
vi.mock('@/lib/media-cover', () => ({ copyCover: () => copy.p }));
const deferred = () => { let resolve!: (v: unknown) => void; const p = new Promise((r) => { resolve = r; }); return { resolve, p }; };
const tick = () => new Promise((r) => setTimeout(r, 0));

const { linkEntry } = await import('../media-link');
const candidate = { source: 'anilist', source_id: '7', title: 'Sky Song', cover: 'https://s4.anilist.co/file/anilistcdn/media/manga/cover/large/bx7.jpg', latest_chapter: null } as never;

beforeEach(() => {
  row = { id: 1, title: 'Sky Song', type: 'Manhwa', source: null, source_id: null, alt_ids: null, link_status: 'unlinked', linked_at: null, cover_pinned: false, cover_image: null, cover_origin: null, last_known_latest_chapter: null, latest_checked_at: null, latest_changed_at: null };
  writes.length = 0;
  copy = deferred();
});

describe('a tapped link: link first, cover right behind', () => {
  it('the link is written before the copy answers; the copied cover lands after it', async () => {
    const r = await linkEntry(1, candidate, { isNew: true, fromProposal: true, coverBehind: true });
    expect(r.ok).toBe(true);
    expect(row).toMatchObject({ link_status: 'linked', source_id: '7', cover_image: null }); // linked, cover not yet
    copy.resolve({ url: STORE, deduped: false });
    expect(await (r as { coverBehind: Promise<boolean> }).coverBehind).toBe(true);
    expect(row).toMatchObject({ cover_image: STORE, cover_origin: 'source' });
  });

  it('a failed copy leaves the link and his current cover as they are', async () => {
    row.cover_image = 'https://example.org/old.jpg';
    const r = await linkEntry(1, candidate, { isNew: true, fromProposal: true, coverBehind: true });
    copy.resolve({ url: null, reason: 'failed' });
    expect(await (r as { coverBehind: Promise<boolean> }).coverBehind).toBe(false);
    expect(row).toMatchObject({ link_status: 'linked', cover_image: 'https://example.org/old.jpg' });
  });

  it('a cover he pins (or picks) while the copy runs wins', async () => {
    const r = await linkEntry(1, candidate, { isNew: true, fromProposal: true, coverBehind: true });
    row = { ...row, cover_pinned: true, cover_image: 'https://proj.supabase.co/storage/v1/object/public/media-covers/his.jpg' };
    copy.resolve({ url: STORE, deduped: false });
    expect(await (r as { coverBehind: Promise<boolean> }).coverBehind).toBe(false);
    expect(row.cover_image).toContain('his.jpg');
  });

  it('Undo before the cover lands: the cover is never written and the link comes off', async () => {
    const r = await linkEntry(1, candidate, { isNew: true, fromProposal: true, coverBehind: true });
    if (!r.ok) throw new Error('link failed');
    const undone = r.undo();
    await tick();
    copy.resolve({ url: STORE, deduped: false });
    expect(await undone).toBe(true);
    expect(row).toMatchObject({ link_status: 'unlinked', source: null, source_id: null, cover_image: null });
    expect(writes.some((w) => 'cover_image' in w)).toBe(false);
  });

  it('Undo after the cover landed takes back the cover, then the link', async () => {
    const r = await linkEntry(1, candidate, { isNew: true, fromProposal: true, coverBehind: true });
    if (!r.ok) throw new Error('link failed');
    copy.resolve({ url: STORE, deduped: false });
    await (r as { coverBehind: Promise<boolean> }).coverBehind;
    expect(await r.undo()).toBe(true);
    expect(row).toMatchObject({ link_status: 'unlinked', source_id: null, cover_image: null, cover_origin: null });
    const order = writes.map((w) => ('cover_image' in w ? 'cover' : 'link'));
    expect(order).toEqual(['link', 'cover', 'cover', 'link']);
  });

  it('without coverBehind (bulk Approve, Fix match) the cover still goes in the same write', async () => {
    const r = linkEntry(1, candidate, { isNew: true, fromProposal: true });
    await tick();
    expect(row.link_status).toBe('unlinked'); // waiting on the copy
    copy.resolve({ url: STORE, deduped: false });
    expect(await r).toMatchObject({ ok: true, coverChanged: true });
    expect(writes).toHaveLength(1);
  });
});
