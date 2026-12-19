import { useCallback } from 'react';
import { useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';

/**
 * One server-state pattern for list pages (UI-RULES §12 "Nothing waits"):
 *
 *   const { data: rows, setData: setRows, isPending } = useListQuery(['vault', 'files'], fetchFiles);
 *
 * - The list lives in the app QueryClient (5 min stale, 30 min in memory), so a repeat
 *   visit paints the cached copy at once; `isPending` is true only when there is no
 *   copy at all (the first visit), which is the only time to show a skeleton.
 * - `refetchOnMount: 'always'` refreshes behind the painted copy on every visit
 *   (pass `fresh: false` to keep the app's 5-minute staleness instead).
 * - `setData` takes a value or an updater, like useState's setter, and writes the
 *   cache: every component reading the key re-renders, and a realtime handler can
 *   call it too.
 * - Writes are optimistic with `optimistic()` below: patch, call the server, roll
 *   back on failure.
 *
 * - `retry: 0`: postgrest-js already retries a failed GET 3 times (1, 2, 4 s back-off),
 *   so the app default `retry: 1` replayed that whole run and a dead network took ~16 s
 *   to reach the error panel.
 *
 * Keys: `[feature, 'list']` or `[feature, '<what>']`, defined once in the page or the
 * feature's lib module. Nothing here is persisted to disk (only lib/query-persist's
 * PERSISTED_KEYS are), and the whole cache is cleared on sign-out (App.tsx).
 */
export function useListQuery<T>(
  key: QueryKey,
  queryFn: () => Promise<T[]>,
  opts: { fresh?: boolean; enabled?: boolean } = {},
) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: key,
    queryFn,
    refetchOnMount: opts.fresh === false ? true : 'always',
    enabled: opts.enabled,
    retry: 0,
  });
  const setData = useCallback(
    (next: T[] | ((prev: T[]) => T[])) =>
      qc.setQueryData<T[]>(key, (prev) => (typeof next === 'function' ? (next as (p: T[]) => T[])(prev ?? []) : next)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key's identity changes every render; its value is what matters
    [qc, JSON.stringify(key)],
  );
  return { ...query, data: (query.data ?? EMPTY) as T[], setData };
}

const EMPTY: never[] = [];

/**
 * Optimistic write: apply `patch` to the cached list now, run `write`, and put the
 * old list back if it throws (then rethrow, so the caller can toast).
 *
 *   await optimistic(qc, FILES_KEY, rows => rows.map(f => f.id === id ? { ...f, is_starred: !f.is_starred } : f),
 *     () => toggleStar(id, current));
 */
export async function optimistic<T>(
  qc: QueryClient,
  key: QueryKey,
  patch: (rows: T[]) => T[],
  write: () => Promise<unknown>,
): Promise<void> {
  await qc.cancelQueries({ queryKey: key }); // a refetch in flight must not overwrite the patch
  const before = qc.getQueryData<T[]>(key);
  qc.setQueryData<T[]>(key, (rows) => patch(rows ?? []));
  try {
    await write();
  } catch (e) {
    qc.setQueryData<T[]>(key, before);
    throw e;
  }
}
