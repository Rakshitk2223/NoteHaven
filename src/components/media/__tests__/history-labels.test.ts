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
    expect(historyLines([row]).map((l) => `${l.fromText} → ${l.toText}`)).toEqual(['Plan to Watch → Completed']);
    expect(historyLines([{ ...row, from_status: null }])[0].fromText).toBe('No status');
  });
  it('rows from different writes stay separate lines', () => {
    const lines = historyLines([r(12, 'current_episode', 7, 8, 2, '2026-12-02T11:00:00Z'), r(10, 'current_season', 1, 2, null)]);
    expect(lines.map((l) => `${l.fromText} → ${l.toText}`)).toEqual(['S2 · E7 → S2 · E8', 'Season 1 → Season 2']);
  });
});
