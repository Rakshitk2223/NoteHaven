import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
const { wallLoadError } = await import('@/hooks/media/useWallLibrary');

describe('wallLoadError (never a raw "TypeError: Failed to fetch")', () => {
  it('plain words for a dead network, a timeout, and anything else', () => {
    expect(wallLoadError(new TypeError('Failed to fetch'))).toBe('Couldn’t reach NoteHaven. Check the connection and try again.');
    expect(wallLoadError(Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }))).toBe('Your library took too long to load. Check the connection and try again.');
    expect(wallLoadError(new Error('permission denied for table'))).toBe('Couldn’t load your library. Try again.');
  });
});
