import { describe, it, expect } from 'vitest';
import { newThisWeek, nextUp, upNext, upNextAction } from '../next-up';
import type { MediaItem } from '../types';

const NOW = Date.now();
const ago = (h: number) => new Date(NOW - h * 3600_000).toISOString();
type Row = MediaItem & { last_activity_at?: string | null; latest_changed_at?: string | null };
const comic = (id: number, o: Partial<Row> = {}): Row => ({
  id, title: `T${id}`, type: 'Manhwa', status: 'Reading', current_chapter: 10, last_known_latest_chapter: 10,
  latest_changed_at: null, last_activity_at: null, ...o,
} as Row);

describe('nextUp (the Media hero and the Dashboard door share it)', () => {
  it('leads with what grew this week, newest first, over anything he touched', () => {
    const items = [
      comic(1, { last_activity_at: ago(0.1) }),
      comic(2, { last_known_latest_chapter: 14, latest_changed_at: ago(30) }),
      comic(3, { last_known_latest_chapter: 12, latest_changed_at: ago(2) }),
    ];
    const r = nextUp(items);
    expect(r.hero?.item.id).toBe(3);
    expect(r.strip.map((e) => e.item.id)).toEqual([3, 2, 1]);
  });

  it('a finished show that came back counts as grown', () => {
    const r = nextUp([comic(1, { last_activity_at: ago(1) }), comic(2, { status: 'Completed', last_known_latest_chapter: 12, latest_changed_at: ago(3) })]);
    expect(r.hero).toMatchObject({ reason: 'returned', item: { id: 2 } });
  });

  it('nothing grew: the last title he touched that he still follows; a planned one never leads', () => {
    const r = nextUp([comic(1, { status: 'Plan to Read', last_activity_at: ago(0.1) }), comic(2, { last_activity_at: ago(5) })]);
    expect(r.hero).toMatchObject({ reason: 'recent', item: { id: 2 } });
  });

  it('a probably-wrong link is never next up', () => {
    const items = [comic(1, { last_known_latest_chapter: 20, latest_changed_at: ago(1) }), comic(2, { last_known_latest_chapter: 12, latest_changed_at: ago(2) })];
    expect(nextUp(items, new Set([1])).hero?.item.id).toBe(2);
  });

  it('nothing real: no hero, no strip', () => {
    expect(nextUp([comic(1)])).toEqual({ hero: null, strip: [] });
  });

  it('the door (a small read) and the wall (the whole library) agree on the same rows', () => {
    const all = Array.from({ length: 30 }, (_, k) => comic(k + 1, { last_activity_at: ago(k + 1) }));
    all.push(comic(99, { last_known_latest_chapter: 11, latest_changed_at: ago(4) }));
    const door = [...all].sort((a, b) => Date.parse(b.last_activity_at ?? '') - Date.parse(a.last_activity_at ?? '')).slice(0, 12).concat(all[30]);
    expect(nextUp(door).hero?.item.id).toBe(nextUp(all).hero?.item.id);
  });
});

describe('upNext (pick A: the tray and the rail)', () => {
  it('what grew first, then everything he is reading by last read, linked or not; never the hero', () => {
    const items = [
      comic(1, { last_activity_at: ago(1) }),
      comic(2, { last_known_latest_chapter: null, link_status: null, last_activity_at: ago(2) } as Partial<Row>),
      comic(3, { last_known_latest_chapter: 14, latest_changed_at: ago(3), last_activity_at: ago(40) }),
      comic(4, { last_activity_at: ago(0.5) }),
    ];
    const r = upNext(items, new Set(), 4);
    expect(r.entries.map((e) => e.item.id)).toEqual([3, 1, 2]);
    expect(r.withNew).toBe(1);
  });

  it('planned, paused and finished titles stay out unless a finished one came back', () => {
    const items = [
      comic(1, { status: 'Plan to Read', last_activity_at: ago(1) }),
      comic(2, { status: 'On Hold', last_activity_at: ago(1) }),
      comic(3, { status: 'Completed', last_activity_at: ago(1) }),
      comic(4, { status: 'Completed', last_known_latest_chapter: 12, latest_changed_at: ago(2) }),
    ];
    expect(upNext(items).entries.map((e) => [e.item.id, e.reason])).toEqual([[4, 'returned']]);
  });

  it('"N new this week" is one count: the hero and suspects as the door counts, a title read up to date not at all', () => {
    const items = [
      comic(1, { last_known_latest_chapter: 12, latest_changed_at: ago(2) }),
      comic(2, { last_known_latest_chapter: 12, latest_changed_at: ago(3) }),
      comic(3, { current_chapter: 12, last_known_latest_chapter: 12, latest_changed_at: ago(4) }),
      comic(4, { last_known_latest_chapter: 12, latest_changed_at: ago(24 * 9) }),
      comic(5, { last_known_latest_chapter: 12, latest_changed_at: ago(5) }),
    ];
    expect(newThisWeek(items, new Set([5]))).toBe(2);
    expect(upNext(items, new Set([5]), 1).withNew).toBe(2);
  });

  it('"N new this week" counts every such title, past the list cap', () => {
    const items = Array.from({ length: 30 }, (_, k) => comic(k + 1, { last_known_latest_chapter: 12, latest_changed_at: ago(k + 1) }));
    const r = upNext(items, new Set(), null, 20);
    expect(r.entries).toHaveLength(20);
    expect(r.withNew).toBe(30);
  });

  it('a probably-wrong link stays out', () => {
    expect(upNext([comic(1, { last_activity_at: ago(1) })], new Set([1])).entries).toEqual([]);
  });

  it('each row carries one action: +1 to the next, or Start S<n> on a show that came back', () => {
    expect(upNextAction(comic(1))).toEqual({ kind: 'plus', label: '+1 · Ch 11' });
    const show = { id: 5, title: 'S', type: 'Series', status: 'Completed', current_season: 3, current_episode: 10, last_known_latest_season: 4 } as Row;
    expect(upNextAction(show)).toMatchObject({ kind: 'start', label: 'Start S4' });
  });
});
