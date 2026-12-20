import { describe, it, expect } from 'vitest';
import { originLabel } from '../history-labels';

describe('originLabel (History rows)', () => {
  it('labels import-written rows, including their undo rows (same origin)', () => {
    expect(originLabel('tachimanga')).toBe('via Tachimanga');
  });
  it('leaves hand logs and unknown origins unlabelled', () => {
    for (const o of [null, undefined, '', 'something-else']) expect(originLabel(o)).toBeNull();
  });
});

describe('historyLines: one write, one line', async () => {
  const { historyLines } = await import('../history-labels');
  const at = '2026-12-02T10:00:00Z';
  const r = (id: number, field: string, from: number | null, to: number | null, season: number | null, created_at = at) =>
    ({ id, media_id: 7, field, from_value: from, to_value: to, season, kind: 'log', created_at });
  it('adding midway at S2 · E7 (season + episode in the same instant) reads as one line', () => {
    const lines = historyLines([r(11, 'current_episode', 0, 7, 2), r(10, 'current_season', 1, 2, null)]);
    expect(lines).toHaveLength(1);
    expect(`${lines[0].fromText} → ${lines[0].toText}`).toBe('Not started → S2 · E7');
    // Either row order from the database.
    expect(historyLines([r(10, 'current_season', 1, 2, null), r(11, 'current_episode', 12, 7, 2)]).map((l) => `${l.fromText} → ${l.toText}`)).toEqual(['E12 → S2 · E7']);
  });
  it('a film marked Watched (field status, migration 33) reads as its statuses', () => {
    const row = { id: 20, media_id: 7, field: 'status', from_value: null, to_value: null, season: null, kind: 'log', from_status: 'Plan to Watch', to_status: 'Completed', created_at: at };
    expect(historyLines([row]).map((l) => `${l.fromText} → ${l.toText}`)).toEqual(['Not started → Finished']); // one name per state (pick A #9)
    expect(historyLines([{ ...row, from_status: null }])[0].fromText).toBe('No status');
  });
  it('rows from different writes stay separate lines', () => {
    const lines = historyLines([r(12, 'current_episode', 7, 8, 2, '2026-12-02T11:00:00Z'), r(10, 'current_season', 1, 2, null)]);
    expect(lines.map((l) => `${l.fromText} → ${l.toText}`)).toEqual(['S2 · E7 → S2 · E8', 'Season 1 → Season 2']);
  });
});

describe('collapseRuns: History as he would tell it', async () => {
  const { collapseRuns, historyLines } = await import('../history-labels');
  const t = (min: number) => new Date(Date.parse('2026-12-19T10:00:00Z') + min * 60_000).toISOString();
  // newest first, as the database returns them
  const r = (id: number, media_id: number, from: number, to: number, min: number, extra: Record<string, unknown> = {}) =>
    ({ id, media_id, field: 'current_chapter', from_value: from, to_value: to, season: null, kind: 'log', created_at: t(min), ...extra });
  const text = (rows: ReturnType<typeof r>[]) => collapseRuns(historyLines(rows)).map((l) => `${l.media_id}: ${l.fromText} → ${l.toText}`);

  it('a burst of +1s on one title is one line from start to end', () => {
    expect(text([r(5, 1, 44, 45, 4), r(4, 1, 43, 44, 3), r(3, 1, 42, 43, 2), r(2, 1, 41, 42, 1)])).toEqual(['1: Ch 41 → Ch 45']);
  });
  it('a +1 and its −1 (or its Undo) show nothing', () => {
    expect(text([r(2, 1, 42, 41, 1), r(1, 1, 41, 42, 0)])).toEqual([]);
    expect(text([r(2, 1, 42, 41, 1, { kind: 'undo' }), r(1, 1, 41, 42, 0)])).toEqual([]);
  });
  it('runs on two titles interleaved stay apart, each collapsed', () => {
    expect(text([r(4, 2, 11, 12, 3), r(3, 1, 42, 43, 2), r(2, 2, 10, 11, 1), r(1, 1, 41, 42, 0)])).toEqual(['2: Ch 10 → Ch 12', '1: Ch 41 → Ch 43']);
  });
  it('a film marked Watched and then undone shows nothing', () => {
    const st = (id: number, from: string, to: string, min: number, kind = 'log') =>
      ({ id, media_id: 3, field: 'status', from_value: null, to_value: null, season: null, kind, from_status: from, to_status: to, created_at: t(min) });
    expect(collapseRuns(historyLines([st(2, 'Completed', 'Plan to Watch', 1, 'undo'), st(1, 'Plan to Watch', 'Completed', 0)]))).toEqual([]);
    expect(collapseRuns(historyLines([st(1, 'Plan to Watch', 'Completed', 0)]))).toHaveLength(1);
  });
  it('a move into the next season stays its own line, named from the old season; the +1s after it are one line', () => {
    const ep = (id: number, from: number, to: number, season: number, min: number) => ({ ...r(id, 1, from, to, min), field: 'current_episode', season });
    expect(text([ep(5, 2, 3, 5, 4), ep(4, 1, 2, 5, 3), ep(3, 26, 1, 5, 2), ep(2, 25, 26, 4, 1)]))
      .toEqual(['1: S5 · E1 → S5 · E3', '1: S4 · E26 → S5 · E1', '1: S4 · E25 → S4 · E26']);
  });
  it('the day view keeps the season crossing apart too: S4 · E26 → S5 · E1, then S5 · E1 → 9', async () => {
    const { dayRows } = await import('../history-labels');
    const ep = (id: number, from: number, to: number, season: number, min: number) => ({ ...r(id, 1, from, to, min * 60), field: 'current_episode', season });
    // One day: S4's last episode, the step into S5, then eight +1s an hour or more apart (separate sittings, so collapseRuns keeps them).
    const rows = [ep(10, 8, 9, 5, 9), ep(9, 7, 8, 5, 8), ep(8, 6, 7, 5, 7), ep(7, 5, 6, 5, 6), ep(6, 4, 5, 5, 5), ep(5, 3, 4, 5, 4), ep(4, 2, 3, 5, 3), ep(3, 1, 2, 5, 2), ep(2, 26, 1, 5, 1), ep(1, 25, 26, 4, 0)];
    const out = dayRows(collapseRuns(historyLines(rows)), Date.parse(t(60 * 10)));
    expect(out.map((d) => [d.text, d.count])).toEqual([['S5 · E1 → S5 · E9', '8 episodes'], ['S4 · E26 → S5 · E1', null], ['S4 · E25 → S4 · E26', '1 episode']]);
  });
  it('separate sittings, a jump that doesn\'t chain, and import lines stay separate', () => {
    expect(text([r(2, 1, 42, 43, 60 * 5), r(1, 1, 41, 42, 0)])).toEqual(['1: Ch 42 → Ch 43', '1: Ch 41 → Ch 42']);
    expect(text([r(2, 1, 50, 51, 1), r(1, 1, 41, 42, 0)])).toEqual(['1: Ch 50 → Ch 51', '1: Ch 41 → Ch 42']);
    expect(text([r(2, 1, 42, 43, 1), r(1, 1, 41, 42, 0, { origin: 'tachimanga' })])).toEqual(['1: Ch 42 → Ch 43', '1: Ch 41 → Ch 42']);
  });
});
