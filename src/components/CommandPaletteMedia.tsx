// The ⌘K palette's Media rows: his titles from the wall's cached list, each with a +1.
// Loaded lazily (the palette is always mounted; the Media write path stays off cold load).

import * as React from "react";
import { CommandGroup, CommandItem } from "@/components/ui/command";
import { CoverArt } from "@/components/media/CoverArt";
import { behindCount } from "@/components/media/progress-view";
import { isShelved, progressFieldOf, type MediaItem } from "@/components/media/types";
import { positionText } from "@/components/media/wall/wall-view";
import { useQuickLog } from "@/hooks/media/useQuickLog";
import { CATEGORIES_KEY } from "@/hooks/media/useWallLibrary";
import { toTypeDefs, type MediaCategory } from "@/lib/media-categories";
import { setCustomTypes } from "@/lib/media-types";
import { useQueryClient } from "@tanstack/react-query";

// His own categories (Manhwa, Donghua…) count chapters or episodes only once they're in the
// type registry. The wall registers them; ⌘K does too, from the same cached list, so a +1
// works before Media has opened this visit.
let registered: MediaCategory[] | undefined;
function registerCategories(cats: MediaCategory[] | undefined) {
  if (!cats || cats === registered) return;
  registered = cats;
  setCustomTypes(toTypeDefs(cats));
}

/** "Reading · Ch 134 · 148 new" (pure). */
function statusLine(item: MediaItem): string {
  const field = progressFieldOf(item);
  const pos = field ? positionText(field, {
    current_season: item.current_season ?? null, current_episode: item.current_episode ?? null, current_chapter: item.current_chapter ?? null,
  }, false, item.status) : null;
  const behind = field && !isShelved(item.status) ? behindCount(item, null) : null;
  return [item.status, pos && pos !== "Nothing logged" ? pos : null, behind && behind > 0 ? `${behind} new` : null]
    .filter(Boolean).join(" · ");
}

export interface PaletteMediaRowsProps {
  rows: MediaItem[];
  onOpen: (id: number) => void;
  /** Hands the palette its ⌘↵ action: +1 on a title by id (false when it has nothing to count). */
  register: (step: ((id: number) => boolean) | null) => void;
  /** "⌘" on Apple devices, "Ctrl" elsewhere: the hint on the selected row. */
  modKey: string;
}

export default function PaletteMediaRows({ rows, onOpen, register, modKey }: PaletteMediaRowsProps) {
  const { step } = useQuickLog();
  registerCategories(useQueryClient().getQueryData<MediaCategory[]>(CATEGORIES_KEY));
  const byId = React.useRef(new Map<number, MediaItem>());
  byId.current = new Map(rows.map((r) => [r.id, r]));

  React.useEffect(() => {
    register((id) => {
      const item = byId.current.get(id);
      if (!item || !progressFieldOf(item)) return false;
      step(item, 1);
      return true;
    });
    return () => register(null);
  }, [register, step]);

  if (!rows.length) return null;
  return (
    <CommandGroup heading="Media">
      {rows.map((item) => {
        const loggable = !!progressFieldOf(item);
        return (
          <CommandItem key={item.id} value={`m${item.id}`} onSelect={() => onOpen(item.id)} className="group gap-3 !py-1.5">
            <span className="relative h-10 w-7 shrink-0 overflow-hidden rounded-sm">
              <CoverArt src={item.cover_image} title={item.title} initials={1} letterClassName="text-xs" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{item.title}</span>
              <span className="block truncate text-xs text-muted-foreground">{statusLine(item)}</span>
            </span>
            {loggable && (
              <>
                <kbd className="hidden shrink-0 text-xs text-muted-foreground sm:group-data-[selected=true]:inline">{modKey}↵</kbd>
                <button
                  type="button"
                  aria-label={`Log one more for ${item.title}`}
                  // Keep focus in the search box, and don't open the title.
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={(e) => { e.stopPropagation(); step(item, 1); }}
                  className="inline-flex h-[28px] min-w-[36px] shrink-0 items-center justify-center rounded-md border border-border bg-background px-2 text-xs font-semibold text-foreground transition-colors duration-fast hover:bg-secondary active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch:h-[44px] touch:min-w-[44px]"
                >
                  +1
                </button>
              </>
            )}
          </CommandItem>
        );
      })}
    </CommandGroup>
  );
}
