/**
 * Label colour for a tag pill painted in the tag's own colour. Picks white or black,
 * whichever contrasts more (WCAG 2 relative luminance). One of the two always reaches
 * 4.5:1 for any background (the worst case is about 4.58:1), which a brightness
 * guess did not: white on the default green was 2.5:1.
 * Pure: no imports, safe in tests.
 */

export const TAG_TEXT_LIGHT = '#ffffff';
export const TAG_TEXT_DARK = '#000000';

/** "#3b82f6", "3B82F6" or "#38f" → [r, g, b] 0–255; null when it isn't a hex colour. */
export function parseHex(color: string | null | undefined): [number, number, number] | null {
  const hex = (color ?? '').trim().replace(/^#/, '');
  const full = /^[0-9a-f]{3}$/i.test(hex) ? hex.split('').map((c) => c + c).join('') : hex;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

/** WCAG 2 relative luminance of an sRGB colour. */
export function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The label colour for a pill whose background is `background`. Unreadable input → white. */
export function tagTextColor(background: string | null | undefined): string {
  const bg = parseHex(background);
  if (!bg) return TAG_TEXT_LIGHT;
  return contrastRatio(bg, [255, 255, 255]) >= contrastRatio(bg, [0, 0, 0]) ? TAG_TEXT_LIGHT : TAG_TEXT_DARK;
}
