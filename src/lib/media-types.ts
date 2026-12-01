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
  { name: 'Manga', kind: 'chapters', family: 'comic', origin: ['JP'], tone: 'violet', sources: ['anilist', 'jikan', 'mangaupdates'] },
  { name: 'Anime', kind: 'episodes', family: 'anime', tone: 'sky' },
  { name: 'Series', kind: 'episodes', family: 'screen', tone: 'blue' },
  { name: 'KDrama', kind: 'episodes', family: 'screen', origin: ['KR'], tone: 'emerald' },
  { name: 'JDrama', kind: 'episodes', family: 'screen', origin: ['JP'], tone: 'teal' },
  { name: 'Movie', kind: 'one-shot', family: 'screen', tone: 'red', sources: ['tmdb'] },
];

export const BUILTIN_TYPE_NAMES: readonly string[] = BUILTIN_TYPES.map((t) => t.name);

const FAMILY_SOURCES: Record<TypeFamily, readonly TypeSource[]> = {
  comic: ['anilist', 'mangaupdates', 'mangadex'],
  anime: ['anilist', 'jikan'],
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
