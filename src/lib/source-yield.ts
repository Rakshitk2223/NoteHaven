// "He's typing a search": background source traffic waits (PURE: no imports).
//
// The add sheet holds this while a search is in flight and for a short grace
// after, so a burst of typing never shares AniList's 30-a-minute with the
// library update pass. The update pass checks it between titles and waits;
// it never makes him wait. Same tab only (the pass runs where Media is open).

export const SEARCH_GRACE_MS = 5000;

let holds = 0;
let releasedAt = Number.NEGATIVE_INFINITY;

/** Hold the sources for a user search. Call the returned function once when done (extra calls are ignored). */
export function holdSourcesForSearch(now: () => number = Date.now): () => void {
  holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds = Math.max(0, holds - 1);
    releasedAt = now();
  };
}

/** True while a search holds the sources, or within the grace after the last one let go. */
export function sourcesYielding(now: number = Date.now()): boolean {
  return holds > 0 || now - releasedAt < SEARCH_GRACE_MS;
}

/** Tests only. */
export function resetSourceYield(): void {
  holds = 0;
  releasedAt = Number.NEGATIVE_INFINITY;
}
