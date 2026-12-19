// One title, opened from the wall (comic detail 35:522 / 41:241; ahead of the
// source 33:221 / 41:139). An updating view: the big counter with − / +,
// "Caught up · 136", or "Start S4" for a returning show; History underneath.
// A show opens this simple season + episode view until the parts page lands
// (backend 4c + migration 32).
//
// Every progress change goes through the wall's handlers (useProgressMutation →
// casProgressWrite). Status is his own field, saved straight to his row.
import { lazy, Suspense, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ExternalLink, FolderInput, History as HistoryIcon, ImageIcon, ImageOff, Link2, Minus, MoreHorizontal, Pencil, Pin, Play, Plus, RefreshCw, Trash2, Unlink, Upload } from 'lucide-react';
import { removeAdded } from '@/lib/media-add';
import { moveTitles } from '@/lib/media-category-move';
import { kindOf, typeNames } from '@/lib/media-types';
import { logStatusChange } from '@/lib/media-progress-write';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { closeOnEscapeOverToasts, keepOpenOnToast } from './keep-open';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { supabase } from '@/integrations/supabase/client';
import { cn } from '@/lib/utils';
import { CoverArt } from '@/components/media/CoverArt';
import { latestOf } from '@/components/media/progress-view';
import { cleanResumeUrl, isReadable, isWatchable, statusOptionsFor, type MediaItem } from '@/components/media/types';
import { collapseRuns, historyLines, isMissingColumn, originLabel, STATUS_COLS } from '@/components/media/history-labels';
import { PositionEditor } from './PositionEditor';
import { EditDetailsSheet } from './EditDetailsSheet';
import { checkTitleOnOpen, retryPartsWalk, walkPartsOnOpen, watchWalk, type WalkState } from '@/components/media/update-pass';
import { aheadOfLatest } from '@/lib/media-update';
import { absoluteEpisode } from '@/lib/show-parts';
import { updateTruth, agoText, latestBy } from '@/lib/media-wall';
import type { ProgressPosition } from '@/lib/media-progress';
import { barPercent, canMarkWatched, categoryMoveNote, heroActions, isPlanTo, posterLabel, suspectLink } from './wall-view';
import { WALL_KEY } from '@/hooks/media/useWallLibrary';
import { createStatusWriter } from '@/hooks/media/status-writer';
import { ShowParts } from './ShowParts';
import { PARTS_FRESH_MS, useShowParts, type ShowItem } from '@/hooks/media/useShowParts';
import { pickCover } from '@/components/media/cover-row';
import { copyCover, setCover } from '@/lib/media-cover';
import { setCoverPinned, unlinkEntry } from '@/lib/media-link';

// The old page's Change cover dialog, unchanged (a pick pins; Search the web only on tap; refusals say why).
const ChangeCover = lazy(() => import('@/components/media/ChangeCover'));
import { lastCoverChange, restoreCoverChange, undoBatch } from '@/lib/media-bulk';
import { pickRefusalText } from '@/lib/cover-copy';

interface TitleSheetProps {
  item: MediaItem | null;
  checking: ReadonlySet<number>;
  busy: boolean;
  onClose: () => void;
  onStep: (item: MediaItem, delta: 1 | -1, field?: 'current_season') => void;
  /** reopen: a Completed title that grew goes back to Reading / Watching (D1). */
  onSet: (item: MediaItem, patch: Partial<ProgressPosition>, opts?: { reopen?: boolean }) => void;
  onLink: (item: MediaItem) => void;
}

interface LogRow { id: number; field: string; from_value: number | null; to_value: number | null; season: number | null; kind: string; origin?: string | null; from_status?: string | null; to_status?: string | null; created_at: string }


export function TitleSheet({ item, checking, busy, onClose, onStep, onSet, onLink }: TitleSheetProps) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const id = item?.id;

  // Opened and its last check is older than 6 h: check this one title now.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (item) checkTitleOnOpen(item); }, [id]);

  const about = useQuery({
    queryKey: ['sourceMetaOne', item?.source, item?.source_id],
    enabled: !!item?.source && !!item?.source_id && item?.link_status === 'linked',
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data } = await supabase.from('media_source_meta').select('title, description, country, year')
        .eq('source', item!.source!).eq('source_id', item!.source_id!).maybeSingle();
      return data as { title: string | null; description: string | null; country: string | null; year: number | null } | null;
    },
  });
  // "Restore previous cover": this title's last cover change (7 days), while it still shows that cover.
  const coverCur = { cover_image: item?.cover_image ?? null, cover_origin: (item as { cover_origin?: string | null } | null)?.cover_origin ?? null, cover_pinned: !!item?.cover_pinned };
  const prevCover = useQuery({
    queryKey: ['coverRestore', id, coverCur.cover_image, coverCur.cover_pinned, coverCur.cover_origin],
    enabled: id != null,
    staleTime: 60_000,
    queryFn: () => lastCoverChange(id!, coverCur).catch(() => null),
  });
  const show = useShowParts(isWatchable(item ?? { type: '' }) ? (item as ShowItem | null) : null);
  const [partKey, setPartKey] = useState<string | null>(null);
  useEffect(() => { setPartKey(null); }, [id]);
  // A linked show with no stored parts, or an unfinished walk: fetch them once (the update pass, under the lock).
  const [askedParts, setAskedParts] = useState<number | null>(null);
  // Not rerun on every open: stored parts fetched within the update tier (6 h) show at once, with
  // "Check for more parts" to force it; a walk that ended this session isn't rerun either (the updater).
  const freshParts = !!show.data?.checkedAt && Date.now() - show.data.checkedAt < PARTS_FRESH_MS;
  const needsWalk = !!item && isWatchable(item) && item.link_status === 'linked' && show.isSuccess
    && (!(show.data?.parts.length) || (show.data?.complete === false && !freshParts));
  useEffect(() => { if (needsWalk && id != null && walkPartsOnOpen(id)) setAskedParts(id); }, [needsWalk, id]);
  // The walk, live: a spinner only while a request is queued or running; failed → a message and Retry;
  // ended incomplete → the count it found and a quiet "Check for more parts" (never a spinner forever).
  const [walk, setWalk] = useState<WalkState>({ pending: false, ended: false, failed: false });
  const walkFailed = walk.failed;
  const [editing, setEditing] = useState(false);
  // The ⋯ menu: fix a wrong title by hand (cover, link).
  const [coverOpen, setCoverOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [moveTo, setMoveTo] = useState<string | null>(null);
  useEffect(() => { setEditing(false); setCoverOpen(false); setDetailsOpen(false); setConfirmUnlink(false); setConfirmDelete(false); setMoveTo(null); }, [id]);
  // Escape still closes the sheet while an Undo toast is up.
  useEffect(() => (id == null ? undefined : closeOnEscapeOverToasts(onClose)), [id, onClose]);
  useEffect(() => { setWalk({ pending: false, ended: false, failed: false }); return id == null ? undefined : watchWalk(id, setWalk); }, [id]);
  const retryWalk = () => { if (id == null) return; setWalk({ pending: true, ended: false, failed: false }); setAskedParts(id); retryPartsWalk(id); };
  const history = useQuery({
    queryKey: ['mediaHistory', 'title', id],
    enabled: id != null,
    staleTime: 30_000,
    queryFn: async () => {
      const BASE = 'id, field, from_value, to_value, season, kind, origin, created_at';
      const run = (cols: string) => supabase.from('media_progress_log').select(cols as never)
        .eq('media_id', id!).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(8);
      // The status columns arrive with migration 33; without them History reads as before.
      let { data, error } = await run(`${BASE}, ${STATUS_COLS}`);
      if (error && isMissingColumn(error)) ({ data, error } = await run(BASE));
      if (error) throw error;
      return (data ?? []) as unknown as LogRow[];
    },
  });

  if (!item) return null;
  // A run of taps reads as one line; a +1 and its −1 as none (the log itself keeps every row).
  const histLines = history.data ? collapseRuns(historyLines(history.data)) : [];
  const reading = isReadable(item);
  const watching = isWatchable(item);
  const truth = updateTruth(item, { checking });
  const label = posterLabel(item);
  const actions = heroActions(item);
  const latest = latestOf(item, null);
  const bar = barPercent(item);
  const resume = cleanResumeUrl(item.resume_url);
  const value = reading ? item.current_chapter ?? 0 : item.current_episode ?? 0;
  const season = item.current_season || 1;

  /** His status, guarded on the one he saw: rolled back with Retry when it fails, Undo when it saves (status-writer). */
  const statusWriter = createStatusWriter({
    update: async (id, from, to) => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) return false;
      const { data, error } = await supabase.from('media_tracker').update({ status: to }).eq('id', id).eq('user_id', session.user.id).eq('status', from).select('id');
      if (error) throw error;
      return (data ?? []).length > 0;
    },
    patch: (id, status) => {
      for (const key of [WALL_KEY, ['dashboardMediaDoor'] as const]) qc.setQueryData<MediaItem[]>(key, (old) => old?.map((i) => (i.id === id ? { ...i, status } : i)));
    },
    isOffline: () => typeof navigator !== 'undefined' && navigator.onLine === false,
    // A film's status change (Watched, its Undo) is a History line (migration 33; nothing before it).
    log: (id, from, to, kind) => {
      if (kindOf(item.type) !== 'one-shot') return;
      void logStatusChange(id, from, to, kind).then(() => qc.invalidateQueries({ queryKey: ['mediaHistory'] }));
    },
    notify: (n) => {
      if (n.kind === 'saved') {
        toast({ title: `${n.from} → ${n.to}`, description: item.title, action: <ToastAction altText="Undo" onClick={() => { void n.undo(); }}>Undo</ToastAction> });
      } else if (n.kind === 'failed') {
        toast({ title: n.text, description: 'The status is as it was.', variant: 'destructive', action: <ToastAction altText="Retry" onClick={() => { void n.retry(); }}>Retry</ToastAction> });
      } else {
        void qc.invalidateQueries({ queryKey: WALL_KEY });
        toast({ title: 'Couldn’t change the status', description: 'It changed since.', variant: 'destructive' });
      }
    },
  });
  const setStatus = (status: string) => { void statusWriter.write(item.id, item.status, status); };

  const linked = item.link_status === 'linked' && !!item.source && !!item.source_id;
  const linkedName = about.data?.title?.trim() || null;
  // mediaBulkLatest too: a cover pick or restore here changes what ⋯ → Undo last bulk change offers.
  const refreshLists = () => { for (const k of [WALL_KEY[0], 'dashboardMediaDoor', 'showParts', 'sourceMetaOne', 'mediaBulkLatest']) void qc.invalidateQueries({ queryKey: [k] }); };

  /** Remove link: the title stays as he named it, with his progress and cover; the wrong work's latest goes. Undo. */
  const removeLink = async () => {
    const res = await unlinkEntry(item.id);
    refreshLists();
    if (res.ok === false) {
      toast({ title: 'Couldn’t remove the link', description: navigator.onLine === false ? 'You’re offline. Try again when you’re back.' : 'Nothing changed. Try again.', variant: 'destructive' });
      return;
    }
    toast({
      title: 'Link removed', description: `${item.title} stays as it is and no longer updates.`,
      action: <ToastAction altText="Undo" onClick={() => { void res.undo().then((ok) => { refreshLists(); if (!ok) toast({ title: 'Couldn’t undo', variant: 'destructive' }); }); }}>Undo</ToastAction>,
    });
  };

  /** Delete: the guarded delete the add flow uses; there is no undo (the confirm says so). */
  const deleteTitle = async () => {
    const name = item.title;
    const ok = await removeAdded(item.id);
    refreshLists();
    if (!ok) { toast({ title: 'Couldn’t delete it', description: navigator.onLine === false ? 'You’re offline. Try again when you’re back.' : 'Nothing changed. Try again.', variant: 'destructive' }); return; }
    toast({ title: 'Deleted', description: name });
    onClose();
  };

  /** Change category: the journaled category writer (type only, guarded on the one he saw), with Undo. */
  const changeCategory = async (to: string) => {
    const from = item.type;
    const out = await moveTitles([{ row: { id: item.id, title: item.title, type: from, status: item.status }, to }]).catch(() => null);
    refreshLists();
    void qc.invalidateQueries({ queryKey: ['mediaBulkLatest'] });
    if (!out || !out.moved) { toast({ title: 'Couldn’t move it', description: out?.skipped ? 'It changed since.' : 'Nothing changed. Try again.', variant: 'destructive' }); return; }
    toast({
      title: `Moved to ${to}`, description: item.title,
      action: <ToastAction altText="Undo" onClick={() => { void undoBatch(out.batchId).then(refreshLists).catch(() => toast({ title: 'Couldn’t undo', variant: 'destructive' })); }}>Undo</ToastAction>,
    });
  };

  /** Put the cover back as it was before his last cover change here (a missed 5 s Undo isn't a dead end). */
  const restorePrevCover = async () => {
    const c = prevCover.data;
    if (!c) return;
    const ok = await restoreCoverChange(c).catch(() => false);
    refreshLists();
    void qc.invalidateQueries({ queryKey: ['coverRestore'] });
    void qc.invalidateQueries({ queryKey: ['mediaBulkLatest'] });
    toast(ok
      ? { title: 'Previous cover back', description: item.title }
      : { title: 'Couldn’t restore the cover', description: 'It changed since. Nothing was touched.', variant: 'destructive' });
  };

  /** A pinned cover can't be changed until it's unpinned (the Change cover dialog says so): one tap here. */
  const unpinCover = async () => {
    const res = await setCoverPinned(item.id, false);
    refreshLists();
    if (res.ok === false) { toast({ title: 'Couldn’t unpin the cover', variant: 'destructive' }); return; }
    toast({ title: 'Cover unpinned', description: 'Change cover… can replace it now.', action: <ToastAction altText="Undo" onClick={() => { void res.undo().then(refreshLists); }}>Undo</ToastAction> });
  };

  /** "No cover wanted": pinned with no cover, so no link or fix puts one back. Undo restores it. */
  const removeCover = async () => {
    const res = await setCoverPinned(item.id, true, { cover: null });
    refreshLists();
    if (res.ok === false) { toast({ title: 'Couldn’t remove the cover', description: navigator.onLine === false ? 'You’re offline. Try again when you’re back.' : 'Nothing changed. Try again.', variant: 'destructive' }); return; }
    toast({ title: 'Cover removed', description: 'It stays off until you pick one.', action: <ToastAction altText="Undo" onClick={() => { void res.undo().then(refreshLists); }}>Undo</ToastAction> });
  };

  const parts = show.data?.parts ?? [];
  // With the show's parts known, both positions are compared as episodes from the start (absoluteEpisode):
  // a source that lists the show as one long season (S1 · E111) never makes S2 · E8 look ahead.
  const ahead = item.link_status === 'linked' && aheadOfLatest(item as never, item, parts.length ? (s, e) => absoluteEpisode(parts, s, e) : undefined);
  const hasParts = watching && parts.length > 0;
  const loadingSeasons = watching && !hasParts && askedParts === item.id && checking.has(item.id);
  // Asked the source for its seasons and it had none to give: say so, the counter still works.
  const noSeasons = watching && !hasParts && askedParts === item.id && !checking.has(item.id) && show.isFetched && !show.isFetching && !walkFailed;
  const seasonsFailed = watching && !hasParts && walkFailed && !checking.has(item.id);
  const shownPart = hasParts && partKey ? parts.find((p) => p.key === partKey) ?? null : null;
  // A linked show whose seasons are still being read: no counter yet (never a big "0" that's about to change).
  const partsPending = watching && item.link_status === 'linked' && !hasParts && (show.isLoading || loadingSeasons);

  /** "Use this poster on the wall": his cover pick (copy first, then pinned), with Undo. Never silent. */
  const applyPoster = async (url: string) => {
    try {
      const r = await pickCover(item as never, url, 'source', { copy: copyCover, setCover, setCoverPinned, undoBatch });
      void qc.invalidateQueries({ queryKey: WALL_KEY });
      void qc.invalidateQueries({ queryKey: ['mediaBulkLatest'] });
      if (r.ok === false) {
        toast({ title: 'Poster not changed', description: pickRefusalText(r.reason), variant: 'destructive' });
        return;
      }
      toast({ title: 'Poster changed', description: item.title, action: <ToastAction altText="Undo" onClick={() => { void r.undo().then(() => { for (const k of [WALL_KEY, ['mediaBulkLatest']]) void qc.invalidateQueries({ queryKey: k }); }); }}>Undo</ToastAction> });
    } catch (e) {
      toast({ title: 'Poster not changed', description: navigator.onLine === false ? 'You’re offline. Try again when you’re back.' : 'The cover couldn’t be changed. Try again.', variant: 'destructive' });
      console.warn('Cover pick failed:', e instanceof Error ? e.message : e);
    }
  };

  const stepBtn = 'grid h-14 w-14 shrink-0 place-items-center rounded-2xl border text-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent {...keepOpenOnToast}>
        <div className="flex gap-4 pr-10">
          <div className="relative aspect-[2/3] w-24 shrink-0 overflow-hidden rounded-xl ring-1 ring-border sm:w-28">
            <CoverArt src={shownPart?.cover ?? item.cover_image} title={item.title} initials={1} letterClassName="text-4xl" />
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setMoveTo(item.type)} aria-label={`Category ${item.type}. Change category`}
                className="h-8 rounded-full border border-border bg-secondary px-3 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{item.type}</button>
              <Select value={item.status} onValueChange={(v) => void setStatus(v)}>
                <SelectTrigger aria-label="Status" className="h-8 w-auto gap-1.5 rounded-full border-primary/50 bg-primary/15 px-3 text-xs font-semibold"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {/* A status outside this kind's list (an old cross-kind move) still shows, never a blank pill. */}
                  {[...statusOptionsFor(reading, true), ...(item.status && !statusOptionsFor(reading, true).includes(item.status) ? [item.status] : [])]
                    .map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="outline" className="h-10 w-10 rounded-full border-border bg-secondary px-0" aria-label={`More for ${item.title}`}>
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-60">
                  <DropdownMenuItem className="min-h-11" onSelect={() => setDetailsOpen(true)}><Pencil className="h-4 w-4" /> Edit details…</DropdownMenuItem>
                  <DropdownMenuItem className="min-h-11" onSelect={() => setCoverOpen(true)}><ImageIcon className="h-4 w-4" /> Change cover…</DropdownMenuItem>
                  {prevCover.data && (
                    <DropdownMenuItem className="min-h-11" onSelect={() => void restorePrevCover()}><HistoryIcon className="h-4 w-4" /> Restore previous cover</DropdownMenuItem>
                  )}
                  {item.cover_image && (
                    <DropdownMenuItem className="min-h-11" onSelect={() => void removeCover()}><ImageOff className="h-4 w-4" /> Remove cover</DropdownMenuItem>
                  )}
                  {item.cover_pinned && (
                    <DropdownMenuItem className="min-h-11" onSelect={() => void unpinCover()}><Pin className="h-4 w-4" /> Unpin cover</DropdownMenuItem>
                  )}
                  <DropdownMenuItem className="min-h-11" onSelect={() => onLink(item)}><Link2 className="h-4 w-4" /> {linked ? 'Change link' : 'Link…'}</DropdownMenuItem>
                  {linked && (
                    <DropdownMenuItem className="min-h-11 text-destructive focus:text-destructive" onSelect={() => setConfirmUnlink(true)}><Unlink className="h-4 w-4" /> Remove link</DropdownMenuItem>
                  )}
                  <DropdownMenuItem className="min-h-11" onSelect={() => setMoveTo(item.type)}><FolderInput className="h-4 w-4" /> Change category…</DropdownMenuItem>
                  <DropdownMenuItem className="min-h-11 text-destructive focus:text-destructive" onSelect={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" /> Delete title…</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <DialogTitle className="text-2xl font-bold leading-tight text-foreground">{item.title}</DialogTitle>
            <DialogDescription asChild>
              <div className={cn('flex items-center gap-1.5 text-xs', truth.canLink ? 'text-warning' : 'text-muted-foreground')}>
                {truth.kind === 'checking' ? <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  : truth.canLink ? <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                  : <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                <span>{truth.text}{truth.kind === 'checked' && latestBy(item) ? ` · updated by ${latestBy(item)}` : ''}</span>
              </div>
            </DialogDescription>
            {truth.canLink && (
              <Button type="button" size="sm" variant="outline" className="h-9 w-fit border-warning/60 text-warning" onClick={() => onLink(item)}>
                <Link2 className="h-4 w-4" aria-hidden="true" /> Link it so it updates
              </Button>
            )}
          </div>
        </div>

        {about.data?.description && (
          <p className="line-clamp-3 text-sm text-muted-foreground">{about.data.description}</p>
        )}

        {suspectLink(item) ? (
          <div className="flex flex-col gap-2 rounded-xl border border-warning/50 bg-warning/10 p-3 text-sm">
            <p className="font-semibold text-foreground">This link may be the wrong title</p>
            <p className="text-muted-foreground">You’re on chapter {item.current_chapter}; the linked source lists {item.last_known_latest_chapter}. Your number stays as it is.</p>
            <Button type="button" size="sm" variant="outline" className="h-10 w-fit border-warning/60 text-warning" onClick={() => onLink(item)}>
              <Link2 className="h-4 w-4" aria-hidden="true" /> Change link
            </Button>
          </div>
        ) : ahead && (
          <div className="flex gap-2.5 rounded-xl border border-accent-2/40 bg-accent-2/10 p-3 text-sm">
            <RefreshCw className={cn('mt-0.5 h-4 w-4 shrink-0 text-accent-2', truth.kind === 'checking' && 'animate-spin')} aria-hidden="true" />
            <div>
              <p className="font-semibold text-foreground">{truth.kind === 'checking' ? 'Checking the source now' : 'You’re ahead of the source'}</p>
              <p className="text-muted-foreground">
                {reading
                  ? `It lists up to chapter ${item.last_known_latest_chapter} so far. Keep logging; nothing is blocked.`
                  : `It lists up to S${item.last_known_latest_season} · E${item.last_known_latest_episode} so far. You added it, so nothing is blocked.`}
              </p>
            </div>
          </div>
        )}

        {hasParts && (
          <ShowParts item={item as ShowItem} parts={parts} complete={show.data!.complete} busy={busy}
            walking={walk.pending || (askedParts === item.id && !walk.ended && !walk.failed)}
            walkFailed={walkFailed && !checking.has(item.id)} onRetryWalk={retryWalk}
            onStep={(i, d) => onStep(i, d)} onSet={onSet} onUsePoster={(u) => void applyPoster(u)}
            selected={partKey} onSelect={setPartKey} />
        )}

        {loadingSeasons && (
          <p className="flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
            <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading the seasons…
          </p>
        )}
        {seasonsFailed && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
            <span>Couldn’t load the seasons. Your own season and episode below still work.</span>
            <Button type="button" variant="outline" className="h-10" onClick={retryWalk}>Retry</Button>
          </div>
        )}
        {noSeasons && (
          <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
            The source doesn’t list this show’s seasons. Your own season and episode below still work.
          </p>
        )}

        {(reading || watching) && !hasParts && !partsPending && (
          <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-muted-foreground">{reading ? 'Chapter' : value === 0 ? (isPlanTo(item.status) ? `Season ${season} · not started` : `Season ${season}`) : `Season ${season} · Episode`}</span>
              {label.extra && (
                <span className="flex items-center gap-1.5 text-xs font-semibold text-accent-2">
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent-2" />
                  {latest != null ? `Latest ${latest} · ${label.extra}` : label.extra}
                </span>
              )}
            </div>
            <div className="flex items-center justify-between gap-3">
              <button type="button" disabled={value <= 0} onClick={() => onStep(item, -1)} aria-label="One less"
                className={cn(stepBtn, 'border-border-strong bg-secondary text-muted-foreground hover:text-foreground')}>
                <Minus className="h-5 w-5" />
              </button>
              {/* Tap the number to type where he is (starting midway is the normal case). */}
              <button type="button" onClick={() => setEditing(true)} aria-label={`${reading ? 'Chapter' : `Season ${season}, episode`} ${value}. Type where you are.`}
                className="min-h-14 min-w-20 rounded-xl px-2 text-5xl font-extrabold tabular-nums text-foreground underline decoration-border-strong decoration-dotted underline-offset-8 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span aria-live="polite">{value}</span>
              </button>
              <button type="button" onClick={() => onStep(item, 1)} aria-label="One more"
                className={cn(stepBtn, 'border-primary/55 bg-primary/25 text-primary hover:bg-primary/35')}>
                <Plus className="h-5 w-5" />
              </button>
            </div>
            {bar != null && (
              <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-foreground/15">
                <div className="h-full rounded-full bg-gradient-brand" style={{ width: `${bar}%` }} />
              </div>
            )}
            {watching && (
              <div className="flex items-center justify-between border-t border-border pt-3 text-sm">
                <span className="text-muted-foreground">Season</span>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="icon" className="h-11 w-11" disabled={season <= 1} onClick={() => onStep(item, -1, 'current_season')} aria-label="Previous season">
                    <Minus className="h-4 w-4" />
                  </Button>
                  <span className="w-8 text-center font-bold tabular-nums">{season}</span>
                  {/* A season the source doesn't list yet is his to add: never blocked. */}
                  <Button type="button" variant="outline" size="icon" className="h-11 w-11" disabled={busy} onClick={() => onSet(item, { current_season: season + 1, current_episode: 0 })} aria-label="Next season">
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {canMarkWatched(item) ? (
          // A film: one button. Completed, with Undo (the status toast).
          <Button type="button" className="h-12 w-full text-base" onClick={() => setStatus('Completed')}>
            <Check className="h-4 w-4" aria-hidden="true" /> Watched
          </Button>
        ) : hasParts || partsPending ? null : actions.startSeason ? (
          <Button type="button" className="h-12 w-full text-base" disabled={busy} onClick={() => onSet(item, actions.startSeason!.patch, { reopen: true })}>
            <Play className="h-4 w-4" aria-hidden="true" /> {actions.startSeason.label}
          </Button>
        ) : actions.caughtUp ? (
          <Button type="button" className="h-12 w-full text-base" disabled={busy} onClick={() => onSet(item, actions.caughtUp!.patch, { reopen: true })}>
            <Check className="h-4 w-4" aria-hidden="true" /> {actions.caughtUp.label}
          </Button>
        ) : null}

        {resume && (
          <Button asChild variant="outline" className="h-11 w-full">
            <a href={resume} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" aria-hidden="true" /> Open where you {reading ? 'read' : 'watch'}</a>
          </Button>
        )}

        {detailsOpen && <EditDetailsSheet item={item} onClose={() => setDetailsOpen(false)} />}
        {coverOpen && (
          <Suspense fallback={null}>
            <ChangeCover item={item} onOpenChange={(o) => { if (!o) setCoverOpen(false); }} onChanged={() => refreshLists()} />
          </Suspense>
        )}
        <AlertDialog open={confirmUnlink} onOpenChange={setConfirmUnlink}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{linkedName ? `Remove the link to ${linkedName}?` : 'Remove this link?'}</AlertDialogTitle>
              <AlertDialogDescription>
                {item.title} stays as you named it, with your progress and cover. It stops updating, and the latest and “new” count from the linked work are cleared. You can undo.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep it</AlertDialogCancel>
              <AlertDialogAction onClick={() => { setConfirmUnlink(false); void removeLink(); }}>Remove link</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete {item.title} · {item.type}?</AlertDialogTitle>
              <AlertDialogDescription>Its progress and history go too. This can’t be undone.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep it</AlertDialogCancel>
              <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => { setConfirmDelete(false); void deleteTitle(); }}>Delete</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <Dialog open={moveTo != null} onOpenChange={(o) => { if (!o) setMoveTo(null); }}>
          <DialogContent className="sm:max-w-sm">
            <DialogTitle className="pr-12 text-xl font-bold text-foreground">Change category</DialogTitle>
            <DialogDescription className="truncate text-sm text-muted-foreground">{item.title}</DialogDescription>
            <div role="radiogroup" aria-label="Category" className="flex max-h-[45dvh] flex-col gap-1.5 overflow-y-auto">
              {typeNames().map((n) => (
                <button key={n} type="button" role="radio" aria-checked={moveTo === n} onClick={() => setMoveTo(n)}
                  className={cn('flex h-11 items-center justify-between rounded-xl border px-4 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    moveTo === n ? 'border-primary/60 bg-primary/15 font-semibold text-foreground' : 'border-border bg-card text-muted-foreground hover:text-foreground')}>
                  {n}{n === item.type && <span className="text-xs text-faint">now</span>}
                </button>
              ))}
            </div>
            {moveTo && moveTo !== item.type && categoryMoveNote(item, moveTo) && (
              <p role="status" className="rounded-xl border border-warning/50 bg-warning/10 p-3 text-sm text-foreground">{categoryMoveNote(item, moveTo)}</p>
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="h-12 flex-1" onClick={() => setMoveTo(null)}>Cancel</Button>
              <Button type="button" className="h-12 flex-1" disabled={!moveTo || moveTo === item.type}
                onClick={() => { const to = moveTo!; setMoveTo(null); void changeCategory(to); }}>Move</Button>
            </div>
          </DialogContent>
        </Dialog>

        {editing && (reading || watching) && (
          <PositionEditor title={item.title} mode={reading ? 'chapter' : 'episode'} at={item} latest={latest}
            onSave={(patch) => onSet(item, patch)} onClose={() => setEditing(false)} />
        )}

        <section aria-label="History" className="flex flex-col gap-2">
            <h3 className="text-base font-bold text-foreground">History</h3>
            {history.isLoading ? (
              <div className="loading-shimmer h-12 rounded-xl" aria-busy="true" />
            ) : !histLines.length ? (
              <p className="rounded-xl border border-border bg-card px-3.5 py-3 text-sm text-muted-foreground">Nothing logged yet. Every +1, import and undo shows up here.</p>
            ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {histLines.map((h) => (
                <li key={h.id} className="flex items-center gap-3 px-3.5 py-3 text-sm">
                  {h.origin ? <Upload className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> : h.kind === 'undo' ? <RefreshCw className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> : <Plus className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
                  <span className="font-semibold text-foreground">{h.fromText} → {h.toText}</span>
                  <span className="ml-auto truncate text-xs text-muted-foreground">
                    {originLabel(h.origin) ?? (h.kind === 'undo' ? 'Undone' : 'You')} · {agoText(Date.parse(h.created_at), Date.now())}
                  </span>
                </li>
              ))}
            </ul>
            )}
        </section>
      </DialogContent>
    </Dialog>
  );
}
