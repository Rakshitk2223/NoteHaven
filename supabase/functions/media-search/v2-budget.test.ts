import { describe, it, expect } from 'vitest';
import { handleV2, searchAll, searchBatch, searchStatus } from './v2';

// Stubbed pacedFetch per source. 'hang' honours the abort signal (like fetch);
// 'deaf' ignores it entirely, to prove the deadline holds regardless.
type Behaviour = 'ok' | 'empty' | 'hang' | 'deaf' | '429' | 'error';
const res = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

function deps(by: Partial<Record<string, Behaviour>>, extra: Record<string, unknown> = {}) {
  const calls: Array<{ source: string; signal?: AbortSignal | null }> = [];
  const pacedFetch = async (source: string, url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ source, signal: init?.signal });
    const b = by[source] ?? 'empty';
    if (b === 'hang') {
      return new Promise((_, reject) => init?.signal?.aborted
        ? reject(init.signal.reason)
        : init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
    }
    if (b === 'deaf') return new Promise(() => {});
    if (b === '429') return res(429, {}, { 'Retry-After': '45' });
    if (b === 'error') return res(500, {});
    if (source === 'anilist') {
      const media = b === 'ok' ? [{ id: 1, title: { english: '[audit] AL' }, format: 'TV', coverImage: {}, startDate: {}, synonyms: [] }] : [];
      if (url.includes('graphql') && init?.body && String(init.body).includes('Media(id')) {
        return res(200, { data: { Media: { id: 1, title: { english: '[audit] AL' }, format: 'TV', coverImage: {}, startDate: {}, synonyms: [], genres: [] } } });
      }
      const aliases = [...String(init?.body ?? '').matchAll(/a(\d+): Page/g)].map((m) => m[1]);
      if (aliases.length) return res(200, { data: Object.fromEntries(aliases.map((i) => [`a${i}`, { media }])) });
      return res(200, { data: { Page: { media } } });
    }
    if (source === 'mangaupdates') return res(200, { results: [] });
    if (source === 'mangadex') return res(200, { data: [] });
    if (source === 'tvmaze') return res(200, []);
    return res(200, { results: [], data: [] });
  };
  return { calls, d: { supabase: null, pacedFetch, env: () => 'k', cacheWrites: false, budgets: { search: 60, batch: 80, detail: 60 }, ...extra } };
}

describe('search budget', () => {
  it('a source that hangs is cut off at the budget; the others still answer', async () => {
    const u = deps({ anilist: 'ok', mangaupdates: 'hang', mangadex: 'deaf' });
    const t0 = Date.now();
    const out = await searchAll(u.d as never, '[audit] x', 'manhwa', 5);
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(out.candidates).toHaveLength(1);
    const by = Object.fromEntries(out.sources.map((s) => [s.source, s]));
    expect(by.anilist.state).toBe('ok');
    // Timeouts are 'error' + reason, so the deployed resolver never settles on "not found".
    expect(by.mangaupdates).toMatchObject({ state: 'error', reason: 'timeout' });
    expect(by.mangadex).toMatchObject({ state: 'error', reason: 'timeout' });
  });

  it("every upstream call carries a signal, and the caller's abort reaches it", async () => {
    const caller = new AbortController();
    const u = deps({ anilist: 'hang' }, { signal: caller.signal, budgets: { search: 5000 } });
    const p = searchAll(u.d as never, '[audit] x', 'anime', 5);
    await new Promise((r) => setTimeout(r, 10));
    caller.abort(); // what Deno does when the browser goes away: an AbortError
    const out = await p;
    expect(u.calls.every((c) => c.signal?.aborted)).toBe(true);
    expect(out.sources[0]).toMatchObject({ source: 'anilist', state: 'error', reason: 'timeout' });
  });

  it('anime and manga searches no longer call Jikan', async () => {
    const u = deps({});
    await searchAll(u.d as never, '[audit] x', 'anime', 5);
    await searchAll(u.d as never, '[audit] x', 'manga', 5);
    expect(u.calls.some((c) => c.source === 'jikan')).toBe(false);
  });

  it('a batch with a hanging source still answers every title within its budget', async () => {
    const u = deps({ anilist: 'ok', mangaupdates: 'deaf' });
    const items = [0, 1, 2].map((i) => ({ q: `[audit] T${i}`, type: 'manhwa' as const }));
    const out = await searchBatch(u.d as never, items, 5);
    expect(out).toHaveLength(3);
    expect(out.every((r) => r.sources.find((s) => s.source === 'mangaupdates')?.reason === 'timeout')).toBe(true);
    expect(out.every((r) => r.candidates.length === 1)).toBe(true);
  });
});

describe('search status codes', () => {
  const s = (state: string, extra = {}) => ({ source: 'anilist', state, count: 0, ...extra }) as never;
  it('200 when any source answered, even with nothing found', () => {
    expect(searchStatus([s('empty'), s('error')]).status).toBe(200);
  });
  it('429 with the longest Retry-After when every source was rate-limited', () => {
    expect(searchStatus([s('rate_limited', { retry_after: 45 }), s('rate_limited')])).toEqual({ status: 429, retryAfter: 45 });
  });
  it('503 when no source answered for any other reason', () => {
    expect(searchStatus([s('rate_limited'), s('error', { reason: 'timeout' })]).status).toBe(503);
    expect(searchStatus([s('unavailable', { reason: 'breaker_open' })]).status).toBe(503);
  });

  const url = (q: Record<string, string>) => new URL(`https://x/?${new URLSearchParams(q)}`);
  it('handleV2 search: 429 carries Retry-After (exposed to the browser) and the per-source states', async () => {
    const u = deps({ tmdb: '429' });
    const r = await handleV2('search', url({ action: 'search', q: '[audit] x', type: 'movie' }), {}, u.d as never);
    expect(r.status).toBe(429);
    expect(r.headers.get('Retry-After')).toBe('45');
    expect(r.headers.get('Access-Control-Expose-Headers')).toBe('Retry-After');
    const body = await r.json();
    expect(body).toMatchObject({ action: 'search', retry_after: 45, candidates: [] });
    expect(body.sources[0].state).toBe('rate_limited');
  });
  it('handleV2 search: 503 when everything timed out or failed', async () => {
    const u = deps({ anilist: 'hang', tmdb: 'error' });
    const r = await handleV2('search', url({ action: 'search', q: '[audit] x', type: 'anime' }), {}, u.d as never);
    expect(r.status).toBe(503);
  });
  it('handleV2 detail: a hanging source ends within the budget as 200 + error timeout', async () => {
    const u = deps({ tvmaze: 'deaf' });
    const t0 = Date.now();
    const r = await handleV2('detail', url({ action: 'detail', source: 'tvmaze', id: '1', type: 'series' }), {}, u.d as never);
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ detail: null, error: 'error', reason: 'timeout' });
  });
});
