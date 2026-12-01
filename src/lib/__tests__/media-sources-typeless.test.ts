import { describe, expect, it, vi } from 'vitest';
import type { EdgeResult } from '@/lib/edge-function';

const answers = new Map<string, EdgeResult>();
const asked: Array<Record<string, unknown>> = [];
vi.mock('@/lib/edge-function', () => ({
  mediaSearchCall: async (params: Record<string, unknown>) => { asked.push(params); return answers.get(String(params.type)) ?? { ok: false, reason: 'network', status: null }; },
  mediaSearchGet: async () => null,
}));
const { fanOutSearch, typelessSearch } = await import('@/lib/media-sources');

const run = async () => {
  const out = new Map<string, unknown>();
  await fanOutSearch.search('solo', ['comic', 'anime', 'tv', 'film'], { onLeg: (leg, o) => out.set(leg, o) });
  return out;
};

describe('fanOutSearch (the typeless adapter today)', () => {
  it('asks one action=search per family, via a type that routes to that family', async () => {
    answers.clear(); asked.length = 0;
    await run();
    expect(asked.map((p) => p.type).sort()).toEqual(['anime', 'manhwa', 'movie', 'series']);
    expect(asked.every((p) => p.action === 'search' && p.q === 'solo')).toBe(true);
    expect(typelessSearch).toBe(fanOutSearch);
    expect(fanOutSearch.sourcesOf('comic')).toEqual(['anilist', 'mangaupdates', 'mangadex']);
    expect(fanOutSearch.sourcesOf('film')).toEqual(['tmdb']);
  });

  it('reads the body of a 429 / 503 search (per-source states) instead of dropping it', async () => {
    answers.clear();
    answers.set('manhwa', { ok: false, reason: 'rate_limited', status: 429, retryAfterMs: 5000, data: {
      action: 'search', candidates: [], sources: [{ source: 'anilist', state: 'rate_limited', count: 0 }, { source: 'mangaupdates', state: 'rate_limited', count: 0 }],
    } });
    answers.set('anime', { ok: false, reason: 'server', status: 503, data: {
      action: 'search', candidates: [], sources: [{ source: 'anilist', state: 'error', count: 0, reason: 'timeout' }],
    } });
    answers.set('series', { ok: true, data: { action: 'search', candidates: [], sources: [{ source: 'tmdb', state: 'empty', count: 0 }] } });
    answers.set('movie', { ok: false, reason: 'unauthenticated', status: 401 });
    const out = await run();
    expect(out.get('comic')).toEqual({ ok: true, candidates: [], sources: [
      { source: 'anilist', state: 'rate_limited', count: 0, retryAfterMs: 5000 },
      { source: 'mangaupdates', state: 'rate_limited', count: 0, retryAfterMs: 5000 },
    ] });
    expect(out.get('anime')).toMatchObject({ ok: true, sources: [{ state: 'error', reason: 'timeout' }] });
    expect(out.get('tv')).toMatchObject({ ok: true });
    expect(out.get('film')).toEqual({ ok: false, reason: 'unauthenticated' });
  });

  it('a 200 that is not a search answer (an old edge) is a server failure', async () => {
    answers.clear();
    for (const t of ['manhwa', 'anime', 'series', 'movie']) answers.set(t, { ok: true, data: { results: [] } });
    const out = await run();
    expect(out.get('comic')).toEqual({ ok: false, reason: 'server' });
  });
});
