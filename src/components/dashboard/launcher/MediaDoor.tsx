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
    <div className={cn('flex h-full w-full items-center justify-center bg-gradient-brand-soft', className)}>
      {!bare && <span className="text-3xl font-extrabold text-foreground/85">{item.title.replace(/^the /i, '').charAt(0).toUpperCase()}</span>}
    </div>
  );
}

function MiniPoster({ entry, onOpen, size }: { entry: StripEntry<MediaItem>; onOpen: () => void; size: 'sm' | 'lg' }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'group relative shrink-0 overflow-hidden rounded-xl border border-border/40 bg-gradient-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        size === 'lg' ? 'h-[150px] w-[100px]' : 'h-[114px] w-[76px]',
      )}
      aria-label={`${entry.item.title}, ${miniLabel(entry)}`}
    >
      <Poster item={entry.item} className="transition-transform duration-200 group-hover:scale-105" />
      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-background/95 to-transparent px-1.5 pb-1.5 pt-6 text-left text-[10px] font-bold leading-tight text-foreground sm:text-[11px]">
        {miniLabel(entry, size === 'sm')}
      </span>
    </button>
  );
}

export function MediaDoor() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { loading, failed, entries, newCount, busyIds, plusOne, caughtUp, undoUpdate } = useMediaDoor();

  if (loading) return <div className="zen-card loading-shimmer h-[236px] rounded-3xl lg:h-[400px]" />;

  const hero = entries.find((e) => e.reason === 'new') ?? entries[0];
  const rest = entries.filter((e) => e !== hero).slice(0, 5);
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
        className="relative isolate overflow-hidden rounded-3xl border border-border/50 bg-card lg:min-h-[400px]"
      >
        {item && (
          <div className="absolute inset-0 -z-10 opacity-60 lg:opacity-70">
            <Poster item={item} bare className="object-[center_25%]" />
          </div>
        )}
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-background via-background/70 to-background/20 lg:bg-gradient-to-r lg:from-background lg:via-background/75 lg:to-background/10" />

        <div className="flex flex-col gap-2 p-4 sm:p-6 lg:min-h-[400px] lg:p-9 lg:pr-[480px]">
          <p className="flex items-center gap-2 text-[13px] font-semibold text-foreground/85">
            <MonitorPlay className="h-4 w-4" aria-hidden />
            Media
            {newCount > 0 && (
              <span className="text-accent-2">· {newCount} {newCount === 1 ? 'has' : 'have'} something new</span>
            )}
          </p>

          <div className="mt-8 lg:mt-auto">
            {item ? (
              <>
                {/* The title opens it: on a phone "Open Media" hides behind +1, and this was the only way in. */}
                <h2 className="text-2xl font-extrabold leading-tight tracking-tight text-foreground sm:text-3xl lg:text-[44px] lg:leading-[1.08]">
                  <button
                    type="button"
                    onClick={() => openMedia(item.id)}
                    className="rounded-md text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {item.title}
                  </button>
                </h2>
                <p className="mt-1.5 text-sm font-medium text-foreground/80 lg:text-base">{heroLine(item)}</p>
              </>
            ) : (
              <>
                <h2 className="text-2xl font-extrabold tracking-tight text-foreground lg:text-[40px]">
                  {failed ? 'Media didn’t load' : 'Nothing new right now'}
                </h2>
                <p className="mt-1.5 text-sm text-muted-foreground lg:text-base">
                  {failed ? 'Open Media to see your list.' : 'New chapters and episodes show up here first.'}
                </p>
              </>
            )}

            <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-2.5">
              {item && updatable && (
                <Button
                  onClick={() => void plusOne(item).then((r) => saved(item, r))}
                  className={cn('h-[44px] rounded-xl bg-foreground px-5 text-[15px] font-semibold text-background hover:bg-foreground/90 lg:h-12', busy && 'opacity-80')}
                >
                  +1 · {unit(item, ((field && item[field]) ?? 0) + 1)}
                </Button>
              )}
              {item && updatable && target != null && (
                <Button
                  variant="secondary"
                  onClick={() => void caughtUp(item, target).then((r) => saved(item, r))}
                  className="glass h-[44px] rounded-xl border border-foreground/20 px-4 text-[15px] font-semibold text-foreground lg:h-12"
                >
                  <Check className="h-4 w-4" aria-hidden />
                  Caught up · {isChapters(item) ? target : `E${target}`}
                </Button>
              )}
              <Button
                variant="ghost"
                onClick={() => openMedia(item && !updatable ? item.id : undefined)}
                className={cn(
                  'h-[44px] rounded-xl px-3 text-[15px] font-semibold text-foreground lg:h-12',
                  updatable ? 'hidden sm:inline-flex' : 'col-span-2 bg-foreground/10',
                )}
              >
                {item && !updatable ? 'Open in Media' : 'Open Media'}
                <ChevronRight className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          </div>
        </div>

        {rest.length > 0 && (
          <div className="absolute bottom-9 right-9 hidden gap-3 lg:flex">
            {rest.slice(0, 4).map((e) => (
              <MiniPoster key={e.item.id} entry={e} size="lg" onOpen={() => openMedia(e.item.id)} />
            ))}
          </div>
        )}
      </section>

      {rest.length > 0 && (
        <div className="-mx-4 flex gap-2.5 overflow-x-auto px-4 pb-1 lg:hidden" aria-label="Next up in Media">
          {rest.map((e) => (
            <MiniPoster key={e.item.id} entry={e} size="sm" onOpen={() => openMedia(e.item.id)} />
          ))}
        </div>
      )}
    </div>
  );
}
