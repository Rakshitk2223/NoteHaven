import { useCallback } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/components/ui/use-toast';
import { optimistic } from '@/hooks/use-list-query';

/**
 * Delete a record with Undo instead of a confirm (UI-RULES §6): it leaves the list at
 * once, the server delete runs, and the toast's Undo puts the same record back where it
 * was (the server gives it a new id; nothing else points at these rows, and Work
 * re-links its tags in `restore`). A failed delete puts the row back and says so.
 */
export function useDeleteWithUndo<T extends { id: number }>(key: QueryKey, opts: {
  remove: (row: T) => Promise<void>;
  restore: (row: T) => Promise<T>;
  /** "Dream deleted", "Recipe deleted"… */
  deleted: string;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { remove, restore, deleted } = opts;

  const fail = useCallback((what: string) =>
    toast({ title: `Couldn't ${what}`, description: 'Check your connection and try again.', variant: 'destructive' }),
  [toast]);

  const undo = useCallback(async (row: T, index: number) => {
    qc.setQueryData<T[]>(key, (rows = []) => {
      const next = rows.filter((r) => r.id !== row.id);
      next.splice(Math.min(index, next.length), 0, row);
      return next;
    });
    try {
      const saved = await restore(row);
      qc.setQueryData<T[]>(key, (rows = []) => rows.map((r) => (r.id === row.id ? saved : r)));
    } catch {
      qc.setQueryData<T[]>(key, (rows = []) => rows.filter((r) => r.id !== row.id));
      fail('restore it');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key's value, not its identity
  }, [qc, restore, fail, JSON.stringify(key)]);

  return useCallback(async (row: T) => {
    const index = (qc.getQueryData<T[]>(key) ?? []).findIndex((r) => r.id === row.id);
    try {
      await optimistic<T>(qc, key, (rows) => rows.filter((r) => r.id !== row.id), () => remove(row));
      toast({
        title: deleted,
        action: <ToastAction altText="Undo delete" onClick={() => void undo(row, Math.max(index, 0))}>Undo</ToastAction>,
      });
    } catch {
      fail('delete it');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key's value, not its identity
  }, [qc, remove, deleted, undo, fail, toast, JSON.stringify(key)]);
}
