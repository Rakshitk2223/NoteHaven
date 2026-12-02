import { describe, it, expect, vi } from 'vitest';
import type { Candidate, SearchResult } from '@/lib/media-sources';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} })); // pure parts only: no client calls
vi.mock('@/components/media/import/apply', () => ({ applyImport: vi.fn() }));
vi.mock('@/lib/media-bulk', () => ({ journalReachable: async () => true, undoBatch: vi.fn() }));

const { toMatch, matchNewTitles, MATCH_BATCH } = await import('@/components/media/import/match-new');
const { applyWeekly } = await import('@/components/media/import/weekly-apply');
const { applyImport } = await import('@/components/media/import/apply');

// Invented "[audit]" titles only.
const cand = (title: string, over: Partial<Candidate> = {}): Candidate => ({
  source: 'anilist', source_id: '501', title, alt_titles: [], cover: null, year: 2020, authors: [], format: 'MANHWA',
  medium: 'comic', country: 'KR', status: 'ongoing', chapters: null, episodes: null, latest_chapter: 150, score: 8, url: null,
  fit: 'exact', ...over,
} as Candidate);
const ok = (candidates: Candidate[]): SearchResult => ({ candidates, sources: [{ source: 'anilist', state: 'ok', count: candidates.length }] });

describe('a new title\'s match (toMatch)', () => {
  it('a confident match: sure, placed by its country, the full candidate kept for linking', () => {
    const m = toMatch({ key: 'k', title: '[audit] Ember Pact', category: null, progress: 10 }, ok([cand('[audit] Ember Pact')]), new Map());
    expect(m.plan).toEqual({ best: { title: '[audit] Ember Pact', source: 'anilist', source_id: '501' }, sure: true, category: 'Manhwa', existingId: null });
    expect(m.candidate?.source_id).toBe('501');
  });

  it('nothing near it: no match; a work he already has linked is named', () => {
    expect(toMatch({ key: 'k', title: '[audit] Ember Pact', category: null, progress: 1 }, ok([]), new Map()).plan.best).toBeNull();
    const mine = toMatch({ key: 'k', title: '[audit] Ember Pact', category: 'Manhwa', progress: 1 }, ok([cand('[audit] Ember Pact')]), new Map([['anilist:501', 77]]));
    expect(mine.plan.existingId).toBe(77);
  });
});

describe('matchNewTitles', () => {
  it('batches of ten, paced, every batch reported', async () => {
    const jobs = Array.from({ length: MATCH_BATCH + 3 }, (_, i) => ({ key: `k${i}`, title: `[audit] T${i}`, category: null, progress: null }));
    const calls: number[] = [];
    const slept: number[] = [];
    const got = new Map<string, unknown>();
    let done = false;
    await matchNewTitles(jobs, new Map(), { onBatch: (m) => { for (const [k, v] of m) got.set(k, v); }, onDone: () => { done = true; } }, {
      search: async (items) => { calls.push(items.length); return items.map(() => ok([])); },
      sleep: async (ms) => { slept.push(ms); },
      now: () => 0,
    });
    expect(calls).toEqual([MATCH_BATCH, 3]);
    expect(slept).toEqual([2500]);
    expect(got.size).toBe(jobs.length);
    expect(done).toBe(true);
  });
});

describe('applyWeekly links the new titles he kept linked', () => {
  it('inserted rows with link on go to the one bulk linker, expecting the row as added', async () => {
    vi.mocked(applyImport).mockResolvedValue({ batchId: 'b1', updated: 0, added: 2, skipped: 0, failed: 0, stoppedEarly: false, notPutBack: 0, mapNotSaved: 0, addedIds: { a: 11, b: 12 } });
    const link = vi.fn(async () => ({ batchId: 'L1', linked: 1, skipped: 0, failed: 0, stoppedEarly: false, notPutBack: 0, linkedIds: [11] }));
    const add = (k: string, linkOn: boolean) => ({ reader: { origin_key: k, title: ` [audit] ${k} ` }, category: 'Manhwa', link: linkOn });
    const w = { applyPlan: {}, sel: {}, pickMap: [], adds: [add('a', true), add('b', false)] } as never;
    const summary = { nothingToDo: false, bigAdd: false };
    const weekly = await import('@/lib/tachimanga/weekly');
    vi.spyOn(weekly, 'summarizeWeekly').mockReturnValue(summary as never);
    const r = await applyWeekly(w, [], { preflight: async () => true, candidates: new Map([['a', cand('[audit] A')], ['b', cand('[audit] B')]]), link: link as never });
    expect(link).toHaveBeenCalledWith([{ mediaId: 11, candidate: expect.objectContaining({ title: '[audit] A' }), expect: { title: '[audit] a', type: 'Manhwa' } }]);
    expect(r).toMatchObject({ ok: true, outcome: { linked: 1, linkBatchId: 'L1', batchId: 'b1' } });
  });
});
