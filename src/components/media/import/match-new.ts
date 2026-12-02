// Tachimanga import · a match for each NEW title, so the preview can say
// "add X → linked to Y · in Manhwa" and Import can link it straight away.
//
//   · Paced like Link your library: 10 titles per edge call (search_batch, one
//     AniList request), ≥ 2.5 s start to start, under the ONE source lock
//     (CLAUDE.md #22). The import is his tap, so it takes the lock over (the
//     update pass hears it and stops; it runs again next time).
//   · Classified by the resolver's own rules (classify → pickLink): 'auto' is a
//     sure match; anything weaker is shown, unlinked unless he ticks it.
//   · The matched work's kind and country give the category when no shelf does.
//   · A work one of his titles is already linked to means the reader title is
//     not new: the planner turns a sure one into an update of that title.
//
// PRIVACY (CLAUDE.md #19): the titles go to the edge function's search, the
// same as typing them into the Add box; this module logs and stores nothing.
import { announceTakeOver, classify, SOURCE_TRAFFIC_LOCK } from '@/lib/media-resolve';
import { searchSourcesBatch, type Candidate, type SearchResult, type TrackerType } from '@/lib/media-sources';
import { edgeTypeOf, familyOf, inferType, isReadingType } from '@/lib/media-types';
import type { NewMatch } from '@/lib/tachimanga/weekly';

export const MATCH_BATCH = 10;
export const MATCH_PACE_MS = 2500;

export interface MatchJob {
  key: string;
  title: string;
  /** The category the shelves (or the reader's language) suggest, if any. */
  category: string | null;
  progress: number | null;
}
export interface FullMatch { plan: NewMatch; candidate: Candidate | null }

const COMIC_TYPES = ['Manga', 'Manhwa', 'Manhua'] as const;
/** The type to search a title as: its category when the edge knows it, else Manga (AniList's MANGA covers every country). */
const searchType = (cat: string | null): TrackerType =>
  (cat && edgeTypeOf(cat) && familyOf(cat) === 'comic' ? cat : 'Manga') as TrackerType;
const readingComic = (c: string | null): c is string => !!c && isReadingType(c) && familyOf(c) === 'comic';

/** One title's result → what the plan needs, plus the full candidate to link. Pure. */
export function toMatch(job: MatchJob, result: SearchResult, linked: ReadonlyMap<string, number>): FullMatch {
  const row = (type: string) => ({ title: job.title, type: type as TrackerType, current_chapter: job.progress, current_episode: null });
  let used = searchType(job.category);
  let c = classify(row(used), result);
  // No shelf placed it: judge it again as the kind its best match is (a manhwa searched as Manga scores lower).
  const kind = c.candidates[0] ? inferType(c.candidates[0]) : null;
  if (!job.category && readingComic(kind) && kind !== used && (COMIC_TYPES as readonly string[]).includes(kind)) {
    used = kind as TrackerType;
    c = classify(row(used), result);
  }
  const best = c.band === 'error' || c.band === 'none' ? null : c.candidates[0] ?? null;
  if (!best) return { plan: { best: null, sure: false, category: null, existingId: null }, candidate: null };
  const cat = inferType(best);
  return {
    plan: {
      best: { title: best.title, source: best.source, source_id: best.source_id },
      sure: c.band === 'auto',
      category: readingComic(cat) ? cat : null,
      existingId: linked.get(`${best.source}:${best.source_id}`) ?? null,
    },
    candidate: best,
  };
}

export interface MatchDeps {
  search: typeof searchSourcesBatch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}
const realDeps: MatchDeps = { search: searchSourcesBatch, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => Date.now() };

/**
 * Search every job, BATCH at a time, calling onBatch with each batch's matches.
 * A batch whose call fails is skipped: its titles stay "not searched" (the line
 * says so, and Import adds them unlinked).
 */
export async function matchNewTitles(
  jobs: MatchJob[],
  linked: ReadonlyMap<string, number>,
  opts: { signal?: AbortSignal; onBatch: (m: Map<string, FullMatch>) => void; onDone?: () => void },
  deps: MatchDeps = realDeps,
): Promise<void> {
  const body = async () => {
    for (let i = 0; i < jobs.length; i += MATCH_BATCH) {
      if (opts.signal?.aborted) return;
      const started = deps.now();
      const batch = jobs.slice(i, i + MATCH_BATCH);
      const results = await deps.search(batch.map((j) => ({ q: j.title, type: searchType(j.category) })), { limit: 5, signal: opts.signal }).catch(() => null);
      if (opts.signal?.aborted) return;
      if (results && results.length === batch.length) {
        opts.onBatch(new Map(batch.map((j, k) => [j.key, toMatch(j, results[k], linked)])));
      }
      const left = MATCH_PACE_MS - (deps.now() - started);
      if (i + MATCH_BATCH < jobs.length && left > 0) await deps.sleep(left);
    }
  };
  try {
    const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
    if (!locks) { await body(); return; }
    announceTakeOver();
    await locks.request(SOURCE_TRAFFIC_LOCK, { steal: true }, body).catch((e) => {
      if ((e as { name?: string } | null)?.name !== 'AbortError') throw e;
    });
  } finally {
    opts.onDone?.();
  }
}
