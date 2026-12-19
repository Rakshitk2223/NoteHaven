import { Check, Filter } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TagBadge } from './TagBadge';
import type { Tag } from '@/lib/tags';
import { cn } from '@/lib/utils';

interface TagFilterProps {
  availableTags: Tag[];
  selectedTags: string[];
  onChange: (tags: string[]) => void;
  className?: string;
  /** 'end' opens the panel leftwards, for a filter at the right of a toolbar. */
  align?: 'start' | 'end';
  buttonClassName?: string;
}

/**
 * Filter by tags. A Radix popover (Esc, outside click and focus return come with it),
 * an outline trigger that stays outline when a tag is picked (one primary per screen),
 * and every tag a pressed/unpressed toggle with a 44 px target on touch.
 */
export function TagFilter({
  availableTags,
  selectedTags,
  onChange,
  className,
  align = 'start',
  buttonClassName,
}: TagFilterProps) {
  const toggleTag = (tagName: string) => {
    onChange(selectedTags.includes(tagName)
      ? selectedTags.filter((t) => t !== tagName)
      : [...selectedTags, tagName]);
  };

  if (availableTags.length === 0) return null;

  const sorted = [...availableTags].sort((a, b) => b.usage_count - a.usage_count);

  return (
    <div className={cn('relative', className)}>
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className={cn('gap-2', buttonClassName)}>
            <Filter className="h-4 w-4" aria-hidden />
            Filter
            {selectedTags.length > 0 && (
              <span className="rounded-sm bg-primary/15 px-1.5 text-caption tabular-nums text-foreground">
                {selectedTags.length}
              </span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent align={align} className="w-72 p-0">
          <div className="flex items-center justify-between border-b border-border px-4 py-2">
            <p className="text-label text-foreground">Filter by tags</p>
            {selectedTags.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => onChange([])}>Clear</Button>
            )}
          </div>
          <ul className="max-h-72 overflow-y-auto p-2" aria-label="Tags">
            {sorted.map((tag) => {
              const on = selectedTags.includes(tag.name);
              return (
                <li key={tag.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleTag(tag.name)}
                    className="flex min-h-[40px] w-full items-center gap-2 rounded-sm px-2 text-left transition-colors hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch:min-h-[44px]"
                  >
                    <TagBadge tag={tag} size="sm" clickable={false} />
                    <span className="ml-auto text-caption tabular-nums text-muted-foreground">{tag.usage_count}</span>
                    <Check className={cn('h-4 w-4 shrink-0 text-foreground', !on && 'invisible')} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </PopoverContent>
      </Popover>

      {/* The picked tags stay visible (and removable) beside the closed filter. */}
      {selectedTags.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {selectedTags.map((tagName) => {
            const tag = availableTags.find((t) => t.name === tagName);
            if (!tag) return null;
            return (
              <TagBadge key={tag.id} tag={tag} size="sm" clickable={false} onRemove={() => toggleTag(tagName)} />
            );
          })}
        </div>
      )}
    </div>
  );
}
