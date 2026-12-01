// "Move covers to my storage" (lib/cover-move): copy outside covers into his
// own storage so they load on networks that block image hosts. Behind the
// shared backup gate; holds the app's self-update while it runs; ends cleanly
// at the daily cap ("N left, continues tomorrow"). Undo = "Undo last bulk change".
import { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Download, ImageDown, Loader2, Square } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { keepOpenOnToast } from './keep-open';
import { Button } from '@/components/ui/button';
import { holdReload } from '@/lib/app-update';
import { coverMoveQueue, runCoverMove, type CoverMoveOutcome, type CoverMoveProgress, type CoverMoveRow } from '@/lib/cover-move';
import { copyCovers, setCovers } from '@/lib/media-cover';
import { newBatchId } from '@/lib/media-bulk';
import { useBackupGate } from '@/components/media/import/useBackupGate';
import { WALL_KEY } from '@/hooks/media/useWallLibrary';

const RUNS_KEY = 'notehaven.coverMoveRuns:v1';
const runsSoFar = (): number => { try { return Number(localStorage.getItem(RUNS_KEY) ?? '0') || 0; } catch { return 0; } };
const countRun = () => { try { localStorage.setItem(RUNS_KEY, String(runsSoFar() + 1)); } catch { /* ignore */ } };

const STOPPED_TEXT: Record<NonNullable<CoverMoveOutcome['stopped']>, string> = {
  daily_cap: 'Today’s copy limit is reached; it continues tomorrow.',
  // The edge answers "busy" when the day's shared storage allowance (bytes) or the global count is used up.
  busy: 'Today’s storage limit is reached; it continues tomorrow.',
  not_enabled: 'Cover copying isn’t switched on for this account.',
  unavailable: 'Cover copying isn’t reachable right now.',
  cancelled: 'Stopped.',
};

export function CoverMoveSheet({ library, onClose }: { library: CoverMoveRow[]; onClose: () => void }) {
  const qc = useQueryClient();
  const gate = useBackupGate();
  const queue = useMemo(() => coverMoveQueue(library), [library]);
  const [progress, setProgress] = useState<CoverMoveProgress | null>(null);
  const [result, setResult] = useState<CoverMoveOutcome | null>(null);
  const [running, setRunning] = useState(false);
  const stop = useRef(false);
  const firstRun = runsSoFar() === 0;

  const start = async (limit?: number) => {
    if (running || !queue.length || !gate.check()) return;
    setRunning(true);
    setResult(null);
    // The counter starts at this run's own size ("0 of 5" for Try 5 first), not the whole library.
    setProgress({ total: limit ? Math.min(limit, queue.length) : queue.length, done: 0, moved: 0, skipped: 0 });
    stop.current = false;
    holdReload('media-cover-move', true);
    try {
      const out = await runCoverMove(library, {
        copy: (items) => copyCovers(items),
        save: async (changes, batchId) => {
          const r = await setCovers(changes.map((c) => ({ ...c })), { batchId, kind: 'cover' });
          return { written: r.written };
        },
        newBatchId,
        cancelled: () => stop.current,
        onProgress: setProgress,
      }, { firstRun, limit });
      countRun();
      setResult(out);
    } catch (e) {
      setResult({ total: queue.length, done: 0, moved: 0, skipped: 0, batchId: null, stopped: 'unavailable', left: queue.length, hostsStopped: [] });
      console.warn('Cover move stopped:', e instanceof Error ? e.message : e);
    } finally {
      holdReload('media-cover-move', false);
      setRunning(false);
      void qc.invalidateQueries({ queryKey: WALL_KEY });
      void qc.invalidateQueries({ queryKey: ['mediaBulkLatest'] });
    }
  };

  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !running) onClose(); }}>
      <DialogContent {...keepOpenOnToast}>
        <DialogTitle className="pr-12 text-xl font-bold text-foreground">Move covers to my storage</DialogTitle>
        <DialogDescription>
          {queue.length
            ? `${queue.length.toLocaleString()} covers live on other sites, which some networks block. This copies them into your own storage (the same pictures), the ones you’re reading and watching first. About 300 a day.`
            : 'Every cover is already in your storage (or pinned by you).'}
        </DialogDescription>

        {firstRun && queue.length > 0 && !result && (
          <p className="text-xs text-muted-foreground">First run: it tries about 10 from each site and skips a site that doesn’t answer.</p>
        )}

        {(running || progress) && (
          <div className="flex flex-col gap-1.5">
            <div className="h-2 overflow-hidden rounded-full bg-foreground/15" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full bg-gradient-brand transition-all" style={{ width: `${pct}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">{progress?.moved ?? 0} moved · {progress?.skipped ?? 0} skipped · {progress?.done ?? 0} of {progress?.total ?? queue.length}</p>
          </div>
        )}

        {result && (
          <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3 text-sm">
            <p className="font-semibold text-foreground">{result.moved} moved{result.left ? ` · ${result.stopped === 'busy' || result.stopped === 'daily_cap' ? 'about ' : ''}${result.left} left` : ''}</p>
            {result.stopped && <p className="text-muted-foreground">{STOPPED_TEXT[result.stopped]}</p>}
            {result.hostsStopped.length > 0 && <p className="text-muted-foreground">Skipped sites that didn’t answer: {result.hostsStopped.join(', ')}</p>}
            {result.moved > 0 && <p className="text-xs text-muted-foreground">Undo last bulk change (in the ⋯ menu) puts the old links back.</p>}
          </div>
        )}

        {queue.length > 0 && !gate.backedUp && !running && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
            <span>Take a full backup first (this session).</span>
            <Button type="button" size="sm" variant="outline" className="h-9" disabled={!gate.available || gate.exporting} onClick={() => void gate.runExport()}>
              {gate.exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Back up
            </Button>
          </div>
        )}

        {running ? (
          <Button type="button" variant="outline" className="h-12 w-full" onClick={() => { stop.current = true; }}>
            <Square className="h-4 w-4" aria-hidden="true" /> Stop after this step
          </Button>
        ) : queue.length > 0 && (
          <div className="flex gap-2">
            {/* The same path on five titles first: copy, save over the same picture, one journal batch, Undo. */}
            {queue.length > 5 && (
              <Button type="button" variant="outline" className="h-12" disabled={!gate.backedUp} onClick={() => void start(5)}>
                Try 5 first
              </Button>
            )}
            <Button type="button" variant="gradient" className="h-12 flex-1 text-base" disabled={!gate.backedUp} onClick={() => void start()}>
              <ImageDown className="h-4 w-4" aria-hidden="true" /> {result ? `Move the rest (${result.left.toLocaleString()})` : `Move ${queue.length.toLocaleString()} covers`}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
