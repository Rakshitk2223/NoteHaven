import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
const { appearanceAfterLoad, withAppearance, DEFAULT_PREFERENCES } = await import('@/lib/preferences');

describe('theme family and mode sync like his other preferences', () => {
  it('every save carries this machine\'s family and mode', () => {
    expect(withAppearance({ ...DEFAULT_PREFERENCES, accent: '#E50914' }, 'netflix', 'light'))
      .toMatchObject({ accent: '#E50914', themeFamily: 'netflix', mode: 'light' });
  });
  it('on load the synced value wins and asks for one re-apply', () => {
    expect(appearanceAfterLoad({ themeFamily: 'prime', mode: 'light' }, { family: 'aurora', mode: 'dark' }))
      .toEqual({ family: 'prime', mode: 'light', changed: true });
  });
  it('same values: nothing to re-apply (no flash on a machine that already has them)', () => {
    expect(appearanceAfterLoad({ themeFamily: 'aurora', mode: 'dark' }, { family: 'aurora', mode: 'dark' }))
      .toEqual({ family: 'aurora', mode: 'dark', changed: false });
  });
  it('an old saved copy without the new fields loads unchanged', () => {
    const old = { ...DEFAULT_PREFERENCES, accent: '#10B981' } as Record<string, unknown>;
    delete old.themeFamily; delete old.mode;
    expect(appearanceAfterLoad(old, { family: 'netflix', mode: 'system' })).toEqual({ family: 'netflix', mode: 'system', changed: false });
    expect(appearanceAfterLoad(null, { family: 'aurora', mode: 'dark' }).changed).toBe(false);
  });
  it('junk in the synced copy is ignored, field by field', () => {
    expect(appearanceAfterLoad({ themeFamily: 'zen-garden', mode: 'sepia' as never }, { family: 'aurora', mode: 'dark' }))
      .toEqual({ family: 'aurora', mode: 'dark', changed: false });
    expect(appearanceAfterLoad({ themeFamily: 'prime', mode: 'sepia' as never }, { family: 'aurora', mode: 'dark' }))
      .toEqual({ family: 'prime', mode: 'dark', changed: true });
  });
});
