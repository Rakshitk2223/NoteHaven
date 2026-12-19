import { describe, it, expect } from 'vitest';
import { landingCategory } from '@/lib/media-types';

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
