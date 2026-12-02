import { describe, it, expect, afterEach } from 'vitest';
import { linkSuspect, mainScore, mediumMismatch, orderSignals, originMismatch, pairScore, titleScore } from '@/lib/link-suspect';
import { setCustomTypes } from '@/lib/media-types';

// Invented titles only.
const row = (over: Partial<Parameters<typeof linkSuspect>[0]> = {}) => ({
  type: 'Manhwa', status: 'Reading', link_status: 'linked', title: 'Ember Pact', current_chapter: 50, last_known_latest_chapter: 55, ...over,
});
const meta = (over: Partial<NonNullable<Parameters<typeof linkSuspect>[1]>> = {}) => ({
  title: 'Ember Pact', alt_titles: ['Ember Pact (Official)'], country: 'KR', format: 'Manhwa', medium: 'comic', latest_chapter: 55, ...over,
});

// The source's main name is a variant of his (0.5–0.9): the origin signal still counts.
const VARIANT = { title: 'Ember Pakt Story', alt_titles: ['Ember Pact'] };
// Outside comics, where a country still contradicts: a KDrama linked to a show made elsewhere.
const DRAMA = { type: 'KDrama' };
const SHOW = { medium: 'screen', format: 'TV' };

afterEach(() => setCustomTypes([]));

describe('title score', () => {
  it('best over main + alternative names; edit distance, words, containment', () => {
    expect(pairScore('ember pact', 'ember pact')).toBe(1);
    expect(pairScore('ember pact', 'the ember pact rising')).toBe(0.9); // containment
    expect(pairScore('lantern court', 'glass orchard')).toBeLessThan(0.5);
    expect(titleScore('Ember Pact', { title: 'Something Else', alt_titles: ['Ember Pact'] })).toBe(1);
    expect(titleScore('', { title: 'X' })).toBeNull();
  });
});

describe('origin', () => {
  it('country outside the category, a format naming a contradicting category', () => {
    expect(originMismatch('KDrama', { country: 'CN' })).toBe(true);
    expect(originMismatch('KDrama', { country: 'KR' })).toBe(false);
    expect(originMismatch('JDrama', { country: null, format: 'KDrama' })).toBe(true); // a KR format on his JP category
    expect(originMismatch('JDrama', { country: 'JP', format: 'JDrama' })).toBe(false);
    expect(originMismatch('Manga', { medium: 'novel' })).toBe(false); // another kind of work is mediumMismatch
    expect(originMismatch('Anime', { country: 'CN', format: 'ONA', medium: 'anime' })).toBe(false); // Anime names no countries
  });

  it('his own categories are judged as the built-in they behave like (edgeTypeOf): a custom name alone never contradicts', () => {
    setCustomTypes([
      { name: 'Donghua', kind: 'episodes', family: 'anime', origin: ['CN'] },
      { name: 'Webtoon', kind: 'chapters', family: 'comic', origin: ['KR'] },
    ]);
    expect(originMismatch('Donghua', { country: 'JP', medium: 'anime' })).toBe(false); // behaves like Anime: no countries
    expect(originMismatch('Donghua', { country: 'CN', format: 'ONA', medium: 'anime' })).toBe(false);
    expect(originMismatch('Webtoon', { country: 'KR', format: 'Manhwa' })).toBe(false); // behaves like Manhwa
    expect(originMismatch('Webtoon', { country: 'JP', format: 'Manga' })).toBe(false); // a comic: never by country
  });
});

describe('medium', () => {
  it('another kind of work: comic / novel / video; anime and screen are both video', () => {
    expect(mediumMismatch('Manhwa', { medium: 'anime' })).toBe(true);
    expect(mediumMismatch('Manga', { medium: 'novel', format: 'Novel' })).toBe(true);
    expect(mediumMismatch('Anime', { medium: 'comic' })).toBe(true);
    expect(mediumMismatch('Anime', { medium: 'screen' })).toBe(false); // TMDB files anime as TV
    expect(mediumMismatch('Manhwa', { medium: 'comic' })).toBe(false);
    expect(mediumMismatch('Whatever', { medium: 'anime' })).toBe(false); // unknown category: no family
  });
  it('a one-shot on a chaptered category only once he is past chapter 1', () => {
    expect(mediumMismatch('Manga', { medium: 'comic', format: 'One-shot' }, 1)).toBe(false);
    expect(mediumMismatch('Manga', { medium: 'comic', format: 'One-shot' }, 40)).toBe(true);
  });
});

describe('linkSuspect', () => {
  it('a clean link is not a suspect', () => {
    expect(linkSuspect(row(), meta())).toEqual({ suspect: false, signals: [], titleScore: 1 });
  });

  it('title alone is enough', () => {
    const r = linkSuspect(row({ title: 'Lantern Court' }), meta({ title: 'Glass Orchard', alt_titles: [] }));
    expect(r.signals).toEqual(['title']);
    expect(r.suspect).toBe(true);
  });

  it('each soft signal alone is NOT enough', () => {
    expect(linkSuspect(row(DRAMA), meta({ ...VARIANT, ...SHOW, country: 'CN' }))).toMatchObject({ suspect: false, signals: ['origin'] });
    expect(linkSuspect(row({ current_chapter: 80 }), meta())).toMatchObject({ suspect: false, signals: ['ahead'] }); // 80 ≥ 55 + 10
    expect(linkSuspect(row({ current_chapter: 20 }), meta())).toMatchObject({ suspect: false, signals: ['new30'] }); // 55 − 20 = 35
  });

  it('any two of origin / ahead / new30 make a suspect', () => {
    expect(linkSuspect(row({ ...DRAMA, current_chapter: 20 }), meta({ ...VARIANT, ...SHOW, country: 'CN' }))).toMatchObject({ suspect: true, signals: ['origin', 'new30'] });
    expect(linkSuspect(row({ ...DRAMA, current_chapter: 80 }), meta({ ...VARIANT, ...SHOW, country: 'JP' }))).toMatchObject({ suspect: true, signals: ['origin', 'ahead'] });
  });

  it('the right work filed under another category is NOT a suspect: his title is the source\'s main name', () => {
    // A manhwa he keeps under Manhua, with a real backlog: was origin + new30.
    const r = linkSuspect(row({ type: 'Manhua', current_chapter: 20 }), meta({ country: 'KR', format: 'Manhwa' }));
    expect(r).toMatchObject({ suspect: false, signals: ['new30'] });
    // Nearly equal counts too (punctuation, a subtitle he left off).
    expect(linkSuspect(row({ type: 'Manhua', title: 'Ember-Pact!', current_chapter: 80 }), meta({ title: 'Ember Pact', country: 'KR' })).suspect).toBe(false);
    expect(mainScore('Ember Pact', { title: 'Ember Pact: Rising' })).toBeGreaterThanOrEqual(0.9);
  });

  it('a custom category (Donghua) linked to the right work is not flagged for its country', () => {
    setCustomTypes([{ name: 'Donghua', kind: 'episodes', family: 'anime', origin: ['CN'] }]);
    const r = linkSuspect(row({ type: 'Donghua', title: 'Lantern Court', current_chapter: null }), meta({ ...VARIANT, title: 'Lantern Court Season Two', alt_titles: ['Lantern Court'], country: 'JP', format: 'ONA', medium: 'anime' }));
    expect(r.signals).toEqual([]);
    expect(r.suspect).toBe(false);
  });

  it('outside comics, a name collision: his title is only an ALTERNATIVE name, the main name is another work, made elsewhere', () => {
    const r = linkSuspect(row(DRAMA), meta({ ...SHOW, title: 'Kuro no Hoshi', alt_titles: ['Ember Pact', 'Kuro no Hoshi'], country: 'JP' }));
    expect(r).toMatchObject({ suspect: true, signals: ['alias'] });
    // Same alt-only match, but made where his category says: just another name for the right work.
    expect(linkSuspect(row(DRAMA), meta({ ...SHOW, title: 'Kuro no Hoshi', alt_titles: ['Ember Pact'], country: 'KR' })).suspect).toBe(false);
  });

  // The three ways he files comics across Manhwa / Manhua / Manga: the source's main name a
  // romanization, his English title one of its alternatives, a real backlog. Never a suspect.
  it.each([
    ['his Manhwa, the source says China', 'Manhwa', 'CN', 'Manhua', 'Yan Huo Qi Yue'],
    ['his Manhua, the source says Korea', 'Manhua', 'KR', 'Manhwa', 'Bulggot-ui Gyeyak'],
    ['his Manhwa, the source says Japan', 'Manhwa', 'JP', 'Manga', 'Honoo no Keiyaku'],
  ])('comics filed across countries: %s', (_l, type, country, format, romanized) => {
    const r = linkSuspect(row({ type, current_chapter: 20 }), meta({ title: romanized, alt_titles: ['Ember Pact', romanized], country, format }));
    expect(r.signals).toEqual(['new30']); // no origin, no alias
    expect(r.suspect).toBe(false);
    // The same with him past its latest: still one soft signal.
    expect(linkSuspect(row({ type, current_chapter: 80 }), meta({ title: romanized, alt_titles: ['Ember Pact'], country, format })).signals).toEqual(['ahead']);
  });

  it('another kind of work is enough on its own (a show or a novel on his comic)', () => {
    expect(linkSuspect(row(), meta({ medium: 'anime', format: 'TV', country: 'KR' }))).toMatchObject({ suspect: true, signals: ['medium'] });
    expect(linkSuspect(row({ type: 'Manga' }), meta({ medium: 'novel', format: 'Novel', country: 'JP' }))).toMatchObject({ suspect: true, signals: ['medium'] });
  });

  it('new30 needs Reading; latest falls back to the source; boundaries are inclusive', () => {
    expect(linkSuspect(row({ current_chapter: 20, status: 'On Hold' }), meta()).signals).toEqual([]);
    expect(linkSuspect(row({ current_chapter: 25, last_known_latest_chapter: null }), meta({ latest_chapter: 55 })).signals).toEqual(['new30']); // exactly 30
    expect(linkSuspect(row({ current_chapter: 65 }), meta()).signals).toEqual(['ahead']); // exactly +10
    expect(linkSuspect(row({ current_chapter: null }), meta()).signals).toEqual([]);
  });

  it('an unlinked row, or one with no source facts, is never a suspect', () => {
    expect(linkSuspect(row({ link_status: 'unlinked', title: 'Lantern Court' }), meta({ title: 'Glass Orchard', country: 'CN' })).suspect).toBe(false);
    expect(linkSuspect(row({ link_status: null }), meta({ country: 'CN' })).suspect).toBe(false);
    expect(linkSuspect(row(), null)).toEqual({ suspect: false, signals: [], titleScore: null });
  });
});

describe('the reason line leads with the strongest signal', () => {
  it('an Anime linked to a manga: "Another kind of work" before "Different name"', () => {
    const r = linkSuspect(row({ type: 'Anime', title: 'Lantern Court' }), meta({ title: 'Glass Orchard', alt_titles: [], medium: 'comic', country: 'JP' }));
    expect(r.signals.sort()).toEqual(['medium', 'title']);
    expect(orderSignals(r.signals)).toEqual(['medium', 'title']);
    expect(orderSignals(['new30', 'origin', 'title', 'alias'])).toEqual(['alias', 'title', 'origin', 'new30']);
  });
});

describe('another kind of work when the source row has only a format', () => {
  it('his Anime linked to a "Japan · Manga" row (no medium stored) reads Another kind of work first', () => {
    const r = linkSuspect(
      row({ type: 'Anime', title: 'Lantern Court', status: 'Watching', current_chapter: 80 }),
      meta({ title: 'Ranta Koto', alt_titles: [], medium: null, format: 'Manga', country: 'JP', latest_chapter: 40 }),
    );
    expect(r.suspect).toBe(true);
    expect(orderSignals(r.signals)[0]).toBe('medium');
  });
  it('format fallback: comics, novels and video formats; a known medium wins', async () => {
    const { sourceKind } = await import('@/lib/link-suspect');
    expect(sourceKind({ medium: null, format: 'Manhwa' })).toBe('read');
    expect(sourceKind({ medium: null, format: 'One-shot' })).toBe('read');
    expect(sourceKind({ medium: null, format: 'Light Novel' })).toBe('novel');
    expect(sourceKind({ medium: null, format: 'TV' })).toBe('video');
    expect(sourceKind({ medium: null, format: 'Movie' })).toBe('video');
    expect(sourceKind({ medium: 'anime', format: 'Manga' })).toBe('video');
    expect(sourceKind({ medium: null, format: null })).toBeUndefined();
    expect(mediumMismatch('Anime', { medium: null, format: 'Manga' })).toBe(true);
    expect(mediumMismatch('Movie', { medium: null, format: 'Manga' })).toBe(true);
    expect(mediumMismatch('Manga', { medium: null, format: 'Manga' })).toBe(false);
  });
});
