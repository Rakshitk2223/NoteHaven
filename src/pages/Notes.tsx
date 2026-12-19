import { useState, useEffect, useCallback, useRef, type CSSProperties } from "react";
import { useDocumentTitle } from "@/hooks/use-document-title";
import { useSidebar } from "@/contexts/SidebarContext";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLocation, useNavigate } from "react-router-dom";
import { Plus, Trash2, Menu, Pin, Bold, Italic, Underline as UnderlineIcon, Palette, Lightbulb, List, Share2, Check, ListOrdered, Search, X, Undo, Redo } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { motion } from "framer-motion";
// Markdown-based editor now replaces previous contentEditable implementation
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
// Removed Textarea split-view in favor of Tiptap WYSIWYG
import AppSidebar from "@/components/AppSidebar";
import { supabase } from "@/integrations/supabase/client";
import { cn, getContrastTextColor, sanitizePreview } from "@/lib/utils";
import { maskSecretsInHtml } from "@/lib/secret-mask";
import { useToast } from "@/components/ui/use-toast";
import { CompactTagSelector } from "@/components/CompactTagSelector";
import { TagBadge } from "@/components/TagBadge";
import { TagFilter } from "@/components/TagFilter";
import { fetchUserTags, fetchNoteTags, setNoteTags, createTag, type Tag } from "@/lib/tags";
// Removed markdown rendering libraries; now storing & rendering raw HTML
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import { EditorState, TextSelection } from '@tiptap/pm/state';

import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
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
  const caret = editor.state.selection.from;
  editor.commands.setContent(html);
  const { doc, plugins } = editor.state;
  const selection = keepCaret
    ? TextSelection.near(doc.resolve(Math.min(caret, doc.content.size)))
    : editor.state.selection;
  editor.view.updateState(EditorState.create({ doc, plugins, selection }));
}

// HTML-only persistence: any legacy markdown handling removed

const Notes = () => {
  const location = useLocation();
  const navigate = useNavigate();
  useDocumentTitle("Notes");
  const { isCollapsed: sidebarCollapsed, toggle: toggleSidebar } = useSidebar();
  const [notes, setNotes] = useState<Note[]>([]);
  const [selectedNote, setSelectedNote] = useState<Note | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const isMobileView = useIsMobile();
  const [showNoteList, setShowNoteList] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  
  // Local editor states (HTML persistence)
  const [titleValue, setTitleValue] = useState("");
  const [contentValue, setContentValue] = useState(""); // HTML string persisted
  const editorRef = useRef<ReturnType<typeof useEditor> | null>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const creatingNoteRef = useRef(false);
  const [isSaving, setIsSaving] = useState(false);
  const [wordCount, setWordCount] = useState(0);
  const [lineCount, setLineCount] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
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
  notesRef.current = notes;
  // Track last loaded note ID to prevent cursor reset on auto-save
  const lastLoadedNoteIdRef = useRef<number | null>(null);
  // Sharing state
  const [shareOpen, setShareOpen] = useState(false);
  const [allowEditShare, setAllowEditShare] = useState(false);
  const [shareLink, setShareLink] = useState<string | null>(null);
  const [generatingShare, setGeneratingShare] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [noteToDelete, setNoteToDelete] = useState<Note | null>(null);
  // Semantic note categories with theme-integrated styling (Microsoft Sticky Notes inspired)
  const noteCategories = [
    { 
      label: 'Default', 
      value: null, 
      icon: '📝',
      description: 'No color',
      borderColor: 'transparent',
      bgLight: 'transparent',
      bgDark: 'transparent'
    },
    { 
      label: 'Yellow', 
      value: 'yellow', 
      icon: '💛',
      description: 'Ideas & notes',
      borderColor: '#F59E0B',
      bgLight: 'rgba(253, 224, 71, 0.2)',
      bgDark: 'rgba(161, 98, 7, 0.25)'
    },
    { 
      label: 'Green', 
      value: 'green', 
      icon: '💚',
      description: 'Tasks & success',
      borderColor: '#10B981',
      bgLight: 'rgba(134, 239, 172, 0.25)',
      bgDark: 'rgba(6, 95, 70, 0.3)'
    },
    { 
      label: 'Blue', 
      value: 'blue', 
      icon: '💙',
      description: 'Information',
      borderColor: '#3B82F6',
      bgLight: 'rgba(147, 197, 253, 0.25)',
      bgDark: 'rgba(30, 64, 175, 0.3)'
    },
    { 
      label: 'Purple', 
      value: 'purple', 
      icon: '💜',
      description: 'Creative ideas',
      borderColor: '#A855F7',
      bgLight: 'rgba(216, 180, 254, 0.25)',
      bgDark: 'rgba(107, 33, 168, 0.3)'
    },
    { 
      label: 'Pink', 
      value: 'pink', 
      icon: '💗',
      description: 'Important',
      borderColor: '#EC4899',
      bgLight: 'rgba(251, 207, 232, 0.3)',
      bgDark: 'rgba(131, 24, 67, 0.3)'
    },
    { 
      label: 'Red', 
      value: 'red', 
      icon: '❤️',
      description: 'Urgent',
      borderColor: '#EF4444',
      bgLight: 'rgba(254, 202, 202, 0.3)',
      bgDark: 'rgba(127, 29, 29, 0.35)'
    },
    { 
      label: 'Orange', 
      value: 'orange', 
      icon: '🧡',
      description: 'Reminders',
      borderColor: '#F97316',
      bgLight: 'rgba(254, 215, 170, 0.3)',
      bgDark: 'rgba(124, 45, 18, 0.35)'
    },
    { 
      label: 'Gray', 
      value: 'gray', 
      icon: '🩶',
      description: 'Archive',
      borderColor: '#6B7280',
      bgLight: 'rgba(229, 231, 235, 0.4)',
      bgDark: 'rgba(55, 65, 81, 0.3)'
    }
  ];

  // Get category styling for a note
  const getCategoryStyle = (category: string | null) => {
    const cat = noteCategories.find(c => c.value === category);
    if (!cat || !cat.value) {
      return {
        borderLeft: '4px solid transparent',
        backgroundColor: 'transparent'
      };
    }
    
    const isDark = document.documentElement.classList.contains('dark');
    return {
      borderLeft: `4px solid ${cat.borderColor}`,
      backgroundColor: isDark ? cat.bgDark : cat.bgLight
    };
  };

  // Auto-save debounce window (ms). Short enough to feel instant, long enough to batch keystrokes.
  const AUTOSAVE_DELAY_MS = 800;
  // Debouncing for auto-save - using refs to avoid re-renders and memory leaks
  const titleTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const contentTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  // Latest unsaved payloads, so a pending save can be flushed immediately on note switch / unmount
  const pendingTitleRef = useRef<{ noteId: number; value: string; previous: string } | null>(null);
  const pendingContentRef = useRef<{ noteId: number; value: string; previous: string } | null>(null);

  // Fetch notes on component mount
  useEffect(() => {
    fetchNotes();
    fetchTags();
  }, []);

  // Fetch all user tags
  const fetchTags = async () => {
    try {
      const tags = await fetchUserTags();
      setAvailableTags(tags);
    } catch (err) {
      console.error('Failed to fetch tags:', err);
    }
  };

  // Load tags for current note when selected
  useEffect(() => {
    const loadNoteTags = async () => {
      if (selectedNote?.id) {
        try {
          const tags = await fetchNoteTags(selectedNote.id);
          setCurrentNoteTags(tags);
        } catch (err) {
          console.error('Failed to load note tags:', err);
        }
      } else {
        setCurrentNoteTags([]);
      }
    };
    loadNoteTags();
    // Keyed on the id: every autosave replaces selectedNote, which refetched tags
    // and could drop a tag added a moment before.
  }, [selectedNote?.id]);

  // Initialize Tiptap editor (v2) once (HTML internal & persisted)
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: false, codeBlock: false }),
      Underline,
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
      // If on mobile, ensure editor is shown
      setShowNoteList(false);
    }
  }, [location.search, notes]);

  const fetchNotes = async () => {
    try {
      setLoading(true);
      setError(null);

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
      setNotes(finalList);

      // Select the first note by default
      if (finalList.length > 0 && !selectedNote) {
        setSelectedNote(finalList[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch notes');
    } finally {
      setLoading(false);
    }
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
  }, []);

  const createNote = async () => {
    // A double tap on + used to make two notes.
    if (creatingNoteRef.current) return;
    creatingNoteRef.current = true;
    try {
      // Get the current authenticated user
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      
      if (!user) {
        throw new Error('User not authenticated');
      }

      const newNote = {
        title: "New Note",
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

      // Add the new note to the beginning of the list
      setNotes(prevNotes => [data, ...prevNotes]);
      setSelectedNote(data);
      
  // Reset form values
  setTitleValue(data.title || "");
  setContentValue(data.content || "");
  if (editor) loadIntoEditor(editor, data.content || '');
      // On the phone + is tapped from the list: open the new note, and have the
      // placeholder title selected so typing replaces it.
      setShowNoteList(false);
      setTimeout(() => { titleInputRef.current?.focus(); titleInputRef.current?.select(); }, 50);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create note';
      setError(message);
      toast({ title: 'Error', description: 'Failed to create note.', variant: 'destructive' });
    } finally {
      creatingNoteRef.current = false;
    }
  };

  const updateNote = async (noteId: number, updates: NoteUpdate) => {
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

  const deleteNote = async (noteId: number) => {
    try {
      const { error } = await supabase
        .from('notes')
        .delete()
        .eq('id', noteId);

      if (error) {
        throw error;
      }

      // Remove the note from the list
      const updatedNotes = notes.filter(note => note.id !== noteId);
      setNotes(updatedNotes);

      // If the deleted note was selected, select the next available note
      if (selectedNote && selectedNote.id === noteId) {
        const nextNote = updatedNotes[0] || null;
        setSelectedNote(nextNote);
      }
      
      toast({ title: 'Note deleted', description: 'The note has been permanently deleted.' });
      setDeleteConfirmOpen(false);
      setNoteToDelete(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to delete note';
      setError(message);
      toast({ title: 'Error', description: 'Failed to delete note.', variant: 'destructive' });
    }
  };

  const confirmDeleteNote = (note: Note) => {
    setNoteToDelete(note);
    setDeleteConfirmOpen(true);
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
      setIsSaving(true);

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
      setIsSaving(false);
    }
  }, [toast, syncUnsaved]);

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
    if (titleTimeoutRef.current) clearTimeout(titleTimeoutRef.current);
    titleTimeoutRef.current = setTimeout(() => {
      titleTimeoutRef.current = null;
      const p = pendingTitleRef.current;
      pendingTitleRef.current = null;
      if (p) saveField(p.noteId, 'title', p.value, p.previous);
    }, AUTOSAVE_DELAY_MS);
  }, [saveField]);

  const scheduleContentSave = useCallback((noteId: number, newValue: string, previous: string) => {
    pendingContentRef.current = { noteId, value: newValue, previous };
    if (contentTimeoutRef.current) clearTimeout(contentTimeoutRef.current);
    contentTimeoutRef.current = setTimeout(() => {
      contentTimeoutRef.current = null;
      const p = pendingContentRef.current;
      pendingContentRef.current = null;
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

    setCurrentNoteTags(newTags);

    try {
      // Create any new tags that have negative IDs (temporary)
      const tagsToSave: Tag[] = [];
      for (const tag of newTags) {
        if (tag.id < 0) {
          // New tag - create it
          const created = await createTag(tag.name, tag.color);
          tagsToSave.push(created);
        } else {
          tagsToSave.push(tag);
        }
      }

      // Save tags to note
      await setNoteTags(selectedNote.id, tagsToSave.map(t => t.id));

      // Refresh available tags to include any new ones
      await fetchTags();

      // Update the note in the list with new tags
      setNotes(prev => prev.map(n =>
        n.id === selectedNote.id ? { ...n, tags: tagsToSave } : n
      ));

      toast({ title: 'Tags saved', description: 'Tags updated successfully' });
    } catch (err) {
      console.error('Failed to save tags:', err);
      toast({ title: 'Error', description: 'Failed to save tags', variant: 'destructive' });
      // Revert to previous tags
      const previousTags = await fetchNoteTags(selectedNote.id);
      setCurrentNoteTags(previousTags);
    }
  };

  // Word & line count calculation
  useEffect(() => {
    // Strip HTML tags to compute word count
    const text = contentValue
      .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ') // tags
      .replace(/&nbsp;/g, ' ') // entities
      .replace(/&amp;/g, '&');
    const words = text.trim().length === 0 ? 0 : text.trim().split(/\s+/).length;
    // Approximate line count: treat block tags & br as breaks
    const lineText = contentValue
      .replace(/<(p|div|br|li|h[1-6])[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .trim();
    const lines = lineText === '' ? 0 : lineText.split(/\n+/).length;
    setWordCount(words);
    setLineCount(lines);
  }, [contentValue]);

  // Toggle pin status for selected note
  const handleTogglePin = async () => {
    if (!selectedNote) return;
    try {
      await updateNote(selectedNote.id, { is_pinned: !selectedNote.is_pinned });
      setNotes(prev => prev.slice().sort((a,b) => (b.is_pinned?1:0) - (a.is_pinned?1:0)));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to pin note';
      setError(message);
      toast({ title: 'Error', description: 'Failed to pin/unpin note.', variant: 'destructive' });
    }
  };

  // Change category of selected note
  const handleCategoryChange = async (category: string | null) => {
    if (!selectedNote) return;
    try {
      await updateNote(selectedNote.id, { background_color: category });
      toast({ 
        title: 'Category updated', 
        description: `Note marked as ${category || 'default'}`,
        variant: 'default' 
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to set category';
      setError(message);
      toast({ title: 'Error', description: 'Failed to change category.', variant: 'destructive' });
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

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffInHours = (now.getTime() - date.getTime()) / (1000 * 60 * 60);

    if (diffInHours < 24) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } else if (diffInHours < 168) { // 7 days
      return date.toLocaleDateString([], { weekday: 'short' });
    } else {
      return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
    }
  };

  const truncateText = (text: string, maxLength: number = 50) => {
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength) + '...';
  };

  // Filter notes based on search query and selected tags
  const filteredNotes = notes.filter(note => {
    // Search query filter — every word must match somewhere (title, body, or tag names)
    if (searchQuery.trim()) {
      const words = searchQuery.toLowerCase().split(/\s+/).filter(Boolean);
      const haystack = [
        note.title || '',
        (note.content || '').replace(/<[^>]+>/g, ' '),
        ...(note.tags?.map(t => t.name) || []),
      ].join(' ').toLowerCase();
      if (!words.every(w => haystack.includes(w))) return false;
    }

    // Tag filter
    if (selectedTags.length > 0) {
      const noteTagNames = note.tags?.map(t => t.name) || [];
      const matchesTags = selectedTags.every(tag => noteTagNames.includes(tag));
      if (!matchesTags) return false;
    }

    return true;
  });

  // Paginate filtered notes
  const totalPages = Math.ceil(filteredNotes.length / notesPerPage);
  const paginatedNotes = filteredNotes.slice(
    (currentPage - 1) * notesPerPage,
    currentPage * notesPerPage
  );

  // Reset to page 1 when search or tags change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedTags]);

  return (
    <div className="h-dvh overflow-hidden">
      <div className="flex h-full">
        <AppSidebar />

        <div className="flex-1 lg:ml-0 min-w-0 h-full overflow-hidden flex flex-col">
          {/* Mobile/tablet header — class-gated (lg:hidden), not isMobileView-gated: at 768–1023px
              (portrait iPad) the sidebar is off-canvas, so this is the only way to open navigation. */}
          <div className="lg:hidden sticky top-0 z-30 flex items-center justify-between p-3 sm:p-4 pt-[calc(0.75rem+env(safe-area-inset-top))] sm:pt-[calc(1rem+env(safe-area-inset-top))] border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="icon"
                onClick={toggleSidebar}
                className="touch-manipulation"
                aria-label="Main menu"
                title="Main menu"
              >
                <Menu className="h-5 w-5" />
              </Button>
              {isMobileView && (
                <>
                  <span className="text-muted-foreground text-sm">|</span>
                  <Button
                    variant={showNoteList ? "default" : "ghost"}
                    size="icon"
                    onClick={() => setShowNoteList(!showNoteList)}
                    className="touch-manipulation"
                    aria-label="Toggle notes list"
                    title="Toggle notes list"
                  >
                    <List className="h-5 w-5" />
                  </Button>
                </>
              )}
            </div>
            <h1 className="font-heading font-bold text-base sm:text-lg truncate">{showNoteList && isMobileView ? 'All Notes' : (selectedNote?.title || 'Notes')}</h1>
            <Button
              size="icon"
              onClick={createNote}
              disabled={loading}
              className="touch-manipulation"
              aria-label="New note"
            >
              <Plus className="h-4 w-4" />
            </Button>
          </div>

          <div className="flex flex-1 min-h-0 overflow-hidden">
            {/* Notes List Pane */}
            <div className={`
              ${isMobileView
                ? (showNoteList ? 'w-full' : 'hidden')
                : 'w-72 md:w-80 xl:w-96 border-r border-border'
              }
              flex flex-col bg-card h-full overflow-hidden
            `}>
              {/* List header — search + tag filter render on every size; title/New row is desktop-only
                  (the mobile top bar already has a New button). */}
              <div className="p-3 md:p-4 border-b border-border sticky top-0 bg-card z-10">
                {!isMobileView && (
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-base md:text-lg font-semibold text-foreground gradient-text-soft">Notes</h2>
                    <Button
                      size="sm"
                      onClick={createNote}
                      disabled={loading}
                      className="touch-manipulation"
                    >
                      <Plus className="h-4 w-4 md:mr-1" />
                      <span className="hidden md:inline">New</span>
                    </Button>
                  </div>
                )}
                {/* Search Bar */}
                <div className="relative mb-2">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Search notes..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-9 pr-9"
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-0 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center text-muted-foreground hover:text-foreground touch-manipulation"
                      aria-label="Clear search"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                {/* Tag Filter */}
                <TagFilter
                  availableTags={availableTags}
                  selectedTags={selectedTags}
                  onChange={setSelectedTags}
                />
              </div>

              {/* Notes List */}
              <div className="flex-1 overflow-y-auto">
                {error && (
                  <div className="m-4 p-3 bg-destructive/10 border border-destructive/20 rounded-lg text-destructive text-sm">
                    {error}
                  </div>
                )}

                {loading ? (
                  <div className="p-4 space-y-2">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="p-3 rounded-lg border">
                        <Skeleton className="h-4 w-40 mb-2" />
                        <Skeleton className="h-3 w-full mb-1" />
                        <Skeleton className="h-3 w-5/6" />
                      </div>
                    ))}
                  </div>
                ) : notes.length === 0 ? (
                  <div className="p-4 text-center">
                    <p className="text-muted-foreground mb-4">No notes yet</p>
                    <Button onClick={createNote} size="sm">
                      <Plus className="h-4 w-4 mr-1" />
                      Create your first note
                    </Button>
                  </div>
                ) : filteredNotes.length === 0 ? (
                  <div className="p-4 text-center">
                    <Search className="h-12 w-12 mx-auto mb-2 text-muted-foreground/50" />
                    <p className="text-muted-foreground mb-2">No notes found</p>
                    <p className="text-sm text-muted-foreground">Try a different search term</p>
                    <Button onClick={() => setSearchQuery('')} size="sm" variant="ghost" className="mt-2">
                      Clear search
                    </Button>
                  </div>
                ) : (
                  <motion.div
                    className="space-y-1 p-2 w-full"
                    initial="hidden"
                    animate="show"
                    variants={{ 
                      hidden: { opacity: 0 }, 
                      show: { 
                        opacity: 1, 
                        transition: { 
                          staggerChildren: 0.04,
                          delayChildren: 0.1
                        } 
                      } 
                    }}
                  >
                    {paginatedNotes.map((note) => (
                      <motion.div
                        key={note.id}
                        onClick={() => {
                          setSelectedNote(note);
                          if (isMobileView) setShowNoteList(false);
                        }}
                        className={`
                          p-3 rounded-lg cursor-pointer transition-all duration-200 ease-out group
                          ${selectedNote?.id === note.id ? 'ring-2 ring-primary shadow-md' : 'hover:bg-muted hover:shadow-sm'}
                          max-w-full overflow-hidden
                        `}
                        style={getCategoryStyle(note.background_color)}
                        variants={{ 
                          hidden: { opacity: 0, y: 8, scale: 0.98 }, 
                          show: { 
                            opacity: 1, 
                            y: 0, 
                            scale: 1,
                            transition: {
                              duration: 0.3,
                              ease: [0.4, 0, 0.2, 1]
                            }
                          } 
                        }}
                        whileHover={{ scale: 1.01, transition: { duration: 0.15 } }}
                        whileTap={{ scale: 0.98 }}
                      >
                        <div className="font-semibold truncate flex items-center gap-2 min-w-0">
                          {note.title === 'Inbox' ? (
                            <Lightbulb className="h-3 w-3 text-warning flex-shrink-0" />
                          ) : note.is_pinned ? (
                            <Pin className="h-3 w-3 text-primary flex-shrink-0" />
                          ) : null}
                          <span className="truncate min-w-0">{truncateText(note.title || 'Untitled', 80)}</span>
                        </div>
                         <div 
                           className="text-sm mt-1 line-clamp-3 text-foreground/80 prose dark:prose-invert max-w-none break-words overflow-hidden" 
                           style={{ wordBreak: 'break-word', overflowWrap: 'anywhere' }}
                           dangerouslySetInnerHTML={{ __html: maskSecretsInHtml(sanitizePreview(note.content || '')) }} 
                         />
                         {/* Tags (hover-revealed on desktop, always visible on touch) */}
                         {note.tags && note.tags.length > 0 && (
                           <div className="mt-2 opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity flex flex-wrap gap-1">
                             {note.tags.map(tag => (
                               <TagBadge key={tag.id} tag={tag} size="sm" />
                             ))}
                           </div>
                         )}
                         <div className="text-xs mt-2 text-foreground/60">
                           {formatDate(note.updated_at)}
                         </div>
                       </motion.div>
                     ))}
                   </motion.div>
                 )}
                
                {/* Pagination Controls */}
                {filteredNotes.length > notesPerPage && (
                  <div className="p-4 border-t border-border flex items-center justify-between text-xs">
                    <div className="text-muted-foreground">
                      Showing {((currentPage - 1) * notesPerPage) + 1}-{Math.min(currentPage * notesPerPage, filteredNotes.length)} of {filteredNotes.length}
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                        disabled={currentPage === 1}
                      >
                        Previous
                      </Button>
                      <div className="px-2">
                        Page {currentPage} of {totalPages}
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                        disabled={currentPage === totalPages}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Note Editor Pane */}
            <div className={`
              ${isMobileView 
                ? (showNoteList ? 'hidden' : 'flex-1') 
                : 'flex-1'
              }
              flex flex-col h-full overflow-hidden
            `}>
              {selectedNote ? (
                <>
                  {/* Editor Header (title + actions) */}
                  <div
                    className="sticky top-0 z-20 p-3 sm:p-4 border-b border-border flex items-center justify-between gap-2 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60"
                  >
                    <div className="flex-1 min-w-0">
                      <Input
                        ref={titleInputRef}
                        value={titleValue}
                        onChange={(e) => handleTitleChange(e.target.value)}
                        placeholder="Note title..."
                        className="text-base sm:text-lg md:text-xl font-semibold border-0 focus-visible:ring-0 px-3 w-full"
                      />
                      {/* Tags */}
                      <div className="mt-2 px-3">
                        <CompactTagSelector
                          selectedTags={currentNoteTags}
                          onChange={handleTagsChange}
                          availableTags={availableTags}
                          maxTags={3}
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 sm:gap-1 ml-2 flex-shrink-0">
                      <div className="flex items-center gap-2 text-xs">
                        {isSaving && <span>Saving...</span>}
                      </div>
                      <Button size="icon" variant="ghost" onClick={handleTogglePin} title={selectedNote.is_pinned ? 'Unpin' : 'Pin note'}>
                        <Pin className="h-4 w-4" />
                      </Button>
                      <Popover open={showPalette} onOpenChange={setShowPalette}>
                        <PopoverTrigger asChild>
                          <Button size="icon" variant="ghost" title="Change color">
                            <Palette className="h-4 w-4" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent align="end" className="w-80">
                          <div className="space-y-2">
                            <p className="text-sm font-medium">Note Color</p>
                            <div className="grid grid-cols-3 gap-2">
                              {noteCategories.map(cat => {
                                const isDark = document.documentElement.classList.contains('dark');
                                const isSelected = selectedNote?.background_color === cat.value;
                                return (
                                  <button
                                    key={cat.value || 'default'}
                                    onClick={() => {
                                      handleCategoryChange(cat.value);
                                      setShowPalette(false);
                                    }}
                                    className={cn(
                                      "flex items-center gap-2 px-3 py-2.5 rounded-lg transition-all text-left border-2",
                                      "hover:scale-105 hover:shadow-md",
                                      isSelected ? "border-primary ring-2 ring-primary/20 scale-105 shadow-md" : "border-transparent"
                                    )}
                                    style={{
                                      backgroundColor: cat.value ? (isDark ? cat.bgDark : cat.bgLight) : 'transparent',
                                      borderLeftWidth: '4px',
                                      borderLeftColor: cat.borderColor
                                    }}
                                  >
                                    <span className="text-xl">{cat.icon}</span>
                                    <div className="flex-1 min-w-0">
                                      <p className="text-sm font-medium truncate">{cat.label}</p>
                                      <p className="text-xs text-muted-foreground truncate">{cat.description}</p>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </PopoverContent>
                      </Popover>
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => selectedNote && confirmDeleteNote(selectedNote)}
                        className="hover:text-destructive"
                        title="Delete note"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                      <Dialog open={shareOpen} onOpenChange={handleShareOpenChange}>
                        <DialogTrigger asChild>
                          <Button size="icon" variant="ghost" title="Share note">
                            <Share2 className="h-4 w-4" />
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="sm:max-w-md">
                          <DialogHeader>
                            <DialogTitle>Share Note</DialogTitle>
                          </DialogHeader>
                          <div className="space-y-4 py-2">
                            <div className="flex items-center justify-between">
                              <div>
                                <p className="text-sm font-medium">Allow editing</p>
                                <p className="text-xs text-muted-foreground">Others can change this note</p>
                              </div>
                              <Switch checked={allowEditShare} onCheckedChange={v => setAllowEditShare(!!v)} />
                            </div>
                            <Button size="sm" onClick={generateShareLink} disabled={generatingShare || !selectedNote} className="w-full">
                              {generatingShare ? 'Generating...' : 'Create / Update Share Link'}
                            </Button>
                            {shareLink && (
                              <div className="space-y-2">
                                <label className="text-xs font-medium text-muted-foreground">Share URL</label>
                                <div className="flex gap-2">
                                  <Input readOnly value={shareLink} className="text-base md:text-xs" />
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                      navigator.clipboard.writeText(shareLink);
                                      toast({ title: 'Copied link to clipboard' });
                                    }}
                                  >
                                    <Check className="h-4 w-4" />
                                  </Button>
                                </div>
                              </div>
                            )}
                          </div>
                        </DialogContent>
                      </Dialog>
                    </div>
                  </div>

                  {/* Editor Content - Tiptap WYSIWYG */}
                  <div className="flex-1 p-2 sm:p-4 flex flex-col gap-3 overflow-hidden">
                    <div className="flex-1 flex flex-col border rounded-md overflow-hidden">
                      <div className="sticky top-0 bg-background z-10 flex items-center gap-0.5 sm:gap-1 flex-wrap border-b border-border p-1 text-xs">
                        <Button size="sm" variant={editor?.isActive('bold') ? 'default' : 'ghost'} onClick={() => editor?.chain().focus().toggleBold().run()} title="Bold (Ctrl+B)" className="h-10 w-10 sm:h-9 sm:w-9 p-0 touch-manipulation"><Bold className="h-3.5 w-3.5 sm:h-4 sm:w-4" /></Button>
                        <Button size="sm" variant={editor?.isActive('italic') ? 'default' : 'ghost'} onClick={() => editor?.chain().focus().toggleItalic().run()} title="Italic (Ctrl+I)" className="h-10 w-10 sm:h-9 sm:w-9 p-0 touch-manipulation"><Italic className="h-3.5 w-3.5 sm:h-4 sm:w-4" /></Button>
                        <Button size="sm" variant={editor?.isActive('underline') ? 'default' : 'ghost'} onClick={() => editor?.chain().focus().toggleUnderline().run()} title="Underline (Ctrl+U)" className="h-10 w-10 sm:h-9 sm:w-9 p-0 touch-manipulation"><UnderlineIcon className="h-3.5 w-3.5 sm:h-4 sm:w-4" /></Button>
                        <div className="w-px h-4 sm:h-5 bg-border mx-0.5 sm:mx-1" />
                        <Button size="sm" variant={editor?.isActive('bulletList') ? 'default' : 'ghost'} onClick={() => editor?.chain().focus().toggleBulletList().run()} title="Bullet List" className="h-10 w-10 sm:h-9 sm:w-9 p-0 touch-manipulation"><List className="h-3.5 w-3.5 sm:h-4 sm:w-4" /></Button>
                        <Button size="sm" variant={editor?.isActive('orderedList') ? 'default' : 'ghost'} onClick={() => editor?.chain().focus().toggleOrderedList().run()} title="Ordered List" className="h-10 w-10 sm:h-9 sm:w-9 p-0 touch-manipulation"><ListOrdered className="h-3.5 w-3.5 sm:h-4 sm:w-4" /></Button>
                        <div className="w-px h-4 sm:h-5 bg-border mx-0.5 sm:mx-1" />
                        <Button size="sm" variant="ghost" onClick={() => editor?.chain().focus().undo().run()} disabled={!editor?.can().undo()} title="Undo (Ctrl+Z)" className="h-10 w-10 sm:h-9 sm:w-9 p-0 touch-manipulation"><Undo className="h-3.5 w-3.5 sm:h-4 sm:w-4" /></Button>
                        <Button size="sm" variant="ghost" onClick={() => editor?.chain().focus().redo().run()} disabled={!editor?.can().redo()} title="Redo (Ctrl+Y)" className="h-10 w-10 sm:h-9 sm:w-9 p-0 touch-manipulation"><Redo className="h-3.5 w-3.5 sm:h-4 sm:w-4" /></Button>
                      </div>
                      <div className="flex-1 overflow-y-auto p-3 sm:p-4 flex">
                        {editor && (
                          <EditorContent
                            editor={editor}
                            className="prose max-w-none focus:outline-none flex-1 min-w-0 [overflow-wrap:anywhere] dark:prose-invert"
                          />
                        )}
                      </div>
                    </div>
                    <div className="flex-none flex flex-col sm:flex-row items-start sm:items-center justify-between gap-1 sm:gap-2 pt-2 border-t border-border text-xs text-muted-foreground">
                      <div className="flex items-center gap-2"><span className={cn('hidden sm:inline', unsavedCount > 0 && !isSaving && 'text-warning')}>{isSaving ? 'Saving…' : unsavedCount > 0 ? 'Unsaved changes — retrying' : 'Autosaved'}</span><span className={cn('sm:hidden', unsavedCount > 0 && !isSaving && 'text-warning')}>{isSaving ? 'Saving…' : unsavedCount > 0 ? 'Unsaved' : 'Saved'}</span></div>
                      <div className="px-2 tabular-nums select-none">Words: {wordCount}<span className="hidden sm:inline"> | Lines: {lineCount}</span></div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex-1 flex items-center justify-center">
                  <div className="text-center">
                    <p className="text-muted-foreground mb-4">
                      {notes.length === 0 
                        ? 'Create your first note to get started'
                        : 'Select a note to start editing'
                      }
                    </p>
                    {notes.length === 0 && (
                      <Button onClick={createNote}>
                        <Plus className="h-4 w-4 mr-2" />
                        Create Note
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      
      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Note?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete "{noteToDelete?.title || 'Untitled'}"? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => noteToDelete && deleteNote(noteToDelete.id)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default Notes;
