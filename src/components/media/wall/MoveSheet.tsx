// "N titles look like <category>": category moves from hard facts only (the
// linked source's country), never from the name, never an unlinked title
// (lib/media-category-move suggestMove). Everything ticked; untick to keep.
// "Move" is a bulk write: behind the shared backup gate, journaled (kind
// 'category') before it says done, undoable from "Undo last bulk change".
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Loader2, MoveRight } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { keepOpenOnToast } from './keep-open';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/components/ui/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { holdReload } from '@/lib/app-update';
import { groupSuggestions, leaveKey, moveTitles, readLeftAsIs, rememberLeftAsIs, type SourceFacts } from '@/lib/media-category-move';
import { useBackupGate } from '@/components/media/import/useBackupGate';
import type { MediaItem } from '@/components/media/types';
import { WALL_KEY } from '@/hooks/media/useWallLibrary';

const COUNTRY: Record<string, string> = { CN: 'China', JP: 'Japan', KR: 'Korea', TW: 'Taiwan', HK: 'Hong Kong' };

/** media_source_meta facts for his linked titles, by "source:id". */
async function loadFacts(rows: MediaItem[]): Promise<Map<string, SourceFacts>> {
  const bySource = new Map<string, string[]>();
  for (const r of rows) if (r.link_status === 'linked' && r.source && r.source_id) bySource.set(r.source, [...(bySource.get(r.source) ?? []), r.source_id]);
  const out = new Map<string, SourceFacts>();
  for (const [source, ids] of bySource) {
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await supabase.from('media_source_meta').select('source, source_id, country, format, medium')
        .eq('source', source).in('source_id', ids.slice(i, i + 200));
      if (error) throw error;
      for (const m of data ?? []) out.set(`${m.source}:${m.source_id}`, { country: m.country, format: m.format, medium: m.medium });
    }
  }
  return out;
}

export function MoveSheet({ library, onClose }: { library: MediaItem[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const gate = useBackupGate();
  const facts = useQuery({ queryKey: ['mediaMoveFacts', library.length], queryFn: () => loadFacts(library), staleTime: 5 * 60_000 });
  const [left, setLeft] = useState<Set<string>>(readLeftAsIs);
  const groups = useMemo(() => (facts.data
    ? groupSuggestions(library, (r) => (r.source && r.source_id ? facts.data!.get(`${r.source}:${r.source_id}`) ?? null : null), left)
    : []), [facts.data, library, left]);
  // Nothing is ticked until he says so: a group moves only on his tap ("Move all" or row by row).
  const [on, setOn] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const picked = groups.flatMap((g) => g.items).filter((s) => on.has(s.row.id));
  const toggle = (ids: number[], value: boolean) => setOn((s) => { const n = new Set(s); for (const id of ids) { if (value) n.add(id); else n.delete(id); } return n; });
  const leaveGroup = (g: (typeof groups)[number]) => {
    const keys = g.items.map((s) => leaveKey(s.row, g.to));
    rememberLeftAsIs(keys);
    setLeft((s) => new Set([...s, ...keys]));
    toggle(g.items.map((s) => s.row.id), false);
  };

  const move = async () => {
    if (!picked.length || busy || !gate.check()) return;
    setBusy(true);
    holdReload('media-category-move', true);
    try {
      const out = await moveTitles(picked);
      void qc.invalidateQueries({ queryKey: WALL_KEY });
      void qc.invalidateQueries({ queryKey: ['mediaBulkLatest'] });
      toast({
        title: `${out.moved} title${out.moved === 1 ? '' : 's'} moved`,
        description: [out.skipped ? `${out.skipped} changed meanwhile, left alone` : '', out.failed ? `${out.failed} couldn’t be moved` : '', 'Undo last bulk change puts them back.'].filter(Boolean).join(' · '),
        variant: out.failed ? 'destructive' : undefined,
      });
      onClose();
    } catch (e) {
      toast({ title: 'Nothing was moved', description: e instanceof Error ? e.message : 'Error', variant: 'destructive' });
    } finally {
      holdReload('media-category-move', false);
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent {...keepOpenOnToast}>
        <DialogTitle className="pr-12 text-xl font-bold text-foreground">Suggested moves</DialogTitle>
        <DialogDescription>From what each title’s source says, never its name. Only linked titles. Nothing moves until you tick it; “Leave as is” stops asking.</DialogDescription>
        {facts.isLoading ? (
          <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Reading the sources’ facts…</p>
        ) : facts.isError ? (
          <p role="alert" className="text-sm text-destructive">Couldn’t read the sources’ facts. Nothing was changed.</p>
        ) : !groups.length ? (
          <p className="py-4 text-sm text-muted-foreground">Nothing looks out of place. Titles that aren’t linked are never suggested.</p>
        ) : (
          <div className="flex max-h-[50dvh] flex-col gap-4 overflow-y-auto">
            {groups.map((g) => {
              const ids = g.items.map((s) => s.row.id);
              const all = ids.every((id) => on.has(id));
              const country = COUNTRY[g.country] ?? g.country;
              return (
                <section key={g.key} aria-label={`${g.items.length} in ${g.from} that the source calls ${country}`} className="flex flex-col gap-1.5">
                  <h3 className="text-sm font-bold text-foreground">
                    {g.items.length} in {g.from} that the source calls {country} <MoveRight className="inline h-3.5 w-3.5" aria-hidden="true" /> {g.to}
                  </h3>
                  <div className="flex gap-2">
                    <Button type="button" size="sm" variant={all ? 'default' : 'outline'} className="h-9" onClick={() => toggle(ids, !all)}>{all ? 'Untick all' : 'Move all'}</Button>
                    <Button type="button" size="sm" variant="ghost" className="h-9 text-muted-foreground" onClick={() => leaveGroup(g)}>Leave as is</Button>
                  </div>
                  <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                    {g.items.map(({ row }) => (
                      <li key={row.id}>
                        <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3.5 py-2 text-sm">
                          <Checkbox checked={on.has(row.id)} onCheckedChange={(v) => toggle([row.id], !!v)} />
                          <span className="min-w-0 flex-1 truncate font-semibold text-foreground">{row.title}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">yours: {g.from} · source: {country}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
        {groups.length > 0 && !gate.backedUp && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
            <span>Take a full backup first (this session).</span>
            <Button type="button" size="sm" variant="outline" className="h-9" disabled={!gate.available || gate.exporting} onClick={() => void gate.runExport()}>
              {gate.exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Back up
            </Button>
          </div>
        )}
        {groups.length > 0 && (
          <Button type="button" variant="gradient" className="h-12 w-full text-base" disabled={busy || !picked.length || !gate.backedUp} onClick={() => void move()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : `Move ${picked.length} title${picked.length === 1 ? '' : 's'}`}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
