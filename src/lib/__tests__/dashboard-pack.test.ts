import { describe, expect, it } from 'vitest';
import { packTwoColumns, type PackSize } from '../dashboard-pack';

const w = (id: string, size: PackSize) => ({ id, size });
const layout = (items: { id: string; size: PackSize }[]) =>
  packTwoColumns(items).map((p) => `${p.item.id}${p.wide ? '=' : ''}`).join(' ');

/** Every row holds exactly two columns. */
function noHoles(items: { id: string; size: PackSize }[]) {
  let col = 0;
  for (const p of packTwoColumns(items)) {
    if (p.wide) expect(col).toBe(0);
    col = p.wide ? 0 : (col + 1) % 2;
  }
  expect(col).toBe(0);
}

describe('packTwoColumns', () => {
  it('pairs narrow widgets and keeps wide ones on their own row', () => {
    expect(layout([w('a', 'half'), w('b', 'quarter'), w('c', 'full')])).toBe('a b c=');
  });

  it('pulls the next narrow widget up instead of leaving a hole before a wide one', () => {
    expect(layout([w('a', 'half'), w('b', 'full'), w('c', 'quarter')])).toBe('a c b=');
  });

  it('widens a lone narrow widget when nothing narrow is left to pair it with', () => {
    expect(layout([w('a', 'half'), w('b', 'full')])).toBe('a= b=');
    expect(layout([w('a', 'half'), w('b', 'half'), w('c', 'quarter')])).toBe('a b c=');
  });

  it('treats three-quarters as narrow: only Full spans both columns', () => {
    expect(layout([w('a', 'three-quarters'), w('b', 'half'), w('c', 'full')])).toBe('a b c=');
  });

  it('leaves no holes in a mixed layout', () => {
    const sizes: PackSize[] = ['half', 'half', 'half', 'quarter', 'three-quarters', 'three-quarters', 'quarter', 'full', 'half'];
    noHoles(sizes.map((s, i) => w(String(i), s)));
  });

  it('handles an empty list', () => {
    expect(packTwoColumns([])).toEqual([]);
  });
});
