// The Launcher's first thing: the Media door. One title to update (+1 or Caught
// up, never "Read": he reads elsewhere), then the next few with something new.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ChevronRight, MonitorPlay } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/components/ui/use-toast';
import { progressText } from '@/components/media/wall/wall-view';
import { progressFieldOf, type MediaItem } from '@/components/media/types';
import type { StripEntry } from '@/lib/media-wall';
import type { ProgressResult } from '@/hooks/media/useProgressMutation';
import { cn } from '@/lib/utils';
import { behindOf, caughtUpTarget, useMediaDoor } from './useMediaDoor';

const isChapters = (i: MediaItem) => progressFieldOf(i) === 'current_chapter';
const unit = (i: MediaItem, n: number) => (isChapters(i) ? `Ch ${n}` : `Episode ${n}`);

/** What the small poster says: "Ch 19 · 2 new", "New season", or just where he is. */
function miniLabel({ item, reason }: StripEntry<MediaItem>, short = false): string {
  const behind = behindOf(item);
  if (behind && behind > 0) return short || !progressText(item) ? `${behind} new` : `${progressText(item)} · ${behind} new`;
  if (reason === 'returned') {
    if (isChapters(item)) return 'New chapters';
    return (item.last_known_latest_season ?? 0) > (item.current_season ?? 0) ? 'New season' : 'New episodes';
  }
  return progressText(item);
}

function heroLine(item: MediaItem): string {
  const field = progressFieldOf(item);
  if (!field) return item.type;
  const latest = caughtUpTarget(item);
  if (isChapters(item)) return `You’re on ${item.current_chapter ?? 0}${latest ? ` · ${latest} is out` : ''}`;
  const where = progressText(item);
  if (!where) return latest ? `E${latest} is out` : item.type;
  return `You’re on ${where}${latest ? ` · E${latest} is out` : ''}`;
}

/** A stored cover, or a letter tile when there's none or it won't load. */
function Poster({ item, className, bare }: { item: MediaItem; className?: string; bare?: boolean }) {
  const [broken, setBroken] = useState(false);
  if (item.cover_image && !broken) {
    return <img src={item.cover_image} alt="" loading="lazy" onError={() => setBroken(true)} className={cn('h-full w-full object-cover', className)} />;
  }
  return (
    <div className={cn('flex h-full w-full items-center justify-center bg-secondary', className)}>
      {!bare && <span className="text-2xl font-bold text-muted-foreground">{item.title.replace(/^the /i, '').charAt(0).toUpperCase()}</span>}
    </div>
  );
}

function MiniPoster({ entry, onOpen, size }: { entry: StripEntry<MediaItem>; onOpen: () => void; size: 'fill' | 'lg' }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'group relative aspect-[2/3] shrink-0 overflow-hidden rounded-md border border-border bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        size === 'lg' ? 'w-24' : 'w-full',
      )}
      aria-label={`${entry.item.title}, ${miniLabel(entry)}`}
    >
      <Poster item={entry.item} className="transition-transform duration-200 group-hover:scale-105" />
      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-background/95 to-transparent px-2 pb-2 pt-6 text-left text-caption leading-tight text-foreground">
        {/* The short form on both sizes: "Ch 273 · 14 new" wrapped to two lines over the art. */}
        {miniLabel(entry, true)}
      </span>
    </button>
  );
}

export function MediaDoor() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { loading, failed, hero, rest, newCount, busyIds, plusOne, caughtUp, undoUpdate } = useMediaDoor();

  if (loading) return <div className="loading-shimmer h-60 rounded-md border border-border lg:h-96" />;

  const openMedia = (id?: number) => navigate(id ? `/media?media=${id}` : '/media');

  const saved = (item: MediaItem, r: ProgressResult | null) => {
    if (!r) return; // the writer already said why (conflict or failure)
    toast({
      title: item.title,
      description: `${unit(item, r.to)} saved${r.clamped ? ' (that’s the latest)' : ''}`,
      action: (
        <ToastAction altText="Undo" onClick={() => void undoUpdate(item, r)}>Undo</ToastAction>
      ),
    });
  };

  const item = hero?.item;
  const field = item ? progressFieldOf(item) : null;
  const updatable = !!item && !!field && hero?.reason !== 'returned';
  const target = item ? caughtUpTarget(item) : null;
  const busy = !!item && busyIds.has(item.id);

  return (
    <div className="space-y-3">
      <section
        aria-label="Media"
        className="relative isolate overflow-hidden rounded-md border border-border bg-card lg:min-h-96"
      >
        {item && (
          <div className="absolute inset-0 -z-10 opacity-60 lg:opacity-70">
            <Poster item={item} bare className="object-[center_25%]" />
          </div>
        )}
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-background via-background/70 to-background/20 lg:bg-gradient-to-r lg:from-background lg:via-background/75 lg:to-background/10" />

        <div className="flex flex-col gap-2 p-4 sm:p-6 lg:min-h-96 lg:p-8">
          <p className="flex items-center gap-2 text-label text-foreground">
            <MonitorPlay className="h-4 w-4" aria-hidden />
            Media · Up next
            {newCount > 0 && (
              <span className="font-normal">· {newCount} new this week</span>
            )}
          </p>

          <div className="mt-8 flex items-end gap-8 lg:mt-auto">
          <div className="min-w-0 flex-1">
            {item ? (
              <>
                {/* The title opens it: on a phone "Open Media" hides behind +1, and this was the only way in. */}
                <h2 className="text-2xl font-bold leading-tight tracking-tight text-foreground lg:text-3xl">
                  <button
                    type="button"
                    onClick={() => openMedia(item.id)}
                    className="rounded-md text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {item.title}
                  </button>
                </h2>
                <p className="mt-2 text-sm text-foreground lg:text-base">{heroLine(item)}</p>
              </>
            ) : (
              <>
                <h2 className="text-2xl font-bold tracking-tight text-foreground lg:text-3xl">
                  {failed ? 'Media didn’t load' : 'Nothing new right now'}
                </h2>
                <p className="mt-2 text-sm text-muted-foreground lg:text-base">
                  {failed ? 'Open Media to see your list.' : 'New chapters and episodes show up here first.'}
                </p>
              </>
            )}

            <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
              {item && updatable && (
                <Button
                  onClick={() => void plusOne(item).then((r) => saved(item, r))}
                  className={cn('h-11', busy && 'opacity-80')}
                >
                  +1 · {unit(item, ((field && item[field]) ?? 0) + 1)}
                </Button>
              )}
              {item && updatable && target != null && (
                <Button
                  variant="outline"
                  onClick={() => void caughtUp(item, target).then((r) => saved(item, r))}
                  className="h-11"
                >
                  <Check className="h-4 w-4" aria-hidden />
                  Caught up · {isChapters(item) ? target : `E${target}`}
                </Button>
              )}
              <Button
                variant={updatable ? 'ghost' : 'default'}
                onClick={() => openMedia(item && !updatable ? item.id : undefined)}
                className={cn('h-11', updatable ? 'hidden sm:inline-flex' : 'col-span-2')}
              >
                {item && !updatable ? 'Open in Media' : 'Open Media'}
                <ChevronRight className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          </div>
          {rest.length > 0 && (
            <div className="hidden shrink-0 gap-3 lg:flex">
              {rest.slice(0, 4).map((e) => (
                <MiniPoster key={e.item.id} entry={e} size="lg" onOpen={() => openMedia(e.item.id)} />
              ))}
            </div>
          )}
          </div>
        </div>
      </section>

      {rest.length > 0 && (
        // Five equal columns (the door holds at most five more): the strip fills its row on a
        // phone and on an iPad instead of leaving the right half empty.
        <div className="grid grid-cols-5 gap-2 md:gap-3 lg:hidden" aria-label="Up next in Media">
          {rest.map((e) => (
            <MiniPoster key={e.item.id} entry={e} size="fill" onOpen={() => openMedia(e.item.id)} />
          ))}
        </div>
      )}
    </div>
  );
}
