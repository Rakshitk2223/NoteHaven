// "Check my links": his linked titles as a contact sheet — his poster, his
// title, and what it is linked to (the source's title, country and format) —
// the ones that look off first. A pure view: the wall passes the rows, the
// source facts, the judge (lib/link-suspect linkSuspect) and the three actions.
// Nothing happens on its own and there is no bulk action: Keep, Find the right
// one (the existing link mode) and Remove link (the existing unlink, with its
// confirm and Undo) are all one title at a time.
import { useEffect, useMemo, useState } from 'react';
import { Check, Link2, Link2Off, ShieldCheck, TriangleAlert } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { CoverArt } from '@/components/media/CoverArt';
import type { MediaItem } from '@/components/media/types';
import { cn } from '@/lib/utils';
import { closeOnEscapeOverToasts, keepOpenOnToast } from './keep-open';
import { orderSignals } from '@/lib/link-suspect';

/** What the linked source says about the work (media_source_meta), as much as is known. */
export interface LinkSourceFacts {
  title: string | null;
  alt_titles?: string[] | null;
  country?: string | null;
  format?: string | null;
  medium?: string | null;
  latest_chapter?: number | null;
}

/** linkSuspect's answer (lib/link-suspect): signal codes, shown as short reasons he can read. */
export interface LinkVerdict {
  suspect: boolean;
  signals: ReadonlyArray<string>;
}

export interface CheckLinksSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The wall's rows; only linked ones are shown. */
  rows: MediaItem[];
  /** Source facts by "source:source_id". */
  sourceMeta: ReadonlyMap<string, LinkSourceFacts>;
  /** lib/link-suspect linkSuspect. */
  judge: (row: MediaItem, meta: LinkSourceFacts | null) => LinkVerdict;
  /** He said "keep" for this title and its current linked work. */
  isKept: (row: MediaItem) => boolean;
  onKeep: (row: MediaItem) => void;
  /** Opens the existing link mode for this title. */
  onFindRight: (row: MediaItem) => void;
  /** The existing unlink: its own confirm and Undo. */
  onUnlink: (row: MediaItem) => void;
  /** loading: the wall or its links' source facts are still coming (never an all-clear yet); failed: they couldn't be read. */
  state?: 'loading' | 'failed' | 'ready';
  onRetry?: () => void;
}

const COUNTRY: Record<string, string> = { CN: 'China', JP: 'Japan', KR: 'Korea', TW: 'Taiwan', HK: 'Hong Kong', US: 'USA', GB: 'UK' };
const UPPER = new Set(['TV', 'ONA', 'OVA']);
/** link-suspect's SuspectSignal codes, in words. */
const REASON: Record<string, string> = {
  title: 'Different name',
  medium: 'Another kind of work',
  alias: 'Another work with your title',
  origin: 'Another country or format',
  ahead: 'You’re past its latest',
  new30: 'New count looks off',
};
const reasonOf = (signals: ReadonlyArray<string>): string =>
  signals.length ? orderSignals(signals).map((s) => REASON[s] ?? s).join(' · ') : 'Looks off';
const PAGE = 60;

const formatName = (f: string): string => {
  const t = f.replace(/_/g, ' ').trim();
  return UPPER.has(t.toUpperCase()) ? t.toUpperCase() : t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
};
const factsLine = (m: LinkSourceFacts | null): string =>
  [m?.country ? COUNTRY[m.country.toUpperCase()] ?? m.country : null, m?.format ? formatName(m.format) : m?.medium ? formatName(m.medium) : null]
    .filter(Boolean).join(' · ');

interface Cell {
  row: MediaItem;
  meta: LinkSourceFacts | null;
  verdict: LinkVerdict;
  kept: boolean;
}

const tab = 'flex h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const chip = 'flex h-[44px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export function CheckLinksSheet({ open, onOpenChange, rows, sourceMeta, judge, isKept, onKeep, onFindRight, onUnlink, state = 'ready', onRetry }: CheckLinksSheetProps) {
  const [mode, setMode] = useState<'suspects' | 'all'>('suspects');
  const [category, setCategory] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE);

  // Escape closes the sheet even while a toast (an Undo) is up.
  useEffect(() => (open ? closeOnEscapeOverToasts(() => onOpenChange(false)) : undefined), [open, onOpenChange]);

  const cells = useMemo<Cell[]>(() => {
    const out: Cell[] = [];
    for (const row of rows) {
      if (row.link_status !== 'linked' || !row.source || !row.source_id) continue;
      const meta = sourceMeta.get(`${row.source}:${row.source_id}`) ?? null;
      out.push({ row, meta, verdict: judge(row, meta), kept: isKept(row) });
    }
    // Suspects he hasn't kept first, then by his title.
    const weight = (c: Cell) => (c.verdict.suspect && !c.kept ? 0 : 1);
    return out.sort((a, b) => weight(a) - weight(b) || a.row.title.localeCompare(b.row.title));
  }, [rows, sourceMeta, judge, isKept]);

  const categories = useMemo(() => {
    const n = new Map<string, number>();
    for (const c of cells) n.set(c.row.type, (n.get(c.row.type) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]);
  }, [cells]);

  const inCategory = category === 'all' ? cells : cells.filter((c) => c.row.type === category);
  const suspects = inCategory.filter((c) => c.verdict.suspect && !c.kept);
  const shown = mode === 'suspects' ? suspects : inCategory;
  const selected = shown.find((c) => c.row.id === selectedId) ?? null;

  // A new view starts at the top of its list with nothing picked.
  useEffect(() => { setLimit(PAGE); setSelectedId(null); }, [mode, category]);
  // A category that no longer has linked titles falls back to All.
  useEffect(() => { if (category !== 'all' && !categories.some(([t]) => t === category)) setCategory('all'); }, [categories, category]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent {...keepOpenOnToast} className="sm:max-w-3xl">
        <DialogTitle className="pr-12 text-xl font-bold text-foreground">Check my links</DialogTitle>
        <DialogDescription>
          What each title is linked to, the ones that look off first. Nothing changes until you pick an action.
        </DialogDescription>

        <div className="flex gap-1 rounded-xl bg-secondary p-1" role="group" aria-label="Which links to show">
          <button type="button" aria-pressed={mode === 'suspects'} onClick={() => setMode('suspects')}
            className={cn(tab, mode === 'suspects' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
            <TriangleAlert className="h-4 w-4" aria-hidden="true" />
            Suspects only {state === 'ready' && <span className="text-muted-foreground">{suspects.length}</span>}
          </button>
          <button type="button" aria-pressed={mode === 'all'} onClick={() => setMode('all')}
            className={cn(tab, mode === 'all' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
            <Link2 className="h-4 w-4" aria-hidden="true" />
            All linked {state === 'ready' && <span className="text-muted-foreground">{inCategory.length}</span>}
          </button>
        </div>

        {categories.length > 1 && (
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Category">
            <button type="button" aria-pressed={category === 'all'} onClick={() => setCategory('all')}
              className={cn(chip, category === 'all' ? 'border-primary/60 bg-primary/20 text-foreground' : 'border-border bg-secondary text-muted-foreground hover:text-foreground')}>
              All <span className="text-xs text-muted-foreground">{cells.length}</span>
            </button>
            {categories.map(([type, n]) => (
              <button key={type} type="button" aria-pressed={category === type} onClick={() => setCategory(type)}
                className={cn(chip, category === type ? 'border-primary/60 bg-primary/20 text-foreground' : 'border-border bg-secondary text-muted-foreground hover:text-foreground')}>
                {type} <span className="text-xs text-muted-foreground">{n}</span>
              </button>
            ))}
          </div>
        )}

        {state !== 'ready' ? (
          state === 'loading' ? (
            <div className="flex flex-col gap-3" aria-busy="true" aria-label="Checking your links">
              <p className="text-sm text-muted-foreground">Checking your links…</p>
              <div className="grid grid-cols-2 gap-3 min-[360px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5">
                {Array.from({ length: 6 }, (_, i) => <div key={i} className="loading-shimmer aspect-[2/3] rounded-xl" />)}
              </div>
            </div>
          ) : (
            <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card px-4 py-8 text-center">
              <p className="text-sm text-muted-foreground">Couldn’t read what your links point to, so nothing is judged yet.</p>
              {onRetry && <Button variant="outline" className="h-[44px]" onClick={onRetry}>Try again</Button>}
            </div>
          )
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card px-4 py-8 text-center">
            {cells.length === 0 ? (
              <p className="text-sm text-muted-foreground">No linked titles yet. Link a title and it shows up here.</p>
            ) : (
              <>
                <ShieldCheck className="h-6 w-6 text-success" aria-hidden="true" />
                <p className="text-sm text-muted-foreground">Nothing here looks off.</p>
                {mode === 'suspects' && (
                  <Button variant="outline" className="h-[44px]" onClick={() => setMode('all')}>Show all linked</Button>
                )}
              </>
            )}
          </div>
        ) : (
          <>
            <ul className="grid grid-cols-2 gap-3 min-[360px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5">
              {shown.slice(0, limit).map((c) => {
                const on = c.row.id === selectedId;
                const reason = c.verdict.suspect && !c.kept ? reasonOf(c.verdict.signals) : null;
                const facts = factsLine(c.meta);
                return (
                  <li key={c.row.id} className="min-w-0">
                    <button type="button" aria-pressed={on} onClick={() => setSelectedId(on ? null : c.row.id)}
                      aria-label={`${c.row.title}, linked to ${c.meta?.title ?? 'an unknown work'}${reason ? `. ${reason}` : ''}`}
                      className={cn('flex w-full min-w-0 flex-col gap-1.5 rounded-xl p-1 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        on ? 'bg-primary/15 ring-2 ring-primary' : 'hover:bg-secondary')}>
                      <span className="relative block aspect-[2/3] w-full overflow-hidden rounded-lg bg-card ring-1 ring-border">
                        <CoverArt src={c.row.cover_image} title={c.row.title} initials={1} lazy letterClassName="text-4xl" />
                        {reason && (
                          <span className="absolute inset-x-1 top-1 flex items-start gap-1 rounded-md bg-warning px-1.5 py-1 text-[10px] font-bold leading-tight text-background">
                            <TriangleAlert className="mt-px h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="line-clamp-2">{reason}</span>
                          </span>
                        )}
                        {c.kept && (
                          <span className="absolute left-1 top-1 flex items-center gap-1 rounded-md bg-background/85 px-1.5 py-1 text-[10px] font-semibold text-foreground">
                            <Check className="h-3 w-3 text-success" aria-hidden="true" /> Kept
                          </span>
                        )}
                      </span>
                      <span className="line-clamp-2 text-xs font-bold leading-snug text-foreground">{c.row.title}</span>
                      <span className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                        linked: {c.meta?.title ?? 'unknown work'}
                      </span>
                      {facts && <span className="truncate text-[10px] text-muted-foreground/80">{facts}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
            {shown.length > limit && (
              <Button variant="outline" className="h-[44px] w-full" onClick={() => setLimit((l) => l + PAGE)}>
                Show {Math.min(PAGE, shown.length - limit)} more
              </Button>
            )}
          </>
        )}

        {selected && (
          <div className="sticky bottom-0 -mx-1 flex flex-col gap-2 rounded-xl border border-border-strong bg-card p-3 shadow-lg">
            <p className="text-sm text-foreground">
              <span className="font-bold">{selected.row.title}</span>
              <span className="text-muted-foreground"> is linked to </span>
              <span className="font-bold">{selected.meta?.title ?? 'an unknown work'}</span>
              {factsLine(selected.meta) && <span className="text-muted-foreground"> ({factsLine(selected.meta)})</span>}
            </p>
            <div className="grid grid-cols-3 gap-2">
              <Button variant="outline" className="h-[44px] px-2" disabled={selected.kept}
                onClick={() => { onKeep(selected.row); setSelectedId(null); }}>
                <Check className="h-4 w-4" aria-hidden="true" />
                {selected.kept ? 'Kept' : 'Keep'}
              </Button>
              <Button variant="default" className="h-[44px] px-2" onClick={() => onFindRight(selected.row)}>
                <Link2 className="h-4 w-4" aria-hidden="true" />
                <span className="truncate">Find the right one</span>
              </Button>
              <Button variant="outline" className="h-[44px] px-2 text-destructive hover:text-destructive" onClick={() => onUnlink(selected.row)}>
                <Link2Off className="h-4 w-4" aria-hidden="true" />
                <span className="truncate">Remove link</span>
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
