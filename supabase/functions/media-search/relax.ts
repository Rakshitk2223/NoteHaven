// The relaxed second search: for a title typed from memory ("a letter or a
// word off"), where the source's own search returns NOTHING for the exact text.
// Pure: no network, no Deno APIs, so Vitest covers it directly.
//
// It never replaces a real answer: it runs only when the first pass found
// nothing, and what it finds is marked a close match, never presented as exact.

/** Lower-case, Unicode-normalised, punctuation to single spaces. */
export const relaxNorm = (s: unknown): string =>
  String(s ?? '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Edit distance where two swapped neighbours count as ONE edit ("peice" →
 * "piece"), the commonest typo (optimal string alignment).
 */
export function editDistance(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m || !n) return Math.max(m, n);
  let prev2: number[] = [];
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
    }
    prev2 = prev;
    prev = cur;
  }
  return prev[n];
}

/** A letter typed twice, or once where the title doubles it ("naaruto", "haikyuu"): one letter. */
export const squash = (s: string): string => s.replace(/(\p{L})\1+/gu, '$1');

/**
 * 1 = identical, 0 = nothing alike (edit distance over the longer length), the
 * better of the text as typed and with doubled letters squashed.
 */
export const similarity = (a: string, b: string): number => {
  const raw = (x: string, y: string) => 1 - editDistance(x, y) / Math.max(x.length, y.length, 1);
  return Math.max(raw(a, b), raw(squash(a), squash(b)));
};

/** Words too common to carry a title on their own. */
const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'and', 'no', 'wa', 'ga', 'wo', 'on', 'at']);

/** At or above this, two titles are "the same title, typed a little differently". */
export const CLOSE_SIMILARITY = 0.8;

/**
 * Is `title` (or one of `others`) a close match for what he typed? Either
 * nearly the same text (≥ 0.8 similarity), or it contains every word he typed
 * (at least two words, so one common word never matches everything).
 */
export function isCloseMatch(typed: string, title: string, others: string[] = []): boolean {
  const want = relaxNorm(typed);
  if (!want) return false;
  const words = want.split(' ').filter(Boolean);
  return [title, ...others].map(relaxNorm).filter(Boolean).some((t) =>
    similarity(want, t) >= CLOSE_SIMILARITY || (words.length >= 2 && words.every((w) => t.split(' ').includes(w))));
}

/**
 * Other ways to ask for the same title, most specific first, never the
 * original text itself, at most `max`:
 *   0. a one- or two-word title with doubled letters squashed ("naaruto" → "naruto");
 *   0b. one word of 5+ letters: the word minus its last letter ("haiku" →
 *      "haik"), since a source's prefix search then reaches "haikyuu";
 *   1. the part before a subtitle (': ', ' - ');
 *   2. his text with ONE significant word left out, for each such word (a
 *      typo anywhere — first, middle or last word — leaves at least one
 *      variant without it), when the title has 3–6 words;
 *   3. without a leading article, the first three and first two significant
 *      words, and the text minus its last word.
 */
export function queryVariants(q: string, max = 4): string[] {
  const out: string[] = [];
  const add = (v: string) => {
    const t = v.trim();
    if (t && relaxNorm(t) !== relaxNorm(q) && relaxNorm(t).length >= 3 && !out.some((o) => relaxNorm(o) === relaxNorm(t))) out.push(t);
  };
  const words = relaxNorm(q).split(' ').filter(Boolean);
  if (words.length <= 2) add(squash(relaxNorm(q)));
  if (words.length === 1 && words[0].length >= 5) add(words[0].slice(0, -1));
  add(q.split(/\s*(?::|\s-\s|–|—)\s*/)[0]);
  if (words.length >= 3 && words.length <= 6) {
    // Leave out one significant word at a time; a stop word is never the one
    // left out, and what remains must still hold two significant words.
    words.forEach((w, i) => {
      if (STOP.has(w)) return;
      const rest = words.filter((_, j) => j !== i);
      if (rest.filter((x) => !STOP.has(x)).length >= 2) add(rest.join(' '));
    });
  }
  add(q.replace(/^(the|a|an)\s+/i, ''));
  const sig = words.filter((w) => !STOP.has(w));
  if (sig.length > 3) add(sig.slice(0, 3).join(' '));
  if (sig.length > 2) add(sig.slice(0, 2).join(' '));
  if (words.length >= 2) add(words.slice(0, -1).join(' '));
  return out.slice(0, max);
}
