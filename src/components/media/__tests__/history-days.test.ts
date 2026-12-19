import { describe, it, expect } from 'vitest';
import { collapseRuns, dayLabel, dayRows, historyLines, type HistRow } from '../history-labels';

const NOW = new Date(2026, 11, 20, 12, 0).getTime();
const at = (daysAgo: number, h: number, m = 0) => new Date(2026, 11, 20 - daysAgo, h, m).toISOString();
let n = 0;
const ch = (from: number, to: number, created_at: string, o: Partial<HistRow> = {}): HistRow =>
  ({ id: ++n, media_id: 1, field: 'current_chapter', from_value: from, to_value: to, season: null, kind: 'log', created_at, ...o });
const rows = (r: HistRow[]) => dayRows(collapseRuns(historyLines(r)), NOW);

describe('dayRows (one History row per day)', () => {
  it('a day of chapters is one row with a count, newest day first', () => {
    const r = rows([ch(133, 134, at(0, 9, 30)), ch(131, 133, at(0, 8)), ch(130, 131, at(1, 22)), ch(128, 130, at(1, 7)), ch(120, 128, at(5, 20))]);
    expect(r.map((x) => [x.day, x.text, x.count])).toEqual([
      ['Today', 'Ch 131 → 134', '3 chapters'],
      ['Yesterday', 'Ch 128 → 131', '3 chapters'],
      ['Tue 15 Dec', 'Ch 120 → 128', '8 chapters'],
    ]);
  });

  it('a +1 and its −1 on the same day leave nothing', () => {
    expect(rows([ch(41, 40, at(0, 10, 1), { kind: 'log' }), ch(40, 41, at(0, 10))])).toEqual([]);
  });

  it('an import keeps its own row and says so; a status change has no count', () => {
    const r = rows([
      ch(50, 60, at(0, 9), { origin: 'tachimanga' }),
      ch(49, 50, at(0, 8)),
      { id: ++n, media_id: 1, field: 'status', from_value: null, to_value: null, season: null, kind: 'log', from_status: 'Watching', to_status: 'Completed', created_at: at(2, 9) },
    ]);
    expect(r.map((x) => [x.text, x.count, x.via])).toEqual([
      ['Ch 50 → 60', '10 chapters', 'via Tachimanga'],
      ['Ch 49 → 50', '1 chapter', null],
      ['Watching → Finished', null, null],
    ]);
  });

  it('day labels follow his calendar', () => {
    expect(dayLabel(new Date(2026, 11, 20, 0, 5).getTime(), NOW)).toBe('Today');
    expect(dayLabel(new Date(2026, 11, 19, 23, 55).getTime(), NOW)).toBe('Yesterday');
    expect(dayLabel(new Date(2026, 11, 6, 9).getTime(), NOW)).toBe('Sun 6 Dec');
  });
});
