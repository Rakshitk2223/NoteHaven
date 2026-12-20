import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const { setCustomTypes } = await import('@/lib/media-types');
const { suggestMove, groupSuggestions, moveTitles, leaveKey, MOVE_CHUNK, statusForCategory } = await import('@/lib/media-category-move');
const { nameProblem, toTypeDefs } = await import('@/lib/media-categories');
type MoveRow = import('@/lib/media-category-move').MoveRow;
type SourceFacts = import('@/lib/media-category-move').SourceFacts;

afterEach(() => setCustomTypes([]));

let nextId = 1;
const row = (type: string, over: Partial<MoveRow> = {}): MoveRow => ({ id: nextId++, title: '[audit] T', type, link_status: 'linked', ...over });
const facts = (country: string | null, medium = 'anime', format: string | null = null): SourceFacts => ({ country, medium, format });
const DONGHUA = { name: 'Donghua', kind: 'episodes' as const, family: 'anime' as const, origin: ['CN'] };

describe('suggestMove (hard facts only)', () => {
  it('an Anime-typed title the source calls CN → his Donghua, if he has it', () => {
    expect(suggestMove(row('Anime'), facts('CN'))).toBeNull(); // no Donghua category: nothing to suggest
    setCustomTypes([DONGHUA]);
    expect(suggestMove(row('Anime'), facts('CN'))).toBe('Donghua');
    expect(suggestMove(row('Anime'), facts('cn'))).toBe('Donghua');
    expect(suggestMove(row('Anime'), facts('JP'))).toBeNull();
    expect(suggestMove(row('Donghua'), facts('CN'))).toBeNull(); // already there
  });
  it('comics by origin: a Manhwa-typed JP comic → Manga; KR stays', () => {
    expect(suggestMove(row('Manhwa'), facts('JP', 'comic'))).toBe('Manga');
    expect(suggestMove(row('Manga'), facts('KR', 'comic'))).toBe('Manhwa');
    expect(suggestMove(row('Manhwa'), facts('KR', 'comic'))).toBeNull();
    expect(suggestMove(row('Manga'), facts('TW', 'comic'))).toBe('Manhua');
  });
  it('never: unlinked, no facts, no country, a medium mismatch, or a different counting kind', () => {
    setCustomTypes([DONGHUA]);
    expect(suggestMove(row('Anime', { link_status: 'unlinked' }), facts('CN'))).toBeNull();
    expect(suggestMove(row('Anime'), null)).toBeNull();
    expect(suggestMove(row('Anime'), facts(null))).toBeNull();
    expect(suggestMove(row('Anime'), facts('CN', 'comic'))).toBeNull(); // a link problem, not a category one
    expect(suggestMove(row('Series'), facts('KR', 'screen'))).toBe('KDrama');
    expect(suggestMove(row('Movie'), facts('KR', 'screen'))).toBeNull(); // KDrama counts episodes, Movie is one-shot
  });
  it('two categories claiming the same country: leave it to him', () => {
    setCustomTypes([DONGHUA, { name: 'Chinese anime', kind: 'episodes', family: 'anime', origin: ['CN'] }]);
    expect(suggestMove(row('Anime'), facts('CN'))).toBeNull();
  });
  it('groupSuggestions: by his category, the source country and the target, biggest first', () => {
    setCustomTypes([DONGHUA]);
    const rows = [row('Anime'), row('Anime'), row('Manhwa'), row('Anime', { link_status: 'unlinked' }), row('Manhua'), row('Manhua'), row('Manhua')];
    const f = new Map<number, SourceFacts>([
      [rows[0].id, facts('CN')], [rows[1].id, facts('CN')], [rows[2].id, facts('JP', 'comic')], [rows[3].id, facts('CN')],
      [rows[4].id, facts('KR', 'comic')], [rows[5].id, facts('KR', 'comic')], [rows[6].id, facts('KR', 'comic')],
    ]);
    const g = groupSuggestions(rows, (r) => f.get(r.id) ?? null);
    expect(g.map((x) => [x.from, x.country, x.to, x.items.length])).toEqual([
      ['Manhua', 'KR', 'Manhwa', 3], ['Anime', 'CN', 'Donghua', 2], ['Manhwa', 'JP', 'Manga', 1],
    ]);
  });
  it('"Leave as is" never comes back for that title and target', () => {
    const a = row('Manhua'), b = row('Manhua');
    const f = (r: MoveRow) => (r.id === a.id || r.id === b.id ? facts('KR', 'comic') : null);
    const g = groupSuggestions([a, b], f, new Set([leaveKey(a, 'Manhwa')]));
    expect(g[0].items.map((s) => s.row.id)).toEqual([b.id]);
    expect(groupSuggestions([a, b], f, new Set([leaveKey(a, 'Manhwa'), leaveKey(b, 'manhwa')]))).toEqual([]);
  });
  it('a US or unknown origin never suggests', () => {
    setCustomTypes([{ name: 'Western comics', kind: 'chapters', family: 'comic', origin: ['US'] }]);
    expect(suggestMove(row('Manga'), facts('US', 'comic'))).toBeNull();
    expect(suggestMove(row('Manga'), facts('', 'comic'))).toBeNull();
  });
});

describe('moveTitles (journaled before done)', () => {
  const deps = (over: Record<string, unknown> = {}) => {
    const journaled: unknown[][] = [];
    const rolledBack: unknown[][] = [];
    return {
      journaled, rolledBack,
      d: {
        userId: async () => 'u',
        update: async (_u: string, ids: number[]) => ids,
        journal: async (_b: string, e: unknown[]) => { journaled.push(e); },
        rollback: async (e: unknown[]) => { rolledBack.push(e); },
        ...over,
      },
    };
  };
  it('moves, journals before/after per row, chunked', async () => {
    const rows = Array.from({ length: MOVE_CHUNK + 3 }, () => row('Anime'));
    const h = deps();
    const out = await moveTitles(rows.map((r) => ({ row: r, to: 'Donghua' })), h.d);
    expect(out).toMatchObject({ moved: MOVE_CHUNK + 3, skipped: 0, failed: 0 });
    expect(h.journaled.map((c) => c.length)).toEqual([MOVE_CHUNK, 3]);
    expect(h.journaled[0][0]).toEqual({ media_id: rows[0].id, op: 'update', before: { type: 'Anime' }, after: { type: 'Donghua' } });
  });
  it('a row changed since he looked is skipped, not overwritten', async () => {
    const [a, b] = [row('Anime'), row('Anime')];
    const h = deps({ update: async (_u: string, ids: number[]) => ids.filter((i) => i === a.id) });
    expect(await moveTitles([{ row: a, to: 'Donghua' }, { row: b, to: 'Donghua' }], h.d)).toMatchObject({ moved: 1, skipped: 1 });
  });
  it('a chunk that cannot be journaled is rolled back and never counted moved', async () => {
    const h = deps({ journal: async () => { throw new Error('journal down'); } });
    const out = await moveTitles([{ row: row('Anime'), to: 'Donghua' }], h.d);
    expect(out).toMatchObject({ moved: 0, failed: 1 });
    expect(h.rolledBack).toHaveLength(1);
  });
  it('a failed write counts as failed; a no-op move writes nothing', async () => {
    const h = deps({ update: async () => { throw new Error('down'); } });
    expect(await moveTitles([{ row: row('Anime'), to: 'Donghua' }], h.d)).toMatchObject({ failed: 1, moved: 0 });
    const h2 = deps();
    expect(await moveTitles([{ row: row('Anime'), to: 'Anime' }], h2.d)).toMatchObject({ moved: 0, failed: 0 });
    expect(h2.journaled).toHaveLength(0);
  });
});

describe('a move across kinds carries the status (never "Plan to Watch" on a Manhwa)', () => {
  it('maps Plan to ↔ and Watching ↔ Reading between reading and watching categories; the rest stay', () => {
    expect(statusForCategory('Plan to Watch', 'Movie', 'Manhwa')).toBe('Plan to Read');
    expect(statusForCategory('Watching', 'Anime', 'Manga')).toBe('Reading');
    expect(statusForCategory('Reading', 'Manhwa', 'Anime')).toBe('Watching');
    expect(statusForCategory('Plan to Read', 'Manga', 'Movie')).toBe('Plan to Watch');
    for (const s of ['Completed', 'Dropped', 'On Hold']) expect(statusForCategory(s, 'Movie', 'Manhwa')).toBe(s);
  });
  it('same kind, or a name that is not a category yet (a rename): unchanged', () => {
    expect(statusForCategory('Reading', 'Manhua', 'Manhwa')).toBe('Reading');
    expect(statusForCategory('Watching', 'Anime', 'Movie')).toBe('Watching');
    expect(statusForCategory('Reading', 'Manhwa', 'Brand New Name')).toBe('Reading');
  });
  it('the type and status move in ONE guarded write, journaled together, so Undo restores both', async () => {
    const calls: unknown[][] = [];
    const journaled: unknown[][] = [];
    const r = { ...row('Movie'), status: 'Plan to Watch' };
    const out = await moveTitles([{ row: r, to: 'Manhwa' }], {
      userId: async () => 'u',
      update: async (...a: unknown[]) => { calls.push(a.slice(1)); return a[1] as number[]; },
      journal: async (_b: string, e: unknown[]) => { journaled.push(e); },
      rollback: async () => undefined,
    });
    expect(out).toMatchObject({ moved: 1 });
    expect(calls).toEqual([[[r.id], 'Movie', 'Manhwa', { from: 'Plan to Watch', to: 'Plan to Read' }]]);
    expect(journaled[0][0]).toEqual({ media_id: r.id, op: 'update', before: { type: 'Movie', status: 'Plan to Watch' }, after: { type: 'Manhwa', status: 'Plan to Read' } });
  });
});

describe('media-categories pure helpers', () => {
  it('nameProblem', () => {
    expect(nameProblem('  ', [])).toBe('Give it a name.');
    expect(nameProblem('manga', [])).toMatch(/built-in/);
    expect(nameProblem('Books', ['books'])).toBe('You already have Books.');
    expect(nameProblem('Books', ['Books'], 'Books')).toBeNull(); // renaming to itself
    expect(nameProblem('Novel', [])).toMatch(/built-in/);
    expect(nameProblem('x'.repeat(41), [])).toMatch(/40/);
    expect(nameProblem('Donghua', ['Novel'])).toBeNull();
  });
  it('toTypeDefs', () => {
    expect(toTypeDefs([{ id: 1, name: 'Donghua', kind: 'episodes', family: 'anime', origin: ['CN'], tone: null, sort_order: 0 }]))
      .toEqual([{ name: 'Donghua', kind: 'episodes', family: 'anime', origin: ['CN'], tone: 'neutral' }]);
  });
});
