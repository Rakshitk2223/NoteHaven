// The Launcher's second and third tiers: the jump bar, Library's pinned commands,
// the Notes door, and one quiet line each for the occasional pages.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatDistanceToNowStrict } from 'date-fns';
import { Check, ChevronRight, Copy, FileText, Library, PenLine, Plus, Search, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { cn } from '@/lib/utils';
import { maskPreviewText, maskSecretsInText } from '@/lib/secret-mask';
import { useLauncherCommands, useNoteBody, type LauncherCommandsKind } from './useLauncherData';

const KIND_LABEL: Record<LauncherCommandsKind, string> = {
  pinned: 'what you pinned',
  favourite: 'your favourites',
  recent: 'recently added or edited',
};

export function JumpBar() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event('open-command-palette'))}
      // Phone and iPad only: from lg the sidebar's own "Search ⌘K" is on screen,
      // and two search boxes on one page was one too many.
      className="flex h-[44px] w-full items-center gap-3 rounded-sm border border-border bg-card px-4 text-left text-sm text-muted-foreground transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
    >
      <Search className="h-4 w-4 shrink-0" aria-hidden />
      <span className="flex-1 truncate">Go to a page or run an action</span>
      <kbd className="hidden rounded-sm border border-border px-2 py-0.5 text-caption sm:inline touch:hidden">⌘K</kbd>
    </button>
  );
}

// A resting card (UI-RULES §2): solid card, border only, card radius.
const panel = 'rounded-md border border-border bg-card p-4 md:p-6';

export function PinnedCommands() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { data: result, isLoading, isError, refetch, isFetching } = useLauncherCommands();
  const data = result?.items;
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copy = async (id: string, label: string, command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1500);
      toast({ title: 'Copied', description: label });
    } catch {
      toast({ title: 'Couldn’t copy', description: 'The browser blocked the clipboard.', variant: 'destructive' });
    }
  };

  return (
    <section aria-label="Library" className={panel}>
      <header className="mb-2 flex items-center gap-2">
        <Library className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h2 className="text-h2 text-foreground">Library</h2>
        <span className="flex-1 truncate text-caption text-muted-foreground">{KIND_LABEL[result?.kind ?? 'pinned']}</span>
        <Button variant="ghost" size="sm" onClick={() => navigate('/library?tab=commands')}>
          All commands
        </Button>
      </header>

      {isLoading ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="loading-shimmer h-12 rounded-sm" />)}</div>
      ) : isError ? (
        <div className="flex items-center justify-between gap-3 py-4">
          <p className="text-sm text-muted-foreground">Library didn’t load.</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            Retry
          </Button>
        </div>
      ) : !data?.length ? (
        <p className="py-4 text-sm text-muted-foreground">
          No commands yet. Add one in Library and it shows up here, one tap to copy.
        </p>
      ) : (
        <>
        {/* Rows split by dividers, not boxes inside the card (UI-RULES §2). */}
        <ul className="divide-y divide-border">
          {data.map((c) => (
            <li key={c.key} className="flex min-h-14 items-center gap-3 py-2">
              <div className="flex min-w-0 flex-1 flex-col gap-1 xl:flex-row xl:items-center xl:gap-4">
                <span className="truncate text-caption text-muted-foreground xl:w-48 xl:shrink-0" title={c.project ? `${c.project} · ${c.label}` : c.label}>
                  {c.project && <span className="text-foreground">{c.project} · </span>}
                  {c.label}
                </span>
                {c.kind === 'command' ? (
                  <code className="truncate font-mono text-label text-foreground">{maskSecretsInText(c.command)}</code>
                ) : (
                  <span className="truncate text-label text-foreground">{maskPreviewText(c.command.split('\n')[0])}</span>
                )}
              </div>
              <Button
                variant="outline"
                onClick={() => void copy(c.key, c.label, c.command)}
                className="h-11 shrink-0 md:h-10"
                aria-label={`Copy ${c.project ? `${c.project} ${c.label}` : c.label}`}
              >
                {copiedId === c.key ? <Check className="h-4 w-4 text-success" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
                Copy
              </Button>
            </li>
          ))}
        </ul>
        {result?.kind !== 'pinned' && (
          <p className="mt-2 text-caption text-muted-foreground">Pin a command or a project's text in Library to keep it here.</p>
        )}
        </>
      )}
    </section>
  );
}

export interface NotesDoorNote {
  id: number;
  title: string | null;
  updated_at: string;
}

/**
 * The first few lines of a note as plain text, secrets and account numbers masked. DOMParser builds an
 * inert document (no scripts run, no images load), and only text leaves it.
 */
function noteLines(html: string, n = 3): string[] {
  if (!html.trim()) return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const blockSel = 'p,h1,h2,h3,h4,li,pre,blockquote,div';
  const blocks = [...doc.body.querySelectorAll(blockSel)].filter((el) => !el.querySelector(blockSel));
  const texts = blocks.length ? blocks.map((b) => b.textContent ?? '') : [doc.body.textContent ?? ''];
  return texts
    .flatMap((t) => t.split('\n'))
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, n)
    // Preview masking: also hides card, account and PAN-shaped numbers.
    .map(maskPreviewText);
}

export function NotesDoor({ note, loading }: { note?: NotesDoorNote; loading: boolean }) {
  const navigate = useNavigate();
  const body = useNoteBody(note?.id);
  const lines = body.data ? noteLines(body.data) : [];
  return (
    <section aria-label="Notes" className={cn(panel, 'flex flex-col gap-2')}>
      <header className="flex items-center gap-2">
        <FileText className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h2 className="flex-1 text-h2 text-foreground">Notes</h2>
        {note && (
          <span className="text-caption text-muted-foreground">
            Edited {formatDistanceToNowStrict(new Date(note.updated_at), { addSuffix: true })}
          </span>
        )}
      </header>
      {loading ? (
        <div className="loading-shimmer h-8 w-2/3 rounded-sm" />
      ) : (
        <p className="truncate text-lg font-semibold text-foreground">
          {note ? maskPreviewText(note.title || 'Untitled') : 'No notes yet'}
        </p>
      )}
      {/* The last note's opening lines, so the card says what he was writing. */}
      {note && (body.isLoading ? (
        <div className="space-y-2" aria-hidden>
          <div className="loading-shimmer h-4 w-full rounded-sm" />
          <div className="loading-shimmer h-4 w-4/5 rounded-sm" />
        </div>
      ) : lines.length > 0 ? (
        <div className="space-y-1 text-sm text-muted-foreground">
          {lines.map((l, i) => <p key={i} className="truncate">{l}</p>)}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing written yet.</p>
      ))}
      <div className="mt-auto flex gap-2 pt-2">
        {note && (
          <Button variant="outline" onClick={() => navigate(`/notes?note=${note.id}`)} className="h-11 flex-1 sm:flex-none md:h-10">
            <PenLine className="h-4 w-4" aria-hidden />
            Continue writing
          </Button>
        )}
        <Button variant="ghost" onClick={() => navigate('/notes?new=1')} className="h-11 px-3 touch:min-w-[44px] md:h-10" aria-label="New note">
          <Plus className="h-4 w-4" aria-hidden />
          <span className={cn(note && 'hidden sm:inline')}>New note</span>
        </Button>
      </div>
    </section>
  );
}

export interface QuietLink {
  icon: LucideIcon;
  label: string;
  value: string;
  to: string;
}

export function QuietLinks({ links }: { links: QuietLink[] }) {
  const navigate = useNavigate();
  return (
    <nav aria-label="Everything else" className="flex flex-col lg:flex-row lg:flex-wrap lg:gap-x-8 lg:gap-y-2">
      {links.map((l) => (
        <button
          key={l.label}
          type="button"
          onClick={() => navigate(l.to)}
          className="flex h-11 items-center gap-2 rounded-sm border-b border-border text-left text-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch:min-h-[44px] lg:h-8 lg:border-0"
        >
          <l.icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="font-semibold text-foreground">{l.label}</span>
          <span className="flex-1 truncate text-muted-foreground lg:flex-none">{l.value}</span>
          <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
        </button>
      ))}
    </nav>
  );
}
