import { describe, it, expect, vi, beforeEach } from 'vitest';
import { detailsDirty, detailsFormOf, detailsPatch, tagsChanged, type DetailsRow } from '@/lib/media-details';

// ---- in-memory media_tracker with guarded updates (for the writer) ----------------
type Row = Record<string, unknown>;
const tracker = new Map<number, Row>();
function builder() {
  const q = {
    _patch: null as Row | null, _f: [] as Array<(r: Row) => boolean>,
    update: (p: Row) => { q._patch = p; return q; },
    eq: (c: string, v: unknown) => { q._f.push((r) => r[c] === v); return q; },
    is: (c: string, v: unknown) => { q._f.push((r) => (r[c] ?? null) === v); return q; },
    select: () => {
      const hit = [...tracker.values()].filter((r) => q._f.every((f) => f(r)));
      for (const r of hit) tracker.set(r.id as number, { ...r, ...q._patch });
      return Promise.resolve({ data: hit.map((r) => ({ id: r.id })), error: null });
    },
  };
  return q;
}
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => builder(), auth: { getSession: async () => ({ data: { session: { user: { id: 'u' } } } }) } },
}));
const { saveDetails } = await import('../media-details-write');

const row = (over: Partial<DetailsRow> = {}): DetailsRow => ({ title: '[audit] Title', rating: null, platform: null, resume_url: null, ...over });

describe('detailsPatch (Edit details…)', () => {
  it('writes only what changed, trimmed; empty means none', () => {
    const r = row({ rating: 7, platform: 'Webtoon' });
    const out = detailsPatch(r, { ...detailsFormOf(r), title: '  [audit] Renamed ', platform: '  ' });
    expect(out).toEqual({ ok: true, patch: { title: '[audit] Renamed', platform: null } });
    expect(detailsPatch(r, detailsFormOf(r))).toEqual({ ok: true, patch: {} });
  });

  it('says which field is wrong and why', () => {
    const f = detailsFormOf(row());
    expect(detailsPatch(row(), { ...f, title: '  ' })).toMatchObject({ ok: false, field: 'title' });
    expect(detailsPatch(row(), { ...f, rating: '11' })).toMatchObject({ ok: false, field: 'rating' });
    expect(detailsPatch(row(), { ...f, rating: '7.5' })).toMatchObject({ ok: false, field: 'rating' });
    expect(detailsPatch(row(), { ...f, resume_url: 'javascript:alert(1)' })).toMatchObject({ ok: false, field: 'resume_url' });
    expect(detailsPatch(row(), { ...f, rating: ' 8 ', resume_url: 'https://example.com/read' })).toEqual({ ok: true, patch: { rating: 8, resume_url: 'https://example.com/read' } });
  });

  it('dirty and tag changes', () => {
    const r = row({ rating: 5 });
    expect(detailsDirty(r, detailsFormOf(r))).toBe(false);
    expect(detailsDirty(r, { ...detailsFormOf(r), rating: '6' })).toBe(true);
    expect(tagsChanged([1, 2], [2, 1])).toBe(false);
    expect(tagsChanged([1, 2], [1])).toBe(true);
  });
});

describe('saveDetails (guarded on what he saw)', () => {
  beforeEach(() => tracker.clear());

  it('writes the changed columns; Undo puts them back', async () => {
    tracker.set(1, { id: 1, user_id: 'u', title: 'A', rating: null, platform: 'X', resume_url: null });
    const res = await saveDetails(1, row({ title: 'A', platform: 'X' }), { title: 'B', rating: 9 });
    expect(res.ok).toBe(true);
    expect(tracker.get(1)).toMatchObject({ title: 'B', rating: 9, platform: 'X' });
    if (res.ok) expect(await res.undo()).toBe(true);
    expect(tracker.get(1)).toMatchObject({ title: 'A', rating: null });
  });

  it('a value changed elsewhere since is never overwritten', async () => {
    tracker.set(1, { id: 1, user_id: 'u', title: 'Renamed on the phone', rating: null, platform: null, resume_url: null });
    expect(await saveDetails(1, row({ title: 'A' }), { title: 'B' })).toEqual({ ok: false, reason: 'changed' });
    expect(tracker.get(1)!.title).toBe('Renamed on the phone');
  });

  it('Undo leaves a row he changed again after the save', async () => {
    tracker.set(1, { id: 1, user_id: 'u', title: 'A', rating: null, platform: null, resume_url: null });
    const res = await saveDetails(1, row({ title: 'A' }), { title: 'B' });
    tracker.set(1, { ...tracker.get(1)!, title: 'C' });
    if (res.ok) expect(await res.undo()).toBe(false);
    expect(tracker.get(1)!.title).toBe('C');
  });
});
