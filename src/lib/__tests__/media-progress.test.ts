import { describe, it, expect } from 'vitest';
import { nextProgress, type ProgressPosition } from '@/lib/media-progress';

const seasons = [
  { season_number: 1, episode_count: 12, air_date: null, name: 'Season 1' },
  { season_number: 2, episode_count: 10, air_date: null, name: 'Season 2' },
];
const at = (s: number | null, e: number | null, c: number | null = null): ProgressPosition =>
  ({ current_season: s, current_episode: e, current_chapter: c });

describe('nextProgress: episodes', () => {
  it('rolls forward over a season boundary', () => {
    const r = nextProgress(at(1, 11), 'current_episode', { delta: 3 }, { seasons });
    expect(r).toMatchObject({ season: 2, to: 2, rolledOver: true, clamped: false });
    expect(r.patch).toEqual({ current_episode: 2, current_season: 2 });
  });
  it('rolls backward over a season boundary', () => {
    const r = nextProgress(at(2, 1), 'current_episode', { delta: -2 }, { seasons });
    expect(r).toMatchObject({ season: 1, to: 11, rolledOver: true });
  });
  it('a big jump from behind stops at the last episode of the last season', () => {
    const r = nextProgress(at(2, 9), 'current_episode', { delta: 50 }, { seasons });
    expect(r).toMatchObject({ season: 2, to: 10, clamped: true });
    // rolled over from S1, then capped at S2's end
    expect(nextProgress(at(1, 12), 'current_episode', { delta: 50 }, { seasons })).toMatchObject({ season: 2, to: 10, clamped: true });
  });
  it('never blocks: +1 at the end of the last known season goes on (the source lags)', () => {
    const r = nextProgress(at(2, 10), 'current_episode', { delta: 1 }, { seasons });
    expect(r).toMatchObject({ season: 2, to: 11, clamped: false });
    expect(nextProgress(at(2, 12), 'current_episode', { delta: 3 }, { seasons })).toMatchObject({ season: 2, to: 15, clamped: false });
  });
  it('never blocks: S3 E5 when only two seasons are listed', () => {
    const r = nextProgress(at(3, 4), 'current_episode', { delta: 1 }, { seasons });
    expect(r).toMatchObject({ season: 3, to: 5, clamped: false });
    expect(r.patch).toEqual({ current_episode: 5 });
    expect(nextProgress(at(3, 1), 'current_episode', { set: 5 }, { seasons })).toMatchObject({ season: 3, to: 5, clamped: false });
    // going back from an unlisted season still finds S2's end
    expect(nextProgress(at(3, 1), 'current_episode', { delta: -1 }, { seasons })).toMatchObject({ season: 2, to: 10, rolledOver: true });
  });
  it('floors at S1E0', () => {
    expect(nextProgress(at(1, 1), 'current_episode', { delta: -5 }, { seasons })).toMatchObject({ season: 1, to: 0, clamped: true });
  });
  it('a null start counts from 0', () => {
    expect(nextProgress(at(null, null), 'current_episode', { delta: 1 }, { seasons })).toMatchObject({ season: 1, to: 1 });
  });
  it('without seasons, a jump from behind stops at total_episodes; past it, +1 goes on', () => {
    expect(nextProgress(at(1, 20), 'current_episode', { delta: 10 }, { total_episodes: 24 })).toMatchObject({ to: 24, clamped: true });
    expect(nextProgress(at(1, 24), 'current_episode', { delta: 1 }, { total_episodes: 24 })).toMatchObject({ to: 25, clamped: false });
    expect(nextProgress(at(1, 20), 'current_episode', { delta: 1 }, { total_episodes: 20 })).toMatchObject({ to: 21, clamped: false });
  });
  it('an explicit set is never capped', () => {
    expect(nextProgress(at(2, 1), 'current_episode', { set: 99 }, { seasons })).toMatchObject({ season: 2, to: 99, clamped: false });
  });
});

describe('nextProgress: chapters', () => {
  it('+50 on an ongoing work stops at the latest chapter', () => {
    expect(nextProgress(at(null, null, 500), 'current_chapter', { delta: 50 }, { latest_chapter: 531 })).toMatchObject({ to: 531, clamped: true });
  });
  it('never blocks: ahead of a stale latest, +1 and +10 still move', () => {
    expect(nextProgress(at(null, null, 540), 'current_chapter', { delta: 1 }, { latest_chapter: 531 })).toMatchObject({ to: 541, clamped: false });
    expect(nextProgress(at(null, null, 531), 'current_chapter', { delta: 1 }, { latest_chapter: 531 })).toMatchObject({ to: 532, clamped: false });
    expect(nextProgress(at(null, null, 531), 'current_chapter', { delta: 10 }, { latest_chapter: 531 })).toMatchObject({ to: 541, clamped: false });
  });
  it('a +1 one short of the latest is never cut', () => {
    expect(nextProgress(at(null, null, 530), 'current_chapter', { delta: 1 }, { latest_chapter: 531 })).toMatchObject({ to: 531, clamped: false });
  });
  it('an explicit set may pass the latest (sources lag)', () => {
    expect(nextProgress(at(null, null, 500), 'current_chapter', { set: 535 }, { latest_chapter: 531 })).toMatchObject({ to: 535, clamped: false });
  });
  it('a finished work stops a jump at its final count; a set or a step past it is his', () => {
    expect(nextProgress(at(null, null, 110), 'current_chapter', { delta: 10 }, { total_chapters: 114 })).toMatchObject({ to: 114, clamped: true });
    expect(nextProgress(at(null, null, 110), 'current_chapter', { set: 200 }, { total_chapters: 114 })).toMatchObject({ to: 200, clamped: false });
    expect(nextProgress(at(null, null, 114), 'current_chapter', { delta: 1 }, { total_chapters: 114 })).toMatchObject({ to: 115, clamped: false });
  });
  it('floors at 0 and handles no bounds', () => {
    expect(nextProgress(at(null, null, 3), 'current_chapter', { delta: -10 })).toMatchObject({ to: 0, clamped: true });
    expect(nextProgress(at(null, null, null), 'current_chapter', { delta: 50 })).toMatchObject({ from: null, to: 50, clamped: false });
  });
});

describe('nextProgress: seasons', () => {
  it('floors at 1; a season the source does not list yet is his to log', () => {
    expect(nextProgress(at(1, 5), 'current_season', { delta: -1 }, { seasons })).toMatchObject({ to: 1, clamped: true });
    expect(nextProgress(at(2, 5), 'current_season', { delta: 1 }, { seasons })).toMatchObject({ to: 3, clamped: false });
    expect(nextProgress(at(2, 5), 'current_season', { set: 4 }, { seasons })).toMatchObject({ to: 4, clamped: false });
    expect(nextProgress(at(1, 5), 'current_season', { delta: 5 }, { seasons })).toMatchObject({ to: 2, clamped: true });
  });
});
