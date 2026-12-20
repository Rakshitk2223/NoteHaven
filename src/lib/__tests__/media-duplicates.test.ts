import { describe, expect, it } from 'vitest';
import {
  comparePosition, findDuplicatePairs, higherPosition, isCombined, isRomanised, planMerge,
  type DupMeta, type DupRow,
} from '@/lib/media-duplicates';
import { familyOf, kindOf } from '@/lib/media-types';

let next = 1;
const row = (p: Partial<DupRow> & { title: string }): DupRow => ({
  id: next++, type: 'Manhwa', status: 'Reading', link_status: 'unlinked', source: null, source_id: null,
  structure_source: null, structure_id: null, current_season: null, current_episode: null, current_chapter: null,
  last_activity_at: null, merged_into: null, ...p,
});
const linked = (source: string, source_id: string) => ({ link_status: 'linked', source, source_id });
const deps = (meta: Record<string, DupMeta> = {}) => ({ familyOf, kindOf, meta: (s: string, id: string) => meta[`${s}:${id}`] });
const pairIds = (ps: Array<{ a: number; b: number }>) => ps.map((p) => [p.a, p.b]);

describe('findDuplicatePairs', () => {
  it('pairs two rows linked to the same work (strong), whatever their names', () => {
    const a = row({ title: 'The Lantern Keeper Returns', current_chapter: 90, ...linked('anilist', '1') });
    const b = row({ title: 'Lantern Keepr', current_chapter: 12, ...linked('anilist', '1') });
    const ps = findDuplicatePairs([a, b], deps());
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatchObject({ a: a.id, b: b.id, strength: 'strong' });
    expect(ps[0].excluded).toBeUndefined();
  });

  it('pairs a romanised title with the English one through the source alt titles (medium)', () => {
    const en = row({ title: 'Ballad of the Ninth Gate', type: 'Anime', status: 'Watching', current_season: 1, current_episode: 40, ...linked('anilist', '7') });
    const ro = row({ title: 'Jiu Men Ge', type: 'Anime', status: 'Watching', current_season: 1, current_episode: 45 });
    const meta = { 'anilist:7': { title: 'Ballad of the Ninth Gate', alt_titles: ['Jiu Men Ge', '九门歌'] } };
    const ps = findDuplicatePairs([en, ro], deps(meta));
    expect(ps).toEqual([{ a: en.id, b: ro.id, strength: 'medium', score: 1 }]);
  });

  it('never pairs across families or kinds', () => {
    const comic = row({ title: 'Iron Orchard', type: 'Manhwa' });
    const anime = row({ title: 'Iron Orchard', type: 'Anime' });
    const film = row({ title: 'Silver Tide', type: 'Movie' });
    const show = row({ title: 'Silver Tide', type: 'Series' });
    expect(findDuplicatePairs([comic, anime, film, show], deps())).toEqual([]);
  });

  it('treats the comic family as one (a Manhua and a Manhwa entry of one name pair)', () => {
    const a = row({ title: 'Crimson Sect Master', type: 'Manhua' });
    const b = row({ title: 'crimson sect master', type: 'Manhwa' });
    expect(pairIds(findDuplicatePairs([a, b], deps()))).toEqual([[a.id, b.id]]);
  });

  it('keeps a special, OVA, film or novel apart from the work itself', () => {
    const show = row({ title: 'Paper Moon Academy', type: 'Anime' });
    const sp = row({ title: 'Paper Moon Academy Specials', type: 'Anime' });
    const ova = row({ title: 'Paper Moon Academy (OVA)', type: 'Anime' });
    expect(findDuplicatePairs([show, sp, ova], deps())).toEqual([]);
  });

  it('keeps a source-format special apart even when the names match', () => {
    const show = row({ title: 'Glass Harbor', type: 'Anime', ...linked('anilist', '10') });
    const sp = row({ title: 'Glass Harbor', type: 'Anime', ...linked('tmdb', '99') });
    const meta = { 'anilist:10': { title: 'Glass Harbor', format: 'TV' }, 'tmdb:99': { title: 'Glass Harbor', format: 'SPECIAL' } };
    expect(findDuplicatePairs([show, sp], deps(meta))).toEqual([]);
  });

  it('keeps two seasons apart, but pairs the same season named two ways', () => {
    const s1 = row({ title: 'Ember Road', type: 'Anime' });
    const s2 = row({ title: 'Ember Road Season 2', type: 'Anime' });
    const s2b = row({ title: 'Ember Road 2nd Season', type: 'Anime' });
    expect(pairIds(findDuplicatePairs([s1, s2, s2b], deps()))).toEqual([[s2.id, s2b.id]]);
  });

  it('a strong pair that is a part of the show is listed, but held back with the reason', () => {
    const show = row({ title: 'Quiet Comet', type: 'Anime', ...linked('anilist', '5') });
    const film = row({ title: 'Quiet Comet Movie', type: 'Anime', ...linked('anilist', '5') });
    const ps = findDuplicatePairs([show, film], deps());
    expect(ps).toEqual([expect.objectContaining({ strength: 'strong', excluded: 'side' })]);
  });

  it('trusts the source: two works on one source, or two parts of one show, are never a medium pair', () => {
    const a = row({ title: 'Hollow Crown', ...linked('mangaupdates', '1') });
    const b = row({ title: 'Hollow Crown', ...linked('mangaupdates', '2') });
    const c = row({ title: 'Night Market', type: 'Anime', structure_source: 'tmdb', structure_id: '3', ...linked('anilist', '30') });
    const d = row({ title: 'Night Market', type: 'Anime', structure_source: 'tmdb', structure_id: '3', ...linked('anilist', '31') });
    expect(findDuplicatePairs([a, b, c, d], deps())).toEqual([]);
  });

  it('pairs the same name on two different sources', () => {
    const a = row({ title: 'Hollow Crown', ...linked('mangaupdates', '1') });
    const b = row({ title: 'Hollow Crown', ...linked('anilist', '2') });
    expect(findDuplicatePairs([a, b], deps())).toHaveLength(1);
  });

  it('leaves combined entries and merged rows out', () => {
    const multi = row({ title: 'Star Forge + Star Forge Origins' });
    const one = row({ title: 'Star Forge' });
    const range = row({ title: 'Star Forge Season 1-3', type: 'Anime' });
    const show = row({ title: 'Star Forge', type: 'Anime' });
    const gone = row({ title: 'Star Forge', merged_into: one.id });
    expect(findDuplicatePairs([multi, one, range, show, gone], deps())).toEqual([]);
  });

  it('ignores names that are only close (below 0.95)', () => {
    const a = row({ title: 'The Swordsmith of Ash' });
    const b = row({ title: 'The Swordsmith of Snow' });
    expect(findDuplicatePairs([a, b], deps())).toEqual([]);
  });

  it('lists strong pairs first, then medium by score', () => {
    const m1 = row({ title: 'Velvet Engine' });
    const m2 = row({ title: 'velvet engine' });
    const s1 = row({ title: 'Copper Wolf', ...linked('anilist', '9') });
    const s2 = row({ title: 'Brass Wolf', ...linked('anilist', '9') });
    const ps = findDuplicatePairs([m1, m2, s1, s2], deps());
    expect(ps.map((p) => p.strength)).toEqual(['strong', 'medium']);
  });
});

describe('isCombined / isRomanised', () => {
  it('spots an entry holding several works', () => {
    expect(isCombined('Alpha + Beta')).toBe(true);
    expect(isCombined('Alpha Seasons 1-3')).toBe(true);
    expect(isCombined('Alpha Collection')).toBe(true);
    expect(isCombined('Wooden Stick +99')).toBe(false);
    expect(isCombined('Knights & Magic')).toBe(false);
  });

  it('tells a romanisation from an English title', () => {
    expect(isRomanised('Jiu Men Ge')).toBe(true);
    expect(isRomanised('Kyoukai no kanata')).toBe(true);
    expect(isRomanised('Ballad of the Ninth Gate')).toBe(false);
    expect(isRomanised('Beyond the boundary')).toBe(false);
  });
});

describe('positions', () => {
  const p = (s: number | null, e: number | null, c: number | null = null) => ({ current_season: s, current_episode: e, current_chapter: c });

  it('compares season and episode together, and a missing season as 1', () => {
    expect(comparePosition(p(2, 1), p(1, 24))).toBeGreaterThan(0);
    expect(comparePosition(p(null, 10), p(1, 9))).toBeGreaterThan(0);
    expect(comparePosition(p(6, null), p(null, 10))).toBeGreaterThan(0);
    expect(comparePosition(p(null, null, 60), p(null, null, 153))).toBeLessThan(0);
  });

  it('takes the higher place whole, never season from one and episode from the other', () => {
    expect(higherPosition(p(2, 1), p(1, 24))).toEqual(p(2, 1));
    expect(higherPosition(p(1, 3), p(1, 9))).toEqual(p(1, 9));
  });
});

describe('planMerge', () => {
  it('keeps the one further along, with the higher progress', () => {
    const a = row({ title: 'Lantern Keeper', current_chapter: 153, ...linked('anilist', '1') });
    const b = row({ title: 'Lantern Keepr', current_chapter: 60, ...linked('anilist', '1') });
    expect(planMerge(b, a)).toEqual({
      keepId: a.id, otherId: b.id, title: 'Lantern Keeper',
      progress: { current_season: null, current_episode: null, current_chapter: 153 },
      moveLink: false, releaseOther: true,
    });
  });

  it('moves the link when only the other row had one, and his English title wins the name', () => {
    const ro = row({ title: 'Jiu Men Ge', type: 'Anime', current_episode: 7 });
    const en = row({ title: 'Ballad of the Ninth Gate', type: 'Anime', ...linked('anilist', '7') });
    const plan = planMerge(en, ro);
    expect(plan).toMatchObject({ keepId: ro.id, otherId: en.id, title: 'Ballad of the Ninth Gate', moveLink: true, releaseOther: true });
    expect(plan.progress.current_episode).toBe(7);
  });

  it('on a tie, keeps the linked one, then the more recent', () => {
    const a = row({ title: 'Velvet Engine' });
    const b = row({ title: 'velvet engine', ...linked('anilist', '3') });
    expect(planMerge(a, b).keepId).toBe(b.id);
    const c = row({ title: 'Velvet Engine', last_activity_at: '2026-12-01T00:00:00Z' });
    const d = row({ title: 'velvet engine', last_activity_at: '2026-12-10T00:00:00Z' });
    expect(planMerge(c, d).keepId).toBe(d.id);
  });

  it('his pick overrides, and the progress is still the higher', () => {
    const a = row({ title: 'Velvet Engine', current_chapter: 10 });
    const b = row({ title: 'velvet engine', current_chapter: 30 });
    const plan = planMerge(a, b, a.id);
    expect(plan.keepId).toBe(a.id);
    expect(plan.progress.current_chapter).toBe(30);
    expect(() => planMerge(a, b, 999999)).toThrow();
  });
});
