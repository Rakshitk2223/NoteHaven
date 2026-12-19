// S4 · cover thumbnails (pure). Every cover in NoteHaven storage
// (media-covers/<sha256>.<ext>) may have a small copy at
// media-covers/thumbs/<sha256>.w400.jpg (400 px wide JPEG, ~35 KB). The wall and the
// lists load the thumbnail first and fall back to the original when it's missing.
// Same naming as the edge's cover-thumb.ts `thumbKeyFor`: change both or neither.

const OWN = /^(https:\/\/[^/?#]+\.supabase\.co\/storage\/v1\/object\/public\/media-covers\/)([0-9a-f]{64})\.(jpg|png|gif|webp|avif)$/;

/** The object key (`<sha>.<ext>`) of a cover in NoteHaven storage, or null for any other URL. */
export function coverKeyOf(url: string | null | undefined): string | null {
  const m = url ? OWN.exec(url) : null;
  return m ? `${m[2]}.${m[3]}` : null;
}

/** The thumbnail URL for a cover in NoteHaven storage, or null (outside art has none). */
export function thumbUrlOf(url: string | null | undefined): string | null {
  const m = url ? OWN.exec(url) : null;
  return m ? `${m[1]}thumbs/${m[2]}.w400.jpg` : null;
}

export const THUMB_WIDTH = 400;
export const THUMB_MAX_HEIGHT = 1200;
export const THUMB_MAX_BYTES = 150 * 1024;

/** The thumbnail's pixel size for an original: 400 wide (never upscaled), at most 1200 tall. */
export function thumbSize(width: number, height: number): { width: number; height: number } | null {
  if (!(width > 0 && height > 0)) return null;
  let s = Math.min(1, THUMB_WIDTH / width);
  if (height * s > THUMB_MAX_HEIGHT) s = THUMB_MAX_HEIGHT / height;
  return { width: Math.max(1, Math.round(width * s)), height: Math.max(1, Math.round(height * s)) };
}

// Thumbnails that failed to load this session: those covers show the original from then on.
const missing = new Set<string>();
export function thumbMissing(thumb: string): boolean { return missing.has(thumb); }
export function markThumbMissing(thumb: string): void { missing.add(thumb); }

/** What to load for a stored cover: its thumbnail unless that failed before, else the cover itself. */
export function displayCover(url: string | null | undefined): string | null {
  if (!url) return null;
  const t = thumbUrlOf(url);
  return t && !missing.has(t) ? t : url;
}
