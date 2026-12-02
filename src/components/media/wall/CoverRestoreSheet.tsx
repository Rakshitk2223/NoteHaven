// "Restore my old covers" (lib/cover-restore): the covers a link Approve
// replaced with the source's art, old next to current. He taps Restore; each old
// cover is copied into his storage and saved PINNED through the one cover
// writer (one journal batch: "Undo last bulk change" unpins and puts the link's
// art back). Behind the shared backup gate; holds the app's self-update while it runs.
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, History, Loader2, Square } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { holdReload } from '@/lib/app-update';
import { runCoverRestore, type RestoreOutcome, type RestoreProgress } from '@/lib/cover-restore';
import { copyCovers, loadCoverRestore, setCovers } from '@/lib/media-cover';
import { newBatchId } from '@/lib/media-bulk';
import { useBackupGate } from '@/components/media/import/useBackupGate';
import { WALL_KEY } from '@/hooks/media/useWallLibrary';
import { CoverArt } from '../CoverArt';
import { keepOpenOnToast } from './keep-open';

const PAGE = 40;
const RESTORE_KEY = ['mediaCoverRestore'];

const STOPPED_TEXT: Record<NonNullable<RestoreOutcome['stopped']>, string> = {
  daily_cap: 'Cover copying is paused on the server; try again later.',
  busy: 'Cover copying is paused on the server; try again later.',
  not_enabled: 'Cover copying isn’t switched on for this account.',
  unavailable: 'Cover copying isn’t reachable right now.',
  cancelled: 'Stopped.',
};

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function CoverRestoreSheet({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const gate = useBackupGate();
  const scan = useQuery({ queryKey: RESTORE_KEY, queryFn: loadCoverRestore, staleTime: 0 });
  const [skip, setSkip] = useState<Set<number>>(() => new Set());
  const [limit, setLimit] = useState(PAGE);
  const [progress, setProgress] = useState<RestoreProgress | null>(null);
  const [result, setResult] = useState<RestoreOutcome | null>(null);
  const [running, setRunning] = useState(false);
  const [stop, setStop] = useState(false);
  const stopRef = useRef(false);

  const cands = scan.data?.candidates ?? [];
  const chosen = cands.filter((c) => !skip.has(c.id));
  const toggle = (id: number) => setSkip((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const start = async (limit?: number) => {
    if (running || !chosen.length || !gate.check()) return;
    const total = limit ? Math.min(limit, chosen.length) : chosen.length;
    setRunning(true);
    setResult(null);
    setStop(false);
    stopRef.current = false;
    setProgress({ total, done: 0, restored: 0 });
    holdReload('media-cover-restore', true);
    try {
      const out = await runCoverRestore(chosen, {
        copy: (items) => copyCovers(items),
        save: async (changes, batchId) => (await setCovers(changes, { batchId, kind: 'cover', pin: true })),
        newBatchId,
        cancelled: () => stopRef.current,
        onProgress: setProgress,
      }, { limit });
      setResult(out);
    } catch (e) {
      // A journal that couldn't be written put its chunk back (setCovers); what came before is journaled.
      setResult({ total, done: 0, restored: 0, unfetchable: 0, changed: 0, batchId: null, stopped: 'unavailable', left: total });
      console.warn('Cover restore stopped:', e instanceof Error ? e.message : e);
    } finally {
      holdReload('media-cover-restore', false);
      setRunning(false);
      setSkip(new Set());
      for (const key of [WALL_KEY, ['mediaBulkLatest'], RESTORE_KEY]) void qc.invalidateQueries({ queryKey: key });
    }
  };

  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const s = scan.data;
  const notOffered = s ? [
    s.pinned && `${plural(s.pinned, 'pinned')} by you since`,
    s.changedSince && `${plural(s.changedSince, 'changed')} since`,
    s.noOldCover && `${plural(s.noOldCover, 'had', 'had')} no cover before`,
  ].filter(Boolean).join(' · ') : '';

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !running) onClose(); }}>
      <DialogContent {...keepOpenOnToast} className="sm:max-w-2xl">
        <DialogTitle className="pr-12 text-xl font-bold text-foreground">Restore my old covers</DialogTitle>
        <DialogDescription>
          {scan.isLoading ? 'Looking for covers a link replaced…'
            : cands.length ? `${plural(cands.length, 'cover')} a link replaced with the source’s art can come back. Each one is saved to your storage and pinned, so no link replaces it again.`
              : 'No covers to bring back: every cover a link replaced is pinned, changed since, or already back.'}
        </DialogDescription>

        {scan.isLoading && (
          <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading">
            {Array.from({ length: 4 }, (_, i) => <div key={i} className="loading-shimmer h-20 rounded-xl" />)}
          </div>
        )}
        {scan.isError && (
          <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card px-4 py-6 text-center">
            <p className="text-sm text-muted-foreground">Couldn’t read the change history.</p>
            <Button variant="outline" className="h-11" onClick={() => void scan.refetch()}>Try again</Button>
          </div>
        )}
        {notOffered && !result && <p className="text-xs text-muted-foreground">Not offered: {notOffered}.</p>}

        {cands.length > 0 && !running && !result && (
          <>
            <ul className="flex max-h-[50vh] flex-col divide-y divide-border/60 overflow-y-auto rounded-xl border border-border bg-card/60">
              {cands.slice(0, limit).map((c) => {
                const off = skip.has(c.id);
                return (
                  <li key={c.id} className={cn('flex items-center gap-3 px-3 py-2 transition-opacity', off && 'opacity-50')}>
                    <span className="flex flex-shrink-0 flex-col items-center gap-0.5">
                      <span className="relative h-16 w-11 overflow-hidden rounded bg-muted ring-1 ring-primary/60">
                        <CoverArt src={c.old} title={c.title} initials={1} lazy letterClassName="text-sm" />
                      </span>
                      <span className="text-[10px] font-medium text-foreground">Was</span>
                    </span>
                    <span className="flex flex-shrink-0 flex-col items-center gap-0.5 self-end">
                      <span className="relative h-12 w-8 overflow-hidden rounded bg-muted opacity-70 ring-1 ring-border">
                        <CoverArt src={c.current} title={c.title} initials={1} lazy letterClassName="text-xs" />
                      </span>
                      <span className="text-[10px] text-muted-foreground">Now</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">{c.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{[c.type, c.status].filter(Boolean).join(' · ')}</span>
                    </span>
                    <Button type="button" size="sm" variant={off ? 'outline' : 'ghost'} className="h-11 min-w-[4.5rem]" aria-pressed={off} onClick={() => toggle(c.id)}>
                      {off ? 'Skipped' : 'Skip'}
                    </Button>
                  </li>
                );
              })}
            </ul>
            {cands.length > limit && (
              <Button variant="ghost" className="h-11 w-full" onClick={() => setLimit((l) => l + PAGE)}>
                Show more ({(cands.length - limit).toLocaleString()})
              </Button>
            )}
            <p className="text-xs text-muted-foreground">Old covers from sites that block previews show as a letter here; restoring copies them through your storage.</p>
          </>
        )}

        {(running || progress) && !result && (
          <div className="flex flex-col gap-1.5">
            <div className="h-2 overflow-hidden rounded-full bg-foreground/15" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full bg-gradient-brand transition-all" style={{ width: `${pct}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">{progress?.restored ?? 0} restored · {progress?.done ?? 0} of {progress?.total ?? chosen.length}</p>
          </div>
        )}

        {result && (
          <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3 text-sm">
            <p className="font-semibold text-foreground">{plural(result.restored, 'cover')} restored and pinned</p>
            {result.unfetchable > 0 && <p className="text-muted-foreground">{plural(result.unfetchable, 'old cover')} could not be fetched (the site no longer serves it); left as {result.unfetchable === 1 ? 'it is' : 'they are'}.</p>}
            {result.changed > 0 && <p className="text-muted-foreground">{plural(result.changed, 'title')} changed while this ran; left alone.</p>}
            {result.stopped && <p className="text-muted-foreground">{STOPPED_TEXT[result.stopped]}{result.left ? ` ${plural(result.left, 'title')} not reached.` : ''}</p>}
            {/* A one-title cover batch isn't a "bulk change" (isSingleCoverChange): unpin it from its sheet instead. */}
            {result.restored > 1 && <p className="text-xs text-muted-foreground">Undo last bulk change (in the ⋯ menu) unpins them and puts the link’s art back.</p>}
          </div>
        )}

        {chosen.length > 0 && !gate.backedUp && !running && !result && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
            <span>Take a full backup first (this session).</span>
            <Button type="button" size="sm" variant="outline" className="h-9" disabled={!gate.available || gate.exporting} onClick={() => void gate.runExport()}>
              {gate.exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Back up
            </Button>
          </div>
        )}

        {running ? (
          <Button type="button" variant="outline" className="h-12 w-full" onClick={() => { stopRef.current = true; setStop(true); }} disabled={stop}>
            <Square className="h-4 w-4" aria-hidden="true" /> {stop ? 'Stopping after this step…' : 'Stop after this step'}
          </Button>
        ) : result ? (
          // After a run (Try 5 first, a stop): the list re-reads; what's still offered can go next.
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="h-12 flex-1" onClick={onClose}>Done</Button>
            {!scan.isFetching && cands.length > 0 && (
              <Button type="button" variant="gradient" className="h-12 flex-1" disabled={!gate.backedUp} onClick={() => void start()}>
                <History className="h-4 w-4" aria-hidden="true" /> Restore the rest ({cands.length.toLocaleString()})
              </Button>
            )}
          </div>
        ) : chosen.length > 0 && (
          <div className="flex gap-2">
            {/* The same path on five titles first: copy, pin, one journal batch he can Undo from the ⋯ menu. */}
            {chosen.length > 5 && (
              <Button type="button" variant="outline" className="h-12" disabled={!gate.backedUp} onClick={() => void start(5)}>
                Try 5 first
              </Button>
            )}
            <Button type="button" variant="gradient" className="h-12 flex-1 text-base" disabled={!gate.backedUp} onClick={() => void start()}>
              <History className="h-4 w-4" aria-hidden="true" /> {skip.size ? `Restore ${plural(chosen.length, 'cover')}` : `Restore all ${chosen.length.toLocaleString()}`}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
