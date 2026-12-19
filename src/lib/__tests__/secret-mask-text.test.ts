import { describe, expect, it } from 'vitest';
import { maskSecretsInHtml, maskSecretsInText } from '@/lib/secret-mask';

// Every value here is invented, and assembled at run time so secret scanners
// don't read the fixtures as real keys.
const M = '••••••••';
const t = (...parts: string[]) => parts.join('');
const GL = t('gl', 'pat-', 'AbCdEfGhIjKlMnOp1234');
const AWS = t('AK', 'IA', 'ABCDEFGHIJKLMNOP');

describe('maskSecretsInText', () => {
  it('keeps the prefix of well-known tokens and hides the rest', () => {
    expect(maskSecretsInText(GL)).toBe(`glpat-${M}`);
    expect(maskSecretsInText(t('sb', 'p_', '0123456789abcdef0123456789abcdef'))).toBe(`sbp_${M}`);
    expect(maskSecretsInText(`use ${t('gh', 'p_', 'ZZZZZZZZZZZZZZZZZZZZ1')} here`)).toBe(`use ghp_${M} here`);
    expect(maskSecretsInText(`key ${AWS}`)).toBe(`key AKIA${M}`);
  });

  it('hides the value of a loose "name - value" or "name: value" secret line', () => {
    expect(maskSecretsInText(`client secret - ${t('GOC', 'SPX-', 'fakeFAKEfake123')}`)).toBe(`client secret - ${M}`);
    expect(maskSecretsInText('API key: abc')).toBe(`API key: ${M}`);
    expect(maskSecretsInText('MY_API_KEY=xyz')).toBe(`MY_API_KEY=${M}`);
  });

  it('hides long opaque runs with digits and both cases', () => {
    expect(maskSecretsInText('k 4OBpQxYz9abcDEF0123ghiJKL4567mnoPQR')).toBe(`k ${M}`);
  });

  it('leaves commands, UUIDs and ordinary prose readable', () => {
    const cmd = 'az account set --subscription "00000000-1111-4222-8333-444444444444"';
    expect(maskSecretsInText(cmd)).toBe(cmd);
    expect(maskSecretsInText('npm run dev')).toBe('npm run dev');
    expect(maskSecretsInText('the author: me')).toBe(`the author: ${M}`); // over-masking "auth" is accepted
    expect(maskSecretsInText('Run backend - port 8000')).toBe('Run backend - port 8000');
  });

  it('works per line', () => {
    expect(maskSecretsInText('title\ntoken = abc\nplain')).toBe(`title\ntoken = ${M}\nplain`);
  });
});

describe('maskSecretsInHtml', () => {
  it('masks text between tags and leaves markup alone', () => {
    expect(maskSecretsInHtml('<p class="x">client secret - abc</p><p>hello</p>'))
      .toBe(`<p class="x">client secret - ${M}</p><p>hello</p>`);
    expect(maskSecretsInHtml(`<p>${GL}</p>`)).toBe(`<p>glpat-${M}</p>`);
  });
});
