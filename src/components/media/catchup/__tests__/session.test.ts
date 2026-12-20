import { describe, it, expect } from 'vitest';
import { catchUpQueue, doneLine, plusFive, sessionTotals, undoCount, unitsOf } from '../session';
import type { MediaItem } from '../../types';

const comic = (id: number, o: Partial<MediaItem> = {}): MediaItem => ({
  id, title: `T${id}`, type: 'Manhwa', status: 'Reading', current_chapter: 10, last_known_latest_chapter: 20, ...o,
} as MediaItem);
const show = (id: number, o: Partial<MediaItem> = {}): MediaItem => ({
  id, title: `S${id}`, type: 'Anime', status: 'Watching', current_season: 1, current_episode: 3, ...o,
} as MediaItem);
const pos = (ch: number | null, s: number | null, e: number | null) => ({ current_chapter: ch, current_season: s, current_episode: e });

describe('catchUpQueue', () => {
  it('keeps Up next order and drops titles with nothing to log (a film)', () => {
    const film = { id: 9, title: 'F', type: 'Movie', status: 'Watching' } as MediaItem;
    expect(catchUpQueue([comic(2), film, comic(1)]).map((i) => i.id)).toEqual([2, 1]);
  });
});

describe('plusFive', () => {
  it('adds five chapters', () => {
    expect(plusFive(comic(1))).toEqual({ current_chapter: 15 });
  });
  it('stops at the latest when fewer than five are out', () => {
    expect(plusFive(comic(1, { last_known_latest_chapter: 13 }))).toEqual({ current_chapter: 13 });
  });
  it('adds five when the latest is unknown', () => {
    expect(plusFive(comic(1, { last_known_latest_chapter: null }))).toEqual({ current_chapter: 15 });
  });
  it('nothing when he is at the latest', () => {
    expect(plusFive(comic(1, { last_known_latest_chapter: 10 }))).toBeNull();
  });
  it('episodes for a show, capped by this season\'s latest aired', () => {
    expect(plusFive(show(1, { last_known_latest_season: 1, last_known_latest_episode: 6 }))).toEqual({ current_episode: 6 });
  });
  it('a finished show that came back has Start S<n>, not +5', () => {
    expect(plusFive(show(1, { status: 'Completed', current_episode: 12, last_known_latest_season: 2, last_known_latest_episode: 4 }))).toBeNull();
  });
});

describe('session totals', () => {
  it('counts chapters, and a new season from episode 1', () => {
    expect(unitsOf({ before: pos(10, null, null), after: pos(14, null, null) })).toEqual({ chapters: 4, episodes: 0 });
    expect(unitsOf({ before: pos(null, 1, 12), after: pos(null, 2, 1) })).toEqual({ chapters: 0, episodes: 1 });
    expect(unitsOf({ before: pos(null, 2, 3), after: pos(null, 2, 7) })).toEqual({ chapters: 0, episodes: 4 });
  });
  it('a title moved back to where it started counts nothing', () => {
    const t = sessionTotals([{ before: pos(10, null, null), after: pos(10, null, null) }]);
    expect(t).toEqual({ chapters: 0, episodes: 0, titles: 0 });
    expect(doneLine(t)).toBe('Nothing logged');
  });
  it('reads the Done line', () => {
    const t = sessionTotals([
      { before: pos(10, null, null), after: pos(30, null, null) },
      { before: pos(5, null, null), after: pos(22, null, null) },
    ]);
    expect(doneLine(t)).toBe('37 chapters across 2 titles');
    expect(undoCount(t)).toBe(37);
    expect(doneLine({ chapters: 1, episodes: 4, titles: 2 })).toBe('1 chapter and 4 episodes across 2 titles');
  });
});
