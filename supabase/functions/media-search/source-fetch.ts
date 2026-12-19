// Every upstream call (AniList, MangaUpdates, MangaDex, Jikan, TMDB, TVmaze,
// Wikidata, Fanart, Kitsu) goes through one sourceFetch, which owns four rules:
//
//   1. Pacing: a minimum gap between calls to the same source, reserved
//      synchronously so simultaneous callers queue `spacing` apart.
//   2. Timeout: each call gets SOURCE_TIMEOUT_MS. Before this, a source that
//      accepted the connection and never answered (Jikan, 2026-12-01: ~130 s)
//      held every search open until the platform killed it.
//   3. 429: retried once, and only when the source asks for a short wait
//      (Retry-After ≤ MAX_RETRY_AFTER_MS). A longer wait is honoured for later
//      calls too: they get an instant synthetic 429 instead of hammering it.
//   4. Breaker: BREAKER_THRESHOLD failures in a row (timeout, network error,
//      5xx) skip the source for BREAKER_OPEN_MS in this isolate. After that one
//      call is let through; if it fails too, the breaker opens again at once.
//
// A caller's own abort (the request went away, or the action's budget ran out)
// is not the source's fault: it is re-thrown as is and never counts.
//
// State is per isolate (module memory), which is what one user needs: no table.

/** Minimum ms between requests to each upstream. */
export const SOURCE_SPACING_MS: Record<string, number> = {
  anilist: 2100,   // AniList runs at a reduced 30 req/min (live header, 2026-09-28): ≥2 s apart
  jikan: 400,      // ~3 req/s and 60/min
  mangadex: 250,
  mangaupdates: 250,
  tvmaze: 250,
  tmdb: 60,        // generous, but do not hammer it
  wikidata: 300,
  fanart: 250,
  kitsu: 250,      // spelling lender for the relaxed search only
};
export const DEFAULT_SPACING_MS = 200;
export const SOURCE_TIMEOUT_MS = 4000;
export const MAX_RETRY_AFTER_MS = 3000;
/** Retry wait when a 429 carries no Retry-After. */
export const DEFAULT_RETRY_MS = 2000;
/** How long a long Retry-After is honoured for, at most. */
export const MAX_COOLDOWN_MS = 120_000;
export const BREAKER_THRESHOLD = 2;
export const BREAKER_OPEN_MS = 10 * 60_000;

/** The source didn't answer within its timeout. */
export class SourceTimeout extends Error {
  constructor(readonly source: string) { super(`${source} timed out`); this.name = 'SourceTimeout'; }
}
/** The source is being skipped (breaker open) — no request was made. */
export class SourceDown extends Error {
  constructor(readonly source: string, readonly until: number) { super(`${source} skipped until ${new Date(until).toISOString()}`); this.name = 'SourceDown'; }
}

export type SourceFetch = (source: string, input: string, init?: RequestInit) => Promise<Response>;

export interface SourceFetchOptions {
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
  timeoutMs?: number;
  /** Tests: override every source's spacing. */
  spacingMs?: number;
  log?: (msg: string) => void;
}

/** Seconds or an HTTP date → ms; null when absent or unreadable. */
export function retryAfterMs(header: string | null, now: number): number | null {
  if (!header) return null;
  const s = Number(header);
  if (Number.isFinite(s)) return Math.max(0, s * 1000);
  const t = Date.parse(header);
  return Number.isFinite(t) ? Math.max(0, t - now) : null;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return signal?.aborted ? Promise.reject(signal.reason) : Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(signal!.reason); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const tooManyRequests = (waitMs: number) =>
  new Response(JSON.stringify({ error: 'rate_limited' }), {
    status: 429,
    headers: { 'Content-Type': 'application/json', 'Retry-After': String(Math.ceil(waitMs / 1000)) },
  });

export function createSourceFetch(opts: SourceFetchOptions = {}) {
  const doFetch = opts.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const now = opts.now ?? Date.now;
  const timeoutMs = opts.timeoutMs ?? SOURCE_TIMEOUT_MS;
  const log = opts.log ?? ((m: string) => console.warn(m));
  const spacingOf = (s: string) => opts.spacingMs ?? SOURCE_SPACING_MS[s] ?? DEFAULT_SPACING_MS;

  const lastCallAt: Record<string, number> = {};
  const nextSlotAt: Record<string, number> = {};
  const failures: Record<string, number> = {};
  const openUntil: Record<string, number> = {};
  const limitedUntil: Record<string, number> = {};

  async function pace(source: string, signal?: AbortSignal): Promise<void> {
    const spacing = spacingOf(source);
    const t = now();
    const slot = Math.max(t, nextSlotAt[source] ?? 0, (lastCallAt[source] ?? 0) + spacing);
    nextSlotAt[source] = slot + spacing;
    try {
      await abortableSleep(slot - t, signal);
    } catch (e) {
      // Gave up while queued: hand the slot back if nobody queued behind it, so an
      // abandoned call doesn't push the next real one a whole spacing later.
      if (nextSlotAt[source] === slot + spacing) nextSlotAt[source] = slot;
      throw e;
    }
    lastCallAt[source] = now();
  }

  function failed(source: string, why: string) {
    failures[source] = (failures[source] ?? 0) + 1;
    if (failures[source] >= BREAKER_THRESHOLD) {
      openUntil[source] = now() + BREAKER_OPEN_MS;
      // Half-open on expiry: one more failure re-opens it straight away.
      failures[source] = BREAKER_THRESHOLD - 1;
      log(`${source}: ${why}; skipped for ${BREAKER_OPEN_MS / 60_000} min`);
    }
  }

  /** One request with its own timeout; the caller's signal still wins. */
  async function attempt(source: string, input: string, init?: RequestInit): Promise<Response> {
    const timer = new AbortController();
    const t = setTimeout(() => timer.abort(new SourceTimeout(source)), timeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, timer.signal]) : timer.signal;
    try {
      const res = await doFetch(input, { ...init, signal });
      // Read the body inside the timeout too: a source can send headers and stall.
      const body = [101, 204, 205, 304].includes(res.status) ? null : await res.arrayBuffer();
      return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
    } catch (e) {
      if (init?.signal?.aborted) throw init.signal.reason ?? e; // the caller gave up: not the source's fault
      if (timer.signal.aborted) { failed(source, 'timed out'); throw new SourceTimeout(source); }
      failed(source, `network error (${e instanceof Error ? e.message : String(e)})`);
      throw e;
    } finally {
      clearTimeout(t);
    }
  }

  async function sourceFetch(source: string, input: string, init?: RequestInit): Promise<Response> {
    if (init?.signal?.aborted) throw init.signal.reason;
    const t0 = now();
    if ((openUntil[source] ?? 0) > t0) throw new SourceDown(source, openUntil[source]);
    if ((limitedUntil[source] ?? 0) > t0) return tooManyRequests(limitedUntil[source] - t0);

    await pace(source, init?.signal ?? undefined);
    if (init?.signal?.aborted) throw init.signal.reason; // gave up while queued: don't spend the slot
    let res = await attempt(source, input, init);

    if (res.status === 429) {
      const asked = retryAfterMs(res.headers.get('Retry-After'), now());
      const wait = asked ?? DEFAULT_RETRY_MS;
      if (wait > MAX_RETRY_AFTER_MS) {
        limitedUntil[source] = now() + Math.min(wait, MAX_COOLDOWN_MS);
        log(`${source}: 429, asked to wait ${Math.round(wait / 1000)} s; not retrying`);
        return res;
      }
      log(`${source}: 429, retrying in ${wait}ms`);
      await abortableSleep(wait, init?.signal ?? undefined);
      lastCallAt[source] = now();
      nextSlotAt[source] = Math.max(nextSlotAt[source] ?? 0, now() + spacingOf(source));
      res = await attempt(source, input, init);
      if (res.status === 429) {
        const again = retryAfterMs(res.headers.get('Retry-After'), now()) ?? DEFAULT_RETRY_MS;
        limitedUntil[source] = now() + Math.min(again, MAX_COOLDOWN_MS);
        log(`${source}: still rate-limited after retry`);
      }
    }

    if (res.status >= 500) failed(source, `HTTP ${res.status}`);
    else if (res.status !== 429) failures[source] = 0;
    return res;
  }

  return Object.assign(sourceFetch, {
    /** Tests and diagnostics: is the source being skipped right now? */
    isOpen: (source: string) => (openUntil[source] ?? 0) > now(),
  });
}
