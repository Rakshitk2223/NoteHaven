import { describe, expect, it } from 'vitest';
import { maskPreviewText, secretRanges } from '@/lib/secret-mask';

// Invented values, assembled at run time so secret scanners don't flag the fixtures.
const t = (...parts: string[]) => parts.join('');
const GL = t('gl', 'pat-', 'AbCdEfGhIjKlMnOp1234');
const cut = (s: string) => secretRanges(s).map(([a, b]) => s.slice(a, b));

describe('secretRanges', () => {
  it('finds the same things the preview masks, and nothing when it masks nothing', () => {
    const cases = [
      GL,
      `client secret - ${t('GOC', 'SPX-', 'fakeFAKEfake123')}`,
      'MY_API_KEY=xyz',
      `id ${t('1234567890', '-abcdefghijklmnop', '.apps.googleusercontent.com')}`,
      t('PAN : ', 'ABCDE', '1234F'),
      'acc 1234 5678 9012',
      'npm run dev',
      'az account set --subscription "00000000-1111-4222-8333-444444444444"',
      'Run backend - port 8000',
      'plain words only',
    ];
    for (const s of cases) expect(secretRanges(s).length > 0).toBe(maskPreviewText(s) !== s);
  });

  it('keeps a known prefix readable and covers the rest', () => {
    expect(cut(GL)).toEqual(['AbCdEfGhIjKlMnOp1234']);
    expect(cut(`use ${GL} here`)).toEqual(['AbCdEfGhIjKlMnOp1234']);
  });

  it('covers the whole value of a loose secret line', () => {
    const v = t('GOC', 'SPX-', 'fakeFAKEfake123');
    expect(cut(`client secret - ${v}`)).toEqual([v]);
  });

  it('works across lines with offsets into the original text', () => {
    const s = `title\ntoken = abc\nplain\n${t('PAN ', 'ABCDE', '1234F')}`;
    expect(cut(s)).toEqual(['abc', t('ABCDE', '1234F')]);
  });

  it('merges overlapping hits into one range', () => {
    const r = secretRanges(t('k sbp_', '0123456789abcdef0123456789ABCDEF'));
    expect(r).toHaveLength(1);
  });
});
