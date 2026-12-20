// Media v2 · match scoring (PURE — no network, no Supabase; Vitest-covered).
//
// How confident are we that a source candidate IS the entry the user typed?
//   sureMatch     → auto-link          (band 'auto': a rule, not a score)
//   score >= 0.6  → ask the user       (band 'review')
//   < 0.6         → leave unlinked     (band 'none')
//
// Signals, in order of weight:
//   1. Title: best similarity of the query against the candidate's title AND
//      every alt title, over normalised variants (case, punctuation, accents,
//      bracketed tags, a leading "the/a/an", trailing plural "s", and season
//      suffixes), so "Book eating magicians" ≡ "The Book Eating Magician".
//      A query equal to the main part of "Main: Subtitle" counts as a match.
//   2. Type gate: another medium (a light novel for a Manhwa entry) is
//      multiplied down hard; same family, wrong dialect a little.
//   3. Spin-off markers the query doesn't ask for (4-koma, side story, novel…).
//   4. Plausibility: progress beyond a FINISHED work's final chapter count.
//   5. Season mismatch: "Frieren" vs "Frieren Season 2" (either direction).

import { normalizeTitle } from '@/lib/title-match';
import { typeDef } from '@/lib/media-types';
import type { Candidate, TrackerType, TypeFit } from '@/lib/media-sources';

export type MatchBand = 'auto' | 'review' | 'none';
export const AUTO_LINK_MIN = 0.9;
export const REVIEW_MIN = 0.6;

/** The parts of a candidate the scorer reads (so tests can use plain objects). */
export type MatchCandidate = Pick<Candidate,
  'title' | 'alt_titles' | 'medium' | 'format' | 'country' | 'chapters' | 'latest_chapter' | 'year'>
  & { source?: string; source_id?: string; episodes?: number | null };

export interface MatchQuery {
  title: string;
  type: TrackerType;
  /** The user's current chapter/episode, when known. */
  progress?: number | null;
  /** His current season (a show), when known: past season 1, an episode count can't contradict. */
  season?: number | null;
  /** A year hint, when known. */
  year?: number | null;
}

// ---------------------------------------------------------------------------
// Type fit (moved here from media-sources so it stays pure; re-exported there)
// ---------------------------------------------------------------------------

/**
 * Fit of a candidate (by medium/format/country) to the requested tracker type.
 * A type with no known family (media-types UNKNOWN shape) never mismatches.
 */
export function typeFit(c: Pick<Candidate, 'medium' | 'format' | 'country'>, type: TrackerType | string): TypeFit {
  const d = typeDef(type);
  const format = (c.format || '').toLowerCase();
  const fromOrigin = !!c.country && !!d.origin?.includes(c.country.toUpperCase());
  if (d.family === 'comic') {
    if (c.medium !== 'comic') return 'mismatch';
    if (format === d.name.toLowerCase()) return 'exact';
    return fromOrigin ? 'exact' : 'family';
  }
  if (d.family === 'anime') {
    if (c.medium !== 'anime') return 'mismatch';
    return !d.origin || fromOrigin ? 'exact' : 'family';
  }
  if (d.family === 'screen') {
    if (c.medium !== 'screen') return 'mismatch';
    if (d.kind === 'one-shot') return format === 'movie' ? 'exact' : 'family';
    return !d.origin || fromOrigin ? 'exact' : 'family';
  }
  if (d.family === 'novel') {
    if (c.medium !== 'novel') return 'mismatch';
    return !d.origin || fromOrigin ? 'exact' : 'family';
  }
  // 'other' and unknown types: nothing to judge by.
  return 'family';
}

// ---------------------------------------------------------------------------
// Title similarity with variants
// ---------------------------------------------------------------------------

const SEASON_RE = /\b(?:season\s*(\d+)|(\d+)(?:st|nd|rd|th)\s+season|s(\d+)|part\s*(\d+)|cour\s*(\d+))\b/;
const SPINOFF_RE = /\b(novel|light novel|4 ?koma|side stor(?:y|ies)|spin ?off|one ?shot|anthology|pilot|doujinshi|artbook|omake|special)\b/;

/** Season number named in a normalised title, or null. */
export function seasonOf(norm: string): number | null {
  const m = SEASON_RE.exec(norm);
  if (!m) return null;
  const n = Number(m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5]);
  return Number.isFinite(n) ? n : null;
}

const stripSeason = (norm: string) => norm.replace(new RegExp(SEASON_RE.source, 'g'), ' ').replace(/\s+/g, ' ').trim();
const singular = (norm: string) =>
  norm.split(' ').map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)).join(' ');

// Each variant carries a weight: the full title (and its plural/season-stripped
// forms) count 1; the main part of "Main: Subtitle" counts 0.85 — a strong
// REVIEW, never an auto-link on its own. The dry run over the real library
// showed why: "Money Heist" would otherwise auto-link to "Money Heist: Korea -
// Joint Economic Area" (a spin-off), just as "Naruto" to "Naruto: Shippuuden".
// "Frieren" → "Frieren: Beyond Journey's End" lands in review (one tap) instead.
const MAIN_PART_WEIGHT = 0.85;

function variants(raw: string): Array<{ v: string; w: number }> {
  const base = normalizeTitle(raw);
  const out = new Map<string, number>();
  for (const v of [base, singular(base), stripSeason(base), singular(stripSeason(base))]) if (v) out.set(v, 1);
  // "Main: Subtitle" → also the main part alone (normalizeTitle turned ':' into a
  // space, so cut on the raw string).
  const colon = raw.split(/[:：–—]| - /)[0];
  if (colon && colon.length < raw.length) {
    const main = normalizeTitle(colon);
    for (const v of [main, singular(main)]) if (v.length >= 3 && !out.has(v)) out.set(v, MAIN_PART_WEIGHT);
  }
  return [...out.entries()].map(([v, w]) => ({ v, w }));
}

function dice(a: string, b: string): number {
  if (a === b) return 1;
  const grams = (s: string) => {
    const m = new Map<string, number>();
    const c = Array.from(s.replace(/ /g, ''));
    if (c.length === 1) m.set(c[0], 1);
    for (let i = 0; i < c.length - 1; i++) { const g = c[i] + c[i + 1]; m.set(g, (m.get(g) ?? 0) + 1); }
    return m;
  };
  const x = grams(a), y = grams(b);
  let overlap = 0, total = 0;
  for (const n of x.values()) total += n;
  for (const n of y.values()) total += n;
  for (const [g, n] of x) overlap += Math.min(n, y.get(g) ?? 0);
  const d = total ? (2 * overlap) / total : 0;
  // Bigrams are fragile on short titles: "Boruto" vs "Naruto" share r-u-t-o and
  // would score 0.6. Square the score when either side is short.
  const short = Math.min(a.replace(/ /g, '').length, b.replace(/ /g, '').length) < 9;
  return short ? d * d : d;
}

/** Best title similarity of `query` against `titles` (0–1), over normalised variants. */
export function titleScore(query: string, titles: string[]): number {
  const qv = variants(query);
  let best = 0;
  for (const t of titles) {
    if (!t) continue;
    for (const tv of variants(t)) for (const q of qv) best = Math.max(best, dice(q.v, tv.v) * q.w * tv.w);
    if (best === 1) return 1;
  }
  return best;
}

/** Edit distance with a swap of neighbours as one edit (short words only: cheap). */
function wordDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

const COVER_STOP = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'and', 'no', 'wa', 'ga', 'wo', 'on', 'at', 'is', 'from', 'with', 'my', 'me']);

/**
 * Does `titles` hold every significant word of his title, each exactly or a
 * letter or two off ("Sekerei" ~ "Sekirei", "Nagatoro" in "Don't Toy with Me,
 * Miss Nagatoro", "Parasyte" in "Parasyte -the maxim-")? Not a match on its own:
 * it means "worth asking him", never "sure". A one-word title needs 5+ letters.
 */
export function wordsCovered(his: string, titles: string[]): boolean {
  const mine = normalizeTitle(his).split(' ').filter((w) => w && !COVER_STOP.has(w));
  if (!mine.length || (mine.length === 1 && mine[0].length < 5)) return false;
  const slack = (w: string) => (w.length >= 8 ? 2 : w.length >= 5 ? 1 : 0);
  return titles.filter(Boolean).some((t) => {
    const theirs = normalizeTitle(t).split(' ').filter(Boolean);
    return mine.every((w) => theirs.some((x) => x === w || (Math.abs(x.length - w.length) <= slack(w) && wordDistance(w, x) <= slack(w))));
  });
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/** 0–1 confidence that `c` is the work `q` describes. */
export function scoreCandidate(q: MatchQuery, c: MatchCandidate): number {
  const titles = [c.title, ...(c.alt_titles || [])].filter(Boolean);
  let s = titleScore(q.title, titles);

  const fit = typeFit(c, q.type);
  if (fit === 'mismatch') s *= 0.3;
  else if (fit === 'family') s *= 0.9;

  // Markers can sit in brackets ("(Side Story)", "(Season 2)") that
  // normalizeTitle drops, so detect them on a looser form that keeps them.
  const loose = (t: string) => (t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const qNorm = loose(q.title);
  const allNorm = titles.map(loose);
  // Spin-offs (and the novel of a comic) when the query doesn't ask for one.
  if (!SPINOFF_RE.test(qNorm) && SPINOFF_RE.test(loose(c.title))) s *= 0.8;
  // A special, OVA, film or music video of a show ranks under the show itself unless he named one.
  if (sideFormat(c) && !SIDE_WORDS.test(qNorm)) s *= 0.85;

  // Season mismatch: a named season on one side only, or different numbers.
  const qs = seasonOf(qNorm);
  const cs = allNorm.map(seasonOf).find((n) => n != null) ?? null;
  if ((qs ?? 1) !== (cs ?? 1)) s *= 0.8;

  // Plausibility: can't have read past a finished work's last chapter.
  const p = q.progress ?? null;
  if (p != null && c.chapters != null && p > c.chapters + 2) s *= 0.7;
  if (p != null && c.chapters == null && c.latest_chapter != null && p > c.latest_chapter + 10) s *= 0.85;

  if (q.year != null && c.year != null && Math.abs(q.year - c.year) > 3) s *= 0.9;

  return Math.max(0, Math.min(1, Math.round(s * 1000) / 1000));
}

/**
 * Same work listed by two different sources: different source, near-identical
 * title (either way, over alt titles), same medium, and years within 1 (when
 * both known). Two same-titled entries on ONE source are different works
 * ("Suits" US vs "Suits" KR on TVmaze) and stay rivals.
 */
export function sameWork(a: MatchCandidate, b: MatchCandidate): boolean {
  if (!a.source || !b.source || a.source === b.source) return false;
  if (a.medium !== b.medium) return false;
  if (a.year != null && b.year != null && Math.abs(a.year - b.year) > 1) return false;
  const aTitles = [a.title, ...(a.alt_titles || [])];
  const bTitles = [b.title, ...(b.alt_titles || [])];
  return Math.max(...aTitles.map((t) => titleScore(t, bTitles))) >= 0.95;
}

// ---------------------------------------------------------------------------
// Sure: the only way to band 'auto' (his rules, 2026-12-20; .planning/media-perfect.md 1b)
// ---------------------------------------------------------------------------
// A rule, not a score: "fuzzy on the correct name". The score still ranks and
// still decides review vs none; only sureMatch says a title links by itself.

/** An anime entry that isn't the show: special, OVA, film, music video. */
const SIDE_FORMATS = new Set(['special', 'ova', 'movie', 'music']);
const SIDE_WORDS = /\b(specials?|ova|oad|movie|film|music)\b/;
const sideFormat = (c: Pick<MatchCandidate, 'medium' | 'format'>) => c.medium === 'anime' && SIDE_FORMATS.has((c.format || '').toLowerCase());

/** An alias that names nothing on its own: under 4 letters, or an acronym ("SL", "OPM", "KnY", "FMAB"). */
const weakAlias = (raw: string) => {
  const compact = normalizeTitle(raw).replace(/ /g, '');
  if (compact.length < 4) return true;
  const bare = raw.trim();
  return !/\s/.test(bare) && bare.length <= 6 && (bare.match(/\p{Lu}/gu)?.length ?? 0) >= 2;
};

/**
 * The same name, typo-tolerant on the WHOLE name only: equal after normalising
 * (case, accents, punctuation, brackets, a leading article, spacing), or the
 * same words (two or more) in the same order with the same digits, each word equal
 * or a letter off (1 for 5–7 letters, 2 for 8+, none under 5), at most 2 edits in
 * all. Never a prefix, a shared word, or an added / dropped word.
 */
export function sameName(his: string, theirs: string): boolean {
  const a = normalizeTitle(his), b = normalizeTitle(theirs);
  if (!a || !b) return false;
  if (a === b || a.replace(/ /g, '') === b.replace(/ /g, '')) return true;
  const aw = a.split(' '), bw = b.split(' ');
  // A one-word name gets no typo: "Glepnir" may be Gleipnir, "Monster" is not "Monsters". He's asked.
  if (aw.length !== bw.length || aw.length < 2) return false;
  const digits = (x: string) => (x.match(/\d+/g) ?? []).join(' ');
  if (digits(a) !== digits(b)) return false;
  let edits = 0;
  for (let i = 0; i < aw.length; i++) {
    if (aw[i] === bw[i]) continue;
    const w = aw[i];
    const slack = w.length >= 8 ? 2 : w.length >= 5 ? 1 : 0;
    if (!slack || Math.abs(w.length - bw[i].length) > slack) return false;
    const d = wordDistance(w, bw[i]);
    if (d > slack) return false;
    edits += d;
  }
  return edits <= 2;
}

export type NotSure = 'name' | 'kind' | 'progress' | 'year' | 'country' | 'rival';

/** Rules 1–3 for one candidate: null = it passes, else the first rule it fails. */
function sureAlone(q: MatchQuery, c: MatchCandidate): Exclude<NotSure, 'rival'> | null {
  // 1. Same name: the title, or an alias that names something.
  const names = [c.title, ...(c.alt_titles || []).filter((t) => t && !weakAlias(t))];
  if (!names.some((t) => t && sameName(q.title, t))) return 'name';
  // 2. Same kind: medium; a film is a film and a series a series; a show is not its special.
  const d = typeDef(q.type);
  const fmt = (c.format || '').toLowerCase();
  const asked = (q.title || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ');
  if (typeFit(c, q.type) === 'mismatch') return 'kind';
  if (d.family === 'screen' && (d.kind === 'one-shot') !== (fmt === 'movie')) return 'kind';
  if (sideFormat(c) && !SIDE_WORDS.test(asked)) return 'kind';
  if (d.family === 'comic' && fmt === 'one-shot' && !/\bone ?shot\b/.test(asked)) return 'kind';
  // 3. Nothing contradicts: his progress within a known count (a show's episodes only in season 1),
  //    his year within 1, a category's countries.
  const p = q.progress ?? null;
  if (p != null && p > 0) {
    const count = c.medium === 'comic' || c.medium === 'novel'
      ? c.chapters ?? c.latest_chapter ?? null
      : (q.season ?? 1) <= 1 ? c.episodes ?? null : null;
    if (count != null && p > count) return 'progress';
  }
  if (q.year != null && c.year != null && Math.abs(q.year - c.year) > 1) return 'year';
  const origin = (d.origin ?? []).map((o) => o.toUpperCase());
  if (origin.length && c.country && !origin.includes(c.country.toUpperCase())) return 'country';
  return null;
}

const sameEntry = (a: MatchCandidate, b: MatchCandidate) =>
  a === b || (!!a.source && a.source === b.source && !!a.source_id && a.source_id === b.source_id);

/**
 * Is `c` SURELY the work he means? Rules 1–3 hold for it, and (4) no DIFFERENT
 * work among `all` (`sameWork` false) also passes them: "Suits" (US) and "Suits"
 * (KR) are a question, never a guess.
 */
export function sureMatch(q: MatchQuery, c: MatchCandidate, all: readonly MatchCandidate[] = []): { sure: boolean; why: NotSure | null } {
  const why = sureAlone(q, c);
  if (why) return { sure: false, why };
  const rival = all.some((x) => !sameEntry(x, c) && !sameWork(c, x) && sureAlone(q, x) === null);
  return rival ? { sure: false, why: 'rival' } : { sure: true, why: null };
}

export function matchBand(score: number): MatchBand {
  return score >= AUTO_LINK_MIN ? 'auto' : score >= REVIEW_MIN ? 'review' : 'none';
}

/** Candidates scored and sorted best-first (stable for ties). */
export function rankCandidates<C extends MatchCandidate>(q: MatchQuery, candidates: C[]): Array<C & { match: number }> {
  return candidates
    .map((c, i) => ({ c: { ...c, match: scoreCandidate(q, c) }, i }))
    .sort((a, b) => b.c.match - a.c.match || a.i - b.i)
    .map((x) => x.c);
}

/**
 * The linker's decision for one entry: 'auto' only for a SURE match (sureMatch:
 * the same name, kind, nothing contradicting, no rival work), which then leads
 * the ranking; otherwise 'review' from a score of 0.6 (a high score that isn't
 * sure is a question), else 'none'.
 */
export function pickLink<C extends MatchCandidate>(
  q: MatchQuery,
  candidates: C[],
): { band: MatchBand; best: (C & { match: number }) | null; ranked: Array<C & { match: number }> } {
  const scored = rankCandidates(q, candidates);
  if (!scored.length) return { band: 'none', best: null, ranked: scored };
  const sure = scored.find((c) => sureMatch(q, c, scored).sure);
  if (sure) {
    const ranked = [sure, ...scored.filter((c) => c !== sure)];
    return { band: 'auto', best: sure, ranked };
  }
  const best = scored[0];
  return { band: best.match >= REVIEW_MIN ? 'review' : 'none', best, ranked: scored };
}

// ---------------------------------------------------------------------------
// "In library": is a search candidate already tracked? (Browse dedup)
// ---------------------------------------------------------------------------
// By source id first. Until Phase 2 links the library, most rows are unlinked,
// so those also match on normalised title + type. Exact keys only (the title
// and its singular): no season-stripped or "Main: Subtitle" variants, which
// are near-misses; "Frieren" must not open the "Frieren Season 2" entry.

export interface LibraryRow {
  id: number;
  title: string;
  type: string;
  source?: string | null;
  source_id?: string | null;
  link_status?: string | null;
}

export interface LibraryLookup {
  byLink: Map<string, number>;
  byTitle: Map<string, number>;
}

const libraryKeys = (raw: string) => {
  const base = normalizeTitle(raw);
  return base ? [...new Set([base, singular(base)])] : [];
};

export function buildLibraryLookup(rows: LibraryRow[]): LibraryLookup {
  const byLink = new Map<string, number>();
  const byTitle = new Map<string, number>();
  for (const r of rows) {
    if (r.source && r.source_id) byLink.set(`${r.source}:${r.source_id}`, r.id);
    // A linked row is that source entry and nothing else: matched by id only.
    if (r.link_status === 'linked' && r.source) continue;
    for (const k of libraryKeys(r.title)) {
      const key = `${r.type}::${k}`;
      if (!byTitle.has(key)) byTitle.set(key, r.id);
    }
  }
  return { byLink, byTitle };
}

/** The tracker id already holding `c` (as `type`), or undefined. */
export function findInLibrary(
  lookup: LibraryLookup,
  c: Pick<Candidate, 'source' | 'source_id' | 'title' | 'alt_titles'>,
  type: TrackerType,
): number | undefined {
  const linked = lookup.byLink.get(`${c.source}:${c.source_id}`);
  if (linked !== undefined) return linked;
  for (const t of [c.title, ...(c.alt_titles ?? [])]) {
    for (const k of libraryKeys(t)) {
      const id = lookup.byTitle.get(`${type}::${k}`);
      if (id !== undefined) return id;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// A show row → the part his title should link to (Link your library, anime)
// ---------------------------------------------------------------------------

interface PartLike { key?: string; source: string; source_id: string; title: string; format: string | null; cover: string | null }
const SEASON_FORMATS = new Set(['TV', 'TV SHORT']);

/**
 * A show row (find, with its parts) proposed for his title: linked to the part
 * that matches HIS season (the S-th TV part; the last one when he's past what's
 * listed), keeping the show's name for matching and its structure link. A row
 * with no AniList parts is returned as it is (pure).
 */
export function showToPart<C extends { source: string; source_id: string; cover: string | null; parts?: PartLike[] }>(c: C, season: number | null): C & { part_key?: string; part_title?: string } {
  const tv = (c.parts ?? []).filter((p) => p.source === 'anilist' && SEASON_FORMATS.has((p.format ?? '').toUpperCase().replace(/_/g, ' ')));
  if (!tv.length) return c;
  const p = tv[Math.min(Math.max(1, season ?? 1), tv.length) - 1];
  return {
    ...c,
    source: 'anilist',
    source_id: p.source_id,
    cover: p.cover ?? c.cover,
    part_key: p.key ?? `anilist:${p.source_id}`,
    part_title: p.title,
  };
}
