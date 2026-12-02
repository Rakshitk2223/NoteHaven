import { describe, expect, it } from 'vitest';
import { absoluteEpisode, aheadOfParts, aheadSummary, chooseParts, cursorPart, kindsOf, showFacts, episodeLine, linkedIndex, nextPart, parseParts, partKind, partOwnName, partViews, partsSummary, pastListedSeasons, type ShowPart } from '@/lib/show-parts';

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
  it('every part before his reads Finished (Automatic); a stored 0 reads Skipped; his season is at his episode', () => {
    const v = partViews(SHOW, { current_season: 4, current_episode: 20 }, { [SHOW[4].key]: 6, [SHOW[2].key]: 0 });
    expect(v.map((x) => [x.label, x.watched, x.state])).toEqual([
      ['Season 1', 12, 'done'], ['Season 2', 12, 'done'], ['Special', 0, 'skipped'], ['Season 3', 13, 'done'],
      ['ONA', 6, 'done'], ['Season 4', 20, 'current'], ['Movie', 0, 'upcoming'],
    ]);
    expect(v[4].stored).toBe(true);
    // a special he never logged, before his season: never implied either way → "Not watched yet"
    expect(partViews(SHOW, { current_season: 4, current_episode: 20 }, null)[2]).toMatchObject({ label: 'Special', state: 'unmarked', watched: 0 });
  });
  it('Automatic on an earlier SEASON ends Finished; on an earlier special "Not watched yet"; after him Available', () => {
    const c = { current_season: 3, current_episode: 2 };
    const earlierSeason = SHOW[1].key; // Season 2, before Season 3
    const earlierSpecial = SHOW[2].key; // the Special, before Season 3
    const later = SHOW[4].key; // the ONA, after Season 3
    expect(partViews(SHOW, c, { [earlierSeason]: 0 })[1].state).toBe('skipped');
    expect(partViews(SHOW, c, { [earlierSeason]: 12 })[1].state).toBe('done');
    expect(partViews(SHOW, c, {})[1].state).toBe('done'); // Automatic: the watch order decides
    expect(partViews(SHOW, c, { [earlierSpecial]: 0 })[2].state).toBe('skipped');
    expect(partViews(SHOW, c, { [earlierSpecial]: 1 })[2].state).toBe('done');
    expect(partViews(SHOW, c, {})[2].state).toBe('unmarked'); // never implied, never auto-Skipped
    expect(partViews(SHOW, c, { [later]: 0 })[4].state).toBe('skipped');
    expect(partViews(SHOW, c, {})[4].state).toBe('available');
  });
  it('the summary claims only what is stored or implied', () => {
    expect(partsSummary(partViews(SHOW, { current_season: 4, current_episode: 20 }, { [SHOW[4].key]: 6 })))
      .toBe('4 seasons, a special, an ONA and a movie. You haven’t marked the special.');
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
    const v = partViews(SHOW, { current_season: 4, current_episode: 20 }, { [SHOW[4].key]: 6, [SHOW[2].key]: 0 });
    expect(partsSummary(v)).toBe('4 seasons, a special, an ONA and a movie. You skipped the special.');
    // OVA / ONA keep their capitals
    const skippedOna = partViews(SHOW, { current_season: 4, current_episode: 20 }, { [SHOW[4].key]: 0 });
    expect(partsSummary(skippedOna)).toMatch(/You skipped the ONA\. You haven’t marked the special\.$/);
  });
  it('ahead of the listed seasons: Add season', () => {
    const v = partViews(SHOW, { current_season: 5, current_episode: 1 }, null);
    expect(aheadOfParts(v, { current_season: 5, current_episode: 1 })).toBe(true);
    expect(aheadOfParts(v, { current_season: 4, current_episode: 1 })).toBe(false);
  });
});

describe('his number is the truth (never a season other than his stored one)', () => {
  o = 0;
  const THREE = [part('TV', '[audit] S1', 24), part('TV', '[audit] S2', 12), part('TV', '[audit] S3', 12)];
  it('(a) linked to Season 1 while his season is 3 of a 3-season list: he is ON Season 3, earlier seasons implied done', () => {
    const c = { current_season: 3, current_episode: 8, linkedKey: THREE[0].key };
    const v = partViews(THREE, c, null);
    expect(v.map((x) => [x.label, x.watched, x.state])).toEqual([
      ['Season 1', 24, 'done'], ['Season 2', 12, 'done'], ['Season 3', 8, 'current'],
    ]);
    expect(cursorPart(v, c)?.label).toBe('Season 3');
    expect(episodeLine(cursorPart(v, c), 8)).toBe('Episode 8 of 12');
    expect(linkedIndex(THREE, c)).toBe(0); // the link stays where it is until he taps "Point it there"
  });
  it('the link is used when it agrees with his season (cours-safe)', () => {
    o = 0;
    const SPLIT = [part('TV', '[audit] S1', 12), part('TV', '[audit] Final Part 1', 12), part('TV', '[audit] Final Part 2', 12)];
    const c = { current_season: 3, current_episode: 4, linkedKey: SPLIT[2].key };
    expect(cursorPart(partViews(SPLIT, c, null), c)?.title).toBe('[audit] Final Part 2');
  });
  it('(b) his season 4 with only 3 TV parts: ambiguous, nothing outlined; seasons below his still read Finished', () => {
    const c = { current_season: 4, current_episode: 2, linkedKey: THREE[0].key };
    const v = partViews(THREE, c, null);
    expect(cursorPart(v, c)).toBeNull();
    expect(v.map((x) => [x.watched, x.state])).toEqual([[24, 'done'], [12, 'done'], [12, 'done']]);
    expect(pastListedSeasons(THREE, c)).toBe(true);
  });
  it('(b) Season 3 · Episode 99 on a 14-episode season: Seasons 1–2 Finished, Season 3 not outlined', () => {
    o = 0;
    const SHOW3 = [part('TV', '[audit] A', 12), part('TV', '[audit] B', 12), part('TV', '[audit] C', 14)];
    const c = { current_season: 3, current_episode: 99, linkedKey: SHOW3[0].key };
    const v = partViews(SHOW3, c, null);
    expect(cursorPart(v, c)).toBeNull();
    expect(v.map((x) => x.state)).toEqual(['done', 'done', 'available']);
  });
  it('(b) his episode beyond that part\'s count (Ep 13 on a 12-episode season): ambiguous, no part', () => {
    const c = { current_season: 2, current_episode: 13, linkedKey: THREE[1].key };
    const v = partViews(THREE, c, null);
    expect(cursorPart(v, c)).toBeNull();
    expect(v.map((x) => x.state)).toEqual(['done', 'available', 'available']);
    expect(pastListedSeasons(THREE, c)).toBe(false);
  });
  it('(c) never "Episode 13 of 12": a total below his progress is unknown', () => {
    expect(episodeLine({ episodes: 12 }, 13)).toBe('Episode 13');
    expect(episodeLine({ episodes: 12 }, 12)).toBe('Episode 12 of 12');
    expect(episodeLine({ episodes: null }, 7)).toBe('Episode 7');
  });
  it('an unknown count fits any episode', () => {
    o = 0;
    const AIRING = [part('TV', '[audit] S1', 12), part('TV', '[audit] S2 (airing)', null)];
    const c = { current_season: 2, current_episode: 30 };
    expect(cursorPart(partViews(AIRING, c, null), c)?.title).toBe('[audit] S2 (airing)');
    expect(nextPart(partViews(AIRING, c, null), c)).toBeNull();
  });
});

describe('chooseParts: one rule for where the watch order comes from', () => {
  // A real shape: TMDB lists the show as ONE season, AniList as five linked entries.
  o = 0;
  const ANILIST5 = [1, 2, 3, 4, 5].map((n) => part('ONA', n === 1 ? '[audit] Sky Song' : `[audit] Sky Song ${n}`, 12));
  const TMDB1: ShowPart[] = [{ key: 'tmdb:s1', order: 1, source: 'tmdb', source_id: '900', title: 'Season 1', year: 2020, episodes: 60, format: null, status: 'finished', cover: null, url: null }];
  it('the stored AniList walk wins', () => {
    expect(chooseParts({ linkedSource: 'anilist', primary: { parts: ANILIST5, complete: true }, cached: null, structure: { parts: TMDB1, complete: true } }))
      .toMatchObject({ from: 'primary', complete: true, parts: ANILIST5 });
  });
  it('not walked yet: the find row\'s parts at once (more loading), never TMDB\'s one season', () => {
    expect(chooseParts({ linkedSource: 'anilist', primary: null, cached: ANILIST5, structure: { parts: TMDB1, complete: true } }))
      .toMatchObject({ from: 'cached', complete: false, parts: ANILIST5 });
    expect(chooseParts({ linkedSource: 'anilist', primary: null, cached: null, structure: { parts: TMDB1, complete: true } }))
      .toEqual({ parts: [], complete: false, from: 'none' });
  });
  it('a title linked elsewhere may use its structure show\'s seasons', () => {
    expect(chooseParts({ linkedSource: 'tvmaze', primary: null, cached: null, structure: { parts: TMDB1, complete: true } })).toMatchObject({ from: 'structure' });
  });
});

describe('partOwnName: "Season 2", not "Season 2 · Show 2"', () => {
  it('drops a name that is only the show\'s name plus a number', () => {
    const show = ['[audit] Sky Song'];
    expect(partOwnName('[audit] Sky Song', show)).toBeNull();
    expect(partOwnName('[audit] Sky Song 2', show)).toBeNull();
    expect(partOwnName('[audit] Sky Song Season 3', show)).toBeNull();
    expect(partOwnName('[audit] Sky Song II', show)).toBeNull();
    expect(partOwnName('[audit] Sky Song 2nd Season', show)).toBeNull();
    expect(partOwnName('[audit] Sky Song: Wind Trials', show)).toBe('[audit] Sky Song: Wind Trials');
    expect(partOwnName('[audit] Other Show 2', show)).toBe('[audit] Other Show 2');
  });
});

describe('a show released online (all ONAs) has its ONAs as its seasons', () => {
  it('kindsOf / partViews place him on the 3rd ONA as Season 3', () => {
    o = 0;
    const ONAS = [1, 2, 3, 4, 5].map((n) => part('ONA', `[audit] Sky Song ${n}`, 12));
    expect(kindsOf(ONAS)).toEqual(['season', 'season', 'season', 'season', 'season']);
    const c = { current_season: 3, current_episode: 4 };
    const v = partViews(ONAS, c, null);
    expect(cursorPart(v, c)?.label).toBe('Season 3');
    expect(v.slice(0, 2).map((x) => x.state)).toEqual(['done', 'done']);
    // with a TV season present, an ONA stays an ONA
    expect(kindsOf([part('TV', 'a', 12), part('ONA', 'b', 6)])).toEqual(['season', 'ona']);
  });
});

describe('a special never takes a season number', () => {
  it('a one-episode ONA among online seasons stays an extra: Season 2 is the next real season', () => {
    o = 0;
    const parts = [part('ONA', '[audit] Cloud Gate 1', 26), part('ONA', '[audit] Cloud Gate Special', 1), part('ONA', '[audit] Cloud Gate 2', 26)];
    expect(kindsOf(parts)).toEqual(['season', 'ona', 'season']);
    const v = partViews(parts, { current_season: 2, current_episode: 3 }, null);
    expect(v.map((x) => x.label)).toEqual(['Season 1', 'ONA', 'Season 2']);
    expect(cursorPart(v, { current_season: 2, current_episode: 3 })?.title).toBe('[audit] Cloud Gate 2');
  });

  it('a half-built walk: a part with no format and one episode is a special, not a season', () => {
    o = 0;
    expect(partKind(part('', '[audit] Short', 1))).toBe('special');
    expect(kindsOf([part('TV', '[audit] A', 12), part('', '[audit] Short', 1), part('TV', '[audit] B', 12)])).toEqual(['season', 'special', 'season']);
    // unknown format with a real episode count (or none yet) still counts as a season
    expect(partKind(part('', '[audit] C', 12))).toBe('season');
    expect(partKind(part('', '[audit] D', null))).toBe('season');
  });
});

describe('showFacts: what he is getting, never a wrong total', () => {
  o = 0;
  const S = (n: number, eps: number | null, format = 'TV') => part(format, `[audit] S${n}`, eps);
  it('seasons and episodes, singular and plural', () => {
    expect(showFacts([S(1, 12), S(2, 12), S(3, 13)], 3)).toBe('3 seasons · 37 episodes');
    expect(showFacts([S(1, 1)], 1)).toBe('1 season · 1 episode');
  });
  it('films, specials and OVAs counted apart from seasons', () => {
    expect(showFacts([S(1, 12), S(2, 12), part('MOVIE', '[audit] Film', 1), part('SPECIAL', '[audit] Sp', 1), part('OVA', '[audit] O', 2)], 5))
      .toBe('2 seasons · 24 episodes · 1 film · 1 special · 1 OVA');
  });
  it('states only what it knows: no episode total when a count is missing; no line when the franchise may be bigger', () => {
    expect(showFacts([S(1, 12), S(2, null)], 2)).toBe('2 seasons');
    expect(showFacts([S(1, 12), S(2, 12)], null)).toBeNull(); // the row keeps "2 parts inside"
    expect(showFacts([], 0)).toBeNull();
  });
  it('the live shape: five linked ONA entries read as five seasons', () => {
    expect(showFacts([1, 2, 3, 4, 5].map((n) => part('ONA', `[audit] Sky Song ${n}`, 26)), 5)).toBe('5 seasons · 130 episodes');
  });
});

describe('an entry linked to an OVA / special / film', () => {
  o = 0;
  const WITH_OVA = [part('TV', '[audit] S1', 12), part('OVA', '[audit] The OVA', 2), part('TV', '[audit] S2', 12)];
  it('Plan to Watch, not started, linked to the OVA: the OVA is his, nothing mapped onto Season 1', () => {
    const c = { current_season: null, current_episode: 0, linkedKey: WITH_OVA[1].key };
    const v = partViews(WITH_OVA, c, null);
    expect(cursorPart(v, c)?.label).toBe('OVA');
    expect(v.map((x) => [x.label, x.watched, x.state])).toEqual([
      ['Season 1', 0, 'available'], ['OVA', 0, 'current'], ['Season 2', 0, 'available'],
    ]);
    expect(episodeLine(cursorPart(v, c), 0)).toBe('not started');
  });
  it('two episodes into the OVA: the OVA is his, and the SEASON before it reads Finished (real progress)', () => {
    const c = { current_season: 1, current_episode: 2, linkedKey: WITH_OVA[1].key };
    const v = partViews(WITH_OVA, c, null);
    expect(cursorPart(v, c)?.label).toBe('OVA');
    expect(v[0].state).toBe('done');
    expect(v[2].state).toBe('available');
  });
  it('his season number says a later season: his number wins over the OVA link', () => {
    const c = { current_season: 2, current_episode: 3, linkedKey: WITH_OVA[1].key };
    expect(cursorPart(partViews(WITH_OVA, c, null), c)?.label).toBe('Season 2');
  });
});

describe('episode 0 never reads "Episode 0"', () => {
  it('not started', () => {
    expect(episodeLine({ episodes: 12 }, 0)).toBe('not started');
    expect(episodeLine(null, 0)).toBe('not started');
  });
});

describe('partsCountLabel: the link row and the sheet agree', async () => {
  const { partsCountLabel } = await import('@/lib/show-parts');
  it('"5+" while the search may not have seen them all; the sheet\'s count once it knows more', () => {
    expect(partsCountLabel(5, null)).toBe('5+');
    expect(partsCountLabel(5, 7)).toBe('7');
    expect(partsCountLabel(5, undefined)).toBe('5');
    expect(partsCountLabel(5, null, { count: 8 })).toBe('8'); // the sheet walked to 8
    expect(partsCountLabel(5, null, { count: 0 })).toBe('5+'); // the sheet knows nothing yet
  });
});

describe('absoluteEpisode (episodes from the start of the show)', () => {
  const tv = (n: number, episodes: number | null) => ({ key: `tmdb:s${n}`, order: n, source: 'tmdb', source_id: '1', title: `Season ${n}`, year: 2020, episodes, format: 'TV', status: 'finished', cover: null, url: null });
  it('adds the earlier seasons\' episodes to his', () => {
    const parts = [tv(1, 26), tv(2, 26), tv(3, 26)];
    expect(absoluteEpisode(parts, 1, 5)).toBe(5);
    expect(absoluteEpisode(parts, 2, 8)).toBe(34);
    expect(absoluteEpisode(parts, 3, 0)).toBe(52);
  });
  it('unknown when a needed count is unknown, or he is past the listed seasons', () => {
    expect(absoluteEpisode([tv(1, null), tv(2, 26)], 2, 8)).toBeNull();
    expect(absoluteEpisode([tv(1, 26)], 3, 1)).toBeNull();
    expect(absoluteEpisode([tv(1, null)], 1, 4)).toBe(4); // season 1 needs no earlier count
  });
});
