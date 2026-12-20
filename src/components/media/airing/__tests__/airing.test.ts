import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import {
  airingCaption, airingOf, airingPairs, airingSheetText, withAiring, AIRING_CHUNK, type AiringItem, type NextAiring,
} from '../airing';
import { loadAiring } from '../airing-load';

// Local times, so the expectations hold in IST (his Mac) and UTC (CI) alike.
// Sunday 20 Dec 2026, 10:00 local.
const NOW = new Date(2026, 11, 20, 10, 0).getTime();
const iso = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString();
const show = (extra: Partial<AiringItem> = {}): AiringItem =>
  ({ status: 'Watching', link_status: 'linked', source: 'anilist', source_id: '1', current_season: 4, current_episode: 21, ...extra });
const at = (n: NextAiring, item = show()) => airingOf(item, new Map([['anilist:1', n]]), NOW);
const both = (n: NextAiring, item = show()) => { const a = at(n, item)!; return [airingCaption(a, NOW), airingSheetText(a, NOW)]; };

describe('airing countdown', () => {
  it('this week: the day on the card, day + time + how long in the sheet', () => {
    expect(both({ episode: 22, airs_at: iso(25, 18, 30) })).toEqual(['E22 Fri', 'Next: E22 · Fri 18:30 · in 5 days']);
  });

  it('within 24 h: the time; tomorrow’s names its day, so it never reads as this morning', () => {
    expect(both({ episode: 22, airs_at: iso(20, 18) })).toEqual(['E22 18:00', 'Next: E22 · today 18:00 · in 8 hours']);
    expect(both({ episode: 22, airs_at: iso(21, 9) })).toEqual(['E22 Mon 09:00', 'Next: E22 · tomorrow 09:00 · in 23 hours']);
    expect(both({ episode: 22, airs_at: iso(20, 10, 20) })[1]).toBe('Next: E22 · today 10:20 · in 20 min');
  });

  it('a bare date (TMDB) never shows a time, and counts as coming until its day is over', () => {
    expect(both({ episode: 22, airs_at: '2026-12-20' })).toEqual(['E22 today', 'Next: E22 · today']);
    expect(both({ episode: 22, airs_at: '2026-12-21' })).toEqual(['E22 Mon', 'Next: E22 · tomorrow']);
    expect(both({ episode: 22, airs_at: '2026-12-23' })).toEqual(['E22 Wed', 'Next: E22 · Wed 23 Dec · in 3 days']);
    expect(both({ episode: 22, airs_at: '2027-01-02' })).toEqual(['E22 2 Jan', 'Next: E22 · 2 Jan · in 13 days']);
  });

  it('once it has aired, nothing (never "yesterday")', () => {
    expect(at({ episode: 22, airs_at: iso(20, 9, 59) })).toBeNull();
    expect(at({ episode: 3, airs_at: '2026-12-19' })).toBeNull();
    expect(at({ episode: 22, airs_at: 'soon' })).toBeNull();
    expect(at({ episode: 0, airs_at: iso(25, 18) })).toBeNull();
  });

  it('names the episode in his numbering: his next one, or E1 of his next season', () => {
    expect(both({ episode: 1, season: 5, airs_at: iso(26, 18) })[0]).toBe('S5 E1 Sat');
    expect(both({ episode: 22, season: 4, airs_at: iso(26, 18) })[0]).toBe('E22 Sat');
    expect(both({ episode: 1, airs_at: iso(26, 18) }, show({ current_season: null, current_episode: null }))[0]).toBe('E1 Sat');
  });

  it('when the source counts differently, says only when (never a number that isn’t his)', () => {
    // Seen on his wall: he's on S2 · E22, the source says S1 E54; he's on E86, it says E172.
    expect(both({ episode: 54, season: 1, airs_at: iso(26, 18) }, show({ current_season: 2, current_episode: 22 })))
      .toEqual(['Next Sat', 'Next: new episode · Sat 18:00 · in 6 days']);
    expect(both({ episode: 172, airs_at: iso(21, 7, 30) }, show({ current_season: null, current_episode: 86 }))[0]).toBe('Next Mon 07:30');
    expect(both({ episode: 3, season: 5, airs_at: iso(26, 18) })[0]).toBe('Next Sat');
  });

  it('only Watching titles with a link; a structure link is read first', () => {
    const n = { episode: 22, airs_at: iso(25, 18) };
    for (const x of [{ status: 'Reading' }, { status: 'Plan to Watch' }, { status: 'Completed' }, { link_status: 'none' }, { source_id: null }]) {
      expect(at(n, show(x as Partial<AiringItem>))).toBeNull();
    }
    const map = new Map<string, NextAiring>([['anilist:1', n], ['tmdb:9', { episode: 3, season: 2, airs_at: iso(23, 21) }]]);
    expect(airingOf(show({ structure_source: 'tmdb', structure_id: '9' }), map, NOW)).toMatchObject({ episode: 3, season: 2, label: null });
  });

  it('the card: new beats the countdown; the countdown stands in for "Caught up"', () => {
    expect(withAiring({ main: 'S4 · E20', extra: '1 new' }, 'E22 Fri')).toEqual({ main: 'S4 · E20', extra: '1 new', airing: null, airingSpoken: null });
    expect(withAiring({ main: 'S4 · E21 · Caught up', extra: null }, 'E22 Fri')).toEqual({ main: 'S4 · E21', extra: null, airing: 'E22 Fri', airingSpoken: 'next E22 Fri' });
    expect(withAiring({ main: 'S2 · E22', extra: null }, 'Next Sat').airingSpoken).toBe('next episode Sat');
    expect(withAiring({ main: 'Watching', extra: null }, null)).toEqual({ main: 'Watching', extra: null, airing: null, airingSpoken: null });
  });
});

describe('reading next_airing', () => {
  it('each (source, id) once, structure links included, nothing for titles that cannot air', () => {
    expect(airingPairs([
      show(), show({ source_id: '2', structure_source: 'tmdb', structure_id: '9' }), show({ source_id: '1' }),
      show({ status: 'Reading', source_id: '3' }),
    ])).toEqual([{ source: 'anilist', id: '1' }, { source: 'anilist', id: '2' }, { source: 'tmdb', id: '9' }]);
  });

  it('one request per source per chunk of ids, and none when nothing is Watching', async () => {
    const read = vi.fn(async (source: string, ids: string[]) => ids.filter((id) => id === '5').map((id) => ({ source, source_id: id, next_airing: { episode: 2, airs_at: iso(25, 18) } })));
    const pairs = [
      ...Array.from({ length: AIRING_CHUNK * 2 + 50 }, (_, i) => ({ source: 'anilist', id: String(i) })),
      { source: 'tmdb', id: '5' },
    ];
    const map = await loadAiring(pairs, read);
    expect(read).toHaveBeenCalledTimes(4);
    expect(read.mock.calls.every(([, ids]) => ids.length <= AIRING_CHUNK)).toBe(true);
    expect([...map.keys()]).toEqual(['anilist:5', 'tmdb:5']);
    read.mockClear();
    await loadAiring([], read);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('the countdown store', () => {
  it('a card re-reads only its own words; nothing without data', async () => {
    const { createAiringStore, airingSnapshot } = await import('../useAiring');
    const store = createAiringStore();
    const seen = vi.fn();
    const off = store.subscribe(seen);
    expect(airingSnapshot(show(), store.get())).toBe('');
    store.set({ map: new Map([['anilist:1', { episode: 22, airs_at: iso(25, 18, 30) }]]), now: NOW });
    expect(seen).toHaveBeenCalledTimes(1);
    const a = airingSnapshot(show(), store.get());
    expect(a).toBe('E22 Fri\nNext: E22 · Fri 18:30 · in 5 days');
    store.set({ ...store.get()!, now: NOW + 60_000 });
    expect(airingSnapshot(show(), store.get())).toBe(a); // same words a minute later: the card doesn't re-render
    expect(airingSnapshot(show({ source_id: '2' }), store.get())).toBe('');
    off();
  });
});
