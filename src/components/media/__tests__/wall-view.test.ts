import { describe, expect, it } from 'vitest';
import { canMarkWatched, cardLine, statusName, categoryMoveNote, growthLabel, heroActions, moveLine, newSeasonOf, posterControls, posterLabel, positionText, progressText, reopenStatus, suspectLink } from '@/components/media/wall/wall-view';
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

describe('statusName (one name per state)', () => {
  it('renames only the four the panel replaces', () => {
    expect(['Reading', 'Watching', 'Plan to Read', 'Plan to Watch', 'Completed', 'On Hold', 'Dropped', null].map(statusName))
      .toEqual(['Reading', 'Watching', 'Not started', 'Not started', 'Finished', 'Paused', 'Dropped', 'No status']);
  });
});

describe('cardLine (pick A: one name per state)', () => {
  const w = { type: 'Series', status: 'Watching' };
  it('reading / watching: where he is, then N new or Caught up', () => {
    expect(cardLine(item({ current_chapter: 134, last_known_latest_chapter: 282 }))).toEqual({ main: 'Ch 134', extra: '148 new' });
    expect(cardLine(item({ current_chapter: 136, last_known_latest_chapter: 136 }))).toEqual({ main: 'Ch 136 · Caught up', extra: null });
    expect(cardLine(item({ current_chapter: 140, last_known_latest_chapter: 136 }))).toEqual({ main: 'Ch 140', extra: null });
    expect(cardLine(item({ current_chapter: 12 }))).toEqual({ main: 'Ch 12', extra: null });
    expect(cardLine(item({ ...w, current_season: 4, current_episode: 20, last_known_latest_season: 4, last_known_latest_episode: 21 }))).toEqual({ main: 'S4 · E20', extra: '1 new' });
    expect(cardLine(item({ ...w, current_season: 3, current_episode: 10, last_known_latest_season: 4, last_known_latest_episode: 1 }))).toEqual({ main: 'S3 · E10', extra: 'S4 out' });
  });
  it('nothing logged: the status word, never a claim', () => {
    expect(cardLine(item({}))).toEqual({ main: 'Reading', extra: null });
    expect(cardLine(item({ ...w }))).toEqual({ main: 'Watching', extra: null });
  });
  it('not started never says new; finished, paused and dropped use their one name', () => {
    expect(cardLine(item({ status: 'Plan to Read', last_known_latest_chapter: 90 }))).toEqual({ main: 'Not started', extra: null });
    expect(cardLine(item({ status: 'Completed', current_chapter: 90, last_known_latest_chapter: 90 }))).toEqual({ main: 'Finished', extra: null });
    expect(cardLine(item({ status: 'Completed', current_chapter: 90, last_known_latest_chapter: 95 }))).toEqual({ main: 'Finished', extra: '5 more out' });
    expect(cardLine(item({ type: 'Series', status: 'Completed', current_season: 3, last_known_latest_season: 4 }))).toEqual({ main: 'Finished', extra: 'S4 out' });
    expect(cardLine(item({ status: 'On Hold', current_chapter: 40, last_known_latest_chapter: 90 }))).toEqual({ main: 'Paused · Ch 40', extra: null });
    expect(cardLine(item({ status: 'Dropped' }))).toEqual({ main: 'Dropped', extra: null });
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
  it('mid-season with a new season out keeps +1; at the start of a season (E0) it is +1 · E1, never a jump', () => {
    const mid = heroActions(item({ type: 'Series', status: 'Watching', current_season: 3, current_episode: 5, last_known_latest_season: 4, last_known_latest_episode: 1 }));
    expect(mid.plus).toEqual({ label: '+1 · E6' });
    expect(mid.startSeason).toBeNull();
    const start = heroActions(item({ type: 'Series', status: 'Watching', current_season: 3, current_episode: 0, last_known_latest_season: 4, last_known_latest_episode: 1 }));
    expect(start).toMatchObject({ plus: { label: '+1 · E1' }, startSeason: null });
  });
  it('a show added with nothing logged (S1, latest S5) offers +1 · E1, never Start S5: wall, row and hero', () => {
    for (const status of ['Watching', 'Plan to Watch']) {
      const fresh = item({ type: 'Anime', status, current_season: null, current_episode: null, last_known_latest_season: 5, last_known_latest_episode: 12 });
      expect(heroActions(fresh)).toMatchObject({ plus: { label: '+1 · E1' }, startSeason: null });
      expect(posterControls(fresh, 'wall')).toEqual({ kind: 'steps' });
      expect(posterControls(fresh, 'row')).toEqual({ kind: 'steps' });
    }
  });
  it('a Completed show starts the NEXT season, never the latest: S3 done with S5 out → Start S4', () => {
    const a = heroActions(item({ type: 'Series', status: 'Completed', current_season: 3, current_episode: 10, last_known_latest_season: 5, last_known_latest_episode: 2 }));
    expect(a.startSeason).toEqual({ label: 'Start S4', patch: { current_season: 4, current_episode: 1 } });
  });
  it('a film has nothing to count', () => {
    expect(heroActions(item({ type: 'Movie', status: 'Watching' }))).toEqual({ plus: null, caughtUp: null, startSeason: null });
  });
});

describe('newSeasonOf', () => {
  it('newSeasonOf only for watch titles past their season', () => {
    expect(newSeasonOf(item({ type: 'Series', current_season: 2, last_known_latest_season: 3 }))).toBe(3);
    expect(newSeasonOf(item({ type: 'Series', current_season: 3, last_known_latest_season: 3 }))).toBeNull();
    expect(newSeasonOf(item({ type: 'Manhwa' }))).toBeNull();
  });
});

describe('posterControls (Completed titles have no stepper on the wall)', () => {
  it('wall: − / +1 for what he follows; nothing on a Completed title', () => {
    expect(posterControls(item({ current_chapter: 3 }), 'wall')).toEqual({ kind: 'steps' });
    expect(posterControls(item({ status: 'Completed', current_chapter: 30, last_known_latest_chapter: 32 }), 'wall')).toBeNull();
    // a film has no stepper: its one button is Watched (see below)
    expect(posterControls(item({ type: 'Movie', status: 'Watching' }), 'wall')).toEqual({ kind: 'watched' });
  });
  it('New for you: a returning show starts its new season; a comic that grew gets +1 · Ch N', () => {
    expect(posterControls(item({ type: 'Series', status: 'Completed', current_season: 3, current_episode: 10, last_known_latest_season: 4, last_known_latest_episode: 1 }), 'row'))
      .toEqual({ kind: 'start', label: 'Start S4' });
    expect(posterControls(item({ status: 'Completed', current_chapter: 30, last_known_latest_chapter: 33 }), 'row')).toEqual({ kind: 'plus', label: '+1 · Ch 31' });
  });
});

describe('growthLabel (a comic never says season)', () => {
  it('shows: New season; comics: N new chapters', () => {
    expect(growthLabel(item({ type: 'Series', status: 'Completed', current_season: 3, current_episode: 10, last_known_latest_season: 4, last_known_latest_episode: 1 }))).toBe('New season');
    expect(growthLabel(item({ status: 'Completed', current_chapter: 30, last_known_latest_chapter: 33 }))).toBe('3 new chapters');
    expect(growthLabel(item({ status: 'Completed', current_chapter: 30, last_known_latest_chapter: 31 }))).toBe('1 new chapter');
  });
});

describe('Not started', () => {
  it('never E0 / Ch 0', () => {
    expect(posterLabel(item({ status: 'Plan to Read', current_chapter: 0 })).main).toBe('Not started');
    expect(posterLabel(item({ current_chapter: 0 })).main).toBe(''); // Reading, nothing logged: no claim
    expect(posterLabel(item({ type: 'Anime', status: 'Plan to Watch', current_episode: 0, current_season: 1 })).main).toBe('Not started');
    expect(posterLabel(item({ type: 'Anime', status: 'Watching', current_episode: 0, current_season: 2 })).main).toBe('Season 2');
  });
  it('a planned title never reads "N new", and a Watching one is never "Not started"', () => {
    expect(posterLabel(item({ status: 'Plan to Read', current_chapter: 0, last_known_latest_chapter: 109 }))).toEqual({ main: 'Not started', extra: null });
    expect(posterLabel(item({ type: 'Anime', status: 'Watching', current_episode: null, current_season: null, last_known_latest_season: 3 })).main).toBe('');
    expect(posterLabel(item({ type: 'Anime', status: 'Plan to Watch', current_episode: null, current_season: null, last_known_latest_season: 3 })).main).toBe('Not started');
  });
});

describe('suspectLink (73 against a source that lists 13)', () => {
  it('a gap that large on a linked comic means the link may be the wrong title', () => {
    expect(suspectLink(item({ link_status: 'linked', current_chapter: 73, last_known_latest_chapter: 13 }))).toBe(true);
    expect(suspectLink(item({ link_status: 'linked', current_chapter: 140, last_known_latest_chapter: 136 }))).toBe(false); // the source lags
    expect(suspectLink(item({ link_status: 'linked', current_chapter: 30, last_known_latest_chapter: 12 }))).toBe(false); // < 20 apart
    expect(suspectLink(item({ link_status: 'unlinked', current_chapter: 73, last_known_latest_chapter: 13 }))).toBe(false);
    expect(suspectLink(item({ type: 'Anime', link_status: 'linked', current_episode: 73, last_known_latest_chapter: 13 }))).toBe(false);
  });
});

describe('positionText (toasts never say E0)', () => {
  const pos = (s: number | null, e: number | null, c: number | null = null) => ({ current_season: s, current_episode: e, current_chapter: c });
  it('episode 0 is not started; other positions as before', () => {
    expect(positionText('current_episode', pos(2, 0), true)).toBe('Season 2');
    expect(positionText('current_episode', pos(2, 0), true, 'Plan to Watch')).toBe('Season 2 · not started');
    expect(positionText('current_episode', pos(1, 0), false, 'Plan to Watch')).toBe('Not started');
    expect(positionText('current_episode', pos(2, 4), false)).toBe('S2 · E4');
    expect(positionText('current_episode', pos(1, 4), false)).toBe('E4');
    expect(positionText('current_episode', pos(1, 4), true)).toBe('S1 · E4');
    expect(positionText('current_chapter', pos(null, null, 0), false, 'Plan to Read')).toBe('Not started');
    expect(positionText('current_chapter', pos(null, null, 0), false, 'Reading')).toBe('Nothing logged');
    expect(positionText('current_chapter', pos(null, null, 12), false)).toBe('Ch 12');
    expect(positionText('current_season', pos(3, 0), false)).toBe('Season 3');
    // Season 1, no episode, watching: nothing logged (the toast then reads just "E2").
    expect(positionText('current_episode', pos(1, 0), false)).toBe('Nothing logged');
    expect(positionText('current_episode', pos(null, 0), true)).toBe('Nothing logged');
    expect(moveLine(positionText('current_episode', pos(1, 0), false), positionText('current_episode', pos(1, 2), false))).toBe('E2');
  });

  it('moveLine: from nothing the toast names only where he is now', () => {
    expect(moveLine('Ch 12', 'Ch 13')).toBe('Ch 12 → Ch 13');
    expect(moveLine('Nothing logged', 'Ch 5')).toBe('Ch 5');
    expect(moveLine('Not started', 'Ch 5', true)).toBe('Set to Ch 5');
    expect(moveLine('Ch 3', 'Ch 50', true)).toBe('Ch 3 → Ch 50');
  });
});

describe('progressText: never more than his data says', () => {
  const show = (status: string, current_season: number | null, current_episode: number | null) => progressText({ type: 'Series', status, current_season, current_episode, current_chapter: null } as never);
  const comic = (status: string, current_chapter: number | null) => progressText({ type: 'Manhwa', status, current_chapter, current_season: null, current_episode: null } as never);
  const cases: Array<[string, string, string, string]> = [
    // status,          season only,               nothing,        season + episode
    ['Watching',       'Season 6',                '',             'S6 · E3'],
    ['Completed',      'Season 6',                'Completed',    'S6 · E3'],
    ['On Hold',        'Season 6',                'On hold',      'S6 · E3'],
    ['Dropped',        'Season 6',                'Dropped',      'S6 · E3'],
    ['Plan to Watch',  'Season 6 · not started',  'Not started',  'S6 · E3'],
  ];
  for (const [status, seasonOnly, nothing, both] of cases) {
    it(`${status}: season only / nothing / season + episode`, () => {
      expect(show(status, 6, 0)).toBe(seasonOnly);
      expect(show(status, 6, null)).toBe(seasonOnly);
      expect(show(status, null, null)).toBe(nothing);
      expect(show(status, 6, 3)).toBe(both);
    });
  }
  it('season 1 with an episode reads E5; season 1 alone reads Season 1 (Plan-to: Not started)', () => {
    expect(show('Watching', 1, 5)).toBe('E5');
    expect(show('Watching', 1, 0)).toBe('Season 1');
    expect(show('Plan to Watch', 1, 0)).toBe('Not started');
  });
  it('comics: a chapter, or his status when none', () => {
    expect(comic('Reading', 134)).toBe('Ch 134');
    expect(comic('Reading', 0)).toBe('');
    expect(comic('Completed', null)).toBe('Completed');
    expect(comic('On Hold', 0)).toBe('On hold');
    expect(comic('Dropped', null)).toBe('Dropped');
    expect(comic('Plan to Read', 0)).toBe('Not started');
  });
});

describe('a film: one button, Watched', () => {
  it('not watched yet → Watched on the wall and in New for you; never a stepper; nothing once watched', () => {
    for (const status of ['Plan to Watch', 'Watching', 'On Hold']) {
      const f = item({ type: 'Movie', status });
      expect(canMarkWatched(f)).toBe(true);
      expect(posterControls(f, 'wall')).toEqual({ kind: 'watched' });
      expect(posterControls(f, 'row')).toEqual({ kind: 'watched' });
    }
    expect(posterControls(item({ type: 'Movie', status: 'Completed' }), 'wall')).toBeNull();
    expect(canMarkWatched(item({ type: 'Movie', status: 'Dropped' }))).toBe(false);
    expect(canMarkWatched(item({ type: 'Series', status: 'Watching' }))).toBe(false);
  });
});

describe('changing category says what happens to his numbers first', () => {
  it('same count type: nothing to say', () => {
    expect(categoryMoveNote(item({ type: 'Manga', current_chapter: 40 }), 'Manhwa')).toBeNull();
    expect(categoryMoveNote(item({ type: 'Anime', current_season: 2, current_episode: 5 }), 'Series')).toBeNull();
  });
  it('chapters → seasons: his chapter is kept, not shown; never dropped', () => {
    expect(categoryMoveNote(item({ type: 'Manhwa', current_chapter: 40 }), 'Anime'))
      .toBe('Anime counts seasons and episodes. Your chapter 40 is kept, not shown there; moving back shows it again.');
  });
  it('a show → a film; nothing logged → nothing lost', () => {
    expect(categoryMoveNote(item({ type: 'Series', current_season: 2, current_episode: 5 }), 'Movie'))
      .toBe('Movie counts watched / not watched. Your S2 · E5 is kept, not shown there; moving back shows it again.');
    expect(categoryMoveNote(item({ type: 'Movie' }), 'Series')).toBe('Series counts seasons and episodes. Nothing logged is lost.');
  });
});

describe('logValueText: a History row never shows E0', () => {
  it('episode 0 of a later season reads as the season; nothing logged reads Not started', async () => {
    const { logValueText } = await import('@/components/media/wall/wall-view');
    expect(`${logValueText('current_episode', 0, 2)} → ${logValueText('current_episode', 7, 2)}`).toBe('Season 2 → S2 · E7');
    expect(logValueText('current_episode', 0, 1)).toBe('Not started');
    expect(logValueText('current_episode', null, null)).toBe('Not started');
    expect(logValueText('current_episode', 5, 1)).toBe('E5');
    expect(logValueText('current_chapter', 0, null)).toBe('Not started');
    expect(logValueText('current_chapter', 134, null)).toBe('Ch 134');
    expect(logValueText('current_season', 3, null)).toBe('Season 3');
  });
});

describe('reopenStatus (D1: logging on a finished title that grew)', () => {
  it('a Completed comic with new chapters goes back to Reading; a show that came back to Watching', () => {
    expect(reopenStatus(item({ status: 'Completed', current_chapter: 100, last_known_latest_chapter: 103 }))).toBe('Reading');
    expect(reopenStatus(item({ type: 'Series', status: 'Completed', current_season: 3, current_episode: 10, last_known_latest_season: 4, last_known_latest_episode: 1 }))).toBe('Watching');
  });
  it('nothing new, or not Completed, or a film: no change', () => {
    expect(reopenStatus(item({ status: 'Completed', current_chapter: 100, last_known_latest_chapter: 100 }))).toBeNull();
    expect(reopenStatus(item({ status: 'Reading', current_chapter: 100, last_known_latest_chapter: 103 }))).toBeNull();
    expect(reopenStatus(item({ type: 'Movie', status: 'Completed' }))).toBeNull();
  });
});
