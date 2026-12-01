import { describe, expect, it } from 'vitest';
import { barPercent, heroActions, newSeasonOf, posterLabel } from '@/components/media/wall/wall-view';
import type { MediaItem } from '@/components/media/types';

const item = (over: Partial<MediaItem>): MediaItem => ({
  id: 1, user_id: 'u', title: '[audit] T', type: 'Manhwa', status: 'Reading', created_at: '2026-01-01T00:00:00Z', ...over,
} as MediaItem);

describe('posterLabel', () => {
  it('reading: where he is, and how many are new', () => {
    expect(posterLabel(item({ current_chapter: 134, last_known_latest_chapter: 136 }))).toEqual({ main: 'Ch 134', extra: '2 new' });
    expect(posterLabel(item({ current_chapter: 136, last_known_latest_chapter: 136 }))).toEqual({ main: 'Ch 136', extra: null });
    // ahead of the source: no "new", no negative
    expect(posterLabel(item({ current_chapter: 140, last_known_latest_chapter: 136 }))).toEqual({ main: 'Ch 140', extra: null });
  });
  it('watching: the next episode out, or a new season', () => {
    const w = { type: 'Series', status: 'Watching' };
    expect(posterLabel(item({ ...w, current_season: 4, current_episode: 20, last_known_latest_season: 4, last_known_latest_episode: 21 }))).toEqual({ main: 'S4 · E20', extra: 'E21 out' });
    expect(posterLabel(item({ ...w, current_season: 2, current_episode: 11, last_known_latest_season: 2, last_known_latest_episode: 14 }))).toEqual({ main: 'S2 · E11', extra: '3 new' });
    expect(posterLabel(item({ ...w, current_season: 3, current_episode: 10, last_known_latest_season: 4, last_known_latest_episode: 1 }))).toEqual({ main: 'S3 · E10', extra: 'S4 out' });
  });
  it('a finished show that came back says so', () => {
    expect(posterLabel(item({ type: 'Series', status: 'Completed', current_season: 3, current_episode: 10, last_known_latest_season: 4, last_known_latest_episode: 1 }))).toEqual({ main: 'Completed', extra: 'S4 out' });
  });
});

describe('heroActions (an updating page: no "Read chapter")', () => {
  it('reading: +1 to the next chapter, and Caught up to the latest when it is further', () => {
    const a = heroActions(item({ current_chapter: 134, last_known_latest_chapter: 136 }));
    expect(a.plus).toEqual({ label: '+1 · Ch 135' });
    expect(a.caughtUp).toEqual({ label: 'Caught up · 136', patch: { current_chapter: 136 } });
    expect(a.startSeason).toBeNull();
    // one behind: +1 already catches him up, so no second button
    expect(heroActions(item({ current_chapter: 135, last_known_latest_chapter: 136 })).caughtUp).toBeNull();
    // latest unknown or he's ahead: +1 still works (never blocked)
    expect(heroActions(item({ current_chapter: 140, last_known_latest_chapter: 136 }))).toMatchObject({ plus: { label: '+1 · Ch 141' }, caughtUp: null });
  });
  it('watching: +1 and Caught up within the season', () => {
    const a = heroActions(item({ type: 'Anime', status: 'Watching', current_season: 1, current_episode: 4, last_known_latest_season: 1, last_known_latest_episode: 9 }));
    expect(a).toMatchObject({ plus: { label: '+1 · E5' }, caughtUp: { label: 'Caught up · E9', patch: { current_episode: 9 } } });
  });
  it('a Completed show with a new season says Start S4, not +1', () => {
    const a = heroActions(item({ type: 'Series', status: 'Completed', current_season: 3, current_episode: 10, last_known_latest_season: 4, last_known_latest_episode: 2 }));
    expect(a).toEqual({ plus: null, caughtUp: null, startSeason: { label: 'Start S4', patch: { current_season: 4, current_episode: 1 } } });
  });
  it('mid-season with a new season out keeps +1; at a season end (E0) it offers the new season', () => {
    const mid = heroActions(item({ type: 'Series', status: 'Watching', current_season: 3, current_episode: 5, last_known_latest_season: 4, last_known_latest_episode: 1 }));
    expect(mid.plus).toEqual({ label: '+1 · E6' });
    expect(mid.startSeason).toBeNull();
    const end = heroActions(item({ type: 'Series', status: 'Watching', current_season: 3, current_episode: 0, last_known_latest_season: 4, last_known_latest_episode: 1 }));
    expect(end.startSeason?.label).toBe('Start S4');
  });
  it('a film has nothing to count', () => {
    expect(heroActions(item({ type: 'Movie', status: 'Watching' }))).toEqual({ plus: null, caughtUp: null, startSeason: null });
  });
});

describe('barPercent / newSeasonOf', () => {
  it('against the latest known; no bar when unknown', () => {
    expect(barPercent(item({ current_chapter: 50, last_known_latest_chapter: 100 }))).toBe(50);
    expect(barPercent(item({ current_chapter: 50 }))).toBeNull();
    expect(barPercent(item({ type: 'Movie' }))).toBeNull();
  });
  it('newSeasonOf only for watch titles past their season', () => {
    expect(newSeasonOf(item({ type: 'Series', current_season: 2, last_known_latest_season: 3 }))).toBe(3);
    expect(newSeasonOf(item({ type: 'Series', current_season: 3, last_known_latest_season: 3 }))).toBeNull();
    expect(newSeasonOf(item({ type: 'Manhwa' }))).toBeNull();
  });
});
