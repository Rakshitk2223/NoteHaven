import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
const { wallLoadError, withDeadline, wallRetry, wallStatus, WALL_DEADLINE_MS } = await import('@/hooks/media/useWallLibrary');

describe('wallLoadError (never a raw "TypeError: Failed to fetch")', () => {
  it('plain words for a dead network, a timeout, and anything else (online)', () => {
    expect(wallLoadError(new TypeError('Failed to fetch'), true)).toBe('Couldn’t reach NoteHaven. Check the connection and try again.');
    // what Supabase actually hands back: a plain object, not an Error
    expect(wallLoadError({ message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' }, true)).toBe('Couldn’t reach NoteHaven. Check the connection and try again.');
    expect(wallLoadError({ message: 'NetworkError when attempting to fetch resource.' }, true)).toBe('Couldn’t reach NoteHaven. Check the connection and try again.');
    expect(wallLoadError(Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }), true)).toBe('Your library took too long to load. Check the connection and try again.');
    expect(wallLoadError({ message: 'permission denied for table media_tracker', code: '42501' }, true)).toBe('Couldn’t load your library. Try again.');
  });
  it('offline (navigator.onLine false) says so first, whatever the error', () => {
    expect(wallLoadError(new TypeError('Failed to fetch'), false)).toBe('You’re offline. Reconnect, then tap Retry.');
  });
});

describe('the load gives up in time (error + Retry within 10 s)', () => {
  it('a hung load rejects with a TimeoutError at the deadline', async () => {
    vi.useFakeTimers();
    const p = withDeadline(new Promise(() => {}), WALL_DEADLINE_MS);
    const caught = p.catch((e) => e);
    vi.advanceTimersByTime(WALL_DEADLINE_MS);
    expect(await caught).toMatchObject({ name: 'TimeoutError' });
    vi.useRealTimers();
    expect(WALL_DEADLINE_MS).toBeLessThanOrEqual(10_000);
  });
  it('a fast answer passes through', async () => {
    expect(await withDeadline(Promise.resolve(3), 50)).toBe(3);
  });
  it('no automatic retry: the error + Retry shows after one load at most (≤ 9 s)', () => {
    expect(wallRetry(0, new TypeError('Failed to fetch'))).toBe(false);
    expect(wallRetry(0, Object.assign(new Error('x'), { name: 'TimeoutError' }))).toBe(false);
  });
});

describe('wallStatus: offline never means endless skeletons', () => {
  it('each case', () => {
    expect(wallStatus({ hasData: true, isError: false, online: true })).toBe('ready');
    expect(wallStatus({ hasData: true, isError: false, online: false })).toBe('offline-cached'); // "Offline · showing what was saved"
    expect(wallStatus({ hasData: false, isError: false, online: false })).toBe('offline'); // "You're offline…" at once
    expect(wallStatus({ hasData: false, isError: true, online: false })).toBe('offline');
    expect(wallStatus({ hasData: false, isError: true, online: true })).toBe('error');
    expect(wallStatus({ hasData: false, isError: false, online: true })).toBe('loading');
  });
});
