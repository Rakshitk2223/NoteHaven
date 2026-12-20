import { describe, expect, it } from 'vitest';
import { pairScore, titleScore } from '@/lib/link-suspect';
import { normalizeTitle } from '@/lib/title-match';

// The scorer before the speed-up, verbatim: the fast one must give the same numbers.
const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'and', 'no', 'wa', 'ga', 'wo', 'on', 'at', 'season', 'part']);
function refEd(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m || !n) return Math.max(m, n);
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}
const refWords = (s: string) => new Set(s.split(' ').filter((w) => w && !STOP.has(w)));
function refPair(a: string, b: string): number {
  if (!a || !b) return 0;
  const ed = 1 - refEd(a, b) / Math.max(a.length, b.length);
  const A = refWords(a), B = refWords(b);
  const inter = [...A].filter((w) => B.has(w)).length;
  const jac = A.size && B.size ? inter / new Set([...A, ...B]).size : 0;
  const contains = (a.length >= 4 && b.includes(a)) || (b.length >= 4 && a.includes(b)) ? 0.9 : 0;
  return Math.max(ed, jac, contains);
}
function refTitle(title: string | null, meta: { title: string | null; alt_titles?: string[] | null }): number | null {
  const mine = normalizeTitle(title);
  const theirs = [meta.title, ...(meta.alt_titles ?? [])].map(normalizeTitle).filter(Boolean);
  if (!mine || !theirs.length) return null;
  return Math.max(...theirs.map((t) => refPair(mine, t)));
}

let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const VOCAB = ['the', 'sword', 'god', 'return', 'of', 'mount', 'hua', 'sect', 'level', 'up', 'solo', 'max', 'newbie', 'tower', 'my', 'season', 'part', 'é', '劍', '神', 'a', 'no', 'reincarnation', 's2', '2nd', 'x'];
const phrase = () => Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => VOCAB[Math.floor(rnd() * VOCAB.length)]).join(rnd() < 0.2 ? '-' : ' ');

describe('fast link scorer matches the original exactly', () => {
  it('pairScore on 4000 random pairs', () => {
    for (let k = 0; k < 4000; k++) {
      const a = normalizeTitle(phrase()), b = normalizeTitle(rnd() < 0.15 ? a : phrase());
      expect(pairScore(a, b)).toBe(refPair(a, b));
    }
  });
  it('titleScore on 1500 random titles with up to 12 names', () => {
    for (let k = 0; k < 1500; k++) {
      const title = rnd() < 0.05 ? '' : phrase();
      const alts = Array.from({ length: Math.floor(rnd() * 12) }, () => (rnd() < 0.1 ? title : phrase()));
      const meta = { title: rnd() < 0.1 ? null : phrase(), alt_titles: rnd() < 0.1 ? null : alts };
      expect(titleScore(title, meta)).toBe(refTitle(title, meta));
    }
  });
});
