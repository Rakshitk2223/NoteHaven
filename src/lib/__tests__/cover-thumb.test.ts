import { describe, expect, it } from 'vitest';
import { coverKeyOf, displayCover, markThumbMissing, thumbSize, thumbUrlOf } from '@/lib/cover-thumb';
import { thumbKeyFor } from '../../../supabase/functions/media-search/cover-thumb';

const SHA = 'a'.repeat(64);
const BASE = 'https://abc.supabase.co/storage/v1/object/public/media-covers/';

describe('cover thumbnails (client)', () => {
  it('maps a stored cover to its thumbnail, the same path the edge stores', () => {
    expect(coverKeyOf(`${BASE}${SHA}.png`)).toBe(`${SHA}.png`);
    expect(thumbUrlOf(`${BASE}${SHA}.png`)).toBe(`${BASE}thumbs/${SHA}.w400.jpg`);
    expect(thumbUrlOf(`${BASE}${SHA}.png`)).toBe(BASE + thumbKeyFor(`${SHA}.png`));
  });

  it('gives outside art, thumbnails and odd keys no thumbnail', () => {
    expect(thumbUrlOf('https://cdn.example.com/x.jpg')).toBeNull();
    expect(thumbUrlOf(`${BASE}thumbs/${SHA}.w400.jpg`)).toBeNull();
    expect(thumbUrlOf(`${BASE}${SHA}.jpg?x=1`)).toBeNull();
    expect(thumbUrlOf(`${BASE}abc.jpg`)).toBeNull();
    expect(thumbUrlOf(null)).toBeNull();
  });

  it('shows the thumbnail until it fails once, then the original', () => {
    const url = `${BASE}${'b'.repeat(64)}.jpg`;
    expect(displayCover(url)).toBe(thumbUrlOf(url));
    markThumbMissing(thumbUrlOf(url)!);
    expect(displayCover(url)).toBe(url);
    expect(displayCover('https://cdn.example.com/x.jpg')).toBe('https://cdn.example.com/x.jpg');
    expect(displayCover(null)).toBeNull();
  });

  it('sizes to 400 wide, never upscales, caps very tall art', () => {
    expect(thumbSize(1000, 1500)).toEqual({ width: 400, height: 600 });
    expect(thumbSize(300, 450)).toEqual({ width: 300, height: 450 });
    expect(thumbSize(400, 4000)).toEqual({ width: 120, height: 1200 });
    expect(thumbSize(0, 100)).toBeNull();
  });
});
