// Is a linked title probably linked to the WRONG work? (PURE: no Supabase.)
//
// The rule measured on his library (2026-12-01): title similarity alone almost
// never catches a wrong link, because the wrong work usually shares his title
// (a same-name work from another country or format). The signals:
//   title   his title scores < 0.5 against every name the source has for it
//   medium  the source is another kind of work: a comic / novel / video
//           mismatch with his category, or a one-shot he's past chapter 1 of
//   alias   a name collision OUTSIDE comics: his title matches only one of the
//           source's ALTERNATIVE names (its main name is another work's), and
//           the source's country or format contradicts his category
//   origin  outside comics only: the source's country isn't one of his
//           category's countries, or its format names a category that
//           contradicts his. NOT raised when the source's main name is his
//           title (≥ 0.9). His own categories are judged as the built-in they
//           behave like (edgeTypeOf), so a custom name alone never contradicts.
// Inside the comic family a country is NEVER a signal (owner's ruling,
// 2026-12-02): he files Manhwa / Manhua / Manga loosely, and the source's main
// name there is usually a romanization, so his English title matching only an
// alternative name is normal, not a collision.
//   ahead   he has logged ≥ 10 chapters past the source's latest
//   new30   the source's latest is ≥ 30 chapters past him while he's Reading
// SUSPECT = title, medium or alias alone, OR any two of origin / ahead / new30.
// One soft signal alone is not proof (a big "new" count is often honest
// backlog). Never relink from this: it fills a review sheet, and "New for you"
// ignores suspects until he confirms.

import { normalizeTitle } from '@/lib/title-match';
import { BUILTIN_TYPES, edgeTypeOf, findType, typeDef, type MediaTypeDef } from '@/lib/media-types';

export type SuspectSignal = 'title' | 'medium' | 'alias' | 'origin' | 'ahead' | 'new30';

export interface SuspectRow {
  type: string | null;
  status?: string | null;
  link_status?: string | null;
  title: string | null;
  current_chapter?: number | null;
  last_known_latest_chapter?: number | null;
}

export interface SuspectMeta {
  title: string | null;
  alt_titles?: string[] | null;
  country?: string | null;
  format?: string | null;
  medium?: string | null;
  latest_chapter?: number | null;
}

export interface LinkSuspect {
  suspect: boolean;
  signals: SuspectSignal[];
  /** Best score of his title against the source's names, 0..1; null when there's nothing to compare. */
  titleScore: number | null;
}

export const SUSPECT_TITLE_BELOW = 0.5;
/** His title against the source's MAIN name at or above this: the same work. */
export const SAME_NAME_AT = 0.9;
export const SUSPECT_AHEAD = 10;
export const SUSPECT_NEW = 30;

const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'and', 'no', 'wa', 'ga', 'wo', 'on', 'at', 'season', 'part']);

// Two reusable rows for editDistance: it runs for every linked title × every name its source has on each
// Media open (hundreds × dozens), and fresh arrays per row made it the wall's biggest first-render cost.
let edPrev = new Uint32Array(64);
let edCur = new Uint32Array(64);

function editDistance(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m || !n) return Math.max(m, n);
  if (edPrev.length < n + 1) { edPrev = new Uint32Array(n + 1); edCur = new Uint32Array(n + 1); }
  let prev = edPrev, cur = edCur;
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const del = prev[j] + 1, ins = cur[j - 1] + 1, sub = prev[j - 1] + (ca === b.charCodeAt(j - 1) ? 0 : 1);
      cur[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
    }
    const t = prev; prev = cur; cur = t;
  }
  return prev[n];
}

const words = (s: string) => new Set(s.split(' ').filter((w) => w && !STOP.has(w)));

/** The word-overlap and containment parts of pairScore (no edit distance). */
function cheapScore(a: string, b: string): number {
  const A = words(a), B = words(b);
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  const jac = A.size && B.size ? inter / (A.size + B.size - inter) : 0;
  const contains = (a.length >= 4 && b.includes(a)) || (b.length >= 4 && a.includes(b)) ? 0.9 : 0;
  return Math.max(jac, contains);
}

/**
 * pairScore(a, b) when it could be above `floor`; otherwise some value ≤ floor (pure). The edit
 * distance is skipped when even its best case (1 − length gap / longer length) can't beat what's known.
 */
function pairScoreAbove(a: string, b: string, floor: number): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const cheap = cheapScore(a, b);
  const best = Math.max(floor, cheap);
  const longer = Math.max(a.length, b.length);
  if (1 - Math.abs(a.length - b.length) / longer <= best) return cheap;
  return Math.max(1 - editDistance(a, b) / longer, cheap);
}

/** max(1 − edit distance / longer length, word Jaccard without stop words, 0.9 when one contains the other at ≥ 4 chars). */
export function pairScore(a: string, b: string): number {
  return pairScoreAbove(a, b, -1);
}

// normalizeTitle runs a Unicode regex; the same source names come back on every open.
const normCache = new Map<string, string>();
function norm(s: string | null | undefined): string {
  if (!s) return '';
  let v = normCache.get(s);
  if (v === undefined) {
    if (normCache.size > 20_000) normCache.clear(); // shortcut: a flat cap, not LRU; fine while his sources hold < 20k names
    v = normalizeTitle(s);
    normCache.set(s, v);
  }
  return v;
}

/** The best pairScore of `mine` against normalised names (pure; exact and order-independent). */
function bestScore(mine: string, theirs: string[]): number {
  let best = -1;
  for (const t of theirs) if (t === mine) return 1;
  for (const t of theirs) { best = Math.max(best, pairScoreAbove(mine, t, best)); if (best >= 1) break; }
  return best;
}

/** His title against every name the source has (main + alternatives), normalised; null if either side is empty. */
export function titleScore(title: string | null | undefined, meta: Pick<SuspectMeta, 'title' | 'alt_titles'>): number | null {
  const mine = norm(title);
  const theirs = [meta.title, ...(meta.alt_titles ?? [])].map(norm).filter(Boolean);
  if (!mine || !theirs.length) return null;
  return bestScore(mine, theirs);
}

/** His title against the source's main name only; null if either is empty. */
export function mainScore(title: string | null | undefined, meta: Pick<SuspectMeta, 'title'>): number | null {
  const mine = norm(title), theirs = norm(meta.title);
  return mine && theirs ? pairScore(mine, theirs) : null;
}

/** What kind of work a family or source medium is: read (comic), novel, or video (anime and screen: TMDB files anime as TV). */
const KIND: Record<string, 'read' | 'novel' | 'video'> = { comic: 'read', novel: 'novel', anime: 'video', screen: 'video' };

/**
 * The source is another KIND of work than his category: a novel or a show on
 * his comic, a comic on his anime… Or a one-shot when he's past chapter 1.
 * A category of family 'other' (or none) never contradicts.
 */
/**
 * What kind of work the source row is: its medium, else its format. Rows stored
 * before the edge wrote `medium` (or by an older path) carry only a format
 * ("Manga", "TV", "Novel"), and those must still count (an Anime linked to a
 * "Japan · Manga" row is another kind of work).
 */
export function sourceKind(meta: Pick<SuspectMeta, 'format' | 'medium'>): 'read' | 'novel' | 'video' | undefined {
  const byMedium = meta.medium ? KIND[meta.medium.toLowerCase()] : undefined;
  if (byMedium) return byMedium;
  const f = (meta.format ?? '').trim();
  if (!f) return undefined;
  if (/novel/i.test(f)) return 'novel';
  const named = findType(f);
  if (named?.family && KIND[named.family]) return KIND[named.family];
  if (/^(one[- ]?shot|doujinshi|webtoon|comic)$/i.test(f)) return 'read';
  if (/^(tv|tv[ _]short|ona|ova|special|movie|music|film)$/i.test(f)) return 'video';
  return undefined;
}

export function mediumMismatch(type: string | null | undefined, meta: Pick<SuspectMeta, 'format' | 'medium'>, chapter?: number | null): boolean {
  const def = typeDef(type);
  const mine = def.family ? KIND[def.family] : undefined;
  const theirs = sourceKind(meta);
  if (mine && theirs && mine !== theirs) return true;
  return def.kind === 'chapters' && /^one[- ]?shot$/i.test(meta.format ?? '') && (chapter ?? 0) >= 2;
}

/** His category as the origin rule sees it: one of his own categories counts as the built-in it behaves like. */
function judgedDef(type: string | null | undefined): MediaTypeDef {
  const def = typeDef(type);
  if (BUILTIN_TYPES.some((b) => b.name.toLowerCase() === def.name.toLowerCase())) return def;
  if (def.family !== 'comic' && def.family !== 'anime' && def.family !== 'screen') return def;
  const edge = edgeTypeOf(type);
  return BUILTIN_TYPES.find((b) => b.name.toLowerCase() === edge) ?? def;
}

/**
 * The source's country or format contradicts his category: its country isn't
 * one of the category's countries (when the category names any), or its
 * format is the name of another category of the same family whose countries
 * don't overlap his (a "Manhwa" format on his Manhua). Another kind of work
 * altogether is mediumMismatch, not this.
 */
export function originMismatch(type: string | null | undefined, meta: Pick<SuspectMeta, 'country' | 'format' | 'medium'>): boolean {
  const def = judgedDef(type);
  // Comics: Manhwa / Manhua / Manga are filed loosely; a country or comic format says nothing.
  if (def.family === 'comic') return false;
  const country = (meta.country ?? '').toUpperCase();
  if (def.origin?.length && country && !def.origin.includes(country)) return true;
  const named = findType(meta.format);
  if (named && def.family && named.family === def.family && named.name !== def.name
    && def.origin?.length && named.origin?.length && !named.origin.some((c) => def.origin!.includes(c))) return true;
  return false;
}

/** Strongest first, for the reason line: another kind of work explains a different name, so it leads. */
const SIGNAL_ORDER: readonly string[] = ['medium', 'alias', 'title', 'origin', 'ahead', 'new30'];
export function orderSignals<T extends string>(signals: ReadonlyArray<T>): T[] {
  const rank = (s: string) => { const i = SIGNAL_ORDER.indexOf(s); return i < 0 ? SIGNAL_ORDER.length : i; };
  return [...signals].sort((a, b) => rank(a) - rank(b));
}

/** Is this linked title probably linked to the wrong work? An unlinked row never is. */
export function linkSuspect(row: SuspectRow, meta: SuspectMeta | null | undefined): LinkSuspect {
  if (row.link_status !== 'linked' || !meta) return { suspect: false, signals: [], titleScore: null };
  const score = titleScore(row.title, meta);
  const main = mainScore(row.title, meta);
  const signals: SuspectSignal[] = [];
  if (score !== null && score < SUSPECT_TITLE_BELOW) signals.push('title');
  if (mediumMismatch(row.type, meta, row.current_chapter)) signals.push('medium');
  // His title is the source's own main name: the right work, only filed differently.
  if (originMismatch(row.type, meta) && (main === null || main < SAME_NAME_AT)) {
    // Matched only through an alternative name, and made elsewhere: another work that shares his title.
    if (score !== null && score >= SAME_NAME_AT && main !== null && main < SUSPECT_TITLE_BELOW) signals.push('alias');
    else signals.push('origin');
  }
  const latest = row.last_known_latest_chapter ?? meta.latest_chapter ?? null;
  const mine = row.current_chapter ?? null;
  if (latest !== null && mine !== null) {
    if (mine >= latest + SUSPECT_AHEAD) signals.push('ahead');
    if (latest - mine >= SUSPECT_NEW && /^reading$/i.test(row.status ?? '')) signals.push('new30');
  }
  const hard = signals.some((s) => s === 'title' || s === 'medium' || s === 'alias');
  const soft = signals.filter((s) => s === 'origin' || s === 'ahead' || s === 'new30').length;
  return { suspect: hard || soft >= 2, signals, titleScore: score };
}
