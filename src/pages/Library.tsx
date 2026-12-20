import { useState, useEffect, useMemo, useRef, lazy, Suspense } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Copy, Edit, Trash2, Check, Star, Pin, Code, MessageSquare, Search, ChevronDown, ChevronRight, ChevronLeft, X, Folder, FolderPlus, Eye, EyeOff, MoreVertical, FolderInput, Pencil, Terminal, Library as LibraryIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToastAction } from "@/components/ui/toast";
import { projectForCategory } from "@/lib/project-items";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "@/components/ui/dropdown-menu";
import { PageShell } from "@/components/PageShell";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useToast } from "@/components/ui/use-toast";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { CompactTagSelector } from "@/components/CompactTagSelector";
import { TagBadge } from "@/components/TagBadge";
import { TagFilter } from "@/components/TagFilter";
import { fetchUserTags, setPromptTags, createTag, TAG_COLORS, type Tag } from "@/lib/tags";
// CodeMirror (~100 kB gz) loads only when a snippet is shown or edited, not on
// every Library open (Prompts and Commands never need it).
const CodeEditor = lazy(() => import("@/components/CodeEditor"));
const codeFallback = (code: string) => (
  <pre className="h-full overflow-auto whitespace-pre-wrap p-3 font-mono text-sm text-muted-foreground">{code}</pre>
);
import { CommandsTab, MoveToCommandsDialog } from "@/components/library/CommandsTab";
import { ProjectItemRow } from "@/components/library/ProjectItemRow";
import { filterPill } from "@/components/ui/filter-pill";
import {
  type CodeSnippet,
  type SnippetFolder,
  SUPPORTED_LANGUAGES,
  LANGUAGE_EXTENSIONS,
  getLanguageLabel,
  maskSecrets,
  looksLikeSecrets,
  fetchSnippets,
  createSnippet,
  updateSnippet,
  deleteSnippet,
  toggleSnippetFavorite,
  toggleSnippetPin,
  moveSnippetToFolder,
  fetchFolders,
  createFolder,
  updateFolder,
  deleteFolder,
} from "@/lib/codeSnippets";
import { quoted } from '@/components/confirm-copy';

interface Prompt {
  id: number;
  user_id: string;
  title: string;
  prompt_text: string;
  is_favorited?: boolean;
  category?: string;
  is_pinned?: boolean;
  created_at: string;
  tags?: Tag[];
}

const TAB_STORAGE_KEY = 'library-active-tab';

/** Shared height for the snippets master/detail panes (was inlined 3×). */
const PANE_HEIGHT = 'h-[calc(100dvh-250px)] min-h-[24rem]';
// Tailwind only generates classes it can see verbatim — `md:${PANE_HEIGHT}` produced
// "md:h-[calc(…)]" at runtime, which never exists in the CSS. Keep the md: variant literal.
const PANE_HEIGHT_MD = 'md:h-[calc(100dvh-250px)] md:min-h-[24rem]';

// localStorage can throw outright (Safari private mode), and this runs inside a
// useState initialiser — an unguarded read would crash the page during render.
const readStoredTab = (): string => {
  try {
    const v = localStorage.getItem(TAB_STORAGE_KEY);
    return v === 'snippets' || v === 'prompts' || v === 'commands' ? v : 'commands';
  } catch {
    return 'commands';
  }
};

const Library = () => {
  // Deep links: /library?tab=snippets&snippet=12 and /library?prompt=7.
  // TagView links here by id, so the target has to survive into the tab.
  const [searchParams, setSearchParams] = useSearchParams();
  const paramTab = searchParams.get('tab');
  const paramPrompt = searchParams.get('prompt');
  const paramSnippet = searchParams.get('snippet');

  const [activeTab, setActiveTab] = useState<string>(() => {
    if (paramTab === 'snippets' || paramTab === 'prompts' || paramTab === 'commands') return paramTab;
    if (paramSnippet) return 'snippets';
    if (paramPrompt) return 'prompts';
    return readStoredTab();
  });

  // Same-path navigation (⌘K → Commands while already on /library) keeps this
  // component mounted, so follow ?tab= when it changes after the first render.
  useEffect(() => {
    if (paramTab === 'snippets' || paramTab === 'prompts' || paramTab === 'commands') {
      setActiveTab(paramTab);
      try { localStorage.setItem(TAB_STORAGE_KEY, paramTab); } catch { /* ignore */ }
    }
  }, [paramTab]);

  const handleTabChange = (value: string) => {
    setActiveTab(value);
    try { localStorage.setItem(TAB_STORAGE_KEY, value); } catch { /* ignore */ }
    // Drop a stale deep-link target when the user navigates away by hand.
    if (paramPrompt || paramSnippet || paramTab) setSearchParams({}, { replace: true });
  };

  return (
    <PageShell
      hideSearch
      title="Library"
      subtitle={
        activeTab === 'snippets' ? 'Code and env files, in project folders'
        : activeTab === 'commands' ? 'Each project’s commands and saved text, one tap to copy'
        : 'Text, keys and prompts you copy, in folders'
      }
      icon={LibraryIcon}
    >
      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList className="mb-6 grid h-auto w-full grid-cols-3 gap-1 rounded-md bg-secondary p-1 sm:inline-grid sm:w-auto">
          <TabsTrigger
            value="commands"
            className="h-[40px] gap-2 rounded-sm text-muted-foreground sm:h-[36px] data-[state=active]:bg-background data-[state=active]:text-foreground"
          >
            <Terminal className="hidden h-4 w-4 sm:block" aria-hidden />
            Commands
          </TabsTrigger>
          <TabsTrigger
            value="snippets"
            className="h-[40px] gap-2 rounded-sm text-muted-foreground sm:h-[36px] data-[state=active]:bg-background data-[state=active]:text-foreground"
          >
            <Code className="hidden h-4 w-4 sm:block" aria-hidden />
            Snippets
          </TabsTrigger>
          <TabsTrigger
            value="prompts"
            className="h-[40px] gap-2 rounded-sm text-muted-foreground sm:h-[36px] data-[state=active]:bg-background data-[state=active]:text-foreground"
          >
            <MessageSquare className="hidden h-4 w-4 sm:block" aria-hidden />
            Saved text
          </TabsTrigger>
        </TabsList>

        <TabsContent value="prompts">
          <PromptsTab focusId={paramPrompt ? Number(paramPrompt) : null} onOpenCommands={() => handleTabChange('commands')} />
        </TabsContent>

        <TabsContent value="snippets">
          <SnippetsTab focusId={paramSnippet ? Number(paramSnippet) : null} />
        </TabsContent>

        <TabsContent value="commands">
          <CommandsTab />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
};

// Always fetch the FULL set; category/search/tag filtering is client-side so the
// category tabs stay stable (filtering used to re-query by category and then
// derive the tab list from the filtered result — which made the other tabs vanish).
async function loadPrompts(): Promise<Prompt[]> {
  // Tags embedded in the same request — previously a second, sequential
  // `prompt_tags … .in('prompt_id', <every id>)` round trip (audit P-01).
  const { data, error } = await supabase
    .from('prompts')
    .select('*, prompt_tags(tags(*))')
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data || []).map(({ prompt_tags, ...prompt }) => ({
    ...prompt,
    tags: ((prompt_tags ?? []) as unknown as { tags: Tag | null }[])
      .map((pt) => pt.tags)
      .filter((t): t is Tag => !!t),
  })) as Prompt[];
}

type PromptSort = 'newest' | 'oldest' | 'title';

const PromptsTab = ({ focusId, onOpenCommands }: { focusId: number | null; onOpenCommands: () => void }) => {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  // React Query keeps both tabs warm across switches — Radix unmounts the
  // inactive TabsContent, so useState+useEffect refetched everything each time.
  const { data: prompts = [], isLoading: promptsLoading } = useQuery({
    queryKey: ['prompts'],
    queryFn: loadPrompts,
  });
  // The projects (snippet_folders; same key as Commands and Snippets). Saved text whose
  // folder has a project's name is shown with that project on the Commands tab
  // (lib/project-items), so this tab's folders leave it out. Search and deep links still
  // reach it here, and nothing is moved: the match is by name at read time.
  const { data: projects = [], isLoading: projectsLoading } = useQuery({
    queryKey: ['snippetFolders'],
    queryFn: fetchFolders,
  });
  // Wait for both, or project-bound items would show for a beat and then vanish.
  const loading = promptsLoading || projectsLoading;
  const boundIds = useMemo(
    () => new Set(prompts.filter(p => projectForCategory(p.category, projects)).map(p => p.id)),
    [prompts, projects],
  );
  const ownPrompts = useMemo(() => prompts.filter(p => !boundIds.has(p.id)), [prompts, boundIds]);
  const [newFolder, setNewFolder] = useState(false);
  const { data: availableTags = [] } = useQuery({
    queryKey: ['tags'],
    queryFn: fetchUserTags,
  });

  const refreshPrompts = () => queryClient.invalidateQueries({ queryKey: ['prompts'] });
  const refreshTags = () => queryClient.invalidateQueries({ queryKey: ['tags'] });
  /** Patch one prompt in the cache — avoids a full refetch for a toggle. */
  const patchPrompt = (id: number, patch: Partial<Prompt>) =>
    queryClient.setQueryData<Prompt[]>(['prompts'], (old) =>
      (old || []).map(p => (p.id === id ? { ...p, ...patch } : p)));

  const [activeFilter, setActiveFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [sortBy, setSortBy] = useState<PromptSort>('newest');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingPrompt, setEditingPrompt] = useState<Prompt | null>(null);
  const [formData, setFormData] = useState({ title: "", prompt_text: "", category: "" });
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: number | null }>({ open: false, id: null });
  const [movePrompt, setMovePrompt] = useState<Prompt | null>(null);

  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [formTags, setFormTags] = useState<Tag[]>([]);
  const [editingPromptTags, setEditingPromptTags] = useState<Tag[]>([]);

  const categories = useMemo(
    () => Array.from(new Set(
      ownPrompts.map(p => p.category?.trim()).filter((c): c is string => !!c),
    )),
    [ownPrompts],
  );

  // Deep link from TagView: /library?prompt=<id> scrolls to and highlights it.
  useEffect(() => {
    if (!focusId || loading) return;
    const el = document.getElementById(`prompt-${focusId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('ring-2', 'ring-inset', 'ring-primary');
    const t = setTimeout(() => el.classList.remove('ring-2', 'ring-inset', 'ring-primary'), 2000);
    return () => clearTimeout(t);
  }, [focusId, loading, prompts]);

  /** Resolve any unsaved (negative-id) tags to real rows, then link them. */
  const persistTags = async (promptId: number, tags: Tag[]) => {
    const resolved: Tag[] = [];
    for (const tag of tags) {
      resolved.push(tag.id < 0 ? await createTag(tag.name, tag.color) : tag);
    }
    await setPromptTags(promptId, resolved.map(t => t.id));
  };

  // An item saved into a project's folder leaves this tab's list, so say where it went.
  const projectToast = (category: string) => {
    const project = projectForCategory(category, projects);
    if (!project) return {};
    return {
      description: `It’s with ${project.name} on the Commands tab.`,
      action: <ToastAction altText="Open Commands" onClick={onOpenCommands}>Open</ToastAction>,
    };
  };

  const handleCreatePrompt = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;

      if (!user) throw new Error('User not authenticated');

      const { data: newPrompt, error } = await supabase
        .from('prompts')
        .insert([{
          title: formData.title,
          prompt_text: formData.prompt_text,
          // Store NULL rather than '' for "no category" so the column has one
          // representation of empty instead of two.
          category: formData.category.trim() || null,
          user_id: user.id,
        }])
        .select()
        .single();

      if (error) throw error;

      if (formTags.length > 0 && newPrompt) await persistTags(newPrompt.id, formTags);

      closeModal();
      refreshPrompts();
      refreshTags();
      toast({ title: 'Saved text added', ...projectToast(formData.category) });
    } catch (err) {
      toast({ title: 'Couldn’t add the saved text', description: 'Check your connection and try again.', variant: 'destructive' });
    }
  };

  const handleUpdatePrompt = async () => {
    if (!editingPrompt) return;

    try {
      const { error } = await supabase
        .from('prompts')
        .update({
          title: formData.title,
          prompt_text: formData.prompt_text,
          category: formData.category.trim() || null,
        })
        .eq('id', editingPrompt.id);

      if (error) throw error;

      await persistTags(editingPrompt.id, editingPromptTags);

      const wasBound = boundIds.has(editingPrompt.id);
      closeModal();
      refreshPrompts();
      refreshTags();
      toast({ title: 'Saved text updated', ...(wasBound ? {} : projectToast(formData.category)) });
    } catch (err) {
      toast({ title: 'Couldn’t save the changes', description: 'Check your connection and try again.', variant: 'destructive' });
    }
  };

  const handleDeletePrompt = async () => {
    const id = deleteConfirm.id;
    if (!id) return;

    try {
      const { error } = await supabase.from('prompts').delete().eq('id', id);
      if (error) throw error;

      queryClient.setQueryData<Prompt[]>(['prompts'], (old) => (old || []).filter(p => p.id !== id));
      toast({ title: 'Saved text deleted' });
    } catch (err) {
      toast({ title: 'Couldn’t delete it', description: 'Check your connection and try again.', variant: 'destructive' });
    } finally {
      setDeleteConfirm({ open: false, id: null });
    }
  };

  // {{variable}} templating: prompts may contain placeholders like {{topic}}.
  // Copying such a prompt opens a fill-in dialog instead of copying verbatim.
  const [varFill, setVarFill] = useState<{ promptText: string; id: number; vars: string[] } | null>(null);
  const [varValues, setVarValues] = useState<Record<string, string>>({});

  const extractVars = (text: string): string[] =>
    [...new Set(Array.from(text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g), (m) => m[1]))];

  const writeToClipboard = async (text: string, id: number) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
      toast({ title: 'Copied' });
    } catch (err) {
      toast({ title: 'Error', description: 'Clipboard copy failed.', variant: 'destructive' });
    }
  };

  const handleCopyPrompt = async (promptText: string, id: number) => {
    const vars = extractVars(promptText);
    if (vars.length > 0) {
      setVarValues({});
      setVarFill({ promptText, id, vars });
      return;
    }
    await writeToClipboard(promptText, id);
  };

  const handleCopyWithValues = async () => {
    if (!varFill) return;
    const filled = varFill.promptText.replace(
      /\{\{\s*([^{}]+?)\s*\}\}/g,
      (match, name: string) => varValues[name]?.trim() || match,
    );
    await writeToClipboard(filled, varFill.id);
    setVarFill(null);
  };

  const handleToggleFavorite = async (prompt: Prompt) => {
    const next = !prompt.is_favorited;
    patchPrompt(prompt.id, { is_favorited: next });  // optimistic
    const { error } = await supabase.from('prompts').update({ is_favorited: next }).eq('id', prompt.id);
    if (error) {
      patchPrompt(prompt.id, { is_favorited: !next }); // roll back
      toast({ title: 'Error', description: 'Could not update favorite status.', variant: 'destructive' });
    }
  };

  const handleTogglePin = async (prompt: Prompt) => {
    const next = !prompt.is_pinned;
    patchPrompt(prompt.id, { is_pinned: next });
    const { error } = await supabase.from('prompts').update({ is_pinned: next }).eq('id', prompt.id);
    if (error) {
      patchPrompt(prompt.id, { is_pinned: !next });
      toast({ title: 'Error', description: 'Could not update pin status.', variant: 'destructive' });
    }
  };

  const [promptSaving, setPromptSaving] = useState(false);
  // Prompt cards whose masked secrets he chose to show (this visit only).
  const [revealedPromptIds, setRevealedPromptIds] = useState<Set<number>>(() => new Set());
  const toggleRevealPrompt = (id: number) => setRevealedPromptIds(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const promptSavingRef = useRef(false);

  const handleEditPrompt = (prompt: Prompt) => {
    setNewFolder(false);
    setEditingPrompt(prompt);
    // The prompt already carries its tags. They used to come from a second fetch,
    // and saving before it landed (or after it failed) saved "no tags".
    setEditingPromptTags(prompt.tags ?? []);
    setFormData({ title: prompt.title, prompt_text: prompt.prompt_text, category: prompt.category || "" });
    setIsModalOpen(true);
  };

  const openCreateModal = () => {
    setNewFolder(false);
    setEditingPrompt(null);
    setEditingPromptTags([]);
    // Adding from inside a folder files it there.
    setFormData({ title: "", prompt_text: "", category: activeFilter !== 'All' && !favOnly ? activeFilter : "" });
    setFormTags([]);
    setIsModalOpen(true);
  };

  /**
   * Full reset. This must run for EVERY close path — Esc, backdrop click and the
   * ✕ all go through Dialog's onOpenChange, which previously only flipped
   * `isModalOpen`. `editingPrompt` survived, so the next "Add Prompt" reopened
   * in edit mode pre-filled with the last prompt, and saving overwrote it.
   */
  const closeModal = () => {
    setIsModalOpen(false);
    setEditingPrompt(null);
    setFormData({ title: "", prompt_text: "", category: "" });
    setFormTags([]);
    setEditingPromptTags([]);
  };

  // Per-category counts for the filter tabs (from the full set).
  const categoryCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of ownPrompts) {
      const c = p.category?.trim();
      if (c) m.set(c, (m.get(c) || 0) + 1);
    }
    return m;
  }, [ownPrompts]);

  // A deep link (Dashboard, Tags, Commands' "Open in Saved text") to an item that lives
  // with a project: show it in All so it can still be edited here.
  const focusBound = focusId != null && boundIds.has(focusId) ? prompts.find(p => p.id === focusId) : undefined;

  const filteredPrompts = useMemo(() => {
    let list: Prompt[];
    if (searchQuery.trim()) {
      // Search looks in every folder, the projects' ones included (the title says so).
      // Every word, anywhere in the title, text or folder ("financedb tail" finds tail 300).
      const qWords = searchQuery.trim().toLowerCase().split(/\s+/);
      list = prompts.filter(p => {
        const hay = `${p.title}\n${p.prompt_text}\n${p.category ?? ''}`.toLowerCase();
        return qWords.every(w => hay.includes(w));
      });
    } else {
      list = ownPrompts;
      if (activeFilter !== 'All') list = list.filter(p => (p.category?.trim() || '') === activeFilter);
      if (favOnly) list = list.filter(p => p.is_favorited);
      if (focusBound && activeFilter === 'All' && !favOnly) list = [...list, focusBound];
    }
    if (selectedTags.length > 0) {
      list = list.filter(prompt => {
        const promptTagNames = prompt.tags?.map(t => t.name) || [];
        return selectedTags.every(tag => promptTagNames.includes(tag));
      });
    }

    // Sort here rather than in the JSX — this used to run .slice().sort() on
    // every render, including every keystroke in the search box.
    const bySort = (a: Prompt, b: Prompt) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      const at = new Date(a.created_at).getTime();
      const bt = new Date(b.created_at).getTime();
      return sortBy === 'oldest' ? at - bt : bt - at;
    };
    return [...list].sort(
      (a, b) => (b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0) || bySort(a, b),
    );
  }, [prompts, ownPrompts, focusBound, activeFilter, favOnly, searchQuery, selectedTags, sortBy]);

  const favCount = useMemo(() => ownPrompts.filter(p => p.is_favorited).length, [ownPrompts]);
  const boundCount = boundIds.size;

  // One save at a time: a double tap on Create made two prompts.
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (promptSavingRef.current) return;
    promptSavingRef.current = true;
    setPromptSaving(true);
    try {
      if (editingPrompt) await handleUpdatePrompt();
      else await handleCreatePrompt();
    } finally {
      promptSavingRef.current = false;
      setPromptSaving(false);
    }
  };

  const sortLabel = sortBy === 'title' ? 'Title A–Z' : sortBy === 'oldest' ? 'Oldest first' : 'Newest first';
  const searching = searchQuery.trim().length > 0;
  const folderTitle = searching ? 'Results in every folder' : favOnly ? 'Favorites' : activeFilter === 'All' ? 'All saved text' : activeFilter;
  const choose = (f: string, fav = false) => { setActiveFilter(f); setFavOnly(fav); };
  const clearFilters = () => { setActiveFilter('All'); setFavOnly(false); setSearchQuery(''); setSelectedTags([]); };

  // The folders, as a rail from the iPad up and as pills on a phone (UI-RULES §8).
  const folders: { key: string; label: string; count: number; fav?: boolean }[] = [
    { key: 'All', label: 'All', count: ownPrompts.length },
    { key: 'All', label: 'Favorites', count: favCount, fav: true },
    ...categories.map((c) => ({ key: c, label: c, count: categoryCounts.get(c) || 0 })),
  ];
  // The folder picker: projects first (the item then shows in Commands), then this
  // tab's own folders. A stored folder name missing from both stays selectable.
  const formProject = projectForCategory(formData.category, projects);
  const projectOptions = [...projects.map(f => f.name)].sort((a, b) => a.localeCompare(b));
  const folderOptions = [...categories].sort((a, b) => a.localeCompare(b));
  const current = formData.category.trim();
  if (!newFolder && current && !projectOptions.includes(current) && !folderOptions.includes(current)) {
    (formProject ? projectOptions : folderOptions).push(current);
  }
  const isSelected = (f: { key: string; fav?: boolean }) => !searching && (f.fav ? favOnly : !favOnly && activeFilter === f.key);

  return (
    <>
      <div className="mb-4 flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search saved text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 pr-10"
            aria-label="Search saved text"
          />
          {searchQuery && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setSearchQuery('')}
              className="absolute right-0.5 top-1/2 -translate-y-1/2 text-muted-foreground"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
        {availableTags.length > 0 && prompts.length > 0 && (
          <TagFilter
            availableTags={availableTags}
            selectedTags={selectedTags}
            onChange={setSelectedTags}
            align="end"
            className="shrink-0"
            buttonClassName="h-[40px]"
          />
        )}
        {/* Close through closeModal() on every path, not just Cancel. */}
        <Dialog open={isModalOpen} onOpenChange={(open) => { if (open) openCreateModal(); else closeModal(); }}>
          <DialogTrigger asChild>
            <Button className="shrink-0" aria-label="Add saved text">
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">Add saved text</span>
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-[500px] md:max-w-2xl">
            <DialogHeader>
              <DialogTitle>
                {editingPrompt ? 'Edit saved text' : 'Add saved text'}
              </DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="title">Title</Label>
                <Input
                  id="title"
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  placeholder="e.g. Staging DB URL"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="prompt_text">Text</Label>
                <Textarea
                  id="prompt_text"
                  value={formData.prompt_text}
                  onChange={(e) => setFormData({ ...formData, prompt_text: e.target.value })}
                  placeholder="The text, key or prompt to keep"
                  rows={6}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="category">Folder</Label>
                <Select
                  value={newFolder ? '__new' : (formData.category.trim() || '__none')}
                  onValueChange={(v) => {
                    if (v === '__new') { setNewFolder(true); setFormData({ ...formData, category: '' }); return; }
                    setNewFolder(false);
                    setFormData({ ...formData, category: v === '__none' ? '' : v });
                  }}
                >
                  <SelectTrigger id="category"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">No folder</SelectItem>
                    {projectOptions.length > 0 && (
                      <SelectGroup>
                        <SelectLabel>Projects, shown in Commands</SelectLabel>
                        {projectOptions.map(n => <SelectItem key={`p-${n}`} value={n}>{n}</SelectItem>)}
                      </SelectGroup>
                    )}
                    {folderOptions.length > 0 && (
                      <SelectGroup>
                        <SelectLabel>Saved text folders</SelectLabel>
                        {folderOptions.map(n => <SelectItem key={`f-${n}`} value={n}>{n}</SelectItem>)}
                      </SelectGroup>
                    )}
                    <SelectItem value="__new">New folder…</SelectItem>
                  </SelectContent>
                </Select>
                {newFolder && (
                  <Input
                    aria-label="New folder name"
                    value={formData.category}
                    onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                    placeholder="Folder name"
                    autoFocus
                  />
                )}
                <p className="text-caption text-muted-foreground">
                  {formProject ? `Shown with ${formProject.name} on the Commands tab.` : 'Shown here in Saved text.'}
                </p>
              </div>
              <div className="space-y-2">
                <Label>Tags</Label>
                <CompactTagSelector
                  selectedTags={editingPrompt ? editingPromptTags : formTags}
                  onChange={editingPrompt ? setEditingPromptTags : setFormTags}
                  availableTags={availableTags}
                  maxTags={3}
                />
              </div>
              <div className="flex justify-end gap-2 pt-4">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={closeModal}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={promptSaving}>
                  {promptSaving ? 'Saving…' : editingPrompt ? 'Save' : 'Add saved text'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {loading ? (
        <div className="md:grid md:grid-cols-[13rem_1fr] md:gap-6 lg:grid-cols-[15rem_1fr]">
          <div className="hidden space-y-2 md:block">
            {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
          </div>
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-16 w-full" />)}
          </div>
        </div>
      ) : prompts.length === 0 ? (
        <EmptyState
          icon={MessageSquare}
          title="Nothing saved yet"
          description="Keep text, keys and prompts you reuse here, one tap from the clipboard. Use Add saved text above."
        />
      ) : (
        <div className="md:grid md:grid-cols-[13rem_1fr] md:items-start md:gap-6 lg:grid-cols-[15rem_1fr]">
          {/* Folders: a rail from the iPad up. */}
          <nav aria-label="Folders" className="hidden md:sticky md:top-4 md:block md:max-h-[calc(100dvh-2rem)] md:overflow-y-auto">
            <ul className="space-y-1">
              {folders.map((f) => (
                <li key={f.label}>
                  <button
                    type="button"
                    onClick={() => { setSearchQuery(''); choose(f.key, !!f.fav); }}
                    aria-current={isSelected(f) ? 'true' : undefined}
                    className={cn(
                      'flex h-10 w-full items-center gap-3 rounded-sm px-3 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isSelected(f) ? 'bg-primary/10 font-semibold text-foreground' : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
                    )}
                  >
                    {f.fav ? <Star className="h-4 w-4 shrink-0" aria-hidden /> : <Folder className="h-4 w-4 shrink-0" aria-hidden />}
                    <span className="min-w-0 flex-1 truncate">{f.label}</span>
                    <span className="shrink-0 text-caption tabular-nums text-muted-foreground">{f.count}</span>
                  </button>
                </li>
              ))}
            </ul>
            {boundCount > 0 && (
              <p className="mt-3 px-3 text-caption text-muted-foreground">
                {boundCount} more {boundCount === 1 ? 'is' : 'are'} kept with {boundCount === 1 ? 'its project' : 'their projects'} in{' '}
                <button type="button" onClick={onOpenCommands} className="rounded-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Commands</button>.
              </p>
            )}
          </nav>

          <section className="min-w-0" aria-label={folderTitle}>
            {/* Folders: pills on a phone. */}
            <div className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 [scrollbar-width:none] md:hidden [&::-webkit-scrollbar]:hidden" role="group" aria-label="Folders">
              {folders.map((f) => (
                <button key={f.label} type="button" aria-pressed={isSelected(f)} onClick={() => choose(f.key, !!f.fav)} className={filterPill(isSelected(f))}>
                  {f.fav && <Star className={cn('h-3.5 w-3.5', favOnly && 'fill-current')} aria-hidden />}
                  {f.label} <span className="tabular-nums text-muted-foreground">{f.count}</span>
                </button>
              ))}
            </div>

            <div className="mb-2 flex min-h-11 items-center gap-2">
              <h2 className="min-w-0 truncate text-h2 font-heading text-foreground">{folderTitle}</h2>
              <div className="flex-1" />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="shrink-0 text-muted-foreground" aria-label={`Sort: ${sortLabel}`}>
                    {sortLabel} <ChevronDown className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  {([['newest', 'Newest first'], ['oldest', 'Oldest first'], ['title', 'Title A–Z']] as const).map(([k, label]) => (
                    <DropdownMenuItem key={k} onClick={() => setSortBy(k)}>
                      <Check className={cn('h-4 w-4', sortBy !== k && 'invisible')} /> {label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {filteredPrompts.length === 0 && !searching && ownPrompts.length === 0 ? (
              <div className="rounded-md border border-border bg-card px-4 py-8 text-center">
                <p className="text-sm text-muted-foreground">Everything you’ve saved is kept with a project.</p>
                <Button variant="outline" className="mt-4" onClick={onOpenCommands}>Open Commands</Button>
              </div>
            ) : filteredPrompts.length === 0 ? (
              <div className="rounded-md border border-border bg-card px-4 py-8 text-center">
                <p className="text-sm text-muted-foreground">
                  {searching ? `Nothing matches ${quoted(searchQuery)}.` : 'Nothing here matches these filters.'}
                </p>
                <Button variant="outline" className="mt-4" onClick={clearFilters}>Clear filters</Button>
              </div>
            ) : (
              <ul className="overflow-hidden rounded-md border border-border bg-card">
                {filteredPrompts.map((prompt) => (
                  <ProjectItemRow
                    key={prompt.id}
                    id={`prompt-${prompt.id}`}
                    kind="text"
                    title={prompt.title}
                    text={prompt.prompt_text}
                    meta={activeFilter === 'All' || searching || favOnly ? prompt.category?.trim() || null : null}
                    pinned={!!prompt.is_pinned}
                    favorite={!!prompt.is_favorited}
                    revealed={revealedPromptIds.has(prompt.id)}
                    copied={copiedId === prompt.id}
                    onCopy={() => handleCopyPrompt(prompt.prompt_text, prompt.id)}
                    onToggleReveal={() => toggleRevealPrompt(prompt.id)}
                    footer={prompt.tags && prompt.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {prompt.tags.map(tag => <TagBadge key={tag.id} tag={tag} size="sm" />)}
                      </div>
                    )}
                    menu={
                      <>
                        <DropdownMenuItem onClick={() => handleToggleFavorite(prompt)}>
                          <Star className={cn('h-4 w-4', prompt.is_favorited && 'fill-current text-warning')} />
                          {prompt.is_favorited ? 'Remove from favorites' : 'Add to favorites'}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleTogglePin(prompt)}>
                          <Pin className={cn('h-4 w-4', prompt.is_pinned && 'fill-current')} /> {prompt.is_pinned ? 'Unpin' : 'Pin to top'}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleEditPrompt(prompt)}>
                          <Edit className="h-4 w-4" /> Edit
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setMovePrompt(prompt)}>
                          <Terminal className="h-4 w-4" /> Move to Commands
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => setDeleteConfirm({ open: true, id: prompt.id })} className="text-destructive focus:text-destructive">
                          <Trash2 className="h-4 w-4" /> Delete
                        </DropdownMenuItem>
                      </>
                    }
                  />
                ))}
              </ul>
            )}
            {boundCount > 0 && ownPrompts.length > 0 && (
              <p className="mt-3 text-caption text-muted-foreground md:hidden">
                {boundCount} more {boundCount === 1 ? 'is' : 'are'} kept with {boundCount === 1 ? 'its project' : 'their projects'} in{' '}
                <button type="button" onClick={onOpenCommands} className="inline-flex min-h-[44px] items-center rounded-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Commands</button>.
              </p>
            )}
          </section>
        </div>
      )}

      <ConfirmDialog
        open={deleteConfirm.open}
        onOpenChange={(open) => setDeleteConfirm({ open, id: null })}
        onConfirm={handleDeletePrompt}
        title="Delete saved text"
        description={`Delete ${quoted(prompts.find((p) => p.id === deleteConfirm.id)?.title, 'this saved text')}? This can’t be undone.`}
      />

      <MoveToCommandsDialog
        prompt={movePrompt}
        onOpenChange={(open) => { if (!open) setMovePrompt(null); }}
      />

      {/* Fill-in dialog for {{variable}} prompts */}
      <Dialog open={!!varFill} onOpenChange={(open) => { if (!open) setVarFill(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Fill in the blanks</DialogTitle>
            <DialogDescription>This prompt has {varFill?.vars.length} variable{(varFill?.vars.length || 0) > 1 ? 's' : ''} — set them before copying.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            {varFill?.vars.map((v) => (
              <div key={v} className="space-y-1.5">
                <Label htmlFor={`var-${v}`} className="font-mono text-xs text-primary">{`{{${v}}}`}</Label>
                <Input
                  id={`var-${v}`}
                  value={varValues[v] || ''}
                  onChange={(e) => setVarValues((prev) => ({ ...prev, [v]: e.target.value }))}
                  placeholder={v}
                  autoFocus={v === varFill.vars[0]}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleCopyWithValues(); }}
                />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setVarFill(null)}>Cancel</Button>
            <Button onClick={handleCopyWithValues}>
              <Copy className="h-4 w-4 mr-1.5" /> Copy filled prompt
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

const UNFILED_KEY = 'unfiled';

const SnippetsTab = ({ focusId }: { focusId: number | null }) => {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: snippets = [], isLoading: loading } = useQuery({
    queryKey: ['snippets'],
    queryFn: fetchSnippets,
  });
  const { data: folders = [] } = useQuery({
    queryKey: ['snippetFolders'],
    queryFn: fetchFolders,
  });
  const { data: availableTags = [] } = useQuery({
    queryKey: ['tags'],
    queryFn: fetchUserTags,
  });

  const setSnippetsCache = (fn: (old: CodeSnippet[]) => CodeSnippet[]) =>
    queryClient.setQueryData<CodeSnippet[]>(['snippets'], (old) => fn(old || []));
  const setFoldersCache = (fn: (old: SnippetFolder[]) => SnippetFolder[]) =>
    queryClient.setQueryData<SnippetFolder[]>(['snippetFolders'], (old) => fn(old || []));
  const refreshSnippets = () => queryClient.invalidateQueries({ queryKey: ['snippets'] });
  const refreshTags = () => queryClient.invalidateQueries({ queryKey: ['tags'] });

  const [selectedSnippet, setSelectedSnippet] = useState<CodeSnippet | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [favOnly, setFavOnly] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: number | null }>({ open: false, id: null });
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [revealSecret, setRevealSecret] = useState(false);

  // Search scans every snippet's full body, so debounce it — this used to run
  // over the whole library on every keystroke.
  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(searchInput), 180);
    return () => clearTimeout(t);
  }, [searchInput]);

  const [formData, setFormData] = useState<{ title: string; code: string; language: string; folder_id: number | null; filename: string; description: string }>({
    title: '', code: '', language: 'javascript', folder_id: null, filename: '', description: '',
  });

  const [folderModal, setFolderModal] = useState<{ open: boolean; mode: 'create' | 'edit'; id: number | null; name: string; color: string }>({
    open: false, mode: 'create', id: null, name: '', color: TAG_COLORS[0].value,
  });
  const [folderDeleteConfirm, setFolderDeleteConfirm] = useState<{ open: boolean; id: number | null }>({ open: false, id: null });

  const [formTags, setFormTags] = useState<Tag[]>([]);

  // Auto-select: the deep-link target (once per link), else — on md+ only, where
  // the list sits beside the detail pane — the first snippet. On a phone the list
  // IS the landing view: this effect re-runs whenever `selectedSnippet` goes null,
  // so it used to re-select snippets[0] the instant "Back to files" cleared it, and
  // the file list could never be reached (audit F-B01).
  const isDesktopPane = useMediaQuery('(min-width: 768px)');
  const focusHandledRef = useRef<number | null>(null);
  useEffect(() => {
    if (loading || selectedSnippet || isCreating || isEditing) return;
    if (snippets.length === 0) return;
    const target = focusId && focusHandledRef.current !== focusId
      ? snippets.find(s => s.id === focusId)
      : null;
    if (target) {
      focusHandledRef.current = focusId;
      setSelectedSnippet(target);
    } else if (isDesktopPane) {
      setSelectedSnippet(snippets[0]);
    }
  }, [loading, snippets, focusId, selectedSnippet, isCreating, isEditing, isDesktopPane]);

  // Reset the secret-reveal toggle whenever the viewed snippet changes.
  useEffect(() => {
    setRevealSecret(false);
  }, [selectedSnippet?.id]);

  // Pre-lowercased haystack per snippet, rebuilt only when the list changes —
  // not on every keystroke, which is what `s.code.toLowerCase()` inside the
  // filter used to do across the entire library.
  const haystacks = useMemo(() => {
    const m = new Map<number, string>();
    for (const s of snippets) {
      m.set(s.id, [s.title, s.language, s.filename || '', s.description || '', s.code]
        .join('\n').toLowerCase());
    }
    return m;
  }, [snippets]);

  const filteredSnippets = useMemo(() => {
    let list = snippets;
    if (favOnly) list = list.filter(s => s.is_favorited);
    if (selectedTags.length > 0) {
      list = list.filter(s => {
        const names = s.tags?.map(t => t.name) || [];
        return selectedTags.every(t => names.includes(t));
      });
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) { const qWords = q.split(/\s+/); list = list.filter(s => qWords.every(w => (haystacks.get(s.id) || '').includes(w))); }
    return list;
  }, [snippets, searchQuery, haystacks, favOnly, selectedTags]);

  const favCount = useMemo(() => snippets.filter(s => s.is_favorited).length, [snippets]);

  // Group snippets by folder. Every folder is shown (even when empty) so empty
  // projects are visible; "Unfiled" only appears when it has files. While
  // searching, folders with no matching files are hidden.
  const groups = useMemo(() => {
    const byFolder = new Map<number, CodeSnippet[]>();
    const unfiled: CodeSnippet[] = [];
    const sorted = [...filteredSnippets].sort((a, b) => (b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0));
    for (const s of sorted) {
      if (s.folder_id && folders.some(f => f.id === s.folder_id)) {
        if (!byFolder.has(s.folder_id)) byFolder.set(s.folder_id, []);
        byFolder.get(s.folder_id)!.push(s);
      } else {
        unfiled.push(s);
      }
    }

    const result: { key: string; name: string; color: string | null; folder: SnippetFolder | null; items: CodeSnippet[] }[] = [];
    for (const folder of folders) {
      const items = byFolder.get(folder.id) || [];
      if (searchQuery.trim() && items.length === 0) continue;
      result.push({ key: String(folder.id), name: folder.name, color: folder.color ?? null, folder, items });
    }
    if (unfiled.length > 0) {
      result.push({ key: UNFILED_KEY, name: 'Unfiled', color: null, folder: null, items: unfiled });
    }
    return result;
  }, [filteredSnippets, folders, searchQuery]);

  const toggleGroup = (key: string) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const fileLabel = (s: CodeSnippet) => (s.filename && s.filename.trim()) || s.title;
  const langShort = (lang: string) => (LANGUAGE_EXTENSIONS[lang] || '').replace('.', '').toUpperCase() || lang.toUpperCase();

  const handleCreate = async () => {
    if (!formData.title.trim() || !formData.code.trim()) {
      toast({ title: 'Error', description: 'Title and code are required.', variant: 'destructive' });
      return;
    }

    try {
      const newSnippet = await createSnippet(
        {
          title: formData.title,
          code: formData.code,
          language: formData.language,
          folder_id: formData.folder_id,
          filename: formData.filename.trim() || null,
          description: formData.description.trim() || null,
        },
        formTags
      );
      setIsCreating(false);
      resetForm();
      await refreshSnippets();
      refreshTags();
      setSelectedSnippet({ ...newSnippet, tags: formTags });
      toast({ title: 'Created', description: 'Code snippet created successfully.' });
    } catch (err) {
      toast({ title: 'Error', description: 'Failed to create snippet.', variant: 'destructive' });
    }
  };

  const handleUpdate = async () => {
    if (!selectedSnippet) return;

    try {
      const patch = {
        title: formData.title,
        code: formData.code,
        language: formData.language,
        folder_id: formData.folder_id,
        filename: formData.filename.trim() || null,
        description: formData.description.trim() || null,
      };
      await updateSnippet(selectedSnippet.id, patch, formTags);
      setIsEditing(false);
      resetForm();
      await refreshSnippets();
      refreshTags();
      // Keep the viewer in sync with the edits (loadSnippets refreshes the list
      // but not the currently-selected object reference).
      setSelectedSnippet(prev => (prev ? { ...prev, ...patch, tags: formTags } : null));
      toast({ title: 'Updated', description: 'Code snippet updated successfully.' });
    } catch (err) {
      toast({ title: 'Error', description: 'Failed to update snippet.', variant: 'destructive' });
    }
  };

  const handleMoveSnippet = async (snippet: CodeSnippet, folderId: number | null) => {
    if ((snippet.folder_id ?? null) === folderId) return;
    try {
      await moveSnippetToFolder(snippet.id, folderId);
      setSnippetsCache(prev => prev.map(s => (s.id === snippet.id ? { ...s, folder_id: folderId } : s)));
      if (selectedSnippet?.id === snippet.id) {
        setSelectedSnippet(prev => (prev ? { ...prev, folder_id: folderId } : null));
      }
      const dest = folderId ? folders.find(f => f.id === folderId)?.name : 'Unfiled';
      toast({ title: 'Moved', description: `Moved to ${dest || 'folder'}.` });
    } catch (err) {
      toast({ title: 'Error', description: 'Failed to move snippet.', variant: 'destructive' });
    }
  };

  const openCreateFolder = () => setFolderModal({ open: true, mode: 'create', id: null, name: '', color: TAG_COLORS[0].value });
  const openEditFolder = (folder: SnippetFolder) => setFolderModal({ open: true, mode: 'edit', id: folder.id, name: folder.name, color: folder.color || TAG_COLORS[0].value });

  const saveFolder = async () => {
    const name = folderModal.name.trim();
    if (!name) {
      toast({ title: 'Error', description: 'Folder name is required.', variant: 'destructive' });
      return;
    }
    try {
      if (folderModal.mode === 'create') {
        const created = await createFolder(name, folderModal.color);
        setFoldersCache(prev => [...prev, created].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name)));
        // If a snippet form is open, drop the new file straight into this folder.
        if (isCreating || isEditing) setFormData(prev => ({ ...prev, folder_id: created.id }));
      } else if (folderModal.id) {
        const id = folderModal.id;
        await updateFolder(id, { name, color: folderModal.color });
        setFoldersCache(prev => prev.map(f => (f.id === id ? { ...f, name, color: folderModal.color } : f)));
      }
      setFolderModal({ open: false, mode: 'create', id: null, name: '', color: TAG_COLORS[0].value });
      toast({ title: folderModal.mode === 'create' ? 'Folder created' : 'Folder updated' });
    } catch (err) {
      const e = err as { code?: string; message?: string };
      const dup = e?.code === '23505' || (typeof e?.message === 'string' && e.message.toLowerCase().includes('duplicate'));
      toast({ title: 'Error', description: dup ? 'A folder with that name already exists.' : 'Failed to save folder.', variant: 'destructive' });
    }
  };

  const handleDeleteFolder = async () => {
    const id = folderDeleteConfirm.id;
    if (!id) return;
    try {
      await deleteFolder(id);
      setFoldersCache(prev => prev.filter(f => f.id !== id));
      // Files keep existing; the DB FK (ON DELETE SET NULL) moves them to Unfiled.
      setSnippetsCache(prev => prev.map(s => (s.folder_id === id ? { ...s, folder_id: null } : s)));
      if (selectedSnippet?.folder_id === id) {
        setSelectedSnippet(prev => (prev ? { ...prev, folder_id: null } : null));
      }
      toast({ title: 'Folder deleted', description: 'Files moved to Unfiled.' });
    } catch (err) {
      toast({ title: 'Error', description: 'Failed to delete folder.', variant: 'destructive' });
    } finally {
      setFolderDeleteConfirm({ open: false, id: null });
    }
  };

  const handleDelete = async () => {
    const id = deleteConfirm.id;
    if (!id) return;

    try {
      await deleteSnippet(id);
      if (selectedSnippet?.id === id) {
        setSelectedSnippet(null);
      }
      setSnippetsCache(prev => prev.filter(s => s.id !== id));
      toast({ title: 'Deleted', description: 'Code snippet deleted successfully.' });
    } catch (err) {
      toast({ title: 'Error', description: 'Failed to delete snippet.', variant: 'destructive' });
    } finally {
      setDeleteConfirm({ open: false, id: null });
    }
  };

  const handleCopy = async (code: string, id: number) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
      toast({ title: 'Copied', description: 'Code copied to clipboard.' });
    } catch (err) {
      toast({ title: 'Error', description: 'Clipboard copy failed.', variant: 'destructive' });
    }
  };

  const handleToggleFav = async (snippet: CodeSnippet) => {
    try {
      await toggleSnippetFavorite(snippet.id, !!snippet.is_favorited);
      setSnippetsCache(prev => prev.map(s => s.id === snippet.id ? { ...s, is_favorited: !s.is_favorited } : s));
      if (selectedSnippet?.id === snippet.id) {
        setSelectedSnippet(prev => prev ? { ...prev, is_favorited: !prev.is_favorited } : null);
      }
    } catch (err) {
      toast({ title: 'Error', description: 'Could not update favorite status.', variant: 'destructive' });
    }
  };

  const handleTogglePinSnippet = async (snippet: CodeSnippet) => {
    try {
      await toggleSnippetPin(snippet.id, !!snippet.is_pinned);
      setSnippetsCache(prev => prev.map(s => s.id === snippet.id ? { ...s, is_pinned: !s.is_pinned } : s));
      if (selectedSnippet?.id === snippet.id) {
        setSelectedSnippet(prev => prev ? { ...prev, is_pinned: !prev.is_pinned } : null);
      }
    } catch (err) {
      toast({ title: 'Error', description: 'Could not update pin status.', variant: 'destructive' });
    }
  };

  const startEditing = (snippet: CodeSnippet) => {
    setFormData({
      title: snippet.title,
      code: snippet.code,
      language: snippet.language,
      folder_id: snippet.folder_id ?? null,
      filename: snippet.filename || '',
      description: snippet.description || '',
    });
    setFormTags(snippet.tags || []);
    setIsEditing(true);
    setIsCreating(false);
  };

  const startCreating = (folderId: number | null = null) => {
    resetForm();
    setFormData(prev => ({ ...prev, folder_id: folderId }));
    setIsCreating(true);
    setIsEditing(false);
    setSelectedSnippet(null);
  };

  const resetForm = () => {
    setFormData({ title: '', code: '', language: 'javascript', folder_id: null, filename: '', description: '' });
    setFormTags([]);
  };

  const cancelForm = () => {
    setIsCreating(false);
    setIsEditing(false);
    resetForm();
    // Desktop only: on a phone, Back from the New File form goes to the file list.
    if (isDesktopPane && snippets.length > 0 && !selectedSnippet) {
      setSelectedSnippet(snippets[0]);
    }
  };

  if (loading) {
    return (
      <div className={`flex flex-col gap-4 md:flex-row ${PANE_HEIGHT_MD}`}>
        <div className="w-full md:w-64 flex-shrink-0 space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
        <div className="flex-1">
          <Skeleton className="h-64 w-full md:h-full" />
        </div>
      </div>
    );
  }

  // On mobile we show one pane at a time (master/detail). The detail pane
  // (preview, or the create/edit form) takes over the screen once something
  // is selected; a back button returns to the file list.
  const showDetail = isCreating || isEditing || !!selectedSnippet;

  // Masking is no longer keyed on language === 'env' alone — the same API key
  // pasted into a yaml/json/plaintext snippet used to render in full.
  const hasSecrets = !!selectedSnippet && looksLikeSecrets(selectedSnippet.code, selectedSnippet.language);

  return (
    <>
      <div className={cn("flex flex-col gap-4 md:flex-row", PANE_HEIGHT_MD)}>
        <div className={cn("w-full md:w-64 flex-shrink-0 border border-border rounded-lg overflow-hidden flex-col bg-card md:h-auto", PANE_HEIGHT, showDetail ? "hidden md:flex" : "flex")}>
          <div className="p-3 border-b border-border space-y-2">
            <div className="flex gap-2">
              <Button size="sm" className="flex-1" onClick={() => startCreating()}>
                <Plus className="h-4 w-4 mr-1" />
                New File
              </Button>
              <Button size="icon-sm" variant="outline" onClick={openCreateFolder} title="New folder" className="flex-shrink-0">
                <FolderPlus className="h-4 w-4" />
              </Button>
            </div>
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                placeholder="Search..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="h-9 md:h-8 pl-7 text-[16px] md:text-[14px]"
                aria-label="Search snippets"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => { setSearchInput(''); setSearchQuery(''); }}
                  className="absolute right-2 top-1/2 -translate-y-1/2"
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5 text-muted-foreground" />
                </button>
              )}
            </div>
            {/* Snippets support favourites and tags but had no way to filter by
                either — prompts had both. */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFavOnly(v => !v)}
                aria-pressed={favOnly}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] font-medium transition-colors',
                  favOnly
                    ? 'border-warning/40 bg-warning/15 text-warning'
                    : 'border-transparent bg-foreground/[0.05] text-muted-foreground hover:text-foreground',
                )}
              >
                <Star className={cn('h-3 w-3', favOnly && 'fill-current')} />
                Starred {favCount > 0 && <span className="tabular-nums opacity-70">{favCount}</span>}
              </button>
              {selectedTags.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedTags([])}
                  className="inline-flex items-center gap-1 rounded-full border border-transparent bg-primary/15 px-2 py-0.5 text-[12px] font-medium text-primary"
                >
                  <X className="h-3 w-3" /> {selectedTags.length} tag{selectedTags.length > 1 ? 's' : ''}
                </button>
              )}
            </div>
            {availableTags.length > 0 && (
              <TagFilter
                availableTags={availableTags}
                selectedTags={selectedTags}
                onChange={setSelectedTags}
              />
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {groups.length === 0 ? (
              <div className="text-center py-6 px-2">
                <p className="text-xs text-muted-foreground mb-2">
                  {searchQuery ? 'No matches found.' : folders.length === 0 ? 'No folders or files yet.' : 'No files yet.'}
                </p>
              </div>
            ) : (
              groups.map(group => {
                const collapsed = collapsedGroups.has(group.key);
                return (
                  <div key={group.key}>
                    <div className="flex items-center gap-0.5 rounded-md group/folder hover:bg-secondary/40">
                      <button
                        onClick={() => toggleGroup(group.key)}
                        className="flex items-center gap-1 flex-1 min-w-0 text-xs font-medium text-muted-foreground hover:text-foreground py-1.5 px-1"
                      >
                        {collapsed ? (
                          <ChevronRight className="h-3 w-3 flex-shrink-0" />
                        ) : (
                          <ChevronDown className="h-3 w-3 flex-shrink-0" />
                        )}
                        {group.folder ? (
                          <span className="h-2.5 w-2.5 rounded-sm flex-shrink-0" style={{ backgroundColor: group.color || 'hsl(var(--muted-foreground))' }} />
                        ) : (
                          <Folder className="h-3 w-3 flex-shrink-0" />
                        )}
                        <span className="truncate">{group.name}</span>
                        <span className="flex-shrink-0 opacity-70">({group.items.length})</span>
                      </button>
                      {group.folder && (
                        <div className="flex items-center opacity-0 group-hover/folder:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
                          <button
                            onClick={() => startCreating(group.folder!.id)}
                            className="p-1 text-muted-foreground hover:text-foreground"
                            title="Add file to folder"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button className="p-1 text-muted-foreground hover:text-foreground" title="Folder options">
                                <MoreVertical className="h-3.5 w-3.5" />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => openEditFolder(group.folder!)}>
                                <Pencil className="h-4 w-4 mr-2" /> Rename / recolor
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => setFolderDeleteConfirm({ open: true, id: group.folder!.id })}
                                className="text-destructive focus:text-destructive"
                              >
                                <Trash2 className="h-4 w-4 mr-2" /> Delete folder
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      )}
                    </div>

                    {!collapsed && (
                      <div className="ml-2 border-l border-border/60 pl-1">
                        {group.items.length === 0 ? (
                          <p className="text-[12px] text-muted-foreground italic px-2 py-1">Empty — add a file</p>
                        ) : group.items.map(snippet => {
                          const active = selectedSnippet?.id === snippet.id && !isCreating && !isEditing;
                          return (
                            <div
                              key={snippet.id}
                              className={`group/file flex items-center rounded-md border-l-2 transition-colors ${active ? 'bg-secondary border-primary' : 'border-transparent hover:bg-secondary/50'}`}
                            >
                              <button
                                onClick={() => {
                                  setSelectedSnippet(snippet);
                                  setIsCreating(false);
                                  setIsEditing(false);
                                  resetForm();
                                }}
                                className={`flex-1 min-w-0 text-left text-sm px-2 py-1.5 ${active ? 'text-foreground font-medium' : 'text-foreground'}`}
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  {snippet.is_pinned && <Pin className="h-3 w-3 flex-shrink-0 text-foreground" />}
                                  <span className="truncate flex-1">{fileLabel(snippet)}</span>
                                  <span className="text-[12px] font-mono text-muted-foreground flex-shrink-0">{langShort(snippet.language)}</span>
                                </div>
                              </button>
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  {/* Phone only: from md up the detail pane's ⋯ moves the file (one menu per action). */}
                                  <button
                                    className="mr-0.5 flex items-center justify-center p-1.5 text-muted-foreground hover:text-foreground touch:min-h-[44px] touch:min-w-[44px] md:hidden"
                                    aria-label={`Move ${fileLabel(snippet)} to a folder`}
                                  >
                                    <MoreVertical className="h-3.5 w-3.5" />
                                  </button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuLabel className="text-xs">Move to</DropdownMenuLabel>
                                  <DropdownMenuItem
                                    disabled={!snippet.folder_id}
                                    onClick={() => handleMoveSnippet(snippet, null)}
                                  >
                                    <Folder className="h-4 w-4 mr-2" /> Unfiled
                                  </DropdownMenuItem>
                                  {folders.map(f => (
                                    <DropdownMenuItem
                                      key={f.id}
                                      disabled={snippet.folder_id === f.id}
                                      onClick={() => handleMoveSnippet(snippet, f.id)}
                                    >
                                      <span className="h-2.5 w-2.5 rounded-sm mr-2 flex-shrink-0" style={{ backgroundColor: f.color || 'hsl(var(--muted-foreground))' }} />
                                      {f.name}
                                    </DropdownMenuItem>
                                  ))}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className={cn("flex-1 border border-border rounded-lg overflow-hidden flex-col bg-card md:h-auto", PANE_HEIGHT, showDetail ? "flex" : "hidden md:flex")}>
          {isCreating || isEditing ? (
            <div className="flex flex-col h-full">
              <div className="p-4 border-b border-border space-y-3">
                <div className="flex items-center gap-3">
                  <Button size="icon-sm" variant="ghost" onClick={cancelForm} className="md:hidden flex-shrink-0" aria-label="Back to files">
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Input
                    value={formData.title}
                    onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
                    placeholder="Snippet title"
                    className="flex-1 font-medium"
                  />
                  <Select
                    value={formData.language}
                    onValueChange={(val) => setFormData(prev => ({ ...prev, language: val }))}
                  >
                    <SelectTrigger className="w-40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SUPPORTED_LANGUAGES.map(lang => (
                        <SelectItem key={lang.value} value={lang.value}>
                          {lang.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-3">
                  {/* "New folder…" lives in the select (the sidebar keeps the one New folder button). */}
                  <Select
                    value={formData.folder_id == null ? 'none' : String(formData.folder_id)}
                    onValueChange={(val) => {
                      if (val === 'new') { openCreateFolder(); return; }
                      setFormData(prev => ({ ...prev, folder_id: val === 'none' ? null : Number(val) }));
                    }}
                  >
                    <SelectTrigger className="w-48">
                      <SelectValue placeholder="Folder" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No folder (Unfiled)</SelectItem>
                      {folders.map(f => (
                        <SelectItem key={f.id} value={String(f.id)}>{f.name}</SelectItem>
                      ))}
                      <SelectItem value="new">New folder…</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    value={formData.filename}
                    onChange={(e) => setFormData(prev => ({ ...prev, filename: e.target.value }))}
                    placeholder={`Filename (e.g. config${LANGUAGE_EXTENSIONS[formData.language] || ''})`}
                    className="flex-1 font-mono text-[16px] md:text-[14px]"
                  />
                </div>
                <Input
                  value={formData.description}
                  onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                  placeholder="Description (optional)"
                />
                <CompactTagSelector
                  selectedTags={formTags}
                  onChange={setFormTags}
                  availableTags={availableTags}
                  maxTags={3}
                />
              </div>

              <div className="flex-1 overflow-auto p-2">
                <Suspense fallback={codeFallback(formData.code)}>
                  <CodeEditor
                    value={formData.code}
                    language={formData.language}
                    onChange={(val) => setFormData(prev => ({ ...prev, code: val }))}
                    onSave={isEditing ? handleUpdate : handleCreate}
                    minHeight="100%"
                    className="h-full"
                  />
                </Suspense>
              </div>

              <div className="p-3 border-t border-border flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={cancelForm}>
                  Cancel
                </Button>
                <Button size="sm" onClick={isEditing ? handleUpdate : handleCreate}>
                  {isEditing ? 'Save Changes' : 'Create Snippet'}
                </Button>
              </div>
            </div>
          ) : selectedSnippet ? (
            <div className="flex flex-col h-full">
              <div className="p-4 border-b border-border">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <Button size="icon-sm" variant="ghost" onClick={() => setSelectedSnippet(null)} className="md:hidden flex-shrink-0" aria-label="Back to files">
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    {selectedSnippet.is_pinned && <Pin className="h-4 w-4 fill-current text-foreground flex-shrink-0" />}
                    {selectedSnippet.is_favorited && <Star className="h-4 w-4 fill-current text-warning flex-shrink-0" />}
                    <h2 className="text-lg font-semibold text-foreground truncate">
                      {selectedSnippet.title}
                    </h2>
                    {selectedSnippet.filename && (
                      <Badge variant="outline" className="font-mono text-xs">{selectedSnippet.filename}</Badge>
                    )}
                    <Badge variant="secondary">{getLanguageLabel(selectedSnippet.language)}</Badge>
                    {(() => {
                      const folder = selectedSnippet.folder_id ? folders.find(f => f.id === selectedSnippet.folder_id) : null;
                      return folder ? (
                        <Badge variant="outline" className="gap-1">
                          <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: folder.color || 'hsl(var(--muted-foreground))' }} />
                          {folder.name}
                        </Badge>
                      ) : null;
                    })()}
                    {selectedSnippet.category && (
                      <Badge variant="outline">{selectedSnippet.category}</Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleCopy(selectedSnippet.code, selectedSnippet.id)}
                    >
                      {copiedId === selectedSnippet.id ? (
                        <><Check className="h-4 w-4 mr-1" /> Copied</>
                      ) : (
                        <><Copy className="h-4 w-4 mr-1" /> Copy</>
                      )}
                    </Button>
                    {hasSecrets && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setRevealSecret(v => !v)}
                        title={revealSecret ? 'Hide values' : 'Reveal values'}
                      >
                        {revealSecret ? <><EyeOff className="h-4 w-4 mr-1" /> Hide</> : <><Eye className="h-4 w-4 mr-1" /> Reveal</>}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => startEditing(selectedSnippet)}
                    >
                      <Edit className="h-4 w-4 mr-1" /> Edit
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon-sm" variant="secondary" title="More actions">
                          <MoreVertical className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52">
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger>
                            <FolderInput className="h-4 w-4 mr-2" /> Move to folder
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent>
                            <DropdownMenuItem
                              disabled={!selectedSnippet.folder_id}
                              onClick={() => handleMoveSnippet(selectedSnippet, null)}
                            >
                              <Folder className="h-4 w-4 mr-2" /> Unfiled
                            </DropdownMenuItem>
                            {folders.map(f => (
                              <DropdownMenuItem
                                key={f.id}
                                disabled={selectedSnippet.folder_id === f.id}
                                onClick={() => handleMoveSnippet(selectedSnippet, f.id)}
                              >
                                <span className="h-2.5 w-2.5 rounded-sm mr-2 flex-shrink-0" style={{ backgroundColor: f.color || 'hsl(var(--muted-foreground))' }} />
                                {f.name}
                              </DropdownMenuItem>
                            ))}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={openCreateFolder}>
                              <FolderPlus className="h-4 w-4 mr-2" /> New folder…
                            </DropdownMenuItem>
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => handleToggleFav(selectedSnippet)}>
                          <Star className={`h-4 w-4 mr-2 ${selectedSnippet.is_favorited ? 'fill-current text-warning' : ''}`} />
                          {selectedSnippet.is_favorited ? 'Remove from favorites' : 'Add to favorites'}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleTogglePinSnippet(selectedSnippet)}>
                          <Pin className={`h-4 w-4 mr-2 ${selectedSnippet.is_pinned ? 'fill-current text-foreground' : ''}`} />
                          {selectedSnippet.is_pinned ? 'Unpin' : 'Pin'}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => setDeleteConfirm({ open: true, id: selectedSnippet.id })}
                          className="text-destructive focus:text-destructive"
                        >
                          <Trash2 className="h-4 w-4 mr-2" /> Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
                {selectedSnippet.description && (
                  <p className="text-sm text-muted-foreground mt-2">{selectedSnippet.description}</p>
                )}
                {hasSecrets && !revealSecret && (
                  <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1">
                    <EyeOff className="h-3 w-3" /> Values hidden — click the eye to reveal. Copy still copies the real values.
                  </p>
                )}
                {selectedSnippet.tags && selectedSnippet.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {selectedSnippet.tags.map(tag => (
                      <TagBadge key={tag.id} tag={tag} size="sm" />
                    ))}
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-auto p-2">
                <Suspense fallback={codeFallback(hasSecrets && !revealSecret ? maskSecrets(selectedSnippet.code, selectedSnippet.language) : selectedSnippet.code)}>
                  <CodeEditor
                    value={hasSecrets && !revealSecret ? maskSecrets(selectedSnippet.code, selectedSnippet.language) : selectedSnippet.code}
                    language={selectedSnippet.language}
                    readOnly
                    minHeight="100%"
                    className="h-full"
                  />
                </Suspense>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center">
              <div className="text-center">
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-2/15 text-accent-2">
                  <Code className="h-7 w-7" />
                </div>
                <p className="text-muted-foreground mb-4">
                  {snippets.length === 0
                    ? "No files yet. Create a folder for a project, then add files to it."
                    : "Select a file from the sidebar to view it."}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={deleteConfirm.open}
        onOpenChange={(open) => setDeleteConfirm({ open, id: null })}
        onConfirm={handleDelete}
        title="Delete Snippet"
        description={`Delete the snippet ${quoted(snippets.find((s) => s.id === deleteConfirm.id)?.title, 'this code snippet')}? This action cannot be undone.`}
      />

      <ConfirmDialog
        open={folderDeleteConfirm.open}
        onOpenChange={(open) => setFolderDeleteConfirm({ open, id: null })}
        onConfirm={handleDeleteFolder}
        title="Delete Folder"
        description={`Delete the folder ${quoted(folders.find((f) => f.id === folderDeleteConfirm.id)?.name, 'this folder')}? Its files and commands are kept and moved to Unfiled.`}
        confirmText="Delete folder"
      />

      <Dialog open={folderModal.open} onOpenChange={(o) => setFolderModal(prev => ({ ...prev, open: o }))}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>{folderModal.mode === 'create' ? 'New Folder' : 'Edit Folder'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="folder-name">Name</Label>
              <Input
                id="folder-name"
                value={folderModal.name}
                onChange={(e) => setFolderModal(prev => ({ ...prev, name: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveFolder(); } }}
                placeholder="e.g. NoteHaven, Work API"
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label>Color</Label>
              <div className="flex flex-wrap gap-2">
                {TAG_COLORS.map(c => (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => setFolderModal(prev => ({ ...prev, color: c.value }))}
                    className={`h-6 w-6 rounded-md border-2 transition-transform hover:scale-110 ${folderModal.color === c.value ? 'border-foreground' : 'border-transparent'}`}
                    style={{ backgroundColor: c.value }}
                    title={c.name}
                  />
                ))}
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setFolderModal(prev => ({ ...prev, open: false }))}>Cancel</Button>
            <Button onClick={saveFolder}>{folderModal.mode === 'create' ? 'Create' : 'Save'}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default Library;
