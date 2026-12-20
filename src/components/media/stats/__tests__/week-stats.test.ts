import { describe, expect, it } from 'vitest';
import {
  buildStats, deltaText, elapsedDays, periodFor, START_JUMP, stepsFrom, streakOf, type StatsLogRow,
} from '../week-stats';

// Local times, so the day a row falls on is the day History shows (IST on his devices).
const at = (ymd: string, hh = 12, mm = 0) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d, hh, mm).toISOString();
};
let n = 0;
const T = (id: number, status = 'Reading') => ({ id, title: `[test] Title ${id}`, type: 'Manga', cover_image: null, status });
const row = (media_id: number, field: string, from: number | null, to: number | null, when: string, extra: Partial<StatsLogRow> = {}): StatsLogRow => ({
  id: ++n, media_id, field, from_value: from, to_value: to, season: null, kind: 'log', origin: null, created_at: when,
  media_tracker: T(media_id), ...extra,
});
// A Sunday, so the week is Mon 14 – Sun 20 December 2026.
const NOW = new Date(2026, 11, 20, 18, 0);

describe('stepsFrom', () => {
  it('counts a run of +1s once, by its distance', () => {
    const rows = [row(1, 'current_chapter', 10, 11, at('2026-12-15', 9)), row(1, 'current_chapter', 11, 12, at('2026-12-15', 9, 1)), row(1, 'current_chapter', 12, 13, at('2026-12-15', 9, 2))];
    const s = stepsFrom(rows);
    expect(s).toHaveLength(1);
    expect(s[0].chapters).toBe(3);
  });

  // nh-test's case: S4 E16 → 26 by +1s, then S5 E1 → 9. About 20 episodes, never 10.
  const s4 = () => Array.from({ length: 10 }, (_, k) => row(7, 'current_episode', 16 + k, 17 + k, at('2026-12-16', 20, k), { season: 4 }));
  const s5Steps = () => Array.from({ length: 8 }, (_, k) => row(7, 'current_episode', 1 + k, 2 + k, at('2026-12-17', 21, k + 1), { season: 5 }));
  const eps = (rows: StatsLogRow[]) => stepsFrom(rows).reduce((a, x) => a + x.episodes, 0);

  it('a part move into the next season counts the new season from episode 1', () => {
    // casPartMove logs ONE row (E26 → E1, season 5); the +1s after it chain onto it.
    const move = row(7, 'current_episode', 26, 1, at('2026-12-17', 21), { season: 5 });
    expect(eps([...s4(), move, ...s5Steps()])).toBe(19);
    expect(buildStats([...s4(), move, ...s5Steps()], 'week', NOW).episodes).toBe(19);
  });

  it('a season + episode pair into the next season counts its episode too', () => {
    const when = at('2026-12-17', 21);
    const pair = [row(7, 'current_season', 4, 5, when), row(7, 'current_episode', 26, 1, when, { season: 5 })];
    expect(eps([...s4(), ...pair, ...s5Steps()])).toBe(19);
  });

  it('a step back within a season, or to an earlier season, still counts nothing', () => {
    expect(eps([row(7, 'current_episode', 10, 9, at('2026-12-16', 9), { season: 4 })])).toBe(0);
    expect(eps([row(7, 'current_episode', 5, 6, at('2026-12-16', 9), { season: 5 }), row(7, 'current_episode', 6, 3, at('2026-12-16', 10), { season: 4 })])).toBe(1); // only the E5 → 6
  });

  it('a mis-tap and its fix count nothing', () => {
    const rows = [row(1, 'current_chapter', 10, 11, at('2026-12-15', 9)), row(1, 'current_chapter', 11, 10, at('2026-12-15', 9, 1))];
    expect(stepsFrom(rows)).toHaveLength(0);
  });

  it('an Undo that mirrors an earlier line cancels it, even an import line', () => {
    const rows = [
      row(1, 'current_chapter', 40, 60, at('2026-12-15', 9), { origin: 'tachimanga' }),
      row(1, 'current_chapter', 60, 40, at('2026-12-15', 10), { kind: 'undo', origin: 'tachimanga' }),
    ];
    expect(stepsFrom(rows)).toHaveLength(0);
  });

  it('a jump from Not started is a starting position, a small first step is reading', () => {
    const big = [row(1, 'current_chapter', 0, START_JUMP + 1, at('2026-12-15'))];
    const small = [row(2, 'current_chapter', 0, 2, at('2026-12-15'))];
    expect(stepsFrom(big)).toHaveLength(0);
    expect(stepsFrom(small)[0].chapters).toBe(2);
  });

  it('going backwards counts nothing', () => {
    expect(stepsFrom([row(1, 'current_episode', 9, 4, at('2026-12-15'))])).toHaveLength(0);
  });

  it('keeps chapters and episodes apart', () => {
    const s = stepsFrom([row(1, 'current_episode', 3, 5, at('2026-12-15', 8)), row(2, 'current_chapter', 7, 9, at('2026-12-15', 9))]);
    expect(s.map((x) => [x.chapters, x.episodes]).sort()).toEqual([[0, 2], [2, 0]]);
  });
});

describe('periodFor', () => {
  it('week runs Monday to Sunday', () => {
    const p = periodFor('week', NOW);
    expect([p.from, p.to, p.label]).toEqual(['2026-12-14', '2026-12-20', '14 – 20 December']);
    expect(p.buckets.map((b) => b.short).join('')).toBe('MTWTFSS');
    expect(p.prev).toEqual({ from: '2026-12-07', to: '2026-12-13', name: 'last week' });
  });
  it('a week across months names both', () => {
    expect(periodFor('week', new Date(2026, 11, 31)).label).toBe('28 Dec – 3 Jan');
  });
  it('month has a bar per day; year a bar per month and no comparison', () => {
    expect(periodFor('month', NOW).buckets).toHaveLength(31);
    const y = periodFor('year', NOW);
    expect(y.buckets).toHaveLength(12);
    expect(y.prev).toBeNull();
  });
  it('elapsed days stop at today', () => {
    expect(elapsedDays({ from: '2026-12-14', to: '2026-12-20' }, '2026-12-16')).toBe(3);
    expect(elapsedDays({ from: '2026-12-14', to: '2026-12-20' }, '2026-12-25')).toBe(7);
  });
});

describe('streakOf', () => {
  it('counts back from today, or from yesterday while today is empty', () => {
    const days = new Set(['2026-12-17', '2026-12-18', '2026-12-19']);
    expect(streakOf(days, '2026-12-20').current).toBe(3);
    expect(streakOf(new Set([...days, '2026-12-20']), '2026-12-20').current).toBe(4);
    expect(streakOf(days, '2026-12-21').current).toBe(0);
  });
  it('finds the longest run and the day it ended', () => {
    const s = streakOf(new Set(['2026-10-01', '2026-10-02', '2026-10-03', '2026-12-20']), '2026-12-20');
    expect(s).toEqual({ current: 1, longest: 3, longestEnded: '2026-10-03' });
  });
});

describe('buildStats', () => {
  const rows = [
    row(1, 'current_chapter', 96, 134, at('2026-12-20', 10)),
    row(2, 'current_chapter', 12, 39, at('2026-12-15', 10)),
    row(3, 'current_episode', 11, 20, at('2026-12-19', 10)),
    row(4, 'current_chapter', 80, 88, at('2026-12-17', 10), { media_tracker: T(4, 'Completed') }),
    row(1, 'current_chapter', 80, 96, at('2026-12-10', 10)), // last week
  ];
  const s = buildStats(rows, 'week', NOW);

  it('totals, per day and the comparison', () => {
    expect([s.chapters, s.episodes, s.titles]).toEqual([38 + 27 + 8, 9, 4]);
    expect(s.prevChapters).toBe(16);
    expect(s.chaptersBy).toEqual([0, 27, 0, 8, 0, 0, 38]);
    expect(s.episodesBy[5]).toBe(9);
    expect(s.chaptersPerDay).toBe(Math.round(73 / 7));
  });
  it('most read is ordered by distance, with where he started and ended', () => {
    expect(s.mostRead.map((t) => t.title.id)).toEqual([1, 2, 3, 4]);
    expect([s.mostRead[0].fromText, s.mostRead[0].toText]).toEqual(['Ch 96', 'Ch 134']);
  });
  it('finished: Completed titles he moved this week', () => {
    expect(s.finished.map((f) => [f.title.id, f.day])).toEqual([[4, '2026-12-17']]);
  });
  it('a film marked Watched and then undone is not finished', () => {
    const film = { media_tracker: { ...T(9, 'Plan to Watch'), type: 'Movie' } };
    const r = buildStats([
      row(9, 'status', null, null, at('2026-12-18', 9), { ...film, from_status: 'Plan to Watch', to_status: 'Completed' }),
      row(9, 'status', null, null, at('2026-12-18', 9, 1), { ...film, kind: 'undo', from_status: 'Completed', to_status: 'Plan to Watch' }),
    ], 'week', NOW);
    expect(r.finished).toHaveLength(0);
  });
});

describe('deltaText', () => {
  it('reads as he would say it', () => {
    expect(deltaText(142, 111, 'last week')).toBe('↑ 31 from last week');
    expect(deltaText(5, 9, 'last week')).toBe('↓ 4 from last week');
    expect(deltaText(5, 5, 'last week')).toBe('Same as last week');
    expect(deltaText(5, null, undefined)).toBeNull();
  });
});
