// Is a linked title probably linked to the WRONG work? (PURE: no Supabase.)
//
// The rule measured on his library (2026-12-01): title similarity alone almost
// never catches a wrong link, because the wrong work usually shares his title
// (a same-name work from another country or format). So four signals:
//   title   his title scores < 0.5 against every name the source has for it
//   origin  the source's country isn't one of his category's countries, or
//           the source's format names a category that contradicts his
//   ahead   he has logged ≥ 10 chapters past the source's latest
//   new30   the source's latest is ≥ 30 chapters past him while he's Reading
// SUSPECT = title, OR any two of origin / ahead / new30. One signal alone is
// not proof (a big "new" count is often honest backlog). Never relink from
// this: it fills a review sheet, and "New for you" ignores suspects until he
// confirms.

import { normalizeTitle } from '@/lib/title-match';
import { findType, typeDef } from '@/lib/media-types';

export type SuspectSignal = 'title' | 'origin' | 'ahead' | 'new30';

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
export const SUSPECT_AHEAD = 10;
export const SUSPECT_NEW = 30;

const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'and', 'no', 'wa', 'ga', 'wo', 'on', 'at', 'season', 'part']);

function editDistance(a: string, b: string): number {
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

const words = (s: string) => new Set(s.split(' ').filter((w) => w && !STOP.has(w)));

/** max(1 − edit distance / longer length, word Jaccard without stop words, 0.9 when one contains the other at ≥ 4 chars). */
export function pairScore(a: string, b: string): number {
  if (!a || !b) return 0;
  const ed = 1 - editDistance(a, b) / Math.max(a.length, b.length);
  const A = words(a), B = words(b);
  const inter = [...A].filter((w) => B.has(w)).length;
  const jac = A.size && B.size ? inter / new Set([...A, ...B]).size : 0;
  const contains = (a.length >= 4 && b.includes(a)) || (b.length >= 4 && a.includes(b)) ? 0.9 : 0;
  return Math.max(ed, jac, contains);
}

/** His title against every name the source has (main + alternatives), normalised; null if either side is empty. */
export function titleScore(title: string | null | undefined, meta: Pick<SuspectMeta, 'title' | 'alt_titles'>): number | null {
  const mine = normalizeTitle(title);
  const theirs = [meta.title, ...(meta.alt_titles ?? [])].map(normalizeTitle).filter(Boolean);
  if (!mine || !theirs.length) return null;
  return Math.max(...theirs.map((t) => pairScore(mine, t)));
}

/** What a source medium means as a family (the source's word for it). */
const MEDIUM_FAMILY: Record<string, string> = { comic: 'comic', novel: 'novel', anime: 'anime', screen: 'screen' };

/**
 * The source contradicts his category: its country isn't one of the
 * category's countries (when the category names any), or its format is the
 * name of another category of the same family whose countries don't overlap
 * his (a "Manhwa" format on his Manhua), or its medium is another family.
 */
export function originMismatch(type: string | null | undefined, meta: Pick<SuspectMeta, 'country' | 'format' | 'medium'>): boolean {
  const def = typeDef(type);
  const country = (meta.country ?? '').toUpperCase();
  if (def.origin?.length && country && !def.origin.includes(country)) return true;
  const fam = meta.medium ? MEDIUM_FAMILY[meta.medium] : undefined;
  if (def.family && fam && def.family !== 'other' && fam !== def.family) return true;
  const named = findType(meta.format);
  if (named && def.family && named.family === def.family && named.name !== def.name
    && def.origin?.length && named.origin?.length && !named.origin.some((c) => def.origin!.includes(c))) return true;
  return false;
}

/** Is this linked title probably linked to the wrong work? An unlinked row never is. */
export function linkSuspect(row: SuspectRow, meta: SuspectMeta | null | undefined): LinkSuspect {
  if (row.link_status !== 'linked' || !meta) return { suspect: false, signals: [], titleScore: null };
  const score = titleScore(row.title, meta);
  const signals: SuspectSignal[] = [];
  if (score !== null && score < SUSPECT_TITLE_BELOW) signals.push('title');
  if (originMismatch(row.type, meta)) signals.push('origin');
  const latest = row.last_known_latest_chapter ?? meta.latest_chapter ?? null;
  const mine = row.current_chapter ?? null;
  if (latest !== null && mine !== null) {
    if (mine >= latest + SUSPECT_AHEAD) signals.push('ahead');
    if (latest - mine >= SUSPECT_NEW && /^reading$/i.test(row.status ?? '')) signals.push('new30');
  }
  const others = signals.filter((s) => s !== 'title').length;
  return { suspect: signals.includes('title') || others >= 2, signals, titleScore: score };
}
