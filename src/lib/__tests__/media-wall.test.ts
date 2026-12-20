import { afterEach, describe, expect, it } from 'vitest';
import { setCustomTypes } from '@/lib/media-types';
import {
  DEFAULT_WALL_FILTER, agoText, burstResult, categoryChips, holdOrder, filterOnChips, followCategory, wallSearch, FEW_EXACT, CLOSE_SHOWN, latestBy, foldTitle, recentStrip, savedWallFilter,
  updateTruth, wallEmptyReason, wallSignal, wallSortLabel, wallStatusLabel, wallView, type WallFilter, type WallItem,
} from '@/lib/media-wall';

afterEach(() => setCustomTypes([]));

const NOW = Date.parse('2026-12-01T12:00:00Z');
const day = (n: number) => new Date(NOW - n * 86400_000).toISOString();
let nextId = 1;
const item = (title: string, over: Partial<WallItem> = {}): WallItem => ({
  id: nextId++, title, type: 'Manhwa', status: 'Reading', created_at: day(100), ...over,
});
const f = (over: Partial<WallFilter>): WallFilter => ({ ...DEFAULT_WALL_FILTER, ...over });
const titles = (xs: WallItem[]) => xs.map((x) => x.title);

describe('search over his own list', () => {
  const lib = [
    item('[audit] Pokémon Ranger'), item('[audit] The Lightning Cat'), item('[audit] Cat & Dog Café'),
    item('[audit] Dog Days'),
  ];
  it('every word, any order, accents and punctuation ignored', () => {
    expect(titles(wallView(lib, f({ query: 'cat', sort: 'title' })))).toEqual(['[audit] Cat & Dog Café', '[audit] The Lightning Cat']);
    expect(titles(wallView(lib, f({ query: 'dog cafe' })))).toEqual(['[audit] Cat & Dog Café']);
    expect(titles(wallView(lib, f({ query: 'POKEMON' })))).toEqual(['[audit] Pokémon Ranger']);
    expect(wallView(lib, f({ query: '   ' }))).toHaveLength(4);
    expect(wallView(lib, f({ query: 'zebra' }))).toHaveLength(0);
  });
  it('foldTitle keeps any script', () => {
    expect(foldTitle('  Ünïcode—Title! 나 혼자 ')).toBe('unicode title 나 혼자');
  });
});

describe('category and status', () => {
  const lib = [
    item('[audit] A', { type: 'Manhwa' }), item('[audit] B', { type: 'Anime', status: 'Watching' }),
    item('[audit] C', { type: 'donghua', status: 'Plan to Watch' }), item('[audit] D', { status: 'Completed' }),
    item('[audit] E', { status: 'On Hold' }), item('[audit] F', { status: 'Dropped' }),
  ];
  it('category ignores case and stray spaces', () => {
    expect(titles(wallView(lib, f({ category: 'Donghua ' })))).toEqual(['[audit] C']);
  });
  it('status groups', () => {
    const by = (status: WallFilter['status']) => titles(wallView(lib, f({ status, sort: 'title' })));
    expect(by('active')).toEqual(['[audit] A', '[audit] B']);
    expect(by('planned')).toEqual(['[audit] C']);
    expect(by('completed')).toEqual(['[audit] D']);
    expect(by('on-hold')).toEqual(['[audit] E']);
    expect(by('dropped')).toEqual(['[audit] F']);
    expect(by('all')).toHaveLength(6);
  });
});

describe('sorts', () => {
  const a = item('[audit] Alpha', { created_at: day(30), last_activity_at: day(5) });
  const b = item('[audit] Bravo', { created_at: day(10), latest_changed_at: day(1) });
  const c = item('[audit] Charlie 10', { created_at: day(20), updated_at: day(3) });
  const d = item('[audit] Charlie 9', { created_at: day(40) });
  const lib = [a, b, c, d];
  it('recently updated: HIS activity, else when he added it; never updated_at or a source change', () => {
    expect(titles(wallView(lib, f({ sort: 'updated' })))).toEqual(['[audit] Alpha', '[audit] Bravo', '[audit] Charlie 10', '[audit] Charlie 9']);
  });
  it('a cover move (updated_at bumped on hundreds of rows) does not change the order', () => {
    const before = titles(wallView(lib, f({ sort: 'updated' })));
    const moved = lib.map((x) => ({ ...x, updated_at: day(0) }));
    expect(titles(wallView(moved, f({ sort: 'updated' })))).toEqual(before);
    expect(recentStrip(moved, { now: NOW }).map((s) => s.item.title)).toEqual(recentStrip(lib, { now: NOW }).map((s) => s.item.title));
  });
  it('recently added', () => {
    expect(titles(wallView(lib, f({ sort: 'added' })))).toEqual(['[audit] Bravo', '[audit] Charlie 10', '[audit] Alpha', '[audit] Charlie 9']);
  });
  it('title sorts numbers naturally', () => {
    expect(titles(wallView(lib, f({ sort: 'title' })))).toEqual(['[audit] Alpha', '[audit] Bravo', '[audit] Charlie 9', '[audit] Charlie 10']);
  });
  it('most behind: known counts first, unknown last', () => {
    const behind = new Map([[a.id, 3], [b.id, 12], [c.id, 0]]);
    const out = wallView(lib, f({ sort: 'behind' }), { behindOf: (i) => behind.get(i.id) ?? null });
    expect(titles(out)).toEqual(['[audit] Bravo', '[audit] Alpha', '[audit] Charlie 10', '[audit] Charlie 9']);
  });
  it('does not reorder the input', () => {
    const copy = [...lib];
    wallView(lib, f({ sort: 'title' }));
    expect(lib).toEqual(copy);
  });
});

describe('recentStrip', () => {
  it('new chapters he follows first, then what he touched, no repeats, capped', () => {
    const fresh = item('[audit] Fresh', { latest_changed_at: day(1), last_activity_at: day(0.1) });
    const old = item('[audit] Old News', { latest_changed_at: day(9) });
    const caught = item('[audit] Caught Up', { latest_changed_at: day(2) });
    const parked = item('[audit] Parked', { status: 'On Hold', latest_changed_at: day(1) });
    const touched = item('[audit] Touched', { last_activity_at: day(0.5) });
    const touched2 = item('[audit] Touched Earlier', { last_activity_at: day(2) });
    const coverMoved = item('[audit] Cover Moved', { updated_at: day(0) }); // bookkeeping: never "touched"
    const lib = [old, touched2, parked, caught, touched, fresh, coverMoved];
    const behind = (i: WallItem) => (i.id === caught.id ? 0 : 4);
    const strip = recentStrip(lib, { now: NOW, behindOf: behind }, 3);
    expect(strip.map((s) => [s.item.title, s.reason])).toEqual([
      ['[audit] Fresh', 'new'], ['[audit] Touched', 'recent'], ['[audit] Touched Earlier', 'recent'],
    ]);
  });
  it('an empty library gives an empty strip', () => {
    expect(recentStrip([], { now: NOW })).toEqual([]);
  });
});

describe('categoryChips', () => {
  it('built-ins with a title, his own even when empty, then stray types', () => {
    setCustomTypes([{ name: 'Donghua', kind: 'episodes', family: 'anime' }, { name: 'Books', kind: 'chapters', family: 'novel' }]);
    const lib = [
      item('[audit] 1', { type: 'Anime' }), item('[audit] 2', { type: 'Manhwa' }), item('[audit] 3', { type: 'manhwa' }),
      item('[audit] 4', { type: 'Donghua' }), item('[audit] 5', { type: 'Comics' }),
    ];
    expect(categoryChips(lib, ['Donghua', 'Books'])).toEqual([
      { name: 'Manhwa', count: 2 }, { name: 'Anime', count: 1 }, { name: 'Donghua', count: 1 }, { name: 'Books', count: 0 },
      { name: 'Comics', count: 1 },
    ]);
  });
  it('the built-in he is on shows at 0 (Novel opened from New category before his first novel)', () => {
    const lib = [item('[audit] 1', { type: 'Anime' })];
    expect(categoryChips(lib, [], 'novel')).toEqual([{ name: 'Anime', count: 1 }, { name: 'Novel', count: 0 }]);
    expect(categoryChips(lib, [])).toEqual([{ name: 'Anime', count: 1 }]);
  });
});

describe('the saved filter never hides his library', () => {
  it('a saved filter is checked field by field; a search is never restored', () => {
    expect(savedWallFilter({ category: 'Manhwa', status: 'completed', sort: 'title', query: 'x' }))
      .toEqual({ query: '', category: 'Manhwa', status: 'completed', sort: 'title' });
    // first visit, junk, or unknown values: In progress, recently updated, All
    for (const raw of [null, 'nope', 42, {}, { status: 'reading', sort: 'random', category: 7 }, { category: '  ' }]) {
      expect(savedWallFilter(raw)).toEqual({ query: '', category: 'all', status: 'active', sort: 'updated' });
    }
  });

  it('a category that no longer exists falls back to All; a real one stays, in its current spelling', () => {
    const names = ['Manhwa', 'Anime', 'Donghua'];
    expect(filterOnChips(f({ category: 'Throwaway', status: 'active' }), names)).toEqual(f({ category: 'all', status: 'active' }));
    expect(filterOnChips(f({ category: 'donghua' }), names).category).toBe('Donghua');
    const same = f({ category: 'Anime' });
    expect(filterOnChips(same, names)).toBe(same);
    const all = f({});
    expect(filterOnChips(all, [])).toBe(all);
  });

  it('the stale saved category from the report: empty wall before, his titles after', () => {
    const lib = [item('[audit] a', { type: 'Manhwa' }), item('[audit] b', { type: 'Anime', status: 'Watching' })];
    const saved = savedWallFilter({ category: 'Deleted one', status: 'active', sort: 'updated' });
    expect(wallView(lib, saved)).toHaveLength(0);
    const fixed = filterOnChips(saved, categoryChips(lib).map((c) => c.name));
    expect(wallView(lib, fixed)).toHaveLength(2);
  });

  it('renaming or deleting the selected category moves the selection at once; others are left alone', () => {
    const on = f({ category: 'Donghua', status: 'completed' });
    expect(followCategory(on, 'donghua', 'Chinese anime')).toEqual(f({ category: 'Chinese anime', status: 'completed' }));
    expect(followCategory(on, 'Donghua', null)).toEqual(f({ category: 'all', status: 'completed' }));
    expect(followCategory(on, 'Anime', null)).toBe(on);
  });

  it('"Nothing here yet" only when the library is truly empty', () => {
    expect(wallEmptyReason(0, f({ category: 'Anime' }))).toBe('library');
    expect(wallEmptyReason(1255, f({ category: 'Anime', status: 'dropped' }))).toBe('filter');
    expect(wallEmptyReason(1255, f({ query: 'zzz' }))).toBe('query');
    expect(wallEmptyReason(1255, f({ query: '   ' }))).toBe('filter');
  });
});

describe('the wall search looks at the whole library', () => {
  const lib = [
    item('[audit] Tower Climber', { type: 'Manhwa' }), item('[audit] Tower Keeper', { type: 'Anime', status: 'Watching' }),
    item('[audit] Tower Ends', { type: 'Manhwa', status: 'Completed' }), item('[audit] Sea Song', { type: 'Manhwa' }),
  ];
  it('lists the matches outside the chip and status he is on ("In your other lists")', () => {
    const fl = f({ query: 'tower', category: 'Manhwa', status: 'active' });
    const here = wallView(lib, fl);
    expect(here.map((i) => i.title)).toEqual(['[audit] Tower Climber']);
    const s = wallSearch(lib, fl, here);
    expect(s.others.map((i) => i.title).sort()).toEqual(['[audit] Tower Ends', '[audit] Tower Keeper']);
    expect(s.others.some((i) => here.includes(i))).toBe(false);
  });
  it('under In progress with nothing in progress matching, every hit is still found', () => {
    const fl = f({ query: 'sea song', status: 'completed' });
    const here = wallView(lib, fl);
    expect(here).toEqual([]);
    expect(wallSearch(lib, fl, here).others.map((i) => i.title)).toEqual(['[audit] Sea Song']);
  });
  it('nothing to offer without a search; on All / All nothing is "other"', () => {
    expect(wallSearch(lib, f({ category: 'Manhwa' }), [])).toEqual({ others: [], close: [] });
    const fl = f({ query: 'tower' });
    expect(wallSearch(lib, fl, wallView(lib, fl)).others).toEqual([]);
  });
  it('close matches (typos) from the whole list when the plain search finds none or few', () => {
    const lib2 = [...lib, item('[audit] Lantern Court', { type: 'Anime', status: 'Completed' })];
    const none = f({ query: 'lantrn court', status: 'active' });
    expect(wallSearch(lib2, none, wallView(lib2, none)).close.map((i) => i.title)).toEqual(['[audit] Lantern Court']);
    // A typo that happens to hit one other title still offers the one he meant.
    const lib3 = [...lib2, item('[audit] Twin Lantrn Pact')];
    const few = f({ query: 'lantrn' });
    const s = wallSearch(lib3, few, wallView(lib3, few));
    expect(s.close.map((i) => i.title)).toEqual(['[audit] Lantern Court']);
    expect(s.close.some((i) => i.title.includes('Twin'))).toBe(false); // the plain hit isn't repeated
  });
  it('close matches: what he is following (Reading / Watching) first, then the closest; at most 20', () => {
    const near = Array.from({ length: 25 }, (_, n) => item(`[audit] Lantern Court ${n}`, { status: 'Completed' }));
    const reading = item('[audit] Lantern Court Saga Extra Long Name', { status: 'Reading' }); // the least close of them all
    const lib4 = [...near, reading];
    const q = f({ query: 'lantrn court', status: 'all' });
    const s = wallSearch(lib4, q, wallView(lib4, q));
    expect(s.close[0]).toBe(reading);
    expect(s.close).toHaveLength(20);
    expect(CLOSE_SHOWN).toBe(8);
  });
  it('many plain hits: no close matches (the answer is already there)', () => {
    const many = Array.from({ length: FEW_EXACT + 1 }, (_, n) => item(`[audit] Tower ${n}`));
    const fl = f({ query: 'tower' });
    expect(wallSearch([...many, item('[audit] Towr Keep')], fl, wallView(many, fl)).close).toEqual([]);
  });
});

describe('fast taps: nothing moves under his thumb', () => {
  it('while held, the wall keeps its order; new titles go after; titles that left the view drop out', () => {
    const v = [{ id: 3 }, { id: 1 }, { id: 2 }];
    expect(holdOrder(v, null)).toBe(v);
    // he tapped 2: recently-updated would put it first; held, it stays last
    expect(holdOrder([{ id: 2 }, { id: 3 }, { id: 1 }], [3, 1, 2]).map((x) => x.id)).toEqual([3, 1, 2]);
    expect(holdOrder([{ id: 9 }, { id: 3 }, { id: 2 }], [3, 1, 2]).map((x) => x.id)).toEqual([3, 2, 9]);
  });
  it('a burst is one change, from where it started to where it is now', () => {
    const first = { before: { current_chapter: 12 }, after: { current_chapter: 13 }, field: 'current_chapter' };
    const third = { before: { current_chapter: 14 }, after: { current_chapter: 15 }, field: 'current_chapter' };
    expect(burstResult(first, third)).toEqual({ before: { current_chapter: 12 }, after: { current_chapter: 15 }, field: 'current_chapter' });
    expect(burstResult(null, third)).toBe(third);
  });
});

describe('speed', () => {
  it('filters and sorts 1,500 titles quickly', () => {
    const lib = Array.from({ length: 1500 }, (_, i) => item(`[audit] Title number ${i}`, {
      type: i % 3 ? 'Manhwa' : 'Anime', updated_at: day(i % 90), latest_changed_at: i % 7 ? null : day(i % 10),
    }));
    const t = performance.now();
    for (const q of ['t', 'ti', 'tit', 'titl', 'title', 'title n', 'title nu', 'title 14']) wallView(lib, f({ query: q }));
    expect(performance.now() - t).toBeLessThan(250);
  });
});

describe('a finished title that came back', () => {
  it('is "returned" (Start S4), leads the strip with the new ones, and needs to be behind', () => {
    const back = item('[audit] Returning Show', { type: 'Series', status: 'Completed', latest_changed_at: day(2) });
    const fresh = item('[audit] Fresh', { latest_changed_at: day(1) });
    const parked = item('[audit] On Hold', { status: 'On Hold', latest_changed_at: day(1) });
    const old = item('[audit] Came Back Long Ago', { status: 'Completed', latest_changed_at: day(30) });
    const strip = recentStrip([old, parked, back, fresh], { now: NOW });
    expect(strip.filter((s) => s.reason !== 'recent').map((s) => [s.item.title, s.reason])).toEqual([
      ['[audit] Fresh', 'new'], ['[audit] Returning Show', 'returned'],
    ]);
    expect(wallSignal(back, { now: NOW })).toBe('returned');
    expect(wallSignal(back, { now: NOW, behindOf: () => 0 })).toBeNull();
    expect(wallSignal(parked, { now: NOW })).toBeNull();
    expect(wallSignal(old, { now: NOW })).toBeNull();
  });
  it('nothing grew and nothing touched: an empty strip (no empty row)', () => {
    // never touched, nothing new: not "recent" either, so the page renders no row at all
    expect(recentStrip([item('[audit] Quiet', { updated_at: null, created_at: day(400) })], { now: NOW })).toEqual([]);
    expect(recentStrip([], { now: NOW })).toEqual([]);
  });
});

describe('updateTruth (item 5)', () => {
  const linked = { link_status: 'linked' };
  it('says plainly why a title does or does not update', () => {
    setCustomTypes([{ name: 'Zines', kind: 'one-shot', family: 'other' }]);
    expect(updateTruth(item('[audit] Z', { type: 'Zines' }), { now: NOW })).toMatchObject({ kind: 'by-name', canLink: false });
    // A novel links (its own search), but nothing updates it: the sources give no chapter counts.
    expect(updateTruth(item('[audit] N', { type: 'Novel' }), { now: NOW })).toMatchObject({ kind: 'unlinked', canLink: true });
    expect(updateTruth(item('[audit] N2', { type: 'Novel', ...linked }), { now: NOW })).toMatchObject({ kind: 'one-shot', text: 'Linked · you log chapters by hand' });
    expect(updateTruth(item('[audit] U'), { now: NOW })).toMatchObject({ kind: 'unlinked', text: 'Can’t update · tap to link', canLink: true });
    expect(updateTruth(item('[audit] P', linked), { now: NOW })).toMatchObject({ kind: 'pending', text: 'Not checked yet' });
    expect(updateTruth(item('[audit] D', { ...linked, status: 'Dropped', latest_checked_at: day(1) }), { now: NOW }).kind).toBe('dropped');
    expect(updateTruth(item('[audit] M', { ...linked, type: 'Movie', status: 'Completed' }), { now: NOW }).kind).toBe('one-shot');
    const c = item('[audit] C', { ...linked, latest_checked_at: new Date(NOW - 3 * 3600_000).toISOString() });
    expect(updateTruth(c, { now: NOW })).toMatchObject({ kind: 'checked', text: 'Checked 3 h ago' });
    expect(updateTruth(c, { now: NOW, checking: new Set([c.id]) })).toMatchObject({ kind: 'checking', text: 'Checking the source now' });
  });
  it('agoText', () => {
    expect(agoText(NOW - 20_000, NOW)).toBe('just now');
    expect(agoText(NOW - 12 * 60_000, NOW)).toBe('12 min ago');
    expect(agoText(NOW - 30 * 3600_000, NOW)).toBe('yesterday');
    expect(agoText(NOW - 9 * 86400_000, NOW)).toBe('9 d ago');
    expect(agoText(NOW + 5000, NOW)).toBe('just now');
  });
});

describe('latestBy', () => {
  it('the import when its chapter is the higher one; the source otherwise; nothing for shows', () => {
    expect(latestBy({ type: 'Manhwa', reader_latest_chapter: 136, last_known_latest_chapter: 134 })).toBe('the import');
    expect(latestBy({ type: 'Manhwa', reader_latest_chapter: 130, last_known_latest_chapter: 134 })).toBe('the source');
    expect(latestBy({ type: 'Manhwa', reader_latest_chapter: 12 })).toBe('the import');
    expect(latestBy({ type: 'Manhwa' })).toBeNull();
    expect(latestBy({ type: 'Anime', reader_latest_chapter: 12 })).toBeNull();
  });
});

describe('wallStatusLabel / wallSortLabel (status and sort in the card\'s words)', () => {
  it('names In progress by what the category is, and the rest as the card does', () => {
    expect(wallStatusLabel('active', 'all')).toBe('Reading & watching');
    expect(wallStatusLabel('active', 'Manhwa')).toBe('Reading');
    expect(wallStatusLabel('active', 'anime')).toBe('Watching');
    expect(wallStatusLabel('planned', 'Manga')).toBe('Not started');
    expect(wallStatusLabel('completed', 'all')).toBe('Finished');
    expect(wallStatusLabel('on-hold', 'all')).toBe('Paused');
    expect(wallStatusLabel('all', 'Manga')).toBe('All');
  });
  it('says Last read, or Last watched under a watching category', () => {
    expect(wallSortLabel('updated', 'all')).toBe('Last read');
    expect(wallSortLabel('updated', 'Manhua')).toBe('Last read');
    expect(wallSortLabel('updated', 'Series')).toBe('Last watched');
    expect(wallSortLabel('title', 'Series')).toBe('Title A–Z');
  });
});
