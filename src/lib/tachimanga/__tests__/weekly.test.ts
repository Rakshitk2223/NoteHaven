import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { parseBackupBytes, type SqlJsStatic } from '../parse-core';
import { buildFixtureTmb, FIXTURE_CATEGORIES, FIXTURE_SEEDS } from '../__fixtures__/make-fixture';
import type { PlanImportMapRow, PlanTrackerRow, ReaderTitle } from '../types';
import {
  BIG_ADD_CONFIRM, defaultRule, NO_SHELF, planWeekly, ruleFor, shelfCategories, shelvesToAsk, summarizeWeekly, type NewMatch, type ShelfRules,
} from '../weekly';
import { setCustomTypes } from '@/lib/media-types';

// Synthetic "[audit]" data only: never a real backup, title or shelf.
const shelf = (name: string, order: number) => ({ id: order, name, order });
const A = shelf('[audit] Shelf A', 1);
const B = shelf('[audit] Shelf B', 2);
const N = shelf('[audit] Shelf Never', 3);

const key = (k: string) => k.padEnd(64, '0');
const reader = (k: string, over: Partial<ReaderTitle> = {}): ReaderTitle => ({
  origin_key: key(k), title: `[audit] ${k}`, alt: [], source_name: '[audit] Src', source_lang: 'ko', nsfw: false,
  in_library: true, read_max: 10, latest_max: 12, distinct_chapters: 12, last_read_at: null, thumbnail_url: null,
  categories: [A], ...over,
});
const row = (id: number, title: string, over: Partial<PlanTrackerRow> = {}): PlanTrackerRow => ({
  id, title, type: 'Manhwa', status: 'Reading', current_chapter: 5, cover_image: 'https://cdn.mangaupdates.com/image/i1.jpg',
  cover_pinned: false, link_status: 'unlinked', source: null, source_id: null, platform: '[audit] Src',
  reader_latest_chapter: 12, last_activity_at: null, ...over,
});
const mapped = (k: string, id: number): PlanImportMapRow => ({ origin_key: key(k), media_id: id, reader_cover: null });
const RULES: ShelfRules = {
  [A.name]: { kind: 'category', category: 'Manhwa' },
  [B.name]: { kind: 'category', category: 'Manga' },
  [N.name]: { kind: 'never' },
  [NO_SHELF]: { kind: 'category', category: 'Manhua' },
};

afterEach(() => setCustomTypes([]));

describe('shelf rules', () => {
  it('asks only for shelves without a valid rule, in shelf order, "no shelf" last', () => {
    const titles = [reader('a', { categories: [B] }), reader('b', { categories: [A, B] }), reader('c', { categories: [] })];
    expect(shelvesToAsk(titles, {})).toEqual([
      { key: A.name, name: A.name, count: 1 },
      { key: B.name, name: B.name, count: 2 },
      { key: NO_SHELF, name: null, count: 1 },
    ]);
    expect(shelvesToAsk(titles, RULES)).toEqual([]);
    expect(shelvesToAsk(titles, { [A.name]: RULES[A.name] }).map((s) => s.key)).toEqual([B.name, NO_SHELF]);
  });

  it('a rule pointing at a category that no longer exists is asked again', () => {
    setCustomTypes([{ name: '[audit] Mine', kind: 'chapters', family: 'comic' }]);
    const rules: ShelfRules = { [A.name]: { kind: 'category', category: '[audit] Mine' } };
    expect(shelvesToAsk([reader('a')], rules)).toEqual([]);
    setCustomTypes([]);
    expect(shelvesToAsk([reader('a')], rules).map((s) => s.key)).toEqual([A.name]);
  });

  it('a rule can only name a reading comic category', () => {
    setCustomTypes([{ name: '[audit] Mine', kind: 'chapters', family: 'comic' }, { name: '[audit] Show', kind: 'episodes', family: 'anime' }]);
    expect(shelfCategories()).toEqual(['Manhwa', 'Manhua', 'Manga', '[audit] Mine']);
    expect(shelvesToAsk([reader('a')], { [A.name]: { kind: 'category', category: 'Anime' } })).toHaveLength(1);
  });

  it('Don\'t sync wins over any other shelf; else the first category shelf by order; a shelf he never set is a list', () => {
    expect(ruleFor({ categories: [A, N] }, RULES)).toEqual({ kind: 'never' });
    expect(ruleFor({ categories: [B, A] }, RULES)).toEqual({ kind: 'sync', category: 'Manhwa' });
    expect(ruleFor({ categories: [] }, RULES)).toEqual({ kind: 'sync', category: 'Manhua' });
    expect(ruleFor({ categories: [shelf('[audit] New shelf', 9)] }, RULES)).toEqual({ kind: 'sync', category: null });
  });

  it('defaults: a shelf named like a category is that category, one named like a status gives it, any other is a list', () => {
    expect(defaultRule('manhwa')).toEqual({ kind: 'category', category: 'Manhwa' });
    expect(defaultRule(' Completed ')).toEqual({ kind: 'list', status: 'Completed' });
    expect(defaultRule('[audit] Favourites')).toEqual({ kind: 'list' });
    expect(defaultRule(NO_SHELF)).toEqual({ kind: 'list' });
    // A title on a list AND a category shelf: the category shelf places it, the list gives its status.
    const fav = shelf('[audit] Fav', 0);
    expect(ruleFor({ categories: [fav, A] }, { ...RULES, [fav.name]: { kind: 'list', status: 'On Hold' } }))
      .toEqual({ kind: 'sync', category: 'Manhwa', status: 'On Hold' });
  });
});

describe('planWeekly + summarizeWeekly', () => {
  const base = () => ({
    rows: [
      row(1, '[audit] Ahead One'),
      row(2, '[audit] Forward One'),
      row(3, '[audit] Never Shelf Row'),
      row(4, '[audit] Same One', { current_chapter: 10 }),
    ],
    map: [mapped('fwd', 2), mapped('nev', 3), mapped('same', 4), mapped('ahead', 1)],
  });

  it('updates what moved, adds the new into their shelf category, skips NoteHaven-ahead, ignores Never', () => {
    const { rows, map } = base();
    rows[0].current_chapter = 40; // NoteHaven ahead of the reader
    const titles = [
      reader('fwd', { read_max: 9 }),
      reader('ahead', { read_max: 30, latest_max: 50 }),
      reader('nev', { read_max: 99, categories: [N, A] }),
      reader('same', { read_max: 10 }),
      reader('new-manga', { title: '[audit] Brand New Manga', categories: [B], read_max: 3 }),
      reader('new-plan', { title: '[audit] Brand New Unread', categories: [], read_max: null }),
    ];
    const w = planWeekly({ titles, rows, map, rules: RULES, now: '2026-12-01T00:00:00Z' });
    const s = summarizeWeekly(w);
    expect(s).toMatchObject({ updated: 1, new: 2, skipped: 1, unchanged: 1, bigAdd: false, nothingToDo: false });
    expect(s.lines.updated).toEqual([{ media_id: 2, title: '[audit] Forward One', chapter: { from: 5, to: 9 } }]);
    expect(s.lines.new).toEqual([
      expect.objectContaining({ origin_key: key('new-manga'), title: '[audit] Brand New Manga', category: 'Manga', categoryFrom: 'shelf', chapter: 3, status: 'Reading', match: undefined, link: false }),
      expect.objectContaining({ origin_key: key('new-plan'), title: '[audit] Brand New Unread', category: 'Manhua', chapter: null, status: 'Plan to Read' }),
    ]);
    expect(s.lines.skipped).toEqual([{ reason: 'ahead', media_id: 1, title: '[audit] Ahead One', noteHaven: 40, reader: 30 }]);
    expect(s.ignored).toEqual({ never: 1, rememberedSkips: 0, nsfw: 0 });
    // The Never title's row is not touched at all, though the reader is far ahead.
    expect([...w.applyPlan.forward, ...w.applyPlan.same].some((r) => r.media_id === 3)).toBe(false);
    // NoteHaven-ahead writes nothing: not its chapter, not even the new latest.
    expect(w.applyPlan.noteHavenAhead).toEqual([]);
    expect(w.sel.adds).toEqual(new Map([[key('new-manga'), 'Manga'], [key('new-plan'), 'Manhua']]));
  });

  it('set back, inside the expanded line, makes that ahead row an update', () => {
    const { rows, map } = base();
    rows[0].current_chapter = 40;
    const w = planWeekly({ titles: [reader('ahead', { read_max: 30 })], rows, map, rules: RULES, setBack: new Set([1]) });
    const s = summarizeWeekly(w);
    expect(s.lines.updated).toEqual([expect.objectContaining({ media_id: 1, chapter: { from: 40, to: 30 } })]);
    expect(s.skipped).toBe(0);
  });

  it('a fuzzy tie is skipped until answered; "not this one" adds it, "skip" drops it, a pick updates the row', () => {
    const rows = [row(10, '[audit] Twin Title Alpha'), row(11, '[audit] Twin Title Alphas')];
    const tie = reader('tie', { title: '[audit] Twin Title Alph', read_max: 8 });
    const open = summarizeWeekly(planWeekly({ titles: [tie], rows, map: [], rules: RULES }));
    expect(open.lines.skipped).toEqual([expect.objectContaining({ reason: 'tie', origin_key: key('tie') })]);
    expect(open.new).toBe(0);

    const asNew = summarizeWeekly(planWeekly({ titles: [tie], rows, map: [], rules: RULES, ties: { [key('tie')]: 'new' } }));
    expect(asNew.lines.new).toEqual([expect.objectContaining({ origin_key: key('tie'), category: 'Manhwa', chapter: 8, status: 'Reading' })]);
    expect(asNew.skipped).toBe(0);

    const skipped = summarizeWeekly(planWeekly({ titles: [tie], rows, map: [], rules: RULES, ties: { [key('tie')]: 'skip' } }));
    expect(skipped).toMatchObject({ new: 0, skipped: 0, ignored: { rememberedSkips: 1 } });

    const picked = planWeekly({ titles: [tie], rows, map: [], rules: RULES, picks: new Map([[key('tie'), 11]]) });
    expect(summarizeWeekly(picked).lines.updated).toEqual([expect.objectContaining({ media_id: 11, chapter: { from: 5, to: 8 } })]);
    expect(picked.pickMap).toEqual([{ origin_key: key('tie'), media_id: 11, reader_cover: null }]);
  });

  it('a new title only on lists is still added: placed by the reader\'s language, then Manga', () => {
    const lists = shelf('[audit] Weekly', 7);
    const s = summarizeWeekly(planWeekly({ titles: [reader('x', { categories: [lists] })], rows: [], map: [], rules: RULES }));
    expect(s.lines.new).toEqual([expect.objectContaining({ origin_key: key('x'), category: 'Manhwa', categoryFrom: 'reader' })]);
    expect(s.skipped).toBe(0);
  });

  describe('new titles and their matches', () => {
    const lists = shelf('[audit] Weekly', 7);
    const m = (over: Partial<NewMatch> = {}): NewMatch => ({ best: { title: '[audit] Work', source: 'anilist', source_id: '42' }, sure: true, category: 'Manhua', existingId: null, ...over });
    const t = reader('x', { categories: [lists], source_lang: 'en' as never });
    const plan = (over: Record<string, unknown> = {}) => planWeekly({ titles: [t], rows: [], map: [], rules: RULES, ...over });

    it('a sure match links and places it (when no shelf does); an unsure one shows, unlinked', () => {
      const sure = summarizeWeekly(plan({ matches: new Map([[key('x'), m()]]) }));
      expect(sure.lines.new[0]).toMatchObject({ category: 'Manhua', categoryFrom: 'match', link: true });
      const unsure = summarizeWeekly(plan({ matches: new Map([[key('x'), m({ sure: false })]]) }));
      expect(unsure.lines.new[0]).toMatchObject({ link: false });
      // He flips either way.
      expect(summarizeWeekly(plan({ matches: new Map([[key('x'), m({ sure: false })]]), linkFlip: new Set([key('x')]) })).lines.new[0].link).toBe(true);
      expect(summarizeWeekly(plan({ matches: new Map([[key('x'), m()]]), linkFlip: new Set([key('x')]) })).lines.new[0].link).toBe(false);
      // Nothing found: added, unlinked, by the fallback.
      expect(summarizeWeekly(plan({ matches: new Map([[key('x'), m({ best: null, sure: false, category: null })]]) })).lines.new[0])
        .toMatchObject({ link: false, category: 'Manga', categoryFrom: 'guess' });
    });

    it('a category shelf beats the match; his pick beats both', () => {
      const onA = reader('y', { categories: [A] });
      const w = planWeekly({ titles: [onA], rows: [], map: [], rules: RULES, matches: new Map([[key('y'), m()]]) });
      expect(summarizeWeekly(w).lines.new[0]).toMatchObject({ category: 'Manhwa', categoryFrom: 'shelf' });
      const mine = planWeekly({ titles: [onA], rows: [], map: [], rules: RULES, matches: new Map([[key('y'), m()]]), categories: new Map([[key('y'), 'Manga']]) });
      expect(summarizeWeekly(mine).lines.new[0]).toMatchObject({ category: 'Manga', categoryFrom: 'you' });
      expect(mine.sel.adds.get(key('y'))).toBe('Manga');
    });

    it('a sure match to a work he already has linked is that title: an update, never a duplicate', () => {
      const rows = [row(7, '[audit] Other Name', { link_status: 'linked', source: 'anilist', source_id: '42', current_chapter: 3 })];
      const w = planWeekly({ titles: [t], rows, map: [], rules: RULES, matches: new Map([[key('x'), m({ existingId: 7 })]]) });
      const s = summarizeWeekly(w);
      expect(s.new).toBe(0);
      expect(s.lines.updated).toEqual([expect.objectContaining({ media_id: 7, chapter: { from: 3, to: 10 } })]);
      expect(w.pickMap).toEqual([{ origin_key: key('x'), media_id: 7, reader_cover: null }]);
    });

    it('D2: an unsure match to his linked title updates it by default, listed plainly; "Add as new" makes it new', () => {
      const rows = [row(7, '[audit] Other Name', { link_status: 'linked', source: 'anilist', source_id: '42', current_chapter: 3 })];
      const matches = new Map([[key('x'), m({ existingId: 7, sure: false })]]);
      const w = planWeekly({ titles: [t], rows, map: [], rules: RULES, matches });
      const s = summarizeWeekly(w);
      expect(s.new).toBe(0);
      expect(s.lines.updated).toEqual([expect.objectContaining({ media_id: 7, chapter: { from: 3, to: 10 } })]);
      expect(s.lines.guessed).toEqual([{ origin_key: key('x'), reader_title: t.title, media_id: 7, title: '[audit] Other Name' }]);
      // "Add as new" (the tie answer 'new'): a new title again, no guess.
      const asNew = summarizeWeekly(planWeekly({ titles: [t], rows, map: [], rules: RULES, matches, ties: { [key('x')]: 'new' } }));
      expect(asNew.new).toBe(1);
      expect(asNew.lines.guessed).toEqual([]);
    });

    it('Skip on a new line leaves it out (remembered like a tie skip)', () => {
      const s = summarizeWeekly(plan({ ties: { [key('x')]: 'skip' } }));
      expect(s).toMatchObject({ new: 0, ignored: { rememberedSkips: 1 } });
    });
  });

  it('a custom reading category takes new titles', () => {
    setCustomTypes([{ name: '[audit] Webcomic', kind: 'chapters', family: 'comic' }]);
    const s = summarizeWeekly(planWeekly({ titles: [reader('w')], rows: [], map: [], rules: { [A.name]: { kind: 'category', category: '[audit] Webcomic' } } }));
    expect(s.lines.new[0].category).toBe('[audit] Webcomic');
  });

  it('asks once above the big-add line, and says when there is nothing to do', () => {
    const many = Array.from({ length: BIG_ADD_CONFIRM + 1 }, (_, i) => reader(`n${i}`, { title: `[audit] ${String.fromCharCode(65 + (i % 26))}${i} zq${i * 7919}` }));
    expect(summarizeWeekly(planWeekly({ titles: many, rows: [], map: [], rules: RULES })).bigAdd).toBe(true);
    expect(summarizeWeekly(planWeekly({ titles: many.slice(0, BIG_ADD_CONFIRM), rows: [], map: [], rules: RULES })).bigAdd).toBe(false);
    const { rows, map } = base();
    const s = summarizeWeekly(planWeekly({ titles: [reader('same', { read_max: 10 })], rows, map, rules: RULES }));
    expect(s).toMatchObject({ nothingToDo: true, updated: 0, new: 0, unchanged: 1 });
  });

  it('shelves never set status on the weekly path; only Plan to Read + started → Reading', () => {
    const rows = [row(20, '[audit] Planned', { status: 'Plan to Read', current_chapter: 0 }), row(21, '[audit] Done', { status: 'Completed', current_chapter: 10 })];
    const w = planWeekly({ titles: [reader('p', { read_max: 2 }), reader('d', { read_max: 10 })], rows, map: [mapped('p', 20), mapped('d', 21)], rules: RULES });
    expect(summarizeWeekly(w).lines.updated).toEqual([
      expect.objectContaining({ media_id: 20, chapter: { from: 0, to: 2 }, status: { from: 'Plan to Read', to: 'Reading' } }),
    ]);
  });
});

describe('a shelf status (new titles only)', () => {
  const PLANNED: ShelfRules = { ...RULES, [B.name]: { kind: 'category', category: 'Manga', status: 'Plan to Read' } };
  it('a new title on that shelf gets the shelf\'s status, even if he started it', () => {
    const w = planWeekly({ titles: [reader('started', { categories: [B], read_max: 4 })], rows: [], map: [], rules: PLANNED });
    expect(summarizeWeekly(w).lines.new).toEqual([expect.objectContaining({ category: 'Manga', status: 'Plan to Read', chapter: 4 })]);
  });
  it('no status on the rule: as before (Reading if started, else Plan to Read)', () => {
    const w = planWeekly({ titles: [reader('s', { read_max: 3 }), reader('u', { read_max: null })], rows: [], map: [], rules: RULES });
    expect(summarizeWeekly(w).lines.new.map((n) => n.status)).toEqual(['Reading', 'Plan to Read']);
  });
  it('an existing title never takes the shelf\'s status', () => {
    const rows = [row(30, '[audit] Mine', { status: 'Reading', current_chapter: 1 })];
    const w = planWeekly({ titles: [reader('m', { categories: [B], read_max: 3 })], rows, map: [mapped('m', 30)], rules: PLANNED });
    const s = summarizeWeekly(w);
    expect(s.lines.updated[0]).not.toHaveProperty('status');
    expect(s.lines.new).toEqual([]);
  });
  it('ruleFor carries the status; a rule with an unknown status is not valid', () => {
    expect(ruleFor({ categories: [B] }, PLANNED)).toEqual({ kind: 'sync', category: 'Manga', status: 'Plan to Read' });
    // Not valid → the shelf's default (a list).
    expect(ruleFor({ categories: [B] }, { [B.name]: { kind: 'category', category: 'Manga', status: 'Watching' as never } })).toEqual({ kind: 'sync', category: null });
  });
});

describe('the synthetic fixture, end to end', () => {
  let SQL: SqlJsStatic;
  let titles: ReaderTitle[];
  beforeAll(async () => {
    SQL = (await initSqlJs()) as unknown as SqlJsStatic;
    const r = await parseBackupBytes(await buildFixtureTmb({ variant: 'extra' }), SQL);
    if (!r.ok) throw new Error('fixture parse failed');
    titles = r.backup.titles;
  });
  const seeded = () => FIXTURE_SEEDS.map((sd, i) => row(i + 1, sd.title, { type: sd.type, status: sd.status, current_chapter: sd.current_chapter, cover_image: sd.cover_image }));

  it('first run asks for every shelf; with rules set, the same file twice plans nothing the second time', () => {
    expect(shelvesToAsk(titles, {}).length).toBeGreaterThan(0);
    const rules: ShelfRules = Object.fromEntries([
      ...FIXTURE_CATEGORIES.map((c) => [c.name, { kind: 'category', category: 'Manhwa' }] as const),
      [NO_SHELF, { kind: 'category', category: 'Manga' }] as const,
    ]);
    expect(shelvesToAsk(titles, rules)).toEqual([]);
    const s = summarizeWeekly(planWeekly({ titles, rows: seeded(), map: [], rules }));
    expect(s.updated + s.new).toBeGreaterThan(0);
    // Every new title has a category and an honest status.
    for (const n of s.lines.new) {
      expect(['Manhwa', 'Manga']).toContain(n.category);
      expect(n.status).toBe(n.chapter === null ? 'Plan to Read' : 'Reading');
    }
  });

  it('a Never rule on one shelf removes its titles from every line', () => {
    const [first, ...rest] = FIXTURE_CATEGORIES;
    const rules: ShelfRules = Object.fromEntries([
      [first.name, { kind: 'never' }] as const,
      ...rest.map((c) => [c.name, { kind: 'category', category: 'Manga' }] as const),
      [NO_SHELF, { kind: 'category', category: 'Manga' }] as const,
    ]);
    const onNever = new Set(titles.filter((t) => t.categories.some((c) => c.name === first.name)).map((t) => t.origin_key));
    const w = planWeekly({ titles, rows: seeded(), map: [], rules });
    const s = summarizeWeekly(w);
    expect(s.ignored.never).toBe(onNever.size);
    for (const n of s.lines.new) expect(onNever.has(n.origin_key)).toBe(false);
    for (const r of [...w.applyPlan.forward, ...w.applyPlan.same, ...(w.applyPlan.latestOnly ?? [])]) {
      expect(r.readers.some((x) => onNever.has(x.origin_key))).toBe(false);
    }
  });
});
