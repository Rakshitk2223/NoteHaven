import { cn } from '@/lib/utils';

/**
 * The rounded filter/status pill used by Wishlist, Recipes and Bucket List.
 * All three carried a byte-identical local copy of this, so a tweak to one
 * silently drifted from the others.
 */
// The System page's Chip (UI-RULES §8): 40 px tall on a phone, 32 from md up,
// radius-sm, and the one accent marks the selected one. Pair with aria-pressed.
export const filterPill = (active: boolean) =>
  cn(
    'inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border px-3 text-sm font-medium transition-colors md:h-8',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    active
      ? 'border-primary bg-primary/15 text-foreground'
      : 'border-border-strong text-muted-foreground hover:bg-secondary hover:text-foreground',
  );
