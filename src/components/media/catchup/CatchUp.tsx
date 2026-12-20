// Catch up (Figma "Media · round 4 (smart)", 96:2 / 96:123 / 96:244): Up next as a stack he
// walks through one title at a time. +1 and +5 stay on the card (he often reads several of
// one title); Caught up logs and moves on; Skip / swipe left moves on; swipe right or ← goes
// back. Every write goes through useQuickLog (the wall's queued compare-and-swap, its toast,
// its D1 reopen). The Done screen's "Undo all" takes back the whole session in one tap.
//
// Mounted by the Media page while open: <CatchUp items={upNextTitles} onClose={…} />.

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { AnimatePresence, motion, type PanInfo } from 'framer-motion';
import { Check, Play, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { cn } from '@/lib/utils';
import { CoverArt } from '@/components/media/CoverArt';
import type { MediaItem } from '@/components/media/types';
import { cardLine, heroActions, reopenStatus } from '@/components/media/wall/wall-view';
import { useQuickLog } from '@/hooks/media/useQuickLog';
import { useProgressMutation, type ProgressResult } from '@/hooks/media/useProgressMutation';
import { useStatusSetter } from '@/hooks/media/useStatusSetter';
import { WALL_KEY } from '@/hooks/media/useWallLibrary';
import { displayCover } from '@/lib/cover-thumb';
import { burstResult } from '@/lib/media-wall';
import { catchUpQueue, doneLine, plusFive, sessionTotals, undoCount } from './session';

export interface CatchUpProps {
  /** Up next's titles, in its order (titles with nothing to log are left out). */
  items: MediaItem[];
  onClose: () => void;
}

type Flip = { from: string; to: string } | null;
type Change = { item: MediaItem; first: ProgressResult; last: ProgressResult; flip: Flip };

// "Swipe left for the next title": shown on a touch screen the first two times only.
const HINT_KEY = 'catchUpSwipeHint:v1';
function takeHint(): boolean {
  try {
    if (!window.matchMedia('(pointer: coarse)').matches) return false;
    const n = Number(localStorage.getItem(HINT_KEY) || 0);
    if (n >= 2) return false;
    localStorage.setItem(HINT_KEY, String(n + 1));
    return true;
  } catch {
    return false;
  }
}

/** Load the next titles' covers ahead, so the next card paints at once. */
function preload(items: (MediaItem | undefined)[]) {
  for (const i of items) {
    const url = displayCover(i?.cover_image);
    if (!url) continue;
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.src = url;
  }
}

const SWIPE_PX = 80;
const SWIPE_SPEED = 500;

export function CatchUp({ items, onClose }: CatchUpProps) {
  const { toast } = useToast();
  const { step, set } = useQuickLog();
  const [, setUndoIds] = React.useState<Set<number>>(new Set());
  const { undo } = useProgressMutation({ setUpdatingIds: setUndoIds });
  const status = useStatusSetter();

  // The order is fixed when it opens; each title is read live from the wall's cache, so the
  // line under the cover moves with every +1 ("Ch 137 · 145 new").
  const [queue] = React.useState(() => catchUpQueue(items));
  const qc = useQueryClient();
  const subscribe = React.useCallback((on: () => void) => qc.getQueryCache().subscribe((e) => {
    if (e.query.queryKey[0] === WALL_KEY[0]) on();
  }), [qc]);
  const wall = React.useSyncExternalStore(subscribe, () => qc.getQueryData<MediaItem[]>(WALL_KEY));
  const live = React.useMemo(() => new Map((wall ?? []).map((i) => [i.id, i])), [wall]);
  const itemAt = (i: number): MediaItem | undefined => (queue[i] ? live.get(queue[i].id) ?? queue[i] : undefined);

  const [index, setIndex] = React.useState(0);
  const [dir, setDir] = React.useState(1);
  const done = index >= queue.length;
  const item = itemAt(index);

  // The session: each title's first and latest saved change, and the writes still in flight.
  const changes = React.useRef(new Map<number, Change>());
  const pending = React.useRef(new Set<Promise<unknown>>());
  const [skipped, setSkipped] = React.useState<Set<number>>(new Set());
  const [, bump] = React.useReducer((n: number) => n + 1, 0);
  const [undoing, setUndoing] = React.useState(false);
  const [hint] = React.useState(takeHint);

  React.useEffect(() => { preload([itemAt(index + 1), itemAt(index + 2)]); }, [index]); // eslint-disable-line react-hooks/exhaustive-deps
  // Its actions sit at the bottom of a phone: the wall's toasts move to the top meanwhile.
  React.useEffect(() => {
    document.documentElement.setAttribute('data-toasts-top', '');
    return () => document.documentElement.removeAttribute('data-toasts-top');
  }, []);

  const record = (it: MediaItem, p: Promise<ProgressResult | null>, flip: Flip) => {
    const tracked = p.then((r) => {
      if (!r) return;
      const had = changes.current.get(it.id);
      changes.current.set(it.id, { item: had?.item ?? it, first: had?.first ?? r, last: r, flip: had?.flip ?? flip });
      bump();
    }).finally(() => { pending.current.delete(tracked); });
    pending.current.add(tracked);
    setSkipped((s) => { if (!s.has(it.id)) return s; const n = new Set(s); n.delete(it.id); return n; });
  };
  const flipOf = (it: MediaItem): Flip => { const to = reopenStatus(it); return to ? { from: it.status, to } : null; };

  const go = (to: number) => {
    if (to < 0 || to > queue.length || to === index) return;
    if (to > index && item && !changes.current.has(item.id)) setSkipped((s) => new Set(s).add(item.id));
    setDir(to > index ? 1 : -1);
    setIndex(to);
  };
  const next = () => go(index + 1);
  const back = () => go(index - 1);

  const actions = item ? heroActions(item) : null;
  const five = item ? plusFive(item) : null;
  const logged = !!item && changes.current.has(item.id);

  const plus = () => { if (item && actions?.plus) record(item, step(item, 1), flipOf(item)); };
  const start = () => { if (item && actions?.startSeason) record(item, set(item, actions.startSeason.patch, { reopen: true }), flipOf(item)); };
  const addFive = () => { if (item && five) record(item, set(item, five, { reopen: true }), flipOf(item)); };
  const caughtUp = () => {
    if (!item || !actions?.caughtUp) return;
    record(item, set(item, actions.caughtUp.patch, { reopen: true }), flipOf(item));
    next();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || undoing) return;
    const k = e.key;
    const run = k === 'ArrowRight' ? (actions?.startSeason ? start : plus)
      : k === '5' ? addFive
      : k === 'c' || k === 'C' ? caughtUp
      : k === 'ArrowDown' ? next
      : k === 'ArrowLeft' ? back
      : null;
    if (!run || done && k !== 'ArrowLeft') return;
    e.preventDefault();
    run();
  };

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.x < -SWIPE_PX || info.velocity.x < -SWIPE_SPEED) next();
    else if (info.offset.x > SWIPE_PX || info.velocity.x > SWIPE_SPEED) back();
  };

  // ---- Done ----
  const list = [...changes.current.values()].map((c) => ({ ...c, merged: burstResult(c.first, c.last) }));
  const totals = sessionTotals(list.map((c) => c.merged));
  const undoN = undoCount(totals);
  const undoAll = async () => {
    setUndoing(true);
    try {
      await Promise.allSettled([...pending.current]);
      const all = [...changes.current.values()].reverse();
      let failed = 0;
      for (const c of all) {
        const merged = burstResult(c.first, c.last);
        if (JSON.stringify(merged.before) === JSON.stringify(merged.after)) continue;
        const r = await undo(live.get(c.item.id) ?? c.item, merged);
        if (!r) { failed++; continue; }
        if (c.flip) void status.set({ id: c.item.id, status: c.flip.to }, c.flip.from, { quiet: true });
      }
      changes.current.clear();
      toast(failed
        ? { title: `Undid all but ${failed} title${failed === 1 ? '' : 's'}`, description: 'Those changed somewhere else, or the connection dropped.', variant: 'destructive' }
        : { title: 'Catch up undone', description: `Took back ${doneLine(totals)}` });
      onClose();
    } finally {
      setUndoing(false);
    }
  };

  const primary = React.useRef<HTMLButtonElement>(null);
  // Reaching Done with the keyboard: Enter goes back to Media.
  React.useEffect(() => {
    if (done && window.matchMedia('(pointer: fine)').matches) primary.current?.focus({ preventScroll: true });
  }, [done]);
  const skippedN = [...skipped].filter((id) => !changes.current.has(id)).length;
  const line = item ? cardLine(item) : null;
  const peek = itemAt(index + 1);

  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o && !undoing) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          onKeyDown={onKey}
          // The keys work from the first moment: focus on the primary with a mouse / keyboard; on
          // a touch screen focus stays on the panel (no ring drawn round a button he hasn't touched).
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            const fine = window.matchMedia('(pointer: fine)').matches;
            (fine ? primary.current : (e.currentTarget as HTMLElement | null))?.focus({ preventScroll: true });
          }}
          // A toast's Undo sits outside: tapping it must not close Catch up.
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          className={cn(
            'fixed inset-0 z-50 flex flex-col bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-foreground outline-none',
            'lg:inset-auto lg:left-1/2 lg:top-[10vh] lg:max-h-[80vh] lg:w-[min(880px,calc(100vw-4rem))] lg:-translate-x-1/2 lg:rounded-2xl lg:border lg:border-border lg:bg-card lg:pb-0 lg:pt-0 lg:shadow-3',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 lg:data-[state=open]:zoom-in-[0.98]',
          )}
        >
          {/* Header: close, where he is, how far through */}
          <div className="grid grid-cols-[44px_1fr_44px] items-center px-2 pt-2 lg:px-4 lg:pt-4">
            <DialogPrimitive.Close asChild>
              <Button type="button" variant="ghost" size="icon" aria-label="Close Catch up" className="h-[44px] w-[44px] rounded-full">
                <X className="h-5 w-5" />
              </Button>
            </DialogPrimitive.Close>
            <DialogPrimitive.Title className="text-center text-sm font-semibold tabular-nums">
              {done ? 'Catch up' : `Catch up · ${index + 1} of ${queue.length}`}
            </DialogPrimitive.Title>
            <span aria-hidden="true" />
          </div>
          <DialogPrimitive.Description className="sr-only">
            Log your Up next titles one at a time. Right arrow logs one more, 5 adds five, C sets caught up, down arrow moves on, left arrow goes back.
          </DialogPrimitive.Description>
          <div className="mx-4 mt-2 h-[3px] overflow-hidden rounded-full bg-muted lg:mx-6" role="progressbar" aria-valuemin={0} aria-valuemax={queue.length} aria-valuenow={Math.min(index + 1, queue.length)} aria-label="Titles gone through">
            <div className="h-full rounded-full bg-accent-2 transition-[width] duration-base ease-out" style={{ width: `${queue.length ? (Math.min(index + 1, queue.length) / queue.length) * 100 : 100}%` }} />
          </div>

          {done ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-8 text-center">
                <span className="grid h-[72px] w-[72px] place-items-center rounded-full border-2 border-success bg-secondary">
                  <Check className="h-8 w-8 text-success" aria-hidden="true" />
                </span>
                <h2 className="text-display">{queue.length ? 'Done' : 'All caught up'}</h2>
                <p className="text-base text-foreground">{queue.length ? doneLine(totals) : 'Nothing in Up next has new chapters or episodes.'}</p>
                {skippedN > 0 && <p className="text-sm text-muted-foreground">{skippedN} skipped. {skippedN === 1 ? 'It stays' : 'They stay'} in Up next.</p>}
                {list.length > 0 && (
                  <div className="mt-2 flex" aria-hidden="true">
                    {list.slice(0, 6).map((c, i) => (
                      <span key={c.item.id} className={cn('relative h-[54px] w-[36px] overflow-hidden rounded-sm ring-2 ring-background', i > 0 && '-ml-2')}>
                        <CoverArt src={c.item.cover_image} title={c.item.title} initials={1} letterClassName="text-xs" />
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex flex-col gap-2 px-4 pb-4 lg:mx-auto lg:w-[360px] lg:px-0 lg:pb-8">
                <Button ref={primary} type="button" onClick={onClose} disabled={undoing} className="h-[52px] rounded-xl text-base font-semibold">
                  Back to Media
                </Button>
                {undoN > 0 && (
                  <Button type="button" variant="ghost" onClick={() => void undoAll()} disabled={undoing} className="h-[44px] text-muted-foreground">
                    {undoing ? 'Undoing…' : `Undo all ${undoN.toLocaleString()}`}
                  </Button>
                )}
              </div>
            </div>
          ) : item && (
            <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[300px_1fr] lg:gap-8 lg:p-6">
              {/* The stack: this title over a peek of the next */}
              <div className="flex min-h-0 flex-1 items-center justify-center px-6 pt-4 lg:flex-none lg:p-0">
                <div className="relative aspect-[2/3] h-full max-h-[440px] max-w-[300px] lg:h-auto lg:w-[300px]">
                  {peek && (
                    <span aria-hidden="true" className="absolute inset-0 translate-x-[6%] -translate-y-[2%] scale-[0.96] overflow-hidden rounded-xl opacity-50">
                      <CoverArt src={peek.cover_image} title={peek.title} initials={1} />
                    </span>
                  )}
                  <AnimatePresence initial={false} custom={dir} mode="popLayout">
                    <motion.div
                      key={item.id}
                      custom={dir}
                      variants={{
                        enter: (d: number) => ({ x: d * 120, opacity: 0 }),
                        center: { x: 0, opacity: 1 },
                        exit: (d: number) => ({ x: d * -120, opacity: 0 }),
                      }}
                      initial="enter"
                      animate="center"
                      exit="exit"
                      transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
                      drag="x"
                      dragConstraints={{ left: 0, right: 0 }}
                      dragElastic={0.6}
                      onDragEnd={onDragEnd}
                      className="absolute inset-0 cursor-grab touch-pan-y overflow-hidden rounded-xl shadow-3 active:cursor-grabbing"
                    >
                      <CoverArt src={item.cover_image} title={item.title} initials={2} letterClassName="text-5xl" />
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>

              <div className="flex flex-col lg:min-w-0 lg:justify-start lg:pt-6">
                <div className="px-6 pb-2 pt-5 text-center lg:p-0 lg:text-left">
                  <h2 className="line-clamp-2 text-h1 lg:text-[28px]" aria-live="polite">{item.title}</h2>
                  {line && (
                    <p className="mt-1 text-base text-muted-foreground tabular-nums">
                      {line.main}{line.extra && <> · <span className="font-semibold text-foreground">{line.extra}</span></>}
                    </p>
                  )}
                  {hint && index === 0 && <p className="mt-2 text-caption text-muted-foreground lg:hidden">Swipe left for the next title</p>}
                </div>

                <div className="mt-auto flex flex-col gap-2 px-4 pb-4 pt-4 lg:mt-6 lg:p-0">
                  {actions?.startSeason ? (
                    <Button ref={primary} type="button" onClick={start} className="h-[52px] gap-2 rounded-xl text-base font-semibold">
                      <Play className="h-4 w-4" aria-hidden="true" /> {actions.startSeason.label}
                    </Button>
                  ) : actions?.plus && (
                    <Button ref={primary} type="button" onClick={plus} className="h-[52px] rounded-xl text-base font-semibold tabular-nums">
                      {actions.plus.label}
                    </Button>
                  )}
                  {(five || actions?.caughtUp) && (
                    <div className="flex gap-2">
                      {five && (
                        <Button type="button" variant="outline" onClick={addFive} className={cn('h-[48px] rounded-xl font-semibold', actions?.caughtUp ? 'w-[33%] shrink-0' : 'flex-1')}>
                          +5
                        </Button>
                      )}
                      {actions?.caughtUp && (
                        <Button type="button" variant="outline" onClick={caughtUp} className="h-[48px] flex-1 rounded-xl font-semibold tabular-nums">
                          {actions.caughtUp.label}
                        </Button>
                      )}
                    </div>
                  )}
                  <Button type="button" variant="ghost" onClick={next} className="h-[44px] text-muted-foreground">
                    {logged ? 'Next' : 'Skip'}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* Laptop keys (the phone has swipes and its buttons) */}
          {!done && (
            <div aria-hidden="true" className="hidden items-center justify-center gap-4 border-t border-border px-6 py-3 text-caption text-muted-foreground lg:flex touch:hidden">
              {[['→', '+1'], ['5', '+5'], ['C', 'Caught up'], ['↓', 'Skip'], ['←', 'Back'], ['Esc', 'Exit']].map(([k, what]) => (
                <span key={k} className="flex items-center gap-1.5">
                  <kbd className="min-w-[22px] rounded-sm border border-border bg-background px-1.5 py-0.5 text-center font-medium text-foreground">{k}</kbd>
                  {what}
                </span>
              ))}
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export default CatchUp;
