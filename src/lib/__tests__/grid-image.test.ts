import { describe, expect, it } from 'vitest';
import { gridImageUrl, GRID_THUMB_WIDTH } from '../grid-image';

describe('gridImageUrl', () => {
  it('swaps a Commons original for its standard-width thumbnail', () => {
    expect(gridImageUrl('https://upload.wikimedia.org/wikipedia/commons/1/12/Aurora_over_Tromso.jpg'))
      .toBe(`https://upload.wikimedia.org/wikipedia/commons/thumb/1/12/Aurora_over_Tromso.jpg/${GRID_THUMB_WIDTH}px-Aurora_over_Tromso.jpg`);
    expect(gridImageUrl('https://upload.wikimedia.org/wikipedia/en/a/ab/Poster.PNG'))
      .toBe(`https://upload.wikimedia.org/wikipedia/en/thumb/a/ab/Poster.PNG/${GRID_THUMB_WIDTH}px-Poster.PNG`);
  });
  it('leaves thumbnails, other file types and other hosts alone', () => {
    const thumb = 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/12/A.jpg/330px-A.jpg';
    expect(gridImageUrl(thumb)).toBe(thumb);
    expect(gridImageUrl('https://upload.wikimedia.org/wikipedia/commons/1/12/Map.svg')).toBe('https://upload.wikimedia.org/wikipedia/commons/1/12/Map.svg');
    expect(gridImageUrl('https://live.staticflickr.com/1/2_b.jpg')).toBe('https://live.staticflickr.com/1/2_b.jpg');
    expect(gridImageUrl('https://upload.wikimedia.org/wikipedia/commons/1/12/A.jpg?x=1')).toBe('https://upload.wikimedia.org/wikipedia/commons/1/12/A.jpg?x=1');
  });
  it('passes blanks through as null', () => {
    expect(gridImageUrl(null)).toBeNull();
    expect(gridImageUrl('')).toBeNull();
  });
});
