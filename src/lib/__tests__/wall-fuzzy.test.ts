import { describe, it, expect } from 'vitest';
import { allowedEdits, closeTitleMatches, fuzzyNorm, osaDistance } from '@/lib/wall-fuzzy';

// Invented titles only; the five misses below keep the SHAPE of real ones.
const WALL = [
  'Lantern Court', 'Glass Orchard', 'Ember Pact', 'Mountain Spring Tales', 'Spy Family Notes',
  'The Lantern Court: Ember Rising', 'Re:Zero Garden', 'Crimson Tides of Yunlan', 'Café Délice', 'Night of Ash',
];
const top = (q: string) => closeTitleMatches(q, WALL)[0]?.title;

describe('osaDistance', () => {
  it('counts a swapped pair as one edit and stops early past the limit', () => {
    expect(osaDistance('court', 'cuort', 1)).toBe(1);
    expect(osaDistance('lantern', 'lantrn', 1)).toBe(1);
    expect(osaDistance('abc', 'xyz', 1)).toBe(2); // max + 1
    expect(allowedEdits('orchard')).toBe(1);
    expect(allowedEdits('mountains')).toBe(2);
  });
});

describe('the five real misses (shape only)', () => {
  it('a letter dropped mid-word', () => expect(top('Lantrn Court')).toBe('Lantern Court'));
  it('one of a doubled letter missing', () => expect(top('Glas Orchard')).toBe('Glass Orchard'));
  it('a vowel dropped', () => expect(top('Mountin Spring')).toBe('Mountain Spring Tales'));
  it('two words, each one letter off', () => expect(top('Lanturn Cuort')).toBe('Lantern Court'));
  it('a three-letter word with one letter missing', () => expect(top('Sy Family')).toBe('Spy Family Notes'));
});

describe('closeTitleMatches', () => {
  it('ignores case, accents, punctuation and spaces', () => {
    expect(fuzzyNorm('Re:Zero — Café!')).toBe('re zero cafe');
    expect(top('rezer garden')).toBe('Re:Zero Garden'); // "rezero" run together, one letter off
    expect(top('cafe delise')).toBe('Café Délice'); // accents off, one letter off
    expect(top('glassorchrd')).toBe('Glass Orchard'); // no space, a letter missing
  });

  it('only when nothing contains the query: a plain hit means no fuzzy list', () => {
    expect(closeTitleMatches('lantern', WALL)).toEqual([]);
    expect(closeTitleMatches('re zero', WALL)).toEqual([]); // punctuation-insensitive contains
    expect(closeTitleMatches('', WALL)).toEqual([]);
  });

  it('every typed word must match: one far word rules the title out', () => {
    expect(closeTitleMatches('Lantrn Dragon', WALL)).toEqual([]);
  });

  it('ranked: fewer edits first, then the title he covered most, then the shorter title', () => {
    const r = closeTitleMatches('Lantrn Court', WALL);
    expect(r.map((m) => m.title)).toEqual(['Lantern Court', 'The Lantern Court: Ember Rising']);
    expect(r[0]).toMatchObject({ index: 0, distance: 1 });
  });

  it('capped at 20', () => {
    const many = Array.from({ length: 50 }, (_, i) => `Glass Orchard ${i}`);
    expect(closeTitleMatches('Glas Orchard', many)).toHaveLength(20);
  });

  // A guard against a blow-up (lost early exit, a quadratic pass), not a benchmark: ~4 ms per query on
  // a dev Mac, ~25 ms seen on a busy CI runner. The best of five rounds drops scheduler / GC spikes, and
  // 60 ms leaves room for a slow runner while still failing a real ×10 regression.
  it('stays fast: 1,500 titles, a query well under a frame budget (best of 5 rounds)', () => {
    const syll = ['ka', 'ren', 'to', 'mi', 'sha', 'lo', 'van', 'dor', 'el', 'qui', 'nor', 'bel'];
    const word = (n: number) => Array.from({ length: 2 + (n % 3) }, (_, k) => syll[(n * 7 + k * 5) % syll.length]).join('');
    const titles = Array.from({ length: 1500 }, (_, i) => `${word(i)} ${word(i + 3)} ${word(i + 11)}`);
    closeTitleMatches('karen tomi', titles); // warm-up
    const rounds = Array.from({ length: 5 }, () => {
      const t = performance.now();
      for (const q of ['karn tomi shalo', 'vandor elqui', 'zzzz qqqq', 'belnor']) closeTitleMatches(q, titles);
      return (performance.now() - t) / 4;
    });
    expect(Math.min(...rounds)).toBeLessThan(60);
  });
});
