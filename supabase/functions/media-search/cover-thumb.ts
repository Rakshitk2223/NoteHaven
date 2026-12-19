// S4 · action=cover_thumb: store a small copy (400 px wide JPEG) of a cover that is
// already in NoteHaven storage, at media-covers/thumbs/<sha>.w400.jpg, so the wall
// loads ~35 KB per poster instead of the full art (~150 KB, up to 2 MB).
//
// The browser makes the thumbnail (a canvas, from the public copy) and posts it here:
// the edge only checks and stores it, so it does no image work. Guards:
//   · the same allow-list as cover_copy (COVER_COPY_USERS) and a signed-in owner;
//   · the key must name a cover this edge stored for HIM: his own media_cover_copies row
//     with that key, a first upload (not a dedupe), no failure. Never media_tracker,
//     which he can write: older covers got theirs from the one-off backfill instead;
//   · the bytes must be a JPEG (magic number), at most MAX_THUMB_BYTES, and at most
//     MAX_THUMB_WIDTH × MAX_THUMB_HEIGHT (read from the JPEG's own frame header);
//   · add only: an existing thumbnail is never replaced (upsert false), nothing is deleted,
//     and media_tracker is never written. The original stays the fallback.
//
// Pure and dependency-injected, so Vitest covers every guard.

export const THUMB_PREFIX = 'thumbs/';
export const MAX_THUMB_BYTES = 150 * 1024;
export const MAX_THUMB_WIDTH = 640;
export const MAX_THUMB_HEIGHT = 1200;
export const MAX_THUMB_ITEMS = 10;

const KEY = /^([0-9a-f]{64})\.(jpg|png|gif|webp|avif)$/;

/** The thumbnail's object path for an original's key, or null for a key that isn't one of ours. */
export function thumbKeyFor(key: string): string | null {
  const m = KEY.exec(key);
  return m ? `${THUMB_PREFIX}${m[1]}.w400.jpg` : null;
}

/** A JPEG's pixel size from its first SOF frame header, or null when it isn't a readable JPEG. */
export function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) { i += 1; continue; } // fill byte
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2) return null;
    // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (b[i + 5] << 8) | b[i + 6];
      const width = (b[i + 7] << 8) | b[i + 8];
      return width > 0 && height > 0 ? { width, height } : null;
    }
    i += 2 + len;
  }
  return null;
}

export type ThumbFailure = 'bad_key' | 'not_owner' | 'not_jpeg' | 'too_large' | 'store_failed';
export type ThumbResult = { key: string; ok: true; existed: boolean } | { key: string; ok: false; reason: ThumbFailure };

export interface ThumbDeps {
  /** True when this edge stored the object for this user (his copy log: first upload, no failure). */
  ownsObject: (userId: string, key: string) => Promise<boolean>;
  /** Store (never replace): 'stored', or 'exists' when it was already there. Throws on other errors. */
  put: (path: string, bytes: Uint8Array) => Promise<'stored' | 'exists'>;
}

function fromBase64(s: string): Uint8Array | null {
  try {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export async function storeThumbs(userId: string, items: Array<{ key: unknown; jpeg: unknown }>, d: ThumbDeps): Promise<ThumbResult[]> {
  const out: ThumbResult[] = [];
  for (const it of items.slice(0, MAX_THUMB_ITEMS)) {
    const key = typeof it.key === 'string' ? it.key : '';
    const path = thumbKeyFor(key);
    if (!path) { out.push({ key, ok: false, reason: 'bad_key' }); continue; }
    // Size first, from the base64 length: never decode an oversized body.
    const b64 = typeof it.jpeg === 'string' ? it.jpeg : '';
    if (!b64 || b64.length > Math.ceil(MAX_THUMB_BYTES / 3) * 4 + 4) { out.push({ key, ok: false, reason: b64 ? 'too_large' : 'not_jpeg' }); continue; }
    const bytes = fromBase64(b64);
    if (!bytes || bytes.length > MAX_THUMB_BYTES) { out.push({ key, ok: false, reason: bytes ? 'too_large' : 'not_jpeg' }); continue; }
    const size = jpegSize(bytes);
    if (!size) { out.push({ key, ok: false, reason: 'not_jpeg' }); continue; }
    if (size.width > MAX_THUMB_WIDTH || size.height > MAX_THUMB_HEIGHT) { out.push({ key, ok: false, reason: 'too_large' }); continue; }
    if (!(await d.ownsObject(userId, key).catch(() => false))) { out.push({ key, ok: false, reason: 'not_owner' }); continue; }
    try {
      const r = await d.put(path, bytes);
      out.push({ key, ok: true, existed: r === 'exists' });
    } catch {
      out.push({ key, ok: false, reason: 'store_failed' });
    }
  }
  return out;
}
