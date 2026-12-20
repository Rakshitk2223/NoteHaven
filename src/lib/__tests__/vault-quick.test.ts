import { describe, expect, it } from 'vitest';
import { dayLabel, parseRecents, pushRecent, quickPicks, whyLabel } from '@/lib/vault-quick';

const NOW = new Date(2026, 11, 20, 15, 0).getTime();
const day = (n: number) => new Date(2026, 11, 20 - n, 10, 0).toISOString();

describe('quickPicks', () => {
  const files = [
    { id: 1, created_at: day(30) },
    { id: 2, created_at: day(20), is_starred: true, updated_at: day(2) },
    { id: 3, created_at: day(1) },
    { id: 4, created_at: day(10), is_starred: true, updated_at: day(1) },
    { id: 5, created_at: day(0) },
    { id: 6, created_at: day(5) },
    { id: 7, created_at: day(7) },
  ];

  it('starred first (newest change), then opened on this device, then newest uploads, no repeats', () => {
    const picks = quickPicks(files, [{ id: 1, at: NOW - 1000 }, { id: 4, at: NOW }], 6);
    expect(picks.map(p => p.file.id)).toEqual([4, 2, 1, 5, 3, 6]);
    expect(picks.map(p => p.why.kind)).toEqual(['starred', 'starred', 'opened', 'added', 'added', 'added']);
  });

  it('skips opens of files that are gone and stops at max', () => {
    expect(quickPicks(files, [{ id: 99, at: NOW }], 3).map(p => p.file.id)).toEqual([4, 2, 5]);
  });

  it('an empty vault gives nothing', () => {
    expect(quickPicks([], [{ id: 1, at: NOW }])).toEqual([]);
  });
});

describe('labels', () => {
  it('counts calendar days on this device', () => {
    expect(dayLabel(new Date(2026, 11, 20, 0, 5).getTime(), NOW)).toBe('Today');
    expect(dayLabel(new Date(2026, 11, 19, 23, 55).getTime(), NOW)).toBe('Yesterday');
    expect(dayLabel(new Date(2026, 11, 17, 12).getTime(), NOW)).toBe('3 days ago');
  });

  it('reads as a short line under the tile', () => {
    expect(whyLabel({ kind: 'starred' }, NOW)).toBe('Starred');
    expect(whyLabel({ kind: 'opened', at: NOW }, NOW)).toBe('Opened today');
    expect(whyLabel({ kind: 'added', at: new Date(2026, 11, 17, 12).getTime() }, NOW)).toBe('Added 3 days ago');
  });
});

describe('recents storage', () => {
  it('keeps one entry per file, newest first, capped', () => {
    let list = pushRecent([], 1, 1);
    list = pushRecent(list, 2, 2);
    list = pushRecent(list, 1, 3);
    expect(list).toEqual([{ id: 1, at: 3 }, { id: 2, at: 2 }]);
    expect(pushRecent(Array.from({ length: 12 }, (_, i) => ({ id: i, at: i })), 50, 99)).toHaveLength(12);
  });

  it('drops malformed stored entries', () => {
    expect(parseRecents([{ id: 1, at: 2 }, { id: 'x', at: 1 }, null, { id: 3 }])).toEqual([{ id: 1, at: 2 }]);
    expect(parseRecents('nope')).toEqual([]);
  });
});
