import { useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ArrowUpDown, Database, MoreHorizontal, Search, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { filterPill } from '@/components/ui/filter-pill';
import { cn } from '@/lib/utils';
import { gridImageUrl } from '@/lib/grid-image';

/*
 * The one list-page pattern (UI-RULES §8–§10) shared by Work, Wishlist, Recipes and
 * Bucket List: a toolbar (search first, then pills, then sort), rows for records
 * without a picture, picture cards for records with one, a ⋯ menu per record with
 * Delete last, and the same loading / no-match / error / setup states.
 */

// --- Toolbar -------------------------------------------------------------------------

export interface ListSort<K extends string = string> {
  value: K;
  onChange: (value: K) => void;
  options: { value: K; label: string }[];
}

/**
 * Search first, then filter pills (sideways-scrolling on a phone), then filters and sort.
 * From md it is one wrapping row; a wrapped row starts at the left (no hole under the
 * search). On a phone the sort leaves the toolbar for a ⋯ at the end of the pills
 * (UI-RULES §8); from md it is a Select after the other controls.
 */
export function ListToolbar<K extends string = string>({ search, onSearch, searchLabel, pills, pillsLabel, trailing, sort }: {
  search: string;
  onSearch: (q: string) => void;
  /** Names what it searches: "Search projects and people". */
  searchLabel: string;
  pills?: ReactNode;
  pillsLabel?: string;
  /** Extra filters (category, month): full width on a phone. */
  trailing?: ReactNode;
  sort?: ListSort<K>;
}) {
  const sortLabel = sort?.options.find((o) => o.value === sort.value)?.label;
  const phoneSort = sort && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="shrink-0 md:hidden" aria-label={`Sort: ${sortLabel ?? ''}`}>
          <ArrowUpDown className="h-4 w-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Sort</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={sort.value} onValueChange={(v) => sort.onChange(v as K)}>
          {sort.options.map((o) => <DropdownMenuRadioItem key={o.value} value={o.value}>{o.label}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
      <div className="relative w-full md:w-auto md:min-w-[240px] md:max-w-sm md:flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          type="search"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder={`${searchLabel}…`}
          aria-label={searchLabel}
          className="pl-9"
        />
      </div>
      {(pills || phoneSort) && (
        <div className="flex items-center gap-2">
          {pills && (
            <div
              role="group"
              aria-label={pillsLabel}
              className="-ml-4 flex min-w-0 flex-1 gap-2 overflow-x-auto pl-4 md:ml-0 md:flex-wrap md:overflow-visible md:pl-0"
            >
              {pills}
            </div>
          )}
          {phoneSort}
        </div>
      )}
      {(trailing || sort) && (
        <div className="flex flex-wrap items-center gap-2">
          {trailing}
          {sort && (
            <Select value={sort.value} onValueChange={(v) => sort.onChange(v as K)}>
              <SelectTrigger className="hidden w-44 md:flex" aria-label="Sort"><SelectValue /></SelectTrigger>
              <SelectContent>
                {sort.options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </div>
      )}
    </div>
  );
}

/** A filter pill that says when it's on (aria-pressed), with an optional count. */
export function Pill({ active, onClick, count, icon: Icon, children }: {
  active: boolean;
  onClick: () => void;
  count?: number;
  icon?: LucideIcon;
  children: ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className={filterPill(active)}>
      {Icon && <Icon className="h-4 w-4" aria-hidden />}
      {children}
      {count !== undefined && <span className="text-caption tabular-nums text-muted-foreground">{count}</span>}
    </button>
  );
}

// --- States --------------------------------------------------------------------------

/** First-load skeleton in the page's real shape: rows for lists, tiles for picture grids. */
export function ListSkeleton({ variant, count = 6 }: { variant: 'rows' | 'cards'; count?: number }) {
  if (variant === 'cards') {
    return (
      <PictureGrid>
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className="overflow-hidden rounded-md border border-border bg-card">
            <Skeleton className="aspect-[4/3] rounded-none" />
            <div className="space-y-2 p-3">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          </div>
        ))}
      </PictureGrid>
    );
  }
  return (
    <div className="divide-y divide-border rounded-md border border-border bg-card" aria-hidden>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="space-y-2 px-4 py-4">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-3 w-1/3" />
        </div>
      ))}
    </div>
  );
}

/** Filtering to nothing: "No <things> match" and one Clear filters that clears everything. */
export function NoMatches({ noun, onClear, children }: { noun: string; onClear?: () => void; children?: ReactNode }) {
  return (
    <div className="rounded-md border border-dashed border-border px-6 py-12 text-center">
      <p className="text-sm text-muted-foreground">{children ?? `No ${noun} match.`}</p>
      {onClear && <Button variant="outline" className="mt-4" onClick={onClear}>Clear filters</Button>}
    </div>
  );
}

/** A page that failed to load: what failed, and Retry. */
export function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center rounded-md border border-border bg-card px-6 py-12 text-center">
      <TriangleAlert className="h-6 w-6 text-destructive" aria-hidden />
      <p className="mt-3 text-sm text-foreground">Couldn't load {what}.</p>
      <p className="mt-1 text-caption text-muted-foreground">Check your connection, then try again.</p>
      <Button variant="outline" className="mt-4" onClick={onRetry}>Retry</Button>
    </div>
  );
}

/** A feature whose tables haven't been created yet (Work, Wishlist). */
export function SetupNeeded({ what, migration, onRetry }: { what: string; migration: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon={Database}
      title={`${what} isn't set up yet`}
      description={`Run supabase/migrations/${migration} in the Supabase SQL editor, then retry.`}
      action={<Button variant="outline" onClick={onRetry}>Retry</Button>}
      className="rounded-md border border-dashed border-border"
    />
  );
}

// --- Record actions ------------------------------------------------------------------

export interface MenuAction {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  /** Delete: always last, in destructive text, after a separator. */
  destructive?: boolean;
}

/** The one ⋯ menu for a record (UI-RULES §10). */
export function RowMenu({ name, actions, className }: { name: string; actions: MenuAction[]; className?: string }) {
  const normal = actions.filter((a) => !a.destructive);
  const danger = actions.filter((a) => a.destructive);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className={cn('shrink-0', className)} aria-label={`More actions for ${name}`}>
          <MoreHorizontal className="h-4 w-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {normal.map((a) => (
          <DropdownMenuItem key={a.label} onSelect={a.onSelect}>
            <a.icon className="h-4 w-4" aria-hidden /> {a.label}
          </DropdownMenuItem>
        ))}
        {normal.length > 0 && danger.length > 0 && <DropdownMenuSeparator />}
        {danger.map((a) => (
          <DropdownMenuItem key={a.label} onSelect={a.onSelect} className="text-destructive focus:text-destructive">
            <a.icon className="h-4 w-4" aria-hidden /> {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// --- Rows (records without a picture) -------------------------------------------------

export function ListRows({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul aria-label={label} className="divide-y divide-border overflow-hidden rounded-md border border-border bg-card">
      {children}
    </ul>
  );
}

/** Tap the row to open it; `aside` sits right inside the tap area, `actions` after it. */
export function ListRow({ onOpen, title, meta, leading, aside, actions, muted }: {
  onOpen: () => void;
  title: ReactNode;
  meta?: ReactNode;
  leading?: ReactNode;
  aside?: ReactNode;
  actions?: ReactNode;
  /** Done / archived records read quieter. */
  muted?: boolean;
}) {
  return (
    <li className="flex items-center gap-2 pl-4 pr-2 transition-colors hover:bg-secondary/60 md:pr-4">
      {leading}
      <button
        type="button"
        onClick={onOpen}
        className="flex min-h-[56px] min-w-0 flex-1 items-center gap-3 rounded-sm py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-sm font-medium', muted ? 'text-muted-foreground' : 'text-foreground')}>{title}</span>
          {meta && <span className="mt-1 block truncate text-caption text-muted-foreground">{meta}</span>}
        </span>
        {aside && <span className="shrink-0 text-right">{aside}</span>}
      </button>
      {actions}
    </li>
  );
}

// --- Picture cards (records with a picture) -------------------------------------------

export function PictureGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">{children}</div>;
}

/**
 * A card for a record with a picture. The title is the one open button, stretched over
 * the whole card; the corner action and the menu sit above it, so all three stay real
 * buttons (keyboard reachable, never hover-only).
 */
export function PictureCard({ image, fallbackIcon: Fallback, title, onOpen, corner, menu, children }: {
  image?: string | null;
  fallbackIcon: LucideIcon;
  title: string;
  onOpen: () => void;
  /** The one quick action (favourite, mark lived), over the picture's top-right corner. */
  corner?: ReactNode;
  menu?: ReactNode;
  /** Meta lines under the title. */
  children?: ReactNode;
}) {
  // A grid-sized picture first (lib/grid-image), then the original if that fails. Hot-linked
  // pictures die (or the office proxy blocks them): after both, the icon tile.
  const thumb = gridImageUrl(image);
  // Failures count per picture, so a new picture (a photo attached after save) starts over.
  const [failures, setFailures] = useState<{ of: string | null | undefined; n: number }>({ of: image, n: 0 });
  const tries = failures.of === image ? failures.n : 0;
  const src = tries === 0 ? thumb : tries === 1 && image !== thumb ? image : null;
  return (
    <article className="relative flex flex-col overflow-hidden rounded-md border border-border bg-card transition-colors hover:border-border-strong">
      <div className="relative aspect-[4/3] bg-secondary">
        {src ? (
          <img key={src} src={src} alt="" loading="lazy" decoding="async" onError={() => setFailures({ of: image, n: tries + 1 })} className="h-full w-full object-cover" />
        ) : (
          <div className="grid h-full w-full place-items-center text-muted-foreground">
            <Fallback className="h-8 w-8" aria-hidden />
          </div>
        )}
        {corner && <div className="absolute right-2 top-2 z-10">{corner}</div>}
      </div>
      <div className="flex flex-1 items-start gap-1 p-3 pr-1">
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="text-sm font-semibold leading-snug">
            <button
              type="button"
              onClick={onOpen}
              className="line-clamp-2 text-left after:absolute after:inset-0 after:rounded-md after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
            >
              {title}
            </button>
          </h3>
          {children}
        </div>
        {menu && <div className="relative z-10 -mt-2">{menu}</div>}
      </div>
    </article>
  );
}

/** The corner quick action on a picture card: a scrim button that says when it's on. */
export function CornerToggle({ pressed, onClick, label, children }: {
  pressed: boolean;
  onClick: () => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      aria-label={label}
      className="grid h-[40px] w-[40px] place-items-center rounded-sm bg-background/70 text-foreground backdrop-blur transition-colors hover:bg-background/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch:h-[44px] touch:w-[44px]"
    >
      {children}
    </button>
  );
}
