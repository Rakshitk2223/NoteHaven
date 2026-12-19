import { useEffect, useState } from 'react';

/** Longer than the dialog's close animation (duration-base, 200 ms), so the body stays while it fades. */
const KEEP_AFTER_CLOSE_MS = 400;

/**
 * True one frame after `open` turns true; false again a moment after it closes.
 *
 * A dialog renders its shell (overlay, frame, title) on the tap and its body on the next frame, so
 * the tap paints straight away instead of waiting for a long form or list to render. Two
 * requestAnimationFrames: the first runs before the tap's own paint, the second after it.
 * The body stays mounted through the close animation, and a quick reopen shows it at once.
 */
export function useAfterPaint(open: boolean): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!open) {
      const t = setTimeout(() => setReady(false), KEEP_AFTER_CLOSE_MS);
      return () => clearTimeout(t);
    }
    if (ready) return;
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setReady(true)); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [open, ready]);
  return ready;
}
