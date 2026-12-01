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

  it('variants: subtitle dropped, article dropped, first words, minus last word; never the original', () => {
    expect(queryVariants('The Lantern Court: Ember Pact Rising')).toEqual([
      'The Lantern Court', 'Lantern Court: Ember Pact Rising', 'lantern court ember', 'lantern court',
    ]);
    expect(queryVariants('Lantern Court')).toEqual(['lantern']);
    expect(queryVariants('Ash')).toEqual([]);
    expect(queryVariants('A B C D E F', 2)).toHaveLength(2);
  });
});
