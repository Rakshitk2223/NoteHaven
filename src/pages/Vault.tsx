import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useListQuery, optimistic } from "@/hooks/use-list-query";
import {
  FolderLock,
  Upload,
  FolderPlus,
  ChevronRight,
  Search,
  LayoutGrid,
  List,
  Loader2,
  X,
  FolderInput,
  Trash2,
  Download,
  MoreHorizontal,
  AlertCircle,
  Star,
} from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { filterPill } from "@/components/ui/filter-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useMediaQuery } from "@/hooks/use-media-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PageShell } from "@/components/PageShell";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Stagger } from "@/components/ui/motion";
import { useToast, toast as showToast } from "@/components/ui/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { UNDO_TOAST_MS } from "@/components/ui/toast-duration";
import { holdReload } from "@/lib/app-update";
import { TAG_COLORS } from "@/lib/tags";
import { cn } from "@/lib/utils";
import {
  fetchFolders,
  fetchFiles,
  createFolder,
  updateFolder,
  deleteFolder,
  moveFolder,
  uploadFile,
  replaceFile,
  uniqueName,
  renameFile,
  moveFile,
  moveFiles,
  toggleStar,
  getExtension,
  deleteFiles,
  downloadFile,
  downloadFolderAsZip,
  downloadFilesAsZip,
  buildBreadcrumb,
  collectDescendantFolderIds,
  formatBytes,
  STORAGE_LIMIT_BYTES,
  type VaultFolder,
  type VaultFile,
} from "@/lib/vault";
import { VaultFolderCard } from "@/components/vault/VaultFolderCard";
import { VaultFileCard } from "@/components/vault/VaultFileCard";
import { VaultFoldersFold, VaultQuickStrip } from "@/components/vault/VaultPhoneTop";
import { parseRecents, pushRecent, quickPicks, type RecentOpen } from "@/lib/vault-quick";
import { FilePreviewModal, FilePreviewPane } from "@/components/vault/FilePreviewModal";
import { MoveToFolderDialog } from "@/components/vault/MoveToFolderDialog";
import { DuplicateResolveDialog } from "@/components/vault/DuplicateResolveDialog";

const VIEW_KEY = "vault-view";
// Phone top level: the files he opened last (the "Starred & recent" strip) and whether the folders row is open.
const RECENT_KEY = "vaultRecent:v1";
const FOLDERS_OPEN_KEY = "vaultFoldersOpen:v1";
const VAULT_FOLDERS_KEY = ['vault', 'folders'] as const;
const VAULT_FILES_KEY = ['vault', 'files'] as const;

// ── Deleting with Undo ───────────────────────────────────────────────────────
// A deleted file leaves the list at once; its row and stored object are removed only
// when the Undo toast runs out (or the page is hidden or closed), and Undo cancels it.
// Module scope, so a delete started here still completes after a route change.
type PendingDelete = { files: VaultFile[]; timer: ReturnType<typeof setTimeout>; commit: () => void };
const pendingDeletes = new Map<number, PendingDelete>();
const pendingListeners = new Set<() => void>();
let pendingIds: ReadonlySet<number> = new Set();
let pendingSeq = 0;
function emitPending() {
  pendingIds = new Set([...pendingDeletes.values()].flatMap((p) => p.files.map((f) => f.id)));
  holdReload("vault-delete", pendingDeletes.size > 0); // an app update must not reload them away
  pendingListeners.forEach((l) => l());
}
const subscribePending = (l: () => void) => { pendingListeners.add(l); return () => { pendingListeners.delete(l); }; };
const pendingSnapshot = () => pendingIds;
function flushPendingDeletes() {
  for (const p of [...pendingDeletes.values()]) { clearTimeout(p.timer); p.commit(); }
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushPendingDeletes);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushPendingDeletes(); });
}

const Vault = () => {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // The listing lives in the query cache: a repeat visit paints at once and
  // refreshes behind (it used to show skeletons on every open).
  const qc = useQueryClient();
  const foldersQuery = useListQuery<VaultFolder>(VAULT_FOLDERS_KEY, fetchFolders);
  const filesQuery = useListQuery<VaultFile>(VAULT_FILES_KEY, fetchFiles);
  const folders = foldersQuery.data;
  const setFiles = filesQuery.setData;
  // Files waiting out their Undo stay hidden, even if a refetch brings them back.
  const hiddenIds = useSyncExternalStore(subscribePending, pendingSnapshot);
  const files = useMemo(
    () => (hiddenIds.size ? filesQuery.data.filter((f) => !hiddenIds.has(f.id)) : filesQuery.data),
    [filesQuery.data, hiddenIds],
  );
  const loading = foldersQuery.isPending || filesQuery.isPending;
  // The open folder lives in the URL (?folder=<id>), so phone Back and swipe-back go
  // up a folder instead of leaving Vault. Opening a folder pushes; fixes replace.
  const [searchParams, setSearchParams] = useSearchParams();
  const folderParam = searchParams.get("folder");
  const currentFolderId = folderParam && /^\d+$/.test(folderParam) ? Number(folderParam) : null;
  const setCurrentFolderId = (id: number | null, replace = false) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id == null) next.delete("folder"); else next.set("folder", String(id));
      next.delete("file");
      return next;
    }, { replace });
  const [starredOnly, setStarredOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"grid" | "list">(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });
  const [uploading, setUploading] = useState(false);
  // What the upload strip shows: "Uploading 2 of 5" and the file on its way.
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number; name: string } | null>(null);
  const [conflicts, setConflicts] = useState<{ file: File; existing: VaultFile }[]>([]);
  const [conflictBusy, setConflictBusy] = useState(false);
  const batchStats = useRef({ added: 0, replaced: 0, skipped: 0, errors: [] as string[] });
  // Names minted during the current upload batch (see resolveConflict).
  const namesUsedRef = useRef<Set<string>>(new Set());
  const [dragOver, setDragOver] = useState(false);
  const [zippingId, setZippingId] = useState<number | null>(null);
  const [previewFile, setPreviewFile] = useState<VaultFile | null>(null);
  // From the iPad up the open file sits beside the list; on a phone it's a dialog.
  const wide = useMediaQuery("(min-width: 768px)");
  // On a phone the open file is a history entry (?file=<id>), so Back / swipe-back closes it
  // instead of leaving the folder. pushedFile says the entry is ours to pop.
  const navigate = useNavigate();
  const fileParam = searchParams.get("file");
  const pushedFile = useRef(false);
  const [recents, setRecents] = useState<RecentOpen[]>(() => {
    try { return parseRecents(JSON.parse(localStorage.getItem(RECENT_KEY) || "[]")); } catch { return []; }
  });
  const [foldersOpen, setFoldersOpen] = useState(() => {
    try { return localStorage.getItem(FOLDERS_OPEN_KEY) === "1"; } catch { return false; }
  });
  const toggleFolders = () => {
    const next = !foldersOpen;
    setFoldersOpen(next);
    try { localStorage.setItem(FOLDERS_OPEN_KEY, next ? "1" : "0"); } catch { /* private mode */ }
  };
  const showFile = (file: VaultFile) => {
    const nextRecents = pushRecent(recents, file.id, Date.now());
    setRecents(nextRecents);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(nextRecents)); } catch { /* private mode */ }
    setPreviewFile(file);
    if (wide || pushedFile.current) return;
    pushedFile.current = true;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("file", String(file.id));
      return next;
    });
  };
  const closePreview = () => {
    if (pushedFile.current && fileParam) navigate(-1); // the effect below clears the preview
    else setPreviewFile(null);
  };
  useEffect(() => {
    if (fileParam || !pushedFile.current) return;
    pushedFile.current = false;
    setPreviewFile(null);
  }, [fileParam]);

  // Multi-select: ticking a checkbox starts it; while anything is ticked a tap ticks.
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [bulkDownloading, setBulkDownloading] = useState(false);

  // Dialog state
  const [folderModal, setFolderModal] = useState<{
    open: boolean;
    mode: "create" | "edit";
    id: number | null;
    name: string;
    color: string;
  }>({ open: false, mode: "create", id: null, name: "", color: TAG_COLORS[0].value });
  const [renameModal, setRenameModal] = useState<{ open: boolean; id: number | null; name: string }>({
    open: false,
    id: null,
    name: "",
  });
  const [moveState, setMoveState] = useState<{
    kind: "file" | "folder";
    id: number;
    name: string;
    location: number | null;
  } | null>(null);
  const [deleteFolderState, setDeleteFolderState] = useState<{ open: boolean; id: number | null; name: string }>({
    open: false,
    id: null,
    name: "",
  });

  const loadFailed = !!(foldersQuery.error || filesQuery.error);
  // With nothing on screen the failure is an inline panel with Retry (below); a
  // failed refresh over rows already shown is only a toast.
  const hasRows = folders.length > 0 || files.length > 0;
  useEffect(() => {
    if (loadFailed && hasRows) toast({ title: "Couldn't refresh your vault", description: "Showing what was loaded before.", variant: "destructive" });
  }, [loadFailed, hasRows, toast]);

  // After a save: refresh both lists in place (no skeletons; cached rows stay up).
  const load = async () => {
    await Promise.all([foldersQuery.refetch(), filesQuery.refetch()]);
  };

  const setViewPref = (v: "grid" | "list") => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* ignore */
    }
  };

  const navigateTo = (id: number | null) => {
    // From an open file (phone), the folder replaces the file's history entry.
    if (id !== currentFolderId || fileParam) setCurrentFolderId(id, pushedFile.current);
    pushedFile.current = false;
    setSearch("");
    setStarredOnly(false);
    setPreviewFile(null);
  };

  // ---- multi-select ----
  // Selection is scoped to the current view; reset it when the folder or search changes.
  useEffect(() => {
    setSelectedIds(new Set());
  }, [currentFolderId, search, starredOnly]);

  const toggleSelect = (id: number) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const clearSelection = () => setSelectedIds(new Set());
  const exitSelectMode = clearSelection;
  const selectionActive = selectedIds.size > 0;

  // Esc clears a selection first, then closes the open file.
  useEffect(() => {
    if (!selectionActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector('[role="dialog"]')) setSelectedIds(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectionActive]);

  // ---- derived ----
  const usage = useMemo(() => files.reduce((s, f) => s + (f.size_bytes ?? 0), 0), [files]);
  const usagePct = Math.min(100, (usage / STORAGE_LIMIT_BYTES) * 100);
  const breadcrumb = useMemo(() => buildBreadcrumb(folders, currentFolderId), [folders, currentFolderId]);

  const q = search.trim().toLowerCase();
  const searching = q.length > 0;

  const shownFolders = useMemo(() => {
    if (starredOnly) return [];
    const base = searching
      ? folders.filter((f) => f.name.toLowerCase().includes(q))
      : folders.filter((f) => (f.parent_id ?? null) === currentFolderId);
    return [...base].sort((a, b) => a.name.localeCompare(b.name));
  }, [folders, currentFolderId, q, searching, starredOnly]);

  const shownFiles = useMemo(() => {
    let list = starredOnly
      ? files.filter((f) => f.is_starred)
      : files.filter((f) => (f.folder_id ?? null) === currentFolderId);
    if (searching) list = (starredOnly ? list : files).filter((f) => f.name.toLowerCase().includes(q));
    // Starred files float to the top; the rest keep their order (the sort is stable).
    return [...list].sort((a, b) => Number(!!b.is_starred) - Number(!!a.is_starred));
  }, [files, currentFolderId, q, searching, starredOnly]);
  const hasStarred = useMemo(() => files.some((f) => f.is_starred), [files]);
  // Phone, top level, nothing filtered: the strip + the folded folders row (Figma pick B).
  const phoneTop = !wide && currentFolderId === null && !searching && !starredOnly;
  const picks = useMemo(() => (phoneTop ? quickPicks(files, recents) : []), [phoneTop, files, recents]);

  // A folder link that no longer exists (deleted here or elsewhere) goes back to the top.
  useEffect(() => {
    if (currentFolderId != null && !foldersQuery.isPending && !folders.some((f) => f.id === currentFolderId)) {
      setCurrentFolderId(null, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setCurrentFolderId is rebuilt each render
  }, [currentFolderId, folders, foldersQuery.isPending]);

  const itemCountOf = (folderId: number) =>
    folders.filter((f) => f.parent_id === folderId).length +
    files.filter((f) => f.folder_id === folderId).length;

  const isEmpty = !loading && shownFolders.length === 0 && shownFiles.length === 0;
  const folderNameOf = (id: number | null | undefined) =>
    id == null ? "Vault" : folders.find((f) => f.id === id)?.name ?? "Vault";

  // A file renamed, starred or deleted elsewhere stays current in the open preview.
  const openFile = previewFile ? files.find((f) => f.id === previewFile.id) ?? previewFile : null;

  // ---- uploads ----
  const finishBatch = async () => {
    namesUsedRef.current = new Set();
    await load();
    const { added, replaced, skipped, errors } = batchStats.current;
    const parts: string[] = [];
    if (added) parts.push(`${added} added`);
    if (replaced) parts.push(`${replaced} replaced`);
    if (skipped) parts.push(`${skipped} skipped`);
    if (parts.length) toast({ title: "Upload complete", description: parts.join(" · ") });
    if (errors.length) toast({ title: "Some uploads failed", description: errors[0], variant: "destructive" });
  };

  const handleFiles = async (list: FileList | File[]) => {
    const arr = Array.from(list);
    if (!arr.length) return;
    batchStats.current = { added: 0, replaced: 0, skipped: 0, errors: [] };
    namesUsedRef.current = new Set();

    // A duplicate = same display name within the folder being viewed.
    const namesHere = new Set(
      files.filter((f) => (f.folder_id ?? null) === currentFolderId).map((f) => f.name)
    );
    const clean = arr.filter((f) => !namesHere.has(f.name));
    const conflicting = arr
      .filter((f) => namesHere.has(f.name))
      .map((f) => ({
        file: f,
        existing: files.find((x) => (x.folder_id ?? null) === currentFolderId && x.name === f.name)!,
      }));

    if (clean.length) {
      setUploading(true);
      // `namesHere` only covers files already stored, so dropping two different
      // files that happen to share a filename put both in `clean` and created
      // two identically-named rows in the same folder. De-duplicate within the
      // batch too, using the same "name (n)" scheme as conflict resolution.
      const takenInBatch = new Set(namesHere);
      for (const [i, f] of clean.entries()) {
        setUploadProgress({ done: i, total: clean.length, name: f.name });
        const name = uniqueName(f.name, takenInBatch);
        takenInBatch.add(name);
        namesUsedRef.current.add(name);
        try {
          await uploadFile(f, currentFolderId, name);
          batchStats.current.added++;
        } catch (e) {
          batchStats.current.errors.push(e instanceof Error ? e.message : `Failed to upload ${f.name}`);
        }
      }
      setUploading(false);
      setUploadProgress(null);
    }

    if (conflicting.length) {
      setConflicts(conflicting); // opens the resolve dialog
    } else {
      await finishBatch();
    }
  };

  const resolveConflict = async (action: "keep" | "replace" | "skip", applyToAll: boolean) => {
    const queue = conflicts;
    if (!queue.length) return;
    const toProcess = applyToAll ? queue : [queue[0]];
    setConflictBusy(true);
    // Track names already used in this folder so "Keep both" copies don't collide.
    // `files` is not reloaded until the whole batch finishes, so names minted by
    // an earlier one-at-a-time resolution live in namesUsedRef — without it,
    // resolving two same-named conflicts individually produced "file (1).pdf"
    // twice (audit BUG-11).
    const taken = new Set([
      ...files.filter((f) => (f.folder_id ?? null) === currentFolderId).map((f) => f.name),
      ...namesUsedRef.current,
    ]);
    for (const { file, existing } of toProcess) {
      try {
        if (action === "keep") {
          const newName = uniqueName(file.name, taken);
          taken.add(newName);
          namesUsedRef.current.add(newName);
          await uploadFile(file, currentFolderId, newName);
          batchStats.current.added++;
        } else if (action === "replace") {
          await replaceFile(existing, file);
          batchStats.current.replaced++;
        } else {
          batchStats.current.skipped++;
        }
      } catch (e) {
        batchStats.current.errors.push(e instanceof Error ? e.message : `Failed: ${file.name}`);
      }
    }
    setConflictBusy(false);
    const rest = applyToAll ? [] : queue.slice(1);
    setConflicts(rest);
    if (rest.length === 0) await finishBatch();
  };

  const cancelConflicts = () => {
    batchStats.current.skipped += conflicts.length;
    setConflicts([]);
    finishBatch();
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length) handleFiles(e.dataTransfer.files);
  };

  // ---- folder ops ----
  const openCreateFolder = () =>
    setFolderModal({ open: true, mode: "create", id: null, name: "", color: TAG_COLORS[0].value });
  const openEditFolder = (f: VaultFolder) =>
    setFolderModal({ open: true, mode: "edit", id: f.id, name: f.name, color: f.color || TAG_COLORS[0].value });

  const saveFolder = async () => {
    const name = folderModal.name.trim();
    if (!name) {
      toast({ title: "Error", description: "Folder name is required.", variant: "destructive" });
      return;
    }
    try {
      if (folderModal.mode === "create") {
        await createFolder(name, currentFolderId, folderModal.color);
        toast({ title: "Folder created" });
      } else if (folderModal.id) {
        await updateFolder(folderModal.id, { name, color: folderModal.color });
        toast({ title: "Folder updated" });
      }
      setFolderModal((s) => ({ ...s, open: false }));
      await load();
    } catch (e) {
      const err = e as { code?: string; message?: string };
      const dup = err?.code === "23505" || (err?.message || "").toLowerCase().includes("duplicate");
      toast({
        title: "Error",
        description: dup ? "A folder with that name already exists here." : "Failed to save folder.",
        variant: "destructive",
      });
    }
  };

  const confirmDeleteFolder = async () => {
    const id = deleteFolderState.id;
    if (!id) return;
    try {
      // If we're currently inside the folder being deleted, step out to its parent first.
      if (currentFolderId != null && collectDescendantFolderIds(folders, id).includes(currentFolderId)) {
        setCurrentFolderId(folders.find((f) => f.id === id)?.parent_id ?? null, true);
      }
      await deleteFolder(id);
      toast({ title: "Folder deleted", description: "The folder and the files inside it were removed." });
      await load();
    } catch {
      toast({ title: "Error", description: "Failed to delete folder.", variant: "destructive" });
    } finally {
      setDeleteFolderState({ open: false, id: null, name: "" });
    }
  };

  const handleDownloadZip = async (f: VaultFolder) => {
    setZippingId(f.id);
    toast({ title: "Preparing download…", description: `Zipping "${f.name}".` });
    try {
      const n = await downloadFolderAsZip(f.id, f.name);
      toast({ title: "Download ready", description: `Zipped ${n} file${n > 1 ? "s" : ""}.` });
    } catch (e) {
      toast({
        title: "Nothing to download",
        description: e instanceof Error ? e.message : "Could not build the zip.",
        variant: "destructive",
      });
    } finally {
      setZippingId(null);
    }
  };

  // ---- file ops ----
  const handleDownloadFile = async (file: VaultFile) => {
    try {
      await downloadFile(file);
    } catch {
      toast({ title: "Error", description: "Could not download the file.", variant: "destructive" });
    }
  };

  const handleToggleStar = async (file: VaultFile) => {
    try {
      // Optimistic: the star flips on tap and flips back if the save fails.
      setPreviewFile((prev) => (prev && prev.id === file.id ? { ...prev, is_starred: !file.is_starred } : prev));
      await optimistic<VaultFile>(
        qc,
        VAULT_FILES_KEY,
        (rows) => rows.map((f) => (f.id === file.id ? { ...f, is_starred: !file.is_starred } : f)),
        () => toggleStar(file.id, !!file.is_starred),
      );
    } catch {
      setPreviewFile((prev) => (prev && prev.id === file.id ? { ...prev, is_starred: file.is_starred } : prev));
      toast({ title: "Error", description: "Could not update star.", variant: "destructive" });
    }
  };

  const renameExt = (() => {
    const old = files.find((f) => f.id === renameModal.id)?.name ?? "";
    const ext = getExtension(old);
    return ext ? `.${ext}` : "";
  })();
  const saveRename = async () => {
    let name = renameModal.name.trim();
    if (!renameModal.id || !name) return;
    // Leaving the extension off keeps the old one: the type, preview and download use it.
    if (renameExt && !/\.[A-Za-z0-9]{1,8}$/.test(name)) name += renameExt;
    const id = renameModal.id;
    try {
      await renameFile(id, name);
      setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, name } : f)));
      setPreviewFile((prev) => (prev && prev.id === id ? { ...prev, name } : prev));
      setRenameModal({ open: false, id: null, name: "" });
    } catch {
      toast({ title: "Error", description: "Could not rename the file.", variant: "destructive" });
    }
  };

  /** Delete with Undo, no confirm (UI-RULES §6). One toast for a bulk delete. */
  const deleteWithUndo = (toDelete: VaultFile[]) => {
    if (toDelete.length === 0) return;
    const key = ++pendingSeq;
    const ids = new Set(toDelete.map((f) => f.id));
    const commit = () => {
      if (!pendingDeletes.delete(key)) return;
      setFiles((prev) => prev.filter((f) => !ids.has(f.id)));
      emitPending();
      deleteFiles(toDelete).catch(() => {
        // Nothing was removed (rows go first): put them back and say so.
        setFiles((prev) => [...prev.filter((f) => !ids.has(f.id)), ...toDelete]);
        showToast({ title: toDelete.length === 1 ? "Couldn’t delete the file" : "Couldn’t delete the files", description: "It’s back in your vault. Check your connection and try again.", variant: "destructive" });
      });
    };
    pendingDeletes.set(key, { files: toDelete, timer: setTimeout(commit, UNDO_TOAST_MS), commit });
    emitPending();
    if (previewFile && ids.has(previewFile.id)) closePreview();
    const undo = () => {
      const p = pendingDeletes.get(key);
      if (!p) { showToast({ title: "Already deleted", description: "Undo ran out before this tap." }); return; }
      clearTimeout(p.timer);
      pendingDeletes.delete(key);
      emitPending();
    };
    toast({
      title: toDelete.length === 1 ? "File deleted" : `Deleted ${toDelete.length} files`,
      action: <ToastAction altText="Undo delete" onClick={undo}>Undo</ToastAction>,
    });
  };

  const doMove = async (destId: number | null) => {
    if (!moveState) return;
    try {
      if (moveState.kind === "file") await moveFile(moveState.id, destId);
      else await moveFolder(moveState.id, destId);
      await load();
      toast({ title: "Moved" });
    } catch {
      toast({ title: "Error", description: "Could not move that item.", variant: "destructive" });
    } finally {
      setMoveState(null);
    }
  };

  const doBulkMove = async (destId: number | null) => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    try {
      await moveFiles(ids, destId);
      await load();
      exitSelectMode();
      toast({ title: `Moved ${ids.length} file${ids.length > 1 ? "s" : ""}` });
    } catch {
      toast({ title: "Error", description: "Could not move the selected files.", variant: "destructive" });
    } finally {
      setBulkMoveOpen(false);
    }
  };

  const doBulkDownload = async () => {
    const selected = files.filter((f) => selectedIds.has(f.id));
    if (selected.length === 0) return;
    setBulkDownloading(true);
    if (selected.length > 1) {
      toast({ title: "Preparing download…", description: `Zipping ${selected.length} files.` });
    }
    try {
      const n = await downloadFilesAsZip(selected, `vault-${selected.length}-files`);
      if (n > 1) toast({ title: "Download ready", description: `Zipped ${n} files.` });
    } catch {
      toast({ title: "Error", description: "Could not download the selected files.", variant: "destructive" });
    } finally {
      setBulkDownloading(false);
    }
  };

  const doBulkDelete = () => {
    deleteWithUndo(files.filter((f) => selectedIds.has(f.id)));
    exitSelectMode();
  };

  // Folders that can't be a move destination (the folder itself + its subtree).
  const moveDisabledIds = useMemo(() => {
    if (moveState?.kind === "folder") return new Set(collectDescendantFolderIds(folders, moveState.id));
    return new Set<number>();
  }, [moveState, folders]);

  // Tiles fill whatever width is left, so the grid reflows when the preview pane opens.
  const gridCls = "grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]";
  // Folder tiles are a row (icon, name, count): they need room for the name.
  const folderGridCls = "grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3 sm:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]";
  const openUpload = () => fileInputRef.current?.click();

  const uploadIcon = uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />;

  // Desktop header (UI-RULES §5): secondary, then the one primary.
  const headerActions = (
    <>
      <Button variant="outline" onClick={openCreateFolder}>
        <FolderPlus className="h-4 w-4 mr-2" /> New folder
      </Button>
      <Button onClick={openUpload} disabled={uploading}>
        <span className="mr-2">{uploadIcon}</span>
        {uploading ? "Uploading…" : "Upload"}
      </Button>
    </>
  );

  const viewItems = (
    <DropdownMenuRadioGroup value={view} onValueChange={(v) => setViewPref(v as "grid" | "list")}>
      <DropdownMenuRadioItem value="grid">
        <LayoutGrid className="h-4 w-4 mr-2" /> Grid
      </DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="list">
        <List className="h-4 w-4 mr-2" /> List
      </DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  );

  // Phone header: the primary as an icon, then ⋯ for the rest (never more than two).
  const phoneActions = (
    <>
      <Button size="icon" onClick={openUpload} disabled={uploading} aria-label="Upload files">
        {uploadIcon}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="More vault actions">
            <MoreHorizontal className="h-5 w-5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem opensDialog onClick={openCreateFolder}>
            <FolderPlus className="h-4 w-4 mr-2" /> New folder
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">View</DropdownMenuLabel>
          {viewItems}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );

  const selectedCount = selectedIds.size;
  const allShownSelected = shownFiles.length > 0 && shownFiles.every((f) => selectedIds.has(f.id));
  const toggleAll = () =>
    setSelectedIds(allShownSelected ? new Set() : new Set(shownFiles.map((f) => f.id)));

  const fileProps = (file: VaultFile) => ({
    file,
    selected: selectedIds.has(file.id),
    active: !selectionActive && wide && openFile?.id === file.id,
    selectionActive,
    onToggleSelect: () => toggleSelect(file.id),
    onOpen: () => showFile(file),
    onDownload: () => handleDownloadFile(file),
    onRename: () => setRenameModal({ open: true, id: file.id, name: file.name }),
    onMove: () => setMoveState({ kind: "file", id: file.id, name: file.name, location: file.folder_id ?? null }),
    onToggleStar: () => handleToggleStar(file),
    onDelete: () => deleteWithUndo([file]),
  });

  const folderProps = (f: VaultFolder) => ({
    folder: f,
    itemCount: itemCountOf(f.id),
    zipping: zippingId === f.id,
    onOpen: () => navigateTo(f.id),
    onRename: () => openEditFolder(f),
    onMove: () => setMoveState({ kind: "folder", id: f.id, name: f.name, location: f.parent_id ?? null }),
    onDelete: () => setDeleteFolderState({ open: true, id: f.id, name: f.name }),
    onDownloadZip: () => handleDownloadZip(f),
  });

  const previewProps = {
    file: openFile,
    folderName: openFile ? folderNameOf(openFile.folder_id) : undefined,
    onClose: closePreview,
    onDownload: handleDownloadFile,
    onToggleStar: handleToggleStar,
    onRename: (f: VaultFile) => setRenameModal({ open: true, id: f.id, name: f.name }),
    onMove: (f: VaultFile) => setMoveState({ kind: "file" as const, id: f.id, name: f.name, location: f.folder_id ?? null }),
    onDelete: (f: VaultFile) => deleteWithUndo([f]),
  };

  const bulkBusy = bulkDownloading;

  return (
    <PageShell
      hideSearch
      title="Vault"
      subtitle="Private files, encrypted at rest and never shared"
      icon={FolderLock}
      actions={headerActions}
      mobileActions={phoneActions}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) handleFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {/* Toolbar: search first, the view switch on the right (in ⋯ on a phone). */}
      <div className="mb-4 flex items-center gap-2">
        <div className="relative min-w-0 flex-1 md:max-w-[28rem]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search files and folders"
            aria-label="Search files and folders"
            className="pl-9 pr-10"
          />
          {search && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setSearch("")}
              aria-label="Clear search"
              className="absolute right-0.5 top-1/2 -translate-y-1/2 text-muted-foreground"
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
        {(hasStarred || starredOnly) && (
          <button
            type="button"
            aria-pressed={starredOnly}
            onClick={() => { setStarredOnly((v) => !v); setPreviewFile(null); }}
            className={filterPill(starredOnly)}
          >
            <Star className={cn("h-4 w-4", starredOnly && "fill-current text-warning")} aria-hidden />
            Starred
          </button>
        )}
        <Tabs value={view} onValueChange={(v) => setViewPref(v as "grid" | "list")} className="hidden md:ml-auto md:block">
          <TabsList aria-label="View">
            <TabsTrigger value="grid" aria-label="Grid view" className="px-2.5 touch:min-w-[44px]">
              <LayoutGrid className="h-4 w-4" />
            </TabsTrigger>
            <TabsTrigger value="list" aria-label="List view" className="px-2.5 touch:min-w-[44px]">
              <List className="h-4 w-4" />
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/* Where you are: only inside a folder (at the top it would repeat the title). */}
      {currentFolderId !== null && !searching && !starredOnly && (
        <nav aria-label="Folder path" className="-mx-1 -mt-1 mb-3 flex min-w-0 items-center gap-0.5 overflow-x-auto text-sm">
          <button
            type="button"
            onClick={() => navigateTo(null)}
            aria-current={currentFolderId === null ? "page" : undefined}
            className={cn(
              "flex h-[36px] flex-shrink-0 items-center rounded-md px-2 transition-colors hover:bg-secondary touch:h-[44px]",
              currentFolderId === null ? "font-medium text-foreground" : "text-muted-foreground"
            )}
          >
            Vault
          </button>
          {breadcrumb.map((f) => (
            <div key={f.id} className="flex min-w-0 flex-shrink-0 items-center gap-0.5">
              <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" aria-hidden />
              <button
                type="button"
                onClick={() => navigateTo(f.id)}
                aria-current={f.id === currentFolderId ? "page" : undefined}
                className={cn(
                  "h-[36px] max-w-[12rem] truncate rounded-md px-2 transition-colors hover:bg-secondary touch:h-[44px]",
                  f.id === currentFolderId ? "font-medium text-foreground" : "text-muted-foreground"
                )}
              >
                {f.name}
              </button>
            </div>
          ))}
        </nav>
      )}

      {/* Upload strip: progress you can see without a toast. */}
      {uploadProgress && (
        <div role="status" aria-live="polite" className="mb-4 rounded-md border border-border bg-card px-3 py-2.5">
          <div className="mb-1.5 flex items-center gap-2 text-sm">
            <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin text-muted-foreground" aria-hidden />
            <span className="flex-shrink-0 font-medium text-foreground">
              Uploading {uploadProgress.done + 1} of {uploadProgress.total}
            </span>
            <span className="min-w-0 truncate text-muted-foreground">{uploadProgress.name}</span>
          </div>
          <div className="h-1 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-200"
              style={{ width: `${Math.max(4, (uploadProgress.done / uploadProgress.total) * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* Selection bar, from the iPad up: above the list, stays in view. */}
      {selectionActive && (
        <div className="sticky top-[calc(56px+env(safe-area-inset-top)+0.5rem)] z-20 mb-4 hidden items-center gap-2 rounded-md border border-border bg-card px-2 py-1.5 shadow-sm md:flex lg:top-4">
          <Button variant="ghost" size="icon-sm" onClick={clearSelection} aria-label="Clear selection">
            <X className="h-4 w-4" />
          </Button>
          <span className="text-sm font-medium tabular-nums text-foreground">{selectedCount} selected</span>
          <Button variant="ghost" size="sm" onClick={toggleAll}>
            {allShownSelected ? "Select none" : `Select all ${shownFiles.length}`}
          </Button>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={doBulkDownload} disabled={bulkBusy}>
              {bulkBusy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}
              {bulkBusy ? "Preparing…" : "Download"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setBulkMoveOpen(true)}>
              <FolderInput className="h-4 w-4 mr-2" /> Move
            </Button>
            <Button variant="outline" size="sm" onClick={doBulkDelete} className="text-destructive hover:text-destructive">
              <Trash2 className="h-4 w-4 mr-2" /> Delete
            </Button>
          </div>
        </div>
      )}

      {/* List + (from the iPad up) the open file beside it. */}
      <div className={cn("md:grid md:items-start md:gap-4", wide && openFile && "md:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_24rem]")}>
        {/* Droppable content region */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragOver) setDragOver(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDragOver(false);
          }}
          onDrop={onDrop}
          className={cn(
            "relative min-h-[40vh] min-w-0 rounded-md",
            dragOver && "ring-2 ring-primary ring-offset-2 ring-offset-background",
            selectionActive && "pb-24 md:pb-0"
          )}
        >
          {dragOver && (
            <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-md bg-background/85">
              <div className="flex flex-col items-center gap-2 text-primary">
                <Upload className="h-6 w-6" />
                <p className="font-medium">Drop to upload to {folderNameOf(currentFolderId)}</p>
              </div>
            </div>
          )}

          {(searching || starredOnly) && !isEmpty && (
            <p className="mb-3 text-sm text-muted-foreground">{starredOnly ? "Starred files in every folder" : "Matches in every folder"}</p>
          )}

          {loading ? (
            <div className={gridCls}>
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-40 rounded-md" />
              ))}
            </div>
          ) : loadFailed && !hasRows ? (
            <EmptyState
              icon={AlertCircle}
              title="Couldn't load your vault"
              description="Check your connection, then try again."
              action={<Button variant="outline" onClick={() => void load()}>Retry</Button>}
            />
          ) : isEmpty ? (
            searching ? (
              <EmptyState
                icon={Search}
                title="No files or folders match"
                action={<Button variant="outline" onClick={() => setSearch("")}>Clear search</Button>}
              />
            ) : (
              <EmptyState
                icon={FolderLock}
                title={currentFolderId === null ? "Your vault is empty" : "This folder is empty"}
                description={wide ? "Drop files here, or use Upload above." : "Use the upload button at the top."}
              />
            )
          ) : (
            <div key={`${currentFolderId}-${searching}-${starredOnly}`} className="space-y-6">
              {phoneTop && picks.length > 0 && <VaultQuickStrip picks={picks} onOpen={showFile} />}
              {phoneTop && shownFolders.length > 0 ? (
                <VaultFoldersFold names={shownFolders.map((f) => f.name)} open={foldersOpen} onToggle={toggleFolders}>
                  {shownFolders.map((f) => (
                    <VaultFolderCard key={f.id} view="list" {...folderProps(f)} />
                  ))}
                </VaultFoldersFold>
              ) : shownFolders.length > 0 && (
                <section aria-labelledby="vault-folders-h">
                  <h2 id="vault-folders-h" className="mb-2 text-label text-muted-foreground">
                    Folders <span className="tabular-nums">{shownFolders.length}</span>
                  </h2>
                  {view === "grid" ? (
                    <Stagger className={folderGridCls}>
                      {shownFolders.map((f) => (
                        <VaultFolderCard key={f.id} view="grid" {...folderProps(f)} />
                      ))}
                    </Stagger>
                  ) : (
                    <div className="space-y-1.5">
                      {shownFolders.map((f) => (
                        <VaultFolderCard key={f.id} view="list" {...folderProps(f)} />
                      ))}
                    </div>
                  )}
                </section>
              )}

              {shownFiles.length > 0 && (
                <section aria-labelledby="vault-files-h">
                  <h2 id="vault-files-h" className="mb-2 text-label text-muted-foreground">
                    Files <span className="tabular-nums">{shownFiles.length}</span>
                  </h2>
                  {view === "grid" ? (
                    <Stagger className={gridCls}>
                      {shownFiles.map((file) => (
                        <VaultFileCard key={file.id} view="grid" {...fileProps(file)} />
                      ))}
                    </Stagger>
                  ) : (
                    <div className="space-y-1.5">
                      {shownFiles.map((file) => (
                        <VaultFileCard key={file.id} view="list" {...fileProps(file)} />
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}

          {/* Storage: one slim line under the list. */}
          {!loading && hasRows && (
            <div className="mt-8 flex items-center gap-3 text-xs text-muted-foreground">
              <span className="tabular-nums">
                {formatBytes(usage)} of {formatBytes(STORAGE_LIMIT_BYTES)} used
              </span>
              <div
                className="h-1 w-24 overflow-hidden rounded-full bg-secondary"
                role="meter"
                aria-label="Storage used"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(usagePct)}
              >
                <div
                  className={cn("h-full rounded-full", usagePct >= 90 ? "bg-warning" : "bg-accent-2")}
                  style={{ width: `${Math.max(usagePct, usage > 0 ? 2 : 0)}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {wide && <FilePreviewPane {...previewProps} />}
      </div>

      {/* Selection bar on a phone: fixed at the bottom, under the thumb. */}
      {selectionActive && (
        <div
          role="toolbar"
          aria-label={`${selectedCount} selected`}
          className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
        >
          <div className="flex items-center gap-1 px-2 py-1.5">
            <Button variant="ghost" size="icon" onClick={clearSelection} aria-label="Clear selection">
              <X className="h-5 w-5" />
            </Button>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium tabular-nums text-foreground">{selectedCount} selected</p>
              {/* The 14 px line keeps its look; the ::after gives it a 44 px tap area. */}
              <button type="button" onClick={toggleAll} className="relative text-xs font-medium text-primary after:absolute after:-inset-x-2 after:-inset-y-[15px] after:content-['']">
                {allShownSelected ? "Select none" : `Select all ${shownFiles.length}`}
              </button>
            </div>
            {[
              { label: bulkBusy ? "Preparing" : "Download", icon: bulkBusy ? Loader2 : Download, spin: bulkBusy, onClick: doBulkDownload, disabled: bulkBusy, danger: false },
              { label: "Move", icon: FolderInput, spin: false, onClick: () => setBulkMoveOpen(true), disabled: false, danger: false },
              { label: "Delete", icon: Trash2, spin: false, onClick: doBulkDelete, disabled: false, danger: true },
            ].map(({ label, icon: Icon, spin, onClick, disabled, danger }) => (
              <button
                key={label}
                type="button"
                onClick={onClick}
                disabled={disabled}
                className={cn(
                  "flex h-[52px] w-[64px] flex-col items-center justify-center gap-0.5 rounded-md text-xs font-medium transition-colors active:bg-secondary disabled:opacity-50",
                  danger ? "text-destructive" : "text-foreground"
                )}
              >
                <Icon className={cn("h-5 w-5", spin && "animate-spin")} aria-hidden />
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Preview on a phone */}
      {!wide && <FilePreviewModal {...previewProps} />}

      {/* Move */}
      <MoveToFolderDialog
        open={!!moveState}
        onOpenChange={(o) => !o && setMoveState(null)}
        folders={folders}
        title={moveState ? `Move “${moveState.name}” to…` : "Move to…"}
        disabledIds={moveDisabledIds}
        currentLocationId={moveState?.location ?? null}
        onMove={doMove}
      />

      {/* Bulk move */}
      <MoveToFolderDialog
        open={bulkMoveOpen}
        onOpenChange={setBulkMoveOpen}
        folders={folders}
        title={`Move ${selectedIds.size} item${selectedIds.size > 1 ? "s" : ""} to…`}
        currentLocationId={currentFolderId}
        onMove={doBulkMove}
      />

      {/* New / edit folder */}
      <Dialog open={folderModal.open} onOpenChange={(o) => setFolderModal((s) => ({ ...s, open: o }))}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>{folderModal.mode === "create" ? "New folder" : "Edit folder"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="vault-folder-name">Name</Label>
              <Input
                id="vault-folder-name"
                value={folderModal.name}
                onChange={(e) => setFolderModal((s) => ({ ...s, name: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    saveFolder();
                  }
                }}
                placeholder="e.g. Identity, Family, Passports"
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label>Color</Label>
              <div className="flex flex-wrap gap-2">
                {TAG_COLORS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => setFolderModal((s) => ({ ...s, color: c.value }))}
                    aria-label={c.name}
                    aria-pressed={folderModal.color === c.value}
                    className={cn(
                      "h-8 w-8 rounded-md border-2 touch:h-11 touch:w-11",
                      folderModal.color === c.value ? "border-foreground" : "border-transparent"
                    )}
                    style={{ backgroundColor: c.value }}
                  />
                ))}
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setFolderModal((s) => ({ ...s, open: false }))}>
              Cancel
            </Button>
            <Button onClick={saveFolder}>{folderModal.mode === "create" ? "Create" : "Save"}</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Rename file */}
      <Dialog open={renameModal.open} onOpenChange={(o) => setRenameModal((s) => ({ ...s, open: o }))}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Rename file</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="vault-file-name">Name</Label>
            <Input
              id="vault-file-name"
              value={renameModal.name}
              onChange={(e) => setRenameModal((s) => ({ ...s, name: e.target.value }))}
              onFocus={(e) => {
                // Select the name, not the extension, so typing replaces just the name. A frame
                // later: the dialog's own autofocus selects the whole value after this runs.
                const el = e.currentTarget;
                requestAnimationFrame(() => {
                  const dot = el.value.lastIndexOf(".");
                  if (dot > 0) el.setSelectionRange(0, dot); else el.select();
                });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  saveRename();
                }
              }}
              autoFocus
            />
            {renameExt && (
              <p className="text-caption text-muted-foreground">Leave {renameExt} off and it’s kept.</p>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setRenameModal({ open: false, id: null, name: "" })}>
              Cancel
            </Button>
            <Button onClick={saveRename}>Save</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete confirmations */}
      <ConfirmDialog
        open={deleteFolderState.open}
        onOpenChange={(open) => setDeleteFolderState((s) => ({ ...s, open }))}
        onConfirm={confirmDeleteFolder}
        title="Delete folder"
        description={`"${deleteFolderState.name}" and everything inside it (sub-folders and files) will be permanently deleted. This cannot be undone.`}
        confirmText="Delete folder"
      />

      <DuplicateResolveDialog
        open={conflicts.length > 0}
        fileName={conflicts[0]?.file.name}
        remaining={conflicts.length}
        busy={conflictBusy}
        onResolve={resolveConflict}
        onCancel={cancelConflicts}
      />
    </PageShell>
  );
};

export default Vault;
