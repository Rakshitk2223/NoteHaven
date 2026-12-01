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

const { casPartMove, planPartMove, ProgressConflictError } = await import('@/lib/media-progress-write');
const { planUpdate, dueForUpdate } = await import('@/lib/media-update');
type PartMoveState = import('@/lib/media-progress-write').PartMoveState;

describe('moving to the next part (the link follows him)', () => {
  const S3: PartMoveState = {
    source_id: '303', current_season: 3, current_episode: 24, part_progress: { 'anilist:150': 1 },
    last_known_latest_season: 3, last_known_latest_episode: 24, last_known_latest_chapter: null, linked_at: '2026-10-01T00:00:00.000Z',
  };
  const NOW = '2026-12-01T12:00:00.000Z';

  it('one state: new link, new position, finished part recorded, latests cleared, linked_at now', () => {
    const after = planPartMove(S3, { source_id: '404', season: 4, episode: 1 }, { key: 'anilist:303', episodes: 24 }, NOW);
    expect(after).toEqual({
      source_id: '404', current_season: 4, current_episode: 1, part_progress: { 'anilist:150': 1, 'anilist:303': 24 },
      last_known_latest_season: null, last_known_latest_episode: null, last_known_latest_chapter: null, linked_at: NOW,
    });
  });

  it('writes once, guarded on every column it read; History gets the new part_key', async () => {
    const writes: Array<[PartMoveState, PartMoveState]> = [];
    const logs: Array<Record<string, unknown>> = [];
    const after = planPartMove(S3, { source_id: '404', season: 4, episode: 1 }, { key: 'anilist:303', episodes: 24 }, NOW);
    await casPartMove({ id: 1, user_id: 'u' }, S3, after, { partKey: 'anilist:404' }, {
      write: async (_i, _u, a, b) => { writes.push([a, b]); return true; },
      log: async (r) => { logs.push(r); },
    });
    expect(writes).toEqual([[after, S3]]);
    expect(logs).toEqual([expect.objectContaining({ part_key: 'anilist:404', from_value: 24, to_value: 1, season: 4, kind: 'log' })]);
  });

  it('Undo is the same move backwards: every column back exactly', async () => {
    const after = planPartMove(S3, { source_id: '404', season: 4, episode: 1 }, { key: 'anilist:303', episodes: 24 }, NOW);
    let row: PartMoveState = after;
    await casPartMove({ id: 1, user_id: 'u' }, after, S3, { kind: 'undo', partKey: 'anilist:303' }, {
      write: async (_i, _u, a, b) => { if (JSON.stringify(row) !== JSON.stringify(b)) return false; row = a; return true; },
      log: async () => {},
    });
    expect(row).toEqual(S3);
  });

  it('changed since he looked: a conflict, nothing logged', async () => {
    const logs: unknown[] = [];
    await expect(casPartMove({ id: 1, user_id: 'u' }, S3, S3, { partKey: 'k' }, { write: async () => false, log: async (r) => { logs.push(r); } }))
      .rejects.toBeInstanceOf(ProgressConflictError);
    expect(logs).toEqual([]);
  });

  it('after a relink S3 → S4 the next pass looks at S4 first and writes its latest (an old latest never blocks it)', () => {
    const after = planPartMove(S3, { source_id: '404', season: 4, episode: 1 }, { key: 'anilist:303', episodes: 24 }, NOW);
    const row = {
      id: 1, type: 'Anime', status: 'Watching', link_status: 'linked', source: 'tmdb', source_id: after.source_id,
      last_known_latest_chapter: null, last_known_latest_season: after.last_known_latest_season, last_known_latest_episode: after.last_known_latest_episode,
      latest_checked_at: '2026-11-30T12:00:00.000Z', release_date: null, linked_at: after.linked_at,
    };
    expect(dueForUpdate([row], Date.parse(NOW) + 60_000).map((r) => r.id)).toEqual([1]); // a first look, whatever the 6 h window
    const p = planUpdate(row, { source: 'tmdb', last_aired: { season: 4, episode: 3, air_date: '2026-11-28' } } as never, NOW);
    expect(p.patch).toMatchObject({ last_known_latest_season: 4, last_known_latest_episode: 3 });
  });
});
