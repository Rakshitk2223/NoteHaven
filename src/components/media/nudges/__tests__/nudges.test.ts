import { describe, expect, it } from 'vitest';
import {
  batchFor, closeBatch, currentNudge, idleText, markDone, nudgeVerb, parseBatch, parseSnooze, snoozeTitle, staleTitles,
  NUDGE_BATCH, type NudgeRow,
} from '../nudges';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-20T10:00:00+05:30');
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
const row = (id: number, days: number | null, status = 'Reading'): NudgeRow => ({ id, title: `T${id}`, status, last_activity_at: days === null ? null : ago(days) });

describe('staleTitles', () => {
  it('takes Watching / Reading untouched 60+ days, oldest first, ties by id', () => {
    const items = [row(5, 70), row(2, 200), row(3, 200), row(4, 59), row(6, 300, 'Completed'), row(7, 300, 'On Hold'), row(8, 90, 'Watching'), row(9, null)];
    expect(staleTitles(items, NOW, {}).map((r) => r.id)).toEqual([2, 3, 8, 5]);
  });

  it('skips a snoozed title until its snooze ends', () => {
    const items = [row(1, 100), row(2, 100)];
    const s = snoozeTitle({}, 1, NOW);
    expect(staleTitles(items, NOW, s).map((r) => r.id)).toEqual([2]);
    expect(staleTitles(items, NOW + 91 * DAY, s).map((r) => r.id)).toEqual([1, 2]);
  });
});

describe('batches', () => {
  const items = Array.from({ length: 8 }, (_, i) => row(i + 1, 100 + i));

  it('picks at most five, and keeps the same batch for a week', () => {
    const b = batchFor(null, items, NOW, {})!;
    expect(b.ids).toEqual([8, 7, 6, 5, 4]);
    expect(b.ids).toHaveLength(NUDGE_BATCH);
    expect(batchFor(b, items, NOW + 6 * DAY, {})).toBe(b);
    expect(batchFor(b, items, NOW + 7 * DAY, {})!.at).toBe(NOW + 7 * DAY);
  });

  it('is null when nothing is stale', () => {
    expect(batchFor(null, [row(1, 3)], NOW, {})).toBeNull();
  });

  it('shows one at a time, on its day only, and × ends it', () => {
    const b = batchFor(null, items, NOW, {})!;
    expect(currentNudge(b, items, NOW, {})).toMatchObject({ index: 1, total: 5, item: { id: 8 } });
    const after = markDone(b, 8);
    expect(currentNudge(after, items, NOW + 3_600_000, {})).toMatchObject({ index: 2, item: { id: 7 } });
    expect(currentNudge(after, items, NOW + 25 * 3_600_000, {})).toBeNull();
    expect(currentNudge(closeBatch(after), items, NOW, {})).toBeNull();
  });

  it('skips a title logged, paused or deleted since the pick', () => {
    const b = batchFor(null, items, NOW, {})!;
    const changed = items.filter((r) => r.id !== 8).map((r) => (r.id === 7 ? { ...r, last_activity_at: ago(0) } : r.id === 6 ? { ...r, status: 'On Hold' } : r));
    expect(currentNudge(b, changed, NOW, {})).toMatchObject({ index: 4, item: { id: 5 } });
  });
});

describe('storage parsing', () => {
  it('drops malformed and expired snoozes', () => {
    expect(parseSnooze('{"1":' + (NOW + 5) + ',"2":' + (NOW - 5) + ',"x":5,"3":"soon"}', NOW)).toEqual({ 1: NOW + 5 });
    expect(parseSnooze('not json', NOW)).toEqual({});
    expect(parseSnooze('[1,2]', NOW)).toEqual({});
  });

  it('reads a stored batch or nothing', () => {
    expect(parseBatch(JSON.stringify({ at: NOW, ids: [1, 2], done: [1] }))).toEqual({ at: NOW, ids: [1, 2], done: [1], closed: false });
    expect(parseBatch('{"at":"x","ids":[]}')).toBeNull();
    expect(parseBatch(null)).toBeNull();
  });
});

describe('words', () => {
  it('asks reading or watching', () => {
    expect(nudgeVerb('Reading')).toBe('Still reading');
    expect(nudgeVerb('Watching')).toBe('Still watching');
  });

  it('says how long ago', () => {
    expect(idleText(ago(61), NOW)).toBe('2 months ago');
    expect(idleText(ago(181), NOW)).toBe('5 months ago');
    expect(idleText(ago(400), NOW)).toBe('a year ago');
    expect(idleText(ago(800), NOW)).toBe('2 years ago');
    expect(idleText(null, NOW)).toBe('');
  });
});
