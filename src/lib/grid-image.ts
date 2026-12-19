/**
 * The picture a card grid asks for. A Wikimedia Commons original can be 5000 px and
 * several MB for a 320 px card, so it's swapped for Commons' own thumbnail URL at a
 * standard width. Every other URL is returned unchanged (Supabase image transforms
 * are off on this project: render/image answers 403 FeatureNotEnabled, 2026-12-20).
 * Callers keep the original as the fallback if the thumbnail fails.
 * Pure: no imports, safe in tests.
 */

/** One of Wikimedia's standard thumbnail steps; enough for a ~320 px card at 1.5x. */
export const GRID_THUMB_WIDTH = 500;

const COMMONS_ORIGINAL = /^(https:\/\/upload\.wikimedia\.org\/wikipedia\/[a-z-]+)\/([0-9a-f])\/([0-9a-f]{2})\/([^/?#]+\.(?:jpe?g|png|webp))$/i;

export function gridImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.trim().match(COMMONS_ORIGINAL);
  if (!m) return url;
  const [, root, a, ab, file] = m;
  return `${root}/thumb/${a}/${ab}/${file}/${GRID_THUMB_WIDTH}px-${file}`;
}
