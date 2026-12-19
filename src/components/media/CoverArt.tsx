import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { initialsOf } from './types';
import { useNearViewport } from './near-viewport';
import { displayCover, markThumbMissing, thumbUrlOf } from '@/lib/cover-thumb';

interface CoverArtProps {
  src?: string | null;
  title: string;
  /** How many initials the tile shows (1 on small or busy tiles). */
  initials?: number;
  /** Letter size for the tile (the grid and the detail hero differ). */
  letterClassName?: string;
  imgClassName?: string;
  /** Load only near the screen (lists and the wall): see near-viewport. */
  lazy?: boolean;
  /**
   * The wall card (pick A, rules #5): no letter at all. Loading, or no cover, is a flat
   * surface tile with the title in small grey type; the art fades in over 150 ms.
   */
  quiet?: boolean;
}

/**
 * A cover, for the grid and the detail hero alike. The letter tile means "no cover"
 * (none stored, or it failed / is a 1px blank), never "not yet": while a cover loads
 * the box is a quiet placeholder, and the art appears whole once decoded (no letter
 * under it, no strips painting in).
 * Render inside a `relative` sized container. A cover in NoteHaven storage loads its
 * 400 px thumbnail first (S4) and falls back to the full image when there's none.
 */
export function CoverArt({ src, title, initials = 2, letterClassName = 'text-2xl', imgClassName, lazy, quiet }: CoverArtProps) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [shown, setShown] = useState(() => displayCover(src));
  useEffect(() => { setFailed(false); setLoaded(false); setShown(displayCover(src)); }, [src]);
  // The letter tile fills the cover's box, so it's what's watched. A lazy cover's <img> exists only
  // near the screen, and once loaded it stays (leaving early drops the download).
  const tile = useRef<HTMLSpanElement>(null);
  const near = useNearViewport(tile, !!lazy);
  // Unmounting an <img> doesn't stop its download in Chrome: a cover that leaves before it
  // arrived has its src cleared first, which does (so a fling never queues covers ahead of
  // the ones he stops on).
  const img = useRef<HTMLImageElement | null>(null);
  const keepImg = useCallback((el: HTMLImageElement | null) => {
    const prev = img.current;
    if (!el && prev && !(prev.complete && prev.naturalWidth > 0)) prev.src = '';
    img.current = el;
  }, []);
  const noCover = !shown || failed;
  return (
    <>
      {quiet ? (
        <span ref={tile} aria-hidden="true" className="absolute inset-0 flex items-end bg-secondary p-2">
          {(noCover || !loaded) && <span className="line-clamp-3 text-xs font-medium leading-snug text-muted-foreground">{title}</span>}
        </span>
      ) : (
        <span ref={tile} aria-hidden="true" className={cn('absolute inset-0 grid place-items-center', noCover ? cn('bg-gradient-brand-soft font-extrabold text-primary', letterClassName) : 'bg-muted')}>
          {noCover && initialsOf(title, initials)}
        </span>
      )}
      {shown && !failed && (near || loaded) && (
        <img
          ref={keepImg}
          src={shown}
          alt=""
          loading={lazy ? 'lazy' : undefined}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => {
            // No thumbnail yet: remember it for this session and load the full cover instead.
            if (shown !== src && shown === thumbUrlOf(src)) { markThumbMissing(shown); setShown(src ?? null); }
            else setFailed(true);
          }}
          onLoad={(e) => { if (e.currentTarget.naturalWidth < 2) setFailed(true); else setLoaded(true); }}
          className={cn('relative h-full w-full object-cover', quiet && 'transition-opacity duration-base ease-out motion-reduce:transition-none', !loaded && 'opacity-0', imgClassName)}
        />
      )}
    </>
  );
}
