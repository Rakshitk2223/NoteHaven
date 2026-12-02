import { describe, expect, it } from 'vitest';
import { COPY_STEP, HOST_PROBE, coverMoveQueue, isOffHost, runCoverMove, type CopyResult, type CoverMoveRow } from '@/lib/cover-move';

const OWN = 'https://proj.supabase.co/storage/v1/object/public/media-covers/' + 'a'.repeat(64) + '.jpg';
let id = 0;
const row = (over: Partial<CoverMoveRow> = {}): CoverMoveRow => ({
  id: ++id, title: `[audit] ${id}`, status: 'Completed', cover_image: `https://img.example.org/${id}.jpg`, cover_pinned: false,
  cover_origin: 'source', updated_at: '2026-11-01T00:00:00Z', ...over,
});

describe('coverMoveQueue', () => {
  it('outside covers only, never pinned or already his; following titles first, most recent first', () => {
    const a = row({ status: 'Completed', updated_at: '2026-11-30T00:00:00Z' });
    const b = row({ status: 'Reading', updated_at: '2026-10-01T00:00:00Z' });
    const c = row({ status: 'Watching', last_activity_at: '2026-11-29T00:00:00Z' });
    const pinned = row({ cover_pinned: true });
    const mine = row({ cover_image: OWN });
    const none = row({ cover_image: null });
    expect(coverMoveQueue([a, b, c, pinned, mine, none]).map((r) => r.id)).toEqual([c.id, b.id, a.id]);
    expect(isOffHost(OWN)).toBe(false);
    expect(isOffHost('data:image/png;base64,xx')).toBe(false);
  });
});

function deps(answer: (url: string) => CopyResult, saveAll = true) {
  const copied: string[][] = [];
  const saved: Array<{ id: number; url: string; origin: unknown; expect: string }> = [];
  const batches = new Set<string>();
  return {
    copied, saved, batches,
    d: {
      copy: async (items: Array<{ mediaId: number; url: string }>) => { copied.push(items.map((x) => x.url)); return items.map((x) => answer(x.url)); },
      save: async (changes: Array<{ id: number; url: string; origin: never; expect: string }>, b: string) => {
        batches.add(b); saved.push(...changes); return { written: saveAll ? changes.map((c) => c.id) : [] };
      },
      newBatchId: () => 'batch-1',
    },
  };
}

describe('runCoverMove', () => {
  it('copies 10 at a time and saves the copy over the same picture, guarded on the old URL, keeping its origin', async () => {
    const rows = Array.from({ length: 23 }, () => row({ cover_origin: 'reader' }));
    const h = deps(() => ({ url: OWN }));
    const out = await runCoverMove(rows, h.d);
    expect(h.copied.map((c) => c.length)).toEqual([COPY_STEP, COPY_STEP, 3]);
    expect(out).toMatchObject({ total: 23, moved: 23, left: 0, stopped: null, batchId: 'batch-1' });
    expect(h.saved[0]).toEqual({ id: rows[0].id, url: OWN, origin: 'reader', expect: rows[0].cover_image });
    expect([...h.batches]).toEqual(['batch-1']); // one Undo for the whole run
  });

  it('an old edge\'s daily_cap ends the run cleanly: what was copied is saved, the rest is left for a re-run', async () => {
    const rows = Array.from({ length: 15 }, () => row());
    let n = 0;
    const h = deps(() => (++n <= 12 ? { url: OWN } : { url: null, reason: 'daily_cap' }));
    const out = await runCoverMove(rows, h.d);
    expect(out).toMatchObject({ moved: 12, stopped: 'daily_cap', left: 3 });
    expect(h.copied).toHaveLength(2);
  });

  it('busy, not_enabled and an unreachable edge stop the run too', async () => {
    for (const reason of ['busy', 'not_enabled', 'unavailable']) {
      const out = await runCoverMove([row(), row()], deps(() => ({ url: null, reason })).d);
      expect(out).toMatchObject({ stopped: reason, moved: 0, left: 2 });
    }
  });

  it('a row the copy refuses is skipped and stays outside for next time', async () => {
    const rows = [row(), row(), row()];
    const h = deps((u) => (u.endsWith(`/${rows[1].id}.jpg`) ? { url: null, reason: 'not_owner' } : { url: OWN }));
    expect(await runCoverMove(rows, h.d)).toMatchObject({ moved: 2, skipped: 1, left: 1, stopped: null });
  });

  it('first run: about 10 per host; a host whose look all failed is stopped', async () => {
    const bad = Array.from({ length: 25 }, (_, k) => row({ cover_image: `https://bad.example.net/${k}.jpg` }));
    const good = Array.from({ length: 25 }, (_, k) => row({ cover_image: `https://good.example.com/${k}.jpg` }));
    const h = deps((u) => (u.includes('bad.') ? { url: null, reason: 'fetch_failed' } : { url: OWN }));
    const out = await runCoverMove([...bad, ...good], h.d, { firstRun: true });
    const asked = h.copied.flat();
    expect(asked.filter((u) => u.includes('bad.'))).toHaveLength(HOST_PROBE);
    expect(asked.filter((u) => u.includes('good.'))).toHaveLength(HOST_PROBE);
    expect(out.hostsStopped).toEqual(['bad.example.net']);
    expect(out.moved).toBe(HOST_PROBE);
  });

  it('a later run is not capped per host, but still stops a host whose first look failed', async () => {
    const bad = Array.from({ length: 30 }, (_, k) => row({ cover_image: `https://bad.example.net/${k}.jpg` }));
    const h = deps(() => ({ url: null, reason: 'dns_failed' }));
    const out = await runCoverMove(bad, h.d);
    expect(h.copied.flat()).toHaveLength(HOST_PROBE);
    expect(out.hostsStopped).toEqual(['bad.example.net']);
  });

  it('Stop between steps', async () => {
    let calls = 0;
    const rows = Array.from({ length: 30 }, () => row());
    const h = deps(() => ({ url: OWN }));
    const out = await runCoverMove(rows, { ...h.d, cancelled: () => calls++ >= 1 });
    expect(out).toMatchObject({ stopped: 'cancelled', moved: COPY_STEP, left: 20 });
  });

  it('a save that skips (changed or pinned meanwhile) is counted, not moved', async () => {
    const h = deps(() => ({ url: OWN }), false);
    expect(await runCoverMove([row(), row()], h.d)).toMatchObject({ moved: 0, skipped: 2, left: 2, batchId: null });
  });
});

describe('Try 5 first', () => {
  it('moves only the first five of the usual order, through the same path, and says how many are left', async () => {
    const rows = Array.from({ length: 12 }, (_, k) => row({ status: k < 3 ? 'Reading' : 'Completed', updated_at: `2026-11-${String(10 + k).padStart(2, '0')}T00:00:00Z` }));
    const h = deps(() => ({ url: OWN }));
    const out = await runCoverMove(rows, h.d, { limit: 5 });
    expect(h.copied.flat()).toHaveLength(5);
    // the same order as a full run: the Reading ones (most recent first) lead
    expect(h.saved.map((s) => s.id)).toEqual(coverMoveQueue(rows).slice(0, 5).map((r) => r.id));
    expect(out).toMatchObject({ total: 5, moved: 5, left: 7, stopped: null, batchId: 'batch-1' });
  });
});
