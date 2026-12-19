import { describe, expect, it } from 'vitest';
import { jumpCheck, parsePosition, positionFormOf, samePosition } from '@/components/media/wall/position-edit';

describe('typing where he is', () => {
  it('prefills where he is; nothing logged is blank (he types, never deletes a 0)', () => {
    expect(positionFormOf('episode', { current_season: 2, current_episode: 5 })).toMatchObject({ season: '2', episode: '5' });
    expect(positionFormOf('episode', { current_season: null, current_episode: 0 })).toMatchObject({ season: '1', episode: '' });
    expect(positionFormOf('chapter', { current_chapter: 134 }).chapter).toBe('134');
  });

  it('S2 · E5 in one save, not seven taps; E12 likewise', () => {
    expect(parsePosition({ mode: 'episode', season: '2', episode: '5', chapter: '' })).toEqual({ ok: true, patch: { current_season: 2, current_episode: 5 } });
    expect(parsePosition({ mode: 'episode', season: ' 1 ', episode: '12', chapter: '' })).toEqual({ ok: true, patch: { current_season: 1, current_episode: 12 } });
  });

  it('a blank episode is "this season, not started"', () => {
    expect(parsePosition({ mode: 'episode', season: '3', episode: '', chapter: '' })).toEqual({ ok: true, patch: { current_season: 3, current_episode: 0 } });
  });

  it('a half chapter saves as the whole one (INTEGER column, like the import); never clamped to a source total', () => {
    expect(parsePosition({ mode: 'chapter', chapter: '42.5', season: '', episode: '' })).toEqual({ ok: true, patch: { current_chapter: 42 } });
    expect(parsePosition({ mode: 'chapter', chapter: '1500', season: '', episode: '' })).toEqual({ ok: true, patch: { current_chapter: 1500 } });
  });

  it('junk is refused in plain words', () => {
    for (const f of [
      { mode: 'chapter' as const, chapter: '', season: '', episode: '' },
      { mode: 'chapter' as const, chapter: 'ten', season: '', episode: '' },
      { mode: 'chapter' as const, chapter: '-3', season: '', episode: '' },
      { mode: 'episode' as const, chapter: '', season: '0', episode: '4' },
      { mode: 'episode' as const, chapter: '', season: '2', episode: '4.5' },
      { mode: 'episode' as const, chapter: '', season: '2', episode: '999999' },
    ]) {
      const r = parsePosition(f);
      expect(r.ok).toBe(false);
      if (r.ok === false) expect(r.error.length).toBeGreaterThan(5);
    }
  });

  it('an unchanged position writes nothing', () => {
    expect(samePosition({ current_season: 2, current_episode: 5 }, { current_season: 2, current_episode: 5 })).toBe(true);
    expect(samePosition({ current_season: null, current_episode: null }, { current_season: 0, current_episode: 0 })).toBe(true);
    expect(samePosition({ current_chapter: 10 }, { current_chapter: 11 })).toBe(false);
  });
});

describe('a typed slip (60 then "65" → 6065)', () => {
  it('asks, and offers what he typed after the old number', () => {
    expect(jumpCheck({ current_chapter: 60 }, { current_chapter: 6065 }, 70)).toEqual({ suggest: 65 });
    expect(jumpCheck({ current_season: 2, current_episode: 12 }, { current_season: 2, current_episode: 1214 }, null)).toEqual({ suggest: 14 });
  });
  it('a real jump is left alone: starting midway, within the source, or another season', () => {
    expect(jumpCheck({ current_chapter: 0 }, { current_chapter: 1500 }, null)).toBeNull();
    expect(jumpCheck({ current_chapter: 3 }, { current_chapter: 300 }, null)).toBeNull();
    expect(jumpCheck({ current_chapter: 60 }, { current_chapter: 650 }, 700)).toBeNull();
    expect(jumpCheck({ current_chapter: 60 }, { current_chapter: 75 }, null)).toBeNull();
    expect(jumpCheck({ current_season: 1, current_episode: 12 }, { current_season: 3, current_episode: 200 }, null)).toBeNull();
  });
  it('a big jump with no obvious slip still asks, with no suggestion', () => {
    expect(jumpCheck({ current_chapter: 60 }, { current_chapter: 900 }, 70)).toEqual({ suggest: null });
  });
});
