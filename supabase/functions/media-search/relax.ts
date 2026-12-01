// The relaxed second search: for a title typed from memory ("a letter or a
// word off"), where the source's own search returns NOTHING for the exact text.
// Pure: no network, no Deno APIs, so Vitest covers it directly.
//
// It never replaces a real answer: it runs only when the first pass found
// nothing, and what it finds is marked a close match, never presented as exact.

/** Lower-case, Unicode-normalised, punctuation to single spaces. */
export const relaxNorm = (s: unknown): string =>
  String(s ?? '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Edit distance (Levenshtein), two rows of memory. */
export function editDistance(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m || !n) return Math.max(m, n);
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** 1 = identical, 0 = nothing alike (by edit distance over the longer length). */
export const similarity = (a: string, b: string): number => 1 - editDistance(a, b) / Math.max(a.length, b.length, 1);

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
 * Shorter ways to ask for the same title, most specific first, never the
 * original text itself, at most `max`:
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
  add(q.split(/\s*(?::|\s-\s|–|—)\s*/)[0]);
  const words = relaxNorm(q).split(' ').filter(Boolean);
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
