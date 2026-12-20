import { Loader2, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/components/ui/use-toast';
import { WALL_KEY, type WallRow } from '@/hooks/media/useWallLibrary';
import { holdReload } from '@/lib/app-update';
import { undoBatch, undoSummary } from '@/lib/media-bulk';
import { cn } from '@/lib/utils';
import { movedText, offerText } from './never-started';
import { useNeverStartedOffer } from './useNeverStartedOffer';

/**
 * One quiet line above the wall: "230 titles marked Watching were never started · Move to Plan to Watch".
 * One tap moves them all, journaled (kind 'status'), with Undo in the toast. Shown until he moves
 * them or taps ×; never again after either. Renders nothing before migration 34 or when none qualify.
 */
export function NeverStartedOffer({ items, className }: { items: WallRow[] | undefined; className?: string }) {
  const offer = useNeverStartedOffer(items);
  const { toast } = useToast();
  const qc = useQueryClient();
  if (!offer) return null;

  const run = async () => {
    const out = await offer.move();
    if (!out || out.moved === 0) {
      toast({ title: 'Couldn’t move them', description: 'Nothing changed. Try again in a moment.', variant: 'destructive' });
      return;
    }
    const undo = async () => {
      // One guarded write per title: a few seconds for a couple of hundred, so say so.
      const t = toast({ title: `Putting ${out.moved.toLocaleString()} back to Watching…` });
      holdReload('never-started-undo', true);
      try {
        const u = await undoBatch(out.batchId);
        t.update({ id: t.id, title: undoSummary(u) });
      } catch {
        t.update({ id: t.id, title: 'Couldn’t undo', description: 'Some are still in Plan to Watch. Undo last bulk change can finish it.', variant: 'destructive' });
      } finally {
        holdReload('never-started-undo', false);
      }
      void qc.invalidateQueries({ queryKey: WALL_KEY });
      void qc.invalidateQueries({ queryKey: ['dashboardMediaDoor'] });
    };
    toast({ ...movedText(out.moved, out.skipped, out.failed), action: <ToastAction altText="Undo the move" onClick={() => void undo()}>Undo</ToastAction> });
  };

  return (
    <section
      aria-label="Tidy-up suggestion"
      className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-secondary py-1 pl-3 pr-1 text-sm md:min-h-[48px] md:flex-nowrap', className)}
    >
      <p className="min-w-0 flex-1 basis-[60%]">{offer.busy ? 'Moving them to Plan to Watch…' : offerText(offer.count)}</p>
      <div className="ml-auto flex items-center gap-1">
        <Button type="button" variant="ghost" size="sm" onClick={() => void run()} disabled={offer.busy} className="shrink-0 text-foreground">
          {offer.busy ? <><Loader2 className="animate-spin" aria-hidden />Moving…</> : 'Move to Plan to Watch'}
        </Button>
        <Button type="button" variant="icon" size="icon-sm" onClick={offer.dismiss} disabled={offer.busy} aria-label="No thanks: don’t offer this again" className="shrink-0 rounded-full">
          <X />
        </Button>
      </div>
    </section>
  );
}
