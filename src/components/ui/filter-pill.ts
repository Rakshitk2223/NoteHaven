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
    // px, not rem (his Text size setting moves rem); 44 on any touch screen.
    'inline-flex h-[40px] shrink-0 items-center gap-[8px] whitespace-nowrap rounded-sm border px-3 text-[14px] font-medium transition-colors md:h-[32px] touch:min-h-[44px] touch:min-w-[44px] justify-center',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    active
      ? 'border-primary bg-primary/15 text-foreground'
      : 'border-border-strong text-muted-foreground hover:bg-secondary hover:text-foreground',
  );
