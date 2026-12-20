import { useEffect, useMemo, useState } from 'react';
import { Pause, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useStatusSetter } from '@/hooks/media/useStatusSetter';
import { progressText } from '@/components/media/wall/wall-view';
import type { MediaItem } from '@/components/media/types';
import { cn } from '@/lib/utils';
import {
  BATCH_KEY, SNOOZE_KEY, batchFor, closeBatch, currentNudge, idleText, markDone, nudgeVerb, parseBatch, parseSnooze,
  snoozeTitle, type NudgeBatch,
} from './nudges';

type NudgeItem = MediaItem & { last_activity_at?: string | null };

const read = (key: string): string | null => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const write = (key: string, value: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode / full: the nudge just forgets */ }
};

interface TidyNudgeProps {
  /** The wall's rows (they carry last_activity_at); undefined while loading. */
  items: NudgeItem[] | undefined;
  /** One row from md (the wall's width); two rows otherwise (rail, tray, phone). */
  wide?: boolean;
  className?: string;
}

/**
 * "Still reading X? · Keep it / Pause it": one Watching / Reading title he hasn't touched in
 * 60+ days, on one day a week (rules in ./nudges). Pause goes through the wall's status setter
 * (toast + Undo); Keep snoozes the title for 90 days on this device. Renders nothing otherwise.
 */
export function TidyNudge({ items, wide, className }: TidyNudgeProps) {
  const [now] = useState(() => Date.now());
  const [snooze, setSnooze] = useState(() => parseSnooze(read(SNOOZE_KEY), now));
  const [stored, setStored] = useState<NudgeBatch | null>(() => parseBatch(read(BATCH_KEY)));
  const status = useStatusSetter();

  const batch = useMemo(() => (items ? batchFor(stored, items, now, snooze) : null), [items, stored, now, snooze]);
  const nudge = useMemo(() => (items ? currentNudge(batch, items, now, snooze) : null), [items, batch, now, snooze]);

  // A fresh pick starts its week the moment it is first shown.
  useEffect(() => {
    if (batch && batch !== stored && nudge) { setStored(batch); write(BATCH_KEY, batch); }
  }, [batch, stored, nudge]);

  if (!nudge || !batch) return null;
  const { item, index, total } = nudge;

  const save = (next: NudgeBatch) => { setStored(next); write(BATCH_KEY, next); };
  const keep = () => {
    const s = snoozeTitle(snooze, item.id, Date.now());
    setSnooze(s);
    write(SNOOZE_KEY, s);
    save(markDone(batch, item.id));
  };
  const pause = () => {
    const before = batch;
    save(markDone(batch, item.id));
    // The setter's own toast says "Reading → On Hold" with Undo; a failure puts the question back.
    void status.set(item, 'On Hold').then((ok) => { if (!ok) save(before); });
  };

  const verb = nudgeVerb(item.status);
  const meta = [progressText(item), idleText(item.last_activity_at, now)].filter(Boolean).join(' · ');

  return (
    <section
      aria-label="Tidy-up suggestion"
      className={cn(
        'rounded-md border border-border bg-secondary py-1 pl-3 pr-1 text-sm',
        wide && 'md:flex md:min-h-[48px] md:items-center md:gap-3',
        className,
      )}
    >
      <div className={cn('flex items-center gap-2', wide && 'md:contents')}>
        <p className={cn('min-w-0 flex-1 truncate', wide && 'md:order-1 md:max-w-[45%] md:flex-none')}>
          {verb} <span className="font-semibold">{item.title}</span>?
        </p>
        <span className={cn('shrink-0 text-caption tabular-nums text-muted-foreground', wide && 'md:order-3')}>
          {index} of {total}
        </span>
        <Button
          type="button"
          variant="icon"
          size="icon-sm"
          onClick={() => save(closeBatch(batch))}
          aria-label="Not now: no more of these this week"
          className={cn('shrink-0 rounded-full', wide && 'md:order-6')}
        >
          <X />
        </Button>
      </div>
      <div className={cn('flex items-center gap-1 pb-1 pr-1', wide && 'md:contents')}>
        <span className={cn('min-w-0 flex-1 truncate text-caption text-muted-foreground', wide && 'md:order-2')}>{meta}</span>
        <Button type="button" variant="ghost" size="sm" onClick={keep} className={cn('shrink-0 text-foreground', wide && 'md:order-4')}>
          Keep it
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={pause} className={cn('shrink-0 text-foreground', wide && 'md:order-5')}>
          <Pause aria-hidden />Pause it
        </Button>
      </div>
    </section>
  );
}
