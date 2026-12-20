import { useMemo, useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Plus, Star, Pin, Search, X, ChevronDown, Pencil, Trash2, Folder, FolderPlus, FolderInput, Terminal,
  ArrowUp, ArrowDown, Check, FileText,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { EmptyState } from '@/components/ui/empty-state';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent,
} from '@/components/ui/dropdown-menu';
import { filterPill } from '@/components/ui/filter-pill';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useToast } from '@/components/ui/use-toast';
import { useMediaQuery } from '@/hooks/use-media-query';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { TAG_COLORS } from '@/lib/tags';
import { fetchFolders, createFolder, type SnippetFolder } from '@/lib/codeSnippets';
import {
  type Command,
  fetchCommands, createCommand, updateCommand, deleteCommand, reorderCommands,
} from '@/lib/commands';
import { mergeProjectItems, type ProjectItem, type PromptLike } from '@/lib/project-items';
import {
  copyKey, markCopied, readCopied, readProject, readSort, writeProject, writeSort, type LibrarySort,
} from '@/lib/library-recent';
import { ProjectItemRow } from '@/components/library/ProjectItemRow';
import { quoted } from '@/components/confirm-copy';

/** Commands with no (or a deleted) project collect under this pseudo-project. */
const UNFILED_ID = -1;
const REVEAL_MS = 30_000;

type KindFilter = 'all' | 'command' | 'text';

/** Pinned float to the top; manual order next; stable name fallback. */
const byCommandOrder = (a: Command, b: Command) =>
  (b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0) ||
  (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
  a.label.localeCompare(b.label);

interface CommandFormState {
  open: boolean;
  id: number | null; // null = creating
  label: string;
  command: string;
  category: string;
  description: string;
  folder_id: number | null;
}

const emptyForm = (folderId: number | null = null): CommandFormState => ({
  open: false, id: null, label: '', command: '', category: '', description: '', folder_id: folderId,
});

// The Saved text (prompts) rows a project view needs. Its own key under 'prompts',
// so the Saved text tab's invalidations refresh it too.
async function fetchProjectPrompts(): Promise<PromptLike[]> {
  const { data, error } = await supabase
    .from('prompts')
    .select('id, title, prompt_text, category, is_pinned, is_favorited, created_at')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

interface ProjectSummary {
  id: number;
  name: string;
  color: string | null;
  commands: number;
  texts: number;
  lastCopied: number;
}

export const CommandsTab = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToast();
  const isDesktop = useMediaQuery('(min-width: 768px)');

  const { data: commands = [], isLoading: commandsLoading } = useQuery({
    queryKey: ['commands'],
    queryFn: fetchCommands,
  });
  const { data: folders = [], isLoading: foldersLoading } = useQuery({
    queryKey: ['snippetFolders'],
    queryFn: fetchFolders,
  });
  const { data: prompts = [], isLoading: promptsLoading } = useQuery({
    queryKey: ['prompts', 'project-view'],
    queryFn: fetchProjectPrompts,
    refetchOnMount: 'always', // cheap, and the Saved text tab edits these behind our back
  });
  // Wait for all three: commands alone painted everything under "Unfiled" for a beat.
  const loading = commandsLoading || foldersLoading || promptsLoading;

  const setCommandsCache = (fn: (old: Command[]) => Command[]) =>
    queryClient.setQueryData<Command[]>(['commands'], (old) => fn(old || []));
  const refreshCommands = () => queryClient.invalidateQueries({ queryKey: ['commands'] });

  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [sort, setSort] = useState<LibrarySort>(readSort);
  const [projectPick, setProjectPick] = useState<number | null>(readProject);
  // The "Last copied" order is taken when a project opens, not after every copy:
  // a row jumping to the top under his thumb right after a tap reads as a glitch.
  const [orderBasis, setOrderBasis] = useState<Record<string, number>>(readCopied);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const revealTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [showEmpty, setShowEmpty] = useState(false);
  const [projectQuery, setProjectQuery] = useState('');
  const [form, setForm] = useState<CommandFormState>(emptyForm());
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: number | null }>({ open: false, id: null });
  const [folderModal, setFolderModal] = useState<{ open: boolean; name: string; color: string }>({
    open: false, name: '', color: TAG_COLORS[0].value,
  });

  useEffect(() => {
    const timers = revealTimers.current;
    return () => timers.forEach((t) => clearTimeout(t));
  }, []);

  // All known categories (across projects) — feeds the form's datalist.
  const categories = useMemo(
    () => Array.from(new Set(
      commands.map(c => c.category?.trim()).filter((c): c is string => !!c),
    )).sort((a, b) => a.localeCompare(b)),
    [commands],
  );

  const commandsById = useMemo(() => new Map(commands.map(c => [c.id, c])), [commands]);

  // Every command and same-named Saved text item, tagged with its project.
  const items = useMemo(() => {
    const known = new Set(folders.map(f => f.id));
    const filed = commands.map(c => (c.folder_id != null && known.has(c.folder_id) ? c : { ...c, folder_id: UNFILED_ID }));
    const hasUnfiled = filed.some(c => c.folder_id === UNFILED_ID);
    const projectList = hasUnfiled ? [...folders, { id: UNFILED_ID, name: 'Unfiled' }] : folders;
    return mergeProjectItems(filed, prompts, projectList);
  }, [commands, prompts, folders]);

  // Projects that hold something; empty ones are hidden (counted for the note).
  const { projects, hiddenCount } = useMemo(() => {
    const stats = new Map<number, ProjectSummary>();
    const colorOf = new Map(folders.map(f => [f.id, f.color ?? null]));
    for (const it of items) {
      let s = stats.get(it.projectId);
      if (!s) {
        s = { id: it.projectId, name: it.projectName, color: colorOf.get(it.projectId) ?? null, commands: 0, texts: 0, lastCopied: 0 };
        stats.set(it.projectId, s);
      }
      if (it.kind === 'command') s.commands++; else s.texts++;
      s.lastCopied = Math.max(s.lastCopied, orderBasis[copyKey(it.kind, it.id)] ?? 0);
    }
    const empty = (f: (typeof folders)[number]): ProjectSummary =>
      ({ id: f.id, name: f.name, color: f.color ?? null, commands: 0, texts: 0, lastCopied: 0 });
    const ordered = [...folders.map(f => stats.get(f.id) ?? (showEmpty ? empty(f) : undefined)), stats.get(UNFILED_ID)]
      .filter((s): s is ProjectSummary => !!s);
    return { projects: ordered, hiddenCount: folders.filter(f => !stats.has(f.id)).length };
  }, [items, folders, orderBasis, showEmpty]);

  // The open project: his last pick, else the one he copied from most recently, else the first.
  const current = useMemo(() => {
    if (projects.length === 0) return null;
    const picked = projects.find(p => p.id === projectPick);
    if (picked) return picked;
    return [...projects].sort((a, b) => b.lastCopied - a.lastCopied)[0];
  }, [projects, projectPick]);

  const q = searchQuery.trim().toLowerCase();
  const searching = q.length > 0;

  // The list being shown, before the kind filter.
  const scoped = useMemo(() => {
    let list: ProjectItem[];
    if (searching) {
      // Every word, anywhere: "indemom logs" finds Indemom's logs line.
      const qWords = q.split(/\s+/);
      list = items.filter(it => {
        const cmd = it.kind === 'command' ? commandsById.get(it.id) : undefined;
        const hay = [it.title, it.text, it.projectName, cmd?.category || '', cmd?.description || '']
          .join('\n').toLowerCase();
        return qWords.every(w => hay.includes(w));
      });
    } else {
      list = current ? items.filter(it => it.projectId === current.id) : [];
    }
    // "Your order": commands in his order (pinned first), then saved text by title.
    const orderRank = new Map<string, number>();
    const cmds = list.filter(it => it.kind === 'command').map(it => commandsById.get(it.id)!).filter(Boolean).sort(byCommandOrder);
    cmds.forEach((c, i) => orderRank.set(copyKey('command', c.id), i));
    list.filter(it => it.kind === 'text')
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.title.localeCompare(b.title))
      .forEach((it, i) => orderRank.set(copyKey('text', it.id), cmds.length + i));
    const rank = (it: ProjectItem) => orderRank.get(copyKey(it.kind, it.id)) ?? 0;
    return [...list].sort((a, b) => {
      if (sort === 'recent') {
        const d = (orderBasis[copyKey(b.kind, b.id)] ?? 0) - (orderBasis[copyKey(a.kind, a.id)] ?? 0);
        if (d) return d;
      }
      return rank(a) - rank(b);
    });
  }, [items, current, searching, q, sort, orderBasis, commandsById]);

  const counts = useMemo(() => ({
    all: scoped.length,
    command: scoped.filter(it => it.kind === 'command').length,
    text: scoped.filter(it => it.kind === 'text').length,
  }), [scoped]);
  // The All / Commands / Saved text chips only when the list holds both kinds ("Commands 0" is noise).
  const mixed = counts.command > 0 && counts.text > 0;
  const shownKind: KindFilter = mixed ? kindFilter : 'all';
  const visible = shownKind === 'all' ? scoped : scoped.filter(it => it.kind === shownKind);

  // The project's commands in "Your order", for Move up / Move down.
  const projectCommandsInOrder = useMemo(
    () => (current && !searching
      ? commands.filter(c => (c.folder_id != null && folders.some(f => f.id === c.folder_id) ? c.folder_id : UNFILED_ID) === current.id).sort(byCommandOrder)
      : []),
    [commands, folders, current, searching],
  );

  const chooseProject = (id: number) => {
    setProjectPick(id);
    writeProject(id);
    setOrderBasis(readCopied());
    setKindFilter('all');
    setSwitcherOpen(false);
    setProjectQuery('');
  };

  const chooseSort = (next: LibrarySort) => {
    setSort(next);
    writeSort(next);
    setOrderBasis(readCopied());
  };

  const handleCopy = async (it: ProjectItem) => {
    try {
      await navigator.clipboard.writeText(it.text);
    } catch {
      toast({ title: 'Couldn’t copy', description: 'The browser blocked the clipboard. Try again.', variant: 'destructive' });
      return;
    }
    const key = copyKey(it.kind, it.id);
    markCopied(key);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(k => (k === key ? null : k)), 2000);
    toast({ title: `Copied ${quoted(it.title)}` });
  };

  const toggleReveal = (key: string) => {
    const timers = revealTimers.current;
    clearTimeout(timers.get(key));
    timers.delete(key);
    setRevealed(prev => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
        timers.set(key, setTimeout(() => {
          timers.delete(key);
          setRevealed(p => { const n = new Set(p); n.delete(key); return n; });
        }, REVEAL_MS));
      }
      return next;
    });
  };

  const patchCommand = (id: number, patch: Partial<Command>) =>
    setCommandsCache(prev => prev.map(c => (c.id === id ? { ...c, ...patch } : c)));

  const handleToggle = async (cmd: Command, field: 'is_favorited' | 'is_pinned') => {
    const next = !cmd[field];
    patchCommand(cmd.id, { [field]: next }); // optimistic
    try {
      await updateCommand(cmd.id, { [field]: next });
    } catch {
      patchCommand(cmd.id, { [field]: !next }); // roll back
      toast({ title: 'Couldn’t update the command', description: 'Check your connection and try again.', variant: 'destructive' });
    }
  };

  const handleMoveToFolder = async (cmd: Command, folderId: number | null) => {
    if ((cmd.folder_id ?? null) === folderId) return;
    patchCommand(cmd.id, { folder_id: folderId });
    try {
      await updateCommand(cmd.id, { folder_id: folderId });
      const dest = folderId ? folders.find(f => f.id === folderId)?.name : 'Unfiled';
      toast({ title: `Moved to ${dest || 'project'}` });
    } catch {
      refreshCommands();
      toast({ title: 'Couldn’t move the command', description: 'Check your connection and try again.', variant: 'destructive' });
    }
  };

  /** Swap with the neighbour in the project's order, persist sort_order = index. */
  const handleReorder = async (cmd: Command, dir: -1 | 1, ordered: Command[]) => {
    const idx = ordered.findIndex(c => c.id === cmd.id);
    const j = idx + dir;
    if (idx < 0 || j < 0 || j >= ordered.length) return;
    const next = [...ordered];
    [next[idx], next[j]] = [next[j], next[idx]];
    const updates = next.map((c, i) => ({ id: c.id, sort_order: i }));
    setCommandsCache(prev => prev.map(c => {
      const u = updates.find(x => x.id === c.id);
      return u ? { ...c, sort_order: u.sort_order } : c;
    }));
    try {
      await reorderCommands(updates);
    } catch {
      refreshCommands();
      toast({ title: 'Couldn’t save the new order', description: 'Check your connection and try again.', variant: 'destructive' });
    }
  };

  const openCreate = (folderId: number | null = null) =>
    setForm({ ...emptyForm(folderId), open: true });

  const openEdit = (cmd: Command) => setForm({
    open: true,
    id: cmd.id,
    label: cmd.label,
    command: cmd.command,
    category: cmd.category || '',
    description: cmd.description || '',
    folder_id: cmd.folder_id ?? null,
  });

  // One save at a time: a double tap on Create made duplicate commands.
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const handleSave = async () => {
    if (savingRef.current) return;
    if (!form.label.trim() || !form.command.trim()) {
      toast({ title: 'Name and command are required', variant: 'destructive' });
      return;
    }
    const payload = {
      label: form.label.trim(),
      command: form.command,
      category: form.category,
      description: form.description,
      folder_id: form.folder_id,
    };
    savingRef.current = true;
    setSaving(true);
    try {
      if (form.id) {
        await updateCommand(form.id, payload);
      } else {
        await createCommand(payload);
        // Land on the project it went into, so the new row is in view.
        if (payload.folder_id != null) { setProjectPick(payload.folder_id); writeProject(payload.folder_id); }
      }
      setForm(emptyForm());
      refreshCommands();
      toast({ title: form.id ? 'Command saved' : 'Command added' });
    } catch {
      toast({ title: 'Couldn’t save the command', description: 'Check your connection and try again.', variant: 'destructive' });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const id = deleteConfirm.id;
    if (!id) return;
    try {
      await deleteCommand(id);
      setCommandsCache(prev => prev.filter(c => c.id !== id));
      toast({ title: 'Command deleted' });
    } catch {
      toast({ title: 'Couldn’t delete the command', description: 'Check your connection and try again.', variant: 'destructive' });
    } finally {
      setDeleteConfirm({ open: false, id: null });
    }
  };

  const saveFolder = async () => {
    const name = folderModal.name.trim();
    if (!name) {
      toast({ title: 'Project name is required', variant: 'destructive' });
      return;
    }
    try {
      const created = await createFolder(name, folderModal.color);
      queryClient.setQueryData<SnippetFolder[]>(['snippetFolders'], (old) =>
        [...(old || []), created].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name)));
      if (form.open) setForm(prev => ({ ...prev, folder_id: created.id }));
      setFolderModal({ open: false, name: '', color: TAG_COLORS[0].value });
      toast({ title: 'Project created', description: 'It shows up here once it holds a command.' });
    } catch (err) {
      const e = err as { code?: string; message?: string };
      const dup = e?.code === '23505' || (typeof e?.message === 'string' && e.message.toLowerCase().includes('duplicate'));
      toast({ title: dup ? 'That project already exists' : 'Couldn’t create the project', variant: 'destructive' });
    }
  };

  const openFolderModal = () => setFolderModal({ open: true, name: '', color: TAG_COLORS[0].value });
  const createTarget = current && current.id !== UNFILED_ID && !searching ? current.id : null;

  const projectButton = (p: ProjectSummary, inSheet: boolean) => {
    const selected = !searching && current?.id === p.id;
    return (
      <li key={p.id}>
        <button
          type="button"
          onClick={() => { setSearchQuery(''); chooseProject(p.id); }}
          aria-current={selected ? 'true' : undefined}
          className={cn(
            'flex w-full items-center gap-3 rounded-sm px-3 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            inSheet ? 'h-14' : 'h-[40px] touch:min-h-[44px]',
            selected ? 'bg-primary/10 font-semibold text-foreground' : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
          )}
        >
          {p.id === UNFILED_ID ? (
            <Folder className="h-4 w-4 shrink-0" aria-hidden />
          ) : (
            <span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: p.color || 'hsl(var(--muted-foreground))' }} aria-hidden />
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate">{p.name}</span>
            {inSheet && (
              <span className="block text-caption font-medium text-muted-foreground">
                {[p.commands && `${p.commands} command${p.commands === 1 ? '' : 's'}`, p.texts && `${p.texts} saved text`].filter(Boolean).join(' · ')}
              </span>
            )}
          </span>
          {inSheet
            ? selected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden />
            : <span className="shrink-0 text-caption tabular-nums text-muted-foreground">{p.commands + p.texts}</span>}
        </button>
      </li>
    );
  };

  const hiddenNote = hiddenCount > 0 && (
    <button
      type="button"
      onClick={() => setShowEmpty(v => !v)}
      aria-expanded={showEmpty}
      className="mt-1 flex h-[40px] w-full items-center rounded-sm px-3 text-left text-caption touch:min-h-[44px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {showEmpty
        ? `Hide empty project${hiddenCount === 1 ? '' : 's'}`
        : `Show ${hiddenCount} empty project${hiddenCount === 1 ? '' : 's'}`}
    </button>
  );

  if (loading) {
    return (
      <div className="md:grid md:grid-cols-[13rem_1fr] md:gap-6 lg:grid-cols-[15rem_1fr]">
        <div className="hidden space-y-2 md:block">
          {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
        </div>
        <div className="rounded-md border border-border bg-card">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="space-y-2 border-b border-border px-4 py-3 last:border-b-0">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const nothingSaved = items.length === 0;
  const sortLabel = sort === 'recent' ? 'Last copied' : 'Your order';

  return (
    <>
      {/* Toolbar: search first; on a phone the two actions stay as icons beside it. */}
      <div className="mb-4 flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            placeholder="Search all projects"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-[40px] pl-9 pr-10 text-[16px] md:text-[14px]"
            aria-label="Search commands, saved text and projects"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline" size="icon" className="h-11 w-11 shrink-0 md:h-10 md:w-10" onClick={openFolderModal} aria-label="New project">
              <FolderPlus className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>New project</TooltipContent>
        </Tooltip>
        <Button size="icon" className="h-11 w-11 shrink-0 sm:hidden" onClick={() => openCreate(createTarget)} aria-label="Add command">
          <Plus className="h-5 w-5" />
        </Button>
        <Button className="hidden shrink-0 sm:inline-flex" onClick={() => openCreate(createTarget)}>
          <Plus className="h-4 w-4" /> Add command
        </Button>
      </div>

      {nothingSaved ? (
        <EmptyState
          icon={Terminal}
          title="No commands yet"
          description="Save the ones you type every week: run the app, deploy, tail the logs. Saved text whose folder has a project’s name shows up here too."
          action={<Button onClick={() => openCreate()}><Plus className="h-4 w-4" /> Add command</Button>}
        />
      ) : (
        <div className="md:grid md:grid-cols-[13rem_1fr] md:items-start md:gap-6 lg:grid-cols-[15rem_1fr]">
          {isDesktop && (
            <nav aria-label="Projects" className="md:sticky md:top-4 md:max-h-[calc(100dvh-2rem)] md:overflow-y-auto">
              <ul className="space-y-1">{projects.map(p => projectButton(p, false))}</ul>
              {hiddenNote}
            </nav>
          )}

          <section className="min-w-0" aria-label={searching ? 'Search results' : current?.name}>
            <div className="mb-2 flex min-h-11 items-center gap-2">
              {searching ? (
                <h2 className="min-w-0 truncate text-h2 font-heading text-foreground">Results in all projects</h2>
              ) : isDesktop ? (
                <h2 className="min-w-0 truncate text-h2 font-heading text-foreground">{current?.name}</h2>
              ) : (
                <button
                  type="button"
                  onClick={() => setSwitcherOpen(true)}
                  className="flex h-[44px] min-w-0 items-center gap-1 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={`Project: ${current?.name}. Switch project`}
                >
                  <span className="truncate text-h2 font-heading text-foreground">{current?.name}</span>
                  <ChevronDown className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              )}
              <div className="flex-1" />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="shrink-0 text-muted-foreground" aria-label={`Sort: ${sortLabel}`}>
                    {sortLabel} <ChevronDown className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuItem onClick={() => chooseSort('recent')}>
                    <Check className={cn('mr-2 h-4 w-4', sort !== 'recent' && 'invisible')} /> Last copied
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => chooseSort('order')}>
                    <Check className={cn('mr-2 h-4 w-4', sort !== 'order' && 'invisible')} /> Your order
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {mixed && <div className="mb-3 flex gap-2 overflow-x-auto" role="group" aria-label="Show">
              {([['all', 'All'], ['command', 'Commands'], ['text', 'Saved text']] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kindFilter === k}
                  onClick={() => setKindFilter(k)}
                  className={filterPill(kindFilter === k)}
                >
                  {label} <span className="tabular-nums text-muted-foreground">{counts[k]}</span>
                </button>
              ))}
            </div>}

            {visible.length === 0 ? (
              <div className="rounded-md border border-border bg-card px-4 py-8 text-center">
                <p className="text-sm text-muted-foreground">
                  {searching
                    ? `Nothing matches ${quoted(searchQuery)}.`
                    : shownKind === 'text'
                      ? `No saved text for this project. Items in a Saved text folder named ${quoted(current?.name)} show up here.`
                      : 'No commands in this project yet.'}
                </p>
                {searching ? (
                  <Button variant="outline" className="mt-4" onClick={() => setSearchQuery('')}>Clear search</Button>
                ) : shownKind !== 'text' && (
                  <Button variant="outline" className="mt-4" onClick={() => openCreate(createTarget)}>
                    <Plus className="h-4 w-4" /> Add command
                  </Button>
                )}
              </div>
            ) : (
              <ul className="overflow-hidden rounded-md border border-border bg-card">
                {visible.map(it => {
                  const key = copyKey(it.kind, it.id);
                  const cmd = it.kind === 'command' ? commandsById.get(it.id) : undefined;
                  const meta = searching ? it.projectName : cmd?.category?.trim() || null;
                  return (
                    <ProjectItemRow
                      key={key}
                      kind={it.kind}
                      title={it.title}
                      text={it.text}
                      meta={meta}
                      description={cmd?.description || null}
                      pinned={it.pinned}
                      revealed={revealed.has(key)}
                      copied={copiedKey === key}
                      onCopy={() => handleCopy(it)}
                      onToggleReveal={() => toggleReveal(key)}
                      menu={cmd ? (
                        <>
                          <DropdownMenuItem onClick={() => openEdit(cmd)}>
                            <Pencil className="mr-2 h-4 w-4" /> Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => handleToggle(cmd, 'is_pinned')}>
                            <Pin className="mr-2 h-4 w-4" /> {cmd.is_pinned ? 'Unpin' : 'Pin to top'}
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => handleToggle(cmd, 'is_favorited')}>
                            <Star className={cn('mr-2 h-4 w-4', cmd.is_favorited && 'fill-current')} />
                            {cmd.is_favorited ? 'Remove from favourites' : 'Add to favourites'}
                          </DropdownMenuItem>
                          {sort === 'order' && !searching && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem disabled={projectCommandsInOrder[0]?.id === cmd.id} onClick={() => handleReorder(cmd, -1, projectCommandsInOrder)}>
                                <ArrowUp className="mr-2 h-4 w-4" /> Move up
                              </DropdownMenuItem>
                              <DropdownMenuItem disabled={projectCommandsInOrder[projectCommandsInOrder.length - 1]?.id === cmd.id} onClick={() => handleReorder(cmd, 1, projectCommandsInOrder)}>
                                <ArrowDown className="mr-2 h-4 w-4" /> Move down
                              </DropdownMenuItem>
                            </>
                          )}
                          <DropdownMenuSub>
                            <DropdownMenuSubTrigger>
                              <FolderInput className="mr-2 h-4 w-4" /> Move to project
                            </DropdownMenuSubTrigger>
                            <DropdownMenuSubContent>
                              <DropdownMenuItem disabled={!cmd.folder_id} onClick={() => handleMoveToFolder(cmd, null)}>
                                <Folder className="mr-2 h-4 w-4" /> Unfiled
                              </DropdownMenuItem>
                              {folders.map(f => (
                                <DropdownMenuItem key={f.id} disabled={cmd.folder_id === f.id} onClick={() => handleMoveToFolder(cmd, f.id)}>
                                  <span className="mr-2 h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: f.color || 'hsl(var(--muted-foreground))' }} />
                                  {f.name}
                                </DropdownMenuItem>
                              ))}
                            </DropdownMenuSubContent>
                          </DropdownMenuSub>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={() => setDeleteConfirm({ open: true, id: cmd.id })}
                            className="text-destructive focus:text-destructive"
                          >
                            <Trash2 className="mr-2 h-4 w-4" /> Delete
                          </DropdownMenuItem>
                        </>
                      ) : (
                        <DropdownMenuItem onClick={() => navigate(`/library?tab=prompts&prompt=${it.id}`)}>
                          <FileText className="mr-2 h-4 w-4" /> Open in Saved text
                        </DropdownMenuItem>
                      )}
                    />
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* Phone: project switcher */}
      <Sheet open={switcherOpen} onOpenChange={(o) => { setSwitcherOpen(o); if (!o) setProjectQuery(''); }}>
        <SheetContent side="bottom" className="max-h-[85dvh] rounded-t-lg pb-[max(env(safe-area-inset-bottom),1rem)]">
          <SheetHeader className="text-left">
            <SheetTitle>Projects</SheetTitle>
          </SheetHeader>
          <div className="relative mt-4">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              placeholder="Find a project"
              value={projectQuery}
              onChange={(e) => setProjectQuery(e.target.value)}
              className="h-[40px] pl-9 text-base"
              aria-label="Find a project"
            />
          </div>
          <ul className="mt-2 space-y-1">
            {projects
              .filter(p => p.name.toLowerCase().includes(projectQuery.trim().toLowerCase()))
              .map(p => projectButton(p, true))}
          </ul>
          {hiddenNote}
        </SheetContent>
      </Sheet>

      {/* Add / edit command */}
      <Dialog open={form.open} onOpenChange={(o) => { if (!o) setForm(emptyForm()); }}>
        <DialogContent className="sm:max-w-[540px]">
          <DialogHeader>
            <DialogTitle>{form.id ? 'Edit command' : 'Add command'}</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); handleSave(); }} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="cmd-label">Name</Label>
              <Input
                id="cmd-label"
                value={form.label}
                onChange={(e) => setForm(prev => ({ ...prev, label: e.target.value }))}
                placeholder="e.g. Run backend"
                required
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cmd-command">Command</Label>
              <Textarea
                id="cmd-command"
                value={form.command}
                onChange={(e) => setForm(prev => ({ ...prev, command: e.target.value }))}
                placeholder="e.g. uvicorn app.main:app --reload --port 8000"
                rows={3}
                required
                className="font-mono text-[16px] md:text-[14px]"
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="cmd-project">Project</Label>
                <div className="flex gap-2">
                  <Select
                    value={form.folder_id == null ? 'none' : String(form.folder_id)}
                    onValueChange={(val) => setForm(prev => ({ ...prev, folder_id: val === 'none' ? null : Number(val) }))}
                  >
                    <SelectTrigger id="cmd-project" className="flex-1">
                      <SelectValue placeholder="Project" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No project (Unfiled)</SelectItem>
                      {folders.map(f => (
                        <SelectItem key={f.id} value={String(f.id)}>{f.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="shrink-0"
                    aria-label="New project"
                    onClick={openFolderModal}
                  >
                    <FolderPlus className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="cmd-category">Category</Label>
                <Input
                  id="cmd-category"
                  value={form.category}
                  onChange={(e) => setForm(prev => ({ ...prev, category: e.target.value }))}
                  placeholder="e.g. Run, Env, Azure"
                  list="command-categories"
                />
                <datalist id="command-categories">
                  {categories.map(cat => <option key={cat} value={cat} />)}
                </datalist>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="cmd-description">Description (optional)</Label>
              <Input
                id="cmd-description"
                value={form.description}
                onChange={(e) => setForm(prev => ({ ...prev, description: e.target.value }))}
                placeholder="What it does or when to use it"
              />
            </div>
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="ghost" onClick={() => setForm(emptyForm())}>Cancel</Button>
              <Button type="submit" disabled={saving}>{saving ? 'Saving…' : form.id ? 'Save command' : 'Add command'}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* New project folder (shared with the Snippets tab) */}
      <Dialog open={folderModal.open} onOpenChange={(o) => setFolderModal(prev => ({ ...prev, open: o }))}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="cmd-folder-name">Name</Label>
              <Input
                id="cmd-folder-name"
                value={folderModal.name}
                onChange={(e) => setFolderModal(prev => ({ ...prev, name: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveFolder(); } }}
                placeholder="e.g. NoteHaven, Work API"
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label>Colour</Label>
              <div className="flex flex-wrap gap-2">
                {TAG_COLORS.map(c => (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => setFolderModal(prev => ({ ...prev, color: c.value }))}
                    className={`h-6 w-6 rounded-sm border-2 ${folderModal.color === c.value ? 'border-foreground' : 'border-transparent'}`}
                    style={{ backgroundColor: c.value }}
                    aria-label={c.name}
                    aria-pressed={folderModal.color === c.value}
                  />
                ))}
              </div>
            </div>
            <p className="text-caption text-muted-foreground">
              Projects are shared with Snippets, and a Saved text folder with the same name joins the project here.
            </p>
          </div>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={() => setFolderModal(prev => ({ ...prev, open: false }))}>Cancel</Button>
            <Button onClick={saveFolder}>Create project</Button>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteConfirm.open}
        onOpenChange={(open) => setDeleteConfirm({ open, id: null })}
        onConfirm={handleDelete}
        title="Delete command"
        description={`Delete the command ${quoted(commands.find((c) => c.id === deleteConfirm.id)?.label, 'this command')}? This can’t be undone.`}
      />
    </>
  );
};

/**
 * "Move to Commands" for a prompt card — converts a command-style prompt into
 * a real command (pick project + category, tweak text), then deletes the prompt.
 */
export const MoveToCommandsDialog = ({
  prompt,
  onOpenChange,
}: {
  prompt: { id: number; title: string; prompt_text: string; category?: string } | null;
  onOpenChange: (open: boolean) => void;
}) => {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: folders = [] } = useQuery({
    queryKey: ['snippetFolders'],
    queryFn: fetchFolders,
  });
  const { data: commands = [] } = useQuery({
    queryKey: ['commands'],
    queryFn: fetchCommands,
  });

  const categories = useMemo(
    () => Array.from(new Set(
      commands.map(c => c.category?.trim()).filter((c): c is string => !!c),
    )).sort((a, b) => a.localeCompare(b)),
    [commands],
  );

  const [form, setForm] = useState({ label: '', command: '', category: '', folder_id: null as number | null });
  const [saving, setSaving] = useState(false);

  // Re-seed the form each time a different prompt is being moved.
  useEffect(() => {
    if (prompt) {
      setForm({ label: prompt.title, command: prompt.prompt_text, category: prompt.category || '', folder_id: null });
    }
  }, [prompt]);

  const handleMove = async () => {
    if (!prompt) return;
    if (!form.label.trim() || !form.command.trim()) {
      toast({ title: 'Error', description: 'Name and command are required.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await createCommand({
        label: form.label.trim(),
        command: form.command,
        category: form.category,
        folder_id: form.folder_id,
      });
      const { error } = await supabase.from('prompts').delete().eq('id', prompt.id);
      if (error) throw error;
      queryClient.invalidateQueries({ queryKey: ['commands'] });
      queryClient.invalidateQueries({ queryKey: ['prompts'] });
      onOpenChange(false);
      toast({ title: 'Moved to Commands', description: `"${form.label.trim()}" now lives in the Commands tab.` });
    } catch {
      toast({ title: 'Error', description: 'Failed to move the prompt.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!prompt} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[540px]">
        <DialogHeader>
          <DialogTitle>Move to Commands</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            This turns the prompt into a command in the Commands tab and deletes it from Prompts.
          </p>
          <div className="space-y-2">
            <Label htmlFor="move-label">Name</Label>
            <Input
              id="move-label"
              value={form.label}
              onChange={(e) => setForm(prev => ({ ...prev, label: e.target.value }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="move-command">Command</Label>
            <Textarea
              id="move-command"
              value={form.command}
              onChange={(e) => setForm(prev => ({ ...prev, command: e.target.value }))}
              rows={3}
              className="font-mono text-[16px] md:text-[14px]"
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Project</Label>
              <Select
                value={form.folder_id == null ? 'none' : String(form.folder_id)}
                onValueChange={(val) => setForm(prev => ({ ...prev, folder_id: val === 'none' ? null : Number(val) }))}
              >
                <SelectTrigger aria-label="Project">
                  <SelectValue placeholder="Project" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No project (Unfiled)</SelectItem>
                  {folders.map(f => (
                    <SelectItem key={f.id} value={String(f.id)}>{f.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="move-category">Category</Label>
              <Input
                id="move-category"
                value={form.category}
                onChange={(e) => setForm(prev => ({ ...prev, category: e.target.value }))}
                placeholder="e.g. Run, Env, Azure"
                list="move-command-categories"
              />
              <datalist id="move-command-categories">
                {categories.map(cat => <option key={cat} value={cat} />)}
              </datalist>
            </div>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleMove} disabled={saving}>
            <Terminal className="h-4 w-4 mr-2" /> {saving ? 'Moving…' : 'Move'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
