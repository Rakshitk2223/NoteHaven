import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Merge, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/components/ui/use-toast';
import { TagBadge } from '@/components/TagBadge';
import { holdReload } from '@/lib/app-update';
import { checkTagName, deleteUnusedTag, mergeTags, renameTag, restoreTag, tagLinks } from '@/lib/tag-cleanup';
import { mergeQuestion } from '@/lib/tag-merge';
import type { Tag } from '@/lib/tags';

const tagPath = (name: string) => `/tags/${encodeURIComponent(name)}`;
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');

/**
 * The ⋯ on a tag's page: Rename (Undo), Merge into another tag (a confirm with the counts:
 * a merge can't be undone in one tap), and Delete while nothing carries it (Undo).
 * Every write refreshes every cached list, since tags show on notes, tasks, media, the library and work.
 */
export function TagCleanup({ tag, allTags, used }: { tag: Tag; allTags: Tag[]; used: boolean }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [mode, setMode] = useState<'rename' | 'merge' | null>(null);
  const refreshAll = () => qc.invalidateQueries();

  const remove = async () => {
    try {
      const kept = await deleteUnusedTag(tag);
      await refreshAll();
      navigate('/tags', { replace: true });
      toast({
        title: `Deleted “${tag.name}”`,
        action: (
          <ToastAction altText="Undo delete" onClick={() => {
            void restoreTag(kept).then(() => refreshAll()).catch((e) => toast({ title: 'Couldn’t bring it back', description: errorText(e), variant: 'destructive' }));
          }}>Undo</ToastAction>
        ),
      });
    } catch (e) {
      toast({ title: 'Couldn’t delete the tag', description: errorText(e), variant: 'destructive' });
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={`More for ${tag.name}`}><MoreHorizontal className="h-5 w-5" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={() => setMode('rename')}><Pencil className="h-4 w-4" /> Rename</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setMode('merge')} disabled={allTags.length < 2}><Merge className="h-4 w-4" /> Merge into…</DropdownMenuItem>
          {!used && (
            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void remove()}>
              <Trash2 className="h-4 w-4" /> Delete tag
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {mode === 'rename' && (
        <RenameDialog tag={tag} allTags={allTags} onClose={() => setMode(null)} onDone={async (name) => {
          const before = tag.name;
          await refreshAll();
          navigate(tagPath(name), { replace: true });
          toast({
            title: `Renamed to “${name}”`,
            action: (
              <ToastAction altText="Undo rename" onClick={() => {
                void renameTag(tag.id, before)
                  .then(() => refreshAll())
                  .then(() => navigate(tagPath(before), { replace: true }))
                  .catch((e) => toast({ title: 'Couldn’t undo the rename', description: errorText(e), variant: 'destructive' }));
              }}>Undo</ToastAction>
            ),
          });
        }} />
      )}
      {mode === 'merge' && (
        <MergeDialog tag={tag} allTags={allTags} onClose={() => setMode(null)} onDone={async (into) => {
          await refreshAll();
          navigate(tagPath(into.name), { replace: true });
          toast({ title: `Merged “${tag.name}” into “${into.name}”` });
        }} />
      )}
    </>
  );
}

function RenameDialog({ tag, allTags, onClose, onDone }: { tag: Tag; allTags: Tag[]; onClose: () => void; onDone: (name: string) => Promise<void> }) {
  const [name, setName] = useState(tag.name);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = checkTagName(name, allTags, tag.id);
    if ('error' in check) { setError(check.error); return; }
    if (check.ok === tag.name) { onClose(); return; }
    setSaving(true);
    try {
      await renameTag(tag.id, check.ok);
      onClose();
      await onDone(check.ok);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={save} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Rename tag</DialogTitle>
            <DialogDescription>Everything tagged “{tag.name}” keeps the tag under its new name.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="tag-rename">Name</Label>
            <Input id="tag-rename" value={name} maxLength={30} autoComplete="off"
              onChange={(e) => { setName(e.target.value); setError(null); }}
              aria-invalid={error ? true : undefined} aria-describedby="tag-rename-help" />
            <p id="tag-rename-help" className={error ? 'text-caption text-destructive' : 'text-caption text-muted-foreground'}>
              {error ?? 'Letters, numbers, spaces and hyphens. Saved in lowercase.'}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={saving || !name.trim()}>{saving ? 'Saving…' : 'Rename'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MergeDialog({ tag, allTags, onClose, onDone }: { tag: Tag; allTags: Tag[]; onClose: () => void; onDone: (into: Tag) => Promise<void> }) {
  const { toast } = useToast();
  const targets = allTags.filter((t) => t.id !== tag.id).sort((a, b) => a.name.localeCompare(b.name));
  const [intoId, setIntoId] = useState<string>('');
  const [merging, setMerging] = useState(false);
  const links = useQuery({ queryKey: ['tags', 'links', tag.id], queryFn: () => tagLinks(tag.id), staleTime: 0 });
  const into = targets.find((t) => String(t.id) === intoId) ?? null;

  const merge = async () => {
    if (!into) return;
    setMerging(true);
    holdReload('tag-merge', true);
    try {
      await mergeTags(tag, into);
      onClose();
      await onDone(into);
    } catch (e) {
      // Nothing is removed before every add lands, so running it again finishes the job.
      toast({ title: 'The merge didn’t finish', description: `${errorText(e)} Nothing was lost; merge again to finish.`, variant: 'destructive' });
    } finally {
      holdReload('tag-merge', false);
      setMerging(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !merging) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Merge “{tag.name}” into…</DialogTitle>
          <DialogDescription>Everything tagged “{tag.name}” gets the other tag instead, then “{tag.name}” goes.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="tag-merge-into">Merge into</Label>
          <Select value={intoId} onValueChange={setIntoId}>
            <SelectTrigger id="tag-merge-into"><SelectValue placeholder="Pick a tag" /></SelectTrigger>
            <SelectContent className="max-h-[300px]">
              {targets.map((t) => (
                <SelectItem key={t.id} value={String(t.id)}>
                  <span className="inline-flex items-center gap-2"><TagBadge tag={t} size="sm" clickable={false} /><span className="text-caption tabular-nums text-muted-foreground">{t.usage_count ?? 0}</span></span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="min-h-[2.5rem] text-sm text-foreground" aria-live="polite">
          {!into ? '' : links.isPending ? 'Counting…' : links.isError ? 'Couldn’t count what carries it. Close and try again.' : mergeQuestion(tag.name, into.name, links.data!)}
        </p>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={merging}>Cancel</Button>
          <Button type="button" onClick={() => void merge()} disabled={!into || !links.isSuccess || merging}>
            {merging ? 'Merging…' : 'Merge'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
