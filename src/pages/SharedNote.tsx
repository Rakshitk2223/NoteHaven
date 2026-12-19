import { useEffect, useLayoutEffect, useState, useRef, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import DOMPurify from 'dompurify';
import { format } from 'date-fns';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/components/ui/use-toast';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadError } from '@/components/ListPage';
import { Link2Off } from 'lucide-react';

// The owner writes with Tiptap (StarterKit + Underline). Sanitising with the
// list-preview allowlist stripped <s> and <hr>, so a recipient's first keystroke
// permanently deleted the owner's strikethrough and rules (audit F-N06).
// Enter in a contentEditable makes <div>s in Chrome and Safari; div isn't allowed
// below, so its text was kept and the lines merged into the owner's paragraph.
// Turn any div into a paragraph first (the separator is also set to <p> on mount).
const divsToParagraphs = (html: string) => html.replace(/<div(\s[^>]*)?>/gi, '<p>').replace(/<\/div>/gi, '</p>');

const sanitizeNoteHtml = (html: string) =>
  DOMPurify.sanitize(divsToParagraphs(html), {
    ALLOWED_TAGS: ['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'hr', 'ul', 'ol', 'li',
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'code', 'pre', 'span'],
    ALLOWED_ATTR: ['class'],
    ALLOW_DATA_ATTR: false,
  });

// Shared notes are reached through two SECURITY DEFINER functions
// (migration 19), never by querying `notes` / `shared_notes` directly:
//   get_shared_note(share_id)                  → the note, if the id is valid
//   update_shared_note(share_id, title, body)  → writes only when allow_edit
// The share id is the secret; the tables themselves are owner-only, so a
// recipient can no longer enumerate shares or read notes they weren't given.

// The note's own formatting. `prose` did nothing (the typography plugin isn't loaded),
// so lists lost their bullets and headings their size; these are written out instead.
const NOTE_BODY = [
  'text-[16px] leading-relaxed text-foreground md:text-[15px]',
  '[&_p]:mb-3 [&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:mb-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:mb-1',
  '[&_h1]:mb-3 [&_h1]:text-h1 [&_h2]:mb-2 [&_h2]:text-h2 [&_h3]:mb-2 [&_h3]:font-semibold',
  '[&_blockquote]:mb-3 [&_blockquote]:border-l-2 [&_blockquote]:border-border-strong [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground',
  '[&_code]:rounded-sm [&_code]:bg-secondary [&_code]:px-1 [&_pre]:mb-3 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-secondary [&_pre]:p-3',
  '[&_hr]:my-6 [&_hr]:border-border',
].join(' ');

interface SharedNoteRow {
  id: number;
  title: string | null;
  content: string | null;
  updated_at: string;
  allow_edit: boolean;
}

const SharedNote = () => {
  const { shareId } = useParams<{ shareId: string }>();
  const { toast } = useToast();
  const [note, setNote] = useState<SharedNoteRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // 'missing' = the link is invalid or was turned off; 'failed' = couldn't reach the server.
  const [loadProblem, setLoadProblem] = useState<'missing' | 'failed' | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLDivElement | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Pending values per field, sent together — one shared timer used to let a body
  // edit cancel a title edit made within 800 ms of it (audit F-N06).
  const pendingRef = useRef<{ title?: string; content?: string }>({});

  const allowEdit = !!note?.allow_edit;

  // Fetch the shared note by share id.
  useEffect(() => {
    const load = async () => {
      if (!shareId) return;
      setLoading(true);
      try {
        const { data, error } = await supabase
          .rpc('get_shared_note', { p_share_id: shareId });
        if (error) throw error;

        const row = (data as SharedNoteRow[] | null)?.[0];
        setNote(row ?? null);
        setLoadProblem(row ? null : 'missing');
      } catch {
        setLoadProblem('failed');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [shareId]);

  // Populate the editable DOM once per loaded note, after React has committed the
  // note view. The old requestAnimationFrame could fire while the loading view
  // was still mounted (refs null), leaving an editable-but-blank note whose first
  // keystroke would overwrite the owner's text.
  useLayoutEffect(() => {
    if (!note || loading) return;
    if (titleRef.current) titleRef.current.textContent = note.title || '';
    if (contentRef.current) contentRef.current.innerHTML = sanitizeNoteHtml(note.content || '');
    // Once per loaded note — re-running on every render would reset the caret.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note?.id, loading]);

  const pushUpdate = useCallback(async (patch: { title?: string; content?: string }) => {
    if (!allowEdit || !shareId) return;
    try {
      setSaving(true);
      const { data, error } = await supabase.rpc('update_shared_note', {
        p_share_id: shareId,
        p_title: patch.title ?? null,
        p_content: patch.content ?? null,
      });
      if (error) throw error;
      // The function returns 0 when the share was revoked or set to read-only
      // while this tab was open.
      if (data === 0) {
        toast({
          title: 'Change not saved',
          description: 'This link is now read-only. Ask the owner for edit access.',
          variant: 'destructive',
        });
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Check your connection and keep typing; it retries on the next change.';
      toast({ title: "Couldn't save your change", description: message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }, [allowEdit, shareId, toast]);

  // Send whatever is pending now. Used by the debounce and by every exit path.
  const flush = useCallback(() => {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    const patch = pendingRef.current;
    pendingRef.current = {};
    if (patch.title !== undefined || patch.content !== undefined) void pushUpdate(patch);
  }, [pushUpdate]);

  const scheduleSave = (field: 'title' | 'content', value: string) => {
    pendingRef.current = { ...pendingRef.current, [field]: value };
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, 800);
  };

  // The page is going away (tab closed / hidden). supabase-js awaits the session
  // before it even calls fetch, and a closing tab never gets that far — UX saw NO
  // update_shared_note request when the tab closed within ~1 s (F-N06). A keepalive
  // fetch is dispatched synchronously and outlives the page. Same RPC, same anon
  // grant. keepalive bodies are capped (~64 KiB), so larger notes take the normal path.
  const flushOnExit = useCallback(() => {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    const patch = pendingRef.current;
    if (patch.title === undefined && patch.content === undefined) return;
    if (!allowEdit || !shareId) return;
    const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
    const body = JSON.stringify({ p_share_id: shareId, p_title: patch.title ?? null, p_content: patch.content ?? null });
    if (!url || !key || new Blob([body]).size > 60_000) { flush(); return; }
    pendingRef.current = {};
    try {
      void fetch(`${url}/rest/v1/rpc/update_shared_note`, {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` },
        body,
      }).catch(() => undefined);
    } catch {
      // Nothing more can be done while the page unloads.
    }
  }, [allowEdit, shareId, flush]);

  // Flush (not cancel) a pending save when leaving: navigating away in-app (normal
  // path), hiding the tab or closing it (keepalive path). The old cleanup cleared
  // the timer, dropping the last edit.
  const flushRef = useRef(flush);
  flushRef.current = flush;
  const flushOnExitRef = useRef(flushOnExit);
  flushOnExitRef.current = flushOnExit;
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') flushOnExitRef.current(); };
    const onUnload = () => flushOnExitRef.current();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onUnload);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onUnload);
      flushRef.current();
    };
  }, []);

  // Make Enter in the body start a <p>, not a <div> (see divsToParagraphs).
  useEffect(() => {
    if (!allowEdit) return;
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* unsupported */ }
  }, [allowEdit]);

  // The title is one line: Enter moves to the body instead of splitting it.
  const handleTitleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    contentRef.current?.focus();
  };

  const handleTitleInput = () => {
    if (!note) return;
    const text = titleRef.current?.textContent || '';
    scheduleSave('title', text);
  };

  const handleContentInput = () => {
    if (!note) return;
    const html = sanitizeNoteHtml(contentRef.current?.innerHTML || '');
    scheduleSave('content', html);
  };

  // A stranger can reach this page: it stands alone (no app chrome) and says plainly what it is.
  if (loading) {
    return (
      <main className="mx-auto min-h-screen max-w-3xl space-y-4 p-4 sm:p-6" aria-busy="true">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-4/6" />
      </main>
    );
  }
  if (!note) {
    return (
      <main className="mx-auto grid min-h-screen max-w-3xl place-items-center p-4 sm:p-6">
        {loadProblem === 'failed' ? (
          <div className="w-full"><LoadError what="this note" onRetry={() => window.location.reload()} /></div>
        ) : (
          <EmptyState
            icon={Link2Off}
            title="This link doesn't open a note"
            description="It may have been typed wrong, or its owner turned sharing off."
          />
        )}
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-screen max-w-3xl p-4 sm:p-6">
      <div className="mb-6 flex items-center justify-between gap-4 border-b border-border pb-4">
        <p className="text-label text-muted-foreground">
          Shared note
          {note?.updated_at && <span className="font-normal"> · updated {format(new Date(note.updated_at), 'd MMM yyyy')}</span>}
        </p>
        <p className="text-caption text-muted-foreground" aria-live="polite">
          {!allowEdit ? 'Read only' : saving ? 'Saving…' : 'Changes save as you type'}
        </p>
      </div>
      <div
        ref={titleRef}
        role="heading"
        aria-level={1}
        contentEditable={allowEdit}
        suppressContentEditableWarning
        onInput={allowEdit ? handleTitleInput : undefined}
        onKeyDown={allowEdit ? handleTitleKeyDown : undefined}
        className={`mb-4 text-h1 text-foreground focus-visible:outline-none ${allowEdit ? 'rounded-sm focus-visible:ring-2 focus-visible:ring-ring' : ''}`}
        aria-label={allowEdit ? 'Note title' : undefined}
      />
      <div
        ref={contentRef}
        contentEditable={allowEdit}
        suppressContentEditableWarning
        onInput={allowEdit ? handleContentInput : undefined}
        className={`${NOTE_BODY} min-h-[50vh] focus-visible:outline-none ${allowEdit ? '-mx-3 rounded-md p-3 focus-visible:ring-2 focus-visible:ring-ring' : ''}`}
        aria-label="Note content"
        role={allowEdit ? 'textbox' : undefined}
        aria-multiline={allowEdit || undefined}
      />
    </main>
  );
};

export default SharedNote;
