import { describe, it, expect } from 'vitest';
import { nextUp } from '../next-up';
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
