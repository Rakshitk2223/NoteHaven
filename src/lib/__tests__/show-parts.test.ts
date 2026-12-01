import { describe, expect, it } from 'vitest';
import { aheadOfParts, aheadSummary, cursorPart, episodeLine, nextPart, parseParts, partKind, partViews, partsSummary, type ShowPart } from '@/lib/show-parts';

let o = 0;
const part = (format: string, title: string, episodes: number | null, over: Partial<ShowPart> = {}): ShowPart => {
  o += 1;
  return { key: `anilist:${100 + o}`, order: o, source: 'anilist', source_id: String(100 + o), title, year: 2020 + o, episodes, format, status: 'finished', cover: null, url: null, ...over };
};

// Figma 33:2: four seasons with their own names, a special, an ONA and a film (all invented).
o = 0;
const SHOW = [
  part('TV', '[audit] First Name', 12), part('TV', '[audit] Second Year', 12), part('SPECIAL', '[audit] Festival Night', 1),
  part('TV', '[audit] The Archive', 13), part('ONA', '[audit] Rooftop Days', 6), part('TV', '[audit] Final Accord', 24),
  part('MOVIE', '[audit] Last Bell', 1, { status: 'not_yet_released' }),
];

describe('partKind', () => {
  it('only TV parts are seasons', () => {
    expect(SHOW.map(partKind)).toEqual(['season', 'season', 'special', 'season', 'ona', 'season', 'movie']);
    expect(partKind({ key: 'tmdb:s0', format: null })).toBe('special');
    expect(partKind({ key: 'tmdb:s2', format: null })).toBe('season');
  });
});

describe('partViews (the cursor rule)', () => {
  it('seasons before his are implied done; a special he never logged reads skipped; his season is at his episode', () => {
    const v = partViews(SHOW, { current_season: 4, current_episode: 20 }, { [SHOW[4].key]: 6 });
    expect(v.map((x) => [x.label, x.watched, x.state])).toEqual([
      ['Season 1', 12, 'done'], ['Season 2', 12, 'done'], ['Special', 0, 'skipped'], ['Season 3', 13, 'done'],
      ['ONA', 6, 'done'], ['Season 4', 20, 'current'], ['Movie', 0, 'upcoming'],
    ]);
    expect(v[4].stored).toBe(true);
  });
  it('a stored 0 on a season before his = skipped, it stays unwatched', () => {
    const v = partViews(SHOW, { current_season: 3, current_episode: 2 }, { [SHOW[1].key]: 0 });
    expect(v[1]).toMatchObject({ label: 'Season 2', watched: 0, state: 'skipped', stored: true });
    expect(v[0].state).toBe('done');
  });
  it('a stored number wins over the implied one', () => {
    const v = partViews(SHOW, { current_season: 4, current_episode: 1 }, { [SHOW[0].key]: 5 });
    expect(v[0]).toMatchObject({ watched: 5, state: 'current' });
  });
  it('start of a show: season 1 current, later seasons available', () => {
    o = 0;
    const s = [part('TV', '[audit] Winter', 12), part('TV', '[audit] Thaw', 12), part('TV', '[audit] Lights', 12), part('TV', '[audit] Last', 10)];
    const v = partViews(s, { current_season: 1, current_episode: 7 }, null);
    expect(v.map((x) => x.state)).toEqual(['current', 'available', 'available', 'available']);
    expect(aheadSummary(v, { current_season: 1, current_episode: 7 })).toBe('3 more seasons are already out: 34 episodes after this one.');
    expect(cursorPart(v, { current_season: 1, current_episode: 7 })?.title).toBe('[audit] Winter');
  });
  it('a finished season reads done; no cursor reads season 1, episode 0', () => {
    const v = partViews(SHOW, { current_season: 1, current_episode: 12 }, null);
    expect(v[0].state).toBe('done');
    expect(partViews(SHOW, { current_season: null, current_episode: null }, null)[0]).toMatchObject({ watched: 0, state: 'current' });
  });
});

describe('partsSummary / aheadOfParts', () => {
  it('names what the show holds and what he skipped', () => {
    const v = partViews(SHOW, { current_season: 4, current_episode: 20 }, { [SHOW[4].key]: 6 });
    expect(partsSummary(v)).toBe('4 seasons, a special, an ONA and a movie. You skipped the special.');
  });
  it('ahead of the listed seasons: Add season', () => {
    const v = partViews(SHOW, { current_season: 5, current_episode: 1 }, null);
    expect(aheadOfParts(v, { current_season: 5, current_episode: 1 })).toBe(true);
    expect(aheadOfParts(v, { current_season: 4, current_episode: 1 })).toBe(false);
  });
});

describe('anchored on the linked entry (backend: cours split, so counting lands on the wrong part)', () => {
  // A franchise where AniList splits the last season into two TV entries.
  o = 0;
  const SPLIT = [part('TV', '[audit] S1', 12), part('TV', '[audit] S2', 12), part('TV', '[audit] Final Part 1', 12), part('TV', '[audit] Final Part 2', 12)];
  it('his season says 3, but he is linked to Final Part 2: that is his part', () => {
    const c = { current_season: 3, current_episode: 5, linkedKey: SPLIT[3].key };
    const v = partViews(SPLIT, c, null);
    expect(v.map((x) => [x.title, x.watched, x.state])).toEqual([
      ['[audit] S1', 12, 'done'], ['[audit] S2', 12, 'done'], ['[audit] Final Part 1', 12, 'done'], ['[audit] Final Part 2', 5, 'current'],
    ]);
    expect(cursorPart(v, c)?.title).toBe('[audit] Final Part 2');
    expect(nextPart(v, c)).toBeNull();
  });
  it('a link outside the chain falls back to the S-th season', () => {
    const v = partViews(SPLIT, { current_season: 2, current_episode: 3, linkedKey: 'anilist:999' }, null);
    expect(v[1]).toMatchObject({ watched: 3, state: 'current' });
  });
  it('an episode past the part\'s total does not fit: shows where he is, implies nothing', () => {
    const c = { current_season: 2, current_episode: 30, linkedKey: SPLIT[1].key };
    const v = partViews(SPLIT, c, null);
    expect(v.map((x) => [x.watched, x.state])).toEqual([[0, 'available'], [30, 'current'], [0, 'available'], [0, 'available']]);
    expect(episodeLine(v[1], 30)).toBe('Episode 30');
    expect(episodeLine(v[1], 7)).toBe('Episode 7 of 12');
    expect(episodeLine({ episodes: null }, 7)).toBe('Episode 7');
  });
  it('nothing after his part is implied, whatever the season number says', () => {
    const v = partViews(SPLIT, { current_season: 4, current_episode: 2, linkedKey: SPLIT[1].key }, null);
    expect(v.map((x) => x.watched)).toEqual([12, 2, 0, 0]);
    expect(nextPart(v, { current_season: 4, current_episode: 2, linkedKey: SPLIT[1].key })?.title).toBe('[audit] Final Part 1');
  });
});

describe('parseParts (untrusted JSON)', () => {
  it('keeps well-formed parts in order, drops junk', () => {
    const out = parseParts([{ key: 'b', order: 2, title: 'B' }, null, { order: 1 }, { key: 'a', order: 1, episodes: 'x', title: 'A' }]);
    expect(out.map((p) => [p.key, p.episodes])).toEqual([['a', null], ['b', null]]);
    expect(parseParts('nope')).toEqual([]);
  });
});
