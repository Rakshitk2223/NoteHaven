import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addKeep, isKeptIn, keepKey, readKeeps, readSuspectIds, writeSuspectIds } from '@/lib/link-keep';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v); },
  removeItem: (k: string) => { store.delete(k); },
});
beforeEach(() => store.clear());

describe('Keep a link he checked', () => {
  it('is for this title and this linked work: a relink brings the doubt back', () => {
    const row = { id: 7, source: 'anilist', source_id: '101' };
    addKeep(row);
    expect(isKeptIn(readKeeps(), row)).toBe(true);
    expect(isKeptIn(readKeeps(), { ...row, source_id: '202' })).toBe(false);
    expect(keepKey(row)).toBe('7|anilist:101');
  });
  it('corrupt storage reads as nothing kept', () => {
    store.set('notehaven.linkKeeps:v1', '{nope');
    expect(readKeeps().size).toBe(0);
  });
});

describe('the suspects the Dashboard door leaves out', () => {
  it('round-trips ids', () => {
    writeSuspectIds([3, 9]);
    expect([...readSuspectIds()]).toEqual([3, 9]);
  });
});
