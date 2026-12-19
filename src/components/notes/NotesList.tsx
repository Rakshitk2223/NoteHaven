import { ChevronRight, FileText, Lightbulb, Loader2, Menu, Pin, Plus, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { filterPill } from '@/components/ui/filter-pill';
import { cn } from '@/lib/utils';
import { maskPreviewText } from '@/lib/secret-mask';
import { noteColourHex, rowText, type NoteGroup } from '@/lib/notes-view';

export interface ListNote {
  id: number;
  title: string;
  content: string;
  updated_at: string;
  is_pinned?: boolean;
  background_color?: string | null;
}

interface Props<N extends ListNote> {
  loading: boolean;
  error: string | null;
  totalNotes: number;
  groups: NoteGroup<N>[];
  noMatches: boolean;
  /** Highlight the open note (iPad / laptop split view). */
  selectedId: number | null;
  /** Phone only: the note he had open last, offered at the top. */
  continueNote: N | null;
  searchQuery: string;
  onSearch: (q: string) => void;
  notebooks: { name: string; count: number }[];
  notebook: string | null;
  onNotebook: (name: string | null) => void;
  onOpen: (note: N) => void;
  onCreate: () => void;
  creating: boolean;
  onMenu: () => void;
  formatDate: (iso: string) => string;
  pagination: { page: number; totalPages: number; from: number; to: number; total: number; onPage: (p: number) => void } | null;
}

/** The Notes list pane: header, search, notebook chips, grouped rows. */
export function NotesList<N extends ListNote>(p: Props<N>) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-3 border-b border-border px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] md:pt-4">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" className="-ml-2 h-[44px] w-[44px] lg:hidden" onClick={p.onMenu} aria-label="Main menu">
            <Menu className="h-5 w-5" />
          </Button>
          <h1 className="min-w-0 flex-1 truncate text-h1 font-heading">Notes</h1>
          {/* One tap to search everything on the phone, as on every PageShell page. */}
          <Button
            variant="ghost"
            size="icon"
            className="h-[44px] w-[44px] lg:hidden"
            onClick={() => window.dispatchEvent(new Event('open-command-palette'))}
            aria-label="Search"
          >
            <Search className="h-5 w-5" />
          </Button>
          <Button size="icon" className="h-[44px] w-[44px] md:h-[40px] md:w-[40px]" onClick={p.onCreate} disabled={p.loading || p.creating} aria-label="New note">
            {p.creating ? <Loader2 className="h-5 w-5 animate-spin" /> : <Plus className="h-5 w-5" />}
          </Button>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={p.searchQuery}
            onChange={(e) => p.onSearch(e.target.value)}
            placeholder={p.totalNotes ? `Search ${p.totalNotes} notes` : 'Search notes'}
            aria-label="Search notes"
            className="h-10 pl-9 pr-10 text-base md:text-sm"
          />
          {p.searchQuery && (
            <button
              type="button"
              onClick={() => p.onSearch('')}
              className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {p.notebooks.length > 0 && (
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]" role="group" aria-label="Notebook">
            <button type="button" aria-pressed={p.notebook === null} onClick={() => p.onNotebook(null)} className={filterPill(p.notebook === null)}>
              All
            </button>
            {p.notebooks.map((b) => (
              <button
                key={b.name}
                type="button"
                aria-pressed={p.notebook === b.name}
                onClick={() => p.onNotebook(p.notebook === b.name ? null : b.name)}
                className={filterPill(p.notebook === b.name)}
              >
                {b.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {p.error && (
          <p role="alert" className="m-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {p.error}
          </p>
        )}

        {p.loading ? (
          <div aria-busy="true" aria-label="Loading notes">
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="space-y-2 border-b border-border px-4 py-3">
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="h-3 w-4/5" />
              </div>
            ))}
          </div>
        ) : p.totalNotes === 0 ? (
          <EmptyState
            icon={FileText}
            title="No notes yet"
            description="Jot down anything you want to find again."
            action={<Button onClick={p.onCreate}><Plus className="h-4 w-4" /> New note</Button>}
          />
        ) : p.noMatches ? (
          <EmptyState
            icon={Search}
            title="No notes match"
            description={p.searchQuery ? 'Try other words, or search every notebook.' : 'Nothing in this notebook yet.'}
            action={
              <Button variant="outline" onClick={() => { p.onSearch(''); p.onNotebook(null); }}>
                Show all notes
              </Button>
            }
          />
        ) : (
          <>
            {p.continueNote && (
              <button
                type="button"
                onClick={() => p.onOpen(p.continueNote!)}
                className="flex min-h-14 w-full items-center gap-3 border-b border-border bg-primary/10 px-4 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-caption text-muted-foreground">Continue</span>
                  <span className="block truncate text-sm font-semibold text-foreground">{continueTitle(p.continueNote)}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            )}
            {p.groups.map((g) => (
              <section key={g.key} aria-label={g.label}>
                <h2 className="px-4 pb-1 pt-4 text-caption text-muted-foreground">{g.label}</h2>
                <ul>
                  {g.notes.map((n) => (
                    <NoteRow key={n.id} note={n} selected={p.selectedId === n.id} onOpen={() => p.onOpen(n)} formatDate={p.formatDate} />
                  ))}
                </ul>
              </section>
            ))}
            {p.pagination && (
              <div className="flex items-center justify-between gap-2 px-4 py-3 text-caption text-muted-foreground">
                <span className="tabular-nums">{p.pagination.from}–{p.pagination.to} of {p.pagination.total}</span>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" disabled={p.pagination.page === 1} onClick={() => p.pagination!.onPage(p.pagination!.page - 1)}>Previous</Button>
                  <Button size="sm" variant="ghost" disabled={p.pagination.page === p.pagination.totalPages} onClick={() => p.pagination!.onPage(p.pagination!.page + 1)}>Next</Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function NoteRow<N extends ListNote>({ note, selected, onOpen, formatDate }: { note: N; selected: boolean; onOpen: () => void; formatDate: (iso: string) => string }) {
  const dot = noteColourHex(note.background_color);
  // An untitled (or legacy "New Note") row shows its first line instead, in normal weight.
  const row = rowText(note);
  const title = row.title ? maskPreviewText(row.title.slice(0, 120)) : null;
  const preview = maskPreviewText(row.preview.slice(0, 200));
  return (
    <li className="border-b border-border">
      <button
        type="button"
        onClick={onOpen}
        aria-current={selected ? 'true' : undefined}
        className={cn(
          'block w-full px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          selected ? 'bg-primary/10' : 'hover:bg-secondary',
        )}
      >
        <span className="flex items-center gap-2">
          {note.title === 'Inbox' ? (
            <Lightbulb className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
          ) : dot ? (
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: dot }} aria-hidden />
          ) : note.is_pinned ? (
            <Pin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          ) : null}
          <span className={cn(
            'min-w-0 flex-1 truncate text-sm',
            !title ? 'text-muted-foreground' : row.derived ? 'text-foreground' : 'font-semibold text-foreground',
          )}>
            {title ?? 'Empty note'}
          </span>
          <span className="shrink-0 text-caption tabular-nums text-muted-foreground">{formatDate(note.updated_at)}</span>
        </span>
        {(preview || !row.derived) && (
          <span className="mt-0.5 block truncate text-sm text-muted-foreground">{preview || 'No text yet'}</span>
        )}
      </button>
    </li>
  );
}

function continueTitle(note: ListNote): string {
  const t = rowText(note).title;
  return t ? maskPreviewText(t.slice(0, 120)) : 'Empty note';
}
