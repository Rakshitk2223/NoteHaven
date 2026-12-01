import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
const { casPartWrite, PartConflictError } = await import('@/lib/media-progress-write');
type PartProgressMap = import('@/lib/media-progress-write').PartProgressMap;

const item = { id: 7, user_id: 'u' };
function server(initial: PartProgressMap | null) {
  let state = initial;
  const logs: Array<Record<string, unknown>> = [];
  return {
    logs,
    get: () => state,
    deps: {
      read: async () => (state ? { ...state } : null),
      write: async (_id: number, _u: string, next: PartProgressMap | null, expected: PartProgressMap | null) => {
        if (JSON.stringify(state) !== JSON.stringify(expected)) return false;
        state = next;
        return true;
      },
      log: async (row: Record<string, unknown>) => { logs.push(row); },
    },
  };
}

describe('casPartWrite', () => {
  it('sets one part, logs it with part_key', async () => {
    const s = server(null);
    const out = await casPartWrite(item, 'anilist:5', 6, undefined, {}, s.deps);
    expect(out).toMatchObject({ from: null, to: 6, wrote: true });
    expect(s.get()).toEqual({ 'anilist:5': 6 });
    expect(s.logs).toEqual([expect.objectContaining({ part_key: 'anilist:5', field: 'current_episode', from_value: null, to_value: 6, kind: 'log' })]);
  });
  it('a stored 0 is a skip; null forgets the key (back to implied)', async () => {
    const s = server({ 'anilist:5': 6, 'anilist:9': 2 });
    await casPartWrite(item, 'anilist:9', 0, 2, {}, s.deps);
    expect(s.get()).toEqual({ 'anilist:5': 6, 'anilist:9': 0 });
    await casPartWrite(item, 'anilist:5', null, 6, {}, s.deps);
    await casPartWrite(item, 'anilist:9', null, 0, {}, s.deps);
    expect(s.get()).toBeNull();
  });
  it('a race on another key re-reads and keeps both', async () => {
    const s = server({ 'anilist:1': 1 });
    let other = false;
    // Another device writes a different key between this read and this write.
    const deps = { ...s.deps, write: async (id: number, u: string, next: PartProgressMap | null, exp: PartProgressMap | null) => {
      if (!other) { other = true; await s.deps.write(id, u, { 'anilist:1': 1, 'anilist:2': 4 }, exp); return false; }
      return s.deps.write(id, u, next, exp);
    } };
    await casPartWrite(item, 'anilist:3', 5, undefined, {}, deps);
    expect(s.get()).toEqual({ 'anilist:1': 1, 'anilist:2': 4, 'anilist:3': 5 });
  });
  it('this part changed elsewhere: conflict, nothing written', async () => {
    const s = server({ 'anilist:5': 8 });
    await expect(casPartWrite(item, 'anilist:5', 7, 6, {}, s.deps)).rejects.toBeInstanceOf(PartConflictError);
    expect(s.get()).toEqual({ 'anilist:5': 8 });
    expect(s.logs).toEqual([]);
  });
  it('already there: no write, no log', async () => {
    const s = server({ 'anilist:5': 6 });
    expect(await casPartWrite(item, 'anilist:5', 6, 6, {}, s.deps)).toMatchObject({ wrote: false });
    expect(s.logs).toEqual([]);
  });
});
