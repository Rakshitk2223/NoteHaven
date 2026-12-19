import { useCallback, useState } from 'react';

/**
 * useState that survives a reload: the value is kept in localStorage under `key`
 * (JSON). A stored value that fails `isValid` (an old shape, a hand edit) is ignored.
 * Storage errors (private mode, quota) are swallowed: the value still works for the visit.
 * Values that point at data (a folder id, a tag) can go stale; the page resets those
 * once its data has loaded.
 */
export function useRememberedState<T>(
  key: string,
  initial: T,
  isValid: (v: unknown) => v is T,
): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return initial;
      const parsed: unknown = JSON.parse(raw);
      return isValid(parsed) ? parsed : initial;
    } catch {
      return initial;
    }
  });

  const set = useCallback((next: T) => {
    setValue(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* not remembered this time; the filter still applies */
    }
  }, [key]);

  return [value, set];
}

/** isValid for a value from a fixed list. */
export const oneOf = <T extends string | number | null>(...allowed: readonly T[]) =>
  (v: unknown): v is T => allowed.includes(v as T);
