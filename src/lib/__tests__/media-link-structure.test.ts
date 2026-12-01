import { beforeEach, describe, expect, it, vi } from 'vitest';

// ---- a one-table stand-in: select → maybeSingle, update → eq / is guards → select ----
type Row = Record<string, unknown>;
let row: Row | null = null;
let missingColumns = false;
const fake = {
  from: () => {
    const q = {
      _patch: null as Row | null,
      _guards: [] as Array<[string, unknown]>,
      select(cols?: string) {
        if (q._patch) {
          if (missingColumns) return Promise.resolve({ data: null, error: { code: 'PGRST204', message: 'no column' } });
          const hit = !!row && q._guards.every(([c, v]) => (row![c] ?? null) === v);
          if (hit) row = { ...row!, ...q._patch };
          return Promise.resolve({ data: hit ? [{ id: 1 }] : [], error: null });
        }
        void cols;
        return q;
      },
      update(p: Row) { q._patch = p; return q; },
      eq(c: string, v: unknown) { if (c !== 'id') q._guards.push([c, v]); return q; },
      is(c: string, v: null) { q._guards.push([c, v]); return q; },
      async maybeSingle() {
        if (missingColumns) return { data: null, error: { code: '42703', message: 'column does not exist' } };
        return { data: row ? { ...row } : null, error: null };
      },
    };
    return q;
  },
};
vi.mock('@/integrations/supabase/client', () => ({ supabase: fake }));
const { setStructure } = await import('@/lib/media-link');

const base = (): Row => ({
  id: 1, structure_source: null, structure_id: null,
  last_known_latest_season: 1, last_known_latest_episode: 12, latest_checked_at: '2026-11-01T00:00:00Z',
  source: 'anilist', source_id: '77', cover_image: 'art', title: 'Mine',
});

beforeEach(() => { row = base(); missingColumns = false; });

describe('setStructure', () => {
  it('sets the show, resets the aired bookkeeping for a baseline, and asks for a first look; nothing else moves', async () => {
    const r = await setStructure(1, { source: 'tmdb', source_id: '900' });
    expect(r.ok).toBe(true);
    expect(row).toMatchObject({
      structure_source: 'tmdb', structure_id: '900',
      last_known_latest_season: null, last_known_latest_episode: null, latest_checked_at: null,
      source: 'anilist', source_id: '77', cover_image: 'art', title: 'Mine',
    });
    if (r.ok) expect(await r.undo()).toBe(true);
    expect(row).toEqual(base());
  });

  it('the same show again writes nothing', async () => {
    row = { ...base(), structure_source: 'tmdb', structure_id: '900' };
    const before = { ...row };
    expect((await setStructure(1, { source: 'tmdb', source_id: '900' })).ok).toBe(true);
    expect(row).toEqual(before);
  });

  it('a structure changed since it was read is a skip, not an overwrite', async () => {
    const orig = fake.from;
    // Someone set another show between the read and the write.
    fake.from = () => { const q = orig(); const ms = q.maybeSingle; q.maybeSingle = async () => { const r = await ms(); row = { ...row!, structure_source: 'tvmaze', structure_id: '5' }; return r; }; return q; };
    const r = await setStructure(1, { source: 'tmdb', source_id: '900' });
    fake.from = orig;
    expect(r).toEqual({ ok: false, reason: 'changed' });
    expect(row).toMatchObject({ structure_source: 'tvmaze', structure_id: '5' });
  });

  it('before migration 31: needs-migration, nothing written', async () => {
    missingColumns = true;
    expect(await setStructure(1, { source: 'tmdb', source_id: '900' })).toMatchObject({ ok: false, reason: 'needs-migration' });
    expect(row).toEqual(base());
  });

  it('clearing with null removes the show link', async () => {
    row = { ...base(), structure_source: 'tmdb', structure_id: '900' };
    expect((await setStructure(1, null)).ok).toBe(true);
    expect(row).toMatchObject({ structure_source: null, structure_id: null });
  });
});
