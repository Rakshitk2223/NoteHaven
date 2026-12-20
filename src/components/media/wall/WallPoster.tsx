// One card on the wall (pick A, Figma 84-3 / 85-182: "the wall is for looking"):
// the cover with nothing on it, a two-line title and ONE status line in the
// rules panel's words (cardLine). The whole card is one tap: it opens the title
// sheet, where every update happens. No buttons, badges or bars on the art.
// A cover still loading (or none) is a flat tile with the title in small grey type.
import { memo } from 'react';
import { useLinkJob } from '@/hooks/media/useAddFlow';
import { cn } from '@/lib/utils';
import { CoverArt } from '@/components/media/CoverArt';
import type { MediaItem } from '@/components/media/types';
import { cardLine } from './wall-view';
import { withAiring } from '@/components/media/airing/airing';
import { useAiringFor } from '@/components/media/airing/useAiring';

export interface WallPosterProps {
  item: MediaItem;
  onOpen: (item: MediaItem) => void;
  /** Fixed width in a scrolling row; the wall's grid sizes it otherwise. */
  size?: 'wall' | 'row';
}

function WallPosterImpl({ item, onOpen, size = 'wall' }: WallPosterProps) {
  // B1: a Watching title that's airing says when its next episode comes, when nothing is new yet.
  const air = useAiringFor(item);
  const line = withAiring(cardLine(item), air?.caption ?? null);
  // A link in flight or one that failed says so in the line (Link itself lives in the sheet's ⋯).
  const job = useLinkJob(item.id);
  const jobText = job ? (job.state === 'linking' ? 'Linking…' : job.state === 'failed' ? 'Couldn’t link' : 'No details yet') : null;

  return (
    <button type="button" onClick={() => onOpen(item)}
      aria-label={`${item.title}, ${jobText ?? [line.main, line.extra, line.airingSpoken].filter(Boolean).join(', ')}`}
      // On the wall, a card off screen skips style and layout (content-visibility): opening a sheet
      // recalculates styles, and 84+ cards' worth made the first frame late on a phone.
      className={cn(
        'group flex min-w-0 flex-col gap-2 rounded-[10px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        size === 'row' ? 'w-[124px] shrink-0 lg:w-[140px]' : '[contain-intrinsic-size:auto_300px] [content-visibility:auto]',
      )}>
      <span className="relative block aspect-[2/3] w-full overflow-hidden rounded-[10px] ring-1 ring-border transition-[filter] duration-fast group-hover:brightness-110 group-active:brightness-[0.85] group-active:duration-0">
        <CoverArt src={item.cover_image} title={item.title} lazy quiet />
      </span>
      <span aria-hidden="true" className="flex min-w-0 flex-col gap-1">
        <span className="line-clamp-2 min-h-[2lh] text-label font-semibold leading-snug text-foreground">{item.title}</span>
        <span className="truncate text-caption text-muted-foreground">
          {jobText ?? <>
            {line.main}
            {line.extra && <> · <span className="font-semibold text-foreground">{line.extra}</span></>}
            {line.airing && <> · <span className="text-foreground">{line.airing}</span></>}
          </>}
        </span>
      </span>
    </button>
  );
}

export const WallPoster = memo(WallPosterImpl);
