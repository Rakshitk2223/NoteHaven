// Covers load only where he is (S3). A lazy cover asks for its image once its
// tile has stayed near the screen for a moment, and lets go of a request it no
// longer needs: on a fast fling through 900+ titles the browser used to start
// hundreds of cover downloads at once (723 in flight), so the covers he stopped
// on loaded last. Now a tile that flies past never starts one, and one that
// leaves before its cover arrived drops it (the <img> unmounts).
//
// One shared IntersectionObserver for every cover on the page.
import { useEffect, useState, type RefObject } from 'react';

/** How close to the screen counts as "near" (a little ahead of the scroll, both ways). */
export const NEAR_MARGIN = '300px 0px';
/** He must stay this long before a cover is asked for (a fling passes in less). */
export const NEAR_DWELL_MS = 120;

type Listener = (near: boolean) => void;
const listeners = new Map<Element, Listener>();
let observer: IntersectionObserver | null = null;

function shared(): IntersectionObserver | null {
  if (observer) return observer;
  if (typeof IntersectionObserver === 'undefined') return null;
  observer = new IntersectionObserver((entries) => {
    for (const e of entries) listeners.get(e.target)?.(e.isIntersecting);
  }, { rootMargin: NEAR_MARGIN });
  return observer;
}

/**
 * True once the element has stayed near the screen for NEAR_DWELL_MS, false
 * again when it leaves. `enabled: false` = always true (eager covers).
 * Without IntersectionObserver (very old browsers) it's simply true.
 */
export function useNearViewport(ref: RefObject<Element>, enabled: boolean): boolean {
  const [near, setNear] = useState(!enabled);
  useEffect(() => {
    if (!enabled) { setNear(true); return; }
    const el = ref.current;
    const io = shared();
    if (!el || !io) { setNear(true); return; }
    let timer: ReturnType<typeof setTimeout> | null = null;
    listeners.set(el, (isNear) => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (isNear) timer = setTimeout(() => setNear(true), NEAR_DWELL_MS);
      else setNear(false);
    });
    io.observe(el);
    return () => {
      if (timer) clearTimeout(timer);
      io.unobserve(el);
      listeners.delete(el);
    };
  }, [ref, enabled]);
  return near;
}
