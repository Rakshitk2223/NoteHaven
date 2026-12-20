// Pick A's Up next (Figma 84-3 tray / 85-2 tray / 85-182 rail): the one place the
// wall's +1 lives. A phone or iPad gets a tray docked at the bottom (a peek, then
// "See all"); a laptop gets a rail on the right. Only the FIRST +1 is accent-filled.
// Every +1 goes through onStep: the same queued compare-and-swap and Undo toast as
// anywhere else, and it is never disabled (fast taps queue).
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, FastForward, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { CoverArt } from '@/components/media/CoverArt';
import type { MediaItem } from '@/components/media/types';
import type { ProgressPosition } from '@/lib/media-progress';
import { upNextAction } from '@/components/media/next-up';
import type { StripEntry } from '@/lib/media-wall';
import { cardLine } from './wall-view';

export interface UpNextProps {
  entries: StripEntry<MediaItem>[];
  withNew: number;
  onStep: (item: MediaItem, delta: 1) => void;
  onSet: (item: MediaItem, patch: Partial<ProgressPosition>, opts?: { reopen?: boolean }) => void;
  onOpen: (item: MediaItem) => void;
}

function Line({ item }: { item: MediaItem }) {
  const l = cardLine(item);
  return (
    <span className="block truncate text-caption text-muted-foreground">
      {l.main}{l.extra && <> · <span className="font-semibold text-foreground">{l.extra}</span></>}
    </span>
  );
}

function ActionButton({ item, first, wide, side, onStep, onSet }: { item: MediaItem; first: boolean; wide?: boolean; side?: boolean } & Pick<UpNextProps, 'onStep' | 'onSet'>) {
  const a = upNextAction(item);
  if (!a) return null;
  const run = () => (a.kind === 'start' ? onSet(item, a.patch, { reopen: true }) : onStep(item, 1));
  // The first row's button says the whole step ("+1 · Ch 135"); the rest are a compact "+1".
  // In the iPad's three-across peek (`side`) the first is a compact "+1" too, still the one filled.
  const full = (first || a.kind === 'start');
  return (
    <Button type="button" onClick={run} variant={first ? 'default' : 'outline'} aria-label={`${a.label} for ${item.title}`}
      className={cn('h-[44px] shrink-0 rounded-sm font-semibold tabular-nums',
        wide ? 'w-full' : !full ? 'w-[44px] px-0' : side && a.kind === 'plus' ? 'px-4 md:w-[44px] md:px-0' : 'px-4')}>
      {a.kind === 'start' && <Play className="h-4 w-4" aria-hidden="true" />}
      {full && side && a.kind === 'plus' ? <><span className="md:hidden">{a.label}</span><span className="hidden md:inline">+1</span></> : full ? a.label : '+1'}
    </Button>
  );
}

/** One row: the cover and words open the sheet; the button logs. */
function Row({ entry, first, big, side, onOpen, ...act }: { entry: StripEntry<MediaItem>; first: boolean; big?: boolean; side?: boolean } & Omit<UpNextProps, 'entries' | 'withNew'>) {
  const { item } = entry;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <button type="button" onClick={() => onOpen(item)} aria-label={`Open ${item.title}`}
        className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className={cn('relative block shrink-0 overflow-hidden rounded-sm ring-1 ring-border', big ? 'h-[84px] w-[56px]' : 'h-[66px] w-[44px]')}>
          <CoverArt src={item.cover_image} title={item.title} initials={1} letterClassName="text-base" lazy />
        </span>
        <span aria-hidden="true" className="min-w-0 flex-1">
          <span className={cn('block truncate font-semibold text-foreground', big ? 'text-base' : 'text-sm')}>{item.title}</span>
          <Line item={item} />
        </span>
      </button>
      {!big && <ActionButton item={item} first={first} side={side} {...act} />}
    </div>
  );
}

/** Opens Catch up (one card at a time through Up next). Quiet: Up next's first +1 stays the one filled button. */
function CatchUpButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className="ml-auto flex h-[36px] shrink-0 items-center gap-1 self-center rounded-sm px-2 text-label font-medium text-primary hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch:h-[44px]">
      <FastForward className="h-4 w-4" aria-hidden="true" /> Catch up
    </button>
  );
}

/** The laptop's right rail (lg and up). Always there from lg, so the wall never reflows when it fills. */
export function UpNextRail({ entries, withNew, loading, top, onCatchUp, ...rest }: UpNextProps & { loading?: boolean; top?: ReactNode; onCatchUp?: () => void }) {
  const [head, ...tail] = entries;
  return (
    <aside aria-labelledby="up-next-rail" className="sticky top-8 hidden max-h-[calc(100dvh-4rem)] flex-col gap-4 overflow-y-auto border-l border-border pl-6 lg:flex">
      <div className="flex items-baseline gap-2">
        <h2 id="up-next-rail" className="text-h2 text-foreground">Up next</h2>
        {!loading && head && <span className="text-caption text-muted-foreground">{withNew > 0 ? `${withNew.toLocaleString()} new this week` : entries.length}</span>}
        {!loading && head && onCatchUp && <CatchUpButton onClick={onCatchUp} />}
      </div>
      {top}
      {loading ? (
        <div aria-hidden="true" className="loading-shimmer h-[200px] rounded-md" />
      ) : !head ? (
        <p className="text-sm text-muted-foreground">Nothing waiting. What you’re reading or watching shows up here.</p>
      ) : (
        <>
          <div className="flex flex-col gap-3">
            <Row entry={head} first big {...rest} />
            <ActionButton item={head.item} first wide onStep={rest.onStep} onSet={rest.onSet} />
          </div>
          {tail.length > 0 && (
            <ul className="flex flex-col gap-3 border-t border-border pt-4">
              {tail.map((e) => <li key={e.item.id}><Row entry={e} first={false} {...rest} /></li>)}
            </ul>
          )}
        </>
      )}
    </aside>
  );
}

/**
 * The phone / iPad tray (below lg), docked at the bottom. `onHeight` hands the page its
 * height so the wall's last row is never under it. Hidden while he types (the search box,
 * or any field: that's when the keyboard is up).
 */
export function UpNextTray({ entries, withNew, onHeight, top, onCatchUp, ...rest }: UpNextProps & { onHeight: (px: number) => void; top?: ReactNode; onCatchUp?: () => void }) {
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const editable = (el: Element | null) => !!el && (el.matches('input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable="true"]'));
    const sync = () => setTyping(editable(document.activeElement));
    const later = () => window.setTimeout(sync, 0); // focusout fires before the next field takes focus
    document.addEventListener('focusin', sync);
    document.addEventListener('focusout', later);
    return () => { document.removeEventListener('focusin', sync); document.removeEventListener('focusout', later); };
  }, []);

  const shown = entries.length > 0 && !typing;
  // The peek's height pads the wall and lifts the toasts; See all opens over the wall without moving it.
  useLayoutEffect(() => {
    const el = ref.current;
    const put = (px: number) => { onHeight(px); document.documentElement.style.setProperty('--up-next-tray', `${px}px`); };
    if (!el || !shown) { put(0); return; }
    if (open) return;
    const ro = new ResizeObserver(() => put(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [shown, open, onHeight]);
  useEffect(() => () => { document.documentElement.style.removeProperty('--up-next-tray'); onHeight(0); }, [onHeight]);

  if (!shown) return null;
  const peek = entries.slice(0, 3);
  return (
    <>
      {/* The Undo toast sits above the tray, never on top of the +1 he's tapping. */}
      <style>{`@media (max-width: 1023px) { [data-toast-viewport] { bottom: var(--up-next-tray, 0px); } }`}</style>
      <div ref={ref} role="region" aria-labelledby="up-next-tray"
        className="fixed inset-x-0 bottom-0 z-30 flex max-h-[70dvh] flex-col gap-3 rounded-t-lg border-t border-border-strong bg-popover px-4 pb-[calc(12px+env(safe-area-inset-bottom))] pt-2 shadow-3 sm:px-6 lg:hidden">
        <span aria-hidden="true" className="mx-auto h-1 w-9 shrink-0 rounded-full bg-border-strong" />
        <div className="flex items-center gap-2">
          <h2 id="up-next-tray" className="text-base font-bold text-foreground">Up next</h2>
          {withNew > 0 && <span className="truncate text-caption text-muted-foreground">{withNew.toLocaleString()} new this week</span>}
          {onCatchUp && <CatchUpButton onClick={onCatchUp} />}
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
            className={cn(onCatchUp ? '' : 'ml-auto', 'flex h-[44px] shrink-0 items-center gap-1 rounded-sm px-2 text-label font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}>
            {open ? <><ChevronDown className="h-4 w-4" aria-hidden="true" /> Close</> : <><ChevronUp className="h-4 w-4" aria-hidden="true" /> See all</>}
          </button>
        </div>
        {open ? (
          <ul className="-mx-4 flex flex-col gap-3 overflow-y-auto px-4 pb-1 sm:-mx-6 sm:px-6">
            {top && <li>{top}</li>}
            {entries.map((e, k) => <li key={e.item.id}><Row entry={e} first={k === 0} {...rest} /></li>)}
          </ul>
        ) : (
          // A phone peeks at the first title; an iPad at the first three, side by side.
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {peek.map((e, k) => (
              <li key={e.item.id} className={cn('min-w-0', k > 0 && 'hidden md:block')}><Row entry={e} first={k === 0} side {...rest} /></li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
