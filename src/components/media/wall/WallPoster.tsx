// One poster on the wall (Figma 30:3 / 40:2): a 2:3 cover (letter tile when
// there's none), where he is and what's waiting, a thin progress bar, the
// "Can't update · Tap to link" marker, and − / +1. On a phone the buttons sit
// under the poster (44px targets); from lg they appear over it on hover or focus.
import { memo } from 'react';
import { Check, Link2, Loader2, Minus, Play, RotateCcw } from 'lucide-react';
import { useLinkJob } from '@/hooks/media/useAddFlow';
import { cn } from '@/lib/utils';
import { CoverArt } from '@/components/media/CoverArt';
import { progressFieldOf, type MediaItem } from '@/components/media/types';
import { barPercent, growthLabel, posterControls, posterLabel } from './wall-view';

export interface WallPosterProps {
  item: MediaItem;
  /** "Can't update · Tap to link" (unlinked, searchable). */
  canLink: boolean;
  /** A grow in the last week: 'returned' shows "New season" and Start S4. */
  signal: 'new' | 'returned' | null;
  busy: boolean;
  onStep: (item: MediaItem, delta: 1 | -1) => void;
  onStart: (item: MediaItem) => void;
  onLink: (item: MediaItem) => void;
  onOpen: (item: MediaItem) => void;
  /** A film's one button: mark it watched (Completed, with Undo). */
  onWatched?: (item: MediaItem) => void;
  /** Tap the position: type where he is (a chapter, or a season and episode). */
  onEdit?: (item: MediaItem) => void;
  /** Wider posters in the New for you row. */
  size?: 'wall' | 'row';
}

// The ±1 steps never disable while a save is in flight: each tap queues on the last one
// (progress-runner chains the writes), so fast taps all count. Absolute sets (Start, Watched) still wait.
// Pressed = the shared tint (index.css) plus the Button's 0.97 press scale, both in the first frame (no transition on press).
const stepBtn = 'grid h-11 flex-1 place-items-center rounded-[10px] border text-sm font-bold transition-[color,background-color,transform] duration-fast active:scale-[0.97] active:duration-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

function WallPosterImpl({ item, canLink, signal, busy, onStep, onStart, onLink, onOpen, onWatched, onEdit, size = 'wall' }: WallPosterProps) {
  const label = posterLabel(item);
  const bar = barPercent(item);
  const mode = posterControls(item, size === 'row' ? 'row' : 'wall');
  // A link in flight or one that failed shows on the poster, never silently.
  const job = useLinkJob(item.id);
  const atZero = ((item.current_chapter ?? 0) === 0 && (item.current_episode ?? 0) === 0);

  const controls = mode?.kind === 'watched' ? (onWatched ? (
    <button type="button" disabled={busy} onClick={() => onWatched(item)} aria-label={`Mark ${item.title} watched`}
      className={cn(stepBtn, 'flex items-center justify-center gap-1.5 border-primary/55 bg-primary/25 text-primary hover:bg-primary/35')}>
      <Check className="h-4 w-4" aria-hidden="true" /> Watched
    </button>
  ) : null) : mode?.kind === 'start' ? (
    <button type="button" disabled={busy} onClick={() => onStart(item)}
      className={cn(stepBtn, 'flex items-center justify-center gap-1.5 border-accent-2/55 bg-accent-2/15 text-accent-2 hover:bg-accent-2/25')}>
      <Play className="h-3.5 w-3.5" aria-hidden="true" />
      {mode.label}
    </button>
  ) : mode?.kind === 'plus' ? (
    <button type="button" onClick={() => onStep(item, 1)} aria-label={`${mode.label} for ${item.title}`}
      className={cn(stepBtn, 'border-primary/55 bg-primary/25 text-primary hover:bg-primary/35')}>
      {mode.label}
    </button>
  ) : mode?.kind === 'steps' ? (
    <>
      <button type="button" disabled={atZero} onClick={() => onStep(item, -1)} aria-label={`One less for ${item.title}`}
        className={cn(stepBtn, 'border-border-strong bg-secondary text-muted-foreground hover:text-foreground')}>
        <Minus className="h-[18px] w-[18px]" aria-hidden="true" />
      </button>
      <button type="button" onClick={() => onStep(item, 1)} aria-label={`One more for ${item.title}`}
        className={cn(stepBtn, 'border-primary/55 bg-primary/25 text-primary hover:bg-primary/35')}>
        +1
      </button>
    </>
  ) : null;

  return (
    // On the wall, a poster off screen skips style and layout (content-visibility): opening a sheet
    // recalculates styles, and 84+ posters' worth made the first frame late on a phone.
    <div className={cn('group flex min-w-0 flex-col gap-2', size === 'row' ? 'w-[124px] shrink-0 lg:w-[140px]' : '[contain-intrinsic-size:auto_320px] [content-visibility:auto]')}>
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-[10px] bg-card ring-1 ring-border">
        <button type="button" onClick={() => onOpen(item)} aria-label={`Open ${item.title}`}
          // The shared press tint sits under the art, so the art itself dims while pressed.
          className="absolute inset-0 active:brightness-[0.8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <CoverArt src={item.cover_image} title={item.title} initials={1} lazy letterClassName="text-6xl" />
        </button>
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-[45%] bg-gradient-to-b from-transparent to-background/90" />
        {signal === 'returned' && (
          <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-accent-2 px-2 py-1 text-[10px] font-bold text-background">{growthLabel(item)}</span>
        )}
        {job && (
          job.state === 'linking' ? (
            <span className="absolute left-1.5 top-1.5 flex items-center gap-1.5 rounded-[9px] bg-background/85 px-2 py-1 text-[10px] font-semibold text-foreground">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Linking…
            </span>
          ) : (
            <button type="button" onClick={() => void job.retry()} aria-label={`${job.state === 'failed' ? 'Couldn’t link' : 'No details yet for'} ${item.title}. Retry.`}
              className="absolute left-1.5 top-1.5 flex items-center gap-1.5 rounded-[9px] border border-destructive/60 bg-background/90 py-1 pl-[7px] pr-[9px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <RotateCcw className="h-[13px] w-[13px] text-destructive" aria-hidden="true" />
              <span aria-hidden="true" className="flex flex-col text-[10px] leading-tight">
                <span className="font-bold text-destructive">{job.state === 'failed' ? 'Couldn’t link ' : 'No details yet '}</span>
                <span className="font-medium text-destructive/85">Retry</span>
              </span>
            </button>
          )
        )}
        {canLink && !job && (
          <button type="button" onClick={() => onLink(item)} aria-label={`Can’t update ${item.title}. Tap to link it.`}
            className="absolute left-1.5 top-1.5 flex items-center gap-1.5 rounded-[9px] border border-warning/70 bg-background/85 py-1 pl-[7px] pr-[9px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Link2 className="h-[13px] w-[13px] text-warning" aria-hidden="true" />
            <span aria-hidden="true" className="flex flex-col text-[10px] leading-tight">
              <span className="font-bold text-warning">Can’t update </span>
              <span className="font-medium text-warning/85">Tap to link</span>
            </span>
          </button>
        )}
        {onEdit && progressFieldOf(item) ? (
          // The position is a button: tap it to type where he is (a 36px strip along the bottom).
          <button type="button" onClick={() => onEdit(item)} aria-label={`${label.main || 'Where you are'} in ${item.title}. Change.`}
            className="absolute inset-x-0 bottom-0 flex min-h-9 items-end gap-1 truncate px-2 pb-2 pt-3 text-left text-[11px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <span className="text-foreground">{label.main || 'Set where you are'}</span>
            {label.extra && <span className="text-accent-2">· {label.extra}</span>}
          </button>
        ) : (
          <div className="pointer-events-none absolute bottom-2 left-2 right-2 flex items-center gap-1 truncate text-[11px] font-bold">
            <span className="text-foreground">{label.main}</span>
            {label.extra && <span className="text-accent-2">· {label.extra}</span>}
          </div>
        )}
        {bar != null && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-foreground/20">
            <div className="h-full bg-gradient-brand" style={{ width: `${bar}%` }} />
          </div>
        )}
        {/* Desktop with a mouse: the controls float over the poster on hover / focus. A touch screen
            this wide (an iPad in landscape) has no hover, so it keeps them under the poster. */}
        {controls && (
          <div className="absolute inset-x-2 top-1/2 hidden -translate-y-1/2 gap-1.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 lg:[@media(hover:hover)]:flex">
            {controls}
          </div>
        )}
      </div>
      {controls && <div className="flex gap-1.5 lg:[@media(hover:hover)]:hidden">{controls}</div>}
      <p className="truncate text-xs font-semibold text-foreground" title={item.title}>{item.title}</p>
    </div>
  );
}

export const WallPoster = memo(WallPosterImpl);
