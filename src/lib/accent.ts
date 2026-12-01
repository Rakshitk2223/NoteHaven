// A custom accent drives the WHOLE accent family (PURE: no DOM; Vitest-covered).
//
// He picks one colour; every brand token follows it: --primary (and its text),
// --accent-hover, --accent-2 / --accent-2-hover (the gradient's far end), --ring
// and --glow. --accent-2 is a close tonal partner (same hue family, a small hue
// and lightness step), so the brand gradient reads as ONE colour with depth,
// never "red, pink, purple, cyan".
//
// Contrast holds against the theme's canvas: a pale yellow in light mode is
// darkened, a dark navy in dark mode is lifted, until the colour reads as a UI
// colour on that surface (WCAG 3:1). Text on it is white or near-black, whichever
// is clearer (≥ 4.5:1 where the colour allows; the colour is nudged if not).

export interface Hsl { h: number; s: number; l: number }

export interface AccentFamily {
  primary: string;
  primaryForeground: string;
  accentHover: string;
  accent2: string;
  accent2Hover: string;
  ring: string;
  glow: string;
}

export function hexToHsl(hex: string): Hsl | null {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex.trim());
  if (!m) return null;
  const r = parseInt(m[1], 16) / 255, g = parseInt(m[2], 16) / 255, b = parseInt(m[3], 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  return { h: h * 360, s: s * 100, l: l * 100 };
}

/** "h s% l%" (the token format) ⇄ Hsl. */
export const tripletOf = (c: Hsl): string => `${Math.round(((c.h % 360) + 360) % 360)} ${Math.round(c.s)}% ${Math.round(c.l)}%`;
export function parseTriplet(t: string): Hsl | null {
  const m = /^\s*(-?[\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*$/.exec(t);
  return m ? { h: Number(m[1]), s: Number(m[2]), l: Number(m[3]) } : null;
}

function toRgb({ h, s, l }: Hsl): [number, number, number] {
  const S = s / 100, L = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = S * Math.min(L, 1 - L);
  const f = (n: number) => L - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

/** WCAG relative luminance. */
export function luminance(c: Hsl): number {
  const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = toRgb(c).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Hsl, b: Hsl): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const WHITE: Hsl = { h: 0, s: 0, l: 100 };
const INK: Hsl = { h: 222, s: 40, l: 8 };

/** Move lightness away from the surface until `c` reads on it (≥ min:1), keeping hue and saturation. */
function readableOn(c: Hsl, surface: Hsl, min: number): Hsl {
  const dark = luminance(surface) < 0.2;
  let out = { ...c };
  for (let i = 0; i < 60 && contrast(out, surface) < min; i++) out = { ...out, l: clamp(out.l + (dark ? 1.5 : -1.5), 6, 94) };
  return out;
}

/** White or near-black text, whichever is clearer on `c`. */
const textOn = (c: Hsl): Hsl => (contrast(WHITE, c) >= contrast(INK, c) ? WHITE : INK);

/**
 * His colour → the whole accent family for `mode`, readable on `surface` (the
 * theme's canvas, an "h s% l%" triplet).
 */
export function deriveAccentFamily(hex: string, mode: 'light' | 'dark', surface: string): AccentFamily | null {
  const picked = hexToHsl(hex);
  const bg = parseTriplet(surface);
  if (!picked || !bg) return null;
  // A colourless pick (grey) keeps a hint of saturation so the family still reads as an accent.
  const base: Hsl = { h: picked.h, s: clamp(picked.s, 8, 96), l: picked.l };
  const primary = readableOn(base, bg, 3);
  // Text on the primary: if neither white nor ink reaches 4.5:1, nudge the primary until one does.
  let p = primary;
  for (let i = 0; i < 40 && contrast(textOn(p), p) < 4.5; i++) p = { ...p, l: clamp(p.l + (luminance(p) > 0.18 ? 1 : -1), 6, 94) };
  const fg = textOn(p);
  // The partner: same hue family, a small step in hue (toward the nearer warm/cool neighbour) and lightness.
  const hueStep = p.h >= 40 && p.h < 200 ? -14 : 14;
  const lightStep = mode === 'dark' ? 8 : -8;
  const partner = readableOn({ h: p.h + hueStep, s: clamp(p.s + 4, 8, 96), l: clamp(p.l + lightStep, 8, 92) }, bg, 3);
  const hover = (c: Hsl): Hsl => readableOn({ ...c, l: clamp(c.l + (mode === 'dark' ? 7 : -7), 6, 94) }, bg, 3);
  return {
    primary: tripletOf(p),
    primaryForeground: tripletOf(fg),
    accentHover: tripletOf(hover(p)),
    accent2: tripletOf(partner),
    accent2Hover: tripletOf(hover(partner)),
    ring: tripletOf(p),
    glow: tripletOf(p),
  };
}

/** The CSS variables an accent family writes (and which applyTheme restores when he clears it). */
export const ACCENT_VARS: Record<keyof AccentFamily, string[]> = {
  primary: ['--primary', '--sidebar-primary'],
  primaryForeground: ['--primary-foreground', '--sidebar-primary-foreground'],
  accentHover: ['--accent-hover'],
  accent2: ['--accent-2'],
  accent2Hover: ['--accent-2-hover'],
  ring: ['--ring', '--sidebar-ring'],
  glow: ['--glow'],
};
