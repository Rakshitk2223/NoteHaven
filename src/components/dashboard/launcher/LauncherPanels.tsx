// The Launcher's second and third tiers: the jump bar, Library's pinned commands,
// the Notes door, and one quiet line each for the occasional pages.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatDistanceToNowStrict } from 'date-fns';
import { Check, ChevronRight, Copy, FileText, Library, PenLine, Plus, Search, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { cn } from '@/lib/utils';
import { useLauncherCommands, type LauncherCommandsKind } from './useLauncherData';

const KIND_LABEL: Record<LauncherCommandsKind, string> = {
  pinned: 'commands you pinned',
  favourite: 'your favourite commands',
  recent: 'recent commands',
};

export function JumpBar() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event('open-command-palette'))}
      className="flex h-12 w-full items-center gap-3 rounded-xl border border-border-strong bg-card/60 px-4 text-left text-sm text-muted-foreground transition-colors hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:h-14 lg:text-base"
    >
      <Search className="h-4 w-4 shrink-0" aria-hidden />
      <span className="flex-1 truncate">Go to a page or run an action</span>
      <kbd className="hidden rounded-md border border-border-strong px-2 py-0.5 text-xs font-semibold sm:inline">⌘K</kbd>
    </button>
  );
}

const panel = 'rounded-2xl bg-secondary/55 p-4 lg:p-6';

export function PinnedCommands() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { data: result, isLoading, isError } = useLauncherCommands();
  const data = result?.items;
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const copy = async (id: number, label: string, command: string) => {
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
      <header className="mb-3 flex items-center gap-2 px-1">
        <Library className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h3 className="text-sm font-bold text-foreground lg:text-[15px]">Library</h3>
        <span className="flex-1 truncate text-sm text-muted-foreground">· {KIND_LABEL[result?.kind ?? 'pinned']}</span>
        <button
          type="button"
          onClick={() => navigate('/library?tab=commands')}
          className="ml-auto rounded text-[13px] font-bold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          All commands
        </button>
      </header>

      {isLoading ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="loading-shimmer h-14 rounded-xl" />)}</div>
      ) : isError || !data?.length ? (
        <div className="rounded-xl bg-background/35 p-4 text-sm text-muted-foreground">
          {isError ? 'Commands didn’t load.' : 'No commands yet. Add one in Library and it shows up here, one tap to copy.'}
        </div>
      ) : (
        <>
        <ul className="space-y-2">
          {data.map((c) => (
            <li key={c.id} className="flex min-h-16 items-center gap-3 rounded-xl bg-background/35 py-2 pl-4 pr-2 lg:min-h-14">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5 lg:flex-row lg:items-center lg:gap-4">
                <span className="truncate text-xs font-semibold text-muted-foreground lg:w-[160px] lg:shrink-0 lg:text-[13px]" title={c.project ? `${c.project} · ${c.label}` : c.label}>
                  {c.project && <span className="text-foreground/80">{c.project} · </span>}
                  {c.label}
                </span>
                <code className="truncate font-mono text-[13px] font-medium text-foreground lg:text-sm">{c.command}</code>
              </div>
              <Button
                variant="outline"
                onClick={() => void copy(c.id, c.label, c.command)}
                className="h-[44px] shrink-0 gap-1.5 rounded-xl px-3 text-[13px] font-semibold"
                aria-label={`Copy ${c.project ? `${c.project} ${c.label}` : c.label}`}
              >
                {copiedId === c.id ? <Check className="h-4 w-4 text-success" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
                Copy
              </Button>
            </li>
          ))}
        </ul>
        {result?.kind !== 'pinned' && (
          <p className="mt-2.5 px-1 text-xs text-muted-foreground/80">Pin a command in Library to keep it here.</p>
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

export function NotesDoor({ note, loading }: { note?: NotesDoorNote; loading: boolean }) {
  const navigate = useNavigate();
  return (
    <section aria-label="Notes" className={cn(panel, 'flex flex-col gap-2.5')}>
      <header className="flex items-center gap-2">
        <FileText className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h3 className="flex-1 text-sm font-bold text-foreground lg:text-[15px]">Notes</h3>
        {note && (
          <span className="text-xs font-medium text-muted-foreground lg:text-[13px]">
            Edited {formatDistanceToNowStrict(new Date(note.updated_at), { addSuffix: true })}
          </span>
        )}
      </header>
      {loading ? (
        <div className="loading-shimmer h-8 w-2/3 rounded-lg" />
      ) : (
        <p className="truncate text-[22px] font-extrabold tracking-tight text-foreground lg:text-[26px]">
          {note ? note.title || 'Untitled' : 'No notes yet'}
        </p>
      )}
      <div className="mt-auto flex gap-2 pt-1">
        {note && (
          <Button variant="outline" onClick={() => navigate(`/notes?note=${note.id}`)} className="h-[44px] flex-1 rounded-xl font-semibold sm:flex-none">
            <PenLine className="h-4 w-4" aria-hidden />
            Continue writing
          </Button>
        )}
        <Button variant="ghost" onClick={() => navigate('/notes?new=1')} className="h-[44px] rounded-xl px-3 font-semibold text-foreground" aria-label="New note">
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
  action?: string;
}

export function QuietLinks({ links }: { links: QuietLink[] }) {
  const navigate = useNavigate();
  return (
    <nav aria-label="Everything else" className="flex flex-col lg:flex-row lg:flex-wrap lg:gap-x-9 lg:gap-y-2 lg:px-1">
      {links.map((l) => (
        <button
          key={l.label}
          type="button"
          onClick={() => navigate(l.to)}
          className="flex h-[44px] items-center gap-2.5 border-b border-border text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:h-auto lg:border-0"
        >
          <l.icon className="h-4 w-4 shrink-0 text-muted-foreground/70" aria-hidden />
          <span className="font-bold text-muted-foreground">{l.label}</span>
          <span className="flex-1 truncate text-muted-foreground/70 lg:flex-none">{l.value}</span>
          {l.action
            ? <span className="font-bold text-primary">{l.action}</span>
            : <ChevronRight className="h-4 w-4 text-muted-foreground/70" aria-hidden />}
        </button>
      ))}
    </nav>
  );
}
