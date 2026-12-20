import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/lib/media-bulk', () => ({ newBatchId: () => 'batch-1', restoreEntries: vi.fn(), writeJournal: vi.fn() }));

import {
  byActivity, movedText, neverStarted, offerOpen, offerText, parseOffer, statusEntries, type NeverStartedRow,
} from '../never-started';
import { moveNeverStarted, STATUS_CHUNK } from '../move-never-started';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-20T10:00:00+05:30');
const ago = (d: number) => new Date(NOW - d * DAY).toISOString();
const r = (id: number, extra: Partial<NeverStartedRow> = {}): NeverStartedRow =>
  ({ id, status: 'Watching', current_episode: null, current_chapter: null, current_season: null, last_activity_at: ago(180), ...extra });

describe('neverStarted', () => {
  it('takes Watching, nothing logged, season null or 1, idle 60+ days, no History', () => {
    const rows = [
      r(1), r(2, { current_episode: 0, current_season: 1 }),
      r(3, { current_episode: 4 }), r(4, { current_season: 3 }), r(5, { status: 'Reading' }),
      r(6, { last_activity_at: ago(10) }), r(7), r(8, { last_activity_at: null }), r(9, { current_chapter: 2 }),
    ];
    expect(neverStarted(rows, new Set([7]), NOW).map((x) => x.id)).toEqual([1, 2]);
  });
});

describe('the offer', () => {
  it('shows until he moves them or taps ×, then never again', () => {
    expect(offerOpen(null)).toBe(true);
    expect(offerOpen(parseOffer('{"state":"done"}'))).toBe(false);
    expect(offerOpen(parseOffer('{"state":"dismissed"}'))).toBe(false);
    expect(parseOffer('nope')).toBeNull();
    expect(parseOffer('{"state":"later"}')).toBeNull();
  });

  it('reads as he would say it', () => {
    expect(offerText(230)).toBe('230 titles marked Watching were never started');
    expect(offerText(1)).toBe('1 title marked Watching was never started');
    expect(movedText(230, 0, 0)).toEqual({ title: 'Moved 230 to Plan to Watch' });
    expect(movedText(228, 2, 0).description).toBe('2 changed since, left as they were.');
  });

  it('journals the status he saw and the one written, with his own last activity on both sides', () => {
    const at = '2026-06-22T09:14:03.123456+00:00';
    expect(statusEntries([5], new Map([[5, at]]))).toEqual([{
      media_id: 5, op: 'update',
      before: { status: 'Watching', last_activity_at: at },
      after: { status: 'Plan to Watch', last_activity_at: at },
    }]);
  });

  it('groups the times to put back, one write per distinct time', () => {
    const was = new Map<number, string | null>([[1, 'a'], [2, 'b'], [3, 'a'], [4, null]]);
    expect([...byActivity([1, 2, 3, 4, 5], was)]).toEqual([['a', [1, 3]], ['b', [2]]]);
  });
});

describe('moveNeverStarted', () => {
  const ids = Array.from({ length: STATUS_CHUNK * 2 + 3 }, (_, i) => i + 1);
  // Two times in the library: odd ids were last touched on one day, even ids on another.
  const timeOf = (id: number) => (id % 2 ? '2026-06-22T09:14:03.123456+00:00' : '2026-05-01T08:00:00+00:00');
  const deps = (over: Record<string, unknown> = {}) => ({
    userId: async () => 'u',
    activity: vi.fn(async (_u: string, chunk: number[]) => new Map(chunk.map((id) => [id, timeOf(id)]))),
    update: vi.fn(async (_u: string, chunk: number[]) => chunk.filter((id) => id !== 7)), // 7 changed since
    restamp: vi.fn(async (_u: string, _at: string, _ids: number[]) => {}),
    journal: vi.fn(async (_b: string, _e: Array<{ media_id: number; before: Record<string, unknown> }>) => {}),
    rollback: vi.fn(async () => {}),
    ...over,
  });

  it('moves in chunks, journals each, skips what changed since', async () => {
    const d = deps();
    const out = await moveNeverStarted(ids, d);
    expect(d.update).toHaveBeenCalledTimes(3);
    expect(d.journal).toHaveBeenCalledTimes(3);
    expect(out).toMatchObject({ batchId: 'batch-1', moved: ids.length - 1, skipped: 1, failed: 0 });
    expect(out.movedIds).not.toContain(7);
  });

  it('puts back a chunk it cannot journal and never counts it moved', async () => {
    let n = 0;
    const d = deps({ journal: vi.fn(async () => { if (++n === 2) throw new Error('journal down'); }) });
    const out = await moveNeverStarted(ids, d);
    expect(d.rollback).toHaveBeenCalledTimes(1);
    expect(out.failed).toBe(STATUS_CHUNK);
    expect(out.moved).toBe(ids.length - 1 - STATUS_CHUNK);
    expect(out.movedIds.some((id) => id > STATUS_CHUNK && id <= STATUS_CHUNK * 2)).toBe(false);
  });

  it('puts his own last activity back after each status write, only on the titles it moved', async () => {
    const d = deps();
    const order: string[] = [];
    d.update.mockImplementation(async (_u: string, chunk: number[]) => { order.push('update'); return chunk.filter((id) => id !== 7); });
    d.restamp.mockImplementation(async () => { order.push('restamp'); });
    d.journal.mockImplementation(async () => { order.push('journal'); });
    await moveNeverStarted(ids, d);
    expect(order.slice(0, 4)).toEqual(['update', 'restamp', 'restamp', 'journal']);
    const restamped = d.restamp.mock.calls.flatMap(([, at, group]) => group.map((id) => ({ id, at })));
    expect(restamped).toHaveLength(ids.length - 1);
    expect(restamped.every(({ id, at }) => at === timeOf(id))).toBe(true);
    expect(restamped.some(({ id }) => id === 7)).toBe(false);
    const journaled = d.journal.mock.calls.flatMap(([, entries]) => entries);
    expect(journaled.every((e) => e.before.last_activity_at === timeOf(e.media_id))).toBe(true);
  });

  it('never writes a status it has no times for', async () => {
    const d = deps({ activity: vi.fn(async () => { throw new Error('offline'); }) });
    const out = await moveNeverStarted(ids, d);
    expect(d.update).not.toHaveBeenCalled();
    expect(out).toMatchObject({ moved: 0, failed: ids.length });
  });

  it('a failed write counts failed, nothing journaled for it', async () => {
    const d = deps({ update: vi.fn(async () => { throw new Error('offline'); }) });
    const out = await moveNeverStarted(ids, d);
    expect(out).toMatchObject({ moved: 0, failed: ids.length });
    expect(d.journal).not.toHaveBeenCalled();
  });
});
