// GET ?action=related&source=anilist|mangaupdates&id — "More like this" for one of his linked titles.
//
// Read-only: no table is written, nothing is logged but failures. AniList: one request for the
// work's recommendations (adult works dropped by flag and genre). MangaUpdates: the series'
// recommendations, then one paced /series/{id} per pick (≤ RELATED_VERIFY) so the shared adult
// filter runs on each; a pick that can't be checked is left out, never shown unchecked.
// Owner rule: he must hold a title linked to this work (the edge reads media_tracker with the
// service role, so the check is done here, not by RLS). Answers are cached per isolate for 10 min.
// No Deno APIs or URL imports: Vitest covers this file directly (related.test.ts).
import { hasAdultGenre } from './adult.ts';

export type RelatedSource = 'anilist' | 'mangaupdates';
export type RelatedKind = 'anime' | 'comic' | 'novel';
export type RelatedState = 'ok' | 'empty' | 'rate_limited' | 'unavailable';

export interface RelatedItem {
  source: RelatedSource;
  id: string;
  title: string;
  kind: RelatedKind;
  /** "TV", "Movie", "Manhwa", "Novel"… as the Add flow words it; null when unknown. */
  format: string | null;
  country: string | null;
  year: number | null;
  cover: string | null;
}

export interface RelatedAnswer { state: RelatedState; items: RelatedItem[]; retry_after?: number }

/** Up to this many go back: the client drops what's already in his library and shows 6. */
export const RELATED_MAX = 12;
/** MangaUpdates picks checked one by one (paced 250 ms apart in source-fetch). */
export const RELATED_VERIFY = 10;
export const RELATED_TTL_MS = 10 * 60_000;
const CACHE_MAX = 200;

const ID_RE: Record<RelatedSource, RegExp> = { anilist: /^\d{1,10}$/, mangaupdates: /^\d{1,20}$/ };
const UA = { 'User-Agent': 'NoteHaven/1.0 (personal media tracker)' };

// Upstream payloads are untyped JSON, read defensively (as v2.ts does).
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

export interface RelatedDeps {
  /** The signed-in user (null for anon / service role: refused). */
  userId: string | null;
  pacedFetch: (source: string, input: string, init?: RequestInit) => Promise<Response>;
  /** He holds a title linked to (source, id). Errors count as no. */
  owns: (userId: string, source: RelatedSource, id: string) => Promise<boolean>;
  now?: () => number;
}

// ---------------------------------------------------------------------------
// Parsing (pure)
// ---------------------------------------------------------------------------

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const year = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseInt(v, 10) : NaN;
  return Number.isInteger(n) && n > 1800 && n < 3000 ? n : null;
};

const ANIME_FORMAT: Record<string, string> = { TV: 'TV', TV_SHORT: 'TV Short', MOVIE: 'Movie', SPECIAL: 'Special', OVA: 'OVA', ONA: 'ONA', MUSIC: 'Music' };
const COMIC_BY_COUNTRY: Record<string, string> = { JP: 'Manga', KR: 'Manhwa', CN: 'Manhua', TW: 'Manhua' };

/** One AniList recommendation node's media → an item, or null (adult, gone, untitled). */
export function aniListItem(m: Loose | null | undefined): RelatedItem | null {
  if (!m || m.isAdult === true || hasAdultGenre(m.genres)) return null;
  const id = m.id != null ? String(m.id) : '';
  const title = str(m.title?.english) ?? str(m.title?.romaji);
  if (!ID_RE.anilist.test(id) || !title) return null;
  const country = str(m.countryOfOrigin);
  const kind: RelatedKind = m.type === 'ANIME' ? 'anime' : m.format === 'NOVEL' ? 'novel' : 'comic';
  const format = kind === 'anime' ? ANIME_FORMAT[m.format] ?? null
    : kind === 'novel' ? 'Novel'
    : m.format === 'ONE_SHOT' ? 'One-shot' : (country && COMIC_BY_COUNTRY[country]) ?? 'Manga';
  return {
    source: 'anilist', id, title, kind, format, country, year: year(m.startDate?.year),
    cover: str(m.coverImage?.large) ?? str(m.coverImage?.medium),
  };
}

/** AniList's answer → its recommendations, best rated first, adult and duplicates dropped. */
export function parseAniListRecs(body: Loose | null | undefined, selfId?: string): RelatedItem[] {
  const nodes = (body?.data?.Media?.recommendations?.nodes ?? []) as Loose[];
  const seen = new Set<string>(selfId ? [selfId] : []);
  const out: RelatedItem[] = [];
  for (const n of [...nodes].sort((a, b) => (Number(b?.rating) || 0) - (Number(a?.rating) || 0))) {
    if ((Number(n?.rating) || 0) <= 0) continue; // voted down or unrated: not a recommendation
    const it = aniListItem(n?.mediaRecommendation);
    if (!it || seen.has(it.id)) continue;
    seen.add(it.id);
    out.push(it);
    if (out.length >= RELATED_MAX) break;
  }
  return out;
}

/** A MangaUpdates series → its recommendation ids, heaviest first (category picks after). */
export function muRecIds(body: Loose | null | undefined, selfId?: string): string[] {
  const pick = (list: unknown) => (Array.isArray(list) ? list as Loose[] : [])
    .map((r) => ({ id: r?.series_id != null ? String(r.series_id) : '', w: Number(r?.weight) || 0 }))
    .filter((r) => ID_RE.mangaupdates.test(r.id))
    .sort((a, b) => b.w - a.w)
    .map((r) => r.id);
  const seen = new Set<string>(selfId ? [selfId] : []);
  return [...pick(body?.recommendations), ...pick(body?.category_recommendations)]
    .filter((id) => (seen.has(id) ? false : (seen.add(id), true)));
}

const MU_COUNTRY: Record<string, string> = { manga: 'JP', manhwa: 'KR', manhua: 'CN' };

/** A MangaUpdates /series/{id} answer → an item, or null (adult by genre, untitled). */
export function muItem(full: Loose | null | undefined): RelatedItem | null {
  if (!full || hasAdultGenre(full.genres)) return null;
  const id = full.series_id != null ? String(full.series_id) : '';
  const title = str(full.title);
  if (!ID_RE.mangaupdates.test(id) || !title) return null;
  const type = str(full.type);
  const kind: RelatedKind = /novel/i.test(type ?? '') ? 'novel' : 'comic';
  return {
    source: 'mangaupdates', id, title, kind,
    format: kind === 'novel' ? 'Novel' : type,
    country: MU_COUNTRY[(type ?? '').toLowerCase()] ?? null,
    year: year(full.year),
    cover: str(full.image?.url?.original) ?? str(full.image?.url?.thumb),
  };
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

class Limited extends Error { constructor(public retryAfter: number | undefined) { super('rate_limited'); } }

async function okJson(res: Response): Promise<Loose> {
  if (res.status === 429) {
    const ra = parseInt(res.headers.get('Retry-After') || '', 10);
    throw new Limited(Number.isFinite(ra) && ra > 0 ? ra : undefined);
  }
  if (!res.ok) throw new Error(`status ${res.status}`);
  return await res.json() as Loose;
}

const ANILIST_QUERY = `query ($id: Int) { Media(id: $id, isAdult: false) { id
  recommendations(perPage: 20, sort: [RATING_DESC, ID]) { nodes { rating mediaRecommendation {
    id type format countryOfOrigin isAdult genres title { romaji english } coverImage { large medium } startDate { year } } } } } }`;

async function fromAniList(d: RelatedDeps, id: string): Promise<RelatedItem[]> {
  const res = await d.pacedFetch('anilist', 'https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: ANILIST_QUERY, variables: { id: Number(id) } }),
  });
  const body = await okJson(res);
  if (body?.errors && !body?.data) throw new Error('anilist error');
  return parseAniListRecs(body, id);
}

async function muSeries(d: RelatedDeps, id: string): Promise<Loose> {
  const res = await d.pacedFetch('mangaupdates', `https://api.mangaupdates.com/v1/series/${encodeURIComponent(id)}`, {
    headers: { Accept: 'application/json', ...UA },
  });
  return okJson(res);
}

async function fromMangaUpdates(d: RelatedDeps, id: string): Promise<RelatedItem[]> {
  const self = await muSeries(d, id);
  // His own work is explicit: no picks at all (the sheet shows nothing).
  if (hasAdultGenre(self?.genres)) return [];
  const ids = muRecIds(self, id).slice(0, RELATED_VERIFY);
  // Each pick is checked on its own page (genres); one that can't be read is left out.
  const checked = await Promise.all(ids.map((rid) => muSeries(d, rid).then(muItem, (e) => {
    if (e instanceof Limited) throw e;
    return null;
  })));
  return checked.filter((x): x is RelatedItem => !!x).slice(0, RELATED_MAX);
}

const cache = new Map<string, { at: number; answer: RelatedAnswer }>();
/** Tests only. */
export const clearRelatedCache = () => cache.clear();

export async function related(d: RelatedDeps, source: RelatedSource, id: string): Promise<RelatedAnswer> {
  const now = (d.now ?? Date.now)();
  const key = `${source}:${id}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < RELATED_TTL_MS) return hit.answer;
  let answer: RelatedAnswer;
  try {
    const items = source === 'anilist' ? await fromAniList(d, id) : await fromMangaUpdates(d, id);
    answer = { state: items.length ? 'ok' : 'empty', items };
  } catch (e) {
    if (e instanceof Limited) return { state: 'rate_limited', items: [], ...(e.retryAfter ? { retry_after: e.retryAfter } : {}) };
    console.error(`related ${source}:`, e instanceof Error ? e.message : String(e));
    return { state: 'unavailable', items: [] };
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: now, answer });
  return answer;
}

/** The action: validate, check he owns the link, answer. Always JSON; 200 unless the request is wrong. */
export async function handleRelated(url: URL, cors: Record<string, string>, d: RelatedDeps): Promise<Response> {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (!d.userId) return json({ error: 'Sign in required' }, 401);
  const source = url.searchParams.get('source') as RelatedSource;
  const id = (url.searchParams.get('id') || '').trim();
  if (!(source in ID_RE) || !ID_RE[source].test(id)) return json({ action: 'related', error: 'source (anilist or mangaupdates) and a valid id are required' }, 400);
  let mine = false;
  try { mine = await d.owns(d.userId, source, id); } catch { mine = false; }
  if (!mine) return json({ action: 'related', error: 'not_yours' }, 403);
  return json({ action: 'related', source, id, ...(await related(d, source, id)) });
}
