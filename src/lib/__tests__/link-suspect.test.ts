import { describe, it, expect, afterEach } from 'vitest';
import { linkSuspect, originMismatch, pairScore, titleScore } from '@/lib/link-suspect';
import { setCustomTypes } from '@/lib/media-types';

// Invented titles only.
const row = (over: Partial<Parameters<typeof linkSuspect>[0]> = {}) => ({
  type: 'Manhwa', status: 'Reading', link_status: 'linked', title: 'Ember Pact', current_chapter: 50, last_known_latest_chapter: 55, ...over,
});
const meta = (over: Partial<NonNullable<Parameters<typeof linkSuspect>[1]>> = {}) => ({
  title: 'Ember Pact', alt_titles: ['Ember Pact (Official)'], country: 'KR', format: 'Manhwa', medium: 'comic', latest_chapter: 55, ...over,
});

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
  it('country outside the category, a format naming a contradicting category, a medium of another family', () => {
    expect(originMismatch('Manhwa', { country: 'CN' })).toBe(true);
    expect(originMismatch('Manhwa', { country: 'KR' })).toBe(false);
    expect(originMismatch('Manhua', { country: null, format: 'Manhwa' })).toBe(true); // KR format on his CN category
    expect(originMismatch('Manhua', { country: 'TW', format: 'Manhua' })).toBe(false);
    expect(originMismatch('Manga', { medium: 'novel' })).toBe(true);
    expect(originMismatch('Anime', { country: 'CN', format: 'ONA', medium: 'anime' })).toBe(false); // Anime names no countries
  });

  it('his own categories count: a Donghua (anime, CN) linked to a JP entry contradicts it', () => {
    setCustomTypes([{ name: 'Donghua', kind: 'episodes', family: 'anime', origin: ['CN'] }]);
    expect(originMismatch('Donghua', { country: 'JP', medium: 'anime' })).toBe(true);
    expect(originMismatch('Donghua', { country: 'CN', medium: 'anime' })).toBe(false);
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

  it('each other signal alone is NOT enough', () => {
    expect(linkSuspect(row(), meta({ country: 'CN' }))).toMatchObject({ suspect: false, signals: ['origin'] });
    expect(linkSuspect(row({ current_chapter: 80 }), meta())).toMatchObject({ suspect: false, signals: ['ahead'] }); // 80 ≥ 55 + 10
    expect(linkSuspect(row({ current_chapter: 20 }), meta())).toMatchObject({ suspect: false, signals: ['new30'] }); // 55 − 20 = 35
  });

  it('any two of origin / ahead / new30 make a suspect', () => {
    expect(linkSuspect(row({ current_chapter: 20 }), meta({ country: 'CN' }))).toMatchObject({ suspect: true, signals: ['origin', 'new30'] });
    expect(linkSuspect(row({ current_chapter: 80 }), meta({ country: 'JP' }))).toMatchObject({ suspect: true, signals: ['origin', 'ahead'] });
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
