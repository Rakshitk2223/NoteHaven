// The add box's brain: "Find or add a title" (PURE: no Supabase, no network of
// its own; the search adapter is handed in. Vitest-covered).
//
// One box, three kinds of answer, in this order:
//   1. library  his own titles matching what he typed: local, instant, from 1 character
//   2. results  source hits from every family at once (no category picked first);
//               each says which category it would land in (media-types inferType)
//   3. bare     "Save as typed": always there once he's typed something
//
// Rules: sources are asked from MIN_CHARS characters, after a short pause;
// results never carry across queries (a change clears them at once); a late
// answer for an older query never paints; retry() re-asks only what failed and
// keeps what worked. While a search is live the update pass and the linker
// wait (source-yield.ts): his search wins.

import type { Candidate, LegOutcome, MediaSource, SearchLeg, ShowExtras, SourceState, TypelessSearchAdapter } from '@/lib/media-sources';
import type { EdgeFailure } from '@/lib/edge-function';
import { familyOf, findType, inferType, kindOf, sourcesFor, type SearchFamily } from '@/lib/media-types';
import { typeFit } from '@/lib/media-match';
import { normalizeTitle } from '@/lib/title-match';
import { holdSourcesForSearch } from '@/lib/source-yield';

export const MIN_CHARS = 2;
export const SEARCH_DEBOUNCE_MS = 400;
export const LIBRARY_HITS_MAX = 6;
// Novels last, in every search (his ask, 2026-12-20): a work's manhua, donghua and novel side by side.
const ALL_LEGS: readonly SearchLeg[] = ['comic', 'anime', 'tv', 'film', 'novel'];

/** Where the box searches: the family of the category he's standing in, or everything (one tap). */
export type SearchScope = 'all' | SearchFamily;
const LEGS_OF: Record<SearchScope, readonly SearchLeg[]> = {
  all: ALL_LEGS,
  comic: ['comic'],
  anime: ['anime'],
  screen: ['tv', 'film'],
  novel: ['novel'],
};
const FAMILY_OF_LEG: Record<SearchLeg, SearchFamily> = { comic: 'comic', anime: 'anime', tv: 'screen', film: 'screen', novel: 'novel' };
const GROUP_ORDER: readonly SearchFamily[] = ['comic', 'anime', 'screen', 'novel'];

/** The source results grouped by kind, for labelled sections ("Comics", "Anime", "TV & film"). */
export interface ResultGroup { family: SearchFamily; results: AddCandidate[] }

/** What a lane (one source within one leg) is doing, in his words. */
export type LaneStatus =
  | 'searching'
  | 'found'
  /** Answered, nothing matched. */
  | 'nothing'
  /** Rate-limited; retryAfterMs when the source said how long. */
  | 'busy'
  /** Errored, unavailable, signed out or a server fault (see `failure`). */
  | 'down'
  /** No answer in time. */
  | 'timeout';

export interface LaneState {
  /** `${leg}:${source}` */
  id: string;
  leg: SearchLeg;
  source: MediaSource;
  status: LaneStatus;
  count: number;
  retryAfterMs?: number;
  /** For 'down' after a failed call: unauthenticated means "sign in again", not "try later". */
  failure?: EdgeFailure;
}

/** A row from his library, as much as the box needs. */
export interface LibraryEntry {
  id: number;
  title: string;
  type: string | null;
  source?: string | null;
  source_id?: string | null;
  /** 'linked' when it already follows a source; anything else = not linked. */
  link_status?: string | null;
}

export type AddCandidate = Candidate & ShowExtras & {
  lane: string;
  /** Where it would land: a category name, or null (a novel: the UI asks). */
  category: string | null;
  /** Already tracked (this very source entry, or a same-named title that's linked): open it, never add. */
  inLibraryId?: number;
  /** A same-named title of his of the same kind that ISN'T linked: "Link to yours" links it instead of adding a duplicate. */
  linkToId?: number;
  /** The same work, also found on these sources (merged into this row). */
  alsoOn?: MediaSource[];
};

/**
 * Comics: one row per WORK. The same title from AniList, MangaUpdates and
 * MangaDex (same normalised title or a shared alt title, years within one)
 * becomes one row: the source that ranks first for that category wins, the
 * others go in `alsoOn`, and a library match on any of them carries over (pure).
 */
export function mergeWorks(list: readonly AddCandidate[], opts: { sameYear?: boolean } = {}): AddCandidate[] {
  const out: AddCandidate[] = [];
  const names = (c: AddCandidate) => new Set([c.title, ...c.alt_titles].map(normalizeTitle).filter(Boolean));
  // Shows (TMDB + TVmaze): the same title AND the same known year, or they stay apart (remakes share names).
  const near = (a: number | null, b: number | null) => (opts.sameYear
    ? a != null && b != null && a === b
    : a == null || b == null || Math.abs(a - b) <= 1);
  const rank = (c: AddCandidate) => { const i = sourcesFor(c.category).indexOf(c.source as never); return i < 0 ? 99 : i; };
  for (const c of list) {
    const mine = names(c);
    const i = out.findIndex((o) => o.medium === c.medium && near(o.year, c.year)
      && (normalizeTitle(o.title) === normalizeTitle(c.title) || [...names(o)].some((n) => mine.has(n))));
    if (i < 0) { out.push(c); continue; }
    const o = out[i];
    const [win, lose] = rank(c) < rank(o) ? [c, o] : [o, c];
    out[i] = {
      ...win,
      alsoOn: [...new Set([...(win.alsoOn ?? []), lose.source, ...(lose.alsoOn ?? [])])].filter((x) => x !== win.source)
        .sort((a, b) => { const o = sourcesFor(win.category); const ia = o.indexOf(a as never), ib = o.indexOf(b as never); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); }) as MediaSource[],
      ...(win.inLibraryId == null && lose.inLibraryId != null ? { inLibraryId: lose.inLibraryId } : {}),
      ...(win.linkToId == null && lose.linkToId != null && (win.inLibraryId ?? lose.inLibraryId) == null ? { linkToId: lose.linkToId } : {}),
    };
  }
  return out;
}

export interface AddSearchState<T extends LibraryEntry = LibraryEntry> {
  /** As typed. */
  query: string;
  /** idle: empty box · short: under MIN_CHARS (library only) · searching · settled: every lane answered. */
  phase: 'idle' | 'short' | 'searching' | 'settled';
  library: T[];
  /** Empty unless sources were asked for this query. */
  lanes: LaneState[];
  results: AddCandidate[];
  /** `results` by kind, in a fixed order; only kinds the scope asked, empty ones included while searching. */
  groups: ResultGroup[];
  scope: SearchScope;
  /** "Save as typed — Enter": the trimmed title and the category it would get. */
  bare: { title: string; category: string } | null;
  /** Some lane failed in a way retry() can help with. */
  canRetry: boolean;
}

export interface AddSearchDeps {
  adapter: TypelessSearchAdapter;
  /** The category a bare save gets (his last one). */
  defaultCategory: () => string;
  /** Initial scope. Default 'all'. */
  scope?: SearchScope;
  debounceMs?: number;
  minChars?: number;
  limit?: number;
  schedule?: (fn: () => void, ms: number) => () => void;
  holdSources?: () => () => void;
}

export interface AddSearch<T extends LibraryEntry = LibraryEntry> {
  getState(): AddSearchState<T>;
  subscribe(fn: (s: AddSearchState<T>) => void): () => void;
  setQuery(q: string): void;
  /** His library (refresh when it changes); re-filters the current query. */
  setLibrary(rows: readonly T[]): void;
  /** Narrow to a family or widen to everything; re-asks for the current query. */
  setScope(scope: SearchScope): void;
  /** Re-ask only the legs with a failed lane; what worked stays. */
  retry(): void;
  /** Stop everything, let go of the sources and empty the box (it closed). Usable again after. */
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/**
 * A title as the "is it in his list" checks compare it: normalised (case,
 * accents, punctuation, a leading article) with the spaces taken out too, so
 * "Ocean's Eleven", "Oceans Eleven" and "The Oceans-Eleven" are one title.
 */
export const titleKey = (s: string | null | undefined): string => normalizeTitle(s).replace(/ /g, '');

/** His titles matching `q`: title starts-with first, then contains; normalised (case, accents, punctuation, spaces). */
export function matchLibrary<T extends LibraryEntry>(rows: readonly T[], q: string, max = LIBRARY_HITS_MAX): T[] {
  const n = titleKey(q);
  if (!n) return [];
  const starts: T[] = [];
  const contains: T[] = [];
  for (const r of rows) {
    const t = titleKey(r.title);
    if (t.startsWith(n)) starts.push(r);
    else if (t.includes(n)) contains.push(r);
  }
  const byLen = (a: T, b: T) => a.title.length - b.title.length;
  return [...starts.sort(byLen), ...contains.sort(byLen)].slice(0, max);
}

const edgeLane = (s: SourceState, count: number, reason?: string): LaneStatus =>
  s === 'ok' ? (count > 0 ? 'found' : 'nothing')
    : s === 'empty' ? 'nothing'
      : s === 'rate_limited' ? 'busy'
        : s === 'error' && reason === 'timeout' ? 'timeout'
          : 'down';

const failedLane = (reason: EdgeFailure): LaneStatus =>
  reason === 'timeout' ? 'timeout' : reason === 'rate_limited' ? 'busy' : 'down';

const isFailed = (s: LaneStatus) => s === 'busy' || s === 'down' || s === 'timeout';

/** A fan doujinshi (MangaUpdates' type), not the work itself. */
export const isDoujin = (c: { format?: string | null }): boolean => /doujin/i.test(c.format ?? '');
/** He's looking for one: the query says "dj" or "doujin". */
export const asksForDoujin = (q: string): boolean => /(^|[^\p{L}])(dj|doujin)/iu.test(q);

const COMIC_BY_COUNTRY: Record<string, string> = { KR: 'Manhwa', CN: 'Manhua', TW: 'Manhua', HK: 'Manhua', JP: 'Manga' };

/**
 * What a result IS, in the source's own terms (pure): never the category he's
 * standing in (that's only where a pick lands, and the sheet says so). A comic
 * by its format, else its country; anime; a film or a TV show; a novel.
 */
export function workLabel(c: { medium: string; format: string | null; country: string | null }): string {
  const f = (c.format ?? '').trim();
  if (c.medium === 'comic') {
    const named = findType(f);
    const byCountry = COMIC_BY_COUNTRY[(c.country ?? '').toUpperCase()];
    // A source calling a Korean work "Manhua": the country wins over a country-kind label.
    if (named && named.family === 'comic' && !(byCountry && Object.values(COMIC_BY_COUNTRY).includes(named.name) && named.name !== byCountry)) return named.name;
    return byCountry ?? (f || 'Comic');
  }
  if (c.medium === 'anime') return /movie/i.test(f) ? 'Anime film' : 'Anime';
  if (c.medium === 'screen') return /^movie$/i.test(f) ? 'Film' : 'TV';
  if (c.medium === 'novel') return 'Novel';
  return f || 'Other';
}

/**
 * Under a category made for countries (KDrama, JDrama, his Donghua…): works
 * made there first, inside each kind, keeping close matches last and the
 * order otherwise (pure). Any other category: unchanged.
 */
export function preferOrigin(groups: readonly ResultGroup[], target: string | null): ResultGroup[] {
  const origin = (findType(target)?.origin ?? []).map((o) => o.toUpperCase());
  if (!origin.length) return [...groups];
  const rank = (c: AddCandidate) => (c.close ? 2 : origin.includes((c.country ?? '').toUpperCase()) ? 0 : 1);
  return groups.map((g) => ({ ...g, results: g.results.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c) }));
}

/**
 * His own titles the box matched, split for a category (pure): those of the
 * category's kind of work go on top; the rest go below the results under
 * "Also in your list". On All (no target) everything is on top.
 */
export function splitLibraryHits<T extends LibraryEntry>(hits: readonly T[], target: string | null): { top: T[]; also: T[] } {
  if (!target) return { top: [...hits], also: [] };
  const kind = (t: string | null | undefined) => {
    const f = familyOf(t);
    return f === 'comic' ? 'read' : f === 'anime' || f === 'screen' ? 'video' : f ?? `type:${(t ?? '').toLowerCase()}`;
  };
  const mine = kind(target);
  return { top: hits.filter((h) => kind(h.type) === mine), also: hits.filter((h) => kind(h.type) !== mine) };
}

/** Library lookups for "already tracked": by source id, else same title in the same category. */
/** Titles match within a KIND (comics, anime, screen…), not only the exact category: "Naruto" in Anime meets a Naruto result. */
const kindKey = (type: string | null | undefined) => (familyOf(type) ?? `type:${(type ?? '').toLowerCase()}`);

export type LibraryMatch = { open: number } | { link: number };

/** His library as a lookup for results (exported for tests). */
export function libraryIndex(rows: readonly LibraryEntry[]) {
  const bySource = new Map<string, number>();
  const byTitle = new Map<string, LibraryEntry>();
  for (const r of rows) {
    if (r.source && r.source_id && r.link_status === 'linked') bySource.set(`${r.source}:${r.source_id}`, r.id);
    const k = `${titleKey(r.title)}|${kindKey(r.type)}`;
    // Prefer a linked row when two share a name.
    if (!byTitle.has(k) || r.link_status === 'linked') byTitle.set(k, r);
  }
  return (c: Pick<Candidate, 'source' | 'source_id' | 'title' | 'alt_titles'>, category: string | null): LibraryMatch | undefined => {
    const hit = bySource.get(`${c.source}:${c.source_id}`);
    if (hit !== undefined) return { open: hit };
    if (!category) return undefined;
    for (const t of [c.title, ...c.alt_titles]) {
      const r = byTitle.get(`${titleKey(t)}|${kindKey(category)}`);
      if (r) return r.link_status === 'linked' ? { open: r.id } : { link: r.id };
    }
    return undefined;
  };
}

const matchFields = (m: LibraryMatch | undefined): { inLibraryId?: number; linkToId?: number } =>
  !m ? {} : 'open' in m ? { inLibraryId: m.open } : { linkToId: m.link };

// ---------------------------------------------------------------------------
// The controller
// ---------------------------------------------------------------------------

export function createAddSearch<T extends LibraryEntry = LibraryEntry>(deps: AddSearchDeps): AddSearch<T> {
  const debounceMs = deps.debounceMs ?? SEARCH_DEBOUNCE_MS;
  const minChars = deps.minChars ?? MIN_CHARS;
  const schedule = deps.schedule ?? ((fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); });
  const holdSources = deps.holdSources ?? (() => holdSourcesForSearch());

  let library: readonly T[] = [];
  let findInLibrary = libraryIndex([]);
  let state: AddSearchState<T> = { query: '', phase: 'idle', library: [], lanes: [], results: [], groups: [], scope: deps.scope ?? 'all', bare: null, canRetry: false };
  const legsNow = () => LEGS_OF[state.scope];
  /** One leg's rows; comics merged to one row per work, and a show on TMDB and TVmaze to one row (TMDB first). */
  const rowsOf = (l: SearchLeg) => (l === 'comic' ? mergeWorks(byLeg.get(l) ?? [])
    : l === 'tv' ? mergeWorks(byLeg.get(l) ?? [], { sameYear: true })
      : byLeg.get(l) ?? []);
  const groupsOf = (legs: readonly SearchLeg[]): ResultGroup[] => GROUP_ORDER
    .filter((f) => legs.some((l) => FAMILY_OF_LEG[l] === f))
    .map((family) => ({ family, results: legs.filter((l) => FAMILY_OF_LEG[l] === family).flatMap(rowsOf) }));
  /** Candidates per leg for the current query (results = these, in leg order). */
  let byLeg = new Map<SearchLeg, AddCandidate[]>();
  let gen = 0;
  let cancelDebounce: (() => void) | null = null;
  /** In-flight calls for the current query: one controller per leg. */
  const inflight = new Map<SearchLeg, AbortController>();
  let release: (() => void) | null = null;
  const subs = new Set<(s: AddSearchState<T>) => void>();

  const emit = (patch: Partial<AddSearchState<T>>) => {
    state = { ...state, ...patch };
    for (const fn of subs) { try { fn(state); } catch { /* a bad subscriber can't break the box */ } }
  };
  const hold = () => { release ??= holdSources(); };
  const letGo = () => { release?.(); release = null; };
  const abortAll = () => { for (const c of inflight.values()) c.abort(); inflight.clear(); };

  const derived = (lanes: LaneState[]) => {
    const results = legsNow().flatMap(rowsOf);
    const answered = lanes.length > 0 && lanes.every((l) => l.status !== 'searching');
    return {
      lanes,
      results,
      groups: groupsOf(legsNow()),
      phase: lanes.length === 0 ? state.phase : answered ? 'settled' as const : 'searching' as const,
      canRetry: answered && lanes.some((l) => isFailed(l.status)),
    };
  };

  const toCandidates = (leg: SearchLeg, list: Array<Omit<Candidate, 'fit'> & ShowExtras>): AddCandidate[] => {
    const seen = new Set<string>();
    const out: AddCandidate[] = [];
    const wantsDoujin = asksForDoujin(state.query);
    for (const c of list) {
      const key = `${c.source}:${c.source_id}`;
      if (seen.has(key)) continue;
      // Fan doujinshi clutter a comic search: only when he asks for them ("dj", "doujin").
      if (!wantsDoujin && isDoujin(c)) continue;
      seen.add(key);
      const category = inferType(c);
      out.push({
        ...c,
        lane: `${leg}:${c.source}`,
        category,
        fit: category ? typeFit(c, category) : 'mismatch',
        ...matchFields(findInLibrary(c, category)),
      });
    }
    return out;
  };

  /**
   * Fold one leg's answer in. Per source: a lane that answers takes the fresh
   * results; on a retry, a source that worked before and fails now keeps its
   * old lane and results (re-asking never loses what he could already see).
   */
  const apply = (leg: SearchLeg, outcome: LegOutcome, keepOk: boolean, silent = false) => {
    const prev = byLeg.get(leg) ?? [];
    const fresh = outcome.ok ? toCandidates(leg, outcome.candidates) : [];
    const takeFresh = new Set<MediaSource>();
    const lanes = state.lanes.map((lane): LaneState => {
      if (lane.leg !== leg) return lane;
      const workedBefore = keepOk && lane.status !== 'searching';
      let next: LaneState;
      if (outcome.ok === false) {
        next = {
          id: lane.id, leg, source: lane.source, status: failedLane(outcome.reason), count: 0, failure: outcome.reason,
          ...(outcome.retryAfterMs !== undefined ? { retryAfterMs: outcome.retryAfterMs } : {}),
        };
      } else {
        const s = outcome.sources.find((x) => x.source === lane.source);
        // An early answer without this source: it's still searching (rows and lane kept).
        if (!s && outcome.partial) return lane;
        const count = fresh.filter((c) => c.source === lane.source).length;
        const status: LaneStatus = s ? edgeLane(s.state, count, s.reason) : count > 0 ? 'found' : 'nothing';
        const wait = (s as { retryAfterMs?: number } | undefined)?.retryAfterMs;
        next = { id: lane.id, leg, source: lane.source, status, count, ...(status === 'busy' && wait !== undefined ? { retryAfterMs: wait } : {}) };
      }
      if (workedBefore && isFailed(next.status)) return lane;
      if (!isFailed(next.status)) takeFresh.add(lane.source);
      return next;
    });
    const order = deps.adapter.sourcesOf(leg);
    byLeg.set(leg, order.flatMap((src) => (takeFresh.has(src) ? fresh : prev).filter((c) => c.source === src)));
    const next = derived(lanes);
    if (silent) { state = { ...state, ...next }; return; }
    emit(next);
    if (next.phase === 'settled') letGo();
  };

  /** One adapter call for all these legs (find answers them together; the fan-out per leg). */
  const run = (q: string, legs: readonly SearchLeg[], myGen: number, keepOk: boolean) => {
    hold();
    for (const leg of legs) inflight.get(leg)?.abort();
    const ctrl = new AbortController();
    for (const leg of legs) inflight.set(leg, ctrl);
    void deps.adapter.search(q, legs, {
      signal: ctrl.signal,
      limit: deps.limit,
      onLeg: (leg, outcome) => {
        // A late answer for an older query, a leg it wasn't asked, or one re-asked since: dropped.
        if (myGen !== gen || ctrl.signal.aborted || !legs.includes(leg) || inflight.get(leg) !== ctrl) return;
        if (outcome.ok === false && outcome.reason === 'aborted') return;
        // An early answer paints what's in; the leg is still out until its complete answer.
        if (!(outcome.ok && outcome.partial)) inflight.delete(leg);
        apply(leg, outcome, keepOk);
      },
    }).catch(() => {
      if (myGen !== gen || ctrl.signal.aborted) return;
      for (const leg of legs) if (inflight.get(leg) === ctrl) { inflight.delete(leg); apply(leg, { ok: false, reason: 'network' }, keepOk); }
    });
  };

  const lanesFor = (legs: readonly SearchLeg[]): LaneState[] =>
    legs.flatMap((leg) => deps.adapter.sourcesOf(leg).map((source) => ({ id: `${leg}:${source}`, leg, source, status: 'searching' as const, count: 0 })));

  const bareFor = (q: string) => {
    const title = q.trim().replace(/\s+/g, ' ');
    return title ? { title, category: deps.defaultCategory() } : null;
  };

  /** A new query (or scope): clear, abort, and ask again after the pause. */
  const restart = (q: string, force = false) => {
    if (!force && q === state.query) return;
    gen += 1;
    cancelDebounce?.(); cancelDebounce = null;
    abortAll();
    byLeg = new Map();
    const trimmed = q.trim();
    const base = { query: q, library: matchLibrary(library, trimmed), results: [], groups: [], bare: bareFor(q), canRetry: false };
    if (!trimmed) { letGo(); emit({ ...base, phase: 'idle', lanes: [] }); return; }
    if (trimmed.length < minChars) { letGo(); emit({ ...base, phase: 'short', lanes: [] }); return; }
    const legs = legsNow();
    // Answers already in hand (he typed this a moment ago): paint them now, no pause, no request.
    const known = deps.adapter.peek?.(trimmed, legs);
    if (known) {
      // Seeded without an emit: subscribers see the settled answer only, never a "searching" frame.
      state = { ...state, ...base, phase: 'searching', lanes: lanesFor(legs), groups: groupsOf(legs) };
      for (const leg of legs) apply(leg, known.get(leg)!, false, true);
      emit({});
      return;
    }
    // Typing counts: the background passes wait from the first keystroke, not after the pause.
    hold();
    emit({ ...base, phase: 'searching', lanes: lanesFor(legs), groups: groupsOf(legs) });
    const myGen = gen;
    cancelDebounce = schedule(() => {
      cancelDebounce = null;
      if (myGen !== gen) return;
      // Answers that arrived meanwhile (the device's saved searches load as the box opens).
      const late = deps.adapter.peek?.(trimmed, legs);
      if (late) { for (const leg of legs) apply(leg, late.get(leg)!, false); return; }
      run(trimmed, legs, myGen, false);
    }, debounceMs);
  };

  return {
    getState: () => state,
    subscribe(fn) { subs.add(fn); fn(state); return () => { subs.delete(fn); }; },

    setQuery(q) {
      if (q === state.query) return;
      restart(q);
    },

    setScope(scope) {
      if (scope === state.scope) return;
      state = { ...state, scope };
      restart(state.query, true);
    },

    setLibrary(rows) {
      library = rows;
      findInLibrary = libraryIndex(rows);
      const reindex = (list: AddCandidate[]) => list.map((c) => {
        const { inLibraryId: _old, linkToId: _oldLink, ...rest } = c;
        return { ...rest, ...matchFields(findInLibrary(c, c.category)) };
      });
      byLeg = new Map([...byLeg].map(([leg, list]) => [leg, reindex(list)]));
      emit({ library: matchLibrary(rows, state.query.trim()), results: legsNow().flatMap(rowsOf), groups: state.lanes.length ? groupsOf(legsNow()) : [] });
    },

    retry() {
      if (!state.canRetry) return;
      const legs = legsNow().filter((leg) => state.lanes.some((l) => l.leg === leg && isFailed(l.status)));
      if (!legs.length) return;
      const lanes = state.lanes.map((l) => (legs.includes(l.leg) && isFailed(l.status)
        ? { id: l.id, leg: l.leg, source: l.source, status: 'searching' as const, count: 0 }
        : l));
      emit({ lanes, phase: 'searching', canRetry: false });
      run(state.query.trim(), legs, gen, true);
    },

    dispose() {
      gen += 1;
      cancelDebounce?.(); cancelDebounce = null;
      abortAll();
      letGo();
      byLeg = new Map();
      // Subscribers stay: React StrictMode runs cleanup then setup again on the same controller.
      emit({ query: '', phase: 'idle', library: [], lanes: [], results: [], groups: [], bare: null, canRetry: false });
    },
  };
}

/**
 * What Enter does in the add box: exactly what the "Save as typed" row says,
 * and only when it's the thing on offer. Rows listed (a result, or one of his
 * own titles) → nothing (never auto-pick, never a duplicate); link mode → nothing
 * (it links, it doesn't add); an empty box → nothing (pure).
 */
export function enterAction(x: { query: string; rowsListed: number; linkMode: boolean }): 'save' | 'none' {
  if (x.linkMode || !x.query.trim()) return 'none';
  return x.rowsListed === 0 ? 'save' : 'none';
}

/**
 * The results as the add sheet lists them: a kind that holds his exact title
 * first, and inside each kind exact rows, then the rest in the source's order,
 * then close matches (never an exact row) under their own heading.
 */
export function orderResults(groups: readonly ResultGroup[], first: SearchFamily | null = null): ResultGroup[] {
  // A close match exists only when the search found nothing near his text first time
  // (the edge's relaxed pass): then it's likelier what he meant than the other rows.
  const rank = (c: AddCandidate) => (c.exact ? 0 : c.close ? 1 : 2);
  const out = groups.filter((g) => g.results.length).map((g) => ({
    ...g,
    results: g.results.map((c) => (c.exact && c.close ? { ...c, close: false } : c))
      .map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c),
  }));
  const hasExact = (g: ResultGroup) => g.results.some((c) => c.exact);
  // The kind of the category he's on leads; novels close the list (unless that's where he is).
  const place = (g: ResultGroup) => (g.family === first ? 0 : g.family === 'novel' ? 2 : 1);
  return out.map((g, i) => ({ g, i }))
    .sort((a, b) => place(a.g) - place(b.g) || Number(hasExact(b.g)) - Number(hasExact(a.g)) || a.i - b.i).map((x) => x.g);
}

/** A picked result is saved under the name on the row he tapped (or a name he chose); never the text he typed to find it. */
export const pickedTitle = (c: { title: string }, chosen?: string): string => (chosen ?? c.title).trim() || c.title;

/**
 * Link mode: the sheet is about ONE title of his. Every row is a source result
 * with "Link" (none says "In your list" or opens another title of his, even one
 * with the same name). The first row is labelled "Best match" whenever one
 * fits his title's kind (family and count: a film never for a drama): a single
 * exact-title match; else the top-ranked exact one; else the top-ranked result
 * of his kind. A close (typo) match never leads. Never linked without his tap.
 * Only works of his title's KIND are listed at all (comic, novel or video:
 * anime and TV are both video): a comic row under his Donghua is never a link.
 */
/** The kind of work a family is: read, novel or video (anime and screen are both video). */
const workKind = (f: string | null | undefined): string | null =>
  f === 'comic' ? 'read' : f === 'novel' ? 'novel' : f === 'anime' || f === 'screen' ? 'video' : null;

export function linkModeRows(groups: readonly ResultGroup[], linkType: string): { best: AddCandidate | null; groups: ResultGroup[] } {
  const plain = (c: AddCandidate): AddCandidate => ({ ...c, inLibraryId: undefined, linkToId: undefined });
  const fits = (c: AddCandidate) => !!c.category && familyOf(c.category) === familyOf(linkType) && kindOf(c.category) === kindOf(linkType);
  const sameKind = (c: AddCandidate) => {
    const mine = workKind(familyOf(linkType)), theirs = workKind(c.category ? familyOf(c.category) : null);
    return !mine || !theirs || mine === theirs;
  };
  const ranked = groups.flatMap((g) => g.results).filter((c) => !c.close && fits(c));
  const best = ranked.find((c) => c.exact) ?? ranked[0] ?? null;
  const rest = groups
    .map((g) => ({ ...g, results: g.results.filter((c) => c !== best && sameKind(c)).map(plain) }))
    .filter((g) => g.results.length);
  return { best: best ? plain(best) : null, groups: rest };
}

/**
 * The other name a result was found under, when his text matches it and not the
 * main title ("Beseech the Devil" found by "Pursuit of the Truth"), so he
 * recognizes the work. Null when the main title already matches (pure).
 */
export function matchedAlias(c: Pick<AddCandidate, 'title' | 'alt_titles'>, query: string): string | null {
  const q = normalizeTitle(query);
  if (q.length < 2 || normalizeTitle(c.title).includes(q)) return null;
  const words = q.split(' ');
  let best: string | null = null;
  let bestScore = 0;
  for (const alt of c.alt_titles ?? []) {
    const a = normalizeTitle(alt);
    if (!a || a === normalizeTitle(c.title)) continue;
    if (a.includes(q)) return alt;
    const have = new Set(a.split(' '));
    const score = words.filter((w) => have.has(w)).length / words.length;
    if (score > bestScore) { bestScore = score; best = alt; }
  }
  return bestScore >= 0.5 ? best : null;
}

const SCOPE_WORDS: Record<SearchFamily, string> = { comic: 'comics', anime: 'anime', screen: 'TV and films', novel: 'novels' };

/**
 * The Add sheet's one line under its heading: where a pick lands, what's being
 * searched, and the one switch ("Search every kind" / "Only anime"). `own` is
 * the category's own scope (searchScopeOf), null when nothing searches it.
 */
export function addScopeLine(target: string | null, scope: SearchScope, own: SearchScope | null):
  { adds: string; searching: string; switchTo: SearchScope | null; switchLabel: string | null } {
  if (!target) {
    // Every kind includes novels (last): no second switch to find them.
    return scope === 'novel'
      ? { adds: 'Adds to Novel', searching: 'Searching novels only', switchTo: 'all', switchLabel: 'Search every kind' }
      : { adds: 'Adds to the category each result shows', searching: 'Searching every kind', switchTo: null, switchLabel: null };
  }
  if (!own) return { adds: `Adds to ${target}`, searching: 'Nothing to search for this category: saved as you type it', switchTo: null, switchLabel: null };
  if (own === 'all') return { adds: `Adds to ${target}`, searching: 'Searching every kind', switchTo: null, switchLabel: null };
  if (scope === 'all') {
    return { adds: `Adds to ${target}`, searching: `Searching every kind, ${SCOPE_WORDS[own]} first`, switchTo: own, switchLabel: `Only ${SCOPE_WORDS[own]}` };
  }
  return { adds: `Adds to ${target}`, searching: `Searching ${SCOPE_WORDS[scope as SearchFamily] ?? 'every kind'} only`, switchTo: 'all', switchLabel: 'Search every kind' };
}
