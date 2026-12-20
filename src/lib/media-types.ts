// What a Media type IS (PURE: no Supabase, no network; Vitest-covered).
//
// The one place that knows a type's shape, so nothing else has to list
// "Manga, Manhwa, Manhua" again:
//   kind    how progress is counted: chapters | episodes (season + episode) | one-shot
//   family  what the sources call it: comic | anime | screen | novel | other (drives search, type fit,
//           cover checks). novel is searched on its own (the edge's novel leg: MangaUpdates, then
//           AniList), never inside "every kind". other means no source fits; nothing ever judges its cover.
//   origin  countries that make a candidate an exact fit (a KR comic for Manhwa)
//   tone    the badge colour key (classes live in components/media/media-style.ts)
//
// Seeded with the eight built-ins. User categories are handed in with
// setCustomTypes (nothing calls it yet). A type nobody has defined gets
// UNKNOWN_TYPE: no counter, no family, so nothing crashes or mislabels it.

export type TypeKind = 'chapters' | 'episodes' | 'one-shot';
export type TypeFamily = 'comic' | 'anime' | 'screen' | 'novel' | 'other';
/** The families a search leg covers today (media-add-search scopes, result groups). */
export type SearchFamily = 'comic' | 'anime' | 'screen' | 'novel';
export const SEARCH_FAMILIES: readonly SearchFamily[] = ['comic', 'anime', 'screen', 'novel'];
/** Every family, in picker order (the media_categories.family vocabulary). */
export const TYPE_FAMILIES: readonly TypeFamily[] = ['comic', 'anime', 'screen', 'novel', 'other'];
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
  // Web and light novels (2026-12-20): chapters logged by hand. The sources give no chapter counts,
  // so a novel's latest and total stay unknown (the update pass skips it).
  { name: 'Novel', kind: 'chapters', family: 'novel', tone: 'neutral', sources: ['mangaupdates', 'anilist'] },
];

export const BUILTIN_TYPE_NAMES: readonly string[] = BUILTIN_TYPES.map((t) => t.name);

const FAMILY_SOURCES: Record<TypeFamily, readonly TypeSource[]> = {
  comic: ['anilist', 'mangaupdates', 'mangadex'],
  // Same as the edge (Jikan left search; it stays a DETAIL source for titles already linked to it).
  anime: ['anilist', 'tmdb'],
  screen: ['tmdb', 'tvmaze'],
  // The edge's novel leg: MangaUpdates has the Chinese web novels AniList lacks.
  novel: ['mangaupdates', 'anilist'],
  other: [],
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

/**
 * The sources searched for a type, in display order. Empty only for a family no
 * source covers (novel, other): those are added by name and never searched. A
 * type nobody defined still gets one source per family.
 */
export function sourcesFor(type: string | null | undefined): TypeSource[] {
  const d = typeDef(type);
  return [...(d.sources ?? (d.family ? FAMILY_SOURCES[d.family] : UNKNOWN_SOURCES))];
}

const isBuiltin = (name: string) => BUILTIN_TYPES.some((b) => key(b.name) === key(name));

/**
 * The category a picked result lands in: the one he's standing in when it fits
 * the result (same family; a film into a one-shot category, a show not; one of
 * his categories with a country only when the result is made there); otherwise
 * the suggested one (inferType). Never silently into a custom category that
 * doesn't fit.
 */
export function landingCategory(target: string | null, c: InferInput & { category: string | null }): string | undefined {
  if (target && c.category && familyOf(target) === familyOf(c.category)) {
    const d = typeDef(target);
    const film = (c.format ?? '').trim().toLowerCase() === 'movie';
    const kindFits = d.family !== 'screen' || film === (d.kind === 'one-shot');
    const country = (c.country ?? '').trim().toUpperCase();
    // His own country category needs a known match; a built-in one (Manhwa = KR…) only refuses a
    // country it names otherwise (a Korean work never lands in Manhua; an unknown country still fits).
    const named = (d.origin ?? []).map((o) => o.toUpperCase());
    const originFits = !named.length || (isBuiltin(d.name) ? !country || named.includes(country) : named.includes(country));
    if (kindFits && originFits) return target;
  }
  return c.category ?? target ?? undefined;
}

/** The type values the media-search edge accepts (anything else is a 400). */
export type EdgeType = 'manga' | 'manhwa' | 'manhua' | 'anime' | 'series' | 'kdrama' | 'jdrama' | 'movie';

/**
 * What to send the edge as `type` for a category: a built-in's own name, or for
 * one of HIS categories the built-in it behaves like (family + kind + origin):
 * a KR comic → manhwa, a CN/TW/HK comic → manhua, other comics → manga; anime →
 * anime; a screen one-shot → movie, KR → kdrama, JP → jdrama, else series. Never
 * the custom name (the edge answers 400). A novel / other / unknown category
 * borrows from the linked `source` (a detail call always has one); without one,
 * null: nothing to ask.
 */
export function edgeTypeOf(type: string | null | undefined, source?: string | null): EdgeType | null {
  const builtin = BUILTIN_TYPES.find((b) => key(b.name) === key(type) && b.family !== 'novel');
  if (builtin) return key(builtin.name) as EdgeType;
  const d = typeDef(type);
  const origin = (d.origin ?? []).map((c) => c.toUpperCase());
  if (d.family === 'comic') return origin.includes('KR') ? 'manhwa' : origin.some((c) => ['CN', 'TW', 'HK'].includes(c)) ? 'manhua' : 'manga';
  if (d.family === 'anime') return 'anime';
  if (d.family === 'screen') return d.kind === 'one-shot' ? 'movie' : origin.includes('KR') ? 'kdrama' : origin.includes('JP') ? 'jdrama' : 'series';
  switch (source) {
    case 'tmdb': return d.kind === 'one-shot' ? 'movie' : 'series';
    case 'tvmaze': return 'series'; // TVmaze lists shows only
    case 'anilist': case 'jikan': return d.kind === 'chapters' ? 'manga' : 'anime';
    case 'mangaupdates': case 'mangadex': return 'manga';
    default: return null;
  }
}

/** Whether anything searches for this type (false: other). */
export const isSearchable = (type: string | null | undefined): boolean => sourcesFor(type).length > 0;

/**
 * The search scope of the category he's standing in: its family when a leg
 * covers it, 'all' for a type nobody defined, null when nothing searches it
 * (the add sheet then offers only "add by name").
 */
export function searchScopeOf(type: string | null | undefined): SearchFamily | 'all' | null {
  if (!isSearchable(type)) return null;
  const f = familyOf(type);
  return f && (SEARCH_FAMILIES as readonly string[]).includes(f) ? (f as SearchFamily) : 'all';
}

/** The parts of a search candidate inferType reads (media-sources Candidate fits). */
export interface InferInput {
  /** What the source says it is: comic | novel | anime | screen | other. */
  medium: string;
  format: string | null;
  country: string | null;
}

// 'other' is never inferred: it is his word for "no source fits", not a medium.
const MEDIUM_FAMILY: Record<string, TypeFamily> = { comic: 'comic', anime: 'anime', screen: 'screen', novel: 'novel' };

/**
 * The category a tapped search result most likely belongs in, from the defined
 * types (custom ones included): its family first, then a format named like the
 * type, then a type made in the candidate's country over a generic one. Anime
 * from CN is "Donghua" if he has that category, else "Anime". A light novel goes
 * to his novel category when he has one. Null when no type fits: the caller asks.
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
    // One of HIS categories is only suggested when it fits this result: one with a country only
    // for a result made there (a CN anime category never takes a Japanese show, nor one whose
    // country is unknown); one without a country only where no built-in covers the family (novels).
    if (!isBuiltin(d.name)) {
      const madeThere = !!country && !!d.origin?.map((o) => o.toUpperCase()).includes(country);
      if (d.origin?.length ? !madeThere : BUILTIN_TYPES.some((x) => x.family === family)) continue;
    }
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

/** A name of his that says where its works are made, when he set no "Made in" (offered only, never routed to). */
const NAMED_ORIGIN: Record<string, readonly string[]> = { donghua: ['CN'] };

/**
 * His own categories a result could go in instead of `landed`: same family and
 * kind (a film only into a single-count one), made where the result was made
 * (his "Made in", else a name that says it: Donghua = CN). A one-tap choice on
 * the row ("→ Donghua"); the default landing never changes (pure).
 */
export function otherLandings(c: InferInput, landed: string | null | undefined): string[] {
  const family = MEDIUM_FAMILY[c.medium];
  const country = (c.country ?? '').trim().toUpperCase();
  if (!family || !country) return [];
  const film = (c.format ?? '').trim().toLowerCase() === 'movie';
  return defs.filter((d) => {
    if (isBuiltin(d.name) || d.family !== family || key(d.name) === key(landed)) return false;
    if (family === 'screen' && film !== (d.kind === 'one-shot')) return false;
    const made = d.origin?.length ? d.origin : NAMED_ORIGIN[key(d.name)] ?? [];
    return made.some((o) => o.toUpperCase() === country);
  }).map((d) => d.name);
}
