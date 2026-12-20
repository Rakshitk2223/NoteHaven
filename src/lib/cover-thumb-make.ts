// S4 · make and store cover thumbnails in the browser. After a cover is copied into
// NoteHaven storage, the page draws its 400 px copy on a canvas and posts the JPEG to
// the edge (`action=cover_thumb`), which only checks and stores it (add only; it never
// replaces a thumbnail and never writes media_tracker). Best effort: any failure just
// leaves the original as the cover, which is what the wall falls back to anyway.
import { supabase } from '@/integrations/supabase/client';
import { mediaSearchUrl } from '@/lib/edge-function';
import { coverKeyOf, thumbSize, THUMB_MAX_BYTES } from '@/lib/cover-thumb';

const POST_BATCH = 10; // the edge's MAX_THUMB_ITEMS

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous'; // storage sends Access-Control-Allow-Origin: *; without it the canvas is tainted
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('load'));
    img.src = url;
  });
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', quality));
}

async function base64Of(blob: Blob): Promise<string> {
  const b = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The 400 px JPEG of a stored cover, base64, or null when it can't be made. */
export async function makeThumb(url: string): Promise<string | null> {
  try {
    const img = await loadImage(url);
    const size = thumbSize(img.naturalWidth, img.naturalHeight);
    if (!size) return null;
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#000'; // JPEG has no transparency: a transparent PNG gets a plain backing, not noise
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, size.width, size.height);
    for (const q of [0.8, 0.6]) {
      const blob = await toJpeg(canvas, q);
      if (blob && blob.size <= THUMB_MAX_BYTES) return await base64Of(blob);
    }
    return null;
  } catch {
    return null;
  }
}

async function postThumbs(items: Array<{ key: string; jpeg: string }>): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return false;
  try {
    const res = await fetch(mediaSearchUrl({}), {
      method: 'POST',
      headers: {
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'cover_thumb', items }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// One queue for the page: bulk cover moves call copyCovers chunk after chunk, and each
// thumbnail is a full-size download, so they're made one at a time, posted in tens.
const queue: string[] = [];
const queued = new Set<string>();
let running = false;

/**
 * Thumbnails for covers just copied into storage. Fire and forget: never throws,
 * returns at once; outside URLs and repeats are ignored.
 */
export function queueThumbs(urls: string[]): void {
  for (const url of urls) {
    const key = coverKeyOf(url);
    if (!key || queued.has(key)) continue;
    queued.add(key);
    queue.push(url);
  }
  if (!running) void drain();
}

/** Thumbnails still being made or posted (a bulk run waits for this before it reports done). */
export const thumbsPending = (): boolean => running || queue.length > 0;

async function drain(): Promise<void> {
  running = true;
  try {
    let batch: Array<{ key: string; jpeg: string }> = [];
    while (queue.length) {
      const url = queue.shift()!;
      const jpeg = await makeThumb(url);
      if (jpeg) batch.push({ key: coverKeyOf(url)!, jpeg });
      if (batch.length === POST_BATCH || (!queue.length && batch.length)) {
        const ok = await postThumbs(batch);
        batch = [];
        if (!ok) { queue.length = 0; break; } // edge without the action, or not enabled: stop quietly
      }
    }
  } finally {
    running = false;
  }
}
