import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { foldMerged, liveTitles, mergedNames, mergedTargets, type MergedRow } from '@/lib/media-live';
import { followMerged } from '@/components/media/import/import-inputs';
import { DEFAULT_WALL_FILTER, wallView, type WallItem } from '@/lib/media-wall';
import { scoreItem } from '@/lib/palette-rank';
import { mergedRepoints, restoreBackup, type RestoreClient } from '@/lib/restore';

const m = (id: number, title: string, merged_into: number | null = null): MergedRow => ({ id, title, merged_into });

describe('liveTitles', () => {
  it('adds merged_into IS NULL to the query it is given', () => {
    const calls: Array<[string, unknown]> = [];
    const q = { is(c: string, v: null) { calls.push([c, v]); return q; } };
    expect(liveTitles(q)).toBe(q);
    expect(calls).toEqual([['merged_into', null]]);
  });
});

describe('merged rows', () => {
  it('follow merged_into to the live row, through a chain, never round a loop', () => {
    const rows = [m(1, 'kept'), m(2, 'old', 1), m(3, 'older', 2), m(4, 'loop a', 5), m(5, 'loop b', 4)];
    expect(mergedTargets(rows)).toEqual(new Map([[2, 1], [3, 1]]));
  });

  it('collect the names merged into each kept row, once each', () => {
    const rows = [m(1, 'Ballad of the Ninth Gate'), m(2, 'Jiu Men Ge', 1), m(3, 'jiu men ge', 1), m(4, 'Another'), m(5, 'Other Name', 4)];
    expect(mergedNames(rows)).toEqual(new Map([[1, ['Jiu Men Ge']], [4, ['Other Name']]]));
  });

  it('fold into the wall: only live rows, the kept one carrying its old names, order kept', () => {
    const rows = [m(1, 'Ballad'), m(2, 'Jiu Men Ge', 1), m(3, 'Solo'), m(4, 'ballad', 1)];
    expect(foldMerged(rows)).toEqual([{ ...m(1, 'Ballad'), also_titles: ['Jiu Men Ge'] }, m(3, 'Solo')]);
  });
});

describe('a search for an old name finds the kept title', () => {
  const item = (id: number, title: string, also?: string[]): WallItem => ({ id, title, type: 'Anime', status: 'Watching', created_at: '2026-01-01', ...(also ? { also_titles: also } : {}) });
  const wall = [item(1, 'Ballad of the Ninth Gate', ['Jiu Men Ge']), item(2, 'Solo Run')];

  it('on the wall, by every word in ONE of its names', () => {
    expect(wallView(wall, { ...DEFAULT_WALL_FILTER, query: 'men ge' }).map((i) => i.id)).toEqual([1]);
    expect(wallView(wall, { ...DEFAULT_WALL_FILTER, query: 'ballad' }).map((i) => i.id)).toEqual([1]);
    // Words spread across two names don't make a match.
    expect(wallView(wall, { ...DEFAULT_WALL_FILTER, query: 'ballad jiu' }).map((i) => i.id)).toEqual([]);
  });

  it('in ⌘K, where the old names are keywords (ranked under a match on its own title)', () => {
    const hit = scoreItem('jiu men', { title: 'Ballad of the Ninth Gate', keywords: 'Jiu Men Ge' });
    expect(hit).not.toBeNull();
    expect(hit!).toBeLessThan(scoreItem('ballad', { title: 'Ballad of the Ninth Gate' })!);
  });
});

describe('the reader import follows a merge', () => {
  it('an entry on a merged-away title points at the title he kept', () => {
    const map = [{ origin_key: 'a'.repeat(64), media_id: 2, reader_cover: null }, { origin_key: 'b'.repeat(64), media_id: 9, reader_cover: null }];
    expect(followMerged(map as never, [m(1, 'kept'), m(2, 'old', 1)]).map((e) => e.media_id)).toEqual([1, 9]);
  });
});

describe('restore keeps merges', () => {
  it('repoints a merged row at the restored kept row (both ends must restore)', () => {
    const ids = new Map<string | number, string | number>([[7, 107], [8, 108]]);
    expect(mergedRepoints([{ id: 7 }, { id: 8, merged_into: 7 }, { id: 9, merged_into: 7 }, { id: 10, merged_into: 99 }], ids)).toEqual([[108, 107]]);
  });

  it('inserts merged rows unmerged, then points them at the new ids', async () => {
    const inserted: Array<Record<string, unknown>> = [];
    const updates: Array<{ patch: Record<string, unknown>; eq: Array<[string, unknown]> }> = [];
    let next = 500;
    const client: RestoreClient = {
      from: () => ({
        insert(rows: Array<Record<string, unknown>>) {
          inserted.push(...rows);
          const data = rows.map(() => ({ id: next++ }));
          return Object.assign(Promise.resolve({ data: null, error: null }), { select: () => Promise.resolve({ data, error: null }) });
        },
        update(patch: Record<string, unknown>) {
          const u = { patch, eq: [] as Array<[string, unknown]> };
          updates.push(u);
          const chain = { eq(c: string, v: unknown) { u.eq.push([c, v]); return chain; }, then: (r: (x: unknown) => unknown) => r({ error: null }) };
          return chain;
        },
      }),
    };
    const res = await restoreBackup(client, 'me', { media_tracker: [{ id: 7, title: 'kept' }, { id: 8, title: 'old', merged_into: 7 }] });
    expect(res.failed).toEqual([]);
    expect(inserted.map((r) => r.merged_into ?? null)).toEqual([null, null]);
    expect(updates).toEqual([{ patch: { merged_into: 500 }, eq: [['id', 501], ['user_id', 'me']] }]);
  });
});

// One check per list read: each reads his live titles through liveTitles (a static look at
// the source, since these reads sit behind the Supabase client). A new list read goes here.
describe('every list of his titles reads live titles only', () => {
  const src = (p: string) => readFileSync(resolve(__dirname, '../../..', p), 'utf8');
  const LIST_READS: Array<[string, number]> = [
    ['src/components/dashboard/launcher/useMediaDoor.ts', 2], // the door: grew this week, touched last
    ['src/pages/Dashboard.tsx', 2], // the Media widget and the title count
    ['src/components/media/link/link-data.ts', 1], // Link your library
    ['src/lib/media-resolve.ts', 1], // the resolver
    ['src/lib/media-update.ts', 2], // the update pass and the Updates feed
    ['src/lib/media-cover.ts', 2], // Wrong covers, Restore my old covers
    ['src/pages/settings/AccountSection.tsx', 1], // the Media count
    ['src/components/media/import/import-inputs.ts', 1], // the reader import's rows
  ];
  for (const [file, n] of LIST_READS) {
    it(file, () => expect(src(file).match(/liveTitles\(/g)?.length ?? 0).toBeGreaterThanOrEqual(n));
  }

  it('the wall folds merged rows in memory (one read for both)', () => {
    expect(src('src/hooks/media/useWallLibrary.ts')).toMatch(/foldMerged\(rows\)/);
  });

  it('the full export keeps merged rows (they are his rows)', () => {
    expect(src('src/lib/full-export.ts')).not.toMatch(/liveTitles|merged_into/);
  });
});
