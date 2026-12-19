import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let token: string | null = 'jwt';
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null } }) } },
}));
vi.stubEnv('VITE_SUPABASE_URL', 'https://proj.supabase.co');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon');

const { mediaSearchCall, mediaSearchGet, parseRetryAfter } = await import('@/lib/edge-function');

type Responder = (url: string, init: RequestInit) => Promise<Response> | Response;
let calls: Array<{ url: string; init: RequestInit }> = [];
const respond = (...queue: Responder[]) => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    return Promise.resolve().then(() => next(url, init));
  }));
};
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
/** Never answers until its signal aborts (then rejects like fetch does). */
const hang: Responder = (_u, init) => new Promise((_res, rej) => {
  init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
});
const fast = { retryDelayMs: 0 };

beforeEach(() => { token = 'jwt'; });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('mediaSearchCall', () => {
  it('returns the data, with the session token and the params on the URL', async () => {
    respond(json({ action: 'search', candidates: [] }));
    const r = await mediaSearchCall({ action: 'search', q: 'solo', type: undefined });
    expect(r).toEqual({ ok: true, data: { action: 'search', candidates: [] } });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://proj.supabase.co/functions/v1/media-search?action=search&q=solo');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer jwt');
  });

  it('no session → unauthenticated, without a request', async () => {
    token = null;
    respond(json({}));
    expect(await mediaSearchCall({ action: 'search' })).toEqual({ ok: false, reason: 'unauthenticated', status: null });
    expect(calls).toHaveLength(0);
  });

  it('401 / 403 → unauthenticated, never retried', async () => {
    respond(json({}, 401));
    expect(await mediaSearchCall({}, fast)).toMatchObject({ ok: false, reason: 'unauthenticated', status: 401 });
    expect(calls).toHaveLength(1);
    respond(json({}, 403));
    expect(await mediaSearchCall({}, fast)).toMatchObject({ reason: 'unauthenticated', status: 403 });
  });

  it('429 → rate_limited with Retry-After, never retried', async () => {
    respond(json({}, 429, { 'Retry-After': '12' }));
    expect(await mediaSearchCall({}, fast)).toEqual({ ok: false, reason: 'rate_limited', status: 429, retryAfterMs: 12000, data: {} });
    expect(calls).toHaveLength(1);
    respond(() => new Response('busy', { status: 429 }));
    expect(await mediaSearchCall({}, fast)).toEqual({ ok: false, reason: 'rate_limited', status: 429 });
  });

  it('429 and 503 keep their JSON body (search sends every source\'s state with them)', async () => {
    const body = { action: 'search', candidates: [], sources: [{ source: 'anilist', state: 'rate_limited', count: 0 }], retry_after: 7 };
    respond(json(body, 429));
    expect(await mediaSearchCall({}, fast)).toEqual({ ok: false, reason: 'rate_limited', status: 429, retryAfterMs: 7000, data: body });
    respond(json(body, 429, { 'Retry-After': '3' }));
    expect(await mediaSearchCall({}, fast)).toMatchObject({ retryAfterMs: 3000 });
    respond(json({ action: 'search', sources: [] }, 503));
    expect(await mediaSearchCall({}, fast)).toEqual({ ok: false, reason: 'server', status: 503, data: { action: 'search', sources: [] } });
    expect(calls).toHaveLength(2);
    respond(() => new Response('', { status: 500 }));
    expect(await mediaSearchCall({}, { ...fast, retry: false })).toEqual({ ok: false, reason: 'server', status: 500 });
  });

  it('5xx is retried once, then reported', async () => {
    respond(() => new Response('', { status: 503 }), json({ ok: 1 }));
    expect(await mediaSearchCall({}, fast)).toEqual({ ok: true, data: { ok: 1 } });
    expect(calls).toHaveLength(2);
    respond(() => new Response('', { status: 500 }));
    expect(await mediaSearchCall({}, fast)).toEqual({ ok: false, reason: 'server', status: 500 });
    expect(calls).toHaveLength(2);
  });

  it('a 4xx that is not auth or 429 is a server failure, not retried', async () => {
    respond(json({}, 400));
    expect(await mediaSearchCall({}, fast)).toEqual({ ok: false, reason: 'server', status: 400, data: {} });
    expect(calls).toHaveLength(1);
  });

  it('a body that is not JSON → server', async () => {
    respond(() => new Response('<html>', { status: 200 }));
    expect(await mediaSearchCall({}, { ...fast, retry: false })).toMatchObject({ ok: false, reason: 'server', status: 200 });
  });

  it('network failure is retried once, then reported', async () => {
    respond(() => { throw new TypeError('Failed to fetch'); }, json({ ok: 1 }));
    expect(await mediaSearchCall({}, fast)).toEqual({ ok: true, data: { ok: 1 } });
    respond(() => { throw new TypeError('Failed to fetch'); });
    expect(await mediaSearchCall({}, fast)).toEqual({ ok: false, reason: 'network', status: null });
    expect(calls).toHaveLength(2);
  });

  it('times out per attempt, retries once, then says timeout', async () => {
    respond(hang);
    const r = await mediaSearchCall({}, { timeoutMs: 20, retryDelayMs: 0 });
    expect(r).toEqual({ ok: false, reason: 'timeout', status: null });
    expect(calls).toHaveLength(2);
  });

  it('a caller abort is "aborted", never an error and never retried', async () => {
    respond(hang);
    const ctrl = new AbortController();
    const p = mediaSearchCall({}, { signal: ctrl.signal, timeoutMs: 5000 });
    await Promise.resolve(); await new Promise((r) => setTimeout(r, 5));
    ctrl.abort();
    expect(await p).toEqual({ ok: false, reason: 'aborted', status: null });
    expect(calls).toHaveLength(1);
  });

  it('an already-aborted signal makes no request', async () => {
    respond(json({}));
    const ctrl = new AbortController(); ctrl.abort();
    expect(await mediaSearchCall({}, { signal: ctrl.signal })).toMatchObject({ reason: 'aborted' });
    expect(calls).toHaveLength(0);
  });

  it('an abort during the retry pause stops the retry', async () => {
    respond(() => new Response('', { status: 502 }));
    const ctrl = new AbortController();
    const p = mediaSearchCall({}, { signal: ctrl.signal, retryDelayMs: 1000 });
    await new Promise((r) => setTimeout(r, 10));
    ctrl.abort();
    expect(await p).toMatchObject({ reason: 'aborted' });
    expect(calls).toHaveLength(1);
  });
});

/** An NDJSON body, delivered in the chunks given (a line may span chunks). */
const ndjson = (...chunks: string[]) => () => new Response(new ReadableStream<Uint8Array>({
  start(c) { const e = new TextEncoder(); for (const x of chunks) c.enqueue(e.encode(x)); c.close(); },
}), { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });

describe('mediaSearchCall: NDJSON streams', () => {
  it('partial lines go to onPartial as they land; the last line is the data', async () => {
    respond(ndjson('{"action":"find","partial":true,"legs":{"tv":{}}}\n{"action":"fi', 'nd","legs":{"tv":{},"comic":{}},"status":200}\n'));
    const seen: unknown[] = [];
    const r = await mediaSearchCall({ action: 'find', stream: '1' }, { onPartial: (d) => seen.push(d) });
    expect(seen).toEqual([{ action: 'find', partial: true, legs: { tv: {} } }]);
    expect(r).toEqual({ ok: true, data: { action: 'find', legs: { tv: {}, comic: {} }, status: 200 } });
  });

  it('the last line\'s status reads like an HTTP one: 429 → rate_limited with its wait, 503 → server, with the body', async () => {
    respond(ndjson('{"action":"find","legs":{},"status":429,"retry_after":7}\n'));
    expect(await mediaSearchCall({}, { ...fast, retry: false })).toEqual({
      ok: false, reason: 'rate_limited', status: 429, retryAfterMs: 7000, data: { action: 'find', legs: {}, status: 429, retry_after: 7 },
    });
    respond(ndjson('{"action":"find","legs":{},"status":503}'));
    expect(await mediaSearchCall({}, { ...fast, retry: false })).toMatchObject({ ok: false, reason: 'server', status: 503 });
  });

  it('a stream cut off after the partial is a network failure (retried once)', async () => {
    respond(ndjson('{"action":"find","partial":true,"legs":{}}\n'), json({ action: 'find', legs: {} }));
    const seen: unknown[] = [];
    const r = await mediaSearchCall({}, { ...fast, onPartial: (d) => seen.push(d) });
    expect(seen).toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(r).toEqual({ ok: true, data: { action: 'find', legs: {} } });
  });
});

describe('mediaSearchGet (legacy shape)', () => {
  it('data on success, null on any failure, no retry', async () => {
    respond(json({ a: 1 }));
    expect(await mediaSearchGet({})).toEqual({ a: 1 });
    respond(json({}, 503));
    expect(await mediaSearchGet({})).toBeNull();
    expect(calls).toHaveLength(1);
    token = null;
    expect(await mediaSearchGet({})).toBeNull();
  });
});

describe('parseRetryAfter', () => {
  it('reads seconds and HTTP dates', () => {
    expect(parseRetryAfter('3')).toBe(3000);
    expect(parseRetryAfter('1.5')).toBe(1500);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6000);
    expect(parseRetryAfter(new Date(0).toUTCString(), 4_000)).toBe(0);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter('soon')).toBeUndefined();
  });
});
