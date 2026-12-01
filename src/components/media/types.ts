// Shared Media types + pure helpers, used by the /media page and its extracted
// hooks/components. Imported only from the lazy Media route, so none of this
// lands in the app's first-paint chunks.
import type { Tag } from '@/lib/tags';
import { BUILTIN_TYPE_NAMES, isReadingType, isWatchingType } from '@/lib/media-types';

export interface MediaItem {
  id: number;
  user_id: string;
  title: string;
  // Any type name: what each one IS (chapters / episodes / one-shot) lives in lib/media-types.
  type: string;
  status: 'Watching' | 'Reading' | 'Plan to Watch' | 'Plan to Read' | 'Completed' | 'Dropped' | 'On Hold' | string;
  rating?: number;
  current_season?: number;
  current_episode?: number;
  current_chapter?: number;
  cover_image?: string;
  created_at: string;
  updated_at?: string;
  tags?: Tag[];
  last_known_total_episodes?: number | null;
  last_known_total_seasons?: number | null;
  // Migration 28 (Media v2 source links). Present on rows once it has run.
  source?: string | null;
  source_id?: string | null;
  link_status?: string | null; // 'unlinked' | 'linked' | 'review'
  cover_pinned?: boolean | null;
  last_known_latest_chapter?: number | null;
  latest_changed_at?: string | null;
  // Migration 29: the reader app's own latest (Tachimanga import only); N behind uses the max.
  reader_latest_chapter?: number | null;
  // Migration 29: a watch title's latest AIRED episode, kept by the library-update pass.
  last_known_latest_season?: number | null;
  last_known_latest_episode?: number | null;
  platform?: string | null;
  resume_url?: string | null;
  // Migration 31: the show this title takes its seasons and airing from (both or neither).
  structure_source?: string | null;
  structure_id?: string | null;
}

/** Shape of every ['mediaItems', …] infinite-query cache entry. */
export interface MediaPages {
  pages: Array<{ items: MediaItem[]; count: number; page: number }>;
  pageParams?: unknown[];
}

export type ProgressField = 'current_season' | 'current_episode' | 'current_chapter';

// Reading (chapters) vs watching (season + episode): asked of the type registry.
export const isReadable = (item: Pick<MediaItem, 'type'>) => isReadingType(item.type);
export const isWatchable = (item: Pick<MediaItem, 'type'>) => isWatchingType(item.type);

/** The counter a title's everyday "+1" moves: chapter for reading, episode for watching. */
export const progressFieldOf = (item: Pick<MediaItem, 'type'>): 'current_chapter' | 'current_episode' | null =>
  isReadable(item) ? 'current_chapter' : isWatchable(item) ? 'current_episode' : null;

// Map status to display category for UI organization
export const getStatusCategory = (status: string): string => {
  switch (status) {
    case 'Watching':
    case 'Reading':
      return 'Active';
    case 'Plan to Watch':
    case 'Plan to Read':
      return 'Planned';
    case 'Completed':
      return 'Completed';
    // Migration 29. Their own categories: without these they fell through to 'Active'.
    case 'Dropped':
      return 'Dropped';
    case 'On Hold':
      return 'On Hold';
    default:
      return 'Active';
  }
};

/** Parked titles (migration 29): shown in the library, never nudged. */
export const PARKED_STATUSES = ['On Hold', 'Dropped'] as const;

/**
 * Not something you're currently following: Continue, Airing Soon and the
 * "N behind" badge leave these out (Completed, and the two parked statuses).
 */
export const isShelved = (status: string) => status === 'Completed' || status === 'Dropped' || status === 'On Hold';

/**
 * The status choices for a title, in picker order. `parked` adds On Hold and
 * Dropped, and only once migration 29's CHECK allows them (v2Schema.importLink).
 */
export const statusOptionsFor = (reading: boolean, parked: boolean): string[] => [
  ...(reading ? ['Reading', 'Plan to Read'] : ['Watching', 'Plan to Watch']),
  'Completed',
  ...(parked ? PARKED_STATUSES : []),
];

/**
 * "Open where I read" link: a trimmed http(s) URL (migration 28's CHECK), else
 * null. Anything else would be rejected by the database or be unsafe as an href.
 */
export const cleanResumeUrl = (raw: string | null | undefined): string | null => {
  const v = (raw ?? '').trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
};

/** A few common platforms for the free-text field (suggestions, not a list). */
export const PLATFORM_SUGGESTIONS = ['Tachimanga', 'Webtoon', 'Tapas', 'MangaDex', 'Crunchyroll', 'Netflix', 'Prime Video', 'Disney+'] as const;

/** The full add/edit form's values (inputs keep strings; parsed on save). */
export interface MediaFormData {
  title: string;
  type: MediaItem['type'];
  status: MediaItem['status'];
  rating: string;
  current_season: string;
  current_episode: string;
  current_chapter: string;
  /** Free text; saved (trimmed, or null) once migration 28 is live. */
  platform: string;
  /** An http(s) link; validated with cleanResumeUrl on save. */
  resume_url: string;
}

export type MediaSortBy = 'title' | 'rating' | 'updated_at' | 'created_at' | 'pct_complete' | 'ext_rating';

// Valid types and statuses for runtime validation
/** The built-in type names (JSON import and the old pickers still check against these). */
export const VALID_TYPES: readonly string[] = BUILTIN_TYPE_NAMES;
// Dropped / On Hold are valid rows once migration 29 is live; accepting them here keeps
// normalizeMediaItem from coercing them to 'Plan to Watch'. Pickers gate them separately.
export const VALID_STATUSES = ['Watching', 'Reading', 'Plan to Watch', 'Plan to Read', 'Completed', 'Dropped', 'On Hold'] as const;

/** Placeholder initials: letters/digits only, so "[audit] Solo" reads "AS", not "[S". */
export const initialsOf = (title: string, max = 2) =>
  title.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, max)
    .map((w) => w[0].toUpperCase()).join('') || '?';

/**
 * Coerce a legacy row's status into the valid set. The type is kept as stored:
 * a type this build doesn't know (a category of his own) must survive a read
 * and a re-save as itself. Only a row with no type at all reads as 'Movie'.
 */
export const normalizeMediaItem = (item: MediaItem): MediaItem => {
  const type = typeof item.type === 'string' && item.type.trim() ? item.type : 'Movie';
  const status = VALID_STATUSES.includes(item.status as typeof VALID_STATUSES[number]) ? item.status : 'Plan to Watch';
  if (status !== item.status) console.warn(`Invalid media status "${item.status}" for item ${item.id}, defaulting to 'Plan to Watch'`);
  return { ...item, type, status };
};
