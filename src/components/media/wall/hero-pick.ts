// The Media wall's hero: the title HE updated last (his decision, 2026-12-19:
// "make it so that the most recently updated entry by me appears there").
// Pure; no Supabase import.
//
// "Updated by him" is last_activity_at alone: the database bumps it only when his
// position, status or rating changes (and the reader import stamps his reader's
// own last-read time). Never updated_at, latest_changed_at or a check time: the
// update pass, a link refresh or a cover move must never choose the hero.
// The Dashboard door keeps next-up.ts; this is the wall's hero only.
import { wallSignal, type WallItem } from '@/lib/media-wall';
import { behindCount } from '../progress-view';
import type { MediaItem } from '../types';

export interface HeroPick<T> { item: T; reason: 'new' | 'returned' | 'recent' }

const ms = (s: string | null | undefined): number => {
  const v = s ? Date.parse(s) : NaN;
  return Number.isFinite(v) ? v : 0;
};

/** His last-updated title, or null. `suspects`: probably-wrong links (never the hero). */
export function lastUpdatedHero<T extends WallItem>(items: readonly T[], suspects: ReadonlySet<number> = new Set(), now = Date.now()): HeroPick<T> | null {
  let best: T | null = null;
  let bestAt = 0;
  for (const i of items) {
    if (suspects.has(i.id)) continue;
    const at = ms(i.last_activity_at);
    if (at <= 0) continue;
    // Same instant (one import stamp): the newer row wins, so the pick never flips between loads.
    if (at > bestAt || (at === bestAt && best && i.id > best.id)) { best = i; bestAt = at; }
  }
  if (!best) return null;
  const reason = wallSignal(best, { now, behindOf: (i) => behindCount(i as unknown as MediaItem, null) }) ?? 'recent';
  return { item: best, reason };
}
