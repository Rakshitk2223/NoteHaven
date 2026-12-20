// When does a title link by itself? His rules (2026-12-20, .planning/media-perfect.md 1b):
// fuzzy on the correct name only, the same kind, nothing contradicting, no rival work.
// Public titles only.
import { describe, expect, it } from 'vitest';
import { pickLink, sameName, sureMatch, type MatchCandidate, type MatchQuery, type NotSure } from '@/lib/media-match';

let n = 0;
type Cand = MatchCandidate & { source: string; source_id: string };
const comic = (title: string, over: Partial<Cand> = {}): Cand => ({
  source: 'anilist', source_id: String(++n), title, alt_titles: [], medium: 'comic', format: 'Manhwa', country: 'KR',
  chapters: null, latest_chapter: null, year: null, episodes: null, ...over,
});
const manga = (title: string, over: Partial<Cand> = {}) => comic(title, { format: 'Manga', country: 'JP', ...over });
const anime = (title: string, over: Partial<Cand> = {}) => comic(title, { medium: 'anime', format: 'TV', country: 'JP', ...over });
const screen = (title: string, over: Partial<Cand> = {}) => comic(title, { source: 'tmdb', medium: 'screen', format: 'TV', country: 'US', ...over });
const film = (title: string, over: Partial<Cand> = {}) => screen(title, { format: 'Movie', ...over });

const q = (title: string, type: MatchQuery['type'] = 'Manhwa', over: Partial<MatchQuery> = {}): MatchQuery => ({ title, type, ...over });
/** The verdict for `c` among `all` (default: alone). */
const verdict = (query: MatchQuery, c: Cand, all: Cand[] = [c]) => sureMatch(query, c, all);

// ---------------------------------------------------------------------------
// MUST link by itself
// ---------------------------------------------------------------------------
const MUST: Array<[string, MatchQuery, Cand, Cand[]?]> = [
  ['the same name', q('Solo Leveling'), comic('Solo Leveling')],
  ['case', q('solo leveling'), comic('Solo Leveling')],
  ['Levelling / Leveling', q('Solo Levelling'), comic('Solo Leveling')],
  ['punctuation: Max-Level', q('Solo Max Level Newbie'), comic('Solo Max-Level Newbie')],
  ['a leading article', q('The Greatest Estate Developer'), comic('Greatest Estate Developer')],
  ['curly apostrophe', q("Omniscient Reader's Viewpoint"), comic('Omniscient Reader’s Viewpoint')],
  ['a one-letter typo in a long word', q("Omniscent Reader's Viewpoint"), comic('Omniscient Reader’s Viewpoint')],
  ['spacing: Onepunch / One Punch', q('One Punch-Man', 'Manga'), manga('Onepunch-Man')],
  ['romaji → English through an alias', q('Shingeki no Kyojin', 'Manga'), manga('Attack on Titan', { alt_titles: ['Shingeki no Kyojin'] })],
  ['English → romaji through an alias', q('Attack on Titan', 'Manga'), manga('Shingeki no Kyojin', { alt_titles: ['Attack on Titan'] })],
  ['a dropped subtitle the source lists as an alias', q('Frieren', 'Anime'), anime('Frieren: Beyond Journey’s End', { alt_titles: ['Frieren'] })],
  ['an English alias of an anime', q("Frieren: Beyond Journey's End", 'Anime'), anime('Sousou no Frieren', { alt_titles: ['Frieren: Beyond Journey’s End'] })],
  ['a romaji alias with a subtitle', q('Kimetsu no Yaiba', 'Manga'), manga('Demon Slayer: Kimetsu no Yaiba', { alt_titles: ['Kimetsu no Yaiba'] })],
  ['short words, exact', q('Tower of God'), comic('Tower of God')],
  ['article inside, case', q('The Beginning After the End'), comic('Beginning After The End')],
  ['Re:Zero punctuation', q('Re:Zero - Starting Life in Another World', 'Anime'), anime('Re:ZERO -Starting Life in Another World-')],
  ['an alias that spells the x', q('Spy x Family', 'Anime'), anime('SPY×FAMILY', { alt_titles: ['Spy x Family'] })],
  ['Kaguya-sama', q('Kaguya-sama: Love Is War', 'Anime'), anime('Kaguya-sama: Love is War')],
  ['a film for a Movie', q('Your Name.', 'Movie'), film('Your Name.', { country: 'JP' })],
  ['a series for a Series', q('Breaking Bad', 'Series'), screen('Breaking Bad')],
  ['a KR series for a KDrama', q('Crash Landing on You', 'KDrama'), screen('Crash Landing on You', { country: 'KR' })],
  ['a Spanish series', q('Money Heist', 'Series'), screen('Money Heist', { country: 'ES' })],
  ['an OVA he named', q('Attack on Titan OVA', 'Anime'), anime('Attack on Titan OVA', { format: 'OVA' })],
  ['a film he named', q('Haikyu!! The Movie: Battle of the Garbage Dump', 'Anime'), anime('Haikyu!! The Movie: Battle of the Garbage Dump', { format: 'Movie' })],
  ['an ONA is a show (donghua)', q('Soul Land', 'Anime'), anime('Soul Land', { format: 'ONA', country: 'CN' })],
  ['progress within the latest chapter', q('Vinland Saga', 'Manga', { progress: 200 }), manga('Vinland Saga', { latest_chapter: 210 })],
  ['progress past season 1 in a later season', q('Attack on Titan', 'Anime', { progress: 20, season: 3 }), anime('Attack on Titan', { episodes: 12 })],
  ['a year within 1', q('Solo Leveling', 'Manhwa', { year: 2018 }), comic('Solo Leveling', { year: 2019 })],
  ['the same work on two sources is no rival', q('Solo Leveling'), comic('Solo Leveling', { year: 2018 }), [comic('Solo Leveling', { source: 'mangaupdates', year: 2018 })]],
  ['a manhua for Manhua', q('Tales of Demons and Gods', 'Manhua'), comic('Tales of Demons and Gods', { format: 'Manhua', country: 'CN' })],
  ['an unknown country never contradicts', q('Nano Machine'), comic('Nano Machine', { source: 'mangaupdates', country: null })],
  ['accents', q('Pokemon', 'Anime'), anime('Pokémon')],
  ['a season named on both sides', q('Mushoku Tensei Season 2', 'Anime'), anime('Mushoku Tensei Season 2')],
  ['brackets dropped', q('Solo Leveling (Manhwa)'), comic('Solo Leveling')],
  ['two typos in two words (2 edits in all)', q("Omniscient Raeder's Viewpiont"), comic('Omniscient Reader’s Viewpoint')],
];

// ---------------------------------------------------------------------------
// must NOT link by itself (a question at most)
// ---------------------------------------------------------------------------
const MUST_NOT: Array<[string, MatchQuery, Cand, NotSure, Cand[]?]> = [
  ['a different title sharing a word', q('Solo Leveling'), comic('Solo Max-Level Newbie'), 'name'],
  ['the sequel', q('Solo Leveling'), comic('Solo Leveling: Ragnarok'), 'name'],
  ['the original, when he reads the sequel', q('Solo Leveling: Ragnarok'), comic('Solo Leveling'), 'name'],
  ['one word swapped', q('Greatest Estate Developer'), comic('Greatest Estate Designer'), 'name'],
  ['a short word off by a letter', q('Tower of God'), comic('Tower of Gold'), 'name'],
  ['the sequel series', q('Naruto', 'Manga'), manga('Naruto: Shippuden'), 'name'],
  ['a near-rhyme', q('Boruto', 'Manga'), manga('Naruto'), 'name'],
  ['Season 2 when his has none', q('Attack on Titan', 'Anime'), anime('Attack on Titan Season 2'), 'name'],
  ['a numbered sequel', q('Attack on Titan 2', 'Anime'), anime('Attack on Titan'), 'name'],
  ['another part number', q('Lupin III Part 5', 'Anime'), anime('Lupin III Part 6'), 'name'],
  ['words in another order', q('Solo Leveling'), comic('Leveling Solo'), 'name'],
  ['an added word', q('Mercenary Enrollment'), comic('Mercenary Enrollment Season 2'), 'name'],
  ['a one-word name with a typo', q('Glepnir', 'Manga'), manga('Gleipnir'), 'name'],
  ['one word, plural', q('Monster', 'Manga'), manga('Monsters'), 'name'],
  ['too many typos', q('Omniscant Raeder Vewpoint'), comic('Omniscient Reader Viewpoint'), 'name'],
  ['a subtitle dropped that no alias lists', q('Frieren', 'Anime'), anime('Frieren: Beyond Journey’s End'), 'name'],
  ['an acronym alias', q('SL'), comic('Solo Leveling', { alt_titles: ['SL'] }), 'name'],
  ['a capitals alias', q('OPM', 'Manga'), manga('One Punch-Man', { alt_titles: ['OPM'] }), 'name'],
  ['a mixed-case acronym', q('KnY', 'Manga'), manga('Demon Slayer', { alt_titles: ['KnY'] }), 'name'],
  ['a three-letter alias', q('JJK', 'Manga'), manga('Jujutsu Kaisen', { alt_titles: ['jjk'] }), 'name'],
  ['the anime of his manhwa', q('Solo Leveling'), anime('Solo Leveling', { country: 'KR' }), 'kind'],
  ['the manga of his anime', q('Chainsaw Man', 'Anime'), manga('Chainsaw Man'), 'kind'],
  ['the light novel of his comic', q("Omniscient Reader's Viewpoint"), comic("Omniscient Reader's Viewpoint", { medium: 'novel', format: 'Novel' }), 'kind'],
  ['a series for a Movie', q('Money Heist', 'Movie'), screen('Money Heist', { country: 'ES' }), 'kind'],
  ['a film for a Series', q('Dune', 'Series'), film('Dune'), 'kind'],
  ['a special for the show', q('Frieren', 'Anime'), anime('Frieren', { format: 'Special' }), 'kind'],
  ['an OVA for the show', q('Attack on Titan', 'Anime'), anime('Attack on Titan', { format: 'OVA' }), 'kind'],
  ['a film for the show', q('Jujutsu Kaisen', 'Anime'), anime('Jujutsu Kaisen', { format: 'Movie' }), 'kind'],
  ['a one-shot for the series', q('One Piece', 'Manga'), manga('One Piece', { format: 'One-shot' }), 'kind'],
  ['read past a finished work', q('Vinland Saga', 'Manga', { progress: 230 }), manga('Vinland Saga', { chapters: 220 }), 'progress'],
  ['read past the latest chapter', q('Nano Machine', 'Manhwa', { progress: 300 }), comic('Nano Machine', { latest_chapter: 150 }), 'progress'],
  ['watched past season 1', q('Frieren', 'Anime', { progress: 30, season: 1 }), anime('Frieren', { episodes: 28 }), 'progress'],
  ['another year: the remake', q('Fullmetal Alchemist', 'Anime', { year: 2003 }), anime('Fullmetal Alchemist', { year: 2009 }), 'year'],
  ['a CN listing for a Manhwa', q('Tales of Demons and Gods'), comic('Tales of Demons and Gods', { country: 'CN' }), 'country'],
  ['a KR listing for a Manga', q('Tower of God', 'Manga'), comic('Tower of God'), 'country'],
];

// Rivals: the same name, different works, both passing. Always a question.
const RIVALS: Array<[string, MatchQuery, Cand, Cand]> = [
  ['Suits (US) and Suits (KR)', q('Suits', 'Series'), screen('Suits', { year: 2011 }), screen('Suits', { country: 'KR', year: 2018 })],
  ['Hunter x Hunter 1999 and 2011', q('Hunter x Hunter', 'Anime'), anime('Hunter x Hunter', { year: 1999 }), anime('Hunter x Hunter', { year: 2011 })],
  ['Fruits Basket 2001 and 2019', q('Fruits Basket', 'Anime'), anime('Fruits Basket', { year: 2001 }), anime('Fruits Basket', { year: 2019 })],
  ['a remake on another source, years apart', q('Hellsing', 'Anime'), anime('Hellsing', { year: 2001 }), anime('Hellsing', { source: 'tmdb', year: 2006 })],
];

describe('sureMatch: must link by itself', () => {
  it(`holds ${MUST.length} public pairs`, () => expect(MUST.length).toBeGreaterThanOrEqual(30));
  it.each(MUST)('%s', (_label, query, c, others = []) => {
    expect(verdict(query, c, [c, ...others])).toEqual({ sure: true, why: null });
  });
});

describe('sureMatch: must NOT link by itself', () => {
  it(`holds ${MUST_NOT.length + RIVALS.length} public pairs`, () => expect(MUST_NOT.length + RIVALS.length).toBeGreaterThanOrEqual(30));
  it.each(MUST_NOT)('%s', (_label, query, c, why) => {
    expect(verdict(query, c)).toEqual({ sure: false, why });
  });
  it.each(RIVALS)('%s', (_label, query, a, b) => {
    expect(verdict(query, a, [a, b])).toEqual({ sure: false, why: 'rival' });
    expect(verdict(query, b, [a, b])).toEqual({ sure: false, why: 'rival' });
  });
  it('a rival his year rules out is no rival', () => {
    const a = anime('Fruits Basket', { year: 2001 }), b = anime('Fruits Basket', { year: 2019 });
    expect(verdict(q('Fruits Basket', 'Anime', { year: 2019 }), b, [a, b]).sure).toBe(true);
  });
});

describe('sameName', () => {
  it('is symmetric on the pairs that matter', () => {
    expect(sameName('Solo Leveling', 'Solo Levelling')).toBe(true);
    expect(sameName('Solo Levelling', 'Solo Leveling')).toBe(true);
    expect(sameName('Solo Leveling', 'Solo Max-Level Newbie')).toBe(false);
    expect(sameName('', 'x')).toBe(false);
  });
});

describe('pickLink: auto only when sure', () => {
  it('a sure candidate is auto and leads, even if another scored higher', () => {
    const show = anime('Frieren', { alt_titles: ['Sousou no Frieren'] });
    const special = anime('Frieren', { format: 'Special' });
    const r = pickLink(q('Frieren', 'Anime'), [special, show]);
    expect(r.band).toBe('auto');
    expect(r.best?.source_id).toBe(show.source_id);
    expect(r.ranked[0].source_id).toBe(show.source_id);
  });
  it('a high score that is not sure is a question', () => {
    const r = pickLink(q('Frieren', 'Anime'), [anime('Frieren: Beyond Journey’s End')]);
    expect(r.band).toBe('review');
  });
  it('rivals are a question', () => {
    expect(pickLink(q('Suits', 'Series'), [screen('Suits', { year: 2011 }), screen('Suits', { country: 'KR', year: 2018 })]).band).toBe('review');
  });
  it('nothing near is none', () => {
    expect(pickLink(q('Solo Leveling'), [comic('Tower of God')]).band).toBe('none');
    expect(pickLink(q('Solo Leveling'), []).band).toBe('none');
  });
});
