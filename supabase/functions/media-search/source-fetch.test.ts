import { describe, it, expect, vi } from 'vitest';
import { createSourceFetch, SourceDown, SourceTimeout, BREAKER_OPEN_MS, retryAfterMs } from './source-fetch';

// A fake upstream. `hang` never answers but honours the abort signal, like a
// real fetch does; `calls` counts what actually reached the network.
type Mode = 'ok' | 'hang' | 'stall-body' | '500' | 'net' | { status: 429; retryAfter?: string };
function harness(modes: Mode[]) {
  let clock = 1_000_000;
  const calls: string[] = [];
  const fetch = (url: string, init?: RequestInit): Promise<Response> => {
    calls.push(url);
    const mode = modes[Math.min(calls.length - 1, modes.length - 1)];
    const signal = init?.signal;
    // Like fetch: an already-aborted signal rejects at once.
    const onAbort = (reject: (e: unknown) => void) => signal?.aborted
      ? reject(signal.reason)
      : signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    if (mode === 'hang') return new Promise((_, reject) => onAbort(reject));
    if (mode === 'net') return Promise.reject(new TypeError('connection reset'));
    if (mode === '500') return Promise.resolve(new Response('{}', { status: 500 }));
    if (mode === 'stall-body') {
      const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"a"')); signal?.addEventListener('abort', () => c.error(signal.reason), { once: true }); } });
      return Promise.resolve(new Response(body, { status: 200 }));
    }
    if (typeof mode === 'object') {
      return Promise.resolve(new Response('{}', { status: 429, headers: mode.retryAfter !== undefined ? { 'Retry-After': mode.retryAfter } : {} }));
    }
    return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
  };
  const sf = createSourceFetch({ fetch, now: () => clock, timeoutMs: 40, spacingMs: 0, log: () => {} });
  return { sf, calls, advance: (ms: number) => { clock += ms; } };
}

describe('sourceFetch: timeout', () => {
  it('a source that never answers is cut off at its timeout', async () => {
    const h = harness(['hang']);
    const t0 = Date.now();
    await expect(h.sf('jikan', 'u')).rejects.toBeInstanceOf(SourceTimeout);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('a source that sends headers and then stalls the body is cut off too', async () => {
    const h = harness(['stall-body']);
    await expect(h.sf('jikan', 'u')).rejects.toBeInstanceOf(SourceTimeout);
  });

  it("the caller's own abort is passed through and is not a timeout", async () => {
    const h = harness(['hang']);
    const c = new AbortController();
    const p = h.sf('jikan', 'u', { signal: c.signal });
    c.abort(new Error('caller left'));
    await expect(p).rejects.toThrow('caller left');
  });
});

describe('sourceFetch: breaker', () => {
  it('two failures in a row skip the source for 10 minutes, without touching the network', async () => {
    const h = harness(['hang', 'net', 'ok']);
    await expect(h.sf('jikan', 'u1')).rejects.toBeInstanceOf(SourceTimeout);
    await expect(h.sf('jikan', 'u2')).rejects.toThrow('connection reset');
    await expect(h.sf('jikan', 'u3')).rejects.toBeInstanceOf(SourceDown);
    expect(h.calls).toHaveLength(2);
    expect(h.sf.isOpen('jikan')).toBe(true);
    expect(h.sf.isOpen('anilist')).toBe(false); // per source
  });

  it('after 10 minutes one call is let through; success closes it', async () => {
    const h = harness(['500', '500', 'ok', 'ok']);
    await h.sf('mangadex', 'a');
    await h.sf('mangadex', 'b'); // 5xx is returned to the caller, and counts
    await expect(h.sf('mangadex', 'c')).rejects.toBeInstanceOf(SourceDown);
    h.advance(BREAKER_OPEN_MS + 1);
    expect((await h.sf('mangadex', 'c')).status).toBe(200);
    expect((await h.sf('mangadex', 'd')).status).toBe(200);
  });

  it('after 10 minutes, one more failure re-opens it at once', async () => {
    const h = harness(['net', 'net', 'net', 'ok']);
    await expect(h.sf('tvmaze', 'a')).rejects.toThrow();
    await expect(h.sf('tvmaze', 'b')).rejects.toThrow();
    h.advance(BREAKER_OPEN_MS + 1);
    await expect(h.sf('tvmaze', 'c')).rejects.toThrow('connection reset');
    await expect(h.sf('tvmaze', 'd')).rejects.toBeInstanceOf(SourceDown);
  });

  it("a caller's abort never counts as the source failing", async () => {
    const h = harness(['hang']);
    for (let i = 0; i < 3; i++) {
      const c = new AbortController();
      const p = h.sf('anilist', 'u', { signal: c.signal });
      c.abort(new Error('left'));
      await expect(p).rejects.toThrow('left');
    }
    expect(h.sf.isOpen('anilist')).toBe(false);
  });

  it('a success between failures resets the count', async () => {
    const h = harness(['net', 'ok', 'net', 'ok']);
    await expect(h.sf('tmdb', 'a')).rejects.toThrow();
    await h.sf('tmdb', 'b');
    await expect(h.sf('tmdb', 'c')).rejects.toThrow();
    expect(h.sf.isOpen('tmdb')).toBe(false);
  });
});

describe('sourceFetch: 429', () => {
  it('a short Retry-After is retried once', async () => {
    const h = harness([{ status: 429, retryAfter: '0' }, 'ok']);
    expect((await h.sf('anilist', 'u')).status).toBe(200);
    expect(h.calls).toHaveLength(2);
  });

  it('a long Retry-After is not retried, and later calls get an instant 429 until it passes', async () => {
    const h = harness([{ status: 429, retryAfter: '60' }, 'ok']);
    expect((await h.sf('anilist', 'u')).status).toBe(429);
    const again = await h.sf('anilist', 'u');
    expect(again.status).toBe(429);
    expect(Number(again.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(h.calls).toHaveLength(1);
    h.advance(61_000);
    expect((await h.sf('anilist', 'u')).status).toBe(200);
  });

  it('429s never open the breaker', async () => {
    const h = harness([{ status: 429, retryAfter: '60' }]);
    await h.sf('anilist', 'u');
    h.advance(61_000);
    await h.sf('anilist', 'u');
    expect(h.sf.isOpen('anilist')).toBe(false);
  });

  it('reads Retry-After as seconds or an HTTP date', () => {
    expect(retryAfterMs('2', 0)).toBe(2000);
    expect(retryAfterMs(new Date(10_000).toUTCString(), 4_000)).toBe(6000);
    expect(retryAfterMs(null, 0)).toBeNull();
    expect(retryAfterMs('soon', 0)).toBeNull();
  });
});

describe('sourceFetch: pacing', () => {
  it('a call abandoned while queued hands its slot back to the next one', async () => {
    // Fake clock (sleeps and now() alike): the wall clock made this flaky on a busy machine, and CI
    // runs it on every push. now is read through Date.now at call time, so the fake one is used.
    vi.useFakeTimers();
    let calls = 0;
    const sf = createSourceFetch({
      fetch: () => { calls += 1; return Promise.resolve(new Response('{}', { status: 200 })); },
      spacingMs: 80, log: () => {}, now: () => Date.now(),
    });
    try {
      await sf('anilist', 'a');           // now; the next slot is due 80 ms later
      const c = new AbortController();
      const queued = sf('anilist', 'b', { signal: c.signal });
      c.abort(new Error('left'));
      await expect(queued).rejects.toThrow('left');
      let done = false;
      const next = sf('anilist', 'c').then(() => { done = true; });
      await vi.advanceTimersByTimeAsync(79);
      expect(done).toBe(false);           // the slot is still 80 ms out
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toBe(true);            // took the abandoned slot (80 ms), not the one after (160 ms)
      await next;
      expect(calls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
