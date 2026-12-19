// "Next up": the ONE title the Media hero and the Dashboard's Media door both lead
// with, so the two can never disagree (pure; no Supabase import).
//
// The pick: the first title in the strip that grew this week (new chapters for
// something he follows, or a finished show that came back), newest first; when
// nothing grew, the title he touched last that he's still following and can step.
// A link the wall judged probably wrong is never next up.
import { recentStrip, RECENT_STRIP_MAX, statusMatches, type StripEntry } from '@/lib/media-wall';
import { behindCount } from './progress-view';
import { progressFieldOf, type MediaItem } from './types';

export interface NextUp<T extends MediaItem> {
  /** The title to lead with, or null when nothing is real. */
  hero: StripEntry<T> | null;
  /** The wall's strip (hero included): what grew this week, then what he touched. */
  strip: StripEntry<T>[];
}

const following = (i: MediaItem) => statusMatches(i.status, 'active') && !!progressFieldOf(i);

/** The one "next up" rule. `suspects`: titles whose link is probably wrong (left out). */
export function nextUp<T extends MediaItem>(items: readonly T[], suspects: ReadonlySet<number> = new Set(), max = RECENT_STRIP_MAX): NextUp<T> {
  const strip = recentStrip(items.filter((i) => !suspects.has(i.id)), { behindOf: (i) => behindCount(i as MediaItem, null) }, max);
  const hero = strip.find((x) => x.reason !== 'recent') ?? strip.find((x) => following(x.item)) ?? null;
  return { hero, strip };
}
