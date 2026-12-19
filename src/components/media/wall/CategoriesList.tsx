// Media ⋯ → Categories (pick A, rules #10): his own categories in one place, each a
// tap to rename or delete (CategorySheet), plus New category. The built-in ones
// (Manhwa, Anime…) are listed for the counts only: they can't be renamed.
import { ChevronRight, Plus } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import type { CategoryChip } from '@/lib/media-wall';

export interface CategoriesListProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chips: CategoryChip[];
  own: { id: number; name: string }[];
  onEdit: (id: number) => void;
  onNew: () => void;
}

export function CategoriesList({ open, onOpenChange, chips, own, onEdit, onNew }: CategoriesListProps) {
  const count = (name: string) => chips.find((c) => c.name.toLowerCase() === name.toLowerCase())?.count ?? 0;
  const ownSet = new Set(own.map((c) => c.name.toLowerCase()));
  const builtIn = chips.filter((c) => !ownSet.has(c.name.toLowerCase()));
  const go = (f: () => void) => { onOpenChange(false); f(); };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogTitle className="pr-12 text-h2 text-foreground">Categories</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">Your own categories can be renamed or deleted. Titles keep their progress either way.</DialogDescription>
        <div className="flex max-h-[60dvh] flex-col gap-4 overflow-y-auto">
          <section className="flex flex-col gap-1">
            <h3 className="px-3 text-caption text-muted-foreground">Yours</h3>
            {own.length === 0 ? (
              <p className="px-3 text-sm text-muted-foreground">None yet.</p>
            ) : (
              <ul className="flex flex-col">
                {own.map((c) => (
                  <li key={c.id}>
                    <button type="button" onClick={() => go(() => onEdit(c.id))}
                      className="flex min-h-[48px] w-full items-center gap-3 rounded-sm px-3 text-left text-sm font-medium text-foreground hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      <span className="text-caption text-muted-foreground">{count(c.name).toLocaleString()}</span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {builtIn.length > 0 && (
            <section className="flex flex-col gap-1">
              <h3 className="px-3 text-caption text-muted-foreground">Built in</h3>
              <ul className="flex flex-col">
                {builtIn.map((c) => (
                  <li key={c.name} className="flex min-h-[40px] items-center gap-3 px-3 text-sm text-muted-foreground">
                    <span className="min-w-0 flex-1 truncate">{c.name}</span>
                    <span className="text-caption">{c.count.toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <Button type="button" variant="outline" className="h-[44px] w-full" onClick={() => go(onNew)}>
          <Plus className="h-4 w-4" aria-hidden="true" /> New category
        </Button>
      </DialogContent>
    </Dialog>
  );
}
