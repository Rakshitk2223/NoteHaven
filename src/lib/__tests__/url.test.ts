import { describe, expect, it } from 'vitest';
import { withScheme } from '../url';

describe('withScheme', () => {
  it('adds https:// to a bare host or path', () => {
    expect(withScheme('github.com/x')).toBe('https://github.com/x');
    expect(withScheme('  www.amazon.in/dp/1 ')).toBe('https://www.amazon.in/dp/1');
    expect(withScheme('//cdn.site/a')).toBe('https://cdn.site/a');
  });
  it('keeps real schemes and blanks', () => {
    expect(withScheme('https://a.b')).toBe('https://a.b');
    expect(withScheme('http://a.b')).toBe('http://a.b');
    expect(withScheme('mailto:me@x.y')).toBe('mailto:me@x.y');
    expect(withScheme('')).toBe('');
    expect(withScheme(null)).toBe('');
  });
});
