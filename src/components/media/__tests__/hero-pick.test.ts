import { describe, it, expect } from 'vitest';
import { lastUpdatedHero } from '../wall/hero-pick';
import type { MediaItem } from '../types';

const NOW = Date.now();
const ago = (h: number) => new Date(NOW - h * 3600_000).toISOString();
type Row = MediaItem & { last_activity_at?: string | null; latest_changed_at?: string | null; updated_at?: string | null };
const comic = (id: number, o: Partial<Row> = {}): Row => ({
  id, title: `T${id}`, type: 'Manhwa', status: 'Reading', current_chapter: 10, last_known_latest_chapter: 10,
  latest_changed_at: null, last_activity_at: null, updated_at: null, ...o,
} as Row);

describe('lastUpdatedHero (the wall hero = the title he updated last)', () => {
  it('picks his latest own update, whatever grew elsewhere', () => {
    const items = [
      comic(1, { last_activity_at: ago(5) }),
      comic(2, { last_activity_at: ago(0.5) }),
      comic(3, { last_activity_at: ago(40), last_known_latest_chapter: 14, latest_changed_at: ago(0.1) }),
    ];
    expect(lastUpdatedHero(items, undefined, NOW)).toMatchObject({ item: { id: 2 }, reason: 'recent' });
  });

  it('bookkeeping never chooses it: updated_at and latest_changed_at are ignored', () => {
    const items = [
      comic(1, { last_activity_at: ago(3) }),
      comic(2, { last_activity_at: ago(10), updated_at: ago(0.01), latest_changed_at: ago(0.01), last_known_latest_chapter: 12 }),
    ];
    expect(lastUpdatedHero(items, undefined, NOW)?.item.id).toBe(1);
  });

  it('a status change never makes the hero: paused, dropped, back to Plan, or finished with nothing new', () => {
    for (const status of ['On Hold', 'Dropped', 'Plan to Read', 'Plan to Watch', 'Completed']) {
      const items = [comic(1, { last_activity_at: ago(2) }), comic(2, { status, last_activity_at: ago(0.1) })];
      expect(lastUpdatedHero(items, undefined, NOW)?.item.id).toBe(1);
    }
    expect(lastUpdatedHero([comic(2, { status: 'On Hold', last_activity_at: ago(0.1) })], undefined, NOW)).toBeNull();
  });

  it('Watching leads, and a Completed title with something new still can', () => {
    const show = comic(3, { type: 'Series', status: 'Watching', last_activity_at: ago(0.5) } as Partial<Row>);
    expect(lastUpdatedHero([comic(1, { last_activity_at: ago(2) }), show], undefined, NOW)?.item.id).toBe(3);
    const grew = comic(2, { status: 'Completed', last_activity_at: ago(0.1), last_known_latest_chapter: 14, latest_changed_at: ago(1) });
    expect(lastUpdatedHero([comic(1, { last_activity_at: ago(2) }), grew], undefined, NOW)).toMatchObject({ item: { id: 2 }, reason: 'returned' });
  });

  it('carries the growth reason when his last title has something new', () => {
    const r = lastUpdatedHero([comic(1, { last_activity_at: ago(1), last_known_latest_chapter: 13, latest_changed_at: ago(2) })], undefined, NOW);
    expect(r).toMatchObject({ item: { id: 1 }, reason: 'new' });
  });

  it('a probably-wrong link is skipped for the next one', () => {
    const items = [comic(1, { last_activity_at: ago(1) }), comic(2, { last_activity_at: ago(2) })];
    expect(lastUpdatedHero(items, new Set([1]), NOW)?.item.id).toBe(2);
  });

  it('one import stamp on many rows: the newer row, every load', () => {
    const at = ago(1);
    expect(lastUpdatedHero([comic(4, { last_activity_at: at }), comic(9, { last_activity_at: at }), comic(6, { last_activity_at: at })], undefined, NOW)?.item.id).toBe(9);
  });

  it('nothing he touched: no hero', () => {
    expect(lastUpdatedHero([comic(1), comic(2, { last_activity_at: 'garbage' })], undefined, NOW)).toBeNull();
  });
});
