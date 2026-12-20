import { describe, it, expect } from 'vitest';
import { landingCategory, otherLandings, setCustomTypes } from '@/lib/media-types';

describe('landingCategory: a built-in country category', () => {
  it('standing in Manhua, a Korean comic lands in Manhwa (an unknown country still lands where he stands)', () => {
    const kr = { medium: 'comic', format: 'Manhwa', country: 'KR', category: 'Manhwa' };
    expect(landingCategory('Manhua', kr)).toBe('Manhwa');
    expect(landingCategory('Manhwa', kr)).toBe('Manhwa');
    expect(landingCategory('Manhua', { ...kr, country: null })).toBe('Manhua');
  });
});

describe('workLabel: what a comic is', () => {
  it('the country wins over a source calling a Korean work "Manhua"; other formats stay', async () => {
    const { workLabel } = await import('@/lib/media-add-search');
    expect(workLabel({ medium: 'comic', format: 'Manhua', country: 'KR' })).toBe('Manhwa');
    expect(workLabel({ medium: 'comic', format: 'Manhua', country: null })).toBe('Manhua');
    expect(workLabel({ medium: 'comic', format: 'Manga', country: 'JP' })).toBe('Manga');
  });
});

describe('otherLandings: his own category as a one-tap choice, never the default', () => {
  it('a Chinese anime offers his Donghua (no "Made in" set: the name says it); a Japanese one or a comic does not', () => {
    setCustomTypes([{ name: 'Donghua', kind: 'episodes', family: 'anime' }]);
    const cn = { medium: 'anime', format: 'TV', country: 'CN' };
    expect(otherLandings(cn, 'Anime')).toEqual(['Donghua']);
    expect(otherLandings(cn, 'Donghua')).toEqual([]);
    expect(otherLandings({ ...cn, country: 'JP' }, 'Anime')).toEqual([]);
    expect(otherLandings({ ...cn, country: null }, 'Anime')).toEqual([]);
    expect(otherLandings({ medium: 'comic', format: 'Manhua', country: 'CN' }, 'Manhua')).toEqual([]);
    setCustomTypes([]);
  });
  it('his "Made in" wins over the name', () => {
    setCustomTypes([{ name: 'Donghua', kind: 'episodes', family: 'anime', origin: ['TW'] }]);
    expect(otherLandings({ medium: 'anime', format: 'TV', country: 'CN' }, 'Anime')).toEqual([]);
    expect(otherLandings({ medium: 'anime', format: 'TV', country: 'TW' }, 'Anime')).toEqual(['Donghua']);
    setCustomTypes([]);
  });
});
