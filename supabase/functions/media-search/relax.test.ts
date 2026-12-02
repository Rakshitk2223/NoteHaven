import { describe, it, expect } from 'vitest';
import { editDistance, isCloseMatch, queryVariants, relaxNorm, similarity } from './relax';

// Invented titles only.
describe('relax.ts (pure)', () => {
  it('normalises and measures distance', () => {
    expect(relaxNorm('  The Lantern-Court!! ')).toBe('the lantern court');
    expect(editDistance('lantern', 'lanturn')).toBe(1);
    expect(similarity('ember pact', 'ember pact')).toBe(1);
    expect(similarity('', '')).toBe(1);
  });

  it('a letter off, or every typed word present, is close; a different title is not', () => {
    expect(isCloseMatch('Lanturn Court', 'Lantern Court')).toBe(true); // one letter
    expect(isCloseMatch('Ember Pact', 'The Ember Pact of the North')).toBe(true); // every word he typed
    expect(isCloseMatch('Ember Pact', 'Night of Ash', ['Yoru no Hai'])).toBe(false);
    expect(isCloseMatch('Ember', 'Ember Pact Chronicles')).toBe(false); // one word never matches everything
    expect(isCloseMatch('Lantern Court', 'Something', ['Lantern Court!'])).toBe(true); // via an alternative title
  });

  it('variants: subtitle first, then one significant word left out at a time; never the original', () => {
    expect(queryVariants('The Lantern Court: Ember Pact Rising')).toEqual([
      'The Lantern Court', 'the court ember pact rising', 'the lantern ember pact rising', 'the lantern court pact rising',
    ]);
    expect(queryVariants('Lantern Court')).toEqual(['lantern']); // two words: nothing to leave out
    expect(queryVariants('Ash')).toEqual([]);
    expect(queryVariants('A B C D E F', 2)).toHaveLength(2);
  });

  it('a typo in ANY word leaves one variant without it (first, middle, last)', () => {
    const v = (q: string) => queryVariants(q, 6);
    expect(v('Tlaes of Herding Gods')).toContain('of herding gods');
    expect(v('Tales of Herdng Gods')).toContain('tales of gods'); // the reported case: middle word
    expect(v('Tales of Herding Gosd')).toContain('tales of herding');
    // A stop word is never the one left out, and two significant words always remain.
    expect(v('Tales of Herding Gods')).not.toContain('tales herding gods');
    expect(v('Tales of Gods')).not.toContain('of gods');
  });
});

describe('relax.ts: typos people really make', () => {
  it('swapped letters count as one edit; doubled letters are forgiven', () => {
    expect(editDistance('peice', 'piece')).toBe(1);
    expect(isCloseMatch('Ember Peice', 'Ember Piece')).toBe(true);
    expect(isCloseMatch('Laantern', 'Lantern')).toBe(true); // a letter typed twice
    expect(isCloseMatch('Lantrn', 'Lanternn!!')).toBe(true); // the title doubles one
    expect(isCloseMatch('Ember', 'Embers of the Long Night')).toBe(false);
  });

  it('a short title gets its squashed form; one long word also asks its prefix', () => {
    expect(queryVariants('Laantern')).toEqual(['lantern', 'laanter']);
    expect(queryVariants('Glimmer', 6)).toContain('glimme');
    expect(queryVariants('Ash')).toEqual([]);
  });
});
