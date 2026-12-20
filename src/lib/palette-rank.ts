// Ranking for the ⌘K palette. Pure: no Supabase, no DOM.
//
// cmdk's built-in fuzzy filter matched any scattered letters, so "solo" offered
// Work and Recipes. Here a title match always beats a keyword match, exact and
// prefix beat substring, and a loose subsequence only counts when it's compact
// and on the title. Anything weaker is dropped, not shown at the bottom.

export interface Rankable {
  title: string;
  /** Extra words that may match (page synonyms, project name, a command's text). */
  keywords?: string;
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim();
const words = (s: string) => s.split(/[^a-z0-9]+/).filter(Boolean);

/** A compact subsequence: every query letter in order, within the query's length + 2 ("ldgr" → Ledger, not "tail" → Tax filing). */
function compactSubsequence(q: string, text: string): boolean {
  if (q.length < 3) return false;
  for (let start = text.indexOf(q[0]); start !== -1; start = text.indexOf(q[0], start + 1)) {
    let i = 1;
    let j = start + 1;
    while (i < q.length && j < text.length && j - start < q.length + 2) {
      if (text[j] === q[i]) i++;
      j++;
    }
    if (i === q.length) return true;
  }
  return false;
}

/** Score one item against the query; null means "don't show it". Higher is better. */
export function scoreItem(query: string, item: Rankable): number | null {
  const q = norm(query);
  if (!q) return 0;
  const title = norm(item.title);
  const titleWords = words(title);
  const kw = norm(item.keywords ?? '');
  const kwWords = words(kw);
  const qWords = words(q);

  if (title === q) return 1000;
  if (title.startsWith(q)) return 900 - Math.min(title.length - q.length, 99);
  // Every query word starts a title word ("dev api" → "run backend dev:api").
  if (qWords.length > 0 && qWords.every(w => titleWords.some(t => t.startsWith(w)))) return 700;
  if (q.length >= 2 && title.includes(q)) return 500;
  // Project + title ("indemom logs" → "logs - backend" in Indemom): each word starts a title word or a keyword,
  // and at least one is on the title.
  if (qWords.length > 1 && qWords.some(w => titleWords.some(t => t.startsWith(w)))
    && qWords.every(w => titleWords.some(t => t.startsWith(w)) || kwWords.some(k => k.startsWith(w)))) return 400;
  if (qWords.length > 0 && qWords.every(w => kwWords.some(k => k.startsWith(w)))) return 300;
  if (q.length >= 3 && kw.includes(q)) return 200;
  if (compactSubsequence(q, title)) return 100;
  return null;
}

/** Filter and sort; ties keep their input order (callers pass recency order). */
export function rankItems<T extends Rankable>(query: string, items: T[], limit = Infinity): T[] {
  const scored: { item: T; score: number; index: number }[] = [];
  items.forEach((item, index) => {
    const score = scoreItem(query, item);
    if (score !== null) scored.push({ item, score, index });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, limit).map(s => s.item);
}
