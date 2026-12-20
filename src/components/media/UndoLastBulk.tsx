// "Undo last bulk change": the confirm and the undo itself, shared by the Media ⋯ menu (its
// Reader-import row) and Settings → Data. The batch is latestUndoableBatch's answer, cached
// under ['mediaBulkLatest'] so both places read the same one.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/components/ui/use-toast';
import { SettingRow } from '@/components/settings/primitives';
import { WALL_KEY } from '@/hooks/media/useWallLibrary';
import { latestUndoableBatch, undoBatch, undoMenuLabel, undoPrompt, undoSummary, type BulkBatch } from '@/lib/media-bulk';
import { undoCategoryRename } from '@/lib/media-categories';
import { cn } from '@/lib/utils';

const LAST_UNDONE_KEY = 'notehaven.lastUndoneAt';
const when = (iso: string) => format(new Date(iso), 'EEE d MMM, HH:mm');

interface DialogProps {
  batch: BulkBatch | null | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A category rename was undone: the category's own name went back too. */
  onRenamed?: (r: { from: string; to: string }) => void;
}

/** The confirm names the batch; an Undo earlier this session is remembered so an OLDER batch
 *  that surfaces next (an insert-only batch leaves no rows) is never undone silently. */
export function UndoBulkDialog({ batch, open, onOpenChange, onRenamed }: DialogProps) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const lastUndoneAt = (() => { try { return sessionStorage.getItem(LAST_UNDONE_KEY); } catch { return null; } })();
  const prompt = batch ? undoPrompt(batch, lastUndoneAt, when) : null;

  const run = async () => {
    const b = batch;
    if (!b) return;
    try {
      const u = await undoBatch(b.batch_id);
      try { sessionStorage.setItem(LAST_UNDONE_KEY, b.created_at); } catch { /* ignore */ }
      const renamed = b.kind === 'category' ? await undoCategoryRename(b.batch_id) : null;
      if (renamed) {
        onRenamed?.(renamed);
        void queryClient.invalidateQueries({ queryKey: ['mediaCategories'] });
      }
      for (const key of [WALL_KEY[0], 'mediaBulkLatest', 'mediaHistory']) void queryClient.invalidateQueries({ queryKey: [key] });
      toast({ title: 'Undone', description: undoSummary(u) });
    } catch (e) {
      toast({ title: 'Couldn’t undo', description: e instanceof Error ? e.message : 'Error', variant: 'destructive' });
    }
  };

  return (
    <AlertDialog open={open && !!prompt} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{prompt?.title}</AlertDialogTitle>
          <AlertDialogDescription className={cn(prompt?.older && 'text-warning')}>{prompt?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction onClick={() => { onOpenChange(false); void run(); }}>{prompt?.older ? 'Undo this older change' : 'Undo'}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Settings → Data: the last Media bulk change (import, linking, covers, category move, merge,
 *  status change) with its Undo, next to the backup. */
export function UndoLastBulkSetting() {
  const [open, setOpen] = useState(false);
  // retry 0: postgrest-js already retries a failed GET 3 times itself.
  const bulk = useQuery({ queryKey: ['mediaBulkLatest'], queryFn: latestUndoableBatch, staleTime: 30_000, retry: 0 });
  const b = bulk.data;
  const description = bulk.isPending ? 'Checking your Media library…'
    : bulk.isError ? 'Couldn’t check right now.'
    : b ? `${undoMenuLabel(b.kind, b.rows).replace(/^Undo last /, '').replace(/^./, (c) => c.toUpperCase())} · ${when(b.created_at)}. Titles you changed since are left alone.`
    : 'No Media bulk change to undo.';
  return (
    <SettingRow label="Undo last bulk change" description={description}>
      {bulk.isError ? (
        <Button variant="outline" onClick={() => { void bulk.refetch(); }}>Retry</Button>
      ) : (
        <Button variant="outline" onClick={() => setOpen(true)} disabled={!b}>
          <Undo2 className="mr-2 h-4 w-4" /> Undo…
        </Button>
      )}
      <UndoBulkDialog batch={b} open={open} onOpenChange={setOpen} />
    </SettingRow>
  );
}
