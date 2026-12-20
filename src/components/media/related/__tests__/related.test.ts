import { describe, expect, it, vi } from 'vitest';
import {
  dropOwned, parseRelated, relatedMeta, relatedStaleMs, relatedTarget, settler, RELATED_SETTLE_MS, type RelatedItem,
} from '../related';

const rec = (id: string, title: string, extra: Partial<RelatedItem> = {}): RelatedItem =>
  ({ source: 'anilist', id, title, kind: 'anime', format: 'TV', country: 'JP', year: 2024, cover: `https://img/${id}.jpg`, ...extra });

describe('which work to ask about', () => {
  it('his title’s own AniList or MangaUpdates link only', () => {
    expect(relatedTarget({ link_status: 'linked', source: 'anilist', source_id: '21' })).toEqual({ source: 'anilist', id: '21' });
    expect(relatedTarget({ link_status: 'linked', source: 'mangaupdates', source_id: '74023889153' })).toEqual({ source: 'mangaupdates', id: '74023889153' });
    expect(relatedTarget({ link_status: 'linked', source: 'tmdb', source_id: '9' })).toBeNull();
    expect(relatedTarget({ link_status: 'none', source: 'anilist', source_id: '21' })).toBeNull();
    expect(relatedTarget({ link_status: 'linked', source: 'anilist', source_id: '21; x' })).toBeNull();
  });
});

describe('the edge’s answer', () => {
  it('keeps only well-formed picks; https covers only; trims what it shows', () => {
    const a = parseRelated({
      state: 'ok', retry_after: 0,
      items: [
        rec('1', '  Cloudstep Immortal '), { ...rec('2', 'B'), cover: 'http://plain/2.jpg' }, { ...rec('x', 'Bad id') },
        { ...rec('3', '') }, { ...rec('4', 'D'), source: 'tmdb' }, { ...rec('5', 'E'), kind: 'weird', year: 'soon' },
      ],
    })!;
    expect(a.items.map((i) => i.id)).toEqual(['1', '2', '5']);
    expect(a.items[0].title).toBe('Cloudstep Immortal');
    expect(a.items[1].cover).toBeNull();
    expect(a.items[2]).toMatchObject({ kind: 'comic', year: null });
    expect(a.retry_after).toBeUndefined();
    expect(parseRelated({ state: 'nope', items: [] })).toBeNull();
    expect(parseRelated(null)).toBeNull();
  });
});

describe('leaving out what he has', () => {
  const lib = [
    { title: 'Iron Orchid', link_status: 'linked', source: 'anilist', source_id: '7' },
    { title: 'Seoul After Rain', link_status: 'linked', source: 'tmdb', source_id: '5', structure_source: 'anilist', structure_id: '8' },
    { title: 'The Quiet Regent', link_status: 'none', source: null, source_id: null },
  ];

  it('by link (his title’s or its show’s) and by title, keeping the source’s order, at most 6', () => {
    const picks = dropOwned([
      rec('7', 'Something Else'), rec('8', 'Other'), rec('9', 'the quiet regent'), rec('10', 'Lowtide Sword Saint'),
      ...Array.from({ length: 8 }, (_, i) => rec(String(20 + i), `New ${i}`)),
    ], lib);
    expect(picks.map((p) => p.id)).toEqual(['10', '20', '21', '22', '23', '24']);
  });

  it('reads as a card line', () => {
    expect(relatedMeta(rec('1', 'A'))).toBe('Anime · 2024');
    expect(relatedMeta(rec('1', 'A', { kind: 'comic', format: 'Manhwa', year: null }))).toBe('Manhwa');
  });
});

describe('client pacing', () => {
  it('stepping through titles asks only about the one he stays on', () => {
    vi.useFakeTimers();
    const asked: string[] = [];
    const s = settler<string>(RELATED_SETTLE_MS, (k) => asked.push(k));
    s.push('anilist:1'); vi.advanceTimersByTime(300);
    s.push('anilist:2'); vi.advanceTimersByTime(300);
    s.push('anilist:3'); vi.advanceTimersByTime(RELATED_SETTLE_MS - 1);
    expect(asked).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(asked).toEqual(['anilist:3']);
    s.push('anilist:4'); s.cancel(); vi.advanceTimersByTime(RELATED_SETTLE_MS * 2);
    expect(asked).toEqual(['anilist:3']); // closed before it settled: nothing asked
    vi.useRealTimers();
  });

  it('a day for an answer; a rate limit only until its wait is up; a failure 5 min', () => {
    expect(relatedStaleMs({ state: 'ok', items: [] })).toBe(86_400_000);
    expect(relatedStaleMs({ state: 'empty', items: [] })).toBe(86_400_000);
    expect(relatedStaleMs({ state: 'rate_limited', items: [], retry_after: 40 })).toBe(40_000);
    expect(relatedStaleMs({ state: 'rate_limited', items: [] })).toBe(60_000);
    expect(relatedStaleMs({ state: 'unavailable', items: [] })).toBe(300_000);
    expect(relatedStaleMs(null)).toBe(0);
  });
});
