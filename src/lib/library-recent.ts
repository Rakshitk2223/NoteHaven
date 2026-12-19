// Library's per-device memory: when each item was last copied, which project was
// open, and the sort. localStorage only (UI state, like the other Library keys);
// every access is guarded because Safari private mode can throw.
// shortcut: copy times live on this device only, so the phone and the laptop each
// keep their own "Last copied" order. Move to a column if he asks for one order
// across devices.

import type { ProjectItemKind } from './project-items';

const COPIED_KEY = 'libraryCopied:v1';
const PROJECT_KEY = 'libraryProject:v1';
const SORT_KEY = 'librarySort:v1';
const MAX_ENTRIES = 500;

export type LibrarySort = 'recent' | 'order';

export const copyKey = (kind: ProjectItemKind, id: number) => `${kind === 'command' ? 'c' : 't'}:${id}`;

export function readCopied(): Record<string, number> {
  try {
    const raw = localStorage.getItem(COPIED_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** Stamp an item as copied now; keeps the newest MAX_ENTRIES. Returns the new map. */
export function markCopied(key: string, now = Date.now()): Record<string, number> {
  const next = { ...readCopied(), [key]: now };
  const entries = Object.entries(next);
  const trimmed = entries.length > MAX_ENTRIES
    ? Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, MAX_ENTRIES))
    : next;
  try { localStorage.setItem(COPIED_KEY, JSON.stringify(trimmed)); } catch { /* ignore */ }
  return trimmed;
}

export function readProject(): number | null {
  try {
    const v = Number(localStorage.getItem(PROJECT_KEY));
    return Number.isFinite(v) && localStorage.getItem(PROJECT_KEY) !== null ? v : null;
  } catch {
    return null;
  }
}

export function writeProject(id: number) {
  try { localStorage.setItem(PROJECT_KEY, String(id)); } catch { /* ignore */ }
}

export function readSort(): LibrarySort {
  try {
    return localStorage.getItem(SORT_KEY) === 'order' ? 'order' : 'recent';
  } catch {
    return 'recent';
  }
}

export function writeSort(sort: LibrarySort) {
  try { localStorage.setItem(SORT_KEY, sort); } catch { /* ignore */ }
}
