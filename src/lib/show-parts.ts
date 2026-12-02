// A show's parts and where he is in them (PURE: no Supabase; Vitest-covered).
// Figma 33:2 / 41:16 (watch order) and 52:2 / 52:274 (start of a show).
//
// Parts come from the edge (media_source_meta.parts, migration 32): every
// season, special, ONA, OVA and film of the show, in release order, each with a
// stable key ('anilist:<id>' or 'tmdb:s<n>'). His progress is:
//   · the CURSOR: current_season / current_episode, as today (one writer);
//   · part_progress (migration 31): { [key]: episodes watched } for any part he
//     set by hand. A stored key always wins.
// His part is the one his title is LINKED to (backend: AniList splits cours, so
// counting seasons lands 18 of 72 shows on the wrong part), else the S-th
// season (a TMDB-structured show). Without a stored key: a SEASON before his
// part that counts as a SEASON is implied done ("Automatic": the watch order
// decides); an extra before him (special, OVA, film, an ONA beside TV seasons)
// reads "Not watched yet", never implied (his words: a skipped special "remains
// unwatched"); a stored number always wins (0 = Skipped); nothing after him is implied. If his episode is more than his
// part has, it doesn't fit: show "Ep E" and imply nothing at all.
// A stored 0 on a part before his = "skipped": it stays unwatched.

export interface ShowPart {
  key: string;
  order: number;
  source: string;
  source_id: string;
  title: string;
  year: number | null;
  episodes: number | null;
  format: string | null;
  status: string | null;
  cover: string | null;
  url: string | null;
}

export type PartKind = 'season' | 'special' | 'ona' | 'ova' | 'movie';

type KindInput = Pick<ShowPart, 'format' | 'key'> & { episodes?: number | null };

/**
 * What a part is, by its format (TV seasons count as seasons; nothing else does).
 * A part with no format and a single episode is a special: a special never takes
 * a season number (a half-built walk once called one "Season 2").
 */
export function partKind(p: KindInput): PartKind {
  if (p.key === 'tmdb:s0') return 'special';
  const f = (p.format ?? '').toUpperCase().replace(/[\s_]+/g, ' ').trim();
  if (f === 'MOVIE' || f === 'FILM') return 'movie';
  if (f === 'ONA') return 'ona';
  if (f === 'OVA') return 'ova';
  if (f === 'SPECIAL' || f === 'TV SPECIAL' || f === 'MUSIC') return 'special';
  if (!f && p.episodes === 1) return 'special';
  return 'season';
}

/**
 * Every part's kind, in the show's context: a show with no TV parts at all (a
 * Chinese animation released online, all ONAs) has its ONAs as its seasons (pure).
 */
export function kindsOf(parts: readonly KindInput[]): PartKind[] {
  const k = parts.map(partKind);
  // A one-episode ONA is that show's special, never one of its seasons.
  return k.includes('season') ? k : k.map((x, i) => (x === 'ona' && parts[i].episodes !== 1 ? 'season' : x));
}

const KIND_LABEL: Record<Exclude<PartKind, 'season'>, string> = { special: 'Special', ona: 'ONA', ova: 'OVA', movie: 'Movie' };

export type PartState =
  /** Every episode watched (stored, or implied: a season before his). */
  | 'done'
  /** The part he's in, or one he's partway through. */
  | 'current'
  /** He said 0 for it (a stored 0). */
  | 'skipped'
  /** An extra (special, OVA, film, an ONA beside TV seasons) before his part he hasn't marked: never implied. */
  | 'unmarked'
  /** Out, not started. */
  | 'available'
  /** Not released yet. */
  | 'upcoming';

export interface PartView extends ShowPart {
  kind: PartKind;
  /** "Season 2" / "Special" / "Movie". */
  label: string;
  /** 1-based season number for a season part; null otherwise. */
  season: number | null;
  watched: number;
  state: PartState;
  /** True when the number came from part_progress (not implied). */
  stored: boolean;
}

export interface Cursor {
  current_season: number | null;
  current_episode: number | null;
  /** The part his title is LINKED to ('anilist:<source_id>'): the anchor when it's in the parts. */
  linkedKey?: string | null;
}
export type PartProgress = Record<string, number> | null | undefined;

const released = (p: ShowPart) => (p.status ?? '').toLowerCase() !== 'not_yet_released' && (p.status ?? '').toLowerCase() !== 'upcoming';

/**
 * The part he's in. HIS NUMBER IS THE TRUTH: the page never shows a season other
 * than his stored current_season.
 *   · The part his title is linked to, when it IS his Nth TV season and his
 *     episode fits it (the link agrees with him).
 *   · Else the Nth TV-season part, when his episode fits it (or its count is
 *     unknown): a display and counting mapping only; the link moves on his tap.
 *   · Else -1, ambiguous (fewer TV parts than his season, or his episode is more
 *     than that part has: the cours-split cases): nothing outlined, "Pick the
 *     part you're on", +1 advances only his own counter.
 */
export function cursorIndex(parts: readonly ShowPart[], cursor: Cursor): number {
  const s = Math.max(1, cursor.current_season ?? 1);
  const e = Math.max(0, cursor.current_episode ?? 0);
  const tv: number[] = [];
  const kinds = kindsOf(parts);
  for (let i = 0; i < parts.length; i++) if (kinds[i] === 'season') tv.push(i);
  const fits = (i: number) => parts[i].episodes == null || e <= parts[i].episodes!;
  if (cursor.linkedKey) {
    const l = parts.findIndex((p) => p.key === cursor.linkedKey);
    if (l >= 0 && tv.indexOf(l) === s - 1 && fits(l)) return l;
    // Linked to an OVA / special / film: that IS his entry (nothing is mapped onto Season 1),
    // unless his own season number says he's in a later season.
    if (l >= 0 && kinds[l] !== 'season' && (cursor.current_season ?? 1) <= 1) return l;
  }
  const nth = tv[s - 1];
  return nth !== undefined && fits(nth) ? nth : -1;
}

/** The part his title is linked to (for "Point it there"), or -1. */
export const linkedIndex = (parts: readonly ShowPart[], cursor: Cursor): number =>
  cursor.linkedKey ? parts.findIndex((p) => p.key === cursor.linkedKey) : -1;

/**
 * An episode counted from the very start of the show: the episodes of the TV-season parts
 * before `season`, plus `episode` (pure). Null when one of those counts is unknown or the
 * parts list fewer seasons. How a position in the parts' numbering (S2 · E8) is compared
 * with a source that numbers the show as one long season (S1 · E111).
 */
export function absoluteEpisode(parts: readonly ShowPart[], season: number | null | undefined, episode: number | null | undefined): number | null {
  const s = Math.max(1, season ?? 1);
  const kinds = kindsOf(parts);
  const tv = parts.filter((_, i) => kinds[i] === 'season');
  if (s - 1 > tv.length) return null;
  let before = 0;
  for (const p of tv.slice(0, s - 1)) {
    if (p.episodes == null) return null;
    before += p.episodes;
  }
  return before + Math.max(0, episode ?? 0);
}

/** His season is more than the source lists (a new season it doesn't know yet). */
export const pastListedSeasons = (parts: readonly ShowPart[], cursor: Cursor): boolean =>
  Math.max(1, cursor.current_season ?? 1) > kindsOf(parts).filter((k) => k === 'season').length;

/** Every part with his progress in it (pure). */
export function partViews(parts: readonly ShowPart[], cursor: Cursor, stored: PartProgress): PartView[] {
  const sorted = [...parts].sort((a, b) => a.order - b.order);
  const myEp = Math.max(0, cursor.current_episode ?? 0);
  const mySeason = Math.max(1, cursor.current_season ?? 1);
  const at = cursorIndex(sorted, cursor);
  const kinds = kindsOf(sorted);
  // His episode doesn't fit that part (more than it has): show where he is, imply nothing else.
  const fits = at >= 0 && (sorted[at].episodes == null || myEp <= sorted[at].episodes!);
  let n = 0;

  // "Automatic" = the watch order decides, for SEASONS only: a season before his part reads Finished
  // when his part is a season or he has real progress in it (a not-started OVA entry implies nothing).
  // Extras before him (specials, OVAs, films, ONAs beside TV seasons) are never implied: "Not watched yet".
  const implied = at >= 0 && fits && (kinds[at] === 'season' || myEp > 0);
  return sorted.map((p, i) => {
    const kind = kinds[i];
    const season = kind === 'season' ? ++n : null;
    const label = kind === 'season' ? `Season ${season}` : KIND_LABEL[kind];
    const has = !!stored && Object.prototype.hasOwnProperty.call(stored, p.key) && Number.isFinite(stored[p.key]);
    const total = p.episodes ?? null;
    const isCursor = i === at;
    const before = at >= 0 && i < at;
    const belowHisSeason = at < 0 && kind === 'season' && season! < mySeason; // ambiguous: seasons numbered below his
    let watched: number;
    if (has) watched = Math.max(0, Math.floor(stored![p.key]));
    else if (isCursor) watched = myEp;
    else if ((before && implied && kind === 'season') || belowHisSeason) watched = total ?? 0;
    else watched = 0;

    let state: PartState;
    if (!released(p) && watched === 0) state = 'upcoming';
    else if (isCursor && !has) state = fits && total != null && watched >= total ? 'done' : 'current';
    else if (has && watched === 0) state = 'skipped'; // he said so
    else if (total != null && total > 0 && watched >= total) state = 'done';
    else if (watched > 0) state = 'current';
    else if ((before && implied && kind === 'season') || belowHisSeason) state = 'done'; // implied, total unknown
    else if (before && kind !== 'season') state = 'unmarked'; // an extra he hasn't marked: never assumed either way
    else state = 'available';
    return { ...p, kind, label, season, watched, state, stored: has };
  });
}

/** "Episode 7 of 12" only when the part's total is known and fits; else "Episode 7"; 0 is "not started" (pure). */
export function episodeLine(part: Pick<PartView, 'episodes'> | null, episode: number): string {
  if (episode <= 0) return 'not started';
  const total = part?.episodes;
  return total != null && total >= episode ? `Episode ${episode} of ${total}` : `Episode ${episode}`;
}

/** "4 seasons, a special, an ONA and a movie. You skipped the special." (pure) */
export function partsSummary(views: readonly PartView[]): string {
  const count = (k: PartKind) => views.filter((v) => v.kind === k).length;
  const word = (k: Exclude<PartKind, 'season'>, n: number) => {
    const name = { special: 'special', ona: 'ONA', ova: 'OVA', movie: 'movie' }[k];
    return n === 1 ? `${k === 'ona' || k === 'ova' ? 'an' : 'a'} ${name}` : `${n} ${name}s`;
  };
  const bits: string[] = [];
  const s = count('season');
  if (s) bits.push(`${s} season${s === 1 ? '' : 's'}`);
  for (const k of ['special', 'ona', 'ova', 'movie'] as const) if (count(k)) bits.push(word(k, count(k)));
  const list = bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}` : bits[0] ?? '';
  const skipped = views.filter((v) => v.state === 'skipped');
  const nameOf = (v: PartView) => (v.kind === 'ova' || v.kind === 'ona' ? v.label : v.label.toLowerCase()); // OVA / ONA keep their capitals
  const skip = skipped.length === 1 ? ` You skipped the ${nameOf(skipped[0])}.` : skipped.length > 1 ? ` You skipped ${skipped.length}.` : '';
  // Only what's stored or implied is claimed: an unmarked extra is named as unmarked, never as watched or skipped.
  const unmarked = views.filter((v) => v.state === 'unmarked');
  const open = unmarked.length === 1 ? ` You haven’t marked the ${nameOf(unmarked[0])}.` : unmarked.length > 1 ? ` You haven’t marked ${unmarked.length} extras.` : '';
  return list ? `${list[0].toUpperCase()}${list.slice(1)}.${skip}${open}` : '';
}

/** "3 more seasons are already out: 34 episodes after this one." for a show he's early in (pure). */
export function aheadSummary(views: readonly PartView[], cursor: Cursor): string | null {
  const at = cursorIndex(views, cursor);
  if (at < 0) return null;
  const later = views.slice(at + 1).filter((v) => v.kind === 'season' && v.state !== 'upcoming');
  if (!later.length) return null;
  const eps = later.reduce((t, v) => t + (v.episodes ?? 0), 0);
  return `${later.length} more season${later.length === 1 ? ' is' : 's are'} already out${eps ? `: ${eps} episodes after this one` : ''}.`;
}

/** The part the header shows ("Showing Season 4 · Skyfall Accord"). */
export const cursorPart = (views: readonly PartView[], cursor: Cursor): PartView | null => {
  const i = cursorIndex(views, cursor);
  return i >= 0 ? views[i] : null;
};

/** The next part after his (any kind), for "Start S4" / moving on; null at the end. */
export const nextPart = (views: readonly PartView[], cursor: Cursor): PartView | null => {
  const i = cursorIndex(views, cursor);
  return i >= 0 ? views.slice(i + 1).find((v) => v.state !== 'upcoming') ?? null : null;
};

/** He's past every listed part (none matches him): "+ Add season" (never blocked). */
export const aheadOfParts = (views: readonly PartView[], cursor: Cursor): boolean => cursorIndex(views, cursor) < 0;

/** Parse media_source_meta.parts (untrusted JSON) into parts (pure). */
export function parseParts(raw: unknown): ShowPart[] {
  if (!Array.isArray(raw)) return [];
  const out: ShowPart[] = [];
  for (const x of raw as Array<Record<string, unknown>>) {
    if (!x || typeof x.key !== 'string' || typeof x.order !== 'number') continue;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const str = (v: unknown) => (typeof v === 'string' ? v : null);
    out.push({
      key: x.key, order: x.order, source: str(x.source) ?? '', source_id: str(x.source_id) ?? '',
      title: str(x.title) ?? '', year: num(x.year), episodes: num(x.episodes), format: str(x.format),
      status: str(x.status), cover: str(x.cover), url: str(x.url),
    });
  }
  return out.sort((a, b) => a.order - b.order);
}

// ---------------------------------------------------------------------------
// Which list of parts to show, and how to name a part
// ---------------------------------------------------------------------------

export interface PartsChoice { parts: ShowPart[]; complete: boolean; from: 'primary' | 'cached' | 'structure' | 'none' }

/**
 * ONE rule for where a show's watch order comes from (pure):
 *   1. his linked entry's stored walk (media_source_meta.parts of the primary);
 *   2. for an AniList-linked show not walked yet: the parts the search row
 *      already carried when he added it (instant; "more parts loading" until the
 *      walk is stored) — and NEVER the TMDB season list, which can disagree
 *      (TMDB lists one season where AniList links five entries);
 *   3. only for a title linked elsewhere: its structure show's seasons.
 */
export function chooseParts(input: {
  linkedSource: string | null | undefined;
  primary: { parts: ShowPart[]; complete: boolean } | null;
  cached: ShowPart[] | null | undefined;
  structure: { parts: ShowPart[]; complete: boolean } | null;
}): PartsChoice {
  if (input.primary?.parts.length) return { parts: input.primary.parts, complete: input.primary.complete, from: 'primary' };
  if (input.linkedSource === 'anilist') {
    return input.cached?.length ? { parts: input.cached, complete: false, from: 'cached' } : { parts: [], complete: false, from: 'none' };
  }
  if (input.structure?.parts.length) return { parts: input.structure.parts, complete: input.structure.complete, from: 'structure' };
  return { parts: [], complete: true, from: 'none' };
}

const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
const fold = (t: string) => t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * A part's own name, unless it's just the show's name plus a number ("Show 2",
 * "Show Season 2", "Show II", "Show 2nd Season"): then null, and the row reads
 * "Season 2" alone (pure).
 */
export function partOwnName(partTitle: string, showTitles: readonly string[]): string | null {
  const t = fold(partTitle);
  if (!t) return null;
  for (const show of showTitles.map(fold).filter(Boolean)) {
    if (t === show) return null;
    if (!t.startsWith(show)) continue;
    const rest = t.slice(show.length).trim();
    if (/^(season|part|cour)?\s*(\d+|[ivx]+)(st|nd|rd|th)?(\s*(season|part|cour))?$/.test(rest)) {
      const roman = rest.match(/^(season\s*)?([ivx]+)$/);
      if (!roman || ROMAN[roman[2]]) return null;
    }
  }
  return partTitle;
}

/**
 * "N parts inside" on an Add / Link row (pure). `partsTotal` null = the search
 * may not have seen them all ("5+"). `known` = what the title sheet already
 * holds for this same show (link mode on a linked title): the row then says the
 * sheet's number, so the two never disagree.
 */
export function partsCountLabel(found: number, partsTotal: number | null | undefined, known?: { count: number } | null): string {
  if (known && known.count > 0) return String(Math.max(found, known.count, partsTotal ?? 0));
  return partsTotal === null ? `${found}+` : String(Math.max(partsTotal ?? 0, found));
}

/**
 * The facts line on a show row in Add / Link: "5 seasons · 130 episodes",
 * films / specials / OVAs counted apart ("5 seasons · 1 film"). Never a fact it
 * can't state: a franchise the search may not have seen whole gets no line at
 * all, and a missing episode count drops the episode total (pure).
 */
export function showFacts(parts: readonly ShowPart[], partsTotal?: number | null): string | null {
  if (!parts.length) return null;
  // The edge says the search may not have seen the whole franchise: state nothing it can't
  // (the "N parts inside" expander still lists what was found).
  if (partsTotal === null) return null;
  const kinds = kindsOf(parts);
  const n = (k: PartKind) => kinds.filter((x) => x === k).length;
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const bits: string[] = [];
  const seasons = n('season');
  if (seasons) bits.push(plural(seasons, 'season'));
  const eps = parts.filter((_, i) => kinds[i] === 'season').map((p) => p.episodes);
  // A missing episode count: no episode total at all (never a wrong sum, never "episodes unknown" clutter).
  if (seasons && eps.every((e) => e != null)) bits.push(plural(eps.reduce((a, b) => a + (b ?? 0), 0), 'episode'));
  if (n('movie')) bits.push(plural(n('movie'), 'film'));
  if (n('special')) bits.push(plural(n('special'), 'special'));
  if (n('ova')) bits.push(plural(n('ova'), 'OVA'));
  if (n('ona')) bits.push(plural(n('ona'), 'ONA'));
  return bits.join(' · ');
}
