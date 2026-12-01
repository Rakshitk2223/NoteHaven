// What a Media type IS (PURE: no Supabase, no network; Vitest-covered).
//
// The one place that knows a type's shape, so nothing else has to list
// "Manga, Manhwa, Manhua" again:
//   kind    how progress is counted: chapters | episodes (season + episode) | one-shot
//   family  what the sources call it: comic | anime | screen (drives search, type fit, cover checks)
//   origin  countries that make a candidate an exact fit (a KR comic for Manhwa)
//   tone    the badge colour key (classes live in components/media/media-style.ts)
//
// Seeded with the eight built-ins. User categories are handed in with
// setCustomTypes (nothing calls it yet). A type nobody has defined gets
// UNKNOWN_TYPE: no counter, no family, so nothing crashes or mislabels it.

export type TypeKind = 'chapters' | 'episodes' | 'one-shot';
export type TypeFamily = 'comic' | 'anime' | 'screen';
export type TypeTone = 'sky' | 'violet' | 'rose' | 'amber' | 'blue' | 'red' | 'emerald' | 'teal' | 'neutral';
/** Source ids, as media-sources.ts MediaSource (kept here so this module imports nothing). */
export type TypeSource = 'anilist' | 'mangaupdates' | 'mangadex' | 'jikan' | 'tmdb' | 'tvmaze';

export interface MediaTypeDef {
  /** The value stored in media_tracker.type, and the label shown. */
  name: string;
  kind: TypeKind;
  /** Null = unknown: every cover passes, no candidate is a mismatch. */
  family: TypeFamily | null;
  /** ISO-3166 alpha-2 countries of origin that make a candidate an exact fit. */
  origin?: readonly string[];
  tone?: TypeTone;
  /** Search order, when it differs from the family's default. */
  sources?: readonly TypeSource[];
}

/** In picker order (reading first: that's most of the library). */
export const BUILTIN_TYPES: readonly MediaTypeDef[] = [
  { name: 'Manhwa', kind: 'chapters', family: 'comic', origin: ['KR'], tone: 'rose', sources: ['anilist', 'mangaupdates', 'mangadex'] },
  { name: 'Manhua', kind: 'chapters', family: 'comic', origin: ['CN', 'TW', 'HK'], tone: 'amber', sources: ['mangaupdates', 'anilist', 'mangadex'] },
  { name: 'Manga', kind: 'chapters', family: 'comic', origin: ['JP'], tone: 'violet' },
  { name: 'Anime', kind: 'episodes', family: 'anime', tone: 'sky' },
  { name: 'Series', kind: 'episodes', family: 'screen', tone: 'blue' },
  { name: 'KDrama', kind: 'episodes', family: 'screen', origin: ['KR'], tone: 'emerald' },
  { name: 'JDrama', kind: 'episodes', family: 'screen', origin: ['JP'], tone: 'teal' },
  { name: 'Movie', kind: 'one-shot', family: 'screen', tone: 'red', sources: ['tmdb'] },
];

export const BUILTIN_TYPE_NAMES: readonly string[] = BUILTIN_TYPES.map((t) => t.name);

const FAMILY_SOURCES: Record<TypeFamily, readonly TypeSource[]> = {
  comic: ['anilist', 'mangaupdates', 'mangadex'],
  // Same as the edge (Jikan left search; it stays a DETAIL source for titles already linked to it).
  anime: ['anilist', 'tmdb'],
  screen: ['tmdb', 'tvmaze'],
};
/** No family known: ask one source per family rather than none. */
const UNKNOWN_SOURCES: readonly TypeSource[] = ['anilist', 'tmdb', 'mangaupdates'];

const key = (name: string | null | undefined) => (name ?? '').trim().toLowerCase();

let defs: readonly MediaTypeDef[] = BUILTIN_TYPES;
let byKey = new Map(defs.map((d) => [key(d.name), d]));

/**
 * Hand in the user's own categories (replaces any earlier list). A custom type
 * can't redefine a built-in; a blank or repeated name is ignored.
 */
export function setCustomTypes(custom: readonly MediaTypeDef[]): void {
  const next = new Map(BUILTIN_TYPES.map((d) => [key(d.name), d]));
  const list = [...BUILTIN_TYPES];
  for (const d of custom) {
    const k = key(d.name);
    if (!k || next.has(k)) continue;
    const def = { ...d, name: d.name.trim() };
    next.set(k, def);
    list.push(def);
  }
  defs = list;
  byKey = next;
}

/** A defined type (built-in or custom), matched ignoring case; else undefined. */
export const findType = (type: string | null | undefined): MediaTypeDef | undefined => byKey.get(key(type));

export const isKnownType = (type: string | null | undefined): boolean => byKey.has(key(type));

/** The definition of any type string; an undefined one gets the unknown shape under its own name. */
export function typeDef(type: string | null | undefined): MediaTypeDef {
  return findType(type) ?? { name: (type ?? '').trim(), kind: 'one-shot', family: null, tone: 'neutral' };
}

/** Every defined type name, built-ins first, in picker order. */
export const typeNames = (): string[] => defs.map((d) => d.name);

export const kindOf = (type: string | null | undefined): TypeKind => typeDef(type).kind;
export const familyOf = (type: string | null | undefined): TypeFamily | null => typeDef(type).family;
export const toneOf = (type: string | null | undefined): TypeTone => typeDef(type).tone ?? 'neutral';

/** Counted in chapters (Manga, Manhwa, Manhua…). */
export const isReadingType = (type: string | null | undefined): boolean => kindOf(type) === 'chapters';
/** Counted in seasons and episodes (Anime, Series, KDrama, JDrama…). */
export const isWatchingType = (type: string | null | undefined): boolean => kindOf(type) === 'episodes';

/** Names of the types counted in chapters. */
export const readingTypeNames = (): string[] => defs.filter((d) => d.kind === 'chapters').map((d) => d.name);

/** The sources searched for a type, in display order. Never empty, whatever the type. */
export function sourcesFor(type: string | null | undefined): TypeSource[] {
  const d = typeDef(type);
  return [...(d.sources ?? (d.family ? FAMILY_SOURCES[d.family] : UNKNOWN_SOURCES))];
}

/** The parts of a search candidate inferType reads (media-sources Candidate fits). */
export interface InferInput {
  /** What the source says it is: comic | novel | anime | screen | other. */
  medium: string;
  format: string | null;
  country: string | null;
}

const MEDIUM_FAMILY: Record<string, TypeFamily> = { comic: 'comic', anime: 'anime', screen: 'screen' };

/**
 * The category a tapped search result most likely belongs in, from the defined
 * types (custom ones included): its family first, then a format named like the
 * type, then a type made in the candidate's country over a generic one. Anime
 * from CN is "Donghua" if he has that category, else "Anime". Null when no type
 * fits the medium (a light novel): the caller asks.
 */
export function inferType(c: InferInput): string | null {
  const family = MEDIUM_FAMILY[c.medium];
  if (!family) return null;
  const format = (c.format ?? '').trim().toLowerCase();
  const country = (c.country ?? '').trim().toUpperCase();
  const film = format === 'movie';
  let best: { name: string; score: number } | null = null;
  for (const d of defs) {
    if (d.family !== family) continue;
    // A film is a one-shot and a show isn't, whatever the country says.
    if (family === 'screen' && film !== (d.kind === 'one-shot')) continue;
    let score = 0;
    if (format && format === d.name.toLowerCase()) score += 4;
    if (d.origin?.length) {
      if (country && d.origin.includes(country)) score += 2;
    } else {
      score += 1;
    }
    if (!best || score > best.score) best = { name: d.name, score };
  }
  return best?.name ?? null;
}
