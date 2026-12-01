// The weekly reader import, as a sheet (rules 38:524 / 42:648, summary 38:1048 / 42:994),
// on useReaderImport. Pick the backup → (first time, or a new shelf) where each
// shelf goes → what will change → Import → done, with Undo.
//
// PRIVACY (CLAUDE.md #19): reader titles and shelf names are shown here and live
// only in the hook's memory (rules in localStorage). Nothing is logged or toasted.
import { useRef } from 'react';
import { Check, FileUp, Loader2, Lock, Undo2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { keepOpenOnToast } from './keep-open';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useReaderImport } from '@/hooks/media/useReaderImport';
import { shelfCategories, BIG_ADD_CONFIRM, type ShelfStatus, type WeeklySummary } from '@/lib/tachimanga/weekly';

const NEVER = '\u0000never';
/** A shelf's status for its NEW titles. 'auto' (no status on the rule) = Reading if started, else Plan to Read. */
const STATUS_CHOICES: Array<{ id: ShelfStatus | 'auto'; label: string }> = [
  { id: 'auto', label: 'Reading' }, { id: 'Plan to Read', label: 'Planned' }, { id: 'Completed', label: 'Completed' }, { id: 'On Hold', label: 'On hold' },
];
const STAGE: Record<string, string> = { unzipping: 'Opening the backup…', opening: 'Reading its library…', reading: 'Reading titles…', hashing: 'Almost there…' };

export function ImportSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const imp = useReaderImport();
  const file = useRef<HTMLInputElement | null>(null);
  const p = imp.phase;
  const busy = p.kind === 'applying';
  const close = () => { if (busy) return; imp.close(); onClose(); };
  if (!open) return null;

  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent {...keepOpenOnToast}>
        {p.kind === 'idle' || p.kind === 'error' || p.kind === 'parsing' ? (
          <>
            <DialogTitle className="pr-12 text-xl font-bold text-foreground">Reader import</DialogTitle>
            <DialogDescription>Pick this week’s Tachimanga backup. It’s read in this browser and thrown away; only your own titles change.</DialogDescription>
            <input ref={file} type="file" accept=".tmb,.zip,application/zip,application/octet-stream" className="sr-only"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) imp.start(f); }} />
            {p.kind === 'parsing' ? (
              <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {STAGE[p.stage ?? ''] ?? 'Reading the backup…'}</p>
            ) : (
              <Button type="button" variant="gradient" className="h-12 w-full text-base" onClick={() => file.current?.click()}>
                <FileUp className="h-4 w-4" aria-hidden="true" /> Choose the backup
              </Button>
            )}
            {p.kind === 'error' && <p role="alert" className="text-sm text-destructive">{p.message}</p>}
          </>
        ) : p.kind === 'rules' ? (
          <>
            <DialogTitle className="pr-12 text-xl font-bold text-foreground">{p.all ? 'Shelf rules' : 'Reader import · first time'}</DialogTitle>
            <DialogDescription>Where each shelf goes. Asked once{p.all ? '; change any of them' : ''}.</DialogDescription>
            <ul className="flex max-h-[55dvh] flex-col divide-y divide-border overflow-y-auto">
              {p.shelves.map((s) => {
                const rule = p.draft[s.key];
                const value = rule ? (rule.kind === 'never' ? NEVER : rule.category) : '';
                const status = rule?.kind === 'category' ? rule.status ?? 'auto' : 'auto';
                const setStatus = (v: string) => { if (rule?.kind === 'category') imp.setRule(s.key, { kind: 'category', category: rule.category, ...(v === 'auto' ? {} : { status: v as ShelfStatus }) }); };
                return (
                  <li key={s.key} className="flex flex-col gap-2 py-3">
                    <p className="text-sm"><span className="font-bold text-foreground">{s.name ?? 'Not on a shelf'}</span> <span className="text-xs text-muted-foreground">{s.count} title{s.count === 1 ? '' : 's'}</span></p>
                    <div className={cn('grid gap-2', value && value !== NEVER ? 'grid-cols-2' : 'grid-cols-1')}>
                    <Select value={value} onValueChange={(v) => imp.setRule(s.key, v === NEVER ? { kind: 'never' } : { kind: 'category', category: v, ...(rule?.kind === 'category' && rule.status ? { status: rule.status } : {}) })}>
                      <SelectTrigger aria-label={`Where ${s.name ?? 'titles not on a shelf'} go`}
                        className={cn('h-12 rounded-xl', value === NEVER && 'border-warning/60 bg-warning/10 text-warning')}>
                        <SelectValue placeholder="Choose a category" />
                      </SelectTrigger>
                      <SelectContent>
                        {shelfCategories().map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                        <SelectItem value={NEVER}>Never import</SelectItem>
                      </SelectContent>
                    </Select>
                    {value && value !== NEVER && (
                      <Select value={status} onValueChange={setStatus}>
                        <SelectTrigger aria-label={`Status for new titles from ${s.name ?? 'no shelf'}`} className="h-12 rounded-xl"><SelectValue /></SelectTrigger>
                        <SelectContent>{STATUS_CHOICES.map((c) => <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <Button type="button" variant="gradient" className="h-12 w-full text-base" disabled={p.shelves.some((s) => !p.draft[s.key])} onClick={imp.confirmRules}>
              <Check className="h-4 w-4" aria-hidden="true" /> Save rules and import
            </Button>
          </>
        ) : p.kind === 'planning' ? (
          <>
            <DialogTitle className="pr-12 text-xl font-bold text-foreground">Reader import</DialogTitle>
            <DialogDescription className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Comparing with your library…</DialogDescription>
          </>
        ) : p.kind === 'ready' || p.kind === 'applying' || p.kind === 'blocked' ? (
          <Preview summary={p.summary} busy={busy} blocked={p.kind === 'blocked' ? p.reason : null}
            onApply={(confirmBigAdd) => void imp.apply({ confirmBigAdd })} onRules={imp.editRules}
            onPick={imp.pickTie} onNew={imp.tieIsNew} onSkip={imp.skipTie} />
        ) : (
          <Done summary={p.summary} outcome={p.outcome} undone={!!p.undone} onUndo={() => void imp.undo()} onDone={close} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Counts({ items }: { items: Array<{ n: number; label: string; tone: string }> }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {items.map((c) => (
        <div key={c.label} className="rounded-xl border border-border bg-card p-3">
          <p className={cn('text-3xl font-extrabold tabular-nums', c.tone)}>{c.n}</p>
          <p className="text-xs text-muted-foreground">{c.label}</p>
        </div>
      ))}
    </div>
  );
}

function Preview({ summary, busy, blocked, onApply, onRules, onPick, onNew, onSkip }: {
  summary: WeeklySummary; busy: boolean; blocked: 'journal-unreachable' | 'needs-confirm' | null;
  onApply: (confirmBigAdd: boolean) => void; onRules: () => void;
  onPick: (originKey: string, mediaId: number) => void; onNew: (originKey: string) => void; onSkip: (originKey: string) => void;
}) {
  const ties = summary.lines.skipped.filter((s) => s.reason === 'tie');
  return (
    <>
      <DialogTitle className="pr-12 text-xl font-bold text-foreground">What will change</DialogTitle>
      <DialogDescription>{summary.nothingToDo ? 'Your list already matches the backup.' : 'Nothing is written until you tap Import.'}</DialogDescription>
      <Counts items={[
        { n: summary.new, label: 'New', tone: 'text-accent-2' },
        { n: summary.updated, label: 'Updated', tone: 'text-foreground' },
        { n: summary.unchanged, label: 'Unchanged', tone: 'text-faint' },
      ]} />
      <div className="flex max-h-[40dvh] flex-col gap-2 overflow-y-auto">
        {summary.lines.updated.slice(0, 50).map((l) => (
          <p key={l.media_id} className="flex items-center justify-between gap-2 text-sm">
            <span className="truncate font-semibold text-foreground">{l.title}</span>
            {l.chapter && <span className="shrink-0 text-xs text-muted-foreground">Ch {l.chapter.from ?? 0} → <b className="text-accent-2">Ch {l.chapter.to}</b></span>}
          </p>
        ))}
        {summary.lines.new.slice(0, 50).map((l) => (
          <p key={l.origin_key} className="flex items-center justify-between gap-2 text-sm">
            <span className="truncate font-semibold text-foreground">{l.title}</span>
            <span className="shrink-0 text-xs text-accent-2">New · {l.category}</span>
          </p>
        ))}
        {ties.map((t) => t.reason === 'tie' && (
          <div key={t.origin_key} className="flex flex-col gap-1.5 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
            <p className="font-semibold text-foreground">{t.title} <span className="font-normal text-muted-foreground">· which of yours is it?</span></p>
            <div className="flex flex-wrap gap-1.5">
              {t.candidates.map((c) => <Button key={c.media_id} type="button" size="sm" variant="outline" className="h-9" onClick={() => onPick(t.origin_key, c.media_id)}>{c.title}</Button>)}
              <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => onNew(t.origin_key)}>None, add it</Button>
              <Button type="button" size="sm" variant="ghost" className="h-9" onClick={() => onSkip(t.origin_key)}>Skip</Button>
            </div>
          </div>
        ))}
      </div>
      {blocked === 'journal-unreachable' && <p role="alert" className="text-sm text-destructive">Can’t reach the undo journal right now, so nothing was written. Try again in a moment.</p>}
      {blocked === 'needs-confirm' && <p role="alert" className="text-sm text-warning">This adds more than {BIG_ADD_CONFIRM} new titles. Check the shelf rules, or import anyway.</p>}
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-12" disabled={busy} onClick={onRules}>Shelf rules</Button>
        <Button type="button" variant="gradient" className="h-12 flex-1 text-base" disabled={busy || summary.nothingToDo}
          onClick={() => onApply(blocked === 'needs-confirm')}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : blocked === 'needs-confirm' ? 'Import anyway' : 'Import'}
        </Button>
      </div>
    </>
  );
}

function Done({ summary, outcome, undone, onUndo, onDone }: {
  summary: WeeklySummary; outcome: { added: number; updated: number; failed: number; stoppedEarly: boolean }; undone: boolean;
  onUndo: () => void; onDone: () => void;
}) {
  const lines = summary.lines.updated;
  return (
    <>
      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-success/15 text-success"><Check className="h-5 w-5" aria-hidden="true" /></span>
        <div>
          <DialogTitle className="pr-12 text-xl font-bold text-foreground">{undone ? 'Import undone' : 'Import done'}</DialogTitle>
          <DialogDescription>
            {[summary.ignored.never ? `${summary.ignored.never} never imported` : null,
              // "matches" only when nothing was added or updated.
              !outcome.added && !outcome.updated ? 'Your list matches the backup' : null].filter(Boolean).join(' · ') || ' '}
          </DialogDescription>
        </div>
      </div>
      <Counts items={[
        { n: outcome.added, label: 'Added', tone: 'text-accent-2' },
        { n: outcome.updated, label: 'Updated', tone: 'text-foreground' },
        { n: summary.unchanged, label: 'Unchanged', tone: 'text-faint' },
      ]} />
      {outcome.stoppedEarly && <p role="alert" className="text-sm text-warning">The import stopped early: the undo journal couldn’t be written. What’s done can be undone.</p>}
      {lines.length > 0 && (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {lines.slice(0, 3).map((l) => (
            <li key={l.media_id} className="flex items-center justify-between gap-2 px-3.5 py-3 text-sm">
              <span className="truncate font-semibold text-foreground">{l.title}</span>
              {l.chapter && <span className="shrink-0 text-xs text-muted-foreground">Ch {l.chapter.from ?? 0} → <b className="text-accent-2">Ch {l.chapter.to}</b></span>}
            </li>
          ))}
          {lines.length > 3 && <li className="px-3.5 py-3 text-sm font-semibold text-primary">and {lines.length - 3} more</li>}
        </ul>
      )}
      <p className="flex items-center gap-2 rounded-xl border border-border bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
        <Lock className="h-3.5 w-3.5" aria-hidden="true" /> Backup thrown away. Nothing from it is kept.
      </p>
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-12 flex-1" disabled={undone} onClick={onUndo}><Undo2 className="h-4 w-4" aria-hidden="true" /> Undo import</Button>
        <Button type="button" variant="gradient" className="h-12 flex-1 text-base" onClick={onDone}>Done</Button>
      </div>
    </>
  );
}
