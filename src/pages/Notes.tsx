import { useState, useEffect, useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { useDocumentTitle } from "@/hooks/use-document-title";
import { useSidebar } from "@/contexts/SidebarContext";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLocation, useNavigate } from "react-router-dom";
import { Plus, Trash2, Pin, Bold, Italic, Underline as UnderlineIcon, List, Share2, Copy, ListOrdered, Undo, Redo, ChevronLeft, MoreHorizontal, FileText, type LucideIcon } from "lucide-react";
import { formatDistanceToNowStrict } from "date-fns";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
// Removed Textarea split-view in favor of Tiptap WYSIWYG
import AppSidebar from "@/components/AppSidebar";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { useToast, toast as showToast } from "@/components/ui/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { UNDO_TOAST_MS } from "@/components/ui/toast-duration";
import { holdReload } from "@/lib/app-update";
import { getCachedPrefs } from "@/lib/preferences";
import { CompactTagSelector } from "@/components/CompactTagSelector";
import { NotesList } from "@/components/notes/NotesList";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import { useListQuery } from "@/hooks/use-list-query";
import { fetchUserTags, fetchNoteTags, setNoteTags, createTag, type Tag } from "@/lib/tags";
import {
  groupNotes, noteDateLabel, notebooksOf, wordCountOf, readLastNote, writeLastNote, readNotebook, writeNotebook,
  NOTE_COLOURS,
} from "@/lib/notes-view";
// Removed markdown rendering libraries; now storing & rendering raw HTML
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import { EditorState, TextSelection } from '@tiptap/pm/state';

import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import { SecretBlur } from '@/components/notes/secret-blur';
// Markdown conversion utilities removed with HTML-only pivot

interface Note {
  id: number;
  user_id: string;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
  is_pinned?: boolean;
  background_color?: string | null;
  tags?: Tag[];
}

// Columns that can actually be written back. `Note` carries `tags`, which is
// joined in rather than stored, so Partial<Note> is not a valid update payload
// (audit BUG-02 — this was masked while `Tag` resolved to `any`).
type NoteUpdate = Partial<Pick<Note, 'title' | 'content' | 'is_pinned' | 'background_color'>>;

/**
 * Load `html` into the editor with an EMPTY undo history. setContent() on its own
 * records the swap as an undoable step, so Ctrl+Z right after opening note B used
 * to put note A's body back into B — and autosave then wrote it to B (audit F-N01).
 * Rebuilding the EditorState re-initialises every plugin, history included, so no
 * step from a previous note survives. updateState() dispatches no transaction, so
 * this never fires onUpdate (no spurious autosave). `keepCaret` holds the cursor
 * near where it was — for a remote edit landing in the note already open.
 */
/** A failed title/content save, kept for retry (UX-48). */
interface FailedSave {
  noteId: number;
  field: 'title' | 'content';
  value: string;
  previous: string;
  seq: number;
  /** Server updated_at the edit was made on top of — restore only if unchanged. */
  baseUpdatedAt: string | null;
}
const UNSAVED_KEY = 'notehaven_unsaved_notes_v1';
function readUnsaved(): FailedSave[] {
  try {
    const raw = localStorage.getItem(UNSAVED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}
function writeUnsaved(entries: FailedSave[]) {
  try {
    if (entries.length) localStorage.setItem(UNSAVED_KEY, JSON.stringify(entries));
    else localStorage.removeItem(UNSAVED_KEY);
  } catch { /* storage full/blocked: the in-memory copy still retries */ }
}

function loadIntoEditor(editor: Editor, html: string, keepCaret = false) {
  // A torn-down editor has no view to update, and updating it threw and blanked the
  // page (seen at 428 with touch emulation). Skipping is safe: the live editor loads
  // the note through the same effect.
  if (editor.isDestroyed) return;
  const caret = editor.state.selection.from;
  editor.commands.setContent(html);
  const { doc, plugins } = editor.state;
  const selection = keepCaret
    ? TextSelection.near(doc.resolve(Math.min(caret, doc.content.size)))
    : editor.state.selection;
  editor.view.updateState(EditorState.create({ doc, plugins, selection }));
}

// HTML-only persistence: any legacy markdown handling removed

/** The Notes list in the query cache (one key; nothing persisted to disk). */
const NOTES_KEY = ['notes', 'list'] as const;

// ── Deleting with Undo ───────────────────────────────────────────────────────
// A deleted note leaves the list at once; its row (with its tags and share link) is
// removed only when the Undo toast runs out, or the page is hidden or closed, so Undo
// has nothing to rebuild. Module scope, like Vault: a delete started here still
// completes after he leaves Notes. `committing` keeps a note hidden while its DELETE runs.
type PendingNoteDelete = { timer: ReturnType<typeof setTimeout>; commit: () => void };
const pendingNoteDeletes = new Map<number, PendingNoteDelete>();
const committingNoteIds = new Set<number>();
const pendingNoteListeners = new Set<() => void>();
let hiddenNoteIds: ReadonlySet<number> = new Set();
function emitPendingNotes() {
  hiddenNoteIds = new Set([...pendingNoteDeletes.keys(), ...committingNoteIds]);
  holdReload('notes-delete', hiddenNoteIds.size > 0); // an app update must not reload them away
  pendingNoteListeners.forEach((l) => l());
}
const subscribePendingNotes = (l: () => void) => { pendingNoteListeners.add(l); return () => { pendingNoteListeners.delete(l); }; };
const hiddenNotesSnapshot = () => hiddenNoteIds;
function flushPendingNoteDeletes() {
  for (const p of [...pendingNoteDeletes.values()]) { clearTimeout(p.timer); p.commit(); }
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushPendingNoteDeletes);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPendingNoteDeletes(); });
}

const Notes = () => {
  const location = useLocation();
  const navigate = useNavigate();
  useDocumentTitle("Notes");
  const { isCollapsed: sidebarCollapsed, toggle: toggleSidebar } = useSidebar();
  const [selectedNote, setSelectedNote] = useState<Note | null>(null);
  // Errors from note actions (the list's own load error comes from the query).
  const [error, setError] = useState<string | null>(null);
  const isMobileView = useIsMobile();
  // Phone: the list and the editor are two screens. `?note=<id>` is the editor, so
  // the browser's Back (and the swipe) returns to the list.
  const noteParam = new URLSearchParams(location.search).get('note');
  const phoneEditor = isMobileView && !!noteParam;
  const keyboardInset = useKeyboardInset(phoneEditor);
  const [creating, setCreating] = useState(false);
  const [notebook, setNotebook] = useState<string | null>(readNotebook);
  // The updated_at each note had when the list loaded: the list groups by it, so a
  // note being typed in doesn't jump between "This week" and "Earlier" mid-sentence.
  const sortStampRef = useRef<Map<number, string>>(new Map());
  
  // Local editor states (HTML persistence)
  const [titleValue, setTitleValue] = useState("");
  const [contentValue, setContentValue] = useState(""); // HTML string persisted
  const editorRef = useRef<ReturnType<typeof useEditor> | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const creatingNoteRef = useRef(false);
  // A note made with + and not yet written in. Leaving it untouched deletes it, so an
  // abandoned + doesn't leave an "Empty note" behind. Any edit (even one later undone)
  // keeps it: a save may already be queued for it.
  const freshNoteRef = useRef<{ id: number; touched: boolean } | null>(null);
  const touchNote = (id: number) => {
    if (freshNoteRef.current?.id === id) freshNoteRef.current.touched = true;
  };
  // The new note whose title takes focus as soon as its input is on screen.
  const focusTitleForRef = useRef<number | null>(null);
  // Phone: focused inside the + tap so iOS raises the keyboard; focus then moves to the
  // title when it mounts, and the keyboard stays up.
  const keyboardKeeperRef = useRef<HTMLInputElement>(null);
  // Saves in flight, counted: with a title and a body save running together, the first to
  // finish used to clear one shared flag and show "Saved" while the other was still going.
  const [savingCount, setSavingCount] = useState(0);
  // An edit waiting out the debounce: it isn't saved yet, so the status mustn't say "Saved".
  const [editQueued, setEditQueued] = useState(false);
  const isSaving = savingCount > 0 || editQueued;
  const [searchQuery, setSearchQuery] = useState('');
  const [availableTags, setAvailableTags] = useState<Tag[]>([]);
  const [currentNoteTags, setCurrentNoteTags] = useState<Tag[]>([]);
  // Client-side pagination: all notes are fetched once, then rendered 50 at a
  // time to cap the DOM size (it does NOT limit the initial DB fetch).
  const [notesPerPage] = useState(50);
  const [currentPage, setCurrentPage] = useState(1);
  const { toast } = useToast();
  // Track local edit state to prevent remote overwrites
  const hasLocalChangesRef = useRef<boolean>(false);
  // updated_at of the saves WE made, used to ignore our own realtime echoes
  // (server vs. client clock comparison was the source of the false "conflict detected" toasts).
  // A set, not one slot: a title+content flush produces two echoes, and remembering only
  // the latest made the first one look like a remote edit that reverted the list (F-N04).
  const ownWritesRef = useRef<Set<string>>(new Set());
  // Saves currently in flight per note id — their echo can arrive before the response.
  const inFlightSavesRef = useRef<Map<number, number>>(new Map());
  // Saves that FAILED (offline, network blip), per `${noteId}:${field}`. They are kept
  // and retried — never dropped on a note switch — and mirrored to localStorage so
  // leaving the page doesn't lose them either (UX-48). `seq` orders saves per key, so
  // a late failure can never overwrite a newer successful save.
  const failedSavesRef = useRef<Map<string, FailedSave>>(new Map());
  const saveSeqRef = useRef(0);
  const latestSeqRef = useRef<Map<string, number>>(new Map());
  const [unsavedCount, setUnsavedCount] = useState(0);
  // Drafts restored from storage whose note changed elsewhere since: kept in storage,
  // never auto-applied over the newer server version.
  const parkedSavesRef = useRef<FailedSave[]>([]);
  const notesRef = useRef<Note[]>([]);
  // Track last loaded note ID to prevent cursor reset on auto-save
  const lastLoadedNoteIdRef = useRef<number | null>(null);
  // Sharing state
  const [shareOpen, setShareOpen] = useState(false);
  const [allowEditShare, setAllowEditShare] = useState(false);
  const [shareLink, setShareLink] = useState<string | null>(null);
  const [generatingShare, setGeneratingShare] = useState(false);
  // Auto-save debounce window (ms). Short enough to feel instant, long enough to batch keystrokes.
  const AUTOSAVE_DELAY_MS = 800;
  // Debouncing for auto-save - using refs to avoid re-renders and memory leaks
  const titleTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const contentTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  // Latest unsaved payloads, so a pending save can be flushed immediately on note switch / unmount
  const pendingTitleRef = useRef<{ noteId: number; value: string; previous: string } | null>(null);
  const pendingContentRef = useRef<{ noteId: number; value: string; previous: string } | null>(null);

  // The list lives in the query cache (hooks/use-list-query): a repeat visit paints
  // the cached copy at once and refreshes behind it; only a first visit shows the
  // skeleton. `setNotes` writes the cache, so every existing call site is unchanged.
  const notesQuery = useListQuery<Note>(NOTES_KEY, () => loadNotes());
  const hiddenIds = useSyncExternalStore(subscribePendingNotes, hiddenNotesSnapshot);
  const allNotes = notesQuery.data;
  const notes = useMemo(() => (hiddenIds.size ? allNotes.filter(n => !hiddenIds.has(n.id)) : allNotes), [allNotes, hiddenIds]);
  const allNotesRef = useRef<Note[]>(allNotes);
  allNotesRef.current = allNotes;
  const setNotes = notesQuery.setData;
  const loading = notesQuery.isPending;
  notesRef.current = notes;
  const listError = notesQuery.error ? (notesQuery.error instanceof Error ? notesQuery.error.message : 'Couldn’t load your notes') : null;

  useEffect(() => {
    fetchTags();
  }, []);

  // Open the note he had open last (else the first) as soon as there is a list, cached
  // or fresh. A ?note= link wins: its effect selects after this one.
  useEffect(() => {
    if (selectedNote || notes.length === 0) return;
    const lastId = readLastNote();
    setSelectedNote(notes.find(n => n.id === lastId) ?? notes[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]);

  // Fetch all user tags
  const fetchTags = async () => {
    try {
      const tags = await fetchUserTags();
      setAvailableTags(tags);
    } catch (err) {
      console.error('Failed to fetch tags:', err);
    }
  };

  // Tags for the open note come with the list (fetchNotes embeds them), so a note
  // switch costs no request. Keyed on the id: every autosave replaces selectedNote.
  // The last note he opened is remembered on this device (iPad / laptop reopen it).
  useEffect(() => {
    const id = selectedNote?.id;
    setCurrentNoteTags(id ? notesRef.current.find(n => n.id === id)?.tags ?? [] : []);
    if (id) writeLastNote(id);
  }, [selectedNote?.id]);

  // Initialize Tiptap editor (v2) once (HTML internal & persisted)
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: false, codeBlock: false }),
      Underline,
      SecretBlur, // display only: secret-looking text is blurred until he goes to it
    ],
    editable: true,
    content: '',
    onUpdate: ({ editor }) => {
      const html = editor.getHTML();
      // Only trigger save if content actually changed from last saved value
      // Don't compare to contentValue state to avoid unnecessary re-renders
      handleContentChange(html);
    }
  });
  editorRef.current = editor;

  // Load selected note into editor (HTML direct).
  // Keyed on selectedNote.id ONLY: this effect must NOT re-run when the selectedNote
  // object reference changes due to an auto-save or a realtime echo, otherwise the
  // loadIntoEditor() below would reset the caret (and the undo history) mid-typing.
  // The id-only dependency means it runs exactly once per real note switch.
  useEffect(() => {
    if (!editor) return;

    if (selectedNote) {
      const title = selectedNote.title || '';
      const html = selectedNote.content || '';
      setTitleValue(title);
      setContentValue(html);
      loadIntoEditor(editor, html);
      // Track that we loaded this note
      lastLoadedNoteIdRef.current = selectedNote.id;
      // Loading a fresh copy from the server -> no unsaved local changes yet
      hasLocalChangesRef.current = false;
    } else {
      setTitleValue('');
      setContentValue('');
      loadIntoEditor(editor, '');
      lastLoadedNoteIdRef.current = null;
    }

    // When leaving this note (id change) or unmounting, flush any debounced save
    // for the note we are leaving so fast-typing-then-switching never loses text.
    return () => {
      flushPendingSaves();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNote?.id, editor]);

  // If URL has ?note=ID, select that note once notes are loaded — but only once
  // per link. `notes` is in the deps (we have to wait for the list to arrive),
  // and every autosave replaces that array, so this used to re-select the
  // deep-linked note on each save: with ?note= in the URL you could click a
  // different note and get yanked straight back to the original.
  // ?new=1 (command palette "New Note") creates a note straight away. Guarded by
  // a ref and the param is stripped, so autosave re-renders can't spawn extras.
  const consumedNewParamRef = useRef(false);
  useEffect(() => {
    // Deferred until the list has loaded: creating first would race the fetch,
    // which then replaces `notes` and hides the new note until a reload.
    if (loading) return;
    if (new URLSearchParams(location.search).get('new') !== '1') return;
    if (consumedNewParamRef.current) return;
    consumedNewParamRef.current = true;
    navigate(location.pathname, { replace: true });
    void createNote();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, loading]);

  const consumedNoteParamRef = useRef<string | null>(null);
  useEffect(() => {
    const noteIdParam = new URLSearchParams(location.search).get('note');
    if (!noteIdParam || notes.length === 0) return;
    if (consumedNoteParamRef.current === noteIdParam) return;
    const targetId = Number(noteIdParam);
    if (!Number.isFinite(targetId)) return;
    const target = notes.find(n => n.id === targetId);
    if (target) {
      consumedNoteParamRef.current = noteIdParam;
      setSelectedNote(target);
    }
  }, [location.search, notes]);

  // The list's query function. Runs on every visit (behind the cached copy).
  const loadNotes = async (): Promise<Note[]> => {
      // Tags come embedded in the same request — this used to be a second, sequential
      // `note_tags … .in('note_id', <every id>)` round trip whose error was ignored (P-01).
      const { data, error } = await supabase
        .from('notes')
        .select('*, note_tags(tags(*))')
        .order('is_pinned', { ascending: false })
        .order('updated_at', { ascending: false });

      if (error) {
        throw error;
      }

      let loaded: Note[] = (data || []).map(({ note_tags, ...note }) => ({
        ...note,
        tags: ((note_tags ?? []) as unknown as { tags: Tag | null }[])
          .map((nt) => nt.tags)
          .filter((t): t is Tag => !!t),
      }));

      // Re-apply saves that failed before the page was left (UX-48) — only onto notes
      // the server hasn't changed since; anything else is parked, not applied.
      const stored = readUnsaved();
      if (stored.length) {
        const parked: FailedSave[] = [];
        for (const f of stored) {
          const note = loaded.find(n => n.id === f.noteId);
          if (note && note.updated_at === f.baseUpdatedAt) {
            loaded = loaded.map(n => n.id === f.noteId ? { ...n, [f.field]: f.value } : n);
            failedSavesRef.current.set(`${f.noteId}:${f.field}`, f);
          } else if (note) {
            parked.push(f);
          }
        }
        parkedSavesRef.current = parked;
        writeUnsaved([...failedSavesRef.current.values(), ...parked]);
        setUnsavedCount(failedSavesRef.current.size);
        if (failedSavesRef.current.size) setTimeout(() => retryFailedSaves(), 0);
        if (parked.length) {
          toast({
            title: 'Offline edit kept aside',
            description: `An unsaved edit to “${loaded.find(n => n.id === parked[0].noteId)?.title || 'a note'}” wasn't applied because the note changed elsewhere. It's kept in this browser.`,
          });
        }
      }

      // 1. Locate existing Inbox (exact title match only now)
      let inboxNote = loaded.find(n => (n.title || '') === 'Inbox');

      // 2. If missing, create it
      if (!inboxNote) {
        const { data: { session } } = await supabase.auth.getSession();
        const user = session?.user;
        if (user) {
          const { data: created, error: createErr } = await supabase
            .from('notes')
            .insert([{ title: 'Inbox', content: '', user_id: user.id }])
            .select()
            .single();
          if (!createErr && created) {
            inboxNote = created;
            loaded = [created, ...loaded];
          }
        }
      }

      // 3. Separate inbox from others explicitly
      const otherNotes = loaded.filter(n => n.id !== inboxNote?.id);

      // 4. Sort remaining notes: pinned first, then by updated_at desc
      otherNotes.sort((a,b) => {
        if (a.is_pinned && !b.is_pinned) return -1;
        if (b.is_pinned && !a.is_pinned) return 1;
        return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
      });

      // 5. Compose final list ensuring Inbox is always at index 0
      const finalList = inboxNote ? [inboxNote, ...otherNotes] : otherNotes;
      sortStampRef.current = new Map(finalList.map(n => [n.id, n.updated_at]));
      applyServerCopyToOpenNote(finalList);
      return finalList;
  };

  // The editor was painted from the cached list; if the open note changed on another
  // device while he was away, bring it in now, unless he has edits of his own pending
  // (the same rule as a realtime update, F-N03 / F-N04).
  const applyServerCopyToOpenNote = (list: Note[]) => {
    const id = lastLoadedNoteIdRef.current;
    if (id == null) return;
    const fresh = list.find(n => n.id === id);
    if (!fresh) return;
    const localEdits =
      hasLocalChangesRef.current ||
      pendingTitleRef.current?.noteId === id ||
      pendingContentRef.current?.noteId === id ||
      (inFlightSavesRef.current.get(id) ?? 0) > 0 ||
      failedSavesRef.current.has(`${id}:title`) ||
      failedSavesRef.current.has(`${id}:content`);
    if (localEdits) return;
    const ed = editorRef.current;
    if (ed && !ed.isDestroyed && typeof fresh.content === 'string' && ed.getHTML() !== fresh.content) {
      loadIntoEditor(ed, fresh.content, true);
      setContentValue(fresh.content);
    }
    if (typeof fresh.title === 'string') setTitleValue(fresh.title);
    setSelectedNote(prev => (prev && prev.id === id ? { ...prev, ...fresh } : prev));
  };

  // Realtime subscription for multi-tab sync.
  //
  // The cleanup used to be returned from the inner async setupRealtime(), which
  // useEffect never sees — so removeChannel() was unreachable and every visit to
  // /notes leaked another subscription, each one re-running these handlers.
  // The channel is now held in a ref and torn down by the effect itself.
  const realtimeChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  useEffect(() => {
    let disposed = false;

    const setupRealtime = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user || disposed) return;

      // Subscribe to changes on notes table for current user
      const channel = supabase
        .channel('notes-changes')
        .on(
          'postgres_changes',
          {
            event: '*', // Listen to all events: INSERT, UPDATE, DELETE
            schema: 'public',
            table: 'notes',
            filter: `user_id=eq.${user.id}`
          },
          (payload) => {
            
            if (payload.eventType === 'INSERT') {
              const newNote = payload.new as Note;
              setNotes(prev => {
                // Avoid duplicates
                if (prev.find(n => n.id === newNote.id)) return prev;
                return [newNote, ...prev];
              });
            } else if (payload.eventType === 'UPDATE') {
              const updatedNote = payload.new as Note;
              // Ignore the realtime echo of our OWN save (matched by the server updated_at
              // we recorded when saving). This replaces the old client-vs-server clock
              // comparison, which produced false "conflict" handling under clock skew.
              const isOwnEcho = ownWritesRef.current.has(updatedNote.updated_at);

              // Unsaved local edits are tracked per note: typing in note A used to block
              // (and silently drop) a remote change to note C (audit F-N04).
              const id = updatedNote.id;
              const localEdits =
                (lastLoadedNoteIdRef.current === id && hasLocalChangesRef.current) ||
                pendingTitleRef.current?.noteId === id ||
                pendingContentRef.current?.noteId === id ||
                (inFlightSavesRef.current.get(id) ?? 0) > 0 ||
                failedSavesRef.current.has(`${id}:title`) ||
                failedSavesRef.current.has(`${id}:content`);

              // Apply a genuine remote change only when we have no unsaved local edits.
              const shouldApplyRemote = !isOwnEcho && !localEdits;

              // Merge, never replace: the payload has no joined `tags`, so replacing the
              // row made the note's tag badges vanish until reload.
              setNotes(prev => prev.map(note => {
                if (note.id !== id || !shouldApplyRemote) return note;
                return { ...note, ...updatedNote, tags: note.tags };
              }));

              // If the currently selected note was updated
              setSelectedNote(prev => {
                if (prev?.id !== id) return prev;

                // If we have local changes, don't overwrite content
                if (localEdits) {
                  // Only update metadata (pinned, color), not title/content
                  return {
                    ...prev,
                    is_pinned: updatedNote.is_pinned,
                    background_color: updatedNote.background_color,
                    updated_at: updatedNote.updated_at
                  };
                }

                if (shouldApplyRemote) {
                  return { ...prev, ...updatedNote, tags: prev.tags };
                }

                return prev;
              });

              // The editor only reads a note on a note switch, so a remote edit to the
              // OPEN note used to refresh the list preview while the editor kept the
              // old text — and the next keystroke saved that old text over the other
              // device's edit (audit F-N03). Push it into the editor, keeping the caret.
              if (shouldApplyRemote && lastLoadedNoteIdRef.current === id) {
                const ed = editorRef.current;
                if (ed && !ed.isDestroyed && typeof updatedNote.content === 'string' && ed.getHTML() !== updatedNote.content) {
                  loadIntoEditor(ed, updatedNote.content, true);
                  setContentValue(updatedNote.content);
                }
                if (typeof updatedNote.title === 'string') setTitleValue(updatedNote.title);
              }
            } else if (payload.eventType === 'DELETE') {
              const deletedNote = payload.old as Note;
              setNotes(prev => prev.filter(note => note.id !== deletedNote.id));
              setSelectedNote(prev => prev?.id === deletedNote.id ? null : prev);
            }
          }
        )
        .subscribe();

      // The effect may already have torn down while getSession() was in flight.
      if (disposed) {
        supabase.removeChannel(channel);
        return;
      }
      realtimeChannelRef.current = channel;
    };

    setupRealtime();

    return () => {
      disposed = true;
      if (realtimeChannelRef.current) {
        supabase.removeChannel(realtimeChannelRef.current);
        realtimeChannelRef.current = null;
      }
    };
  }, [setNotes]); // setNotes is stable (useListQuery), so this still runs once

  const discardFreshNote = useCallback(() => {
    const fresh = freshNoteRef.current;
    freshNoteRef.current = null;
    if (!fresh || fresh.touched) return;
    setNotes(prev => prev.filter(n => n.id !== fresh.id));
    if (readLastNote() === fresh.id) writeLastNote(null);
    void supabase.from('notes').delete().eq('id', fresh.id).then(({ error }) => {
      if (error) console.warn('Could not remove an empty new note', error.message);
    });
  }, [setNotes]);

  const createNote = async () => {
    // A double tap on + used to make two notes.
    if (creatingNoteRef.current) return;
    creatingNoteRef.current = true;
    if (isMobileView) keyboardKeeperRef.current?.focus({ preventScroll: true });
    setCreating(true);
    try {
      // Get the current authenticated user
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      
      if (!user) {
        throw new Error('User not authenticated');
      }

      // An empty title (shown as "Untitled") instead of "New Note": abandoned notes
      // used to pile up as identical "New Note" rows.
      const newNote = {
        title: "",
        content: "",
        user_id: user.id
      };

      const { data, error } = await supabase
        .from('notes')
        .insert([newNote])
        .select()
        .single();

      if (error) {
        throw error;
      }

      // A previous + he never wrote in goes before this one arrives.
      discardFreshNote();
      freshNoteRef.current = { id: data.id, touched: false };
      focusTitleForRef.current = data.id;
      // Add the new note to the beginning of the list
      setNotes(prevNotes => [data, ...prevNotes]);
      setSelectedNote(data);
      
  // Reset form values
  setTitleValue(data.title || "");
  setContentValue(data.content || "");
  if (editor) loadIntoEditor(editor, data.content || '');
      // Open it (on the phone that's the editor screen) with the title focused.
      showNote(data);
    } catch (err) {
      keyboardKeeperRef.current?.blur();
      toast({ title: 'Couldn’t create the note', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
    } finally {
      creatingNoteRef.current = false;
      setCreating(false);
    }
  };

  const updateNote = async (noteId: number, updates: NoteUpdate) => {
    touchNote(noteId);
    try {
      const { error } = await supabase
        .from('notes')
        .update(updates)
        .eq('id', noteId);

      if (error) {
        throw error;
      }

      // Update timestamp + any non-editor fields (or applied after save) in local list to keep previews fresh.
      setNotes(prevNotes => prevNotes.map(note => note.id === noteId ? { ...note, ...updates, updated_at: new Date().toISOString() } : note));
      if (selectedNote && selectedNote.id === noteId) {
        // Do not overwrite localTitle/localContent here to avoid cursor jump; only bump updated_at.
        setSelectedNote(prev => prev ? { ...prev, updated_at: new Date().toISOString(), ...('background_color' in updates || 'is_pinned' in updates ? updates : {}) } : null);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update note';
      setError(message);
      toast({ title: 'Error', description: 'Failed to update note.', variant: 'destructive' });
    }
  };

  /** Delete with Undo, no confirm (UI-RULES §6): the row goes when the toast runs out. */
  const deleteNote = (note: Note) => {
    const id = note.id;
    // A brand-new note being deleted is ours to remove now, not the quiet discard's.
    if (freshNoteRef.current?.id === id) freshNoteRef.current = null;
    const commit = () => {
      if (!pendingNoteDeletes.delete(id)) return;
      committingNoteIds.add(id);
      void supabase.from('notes').delete().eq('id', id).then(({ error }) => {
        committingNoteIds.delete(id);
        if (error) {
          showToast({ title: 'Couldn’t delete the note', description: 'It’s back in your list. Check your connection and try again.', variant: 'destructive' });
        } else {
          setNotes(prev => prev.filter(n => n.id !== id));
        }
        emitPendingNotes();
      });
    };
    pendingNoteDeletes.set(id, { timer: setTimeout(commit, UNDO_TOAST_MS), commit });
    emitPendingNotes();

    if (selectedNote && selectedNote.id === id) {
      const nextNote = notes.find(n => n.id !== id) ?? null;
      setSelectedNote(nextNote);
      if (readLastNote() === id) writeLastNote(nextNote?.id ?? null);
      if (isMobileView) backToList();
    }
    const undo = () => {
      const p = pendingNoteDeletes.get(id);
      if (!p) { showToast({ title: 'Already deleted', description: 'Undo ran out before this tap.' }); return; }
      clearTimeout(p.timer);
      pendingNoteDeletes.delete(id);
      emitPendingNotes();
      reopenAfterUndoRef.current?.(id);
    };
    toast({
      title: 'Note deleted',
      action: <ToastAction altText="Undo delete" onClick={undo}>Undo</ToastAction>,
    });
  };

  // Debounced auto-save functions
  const syncUnsaved = useCallback(() => {
    writeUnsaved([...failedSavesRef.current.values(), ...parkedSavesRef.current]);
    setUnsavedCount(failedSavesRef.current.size);
  }, []);

  const saveField = useCallback(async (noteId: number, field: 'title' | 'content', value: string, previous: string, quiet = false) => {
    const key = `${noteId}:${field}`;
    const seq = ++saveSeqRef.current;
    latestSeqRef.current.set(key, seq);
    inFlightSavesRef.current.set(noteId, (inFlightSavesRef.current.get(noteId) ?? 0) + 1);
    try {
      setSavingCount(c => c + 1);

      // Single round-trip: write the field and read back the server-generated updated_at.
      // We trust the DB's updated_at (not a client clock) so realtime echo-matching is exact.
      // Build an explicitly-typed payload — a computed key widens to
      // Record<string, string>, which the generated Update type rejects.
      const patch: NoteUpdate = field === 'title' ? { title: value } : { content: value };
      const { data: saved, error } = await supabase
        .from('notes')
        .update(patch)
        .eq('id', noteId)
        .select('updated_at')
        .single();
      if (error) throw error;

      const now = saved?.updated_at ?? new Date().toISOString();
      // Record the server timestamp of our own write so its realtime echo is ignored.
      ownWritesRef.current.add(now);
      if (ownWritesRef.current.size > 100) {
        ownWritesRef.current.delete(ownWritesRef.current.values().next().value as string);
      }
      // Reset local changes flag only if nothing else is still queued (e.g. the user
      // already switched to another note that has its own pending edit).
      if (!pendingTitleRef.current && !pendingContentRef.current) {
        hasLocalChangesRef.current = false;
      }
      // This save supersedes any older failed one for the same field.
      const failed = failedSavesRef.current.get(key);
      if (failed && failed.seq <= seq) {
        failedSavesRef.current.delete(key);
        syncUnsaved();
      }
      // Update list & selected note with new field value so previews stay fresh
      setNotes(prev => prev.map(n => n.id === noteId ? { ...n, [field]: value, updated_at: now } : n));
      setSelectedNote(prev => prev && prev.id === noteId ? { ...prev, [field]: value, updated_at: now } : prev);
    } catch (e) {
      // KEEP the edit (UX-48). This used to revert the list to `previous`, so after
      // "Save failed" a note switch reloaded the old text and the edit was gone.
      // Only the newest save for this field is kept; an older failure is moot.
      if (latestSeqRef.current.get(key) === seq) {
        const baseUpdatedAt = notesRef.current.find(n => n.id === noteId)?.updated_at ?? null;
        failedSavesRef.current.set(key, { noteId, field, value, previous, seq, baseUpdatedAt });
        syncUnsaved();
        setNotes(prev => prev.map(n => n.id === noteId ? { ...n, [field]: value } : n));
        setSelectedNote(prev => prev && prev.id === noteId ? { ...prev, [field]: value } : prev);
      }
      // Background retries stay quiet — the footer already says "Unsaved changes".
      if (!quiet) {
        const message = e instanceof Error ? e.message : 'Could not save note';
        toast({ title: 'Save failed — kept, will retry', description: message, variant: 'destructive' });
      }
    } finally {
      const left = (inFlightSavesRef.current.get(noteId) ?? 1) - 1;
      if (left > 0) inFlightSavesRef.current.set(noteId, left);
      else inFlightSavesRef.current.delete(noteId);
      setSavingCount(c => Math.max(0, c - 1));
    }
  }, [toast, syncUnsaved, setNotes]);

  // Re-send every failed save that isn't already superseded by a queued one.
  const retryFailedSaves = useCallback(() => {
    for (const f of [...failedSavesRef.current.values()]) {
      const queued = f.field === 'title' ? pendingTitleRef.current : pendingContentRef.current;
      if (queued?.noteId === f.noteId) continue; // the queued save carries a newer value
      if ((inFlightSavesRef.current.get(f.noteId) ?? 0) > 0) continue;
      void saveField(f.noteId, f.field, f.value, f.previous, true);
    }
  }, [saveField]);

  const scheduleTitleSave = useCallback((noteId: number, newValue: string, previous: string) => {
    pendingTitleRef.current = { noteId, value: newValue, previous };
    setEditQueued(true);
    if (titleTimeoutRef.current) clearTimeout(titleTimeoutRef.current);
    titleTimeoutRef.current = setTimeout(() => {
      titleTimeoutRef.current = null;
      const p = pendingTitleRef.current;
      pendingTitleRef.current = null;
      if (!pendingContentRef.current) setEditQueued(false);
      if (p) saveField(p.noteId, 'title', p.value, p.previous);
    }, AUTOSAVE_DELAY_MS);
  }, [saveField]);

  const scheduleContentSave = useCallback((noteId: number, newValue: string, previous: string) => {
    pendingContentRef.current = { noteId, value: newValue, previous };
    setEditQueued(true);
    if (contentTimeoutRef.current) clearTimeout(contentTimeoutRef.current);
    contentTimeoutRef.current = setTimeout(() => {
      contentTimeoutRef.current = null;
      const p = pendingContentRef.current;
      pendingContentRef.current = null;
      if (!pendingTitleRef.current) setEditQueued(false);
      if (p) saveField(p.noteId, 'content', p.value, p.previous);
    }, AUTOSAVE_DELAY_MS);
  }, [saveField]);

  // Immediately persist any debounced-but-not-yet-saved title/content. Called when
  // switching notes, on unmount, and before the tab unloads, so the last keystrokes
  // before navigating away are never dropped.
  const flushPendingSaves = useCallback(() => {
    if (titleTimeoutRef.current) { clearTimeout(titleTimeoutRef.current); titleTimeoutRef.current = null; }
    if (contentTimeoutRef.current) { clearTimeout(contentTimeoutRef.current); contentTimeoutRef.current = null; }
    const pt = pendingTitleRef.current; pendingTitleRef.current = null;
    const pc = pendingContentRef.current; pendingContentRef.current = null;
    setEditQueued(false);
    if (pt) saveField(pt.noteId, 'title', pt.value, pt.previous);
    if (pc) saveField(pc.noteId, 'content', pc.value, pc.previous);
    retryFailedSaves();
  }, [saveField, retryFailedSaves]);

  // Retry failed saves when the connection returns, and every 15 s while any remain.
  useEffect(() => {
    if (unsavedCount === 0) return;
    const onOnline = () => retryFailedSaves();
    window.addEventListener('online', onOnline);
    const timer = window.setInterval(retryFailedSaves, 15_000);
    return () => {
      window.removeEventListener('online', onOnline);
      window.clearInterval(timer);
    };
  }, [unsavedCount, retryFailedSaves]);

  const handleTitleChange = (val: string) => {
    setTitleValue(val);
    if (selectedNote) touchNote(selectedNote.id);
    // Mark that user has made local changes
    hasLocalChangesRef.current = true;
    if (selectedNote) {
      // Always (re)schedule, even when the value is back to the saved one: skipping
      // it left the earlier queued save alive, so select-all/delete/undo inside the
      // debounce window still wrote the emptied text (audit F-N02).
      scheduleTitleSave(selectedNote.id, val, selectedNote.title || '');
    }
  };

  const handleContentChange = (html: string) => {
    setContentValue(html);
    if (selectedNote) touchNote(selectedNote.id);
    // Mark that user has made local changes
    hasLocalChangesRef.current = true;
    if (selectedNote) {
      // Always (re)schedule — see handleTitleChange (audit F-N02).
      scheduleContentSave(selectedNote.id, html, selectedNote.content || '');
    }
    // Note: We do NOT call editor.commands.setContent(html) here because
    // that would reset the cursor position. The editor's content is already
    // up-to-date from the user's typing, we just need to save it.
  };

  // Handle tag changes for the current note
  const handleTagsChange = async (newTags: Tag[]) => {
    if (!selectedNote) return;
    touchNote(selectedNote.id);

    setCurrentNoteTags(newTags);

    try {
      // Create any new tags that have negative IDs (temporary)
      const tagsToSave: Tag[] = [];
      let createdAny = false;
      for (const tag of newTags) {
        if (tag.id < 0) {
          createdAny = true;
          // New tag - create it
          const created = await createTag(tag.name, tag.color);
          tagsToSave.push(created);
        } else {
          tagsToSave.push(tag);
        }
      }

      // Save tags to note
      await setNoteTags(selectedNote.id, tagsToSave.map(t => t.id));

      // Refresh available tags only when one was just created.
      if (createdAny) void fetchTags();

      // Update the note in the list with new tags
      setNotes(prev => prev.map(n =>
        n.id === selectedNote.id ? { ...n, tags: tagsToSave } : n
      ));

      toast({ title: 'Tags saved' });
    } catch (err) {
      console.error('Failed to save tags:', err);
      toast({ title: 'Couldn’t save the tags', variant: 'destructive' });
      // Revert to previous tags
      const previousTags = await fetchNoteTags(selectedNote.id);
      setCurrentNoteTags(previousTags);
    }
  };

  const wordCount = useMemo(() => wordCountOf(contentValue), [contentValue]);

  // Toggle pin status for selected note
  // Optimistic: the pin flips at once and is put back if the write fails.
  const handleTogglePin = async () => {
    if (!selectedNote) return;
    const id = selectedNote.id;
    const next = !selectedNote.is_pinned;
    const apply = (pinned: boolean) => {
      setNotes(prev => prev.map(n => n.id === id ? { ...n, is_pinned: pinned } : n));
      setSelectedNote(prev => prev && prev.id === id ? { ...prev, is_pinned: pinned } : prev);
    };
    apply(next);
    const { error } = await supabase.from('notes').update({ is_pinned: next }).eq('id', id);
    if (error) {
      apply(!next);
      toast({ title: next ? 'Couldn’t pin the note' : 'Couldn’t unpin the note', variant: 'destructive' });
    }
  };

  // Change category of selected note
  const handleCategoryChange = async (category: string | null) => {
    if (!selectedNote) return;
    try {
      await updateNote(selectedNote.id, { background_color: category });
    } catch (err) {
      toast({ title: 'Couldn’t change the colour', variant: 'destructive' });
    }
  };

  // Opening Share starts from THIS note's share, not whatever the previously shared
  // note left behind — the dialog used to show and copy note A's link on note B, and
  // its edit switch (never loaded from the existing share) silently flipped
  // permissions on "Create / Update" (audit F-N07). Read-only lookup.
  const handleShareOpenChange = async (open: boolean) => {
    setShareOpen(open);
    if (!open || !selectedNote) return;
    const noteId = selectedNote.id;
    setShareLink(null);
    setAllowEditShare(false);
    const { data } = await supabase
      .from('shared_notes')
      .select('id, allow_edit')
      .eq('note_id', noteId)
      .limit(1);
    const existing = data?.[0];
    if (existing) {
      setAllowEditShare(!!existing.allow_edit);
      setShareLink(`${window.location.origin}/notes/share/${existing.id}`);
    }
  };

  // Generate or fetch existing share link
  const generateShareLink = async () => {
    if (!selectedNote) return;
    setGeneratingShare(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) throw new Error('Not authenticated');
      // Check existing
      const { data: existing, error: existingErr } = await supabase
        .from('shared_notes')
        .select('id, allow_edit')
        .eq('note_id', selectedNote.id)
        .eq('owner_id', user.id)
        .maybeSingle();
      let shareId: string;
      if (existing && !existingErr) {
        shareId = existing.id as string;
        // If allow_edit changed, update
        if (existing.allow_edit !== allowEditShare) {
          const { error: updErr } = await supabase.from('shared_notes').update({ allow_edit: allowEditShare }).eq('id', shareId);
          if (updErr) throw updErr;
        }
      } else {
        const { data: inserted, error: insertErr } = await supabase
          .from('shared_notes')
          .insert([{ note_id: selectedNote.id, owner_id: user.id, allow_edit: allowEditShare }])
          .select('id')
          .single();
        if (insertErr || !inserted) throw insertErr || new Error('Failed to create share');
        shareId = inserted.id as string;
      }
      const origin = window.location.origin;
      const full = `${origin}/notes/share/${shareId}`;
      setShareLink(full);
      toast({ title: 'Share link ready', description: allowEditShare ? 'Editing enabled' : 'Read-only link created' });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Could not create share link';
      toast({ title: 'Share failed', description: message, variant: 'destructive' });
    } finally {
      setGeneratingShare(false);
    }
  };

  // Tiptap toolbar helpers
  type ActiveEditor = NonNullable<ReturnType<typeof useEditor>>;
  const run = (cb: (e: ActiveEditor) => void) => () => { if (editor) { editor.chain().focus(); cb(editor); } };
  // Persist pending edits when the page goes away.
  //
  // `beforeunload` alone was not enough: flushPendingSaves() issues an async
  // request, and the browser tears the page down without waiting for it, so the
  // last keystrokes within the debounce window were lost. `visibilitychange →
  // hidden` fires *before* teardown (and is the only reliable signal on mobile,
  // where beforeunload often never runs), giving the write time to land.
  // beforeunload is kept purely to warn if something is still in flight.
  useEffect(() => {
    const hasPending = () =>
      Boolean(pendingTitleRef.current || pendingContentRef.current) || failedSavesRef.current.size > 0;

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flushPendingSaves();
    };
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!hasPending()) return;
      flushPendingSaves();
      e.preventDefault();
      e.returnValue = '';
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      flushPendingSaves();
    };
  }, [flushPendingSaves]);

  // Dates in his Region format (Settings → Region), e.g. "20 Dec" for en-IN.
  const formatDate = (dateString: string) => {
    try { return noteDateLabel(dateString, Date.now(), getCachedPrefs().locale); }
    catch { return noteDateLabel(dateString); } // a locale the browser doesn't know
  };

  // ── Navigation ─────────────────────────────────────────────────────────────
  // Phone: opening a note pushes ?note=<id>, so Back returns to the list. iPad /
  // laptop: the URL follows the open note (replace), so a reload reopens it.
  const showNote = (note: Note) => {
    setSelectedNote(note);
    const target = `${location.pathname}?note=${note.id}`;
    if (isMobileView) navigate(target, { state: { fromList: true } });
    else navigate(target, { replace: true });
  };
  // Undo of a delete reopens the note on iPad / laptop, where deleting had moved off it.
  // A ref, so an Undo tapped after leaving Notes does nothing here.
  const reopenAfterUndoRef = useRef<((id: number) => void) | null>(null);
  useEffect(() => {
    reopenAfterUndoRef.current = (id: number) => {
      if (isMobileView) return;
      const back = allNotesRef.current.find(n => n.id === id);
      if (back) showNote(back);
    };
    return () => { reopenAfterUndoRef.current = null; };
  });
  const backToList = () => {
    flushPendingSaves();
    if ((location.state as { fromList?: boolean } | null)?.fromList) navigate(-1);
    else navigate(location.pathname, { replace: true });
  };

  // ── List ───────────────────────────────────────────────────────────────────
  const notebooks = useMemo(() => notebooksOf(notes), [notes]);
  // A remembered notebook that no note uses any more falls back to All.
  const activeNotebook = notebook && notebooks.some(b => b.name === notebook) ? notebook : null;
  const chooseNotebook = (name: string | null) => { setNotebook(name); writeNotebook(name); };

  const filteredNotes = useMemo(() => notes.filter(note => {
    // Every word must match somewhere (title, body, or tag names).
    if (searchQuery.trim()) {
      const words = searchQuery.toLowerCase().split(/\s+/).filter(Boolean);
      const haystack = [
        note.title || '',
        (note.content || '').replace(/<[^>]+>/g, ' '),
        ...(note.tags?.map(t => t.name) || []),
      ].join(' ').toLowerCase();
      if (!words.every(w => haystack.includes(w))) return false;
    }
    if (activeNotebook && !(note.tags ?? []).some(t => t.name === activeNotebook)) return false;
    return true;
  }), [notes, searchQuery, activeNotebook]);

  // Client-side pages of 50 cap the DOM size (the fetch is still one request).
  const totalPages = Math.ceil(filteredNotes.length / notesPerPage);
  const paginatedNotes = filteredNotes.slice((currentPage - 1) * notesPerPage, currentPage * notesPerPage);
  useEffect(() => { setCurrentPage(1); }, [searchQuery, activeNotebook]);

  const groups = groupNotes(paginatedNotes, n => sortStampRef.current.get(n.id) ?? n.updated_at);
  const lastId = readLastNote();
  // Not offered when the note is already on the first screenful of rows.
  const firstScreen = groups.flatMap(g => g.notes).slice(0, 8).map(n => n.id);
  const continueNote = isMobileView && !searchQuery && !loading && lastId != null && !firstScreen.includes(lastId)
    ? notes.find(n => n.id === lastId) ?? null
    : null;

  // ── Editor ─────────────────────────────────────────────────────────────────
  // On the phone the editor shows only the note the URL names.
  const openNote = isMobileView
    ? (selectedNote && String(selectedNote.id) === noteParam ? selectedNote : null)
    : selectedNote;
  // Leaving a new note he never wrote in (back, another note) deletes it, quietly.
  const prevOpenIdRef = useRef<number | null>(null);
  useEffect(() => {
    const prev = prevOpenIdRef.current;
    prevOpenIdRef.current = openNote?.id ?? null;
    const fresh = freshNoteRef.current;
    if (fresh && prev === fresh.id && openNote?.id !== fresh.id) discardFreshNote();
  }, [openNote?.id, discardFreshNote]);
  // …and so does leaving Notes. (Mount-only on purpose: the ref holds the current one.)
  useEffect(() => () => discardFreshNote(), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Focus the new note's title once its input is on screen. A timer raced the phone's
  // editor screen, which mounts later than the tap, and his typing went nowhere.
  const openNoteId = openNote?.id ?? null;
  const focusNewTitle = useCallback(() => {
    const el = titleInputRef.current;
    if (!el || openNoteId == null || focusTitleForRef.current !== openNoteId) return;
    focusTitleForRef.current = null;
    el.focus({ preventScroll: true });
  }, [openNoteId]);
  const titleRef = useCallback((el: HTMLInputElement | null) => {
    titleInputRef.current = el;
    focusNewTitle();
  }, [focusNewTitle]);
  useEffect(focusNewTitle, [focusNewTitle]);
  const notebookOf = (n: Note | null) => n?.tags?.[0]?.name ?? null;
  const saveState = isSaving ? 'Saving…' : unsavedCount > 0 ? 'Not saved, retrying' : 'Saved';
  const hideKeyboard = () => {
    editor?.commands.blur();
    (document.activeElement as HTMLElement | null)?.blur?.();
  };

  const formatTools: { icon: LucideIcon; label: string; active?: string; action: () => void; disabled?: boolean }[] = editor ? [
    { icon: Bold, label: 'Bold', active: 'bold', action: () => editor.chain().focus().toggleBold().run() },
    { icon: Italic, label: 'Italic', active: 'italic', action: () => editor.chain().focus().toggleItalic().run() },
    { icon: UnderlineIcon, label: 'Underline', active: 'underline', action: () => editor.chain().focus().toggleUnderline().run() },
    { icon: List, label: 'Bulleted list', active: 'bulletList', action: () => editor.chain().focus().toggleBulletList().run() },
    { icon: ListOrdered, label: 'Numbered list', active: 'orderedList', action: () => editor.chain().focus().toggleOrderedList().run() },
    { icon: Undo, label: 'Undo', action: () => editor.chain().focus().undo().run(), disabled: !editor.can().undo() },
    { icon: Redo, label: 'Redo', action: () => editor.chain().focus().redo().run(), disabled: !editor.can().redo() },
  ] : [];
  const formatBar = (
    <div className="flex items-center gap-1" role="toolbar" aria-label="Formatting">
      {formatTools.map(t => {
        const on = t.active ? editor?.isActive(t.active) : false;
        return (
          <button
            key={t.label}
            type="button"
            // Keep the caret in the editor: a tap on the bar must not blur it (or the keyboard drops).
            onMouseDown={e => e.preventDefault()}
            onClick={t.action}
            disabled={t.disabled}
            aria-label={t.label}
            aria-pressed={t.active ? !!on : undefined}
            className={cn(
              'flex h-[44px] w-[44px] items-center justify-center rounded-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 md:h-[32px] md:w-[32px] touch:h-[44px] touch:w-[44px]',
              on ? 'bg-primary/15 text-foreground' : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
            )}
          >
            <t.icon className="h-4 w-4" />
          </button>
        );
      })}
    </div>
  );

  const editorPane = openNote ? (
    <div className="flex h-full min-h-0 flex-col">
      {/* Slim bar: Back (phone), where it lives, save state, pin, share, more. */}
      <div className="flex min-h-14 items-center gap-1 border-b border-border px-2 pt-[env(safe-area-inset-top)] md:min-h-12 md:px-4 md:pt-0">
        {isMobileView ? (
          <Button variant="ghost" onClick={backToList} className="h-11 min-w-0 gap-1 px-2 text-primary hover:text-primary">
            <ChevronLeft className="h-5 w-5 shrink-0" aria-hidden />
            <span className="truncate">{notebookOf(openNote) ?? 'Notes'}</span>
          </Button>
        ) : (
          <span className="min-w-0 truncate text-sm text-muted-foreground">{notebookOf(openNote) ?? ''}</span>
        )}
        <div className="flex-1" />
        <span className={cn('px-2 text-caption', unsavedCount > 0 && !isSaving ? 'text-warning' : 'text-muted-foreground')} aria-live="polite">
          {saveState}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 md:h-9 md:w-9"
          onClick={handleTogglePin}
          aria-pressed={!!openNote.is_pinned}
          aria-label={openNote.is_pinned ? 'Unpin note' : 'Pin note'}
        >
          <Pin className={cn('h-4 w-4', openNote.is_pinned && 'fill-current text-foreground')} />
        </Button>
        <Button variant="ghost" size="icon" className="hidden md:inline-flex md:h-9 md:w-9" onClick={() => handleShareOpenChange(true)} aria-label="Share note">
          <Share2 className="h-4 w-4" />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-11 w-11 md:h-9 md:w-9" aria-label="More actions">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem className="md:hidden" onClick={() => handleShareOpenChange(true)}>
              <Share2 className="mr-2 h-4 w-4" /> Share
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <span className="mr-2 h-3 w-3 rounded-full border border-border-strong" style={{ backgroundColor: NOTE_COLOURS.find(c => c.value === (openNote.background_color ?? null))?.hex ?? 'transparent' }} aria-hidden />
                Colour
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {NOTE_COLOURS.map(c => (
                  <DropdownMenuItem key={c.label} onClick={() => handleCategoryChange(c.value)}>
                    <span className="mr-2 h-3 w-3 rounded-full border border-border-strong" style={{ backgroundColor: c.hex ?? 'transparent' }} aria-hidden />
                    {c.label}
                    {(openNote.background_color ?? null) === c.value && <span className="ml-auto text-caption text-muted-foreground">Current</span>}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => deleteNote(openNote)}>
              <Trash2 className="mr-2 h-4 w-4" /> Delete note
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* iPad / laptop: formatting sits under the bar. The phone gets it above the keyboard. */}
      {/* The bar sits on the text column, Bold's icon over the text's left edge (minus the button's own padding). */}
      {!isMobileView && (
        <div className="border-b border-border py-1">
          <div className="mx-auto w-full max-w-3xl px-4 md:px-8">
            <div className="-ml-[8px] touch:-ml-[14px]">{formatBar}</div>
          </div>
        </div>
      )}

      <div
        className="min-h-0 flex-1 overflow-y-auto"
        style={isMobileView ? { paddingBottom: keyboardInset + 64 } : undefined}
      >
        <div className="mx-auto w-full max-w-3xl px-4 py-5 md:px-8 md:py-8">
          <input
            ref={titleRef}
            value={titleValue}
            onChange={(e) => handleTitleChange(e.target.value)}
            onKeyDown={(e) => {
              // Enter goes on to the body, as in every notes app.
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); editor?.commands.focus('start'); }
            }}
            placeholder="Untitled"
            aria-label="Title"
            className="w-full bg-transparent text-h1 font-heading text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <p className="mt-1 text-caption text-muted-foreground">
            Edited {formatDistanceToNowStrict(new Date(openNote.updated_at), { addSuffix: true })}
            {' · '}{wordCount} {wordCount === 1 ? 'word' : 'words'}
          </p>
          <div className="mt-3">
            <CompactTagSelector
              selectedTags={currentNoteTags}
              onChange={handleTagsChange}
              availableTags={availableTags}
              maxTags={3}
            />
          </div>
          {editor && (
            <EditorContent
              editor={editor}
              className="mt-5 min-h-[40vh] min-w-0 [overflow-wrap:anywhere] focus:outline-none [&_.ProseMirror]:min-h-[40vh] [&_.ProseMirror]:p-0 [&_.ProseMirror]:outline-none"
            />
          )}
        </div>
      </div>

      {isMobileView && (
        <div
          className="fixed inset-x-0 z-40 flex items-center justify-between gap-2 border-t border-border bg-background px-2 pb-[env(safe-area-inset-bottom)]"
          style={{ bottom: keyboardInset }}
        >
          <div className="min-w-0 overflow-x-auto [scrollbar-width:none]">{formatBar}</div>
          {keyboardInset > 0 && (
            <Button variant="ghost" className="h-11 shrink-0 px-3" onMouseDown={e => e.preventDefault()} onClick={hideKeyboard}>
              Done
            </Button>
          )}
        </div>
      )}
    </div>
  ) : (
    <div className="flex h-full items-center justify-center">
      {loading ? (
        <div className="w-full max-w-3xl space-y-3 px-8" aria-busy="true" aria-label="Loading note">
          <Skeleton className="h-7 w-1/2" />
          <Skeleton className="h-3 w-1/4" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
        </div>
      ) : isMobileView && noteParam ? (
        <EmptyState
          icon={FileText}
          title="This note isn’t here any more"
          description="It may have been deleted on another device."
          action={<Button variant="outline" onClick={backToList}>Back to notes</Button>}
        />
      ) : (
        <EmptyState
          icon={FileText}
          title={notes.length === 0 ? 'No notes yet' : 'Pick a note'}
          description={notes.length === 0 ? 'Use + above the list to write your first one.' : 'Or use + above the list to start a new one.'}
        />
      )}
    </div>
  );

  return (
    <div className="h-dvh overflow-hidden">
      {/* See keyboardKeeperRef. 16 px so iOS doesn't zoom when it takes focus. */}
      <input
        ref={keyboardKeeperRef}
        aria-hidden="true"
        tabIndex={-1}
        className="pointer-events-none fixed left-0 top-0 h-px w-px text-[16px] opacity-0"
      />
      <div className="flex h-full">
        <AppSidebar />

        <div className="flex h-full min-w-0 flex-1 overflow-hidden">
          {/* List pane: the whole screen on a phone (until a note opens), a column from md up. */}
          <div className={cn(
            'h-full min-h-0 bg-card',
            isMobileView ? (phoneEditor ? 'hidden' : 'w-full') : 'w-80 shrink-0 border-r border-border xl:w-96',
          )}>
            <NotesList
              loading={loading}
              error={error ?? listError}
              totalNotes={notes.length}
              groups={groups}
              noMatches={!loading && notes.length > 0 && filteredNotes.length === 0}
              selectedId={isMobileView ? null : selectedNote?.id ?? null}
              continueNote={continueNote}
              searchQuery={searchQuery}
              onSearch={setSearchQuery}
              notebooks={notebooks}
              notebook={activeNotebook}
              onNotebook={chooseNotebook}
              onOpen={showNote}
              onCreate={createNote}
              creating={creating}
              onMenu={toggleSidebar}
              formatDate={formatDate}
              pagination={filteredNotes.length > notesPerPage ? {
                page: currentPage,
                totalPages,
                from: (currentPage - 1) * notesPerPage + 1,
                to: Math.min(currentPage * notesPerPage, filteredNotes.length),
                total: filteredNotes.length,
                onPage: setCurrentPage,
              } : null}
            />
          </div>

          {/* Editor pane */}
          <div className={cn('h-full min-h-0 min-w-0 flex-1', isMobileView && !phoneEditor && 'hidden')}>
            {editorPane}
          </div>
        </div>
      </div>

      <Dialog open={shareOpen} onOpenChange={handleShareOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Share note</DialogTitle>
            <DialogDescription>Anyone with the link can read this note.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium">Allow editing</p>
                <p className="text-caption text-muted-foreground">People with the link can change it</p>
              </div>
              <Switch checked={allowEditShare} onCheckedChange={v => setAllowEditShare(!!v)} aria-label="Allow editing" />
            </div>
            {shareLink && (
              <div className="flex gap-2">
                <Input readOnly value={shareLink} aria-label="Share link" className="text-[16px] md:text-[14px]" />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-10 w-10 shrink-0"
                  aria-label="Copy link"
                  onClick={() => {
                    navigator.clipboard.writeText(shareLink);
                    toast({ title: 'Link copied' });
                  }}
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            )}
            <Button onClick={generateShareLink} disabled={generatingShare || !selectedNote} className="w-full">
              {generatingShare ? 'Saving…' : shareLink ? 'Update link' : 'Create link'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

    </div>
  );
};

export default Notes;
