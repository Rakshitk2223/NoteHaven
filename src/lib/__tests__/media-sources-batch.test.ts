// fetchSourceDetailBatch: action=detail_batch (backend Unit 5) on a stubbed edge call.
import { describe, expect, it, vi } from 'vitest';

type CallResult = { ok: true; data: unknown } | { ok: false; reason: string; status: number | null; data?: unknown };
let answer: CallResult = { ok: true, data: null };
const sent: Array<Record<string, unknown>> = [];
vi.mock('@/lib/edge-function', () => ({
  mediaSearchCall: async (params: Record<string, unknown>) => { sent.push(params); return answer; },
  mediaSearchGet: async () => null,
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const { fetchSourceDetailBatch } = await import('@/lib/media-sources');

const items = [
  { source: 'anilist' as const, id: '1', type: 'Manhwa' },
  { source: 'tmdb' as const, id: '2', type: 'Series' },
];

describe('fetchSourceDetailBatch', () => {
  it('sends the items as JSON with lower-case types, and lines the results up', async () => {
    answer = { ok: true, data: { action: 'detail_batch', results: [
      { source: 'anilist', id: '1', state: 'ok', detail: { latest_chapter: 9 } },
      { source: 'tmdb', id: '2', state: 'error', reason: 'timeout', detail: { junk: true } },
    ] } };
    const r = await fetchSourceDetailBatch(items);
    expect(JSON.parse(String(sent.at(-1)!.items))).toEqual([{ source: 'anilist', id: '1', type: 'manhwa' }, { source: 'tmdb', id: '2', type: 'series' }]);
    expect(r).toEqual([
      { source: 'anilist', id: '1', state: 'ok', reason: undefined, retry_after: undefined, detail: { latest_chapter: 9 } },
      { source: 'tmdb', id: '2', state: 'error', reason: 'timeout', retry_after: undefined, detail: null },
    ]);
  });

  it('400 "unknown action" means this edge has no batch', async () => {
    answer = { ok: false, reason: 'server', status: 400, data: { error: 'unknown action "detail_batch"' } };
    expect(await fetchSourceDetailBatch(items)).toBe('unsupported');
  });

  it('any other failure, or a misaligned answer, is null (check one by one this time)', async () => {
    answer = { ok: false, reason: 'server', status: 400, data: { error: 'items must be an array' } };
    expect(await fetchSourceDetailBatch(items)).toBeNull();
    answer = { ok: false, reason: 'network', status: null };
    expect(await fetchSourceDetailBatch(items)).toBeNull();
    answer = { ok: true, data: { action: 'detail_batch', results: [{ state: 'ok', detail: {} }] } };
    expect(await fetchSourceDetailBatch(items)).toBeNull();
  });

  it('no items: no call', async () => {
    const before = sent.length;
    expect(await fetchSourceDetailBatch([])).toEqual([]);
    expect(sent.length).toBe(before);
  });
});
