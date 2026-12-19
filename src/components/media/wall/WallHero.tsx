// The one-title hero (Figma 30:3 top / 40:2 @hero). An UPDATING page: the
// primary is "+1 · Ch 135", the second "Caught up · 136" (one tap to the
// stored latest), or "Start S4" for a returning show. The open-link icon shows
// only when the title has a resume_url. Never "Read chapter N".
import { Check, ExternalLink, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { CoverArt } from '@/components/media/CoverArt';
import { cleanResumeUrl, type MediaItem } from '@/components/media/types';
import { latestOf } from '@/components/media/progress-view';
import { growthLabel, heroActions, posterLabel } from './wall-view';
import type { ProgressPosition } from '@/lib/media-progress';

interface WallHeroProps {
  item: MediaItem;
  reason: 'new' | 'returned' | 'recent';
  busy: boolean;
  onStep: (item: MediaItem, delta: 1) => void;
  /** reopen: a Completed title that grew goes back to Reading / Watching (D1). */
  onSet: (item: MediaItem, patch: Partial<ProgressPosition>, opts?: { reopen?: boolean }) => void;
  onOpen: (item: MediaItem) => void;
}

function whereLine(item: MediaItem): string {
  const latest = latestOf(item, null);
  if (item.type && item.current_chapter != null && latest != null && latest > item.current_chapter) {
    return `${item.type} · You’re on chapter ${item.current_chapter} · ${latest} is out`;
  }
  return [item.type, posterLabel(item).main].filter(Boolean).join(' · ');
}

export function WallHero({ item, reason, busy, onStep, onSet, onOpen }: WallHeroProps) {
  const a = heroActions(item);
  const label = posterLabel(item);
  const resume = cleanResumeUrl(item.resume_url);
  // A comic never says "season": a returning comic reads "3 new chapters".
  const kicker = reason === 'returned' ? (growthLabel(item) === 'New season' ? 'Back with a new season' : growthLabel(item))
    : label.extra ? label.extra : reason === 'new' ? 'New since your last look' : 'Picked up recently';

  return (
    <section aria-label="Your last update" className="relative overflow-hidden rounded-2xl border border-border bg-card lg:min-h-[300px] lg:rounded-3xl">
      {item.cover_image && (
        <img src={item.cover_image} alt="" aria-hidden="true" referrerPolicy="no-referrer" decoding="async"
          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-70 blur-[2px] lg:blur-0" />
      )}
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-background/95 via-background/75 to-background/30" />
      <div className="relative flex flex-col gap-3 p-3 lg:gap-5 lg:p-8">
        <div className="flex items-center gap-3 lg:items-start">
          <div className="relative h-[66px] w-11 shrink-0 overflow-hidden rounded-[7px] lg:hidden">
            <CoverArt src={item.cover_image} title={item.title} initials={1} letterClassName="text-xl" />
          </div>
          <div className="flex min-w-0 flex-col gap-0.5 lg:gap-3">
            <p className="flex items-center gap-2 text-xs font-bold text-accent-2 lg:text-sm">
              <span aria-hidden="true" className="hidden h-1.5 w-1.5 rounded-full bg-accent-2 lg:inline-block" />
              {kicker}
            </p>
            {/* Not a button: Details is the one way into the title sheet (one control per action). */}
            <h2 className="truncate text-base font-bold text-foreground lg:max-w-[560px] lg:whitespace-normal lg:text-5xl lg:font-extrabold lg:leading-[1.05] lg:tracking-tight">
              {item.title}
            </h2>
            <p className="truncate text-label font-medium text-muted-foreground lg:text-base">{whereLine(item)}</p>
          </div>
        </div>
        <div className="flex gap-2 lg:items-center">
          {a.startSeason && (
            <Button type="button" disabled={busy} onClick={() => onSet(item, a.startSeason!.patch, { reopen: true })}
              className="h-[44px] flex-1 gap-2 rounded-xl bg-foreground text-background hover:bg-foreground/90 lg:flex-none lg:px-5">
              <Play className="h-4 w-4" aria-hidden="true" /> {a.startSeason.label}
            </Button>
          )}
          {a.plus && (
            <Button type="button" onClick={() => onStep(item, 1)}
              className="h-[44px] flex-1 rounded-xl bg-foreground text-background hover:bg-foreground/90 lg:flex-none lg:px-5">
              {a.plus.label}
            </Button>
          )}
          {a.caughtUp && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => onSet(item, a.caughtUp!.patch, { reopen: true })}
              className="h-[44px] flex-1 gap-2 rounded-xl border-foreground/30 bg-foreground/10 text-foreground hover:bg-foreground/20 lg:flex-none lg:px-5">
              <Check className="h-4 w-4" aria-hidden="true" /> {a.caughtUp.label}
            </Button>
          )}
          {resume && (
            <Button asChild variant="outline" size="icon" className={cn('h-[44px] w-[44px] shrink-0 rounded-xl border-foreground/30 bg-foreground/10')}>
              <a href={resume} target="_blank" rel="noreferrer" aria-label={`Open where you read ${item.title}`}>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={() => onOpen(item)} aria-label={`Details for ${item.title}`} className="h-[44px] shrink-0 rounded-xl px-3 text-foreground lg:px-4">
            Details
          </Button>
        </div>
      </div>
    </section>
  );
}
