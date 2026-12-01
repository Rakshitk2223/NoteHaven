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

import type { Candidate, LegOutcome, MediaSource, SearchLeg, SourceState, TypelessSearchAdapter } from '@/lib/media-sources';
import type { EdgeFailure } from '@/lib/edge-function';
import { inferType } from '@/lib/media-types';
import { typeFit } from '@/lib/media-match';
import { normalizeTitle } from '@/lib/title-match';
import { holdSourcesForSearch } from '@/lib/source-yield';

export const MIN_CHARS = 2;
export const SEARCH_DEBOUNCE_MS = 400;
export const LIBRARY_HITS_MAX = 6;
const ALL_LEGS: readonly SearchLeg[] = ['comic', 'anime', 'tv', 'film'];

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
}

export type AddCandidate = Candidate & {
  lane: string;
  /** Where it would land: a category name, or null (a novel: the UI asks). */
  category: string | null;
  /** Already tracked: that row's id. */
  inLibraryId?: number;
};

export interface AddSearchState<T extends LibraryEntry = LibraryEntry> {
  /** As typed. */
  query: string;
  /** idle: empty box · short: under MIN_CHARS (library only) · searching · settled: every lane answered. */
  phase: 'idle' | 'short' | 'searching' | 'settled';
  library: T[];
  /** Empty unless sources were asked for this query. */
  lanes: LaneState[];
  results: AddCandidate[];
  /** "Save as typed — Enter": the trimmed title and the category it would get. */
  bare: { title: string; category: string } | null;
  /** Some lane failed in a way retry() can help with. */
  canRetry: boolean;
}

export interface AddSearchDeps {
  adapter: TypelessSearchAdapter;
  /** The category a bare save gets (his last one). */
  defaultCategory: () => string;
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
  /** Re-ask only the legs with a failed lane; what worked stays. */
  retry(): void;
  /** Stop everything, let go of the sources and empty the box (it closed). Usable again after. */
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** His titles matching `q`: title starts-with first, then contains; normalised (case, accents, punctuation). */
export function matchLibrary<T extends LibraryEntry>(rows: readonly T[], q: string, max = LIBRARY_HITS_MAX): T[] {
  const n = normalizeTitle(q);
  if (!n) return [];
  const starts: T[] = [];
  const contains: T[] = [];
  for (const r of rows) {
    const t = normalizeTitle(r.title);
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

/** Library lookups for "already tracked": by source id, else same title in the same category. */
function libraryIndex(rows: readonly LibraryEntry[]) {
  const bySource = new Map<string, number>();
  const byTitle = new Map<string, number>();
  for (const r of rows) {
    if (r.source && r.source_id) bySource.set(`${r.source}:${r.source_id}`, r.id);
    byTitle.set(`${normalizeTitle(r.title)}|${(r.type ?? '').toLowerCase()}`, r.id);
  }
  return (c: Pick<Candidate, 'source' | 'source_id' | 'title' | 'alt_titles'>, category: string | null): number | undefined => {
    const hit = bySource.get(`${c.source}:${c.source_id}`);
    if (hit !== undefined || !category) return hit;
    for (const t of [c.title, ...c.alt_titles]) {
      const id = byTitle.get(`${normalizeTitle(t)}|${category.toLowerCase()}`);
      if (id !== undefined) return id;
    }
    return undefined;
  };
}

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
  let state: AddSearchState<T> = { query: '', phase: 'idle', library: [], lanes: [], results: [], bare: null, canRetry: false };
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
    const results = ALL_LEGS.flatMap((l) => byLeg.get(l) ?? []);
    const answered = lanes.length > 0 && lanes.every((l) => l.status !== 'searching');
    return {
      lanes,
      results,
      phase: lanes.length === 0 ? state.phase : answered ? 'settled' as const : 'searching' as const,
      canRetry: answered && lanes.some((l) => isFailed(l.status)),
    };
  };

  const toCandidates = (leg: SearchLeg, list: Array<Omit<Candidate, 'fit'>>): AddCandidate[] => {
    const seen = new Set<string>();
    const out: AddCandidate[] = [];
    for (const c of list) {
      const key = `${c.source}:${c.source_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const category = inferType(c);
      out.push({
        ...c,
        lane: `${leg}:${c.source}`,
        category,
        fit: category ? typeFit(c, category) : 'mismatch',
        ...(() => { const id = findInLibrary(c, category); return id !== undefined ? { inLibraryId: id } : {}; })(),
      });
    }
    return out;
  };

  /**
   * Fold one leg's answer in. Per source: a lane that answers takes the fresh
   * results; on a retry, a source that worked before and fails now keeps its
   * old lane and results (re-asking never loses what he could already see).
   */
  const apply = (leg: SearchLeg, outcome: LegOutcome, keepOk: boolean) => {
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
    emit(next);
    if (next.phase === 'settled') letGo();
  };

  const run = (q: string, legs: readonly SearchLeg[], myGen: number, keepOk: boolean) => {
    hold();
    for (const leg of legs) {
      inflight.get(leg)?.abort();
      const ctrl = new AbortController();
      inflight.set(leg, ctrl);
      void deps.adapter.search(q, [leg], {
        signal: ctrl.signal,
        limit: deps.limit,
        onLeg: (answeredLeg, outcome) => {
          // A late answer for an older query, or one this leg was re-asked since: dropped.
          if (myGen !== gen || ctrl.signal.aborted || answeredLeg !== leg) return;
          if (outcome.ok === false && outcome.reason === 'aborted') return;
          inflight.delete(leg);
          apply(leg, outcome, keepOk);
        },
      }).catch(() => {
        if (myGen === gen && !ctrl.signal.aborted) { inflight.delete(leg); apply(leg, { ok: false, reason: 'network' }, keepOk); }
      });
    }
  };

  const lanesFor = (legs: readonly SearchLeg[]): LaneState[] =>
    legs.flatMap((leg) => deps.adapter.sourcesOf(leg).map((source) => ({ id: `${leg}:${source}`, leg, source, status: 'searching' as const, count: 0 })));

  const bareFor = (q: string) => {
    const title = q.trim().replace(/\s+/g, ' ');
    return title ? { title, category: deps.defaultCategory() } : null;
  };

  return {
    getState: () => state,
    subscribe(fn) { subs.add(fn); fn(state); return () => { subs.delete(fn); }; },

    setQuery(q) {
      if (q === state.query) return;
      gen += 1;
      cancelDebounce?.(); cancelDebounce = null;
      abortAll();
      byLeg = new Map();
      const trimmed = q.trim();
      const base = { query: q, library: matchLibrary(library, trimmed), results: [], bare: bareFor(q), canRetry: false };
      if (!trimmed) { letGo(); emit({ ...base, phase: 'idle', lanes: [] }); return; }
      if (trimmed.length < minChars) { letGo(); emit({ ...base, phase: 'short', lanes: [] }); return; }
      // Typing counts: the background passes wait from the first keystroke, not after the pause.
      hold();
      emit({ ...base, phase: 'searching', lanes: lanesFor(ALL_LEGS) });
      const myGen = gen;
      cancelDebounce = schedule(() => { cancelDebounce = null; if (myGen === gen) run(trimmed, ALL_LEGS, myGen, false); }, debounceMs);
    },

    setLibrary(rows) {
      library = rows;
      findInLibrary = libraryIndex(rows);
      const reindex = (list: AddCandidate[]) => list.map((c) => {
        const id = findInLibrary(c, c.category);
        const { inLibraryId: _old, ...rest } = c;
        return id !== undefined ? { ...rest, inLibraryId: id } : rest;
      });
      byLeg = new Map([...byLeg].map(([leg, list]) => [leg, reindex(list)]));
      emit({ library: matchLibrary(rows, state.query.trim()), results: ALL_LEGS.flatMap((l) => byLeg.get(l) ?? []) });
    },

    retry() {
      if (!state.canRetry) return;
      const legs = ALL_LEGS.filter((leg) => state.lanes.some((l) => l.leg === leg && isFailed(l.status)));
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
      emit({ query: '', phase: 'idle', library: [], lanes: [], results: [], bare: null, canRetry: false });
    },
  };
}
