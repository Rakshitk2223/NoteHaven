// "New category" (Figma 38:2 / 42:325), plus rename / delete of one of his own.
//
//   Name · Counts by (chapters / season + episode / single) · Look it up as
//   (comics / anime / series and films / novels / nothing, just my list).
//   "Made in" is optional: it's what lets a Donghua category take CN anime, and
//   what the move suggestions read (hard facts only).
//
// Rename moves every title in it (journaled, undoable) before the category is
// renamed; delete only works on an empty one.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { keepOpenOnToast } from './keep-open';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import { cn } from '@/lib/utils';
import { builtinNamed, createCategory, deleteCategory, nameProblem, renameCategory, undoCategoryRename, type MediaCategory } from '@/lib/media-categories';
import { undoBatch } from '@/lib/media-bulk';
import { ToastAction } from '@/components/ui/toast';
import type { TypeFamily, TypeKind } from '@/lib/media-types';
import type { MediaItem } from '@/components/media/types';
import { CATEGORIES_KEY, WALL_KEY } from '@/hooks/media/useWallLibrary';

const KINDS: Array<{ id: TypeKind; label: string; example: string }> = [
  { id: 'chapters', label: 'Chapters', example: 'Ch 31' },
  { id: 'episodes', label: 'Season + episode', example: 'S2 · E14' },
  { id: 'one-shot', label: 'Single', example: 'Done / not' },
];
const FAMILIES: Array<{ id: TypeFamily; label: string; note?: string }> = [
  { id: 'comic', label: 'Comics' },
  { id: 'anime', label: 'Anime' },
  { id: 'screen', label: 'Series and films' },
  { id: 'novel', label: 'Novels', note: 'Planned' },
  { id: 'other', label: 'Nothing, just my list' },
];
const ORIGINS: Array<{ id: string; label: string }> = [
  { id: 'any', label: 'Anywhere' }, { id: 'CN', label: 'China' }, { id: 'JP', label: 'Japan' },
  { id: 'KR', label: 'Korea' }, { id: 'TW', label: 'Taiwan' }, { id: 'US', label: 'USA' },
];

interface CategorySheetProps {
  /** null = new; a category = edit (rename / delete). */
  editing: MediaCategory | null;
  ownNames: string[];
  library: MediaItem[];
  onClose: () => void;
  onCreated?: (name: string) => void;
  /** A rename landed (or its Undo did): a selection on the old name follows. */
  onRenamed?: (from: string, to: string) => void;
  onDeleted?: (name: string) => void;
  /** New category named like a built-in ("Novel"): open that chip instead of an error. */
  onOpenBuiltin?: (name: string) => void;
}

const option = 'flex h-12 w-full items-center gap-3 rounded-xl border px-4 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export function CategorySheet({ editing, ownNames, library, onClose, onCreated, onRenamed, onDeleted, onOpenBuiltin }: CategorySheetProps) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState(editing?.name ?? '');
  const [kind, setKind] = useState<TypeKind>(editing?.kind ?? 'chapters');
  const [family, setFamily] = useState<TypeFamily>(editing?.family ?? 'comic');
  const [origin, setOrigin] = useState<string>(editing?.origin?.[0] ?? 'any');
  const [busy, setBusy] = useState(false);
  const inIt = editing ? library.filter((i) => i.type.trim().toLowerCase() === editing.name.toLowerCase()) : [];
  // A new one named like a built-in already exists: the button opens it (only a rename onto one is refused).
  const builtin = !editing && onOpenBuiltin ? builtinNamed(name) : null;
  const problem = name.trim() && !builtin ? nameProblem(name, ownNames, editing?.name) : null;
  const openBuiltin = () => { if (builtin) { onOpenBuiltin?.(builtin); onClose(); } };

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: CATEGORIES_KEY });
    void qc.invalidateQueries({ queryKey: WALL_KEY });
    void qc.invalidateQueries({ queryKey: ['mediaBulkLatest'] });
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (!editing) {
        const r = await createCategory({ name, kind, family, origin: origin === 'any' ? null : [origin], tone: null }, ownNames);
        if (r.ok === false) { toast({ title: 'Couldn’t create it', description: r.message, variant: 'destructive' }); return; }
        refresh();
        toast({ title: `${r.category.name} created`, description: 'Pick it when you add a title, or move titles into it.' });
        onCreated?.(r.category.name);
        onClose();
      } else {
        const r = await renameCategory(editing, name, inIt, ownNames);
        if (r.ok === false) { toast({ title: 'Couldn’t rename it', description: r.message, variant: 'destructive' }); return; }
        refresh();
        const from = editing.name, to = name.trim();
        onRenamed?.(from, to);
        const batchId = r.moved.batchId;
        toast({
          title: `Renamed to ${name.trim()}`,
          description: r.moved.moved ? `${r.moved.moved} title${r.moved.moved === 1 ? '' : 's'} moved with it.` : undefined,
          action: batchId ? (
            <ToastAction altText="Undo" onClick={() => {
              void (async () => {
                if (r.moved.moved) await undoBatch(batchId).catch(() => null);
                if (await undoCategoryRename(batchId)) onRenamed?.(to, from);
                refresh();
              })();
            }}>Undo</ToastAction>
          ) : undefined,
        });
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!editing || busy) return;
    setBusy(true);
    try {
      const r = await deleteCategory(editing, inIt.length);
      if (r.ok === false) { toast({ title: 'Couldn’t delete it', description: r.message, variant: 'destructive' }); return; }
      refresh();
      onDeleted?.(editing.name);
      toast({ title: `${editing.name} deleted` });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent {...keepOpenOnToast}>
        <DialogTitle className="pr-12 text-xl font-bold text-foreground">{editing ? `Edit ${editing.name}` : 'New category'}</DialogTitle>
        <DialogDescription className="sr-only">Name it, say how it counts, and where its details come from.</DialogDescription>
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (builtin) openBuiltin(); else if (!problem && name.trim()) void save(); }}>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cat-name" className="text-xs font-semibold text-muted-foreground">Name</Label>
            <Input id="cat-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={40}
              className="h-12 rounded-xl border-primary/60 text-base" aria-invalid={!!problem} />
            {problem && <p className="text-xs text-destructive">{problem}</p>}
            {builtin && <p className="text-xs text-muted-foreground">{builtin} is already a category. Open it to add titles.</p>}
          </div>

          {builtin ? null : !editing ? (
            <>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1.5 text-xs font-semibold text-muted-foreground">Counts by</legend>
                {KINDS.map((k) => (
                  <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} onClick={() => setKind(k.id)}
                    className={cn(option, kind === k.id ? 'border-primary/60 bg-primary/15 font-semibold text-foreground' : 'border-border bg-card text-foreground')}>
                    <Dot on={kind === k.id} /> {k.label}
                    <span className="ml-auto rounded-md bg-secondary px-2 py-0.5 text-xs font-semibold text-foreground">{k.example}</span>
                  </button>
                ))}
              </fieldset>
              <fieldset className="flex flex-col gap-1">
                <legend className="mb-1.5 text-xs font-semibold text-muted-foreground">Look it up as</legend>
                {FAMILIES.map((f) => (
                  <button key={f.id} type="button" role="radio" aria-checked={family === f.id} onClick={() => setFamily(f.id)}
                    className={cn(option, 'h-11', family === f.id ? 'border-primary/60 bg-primary/15 font-semibold text-foreground' : 'border-transparent text-foreground')}>
                    <Dot on={family === f.id} /> {f.label}
                    {f.note && <span className="ml-auto rounded-full border border-warning/60 bg-warning/10 px-2 py-0.5 text-xs font-semibold text-warning">{f.note}</span>}
                  </button>
                ))}
              </fieldset>
              {family !== 'other' && (
                <div className="flex items-center justify-between gap-3">
                  <Label className="text-xs font-semibold text-muted-foreground">Made in <span className="font-normal">(optional)</span></Label>
                  <Select value={origin} onValueChange={setOrigin}>
                    <SelectTrigger aria-label="Made in" className="h-11 w-40 rounded-xl"><SelectValue /></SelectTrigger>
                    <SelectContent>{ORIGINS.map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {inIt.length ? (inIt.length === 1 ? '1 title moves with the new name (undoable).' : `${inIt.length} titles move with the new name (undoable).`) : 'No titles in it yet.'}
            </p>
          )}

          <div className="flex gap-2">
            {editing && (
              <Button type="button" variant="outline" className="h-12 border-destructive/50 text-destructive" disabled={busy || inIt.length > 0} onClick={() => void remove()}
                title={inIt.length ? 'Move its titles first' : undefined}>
                <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete
              </Button>
            )}
            <Button type="submit" className="h-12 flex-1 text-base" disabled={busy || !!problem || !name.trim()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : editing ? 'Save name' : builtin ? `Open ${builtin}` : <><Plus className="h-4 w-4" aria-hidden="true" /> Create category</>}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Dot({ on }: { on: boolean }) {
  return (
    <span aria-hidden="true" className={cn('grid h-5 w-5 shrink-0 place-items-center rounded-full border-2', on ? 'border-primary bg-primary' : 'border-border-strong')}>
      {on && <span className="h-2 w-2 rounded-full bg-primary-foreground" />}
    </span>
  );
}
