import { describe, expect, it } from 'vitest';
import { contrast, deriveAccentFamily, hexToHsl, parseTriplet, type Hsl } from '@/lib/accent';

// The Aurora canvases (themes.ts background) in each mode.
const DARK_CANVAS = '228 20% 7%';
const LIGHT_CANVAS = '228 39% 97%';
const T = (t: string) => parseTriplet(t)!;
const hueGap = (a: Hsl, b: Hsl) => { const d = Math.abs(a.h - b.h) % 360; return Math.min(d, 360 - d); };

describe('deriveAccentFamily: one colour drives the whole accent family', () => {
  for (const [name, hex] of [['red', '#E50914'], ['dark navy', '#14213D'], ['pale yellow', '#FFF3B0']] as const) {
    for (const [mode, canvas] of [['dark', DARK_CANVAS], ['light', LIGHT_CANVAS]] as const) {
      it(`${name} in ${mode}: readable on the canvas, readable text on it, and a CLOSE partner (no rainbow)`, () => {
        const f = deriveAccentFamily(hex, mode, canvas)!;
        const p = T(f.primary), a2 = T(f.accent2), bg = T(canvas);
        // the colour reads as a UI colour on its surface
        expect(contrast(p, bg)).toBeGreaterThanOrEqual(3);
        expect(contrast(a2, bg)).toBeGreaterThanOrEqual(3);
        // text placed on it is readable
        expect(contrast(T(f.primaryForeground), p)).toBeGreaterThanOrEqual(4.5);
        // the gradient's far end stays in the same hue family
        expect(hueGap(p, a2)).toBeLessThanOrEqual(20);
        // ring and glow follow it too
        expect(f.ring).toBe(f.primary);
        expect(f.glow).toBe(f.primary);
      });
    }
  }

  it('keeps his hue: a red stays red', () => {
    const f = deriveAccentFamily('#E50914', 'dark', DARK_CANVAS)!;
    const red = hexToHsl('#E50914')!;
    expect(hueGap(T(f.primary), red)).toBeLessThan(2);
  });

  it('a pale yellow on a light canvas is darkened until it reads; on dark it stays pale', () => {
    const light = T(deriveAccentFamily('#FFF3B0', 'light', LIGHT_CANVAS)!.primary);
    const dark = T(deriveAccentFamily('#FFF3B0', 'dark', DARK_CANVAS)!.primary);
    expect(light.l).toBeLessThan(dark.l);
  });

  it('a bad colour or surface gives nothing (the theme stays)', () => {
    expect(deriveAccentFamily('red', 'dark', DARK_CANVAS)).toBeNull();
    expect(deriveAccentFamily('#E50914', 'dark', 'nope')).toBeNull();
  });
});
