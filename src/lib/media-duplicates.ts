// Media · the one-time merge pass, part 1: which of his titles are the same work
// twice (PURE: no network, no Supabase; Vitest-covered).
//
// A pair is either
//   strong  both linked to the same (source, source_id), or
//   medium  the same category family and kind, and one title scores ≥ 0.95
//           (titleScore) against the other's title or its linked titles
//           ("Tales of Herding Gods" E40 + "Mu Shen Ji" E45: the source lists
//           both names for one work).
// Never a pair (his rule: a part of a show is not the show):
//   · a special, OVA, film, side story or novel next to the work itself, by a
//     word in either title or by the source's format;
//   · two different seasons or parts ("Season 2", "Part 2", "2nd Season");
//   · two different works on ONE source (both linked there, different ids:
//     the source already says they differ), or two parts of one show (the
//     same structure link, different parts);
//   · a combined entry ("A + B", "Season 1-3"): one row that holds several works;
//   · a row already merged (merged_into set).
// Excluded strong pairs are still listed with the reason, so the report shows
// what was held back instead of hiding it.
//
// planMerge turns an approved pair into what the merge writes; media-merge.ts
// applies it. The pick (his rule): keep the one further along (season and episode
// compared together, or chapters), then the linked one, then the more recent;
// his English title is the display name; progress is the higher of the two.
import { normalizeTitle } from '@/lib/title-match';
import { seasonOf, titleScore } from '@/lib/media-match';
import type { TypeFamily, TypeKind } from '@/lib/media-types';

export const MEDIUM_MIN = 0.95;

export interface DupRow {
  id: number;
  title: string;
  type: string | null;
  status: string | null;
  link_status: string | null;
  source: string | null;
  source_id: string | null;
  structure_source?: string | null;
  structure_id?: string | null;
  current_season: number | null;
  current_episode: number | null;
  current_chapter: number | null;
  last_activity_at?: string | null;
  merged_into?: number | null;
}

/** What the source says about a linked row's work (media_source_meta). */
export interface DupMeta {
  title: string | null;
  alt_titles?: string[] | null;
  format?: string | null;
}

export interface DupDeps {
  familyOf: (type: string | null) => TypeFamily | null;
  kindOf: (type: string | null) => TypeKind;
  /** The source's record for a (source, source_id), when there is one. */
  meta: (source: string, sourceId: string) => DupMeta | undefined;
}

export type DupStrength = 'strong' | 'medium';
export type DupExclusion = 'side' | 'season' | 'combined' | 'kind';

export interface DupPair {
  /** The lower id first. */
  a: number;
  b: number;
  strength: DupStrength;
  /** The best title score either way (1 for a strong pair's own score is not implied: it is measured). */
  score: number;
  /** Set on a strong pair that was held back; never set on a returned medium pair. */
  excluded?: DupExclusion;
}

const isLinked = (r: DupRow) => r.link_status === 'linked' && !!r.source && !!r.source_id;

/** Keeps the words normalizeTitle drops in brackets ("(Season 2)", "[OVA]"). */
const loose = (t: string | null | undefined) => (t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const SIDE_RE = /\b(specials?|ova|oad|ona special|movie|film|recap|music video|pv|novel|light novel|4 ?koma|side stor(?:y|ies)|spin ?off|one ?shot|anthology|pilot|omake|gaiden)\b/;
const SIDE_FORMATS = new Set(['special', 'ova', 'movie', 'music', 'novel', 'one_shot', 'one-shot']);
// On the loose form, where "1-3" and "1 & 3" are already "1 3".
const RANGE_RE = /\b(?:seasons?|s|parts?|vol(?:ume)?s?|books?)\s*\d+\s+(?:(?:to|and)\s+)?\d+\b/;

/** A row that holds several works: "A + B", "A & B Collection", "Season 1-3". */
export function isCombined(title: string): boolean {
  const raw = title || '';
  if (/\s\+\s/.test(raw)) return true;
  const l = loose(raw);
  if (RANGE_RE.test(l)) return true;
  return /\b(collection|complete series|all seasons|trilogy|franchise|omnibus|box set)\b/.test(l);
}

/** Every name a row goes by: his title, plus the source's title and alt titles when linked. */
export function namesOf(r: DupRow, deps: Pick<DupDeps, 'meta'>): string[] {
  const out = [r.title];
  if (isLinked(r)) {
    const m = deps.meta(r.source!, r.source_id!);
    if (m?.title) out.push(m.title);
    for (const t of m?.alt_titles ?? []) if (t && t.trim()) out.push(t);
  }
  return out;
}

const sideOf = (r: DupRow, deps: Pick<DupDeps, 'meta'>): boolean => {
  if (SIDE_RE.test(loose(r.title))) return true;
  if (!isLinked(r)) return false;
  const f = (deps.meta(r.source!, r.source_id!)?.format ?? '').toLowerCase();
  return SIDE_FORMATS.has(f);
};

/** The season or part his title names (1 when none). */
const seasonNamed = (r: DupRow) => seasonOf(loose(r.title)) ?? 1;

/** Why two rows that look alike are still not one work, or null. */
export function exclusionOf(x: DupRow, y: DupRow, deps: DupDeps): DupExclusion | null {
  if (isCombined(x.title) || isCombined(y.title)) return 'combined';
  if (deps.kindOf(x.type) !== deps.kindOf(y.type)) return 'kind';
  if (sideOf(x, deps) !== sideOf(y, deps)) return 'side';
  if (seasonNamed(x) !== seasonNamed(y)) return 'season';
  return null;
}

/** Best score of either title against the other's names. */
export function pairScore(x: DupRow, y: DupRow, deps: Pick<DupDeps, 'meta'>): number {
  return Math.max(titleScore(x.title, namesOf(y, deps)), titleScore(y.title, namesOf(x, deps)));
}

/**
 * Two different works by the source's own word: both linked on one source with
 * different ids, or two parts of one show (the same structure, different parts).
 */
function sourceSaysDifferent(x: DupRow, y: DupRow): boolean {
  if (isLinked(x) && isLinked(y) && x.source === y.source && x.source_id !== y.source_id) return true;
  return !!x.structure_id && x.structure_source === y.structure_source && x.structure_id === y.structure_id;
}

// The cheap gate before titleScore: a plain bigram Dice, on the title as is and
// with season words cut, computed once per name. Loose on purpose (the bar is
// 0.95; a plural "s" moves a Dice by a few hundredths at most).
const DICE_GATE = 0.75;
const SEASON_WORDS = /\b(?:season\s*\d+|\d+(?:st|nd|rd|th)\s+season|s\d+|part\s*\d+|cour\s*\d+)\b/g;

function gramsOf(norm: string): Map<string, number> {
  const out = new Map<string, number>();
  const c = Array.from(norm.replace(/ /g, ''));
  if (c.length === 1) out.set(c[0], 1);
  for (let i = 0; i < c.length - 1; i++) { const g = c[i] + c[i + 1]; out.set(g, (out.get(g) ?? 0) + 1); }
  return out;
}

function dice(x: Map<string, number>, y: Map<string, number>): number {
  let overlap = 0, total = 0;
  for (const n of x.values()) total += n;
  for (const n of y.values()) total += n;
  for (const [g, n] of x) overlap += Math.min(n, y.get(g) ?? 0);
  return total ? (2 * overlap) / total : 0;
}

function nameOf(t: string) {
  const norm = normalizeTitle(t);
  if (!norm) return { t, grams: [] as Array<Map<string, number>> };
  const cut = norm.replace(SEASON_WORDS, ' ').replace(/\s+/g, ' ').trim();
  return { t, grams: cut && cut !== norm ? [gramsOf(norm), gramsOf(cut)] : [gramsOf(norm)] };
}

/** Candidate pairs among his live titles, strong first, then by score; each id appears in at most one pair per kind. */
export function findDuplicatePairs(rows: readonly DupRow[], deps: DupDeps): DupPair[] {
  const live = rows.filter((r) => r.merged_into == null);
  const out: DupPair[] = [];
  const paired = new Set<string>();
  const key = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  const push = (x: DupRow, y: DupRow, strength: DupStrength, score: number, excluded?: DupExclusion | null) => {
    const k = key(x.id, y.id);
    if (paired.has(k)) return;
    paired.add(k);
    out.push({ a: Math.min(x.id, y.id), b: Math.max(x.id, y.id), strength, score: Math.round(score * 1000) / 1000, ...(excluded ? { excluded } : {}) });
  };

  // Strong: the same link.
  const byLink = new Map<string, DupRow[]>();
  for (const r of live) if (isLinked(r)) {
    const k = `${r.source}:${r.source_id}`;
    byLink.set(k, [...(byLink.get(k) ?? []), r]);
  }
  for (const group of byLink.values()) {
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
      const x = group[i], y = group[j];
      push(x, y, 'strong', pairScore(x, y, deps), exclusionOf(x, y, deps));
    }
  }

  // Medium: the same family and kind, a near-identical name either way.
  const byFamily = new Map<string, DupRow[]>();
  for (const r of live) {
    const f = deps.familyOf(r.type);
    if (!f || !normalizeTitle(r.title)) continue;
    const k = `${f}:${deps.kindOf(r.type)}`;
    byFamily.set(k, [...(byFamily.get(k) ?? []), r]);
  }
  // A cheap gate before titleScore: a score of 0.95 needs two names of near-equal
  // length (a bigram Dice that high can't span lengths further apart than this).
  type Name = { t: string; grams: Array<Map<string, number>> };
  const names = new Map<number, { own: Name; all: Name[] }>();
  for (const r of live) {
    const all = namesOf(r, deps).map(nameOf).filter((x) => x.grams.length);
    names.set(r.id, { own: nameOf(r.title), all });
  }
  const close = (a: Name, b: Name) => a.grams.some((g) => b.grams.some((h) => dice(g, h) >= DICE_GATE));
  /** pairScore, against only the names that could reach the bar (0 when none can). */
  const gatedScore = (x: DupRow, y: DupRow) => {
    const nx = names.get(x.id)!, ny = names.get(y.id)!;
    const toY = ny.all.filter((o) => close(nx.own, o)).map((o) => o.t);
    const toX = nx.all.filter((o) => close(ny.own, o)).map((o) => o.t);
    return Math.max(toY.length ? titleScore(x.title, toY) : 0, toX.length ? titleScore(y.title, toX) : 0);
  };
  const medium: Array<{ x: DupRow; y: DupRow; score: number }> = [];
  for (const group of byFamily.values()) {
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
      const x = group[i], y = group[j];
      if (paired.has(key(x.id, y.id)) || sourceSaysDifferent(x, y)) continue;
      const score = gatedScore(x, y);
      if (score < MEDIUM_MIN || exclusionOf(x, y, deps)) continue;
      medium.push({ x, y, score });
    }
  }
  medium.sort((p, q) => q.score - p.score || Math.min(p.x.id, p.y.id) - Math.min(q.x.id, q.y.id));
  for (const m of medium) push(m.x, m.y, 'medium', m.score);
  return out;
}

// ---------------------------------------------------------------------------
// The merge plan
// ---------------------------------------------------------------------------

export interface Position { current_season: number | null; current_episode: number | null; current_chapter: number | null }

const posOfRow = (r: DupRow): Position => ({
  current_season: r.current_season ?? null,
  current_episode: r.current_episode ?? null,
  current_chapter: r.current_chapter ?? null,
});

/** Compare two places in one work: chapters, or season and episode together (no season = 1). Positive when x is further. */
export function comparePosition(x: Position, y: Position): number {
  const ch = (x.current_chapter ?? 0) - (y.current_chapter ?? 0);
  const hasEp = x.current_episode != null || y.current_episode != null || x.current_season != null || y.current_season != null;
  if (!hasEp) return ch;
  const s = (x.current_season ?? 1) - (y.current_season ?? 1);
  if (s) return s;
  const e = (x.current_episode ?? 0) - (y.current_episode ?? 0);
  return e || ch;
}

/** The higher of two places, taken whole (never season from one and episode from the other). */
export const higherPosition = (x: Position, y: Position): Position => (comparePosition(y, x) > 0 ? y : x);

// A word that is a whole romanised syllable string (pinyin or romaji): "Mu Shen Ji",
// "Ore no Kanojo". A title of only such words is a romanisation, not his English name.
const PINYIN = /^(?:(?:zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])?(?:a|ai|an|ang|ao|e|ei|en|eng|er|i|ia|ian|iang|iao|ie|in|ing|iong|iu|o|ong|ou|u|ua|uai|uan|uang|ue|ui|un|uo|v|ve))$/;
const ROMAJI = /^(?:(?:ky|gy|sh|ch|ny|hy|by|py|my|ry|ts|[kgsztdnhbpmyrwfj])?[aiueo]|n)+$/;
const ENGLISH_HINT = /^(?:the|of|and|a|an|to|in|my|is|i|me|you|your|with|from|for|on|at|god|gods|king|world|life|love|sword|demon|lord|master|hero|return|story)$/;

/** Does this title read as a romanisation (every word a pinyin syllable or a romaji word)? */
export function isRomanised(title: string): boolean {
  const words = normalizeTitle(title).split(' ').filter(Boolean);
  if (!words.length || words.some((w) => /\d/.test(w))) return false;
  if (words.some((w) => ENGLISH_HINT.test(w))) return false;
  return words.every((w) => PINYIN.test(w) || ROMAJI.test(w));
}

export interface MergePlan {
  keepId: number;
  otherId: number;
  /** The kept row's display name after the merge (his English one of the two). */
  title: string;
  /** The kept row's place after the merge. */
  progress: Position;
  /** The kept row takes the other row's link (only the other had one). */
  moveLink: boolean;
  /** The other row's link is let go (it had one, and the kept row keeps its own or takes it). */
  releaseOther: boolean;
}

/**
 * The default pick for a pair: further along, then linked, then the more recent,
 * then the older row (lower id). `keepId` overrides the pick (his choice).
 */
export function planMerge(x: DupRow, y: DupRow, keepId?: number): MergePlan {
  let keep: DupRow, other: DupRow;
  if (keepId != null) {
    if (keepId !== x.id && keepId !== y.id) throw new Error('keepId is not one of the pair');
    [keep, other] = keepId === x.id ? [x, y] : [y, x];
  } else {
    const c = comparePosition(posOfRow(x), posOfRow(y))
      || Number(isLinked(x)) - Number(isLinked(y))
      || (Date.parse(x.last_activity_at ?? '') || 0) - (Date.parse(y.last_activity_at ?? '') || 0)
      || y.id - x.id;
    [keep, other] = c >= 0 ? [x, y] : [y, x];
  }
  const title = isRomanised(keep.title) && !isRomanised(other.title) ? other.title : keep.title;
  return {
    keepId: keep.id,
    otherId: other.id,
    title,
    progress: higherPosition(posOfRow(keep), posOfRow(other)),
    moveLink: !isLinked(keep) && isLinked(other),
    releaseOther: isLinked(other),
  };
}
