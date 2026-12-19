import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
const { mergeWallRow } = await import('@/hooks/media/useWallLibrary');

const row = (o: Record<string, unknown>) => ({ id: 1, title: 'A', type: 'Manga', status: 'Reading', created_at: '', ...o }) as never;

describe('one title checked → only its row changes', () => {
  it('takes the source columns fresh, keeps his progress as the list has it (a +1 in flight is newer)', () => {
    const list = [row({ id: 1, current_chapter: 12, last_known_latest_chapter: 14 }), row({ id: 2, current_chapter: 3 })];
    const fresh = row({ id: 1, current_chapter: 11, last_known_latest_chapter: 20, latest_checked_at: 'now' });
    const out = mergeWallRow(list, fresh) as unknown as Array<Record<string, unknown>>;
    expect(out[0]).toMatchObject({ current_chapter: 12, last_known_latest_chapter: 20, latest_checked_at: 'now' });
    expect(out[1]).toBe(list[1]); // untouched rows keep their identity (posters don't re-render)
  });
  it('no list yet: nothing to patch', () => {
    expect(mergeWallRow(undefined, row({}))).toBeUndefined();
  });
});
