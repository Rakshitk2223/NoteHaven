import { describe, it, expect } from 'vitest';
import { anilistCandidate } from './v2';

const base = { id: 1, title: { romaji: 'Kimi wa Yotsuba no Clover' }, countryOfOrigin: 'JP', coverImage: {}, startDate: {}, synonyms: [] };

describe('anilistCandidate: AniList\'s type decides anime vs comic', () => {
  it('an announced anime with no format yet is an anime, not a manga', () => {
    const c = anilistCandidate({ ...base, type: 'ANIME', format: null, status: 'NOT_YET_RELEASED' });
    expect(c.medium).toBe('anime');
    expect(c.format).toBeNull();
  });
  it('a manga stays a comic, and a TV anime stays TV', () => {
    expect(anilistCandidate({ ...base, type: 'MANGA', format: 'MANGA' })).toMatchObject({ medium: 'comic', format: 'Manga' });
    expect(anilistCandidate({ ...base, type: 'ANIME', format: 'TV' })).toMatchObject({ medium: 'anime', format: 'TV' });
  });
  it('a row without type (older fixtures) still reads its format', () => {
    expect(anilistCandidate({ ...base, format: 'OVA' }).medium).toBe('anime');
    expect(anilistCandidate({ ...base, format: 'NOVEL' }).medium).toBe('novel');
  });
});
