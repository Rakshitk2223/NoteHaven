// The weekly reader import, as a sheet (rules 38:524 / 42:648, summary 38:1048 / 42:994),
// on useReaderImport. Pick the backup → (first time, or a new shelf) where each
// shelf goes → what will change → Import → done, with Undo.
//
// PRIVACY (CLAUDE.md #19): reader titles and shelf names are shown here and live
// only in the hook's memory (rules in localStorage). Nothing is logged or toasted.
import { useRef } from 'react';
import { Check, FileUp, Link2, Loader2, Lock, Undo2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { keepOpenOnToast } from './keep-open';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useReaderImport, type ReadyExtra } from '@/hooks/media/useReaderImport';
import { SOURCE_LABEL } from '@/lib/media-sources';
import { shelfCategories, BIG_ADD_CONFIRM, type CategoryFrom, type NewLine, type ShelfRule, type ShelfStatus, type UpdatedLine, type WeeklySummary } from '@/lib/tachimanga/weekly';
import { undoSummary, type UndoOutcome } from '@/lib/media-bulk';

const NEVER = '\u0000never';
const LIST = '\u0000list';
const FROM: Record<CategoryFrom, string> = { you: 'your pick', shelf: 'from its shelf', match: 'from its match', reader: 'from the reader', guess: 'a guess' };
/** A shelf's status for its NEW titles. 'auto' (no status on the rule) = Reading if started, else Plan to Read. */
const STATUS_CHOICES: Array<{ id: ShelfStatus | 'auto'; label: string }> = [
  { id: 'auto', label: 'Reading if started' }, { id: 'Plan to Read', label: 'Planned' }, { id: 'Completed', label: 'Completed' }, { id: 'On Hold', label: 'On hold' },
];
/** What an Updated line changes, in his words: the chapter, else the status, the reader's latest, a cover. */
function changeText(l: UpdatedLine): string | null {
  const parts = [
    l.chapter ? `Ch ${l.chapter.from ?? 0} → Ch ${l.chapter.to}` : null,
    l.status ? `${l.status.from ?? 'No status'} → ${l.status.to}` : null,
    !l.chapter && l.latest ? `Reader has Ch ${l.latest.to}` : null,
    l.cover ? 'New cover' : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

function UpdatedRow({ l, boxed }: { l: UpdatedLine; boxed?: boolean }) {
  const change = changeText(l);
  return (
    <div className={cn('flex items-center justify-between gap-2 text-sm', boxed && 'px-3.5 py-3')}>
      <span className="truncate font-semibold text-foreground">{l.title}</span>
      {change && <span className="shrink-0 text-xs text-muted-foreground">{change}</span>}
    </div>
  );
}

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
            <DialogTitle className="pr-12 text-xl font-bold text-foreground">{p.all ? 'Shelf rules' : 'Your shelves'}</DialogTitle>
            <DialogDescription>
              A shelf that is a kind (Manhwa, Manhua…) puts its new titles in that category. Any other shelf (favourites,
              weekly, finished) is just a list: its titles still sync. Don’t sync leaves a shelf out completely.
            </DialogDescription>
            <ul className="flex max-h-[55dvh] flex-col divide-y divide-border overflow-y-auto">
              {p.shelves.map((s) => {
                const rule = p.draft[s.key];
                const value = !rule || rule.kind === 'list' ? LIST : rule.kind === 'never' ? NEVER : rule.category;
                const status = rule && rule.kind !== 'never' ? rule.status ?? 'auto' : 'auto';
                const withStatus = (r: ShelfRule, v: string): ShelfRule => (r.kind === 'never' ? r : { ...r, status: v === 'auto' ? undefined : v as ShelfStatus });
                const choose = (v: string) => {
                  const keep = rule && rule.kind !== 'never' && rule.status ? { status: rule.status } : {};
                  imp.setRule(s.key, v === NEVER ? { kind: 'never' } : v === LIST ? { kind: 'list', ...keep } : { kind: 'category', category: v, ...keep });
                };
                return (
                  <li key={s.key} className="flex flex-col gap-2 py-3">
                    <p className="text-sm"><span className="font-bold text-foreground">{s.name ?? 'Not on a shelf'}</span> <span className="text-xs text-muted-foreground">{s.count} title{s.count === 1 ? '' : 's'}</span></p>
                    <div className={cn('grid gap-2', value !== NEVER ? 'grid-cols-2' : 'grid-cols-1')}>
                      <Select value={value} onValueChange={choose}>
                        <SelectTrigger aria-label={`What ${s.name ?? 'titles not on a shelf'} is`}
                          className={cn('h-12 rounded-xl', value === NEVER && 'border-warning/60 bg-warning/10 text-warning')}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={LIST}>Just a list</SelectItem>
                          {shelfCategories().map((c) => <SelectItem key={c} value={c}>Category: {c}</SelectItem>)}
                          <SelectItem value={NEVER}>Don’t sync</SelectItem>
                        </SelectContent>
                      </Select>
                      {value !== NEVER && rule && (
                        <Select value={status} onValueChange={(v) => imp.setRule(s.key, withStatus(rule, v))}>
                          <SelectTrigger aria-label={`Status for new titles from ${s.name ?? 'no shelf'}`} className="h-12 rounded-xl"><SelectValue /></SelectTrigger>
                          <SelectContent>{STATUS_CHOICES.map((c) => <SelectItem key={c.id} value={c.id}>New: {c.label}</SelectItem>)}</SelectContent>
                        </Select>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <Button type="button" variant="gradient" className="h-12 w-full text-base" onClick={imp.confirmRules}>
              <Check className="h-4 w-4" aria-hidden="true" /> {p.all ? 'Save' : 'Looks right, continue'}
            </Button>
          </>
        ) : p.kind === 'planning' ? (
          <>
            <DialogTitle className="pr-12 text-xl font-bold text-foreground">Reader import</DialogTitle>
            <DialogDescription className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Comparing with your library…</DialogDescription>
          </>
        ) : p.kind === 'ready' || p.kind === 'applying' || p.kind === 'blocked' ? (
          <Preview summary={p.summary} extra={p.extra} busy={busy} blocked={p.kind === 'blocked' ? p.reason : null}
            onApply={(confirmBigAdd) => void imp.apply({ confirmBigAdd })} onRules={imp.editRules}
            onPick={imp.pickTie} onNew={imp.tieIsNew} onSkip={imp.skipTie}
            onCategory={imp.setCategory} onLink={imp.toggleLink} onSameAs={imp.sameAs} />
        ) : (
          <Done summary={p.summary} outcome={p.outcome} undone={p.undone ?? null} undoError={p.undoError ?? null} undoing={imp.undoing} onUndo={() => void imp.undo()} onDone={close} />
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

function NewTitle({ l, onCategory, onLink, onSkip, onSameAs }: {
  l: NewLine; onCategory: (k: string, c: string) => void; onLink: (k: string) => void; onSkip: (k: string) => void;
  onSameAs: (k: string, mediaId: number) => void;
}) {
  const m = l.match;
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 font-semibold text-foreground"><span className="text-xs font-bold text-accent-2">New · </span>{l.title}</p>
        <Button type="button" size="sm" variant="ghost" className="h-9 shrink-0 px-2 text-xs" onClick={() => onSkip(l.origin_key)}>Skip</Button>
      </div>
      {m === undefined ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Finding a match…</p>
      ) : m?.best ? (
        <button type="button" onClick={() => onLink(l.origin_key)} aria-pressed={l.link}
          className={cn('flex min-h-9 items-center gap-1.5 rounded-lg border px-2 text-left text-xs',
            l.link ? 'border-primary/50 bg-primary/10 text-foreground' : 'border-border text-muted-foreground')}>
          <Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{l.link ? 'Link to' : 'Not linked ·'} <b>{m.best.title}</b> · {SOURCE_LABEL[m.best.source as keyof typeof SOURCE_LABEL] ?? m.best.source}{m.sure ? '' : ' · not sure'}</span>
          <span className="shrink-0 font-semibold text-primary">{l.link ? 'Don’t link' : 'Link it'}</span>
        </button>
      ) : (
        <p className="text-xs text-muted-foreground">No match found · added unlinked (Link it later from its poster)</p>
      )}
      {m?.existingId != null && (
        <Button type="button" size="sm" variant="outline" className="h-9 justify-start border-warning/50 text-xs" onClick={() => onSameAs(l.origin_key, m.existingId!)}>
          You may already have this one · update yours instead
        </Button>
      )}
      <div className="flex items-center gap-2">
        <Select value={l.category} onValueChange={(v) => onCategory(l.origin_key, v)}>
          <SelectTrigger aria-label={`Category for ${l.title}`} className="h-9 w-auto min-w-32 rounded-lg text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{shelfCategories().map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
        </Select>
        <span className="text-[11px] text-faint">{FROM[l.categoryFrom]}{l.chapter != null ? ` · at ch ${l.chapter}` : ''}</span>
      </div>
    </div>
  );
}

function Preview({ summary, extra, busy, blocked, onApply, onRules, onPick, onNew, onSkip, onCategory, onLink, onSameAs }: {
  summary: WeeklySummary; extra: ReadyExtra; busy: boolean; blocked: 'journal-unreachable' | 'needs-confirm' | null;
  onApply: (confirmBigAdd: boolean) => void; onRules: () => void;
  onPick: (originKey: string, mediaId: number) => void; onNew: (originKey: string) => void; onSkip: (originKey: string) => void;
  onCategory: (originKey: string, category: string) => void; onLink: (originKey: string) => void;
  onSameAs: (originKey: string, mediaId: number) => void;
}) {
  const ties = summary.lines.skipped.filter((s) => s.reason === 'tie');
  const matching = extra.matching;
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
        {summary.lines.guessed.map((g) => (
          // D2: an unsure match updates his title by default; said plainly, with "Add as new" one tap away.
          <div key={g.origin_key} className="flex flex-col gap-1.5 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
            <p className="min-w-0 font-semibold text-foreground">{g.reader_title}</p>
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-xs text-muted-foreground">Updates <b className="text-foreground">{g.title}</b> · not sure it’s the same</p>
              <Button type="button" size="sm" variant="outline" className="h-9 shrink-0" onClick={() => onNew(g.origin_key)}>Add as new</Button>
            </div>
          </div>
        ))}
        {summary.lines.updated.slice(0, 50).map((l) => <UpdatedRow key={l.media_id} l={l} />)}
        {summary.lines.new.map((l) => <NewTitle key={l.origin_key} l={l} onCategory={onCategory} onLink={onLink} onSkip={onSkip} onSameAs={onSameAs} />)}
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
      {matching && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Finding matches for new titles · {matching.done} of {matching.total}</p>}
      {extra.newShelves > 0 && (
        <p className="text-xs text-muted-foreground">
          {extra.newShelves} {extra.newShelves === 1 ? 'shelf' : 'shelves'} you haven’t set {extra.newShelves === 1 ? 'is' : 'are'} synced as {extra.newShelves === 1 ? 'a list' : 'lists'} (Shelf rules to change).
        </p>
      )}
      {blocked === 'journal-unreachable' && <p role="alert" className="text-sm text-destructive">Can’t reach the undo journal right now, so nothing was written. Try again in a moment.</p>}
      {blocked === 'needs-confirm' && <p role="alert" className="text-sm text-warning">This adds more than {BIG_ADD_CONFIRM} new titles. Check the shelf rules, or import anyway.</p>}
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-12" disabled={busy} onClick={onRules}>Shelf rules</Button>
        <Button type="button" variant="gradient" className="h-12 flex-1 text-base" disabled={busy || summary.nothingToDo || !!matching}
          onClick={() => onApply(blocked === 'needs-confirm')}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : matching ? 'Finding matches…' : blocked === 'needs-confirm' ? 'Import anyway' : 'Import'}
        </Button>
      </div>
    </>
  );
}

function Done({ summary, outcome, undone, undoError, undoing, onUndo, onDone }: {
  summary: WeeklySummary; outcome: { added: number; updated: number; failed: number; skipped?: number; stoppedEarly: boolean; linked: number };
  undone: UndoOutcome | null; undoError: string | null; undoing: boolean;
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
            {undone ? undoSummary(undone) : [outcome.linked ? `${outcome.linked} new linked` : null,
              summary.ignored.never ? `${summary.ignored.never} not synced` : null,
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
      {(outcome.failed > 0 || (outcome.skipped ?? 0) > 0) && (
        <p role="status" className="text-sm text-warning">
          {[outcome.failed ? `${outcome.failed} couldn’t be saved (they’ll show again next import)` : null,
            outcome.skipped ? `${outcome.skipped} changed in NoteHaven since, left as they are` : null].filter(Boolean).join(' · ')}
        </p>
      )}
      {undoError && <p role="alert" className="text-sm text-destructive">{undoError}</p>}
      {lines.length > 0 && (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {lines.slice(0, 3).map((l) => <li key={l.media_id}><UpdatedRow l={l} boxed /></li>)}
          {lines.length > 3 && <li className="px-3.5 py-3 text-sm font-semibold text-primary">and {lines.length - 3} more</li>}
        </ul>
      )}
      <p className="flex items-center gap-2 rounded-xl border border-border bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
        <Lock className="h-3.5 w-3.5" aria-hidden="true" /> Backup thrown away. Nothing from it is kept.
      </p>
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-12 flex-1" disabled={!!undone || undoing} onClick={onUndo}>
          {undoing ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Undo2 className="h-4 w-4" aria-hidden="true" />} {undoing ? 'Undoing…' : 'Undo import'}
        </Button>
        <Button type="button" variant="gradient" className="h-12 flex-1 text-base" onClick={onDone}>Done</Button>
      </div>
    </>
  );
}
