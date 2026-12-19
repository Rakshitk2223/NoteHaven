import { describe, expect, it } from 'vitest';
import { contrastRatio, parseHex, tagTextColor, TAG_TEXT_DARK, TAG_TEXT_LIGHT } from '../tag-contrast';

// The tag palette offered in lib/tags.ts (kept literal: this test must not import the Supabase client).
const PALETTE = ['#3B82F6', '#EF4444', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#F97316', '#14B8A6', '#6366F1', '#6B7280'];

const ratio = (bg: string) => contrastRatio(parseHex(bg)!, parseHex(tagTextColor(bg))!);

describe('tagTextColor', () => {
  it('reaches 4.5:1 on every palette colour', () => {
    for (const c of PALETTE) expect(ratio(c), c).toBeGreaterThanOrEqual(4.5);
  });
  it('reaches 4.5:1 on any colour, including the worst mid-greys', () => {
    for (let v = 0; v <= 255; v += 5) {
      const h = v.toString(16).padStart(2, '0');
      expect(ratio(`#${h}${h}${h}`)).toBeGreaterThanOrEqual(4.5);
    }
    for (const c of ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff', '#777777', '#808080']) {
      expect(ratio(c), c).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('dark text on light colours, light text on dark ones', () => {
    expect(tagTextColor('#F59E0B')).toBe(TAG_TEXT_DARK);
    expect(tagTextColor('#10B981')).toBe(TAG_TEXT_DARK);
    expect(tagTextColor('#1e3a8a')).toBe(TAG_TEXT_LIGHT);
  });
  it('reads short hex and no-#, and falls back to white on junk', () => {
    expect(parseHex('#fff')).toEqual([255, 255, 255]);
    expect(parseHex('3B82F6')).toEqual([59, 130, 246]);
    expect(parseHex('blue')).toBeNull();
    expect(tagTextColor('')).toBe(TAG_TEXT_LIGHT);
    expect(tagTextColor(null)).toBe(TAG_TEXT_LIGHT);
  });
});
