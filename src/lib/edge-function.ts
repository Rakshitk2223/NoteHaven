// Authenticated access to the `media-search` edge function.
//
// The function used to be deployed with --no-verify-jwt, which made it a public
// unauthenticated proxy holding the service-role key (audit SEC-06). It now
// verifies the JWT, so every call must carry the caller's session token.
//
// getSession() reads the cached JWT synchronously from storage — unlike
// getUser(), it does not hit /auth/v1/user on every call.
//
// Two ways in:
//   mediaSearchCall  says WHY a call failed (timeout, busy, signed out, down…),
//                    with a default 8 s timeout and one retry for blips.
//   mediaSearchGet   the old shape (data or null) for the existing callers,
//                    built on the same call: no retry, a long timeout.

import { supabase } from '@/integrations/supabase/client';

const PROD_BASE = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/media-search`;

// Dev-only: `npm run edge:dev` serves the function locally (scripts/edge-dev/serve.ts).
// Set VITE_MEDIA_SEARCH_URL=http://127.0.0.1:8787 in the dev process env to use it.
// import.meta.env.DEV is a build-time constant, so a production build folds
// this to PROD_BASE and the override (and its URL) never ship.
const BASE: string =
  import.meta.env.DEV && import.meta.env.VITE_MEDIA_SEARCH_URL
    ? String(import.meta.env.VITE_MEDIA_SEARCH_URL)
    : PROD_BASE;
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

/** Builds the media-search URL with the given query params. */
export function mediaSearchUrl(params: Record<string, string | number | undefined>): string {
  const url = new URL(BASE);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  return url.toString();
}

/**
 * Headers for a media-search call, or null when there is no signed-in user.
 *
 * The function rejects the anon key (it is public, so it proves nothing), so
 * falling back to it would just produce a guaranteed 401.
 */
async function authHeaders(): Promise<HeadersInit | null> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return null;
  return {
    apikey: ANON_KEY,
    Authorization: `Bearer ${token}`,
  };
}

// ---------------------------------------------------------------------------
// mediaSearchCall
// ---------------------------------------------------------------------------

export type EdgeFailure =
  /** No session, or the function said 401/403. Signing in again fixes it. */
  | 'unauthenticated'
  /** No answer within the timeout (after the retry). */
  | 'timeout'
  /** 429: the function or a source upstream is rate-limiting; see retryAfterMs. */
  | 'rate_limited'
  /** Any other non-2xx, or a body that isn't JSON. */
  | 'server'
  /** fetch itself failed: offline, DNS, CORS, the connection dropped. */
  | 'network'
  /** The CALLER cancelled (a newer keystroke, the sheet closed). Never show this as an error. */
  | 'aborted';

export type EdgeResult =
  | { ok: true; data: unknown }
  /**
   * `data`: a JSON body that came WITH the failure. The search action answers 429
   * (every source rate-limited) and 503 (every source failed) with candidates and
   * per-source states in the body, so callers read it instead of discarding it.
   */
  | { ok: false; reason: EdgeFailure; status: number | null; retryAfterMs?: number; data?: unknown };

export interface EdgeCallOptions {
  signal?: AbortSignal;
  /** Per attempt. Default 8000. */
  timeoutMs?: number;
  /** One automatic retry for timeout / 5xx / network (never 401, 429 or an abort). Default true. */
  retry?: boolean;
  /** Pause before the retry. Default 600. */
  retryDelayMs?: number;
  /** Send `params` as a POST JSON body instead of the query string (nothing private in a URL). */
  post?: boolean;
  /**
   * An NDJSON answer (find with stream=1): each `{ partial: true }` line, as it
   * lands. The last line is the result's `data`, its `status` read as the HTTP
   * status would be (a stream's own status is 200 from the start).
   */
  onPartial?: (data: unknown) => void;
}

export const EDGE_TIMEOUT_MS = 8000;
const RETRY_DELAY_MS = 600;

/** Retry-After as milliseconds: delta-seconds or an HTTP date; undefined when absent or junk. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(parseFloat(v) * 1000);
  const at = Date.parse(v);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/** One signal that fires on the caller's abort OR the timeout; `timedOut()` says which. */
function withTimeout(caller: AbortSignal | undefined, ms: number) {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, ms);
  const onAbort = () => ctrl.abort();
  if (caller) {
    if (caller.aborted) ctrl.abort();
    else caller.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    timedOut: () => timedOut,
    done: () => { clearTimeout(timer); caller?.removeEventListener('abort', onAbort); },
  };
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  if (signal?.aborted) { resolve(); return; }
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

/** Reads an NDJSON body: partial lines go to `onPartial`; the last complete line is returned (undefined if none). */
async function readLines(res: Response, onPartial: ((data: unknown) => void) | undefined): Promise<unknown> {
  const reader = res.body?.getReader();
  if (!reader) return undefined;
  const dec = new TextDecoder();
  let buf = '';
  let last: unknown;
  const take = (line: string) => {
    if (!line.trim()) return;
    let o: unknown;
    try { o = JSON.parse(line); } catch { return; }
    if ((o as { partial?: unknown } | null)?.partial === true) { try { onPartial?.(o); } catch { /* the caller's problem */ } } else last = o;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) { take(buf.slice(0, nl)); buf = buf.slice(nl + 1); }
  }
  take(buf + dec.decode());
  return last;
}

/** The last line of a stream, judged as its HTTP status would have been. */
function streamResult(data: unknown): EdgeResult {
  if (data === undefined) return { ok: false, reason: 'network', status: null }; // cut off before the answer
  const st = (data as { status?: unknown }).status;
  const status = typeof st === 'number' ? st : 200;
  if (status === 429) {
    const ra = (data as { retry_after?: unknown }).retry_after;
    const retryAfterMs = typeof ra === 'number' && Number.isFinite(ra) ? Math.round(ra * 1000) : undefined;
    return { ok: false, reason: 'rate_limited', status, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}), data };
  }
  if (status >= 400) return { ok: false, reason: 'server', status, data };
  return { ok: true, data };
}

async function attempt(url: string, headers: HeadersInit, caller: AbortSignal | undefined, timeoutMs: number, body?: string, onPartial?: (data: unknown) => void): Promise<EdgeResult> {
  const t = withTimeout(caller, timeoutMs);
  try {
    const res = await fetch(url, body === undefined
      ? { headers, signal: t.signal }
      : { method: 'POST', headers: { ...(headers as Record<string, string>), 'Content-Type': 'application/json' }, body, signal: t.signal });
    if (res.status === 401 || res.status === 403) return { ok: false, reason: 'unauthenticated', status: res.status };
    if (res.status === 429) {
      const data = await bodyOf(res);
      const fromBody = (data as { retry_after?: unknown } | undefined)?.retry_after;
      const retryAfterMs = parseRetryAfter(res.headers.get('Retry-After'))
        ?? (typeof fromBody === 'number' && Number.isFinite(fromBody) ? Math.round(fromBody * 1000) : undefined);
      return { ok: false, reason: 'rate_limited', status: 429, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}), ...(data !== undefined ? { data } : {}) };
    }
    if (!res.ok) {
      const data = await bodyOf(res);
      return { ok: false, reason: 'server', status: res.status, ...(data !== undefined ? { data } : {}) };
    }
    try {
      if ((res.headers.get('Content-Type') ?? '').includes('ndjson')) return streamResult(await readLines(res, onPartial));
      return { ok: true, data: await res.json() };
    } catch {
      if (caller?.aborted) return { ok: false, reason: 'aborted', status: null };
      if (t.timedOut()) return { ok: false, reason: 'timeout', status: null };
      return { ok: false, reason: 'server', status: res.status };
    }
  } catch {
    if (caller?.aborted) return { ok: false, reason: 'aborted', status: null };
    if (t.timedOut()) return { ok: false, reason: 'timeout', status: null };
    return { ok: false, reason: 'network', status: null };
  } finally {
    t.done();
  }
}

// `ok === false`, not `!ok`: tsconfig.app.json has strict off, which stops `!ok` narrowing the union.
/** A failure's JSON body, or undefined (not JSON, empty, or the read failed). */
async function bodyOf(res: Response): Promise<unknown> {
  try { return await res.json(); } catch { return undefined; }
}

const retryable = (r: EdgeResult) =>
  r.ok === false && (r.reason === 'timeout' || r.reason === 'network' || (r.reason === 'server' && (r.status ?? 0) >= 500));

/** GET the media-search function and say exactly how it went. Never throws. */
export async function mediaSearchCall(
  params: Record<string, string | number | undefined>,
  opts: EdgeCallOptions = {},
): Promise<EdgeResult> {
  const { signal, timeoutMs = EDGE_TIMEOUT_MS, retry = true, retryDelayMs = RETRY_DELAY_MS, post = false, onPartial } = opts;
  if (signal?.aborted) return { ok: false, reason: 'aborted', status: null };
  let headers: HeadersInit | null;
  let url: string;
  const body = post ? JSON.stringify(params) : undefined;
  try {
    headers = await authHeaders();
    url = mediaSearchUrl(post ? {} : params);
  } catch {
    return { ok: false, reason: signal?.aborted ? 'aborted' : 'network', status: null };
  }
  if (!headers) return { ok: false, reason: 'unauthenticated', status: null };

  const first = await attempt(url, headers, signal, timeoutMs, body, onPartial);
  if (!retry || !retryable(first)) return first;
  await sleep(retryDelayMs, signal);
  if (signal?.aborted) return { ok: false, reason: 'aborted', status: null };
  return attempt(url, headers, signal, timeoutMs, body, onPartial);
}

// ---------------------------------------------------------------------------
// mediaSearchGet (legacy shape)
// ---------------------------------------------------------------------------

/** Long enough for a detail or batch call queued behind the edge's source pacing. */
const LEGACY_TIMEOUT_MS = 30_000;

/**
 * GET the media-search function with the current session token attached.
 * Returns null on any failure (non-2xx, no session, network, timeout). No retry:
 * its callers are background loops that pace themselves and try again later.
 */
export async function mediaSearchGet(
  params: Record<string, string | number | undefined>,
  signal?: AbortSignal,
): Promise<unknown | null> {
  const r = await mediaSearchCall(params, { signal, timeoutMs: LEGACY_TIMEOUT_MS, retry: false });
  return r.ok ? r.data : null;
}
