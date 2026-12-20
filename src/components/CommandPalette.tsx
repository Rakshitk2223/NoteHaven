import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { MediaItem } from "@/components/media/types";
import {
  LayoutDashboard, Calendar, Library, Monitor, CheckSquare, FileText,
  Cake, Wallet, CreditCard, Settings as SettingsIcon, Plus,
  SunMedium, Moon, FolderLock, Compass, ChefHat, Gift, Briefcase,
  Code2, TerminalSquare, Tag as TagIcon, Copy, MessageSquare,
} from "lucide-react";
import { maskPreviewText } from "@/lib/secret-mask";
import {
  CommandDialog, CommandInput, CommandList, CommandGroup,
  CommandItem, CommandShortcut,
} from "@/components/ui/command";
import { applyTheme, getCurrentTheme } from "@/lib/themes";
import { getCachedPrefs, applyPreferencesToDOM, setStoredMode, syncAppearance } from "@/lib/preferences";
import { supabase } from "@/integrations/supabase/client";
import { fetchCommands } from "@/lib/commands";
import { fetchFolders } from "@/lib/codeSnippets";
import { rankItems, scoreItem } from "@/lib/palette-rank";
import { useToast } from "@/components/ui/use-toast";

type Cmd = { icon: React.ElementType; label: string; perform: () => void; keywords?: string };

/** One searchable record (command, prompt, note, snippet) in the palette. */
type Hit = { key: string; title: string; keywords?: string; meta?: string; perform: () => void; recent?: Recent; icon?: React.ElementType };

const PER_GROUP = 5;

// The Media wall's cached list (hooks/media/useWallLibrary WALL_KEY, persisted on the device).
// Spelled here, not imported, so the palette's cold load doesn't pull in the Media modules.
const WALL_KEY = ["mediaWall"] as const;
const loadMediaRows = () => import("@/components/CommandPaletteMedia");
const PaletteMediaRows = React.lazy(loadMediaRows);
const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
// Titles only (plus a prompt's text, which Enter copies): cheap, and fetched
// only while the palette is open. Not full-text search (declined 2026-08-20).
const STALE = 60_000;

/**
 * What he picked from the palette lately, newest first: kind + id only. Titles
 * are looked up from the loaded lists when shown, so no text (and nothing a note
 * title might hold) is written to the device. A deleted record just drops out.
 */
type RecentKind = "command" | "note" | "snippet" | "prompt";
type Recent = { kind: RecentKind; id: number };
const RECENT_KEY = "palette-recent:v1";
const RECENT_MAX = 5;

function readRecent(): Recent[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(raw)
      ? raw.filter((r): r is Recent => !!r && typeof r.id === "number" && ["command", "note", "snippet", "prompt"].includes(r.kind)).slice(0, RECENT_MAX)
      : [];
  } catch {
    return [];
  }
}

function pushRecent(r: Recent) {
  try {
    const next = [r, ...readRecent().filter((x) => !(x.kind === r.kind && x.id === r.id))].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* private mode or full storage: recents are a nicety */
  }
}

/**
 * CommandPalette — ⌘K / Ctrl+K: every screen, quick actions, and (once he types)
 * his commands (Enter copies), notes, snippets and prompts by title. Always mounted (inside the router) so navigation is one
 * keystroke away — a big part of the app feeling snappy instead of click-hunt.
 */
export function CommandPalette() {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const navigate = useNavigate();
  const { toast } = useToast();

  // Same keys as Library, so an open Library and the palette share one copy.
  const commandsQ = useQuery({ queryKey: ["commands"], queryFn: fetchCommands, enabled: open, staleTime: STALE });
  const foldersQ = useQuery({ queryKey: ["snippetFolders"], queryFn: fetchFolders, enabled: open, staleTime: STALE });
  const notesQ = useQuery({
    queryKey: ["palette", "notes"],
    enabled: open,
    staleTime: STALE,
    queryFn: async () => {
      const { data, error } = await supabase.from("notes").select("id,title").order("updated_at", { ascending: false }).limit(1000);
      if (error) throw error;
      return data ?? [];
    },
  });
  const promptsQ = useQuery({
    queryKey: ["palette", "prompts"],
    enabled: open,
    staleTime: STALE,
    queryFn: async () => {
      const { data, error } = await supabase.from("prompts").select("id,title,prompt_text,category").order("created_at", { ascending: false }).limit(1000);
      if (error) throw error;
      return data ?? [];
    },
  });
  const snippetsQ = useQuery({
    queryKey: ["palette", "snippets"],
    enabled: open,
    staleTime: STALE,
    queryFn: async () => {
      const { data, error } = await supabase.from("code_snippets").select("id,title,filename,folder_id").order("updated_at", { ascending: false }).limit(1000);
      if (error) throw error;
      return data ?? [];
    },
  });

  // Media titles: read from the wall's cache only (never fetched here, so no network per
  // keystroke). shortcut: no titles until Media has loaded once on this device; fetch here
  // if he ever searches for a title before opening Media.
  // A cache subscription, not a useQuery: an observer without the wall's queryFn would be
  // the one a refetch used, and the wall would fail to load.
  const queryClient = useQueryClient();
  const subscribeWall = React.useCallback((onChange: () => void) => queryClient.getQueryCache().subscribe((e) => {
    if (e.query.queryKey[0] === WALL_KEY[0]) onChange();
  }), [queryClient]);
  const wallRows = React.useSyncExternalStore(subscribeWall, () => queryClient.getQueryData<MediaItem[]>(WALL_KEY));
  // The rows' ⌘↵ action, handed up by the lazy Media rows.
  const stepMedia = React.useRef<((id: number) => boolean) | null>(null);
  const registerStep = React.useCallback((fn: ((id: number) => boolean) | null) => { stepMedia.current = fn; }, []);
  React.useEffect(() => { if (open) void loadMediaRows(); }, [open]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("open-command-palette", onOpen);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("open-command-palette", onOpen);
    };
  }, []);

  const run = React.useCallback((fn: () => void) => {
    setOpen(false);
    // let the dialog close before navigating to avoid focus-trap flicker
    requestAnimationFrame(fn);
  }, []);

  const go = React.useCallback((path: string) => run(() => navigate(path)), [navigate, run]);

  const copy = React.useCallback((text: string, what: string) => run(() => {
    navigator.clipboard.writeText(text).then(
      () => toast({ title: `${what} copied` }),
      () => toast({ title: "Couldn't copy", description: "The browser blocked the clipboard. Open it in Library instead.", variant: "destructive" }),
    );
  }), [run, toast]);

  // Reset the search each time the palette closes.
  React.useEffect(() => { if (!open) setQuery(""); }, [open]);

  const toggleMode = React.useCallback(() => {
    run(() => {
      const isDark = document.documentElement.classList.toggle("dark");
      const mode: "light" | "dark" = isDark ? "dark" : "light";
      setStoredMode(mode);
      applyTheme(getCurrentTheme(), mode);
      // applyTheme rewrites --primary etc.; re-assert any custom accent/radius.
      applyPreferencesToDOM(getCachedPrefs());
      void syncAppearance(); // his other machines follow
    });
  }, [run]);

  // In his order of use (CLAUDE.md "Who it's for"), the sidebar's order; Library tabs by their names.
  const nav: Cmd[] = [
    { icon: LayoutDashboard, label: "Dashboard", perform: () => go("/dashboard"), keywords: "home" },
    { icon: Monitor, label: "Media", perform: () => go("/media"), keywords: "media tracker anime manga movies series" },
    { icon: TerminalSquare, label: "Commands", perform: () => go("/library?tab=commands"), keywords: "library shell cli terminal" },
    { icon: Code2, label: "Snippets", perform: () => go("/library?tab=snippets"), keywords: "library code snippet" },
    { icon: Library, label: "Saved text", perform: () => go("/library?tab=prompts"), keywords: "library ai prompt prompts templates keys" },
    { icon: FileText, label: "Notes", perform: () => go("/notes") },
    { icon: FolderLock, label: "Vault", perform: () => go("/vault"), keywords: "files documents storage drive aadhaar passport" },
    { icon: Calendar, label: "Calendar", perform: () => go("/calendar") },
    { icon: CheckSquare, label: "Tasks", perform: () => go("/tasks"), keywords: "todo" },
    { icon: Briefcase, label: "Work", perform: () => go("/work"), keywords: "office projects helped colleagues appraisal" },
    { icon: Wallet, label: "Money Ledger", perform: () => go("/ledger"), keywords: "budget expenses income" },
    { icon: CreditCard, label: "Subscriptions", perform: () => go("/subscriptions") },
    { icon: Gift, label: "Wishlist", perform: () => go("/wishlist"), keywords: "buy shopping price drop deals" },
    { icon: ChefHat, label: "Recipes", perform: () => go("/recipes"), keywords: "cooking food meals cookbook" },
    { icon: Cake, label: "Birthdays", perform: () => go("/birthdays") },
    { icon: Compass, label: "Bucket List", perform: () => go("/bucket-list"), keywords: "dreams goals life" },
    { icon: TagIcon, label: "Tags", perform: () => go("/tags"), keywords: "labels browse tagged everything" },
    { icon: SettingsIcon, label: "Settings", perform: () => go("/settings"), keywords: "theme preferences" },
  ];

  const actions: Cmd[] = [
    { icon: Plus, label: "New Note", perform: () => go("/notes?new=1"), keywords: "create write" },
    { icon: Plus, label: "Log Work Project", perform: () => go("/work?new=1"), keywords: "create office helped" },
    { icon: Plus, label: "New Task", perform: () => go("/tasks?new=1"), keywords: "create add todo" },
    { icon: Plus, label: "Add Media", perform: () => go("/media?new=1"), keywords: "track watch" },
  ];

  const q = query.trim();
  const rankCmds = (list: Cmd[]) =>
    rankItems(q, list.map((c) => ({ ...c, title: c.label })));

  const folderName = React.useMemo(
    () => new Map((foldersQ.data ?? []).map((f) => [f.id, f.name])),
    [foldersQ.data],
  );

  // Records only appear once he types: an empty palette stays a page launcher.
  const commandHits: Hit[] = !q ? [] : rankItems(q, (commandsQ.data ?? []).map((c) => {
    const project = c.folder_id ? folderName.get(c.folder_id) : undefined;
    return {
      key: `c${c.id}`,
      title: c.label,
      keywords: [project, c.category, c.command].filter(Boolean).join(" "),
      meta: project ?? "Unfiled",
      perform: () => copy(c.command, "Command"),
      recent: { kind: "command" as const, id: c.id },
    };
  }), PER_GROUP);
  const promptHits: Hit[] = !q ? [] : rankItems(q, (promptsQ.data ?? []).map((p) => ({
    key: `p${p.id}`,
    title: p.title,
    // Its text too, like a command's ("az account" finds the subscription lines). Matching only: rows show title + folder.
    keywords: [p.category, (p.prompt_text ?? "").slice(0, 300)].filter(Boolean).join(" "),
    meta: p.category ?? undefined,
    perform: () => copy(p.prompt_text, "Text"),
    recent: { kind: "prompt" as const, id: p.id },
  })), PER_GROUP);
  const noteHits: Hit[] = !q ? [] : rankItems(q, (notesQ.data ?? []).map((n) => ({
    key: `n${n.id}`,
    title: n.title || "Untitled",
    perform: () => go(`/notes?note=${n.id}`),
    recent: { kind: "note" as const, id: n.id },
  })), PER_GROUP);
  const snippetHits: Hit[] = !q ? [] : rankItems(q, (snippetsQ.data ?? []).map((sn) => {
    const project = sn.folder_id ? folderName.get(sn.folder_id) : undefined;
    return {
      key: `s${sn.id}`,
      title: sn.title || sn.filename || "Untitled",
      keywords: [sn.filename, project].filter(Boolean).join(" "),
      meta: project ?? sn.filename ?? undefined,
      perform: () => go(`/library?tab=snippets&snippet=${sn.id}`),
      recent: { kind: "snippet" as const, id: sn.id },
    };
  }), PER_GROUP);

  // A merged title's old names (also_titles) find it too, ranked under a match on its own title.
  const mediaHits = !q ? [] : rankItems(q, (wallRows ?? []).map((m) => ({ ...m, title: m.title || "Untitled", keywords: m.also_titles?.join(" ") })), PER_GROUP);

  // ⌘↵ / Ctrl+↵ on a Media row logs +1 and keeps the palette open (several in a row add up).
  const onPaletteKey = React.useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
    const value = e.currentTarget.querySelector('[cmdk-item][data-selected="true"]')?.getAttribute("data-value") ?? "";
    if (!/^m\d+$/.test(value)) return;
    e.preventDefault();
    stepMedia.current?.(Number(value.slice(1)));
  }, []);

  // Before he types: the last few things he picked here, one keystroke away again.
  const recentHits: Hit[] = React.useMemo(() => {
    if (!open) return [];
    const out: Hit[] = [];
    for (const r of readRecent()) {
      if (r.kind === "command") {
        const c = commandsQ.data?.find((x) => x.id === r.id);
        if (c) out.push({ key: `rc${c.id}`, title: c.label, icon: Copy, meta: "Copy command", perform: () => copy(c.command, "Command"), recent: r });
      } else if (r.kind === "prompt") {
        const p = promptsQ.data?.find((x) => x.id === r.id);
        if (p) out.push({ key: `rp${p.id}`, title: p.title, icon: MessageSquare, meta: "Copy text", perform: () => copy(p.prompt_text, "Text"), recent: r });
      } else if (r.kind === "note") {
        const n = notesQ.data?.find((x) => x.id === r.id);
        // Shown before any typing, so a title holding a key or an ID is masked (as on the Dashboard).
        if (n) out.push({ key: `rn${n.id}`, title: maskPreviewText(n.title || "Untitled"), icon: FileText, meta: "Note", perform: () => go(`/notes?note=${n.id}`), recent: r });
      } else {
        const sn = snippetsQ.data?.find((x) => x.id === r.id);
        if (sn) out.push({ key: `rs${sn.id}`, title: sn.title || sn.filename || "Untitled", icon: Code2, meta: "Snippet", perform: () => go(`/library?tab=snippets&snippet=${sn.id}`), recent: r });
      }
    }
    return out;
  }, [open, commandsQ.data, promptsQ.data, notesQ.data, snippetsQ.data, copy, go]);

  const navHits = rankCmds(nav);
  const actionHits = rankCmds(actions);
  const themeHit = rankItems(q, [{ title: "Toggle light / dark", keywords: "theme dark light mode" }]).length > 0;
  const loadingRecords = !!q && (commandsQ.isLoading || promptsQ.isLoading || notesQ.isLoading || snippetsQ.isLoading);
  const nothing = !navHits.length && !actionHits.length && !themeHit && !commandHits.length && !mediaHits.length
    && !promptHits.length && !noteHits.length && !snippetHits.length;

  const records = (heading: string, icon: React.ElementType, hits: Hit[], hint?: string) => {
    if (!hits.length) return null;
    const Icon = icon;
    return (
      <CommandGroup heading={heading}>
        {hits.map((h) => (
          <CommandItem key={h.key} value={h.key} onSelect={() => { if (h.recent) pushRecent(h.recent); h.perform(); }}>
            {h.icon ? <h.icon /> : <Icon />}
            <span className="min-w-0 truncate">{h.title}</span>
            {h.meta && <span className="ml-auto shrink-0 truncate pl-3 text-xs text-muted-foreground max-w-[40%]">{h.meta}</span>}
            {hint && <CommandShortcut className="hidden sm:inline">{hint}</CommandShortcut>}
          </CommandItem>
        ))}
      </CommandGroup>
    );
  };

  // Groups are ordered by their best hit, so "notes" leads with the Notes page and
  // "tail" with the command; ties keep this order.
  const best = (title: string | undefined, keywords?: string) => (title ? scoreItem(q, { title, keywords }) ?? -1 : -1);
  const groups = [
    // Only before typing; a fixed high score keeps it above "Go to".
    { key: "recent", best: q ? -1 : Number.MAX_SAFE_INTEGER, node: !q && records("Recent", Copy, recentHits) },
    {
      key: "nav", best: best(navHits[0]?.label, navHits[0]?.keywords),
      node: navHits.length > 0 && (
        <CommandGroup heading="Go to">
          {navHits.map((c) => (
            <CommandItem key={c.label} value={`page ${c.label}`} onSelect={c.perform}>
              <c.icon />
              <span>{c.label}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      ),
    },
    {
      // Mounted while the palette is open, even with no hits, so its lazy code has resolved by the
      // time he types and the top title is the one Enter picks (not a row that arrived late).
      key: "media", best: mediaHits.length ? best(mediaHits[0].title) : -1,
      node: open && (
        <React.Suspense fallback={null}>
          <PaletteMediaRows rows={mediaHits} onOpen={(id) => go(`/media?media=${id}`)} register={registerStep} modKey={IS_MAC ? "⌘" : "Ctrl"} />
        </React.Suspense>
      ),
    },
    { key: "commands", best: best(commandHits[0]?.title, commandHits[0]?.keywords), node: records("Commands", Copy, commandHits, "Copy") },
    { key: "notes", best: best(noteHits[0]?.title), node: records("Notes", FileText, noteHits) },
    { key: "snippets", best: best(snippetHits[0]?.title, snippetHits[0]?.keywords), node: records("Snippets", Code2, snippetHits) },
    { key: "prompts", best: best(promptHits[0]?.title, promptHits[0]?.keywords), node: records("Saved text", MessageSquare, promptHits, "Copy") },
    {
      key: "actions", best: best(actionHits[0]?.label, actionHits[0]?.keywords),
      node: actionHits.length > 0 && (
        <CommandGroup heading="Actions">
          {actionHits.map((c) => (
            <CommandItem key={c.label} value={`action ${c.label}`} onSelect={c.perform}>
              <c.icon />
              <span>{c.label}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      ),
    },
    {
      key: "prefs", best: themeHit ? best("Toggle light / dark", "theme dark light mode") : -1,
      node: themeHit && (
        <CommandGroup heading="Preferences">
          <CommandItem value="toggle theme dark light mode" onSelect={toggleMode}>
            <SunMedium className="hidden dark:inline" />
            <Moon className="inline dark:hidden" />
            <span>Toggle light / dark</span>
          </CommandItem>
        </CommandGroup>
      ),
    },
  ]
    .filter((g) => g.node)
    .map((g, i) => ({ ...g, i }))
    .sort((a, b) => b.best - a.best || a.i - b.i);

  return (
    // Our own ranking (lib/palette-rank): cmdk's fuzzy filter matched scattered letters.
    <CommandDialog open={open} onOpenChange={setOpen} commandProps={{ shouldFilter: false, onKeyDown: onPaletteKey }}>
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder="Search pages, titles, commands, notes…"
      />
      <CommandList>
        {nothing && (
          <div className="py-6 text-center text-sm text-muted-foreground">
            {loadingRecords ? "Searching…" : `Nothing matches “${q}”.`}
          </div>
        )}
        {groups.map((g) => <React.Fragment key={g.key}>{g.node}</React.Fragment>)}
      </CommandList>
    </CommandDialog>
  );
}

export default CommandPalette;
