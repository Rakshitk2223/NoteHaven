import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Check, ChevronLeft, ChevronRight, ChevronUp, Sun, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * Cook mode: full screen, one step at a time in big type, for a phone or iPad propped on the counter.
 * Swipe, tap Back / Next, or use ← →. The ingredient ticks are the detail sheet's own set (passed in),
 * so leaving with Esc or × keeps them. The screen is kept awake while it is open, where the browser
 * allows it. Writes nothing.
 */
interface CookModeProps {
  open: boolean;
  /** Changes when a different recipe is opened: the step goes back to 1. */
  recipeKey: number | null;
  title: string;
  steps: string[];
  ingredients: string[];
  checked: Set<number>;
  onToggle: (i: number) => void;
  onExit: () => void;
}

/** Keeps the screen on while `active`: re-asked for when the page is shown again (the browser drops it on hide). */
function useWakeLock(active: boolean): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!active || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const acquire = async () => {
      try {
        const next = await navigator.wakeLock.request('screen');
        if (stopped) { void next.release().catch(() => {}); return; }
        lock = next;
        setHeld(true);
        next.addEventListener('release', () => { if (lock === next) setHeld(false); });
      } catch {
        // Refused (battery saver, not visible, no permission): cook mode works the same without it.
        setHeld(false);
      }
    };
    const onVisible = () => { if (document.visibilityState === 'visible' && (!lock || lock.released)) void acquire(); };
    void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisible);
      if (lock && !lock.released) void lock.release().catch(() => {});
      lock = null;
      setHeld(false);
    };
  }, [active]);
  return held;
}

const SWIPE_MIN = 60;

export function CookMode({ open, recipeKey, title, steps, ingredients, checked, onToggle, onExit }: CookModeProps) {
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const [listOpen, setListOpen] = useState(false);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const awake = useWakeLock(open);

  // A different recipe starts at step 1; the same one reopened keeps its place (an Esc by mistake costs nothing).
  useEffect(() => { setStep(0); setListOpen(false); }, [recipeKey]);
  useEffect(() => { if (step > 0 && step >= steps.length) setStep(Math.max(0, steps.length - 1)); }, [steps.length, step]);

  const total = steps.length;
  const last = step >= total - 1;
  const go = (to: number) => {
    if (to < 0 || to >= total) return;
    setDir(to > step ? 1 : -1);
    setStep(to);
  };
  const next = () => { if (last) onExit(); else go(step + 1); };
  const back = () => go(step - 1);

  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(step + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); back(); }
  };

  const onPointerDown = (e: PointerEvent) => {
    swipe.current = e.pointerType === 'mouse' ? null : { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0) go(step + 1); else back();
  };

  const ready = ingredients.filter((_, i) => checked.has(i)).length;
  const hasIngredients = ingredients.length > 0;

  const list = (
    <ul className="space-y-1">
      {ingredients.map((ing, i) => (
        <li key={i}>
          <button
            type="button"
            role="checkbox"
            aria-checked={checked.has(i)}
            onClick={() => onToggle(i)}
            className="flex min-h-[44px] w-full items-center gap-3 rounded-sm px-2 text-left text-[15px] transition-colors hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className={cn('grid h-[20px] w-[20px] shrink-0 place-items-center rounded-[4px] border', checked.has(i) ? 'border-primary bg-primary text-primary-foreground' : 'border-border-strong')}>
              {checked.has(i) && <Check className="h-3 w-3" strokeWidth={3} aria-hidden />}
            </span>
            <span className={cn(checked.has(i) && 'text-muted-foreground line-through')}>{ing}</span>
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => { if (!o) onExit(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          onKeyDown={onKey}
          // Focus the surface, not a button: the arrows work at once and no ring is drawn on a touch screen.
          onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true }); }}
          className={cn(
            'fixed inset-0 z-50 flex bg-background text-foreground outline-none',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0',
          )}
        >
          {/* The step column */}
          <div className="flex min-w-0 flex-1 flex-col px-5 pb-[max(env(safe-area-inset-bottom),1.25rem)] pt-[max(env(safe-area-inset-top),0.75rem)] md:px-10 md:pb-8 md:pt-6">
            <div className="flex items-center gap-2">
              <DialogPrimitive.Close asChild>
                <Button type="button" variant="ghost" size="icon" aria-label="Leave cook mode" className="-ml-2 h-[44px] w-[44px] shrink-0 rounded-full">
                  <X className="h-5 w-5" />
                </Button>
              </DialogPrimitive.Close>
              <div className="min-w-0 flex-1">
                <DialogPrimitive.Title className="truncate text-[15px] font-semibold">{title}</DialogPrimitive.Title>
                <p className="text-[13px] tabular-nums text-muted-foreground">Step {Math.min(step + 1, total)} of {total}</p>
              </div>
              {awake && (
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-caption text-muted-foreground">
                  <Sun className="h-3.5 w-3.5" aria-hidden />Screen stays on
                </span>
              )}
            </div>
            <DialogPrimitive.Description className="sr-only">
              One step at a time. Swipe, use Back and Next, or the left and right arrow keys.
            </DialogPrimitive.Description>

            <div className="mt-4 flex gap-1" role="progressbar" aria-label="Steps done" aria-valuemin={1} aria-valuemax={total} aria-valuenow={step + 1}>
              {steps.map((_, i) => (
                <span key={i} className={cn('h-[3px] flex-1 rounded-full transition-colors duration-base', i <= step ? 'bg-accent-2' : 'bg-secondary')} />
              ))}
            </div>

            {/* The step: swipe anywhere here. pan-y keeps vertical scrolling for a long step. */}
            <div
              className="flex min-h-0 flex-1 touch-pan-y select-none flex-col justify-center overflow-y-auto py-6"
              onPointerDown={onPointerDown}
              onPointerUp={onPointerUp}
              onPointerCancel={() => { swipe.current = null; }}
            >
              <p
                key={step}
                aria-live="polite"
                className={cn(
                  'max-w-[34ch] text-[26px] font-medium leading-[1.3] tracking-[-0.01em] md:text-[34px]',
                  'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-base',
                  dir === 1 ? 'motion-safe:slide-in-from-right-4' : 'motion-safe:slide-in-from-left-4',
                )}
              >
                {steps[step]}
              </p>
              <p className="mt-5 truncate text-[14px] text-muted-foreground">
                {last ? 'Last step' : `Next: ${steps[step + 1]}`}
              </p>
            </div>

            {/* Phone and iPad portrait: the ingredients pull up above the buttons. */}
            {hasIngredients && (
              <div className="mb-3 rounded-md bg-card lg:hidden">
                <button
                  type="button"
                  aria-expanded={listOpen}
                  aria-controls="cook-ingredients-pull"
                  onClick={() => setListOpen((o) => !o)}
                  className="flex min-h-[48px] w-full items-center gap-2 rounded-md px-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="text-[15px] font-medium">Ingredients</span>
                  <span className="text-[13px] tabular-nums text-muted-foreground">{ready} of {ingredients.length} ready</span>
                  <ChevronUp className={cn('ml-auto h-4 w-4 text-muted-foreground transition-transform duration-base', !listOpen && 'rotate-180')} aria-hidden />
                </button>
                {listOpen && (
                  <div id="cook-ingredients-pull" className="max-h-[45dvh] overflow-y-auto px-2 pb-2">
                    {list}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-[2fr_3fr] gap-3">
              <Button type="button" variant="outline" onClick={back} disabled={step === 0} className="h-[52px] text-[15px]">
                <ChevronLeft aria-hidden />Back
              </Button>
              <Button type="button" onClick={next} className="h-[52px] text-[15px]">
                {last ? <>Done<Check aria-hidden /></> : <>Next step<ChevronRight aria-hidden /></>}
              </Button>
            </div>
            <p className="mt-3 hidden text-center text-label text-muted-foreground touch:block">Swipe left or right to change step</p>
          </div>

          {/* iPad landscape and laptop: the checklist sits beside the step. */}
          {hasIngredients && (
            <aside aria-labelledby="cook-ingredients" className="hidden w-[360px] shrink-0 flex-col border-l border-border bg-card lg:flex">
              <div className="flex items-baseline justify-between px-6 pb-2 pt-6">
                <h2 id="cook-ingredients" className="text-[15px] font-semibold">Ingredients</h2>
                <span className="text-[13px] tabular-nums text-muted-foreground">{ready} of {ingredients.length} ready</span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">{list}</div>
            </aside>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
