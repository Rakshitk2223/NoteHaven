// A show's parts and where he is in them (PURE: no Supabase; Vitest-covered).
// Figma 33:2 / 41:16 (watch order) and 52:2 / 52:274 (start of a show).
//
// Parts come from the edge (media_source_meta.parts, migration 32): every
// season, special, ONA, OVA and film of the show, in release order, each with a
// stable key ('anilist:<id>' or 'tmdb:s<n>'). His progress is:
//   · the CURSOR: current_season / current_episode, as today (one writer);
//   · part_progress (migration 31): { [key]: episodes watched } for any part he
//     set by hand. A stored key always wins.
// Without a stored key: a SEASON before the cursor's season is implied done; a
// special / ONA / OVA / film is never implied (he may have skipped it); the
// cursor's season is at the cursor's episode; anything after is not started.
// A stored 0 on a part before the cursor = "skipped": it stays unwatched.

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

/** What a part is, by its format (TV seasons count as seasons; nothing else does). */
export function partKind(p: Pick<ShowPart, 'format' | 'key'>): PartKind {
  if (p.key === 'tmdb:s0') return 'special';
  const f = (p.format ?? '').toUpperCase().replace(/[\s_]+/g, ' ').trim();
  if (f === 'MOVIE' || f === 'FILM') return 'movie';
  if (f === 'ONA') return 'ona';
  if (f === 'OVA') return 'ova';
  if (f === 'SPECIAL' || f === 'TV SPECIAL' || f === 'MUSIC') return 'special';
  return 'season';
}

const KIND_LABEL: Record<Exclude<PartKind, 'season'>, string> = { special: 'Special', ona: 'ONA', ova: 'OVA', movie: 'Movie' };

export type PartState =
  /** Every episode watched (stored, or implied: a season before his). */
  | 'done'
  /** The part he's in, or one he's partway through. */
  | 'current'
  /** Before his season, and he said 0 (or a special he never logged). */
  | 'skipped'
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

export interface Cursor { current_season: number | null; current_episode: number | null }
export type PartProgress = Record<string, number> | null | undefined;

const released = (p: ShowPart) => (p.status ?? '').toLowerCase() !== 'not_yet_released' && (p.status ?? '').toLowerCase() !== 'upcoming';

/** Every part with his progress in it (pure). */
export function partViews(parts: readonly ShowPart[], cursor: Cursor, stored: PartProgress): PartView[] {
  const sorted = [...parts].sort((a, b) => a.order - b.order);
  const mySeason = Math.max(1, cursor.current_season ?? 1);
  const myEp = Math.max(0, cursor.current_episode ?? 0);
  let n = 0;
  // Where the cursor sits in release order: parts released before his season's part are "before".
  const seasonOrder: number[] = [];
  for (const p of sorted) if (partKind(p) === 'season') seasonOrder.push(p.order);
  const cursorOrder = seasonOrder[mySeason - 1] ?? Number.POSITIVE_INFINITY;

  return sorted.map((p) => {
    const kind = partKind(p);
    const season = kind === 'season' ? ++n : null;
    const label = kind === 'season' ? `Season ${season}` : KIND_LABEL[kind];
    const has = !!stored && Object.prototype.hasOwnProperty.call(stored, p.key) && Number.isFinite(stored[p.key]);
    const total = p.episodes ?? null;
    let watched: number;
    if (has) watched = Math.max(0, Math.floor(stored![p.key]));
    else if (kind === 'season' && season === mySeason) watched = myEp;
    else if (kind === 'season' && season! < mySeason) watched = total ?? 0;
    else watched = 0;

    let state: PartState;
    const before = p.order < cursorOrder;
    if (!released(p) && watched === 0) state = 'upcoming';
    else if (kind === 'season' && season === mySeason && !has) state = total != null && watched >= total ? 'done' : 'current';
    else if (total != null && total > 0 && watched >= total) state = 'done';
    else if (watched > 0) state = 'current';
    else if (before && (has || kind !== 'season')) state = 'skipped';
    else if (kind === 'season' && season! < mySeason) state = total == null ? 'done' : 'current';
    else state = 'available';
    return { ...p, kind, label, season, watched, state, stored: has };
  });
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
  const skip = skipped.length === 1 ? ` You skipped the ${skipped[0].label.toLowerCase()}.` : skipped.length > 1 ? ` You skipped ${skipped.length}.` : '';
  return list ? `${list[0].toUpperCase()}${list.slice(1)}.${skip}` : '';
}

/** "3 more seasons are already out: 34 episodes after this one." for a show he's early in (pure). */
export function aheadSummary(views: readonly PartView[], cursor: Cursor): string | null {
  const mine = Math.max(1, cursor.current_season ?? 1);
  const later = views.filter((v) => v.kind === 'season' && v.season! > mine && v.state !== 'upcoming');
  if (!later.length) return null;
  const eps = later.reduce((t, v) => t + (v.episodes ?? 0), 0);
  return `${later.length} more season${later.length === 1 ? ' is' : 's are'} already out${eps ? `: ${eps} episodes after this one` : ''}.`;
}

/** The part the header shows ("Showing Season 4 · Skyfall Accord"). */
export const cursorPart = (views: readonly PartView[], cursor: Cursor): PartView | null =>
  views.find((v) => v.kind === 'season' && v.season === Math.max(1, cursor.current_season ?? 1)) ?? null;

/** He's past every listed season: "+ Add season" (never blocked). */
export const aheadOfParts = (views: readonly PartView[], cursor: Cursor): boolean =>
  Math.max(1, cursor.current_season ?? 1) > views.filter((v) => v.kind === 'season').length;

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
