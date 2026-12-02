// Typo-tolerant matching for the wall's own search (PURE: no Supabase).
//
// The wall filters his titles by "contains". When NOTHING contains what he
// typed, closeTitleMatches offers the titles he probably meant: every word he
// typed must be within a small edit distance of a word of the title (1, or 2
// for words of 8+ letters; a swapped pair of letters counts as one), ignoring
// case, accents, punctuation and spaces. A typed word may also match the start
// of a longer word (he's still typing) or two title words run together.
// Ranked by total distance, then by how much of the title he covered, then by
// shorter title; at most 20.

export const FUZZY_MAX_RESULTS = 20;

export interface FuzzyMatch {
  /** Index into the titles passed in. */
  index: number;
  title: string;
  /** Total edits across his words (0 = only spacing / punctuation differed). */
  distance: number;
}

/** Lower-case, accents off, every run of non-letters/digits → one space. */
export function fuzzyNorm(s: string | null | undefined): string {
  return (s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Allowed edits for a typed word: 1, or 2 from 8 letters up. */
export const allowedEdits = (word: string): number => (word.length >= 8 ? 2 : 1);

/**
 * Edit distance where a swapped adjacent pair counts as one edit (optimal
 * string alignment). Returns max + 1 as soon as it can't stay within `max`.
 */
export function osaDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  if (a === b) return 0;
  const m = a.length, n = b.length;
  let prev2: number[] = [];
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[n];
}

/** The pieces of a title a typed word can match: each word, and each adjacent pair run together. */
function units(words: string[]): string[] {
  const out = [...words];
  for (let i = 0; i + 1 < words.length; i++) out.push(words[i] + words[i + 1]);
  return out;
}

/** Best distance of one typed word against a title's pieces (whole, or the start of a longer piece). */
function wordDistance(typed: string, pieces: string[]): number {
  const max = allowedEdits(typed);
  let best = max + 1;
  for (const p of pieces) {
    best = Math.min(best, osaDistance(typed, p, max));
    if (best === 0) return 0;
    // Still typing: compare with the start of a longer piece (± one letter for a missing / extra one).
    if (p.length > typed.length) {
      for (const len of [typed.length - 1, typed.length, typed.length + 1]) {
        if (len >= 3 && len < p.length) best = Math.min(best, osaDistance(typed, p.slice(0, len), max));
      }
    }
  }
  return best;
}

/**
 * The titles he probably meant, best first, at most 20. Without `exclude`:
 * ONLY when no title contains what he typed (ignoring case, punctuation and
 * spaces), since the plain filter already has his answer. With `exclude` (the
 * indexes the plain search already found, a FEW of them): the close matches
 * among the rest, so one accidental hit doesn't hide the title he meant.
 */
export function closeTitleMatches(query: string, titles: readonly string[], exclude?: ReadonlySet<number>, max = FUZZY_MAX_RESULTS): FuzzyMatch[] {
  const q = fuzzyNorm(query);
  if (!q) return [];
  const qCompact = q.replace(/ /g, '');
  const qWords = q.split(' ');
  const norm = titles.map((t, i) => (exclude?.has(i) ? '' : fuzzyNorm(t)));
  if (!exclude && norm.some((t) => t.includes(q) || t.replace(/ /g, '').includes(qCompact))) return [];

  const out: Array<FuzzyMatch & { cover: number; len: number }> = [];
  norm.forEach((t, index) => {
    if (!t) return;
    const words = t.split(' ');
    const pieces = units(words);
    let distance = 0;
    for (const w of qWords) {
      const d = wordDistance(w, pieces);
      if (d > allowedEdits(w)) return;
      distance += d;
    }
    out.push({ index, title: titles[index], distance, cover: qWords.length / words.length, len: t.length });
  });
  out.sort((a, b) => a.distance - b.distance || b.cover - a.cover || a.len - b.len || a.index - b.index);
  return out.slice(0, max).map(({ index, title, distance }) => ({ index, title, distance }));
}
