// /media: the poster wall (approved Figma page 29:2; 30:3 desktop, 40:2 at 390).
// The old page (/media/classic) is retired; its tools live in the ⋯ menu and the title sheet.
//
// An UPDATING page: hero (+1 / Caught up / Start S4), "New for you" (only when
// something is really new), then his whole library as a wall he can search,
// filter by category and status, and sort. Every progress change goes through
// useProgressMutation → casProgressWrite. The whole list is in memory
// (useWallLibrary), so filtering is instant; posters render in growing pages
// so a phone never builds 1,255 at once.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, Clock, ImageDown, ImageOff, ImagePlus, Link2, MoreHorizontal, MoveRight, Pencil, Plus, Search, Undo2, Upload, Wrench, X, Loader2 } from 'lucide-react';
import PageShell from '@/components/PageShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/components/ui/use-toast';
import { cn } from '@/lib/utils';
import { useMediaQuery } from '@/hooks/use-media-query';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useWallLibrary, wallLoadError, WALL_KEY, type WallRow } from '@/hooks/media/useWallLibrary';
import { useProgressMutation, type ProgressResult } from '@/hooks/media/useProgressMutation';
import { runUpdatePass, watchTitleChecks } from '@/components/media/update-pass';
import { behindCount, boundsFor, latestOf } from '@/components/media/progress-view';
import { progressFieldOf, type MediaItem, type ProgressField } from '@/components/media/types';
import { WallPoster } from '@/components/media/wall/WallPoster';
import { WallHero } from '@/components/media/wall/WallHero';
import { nextUp } from '@/components/media/next-up';
import { lastUpdatedHero } from '@/components/media/wall/hero-pick';
import { heroActions, positionText, reopenStatus } from '@/components/media/wall/wall-view';
import { TitleSheet } from '@/components/media/wall/TitleSheet';
import { PositionEditor } from '@/components/media/wall/PositionEditor';
import { useStatusSetter } from '@/hooks/media/useStatusSetter';
import { AddSheet } from '@/components/media/wall/AddSheet';
import { CategorySheet } from '@/components/media/wall/CategorySheet';
import { ImportSheet } from '@/components/media/wall/ImportSheet';
import { MoveSheet } from '@/components/media/wall/MoveSheet';
import { CoverMoveSheet } from '@/components/media/wall/CoverMoveSheet';
import { CoverRestoreSheet } from '@/components/media/wall/CoverRestoreSheet';
import { useLinkRun } from '@/components/media/link/useLinkRun';
import { latestUndoableBatch, undoBatch, undoPrompt, undoSummary } from '@/lib/media-bulk';
import { format } from 'date-fns';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { undoCategoryRename } from '@/lib/media-categories';
import { useLinkSuspects } from '@/hooks/media/useLinkSuspects';
import { CheckLinksSheet } from '@/components/media/wall/CheckLinksSheet';
import { readTopMemo, rememberTop, widthClass } from '@/components/media/wall/top-reserve';
import { linkSuspect } from '@/lib/link-suspect';
import { unlinkEntry } from '@/lib/media-link';
import { watchLinked } from '@/lib/media-add';
import {
  DEFAULT_WALL_FILTER, WALL_SORTS, WALL_STATUSES, TAP_PAUSE_MS, burstResult, categoryChips, holdOrder, filterOnChips, followCategory, savedWallFilter, wallSearch, CLOSE_SHOWN, wallEmptyReason, statusMatches, updateTruth, wallSignal, wallView,
  type WallFilter, type WallStatus, type WallSort,
} from '@/lib/media-wall';
import type { ProgressPosition } from '@/lib/media-progress';

const LinkQueue = lazy(() => import('@/components/media/link/LinkQueue'));
const AutoMatched = lazy(() => import('@/components/media/link/AutoMatched'));
// Ported from the old page (C1), loaded only when opened.
const WrongCovers = lazy(() => import('@/components/media/WrongCovers'));
const HistoryView = lazy(() => import('@/components/media/HistoryView').then((m) => ({ default: m.HistoryView })));
const LibraryStatsDialog = lazy(() => import('@/components/media/LibraryStatsDialog').then((m) => ({ default: m.LibraryStatsDialog })));
const NO_META = new Map();

const PAGE = 84; // posters per render step (12 rows of 7 on desktop, 28 rows of 3 on a phone)
/** Search hits in his other lists shown before "Show more". */
const OTHERS_SHOWN = 3;
const FILTER_KEY = 'notehaven.mediaWallFilter';

// Checked field by field (savedWallFilter); the category is checked against the real chips once they load.
const readFilter = (): WallFilter => {
  try { return savedWallFilter(JSON.parse(localStorage.getItem(FILTER_KEY) ?? 'null')); }
  catch { return { ...DEFAULT_WALL_FILTER, status: 'active' }; }
};

/** Which titles the update pass is checking right now (for "Checking the source now"). */
function useCheckingIds(): ReadonlySet<number> {
  const [ids, setIds] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    let stop = () => {};
    let dead = false;
    void import('@/lib/media-update').then(({ getUpdater }) => {
      if (dead) return;
      stop = getUpdater().subscribe((p) => {
        const next = new Set<number>(p.urgent);
        if (p.current != null) next.add(p.current);
        setIds((prev) => (prev.size === next.size && [...next].every((x) => prev.has(x)) ? prev : next));
      });
    });
    return () => { dead = true; stop(); };
  }, []);
  return ids;
}

export default function MediaNext() {
  const queryClient = useQueryClient();
  const { toast, toasts } = useToast();
  const toastsNow = useRef(toasts);
  toastsNow.current = toasts;
  const tabletUp = useMediaQuery('(min-width: 768px)');
  const { items, loaded: hasLoaded, fresh, fetching, error, refetch, categories, categoriesLoaded, ownNames, status } = useWallLibrary();
  // His list is on screen (fresh, or the saved copy while offline): counts are true.
  const loaded = hasLoaded || status === 'offline-cached';
  const [filter, setFilter] = useState<WallFilter>(readFilter);
  const [shown, setShown] = useState(PAGE);
  const [updatingIds, setUpdatingIds] = useState<Set<number>>(new Set());
  const [openId, setOpenId] = useState<number | null>(null);
  const [linkItem, setLinkItem] = useState<MediaItem | null>(null);
  // "Where you are": tapped on a poster, or offered right after Add (opens once the new title is in the list).
  const [editPos, setEditPos] = useState<{ id: number; afterAdd: boolean } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [coversOpen, setCoversOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [wrongOpen, setWrongOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  // The ⋯ menu renders in two places (desktop header, phone header): each has its own open
  // state, or opening one opens both (the hidden one pinned top-left over the page).
  const [menuAt, setMenuAt] = useState<'desk' | 'phone' | null>(null);
  const menuOpen = menuAt !== null;
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [categoryEdit, setCategoryEdit] = useState<'new' | number | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);
  // "Check my links": suspects stay out of the hero / New for you until he says Keep.
  const [checkOpen, setCheckOpen] = useState(false);
  const [unlinkRow, setUnlinkRow] = useState<MediaItem | null>(null);
  const [linkPicks, setLinkPicks] = useState<Map<number, number>>(() => new Map());
  const checking = useCheckingIds();
  // A finished run reads the proposals once more before it speaks: 'wait' while they load, then 'ready'.
  const [announce, setAnnounce] = useState<'wait' | 'ready' | null>(null);
  // His rows are the wall's own list; the proposals (~450 KB) are read only when the ⋯ menu or a link sheet opens.
  const linkRun = useLinkRun(true, { rows: items as never, load: menuOpen || queueOpen || autoOpen || announce !== null });
  // A link run that finishes in this tab says so, with its picks one tap away. The queue is only
  // built while the proposals are wanted, so the toast waits for a fresh read (it used to say
  // "Nothing more to link" with 16 waiting in Needs a pick).
  const runState = linkRun.progress?.state;
  const prevRunState = useRef(runState);
  const refreshLinks = linkRun.refresh;
  useEffect(() => {
    const was = prevRunState.current;
    prevRunState.current = runState;
    if (runState !== 'done' || !(was === 'running' || was === 'waiting')) return;
    setAnnounce('wait');
    void refreshLinks().finally(() => setAnnounce('ready'));
  }, [runState, refreshLinks]);
  useEffect(() => {
    if (announce !== 'ready') return;
    setAnnounce(null);
    if (!linkRun.ready) { toast({ title: 'Linking done' }); return; } // the read failed: no counts to give
    const n = linkRun.queue.length;
    toast({
      title: 'Linking done',
      description: n ? `${n.toLocaleString()} need${n === 1 ? 's' : ''} a pick` : linkRun.autoMatched.length ? `${linkRun.autoMatched.length.toLocaleString()} matched for you (in ⋯)` : 'Nothing more to link right now',
      action: n ? <ToastAction altText="Open Needs a pick" onClick={() => setQueueOpen(true)}>Open</ToastAction> : undefined,
    });
  }, [announce, linkRun.ready, linkRun.queue.length, linkRun.autoMatched.length, toast]);

  useEffect(() => {
    try { localStorage.setItem(FILTER_KEY, JSON.stringify({ category: filter.category, status: filter.status, sort: filter.sort })); } catch { /* ignore */ }
  }, [filter.category, filter.status, filter.sort]);

  // The library keeps itself current: one paced pass per open; a title checked
  // out of turn (logged ahead, opened stale) refreshes the wall.
  useEffect(() => { void runUpdatePass(queryClient); }, [queryClient]);
  useEffect(() => watchTitleChecks(queryClient), [queryClient]);
  // A link landing anywhere (add, link to yours, tap to link, Retry) refreshes the wall and an open sheet in place.
  useEffect(() => watchLinked((key) => { void queryClient.invalidateQueries({ queryKey: [key] }); }), [queryClient]);

  const { apply, applyPatch, undo } = useProgressMutation({ setUpdatingIds });

  // Read a few seconds after the page settles (it walks recent batches and their titles), so the
  // ⋯ menu has its answer when he opens it; and again when the menu opens on a stale answer.
  const [bulkWanted, setBulkWanted] = useState(false);
  useEffect(() => {
    if (!loaded || bulkWanted) return;
    const t = window.setTimeout(() => setBulkWanted(true), 3000);
    return () => window.clearTimeout(t);
  }, [loaded, bulkWanted]);
  const bulk = useQuery({ queryKey: ['mediaBulkLatest'], queryFn: latestUndoableBatch, staleTime: 30_000, enabled: bulkWanted || menuOpen || confirmUndo });
  // "Wrong covers · N": counted when the ⋯ menu opens (it reads the whole library), never on load.
  const wrongCount = useQuery({
    queryKey: ['mediaWrongCovers', 'count'], enabled: menuOpen, staleTime: 5 * 60_000,
    queryFn: async () => (await (await import('@/lib/media-cover')).loadWrongCovers()).length,
  });

  const ctx = useMemo(() => ({ behindOf: (i: MediaItem) => behindCount(i, null) }), []);
  const linkCheck = useLinkSuspects(items, loaded && categoriesLoaded);
  // The one "next up" rule, shared with the Dashboard's Media door (they never disagree).
  const next = useMemo(() => nextUp(items, linkCheck.suspects), [items, linkCheck.suspects]);
  const strip = next.strip;
  // The hero is the title HE updated last (his call, 2026-12-19; hero-pick.ts), not next-up:
  // the Dashboard door keeps next-up. Chosen ONCE per page load: it never jumps while he's
  // looking (the update pass ticking, a +1 elsewhere). Its data stays fresh; only the pick is fixed.
  const [heroPick, setHeroPick] = useState<{ id: number; reason: 'new' | 'returned' | 'recent' } | null>(null);
  // Chosen once the links are judged (a probably-wrong link is never the hero); re-chosen if its pick turns out suspect.
  const lastUpdated = useMemo(() => lastUpdatedHero(items, linkCheck.suspects), [items, linkCheck.suspects]);
  const heroCandidate = linkCheck.ready ? lastUpdated : null;
  // A repeat open paints from the saved copy: the pick made from it is re-made ONCE when this
  // visit's own read lands, so an update made on another device since then still leads.
  const pickedFresh = useRef(false);
  useEffect(() => {
    const stale = !pickedFresh.current && fresh && !!heroCandidate && heroPick?.id !== heroCandidate.item.id;
    if (fresh && heroCandidate) pickedFresh.current = true;
    if (heroPick && !linkCheck.suspects.has(heroPick.id) && !stale) return;
    if (heroCandidate) setHeroPick({ id: heroCandidate.item.id, reason: heroCandidate.reason });
  }, [heroCandidate, heroPick, linkCheck.suspects, fresh]);
  const hero = useMemo(() => {
    const item = heroPick ? items.find((i) => i.id === heroPick.id) : undefined;
    return item && heroPick ? { item, reason: heroPick.reason } : null;
  }, [heroPick, items]);
  const newRow = useMemo(() => strip.filter((s) => s.reason !== 'recent' && s.item.id !== hero?.item.id), [strip, hero]);

  // Nothing he's about to tap moves: the hero and New for you land together, once the wall is in
  // and the links are judged, into the space they took last time on this device (top-reserve).
  const [topWidth] = useState(() => { try { return widthClass(window.innerWidth); } catch { return 'xs'; } });
  const [topMemo] = useState(() => readTopMemo(topWidth));
  const topDecided = loaded && linkCheck.ready && !(heroCandidate && !hero);
  const heroRef = useRef<HTMLDivElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!topDecided || filter.query) return;
    rememberTop(topWidth, 'hero', hero ? heroRef.current?.offsetHeight ?? null : null);
    rememberTop(topWidth, 'row', newRow.length ? rowRef.current?.offsetHeight ?? null : null);
  }, [topDecided, filter.query, topWidth, hero, newRow.length]);

  const chips = useMemo(() => categoryChips(items, ownNames), [items, ownNames]);
  // Once his library and categories are in: a saved category that no longer exists (deleted,
  // renamed elsewhere) falls back to All, and the stored filter is corrected with it. Once per
  // load, so a category he just created isn't dropped before the lists refetch.
  const savedChecked = useRef(false);
  useEffect(() => {
    if (savedChecked.current || !loaded || !categoriesLoaded) return;
    savedChecked.current = true;
    setFilter((f) => filterOnChips(f, [...chips.map((c) => c.name), ...ownNames]));
  }, [loaded, categoriesLoaded, chips, ownNames]);
  const view = useMemo(() => wallView(items, filter, ctx), [items, filter, ctx]);
  // A search looks at his WHOLE list: hits outside the chip / status show as "In your other lists",
  // and typos ("Close matches") come from the whole list too when the plain search finds few.
  const search = useMemo(() => wallSearch(items, filter, view, ctx), [items, filter, view, ctx]);
  const exactHits = view.length + search.others.length;
  const [closeAll, setCloseAll] = useState(false);
  const [othersAll, setOthersAll] = useState(false);
  useEffect(() => { setCloseAll(false); setOthersAll(false); }, [filter.query]);
  // The selected chip is always in view (the row scrolls sideways on a phone).
  const chipRow = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = chipRow.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    try { el?.scrollIntoView({ inline: 'nearest', block: 'nearest' }); } catch { /* old browsers */ }
  }, [filter.category, loaded]);
  const statusCount = useMemo(() => {
    const inCat = filter.category === 'all' ? items : items.filter((i) => i.type.trim().toLowerCase() === filter.category.toLowerCase());
    return Object.fromEntries(WALL_STATUSES.map((s) => [s.id, inCat.filter((i) => statusMatches(i.status, s.id)).length])) as Record<WallStatus, number>;
  }, [items, filter.category]);
  const openItem = useMemo(() => (openId == null ? null : items.find((i) => i.id === openId) ?? null), [items, openId]);
  const ownSelected = categories.find((c) => c.name.toLowerCase() === filter.category.toLowerCase()) ?? null;
  const unlinked = linkRun.unlinked;
  useEffect(() => { setShown(PAGE); setHeld(null); }, [filter]);

  // Deep link: /media?media=<id> (Calendar, the Dashboard's Media door) opens that title, whatever
  // the filter (the sheet reads his whole list). A cached list that lacks it waits for the fresh load;
  // only a fresh list without it drops the link, and says so.
  const [params, setParams] = useSearchParams();
  const deepId = Number(params.get('media'));
  useEffect(() => {
    if (!deepId) return;
    const found = items.some((i) => i.id === deepId);
    if (!found && (!hasLoaded || fetching)) return;
    if (found) setOpenId(deepId);
    else toast({ title: 'That title isn’t in your library any more' });
    setParams((p) => { p.delete('media'); return p; }, { replace: true });
  }, [deepId, items, hasLoaded, fetching, setParams, toast]);

  // Grow the wall as he scrolls near its end.
  const sentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || shown >= view.length) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setShown((n) => n + PAGE); }, { rootMargin: '800px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [shown, view.length]);

  // A status that rode along with a +1 (D1: a Completed title with something new goes back to
  // Reading / Watching): set and put back quietly, the burst's toast says so and its Undo covers it.
  const statusSetter = useStatusSetter();
  // ONE toast for a burst of taps, across titles: one title reads "Ch 12 → Ch 15"; several read
  // "Logged 5 titles" with the last change under it, and "Undo all". Shorter-lived than other Undo
  // toasts (5 s; a later tap starts a fresh one), so a run of +1s never stacks toasts over the wall.
  type BurstEntry = { item: MediaItem; first: ProgressResult; merged: ProgressResult; reopened: { from: string; to: string } | null };
  const burst = useRef<{ handle: ReturnType<typeof toast>; last: number; titles: Map<number, BurstEntry> } | null>(null);
  const putBack = useCallback((e: { item: MediaItem; reopened: BurstEntry['reopened'] }) => {
    if (e.reopened) void statusSetter.set({ id: e.item.id, status: e.reopened.to }, e.reopened.from, { quiet: true });
  }, [statusSetter]);
  const toastResult = useCallback((item: MediaItem, r: ProgressResult | null, reopened: { from: string; to: string } | null = null) => {
    if (!r) return;
    const now = Date.now();
    const b = burst.current;
    const live = b && now - b.last < TAP_PAUSE_MS + 2000 && toastsNow.current.some((t) => t.id === b.handle.id && t.open !== false) ? b : null;
    const titles = live?.titles ?? new Map<number, BurstEntry>();
    const had = titles.get(item.id);
    const merged = burstResult(had?.first ?? null, r);
    const back = had?.reopened ?? reopened;
    titles.delete(item.id); // re-added last: the newest change is the one shown
    if (JSON.stringify(merged.before) === JSON.stringify(merged.after)) {
      // +1 then −1: back where he started, nothing to undo (a status the +1 changed goes back too).
      putBack({ item, reopened: back });
    } else {
      titles.set(item.id, { item, first: had?.first ?? r, merged, reopened: back });
    }
    if (titles.size === 0) {
      if (live) live.handle.dismiss();
      burst.current = null;
      return;
    }
    const lineOf = (e: BurstEntry) => {
      const pos = (p: ProgressResult['before']) => positionText(e.merged.field, p, e.merged.rolledOver, e.item.status);
      return `${pos(e.merged.before)} → ${pos(e.merged.after)}`;
    };
    const entries = [...titles.values()];
    const newest = entries[entries.length - 1];
    const many = entries.length > 1;
    const props = {
      title: many ? `Logged ${entries.length} titles` : lineOf(newest),
      description: many
        ? `${newest.item.title} · ${lineOf(newest)}`
        : newest.reopened ? `${newest.item.title} · back to ${newest.reopened.to}` : newest.item.title,
      duration: 5000,
      action: <ToastAction altText={many ? 'Undo all' : 'Undo'} onClick={() => {
        burst.current = null;
        for (const e of entries) { void undo(e.item, e.merged); putBack(e); }
      }}>{many ? 'Undo all' : 'Undo'}</ToastAction>,
    };
    if (live) {
      live.handle.update({ ...props, id: live.handle.id, open: true });
      live.last = now;
    } else {
      burst.current = { handle: toast(props), last: now, titles };
    }
  }, [toast, undo, putBack]);

  /** D1: flip a Completed title that grew back to Reading / Watching as he logs on; put back if the log didn't land. */
  const reopen = useCallback((item: MediaItem): { from: string; to: string } | null => {
    const to = reopenStatus(item);
    if (!to) return null;
    void statusSetter.set(item, to, { quiet: true });
    return { from: item.status, to };
  }, [statusSetter]);
  const unlessSaved = useCallback((item: MediaItem, flip: { from: string; to: string } | null, r: ProgressResult | null) => {
    if (flip && !r) void statusSetter.set({ id: item.id, status: flip.to }, flip.from, { quiet: true });
  }, [statusSetter]);

  // While he taps, the wall keeps its order (a +1 would fly the title to the top under his thumb);
  // it re-sorts after a pause, a filter change or the next load.
  const [held, setHeld] = useState<number[] | null>(null);
  const viewNow = useRef<MediaItem[]>([]);
  const heldTimer = useRef<number | undefined>(undefined);
  const holdWall = useCallback(() => {
    setHeld((h) => h ?? viewNow.current.map((i) => i.id));
    window.clearTimeout(heldTimer.current);
    heldTimer.current = window.setTimeout(() => setHeld(null), TAP_PAUSE_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(heldTimer.current), []);
  viewNow.current = view;
  const shownView = useMemo(() => holdOrder(view, held), [view, held]);

  const onStep = useCallback((item: MediaItem, delta: 1 | -1, field?: ProgressField) => {
    const f = field ?? progressFieldOf(item);
    if (!f) return;
    holdWall();
    const flip = delta === 1 && f !== 'current_season' ? reopen(item) : null;
    void apply(item, f, { delta }, { bounds: boundsFor(item, null) }).then((r) => { unlessSaved(item, flip, r); toastResult(item, r, flip); });
  }, [apply, toastResult, holdWall, reopen, unlessSaved]);
  const onSet = useCallback((item: MediaItem, patch: Partial<ProgressPosition>, opts: { reopen?: boolean } = {}) => {
    holdWall();
    const flip = opts.reopen ? reopen(item) : null;
    void applyPatch(item, patch).then((r) => { unlessSaved(item, flip, r); toastResult(item, r, flip); });
  }, [applyPatch, toastResult, holdWall, reopen, unlessSaved]);
  // The poster's Start S<n>: the same rule as its label (the next season after the one he finished, never the latest).
  // A show that came back is one he's watching again (D1).
  const onStart = useCallback((item: MediaItem) => {
    const start = heroActions(item).startSeason;
    if (start) onSet(item, start.patch, { reopen: true });
  }, [onSet]);
  const onOpen = useCallback((item: MediaItem) => setOpenId(item.id), []);
  const onLink = useCallback((item: MediaItem) => { setOpenId(null); setLinkItem(item); }, []);
  const onEdit = useCallback((item: MediaItem) => setEditPos({ id: item.id, afterAdd: false }), []);
  // A film's one button on its poster: Watched (Completed, with Undo).
  const onWatched = useCallback((item: MediaItem) => { void statusSetter.set(item, 'Completed'); }, [statusSetter]);
  const editItem = useMemo(() => (editPos ? items.find((i) => i.id === editPos.id) ?? null : null), [editPos, items]);
  const editMode = editItem ? (progressFieldOf(editItem) === 'current_chapter' ? 'chapter' : progressFieldOf(editItem) ? 'episode' : null) : null;

  // The Undo confirm names the batch; an Undo earlier this session is remembered so an
  // OLDER batch that surfaces next (an insert-only batch leaves no rows) is never undone silently.
  const lastUndoneAt = (() => { try { return sessionStorage.getItem('notehaven.lastUndoneAt'); } catch { return null; } })();
  const prompt = bulk.data ? undoPrompt(bulk.data, lastUndoneAt, (iso) => format(new Date(iso), 'EEE d MMM, HH:mm')) : null;

  const undoLastBulk = async () => {
    const b = bulk.data;
    if (!b) return;
    try {
      const u = await undoBatch(b.batch_id);
      try { sessionStorage.setItem('notehaven.lastUndoneAt', b.created_at); } catch { /* ignore */ }
      // A category rename: the category's own name goes back too.
      const renamed = b.kind === 'category' ? await undoCategoryRename(b.batch_id) : null;
      if (renamed) {
        setFilter((f) => followCategory(f, renamed.to, renamed.from));
        void queryClient.invalidateQueries({ queryKey: ['mediaCategories'] });
      }
      for (const key of [WALL_KEY[0], 'mediaBulkLatest', 'mediaHistory']) void queryClient.invalidateQueries({ queryKey: [key] });
      toast({ title: 'Undone', description: undoSummary(u) });
    } catch (e) {
      toast({ title: 'Couldn’t undo', description: e instanceof Error ? e.message : 'Error', variant: 'destructive' });
    }
  };

  const set = <K extends keyof WallFilter>(k: K, v: WallFilter[K]) => setFilter((f) => ({ ...f, [k]: v }));
  const total = items.length;
  const emptyWhy = wallEmptyReason(total, filter);

  const searchBox = (
    <label className="relative block w-full lg:w-[300px]">
      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input type="search" value={filter.query} onChange={(e) => set('query', e.target.value)}
        placeholder={loaded ? `Search your ${total.toLocaleString()} titles` : 'Search your library'} aria-label="Search your library"
        className="h-[48px] rounded-xl border-border-strong bg-card pl-10 pr-10 text-sm lg:h-[44px] [&::-webkit-search-cancel-button]:appearance-none" />
      {filter.query && (
        <button type="button" onClick={() => set('query', '')} aria-label="Clear search"
          className="absolute right-1 top-1/2 grid h-[44px] w-[44px] -translate-y-1/2 place-items-center rounded-lg text-muted-foreground hover:text-foreground">
          <X className="h-4 w-4" />
        </button>
      )}
    </label>
  );
  const importBtn = (compact: boolean) => (
    <Button type="button" variant="outline" onClick={() => setImportOpen(true)}
      className={cn('h-[44px] rounded-xl border-border-strong bg-secondary', compact && 'w-[44px] px-0')} aria-label="Reader import">
      <Upload className="h-4 w-4" aria-hidden="true" />{!compact && <span>Reader import</span>}
    </Button>
  );
  const addBtn = (
    <Button type="button" className="h-[44px] rounded-xl px-4" onClick={() => setAddOpen(true)}>
      <Plus className="h-4 w-4" aria-hidden="true" /> Add
    </Button>
  );
  const linking = !!linkRun.progress && ['running', 'waiting'].includes(linkRun.progress.state);
  const startLinking = () => {
    linkRun.start();
    toast({ title: `Linking ${unlinked.toLocaleString()} title${unlinked === 1 ? '' : 's'}`, description: 'You can keep using Media; it runs in the background.' });
  };
  // A side menu needs room beside the ⋯ menu; below that it's a plain group at the bottom.
  const toolsInline = !tabletUp;
  const tools = (
    <>
      <DropdownMenuItem className="min-h-[44px]" onSelect={() => setStatsOpen(true)}><BarChart3 className="h-4 w-4" /> Library stats</DropdownMenuItem>
      <DropdownMenuItem className="min-h-[44px]" onSelect={() => setMoveOpen(true)}><MoveRight className="h-4 w-4" /> Suggested category moves</DropdownMenuItem>
      <DropdownMenuItem className="min-h-[44px]" onSelect={() => setWrongOpen(true)}>
        <ImageOff className="h-4 w-4" /> Wrong covers{wrongCount.data != null ? ` · ${wrongCount.data.toLocaleString()}` : ''}
      </DropdownMenuItem>
      <DropdownMenuItem className="min-h-[44px]" onSelect={() => setCoversOpen(true)}><ImageDown className="h-4 w-4" /> Move covers to my storage</DropdownMenuItem>
      <DropdownMenuItem className="min-h-[44px]" onSelect={() => setRestoreOpen(true)}><ImagePlus className="h-4 w-4" /> Restore my old covers</DropdownMenuItem>
    </>
  );
  const menu = (where: 'desk' | 'phone') => (
    <DropdownMenu open={menuAt === where} onOpenChange={(o) => setMenuAt(o ? where : null)}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className="h-[44px] w-[44px] rounded-xl border-border-strong bg-secondary px-0" aria-label="More">
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      {/* Solid, not glass: over the posters, see-through text was hard to read. */}
      <DropdownMenuContent align="end" className="max-h-[80dvh] w-72 overflow-y-auto bg-popover">
        {/* Daily first; linking as one group; the once-in-a-while tools behind "Library tools". Reader import
            and New category live on the page (the toolbar button, the "+ Category" chip). */}
        <DropdownMenuItem className="min-h-[44px]" onSelect={() => setHistoryOpen(true)}><Clock className="h-4 w-4" /> History</DropdownMenuItem>
        <DropdownMenuItem className="min-h-[44px]" disabled={!bulk.data} onSelect={() => setConfirmUndo(true)}>
          {/* While it's being read: a neutral row, never the dead-end "nothing to undo". */}
          <Undo2 className="h-4 w-4" /> {bulk.data ? `Undo last bulk change (${bulk.data.rows})…` : bulk.isFetching ? 'Checking for a change to undo…' : 'No bulk change to undo'}
        </DropdownMenuItem>
        {ownSelected && (
          <DropdownMenuItem className="min-h-[44px]" onSelect={() => setCategoryEdit(ownSelected.id)}><Pencil className="h-4 w-4" /> Edit {ownSelected.name}</DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Linking</DropdownMenuLabel>
        {linkRun.queue.length > 0 && (
          <DropdownMenuItem className="min-h-[44px]" onSelect={() => setQueueOpen(true)}><Link2 className="h-4 w-4" /> Needs a pick · {linkRun.queue.length.toLocaleString()}</DropdownMenuItem>
        )}
        {linkRun.autoMatched.length > 0 && (
          <DropdownMenuItem className="min-h-[44px]" onSelect={() => setAutoOpen(true)}><Link2 className="h-4 w-4" /> Matched for you · {linkRun.autoMatched.length.toLocaleString()}</DropdownMenuItem>
        )}
        {linking && (
          <DropdownMenuItem className="min-h-[44px]" onSelect={() => linkRun.pause()}><Link2 className="h-4 w-4" /> Linking{linkRun.counts ? ` ${linkRun.counts.done.toLocaleString()}/${linkRun.counts.total.toLocaleString()}` : ''} · Pause</DropdownMenuItem>
        )}
        <DropdownMenuItem className="min-h-[44px]" disabled={!unlinked || linking} onSelect={startLinking}>
          <Link2 className="h-4 w-4" /> {unlinked ? `Link ${unlinked.toLocaleString()} unlinked title${unlinked === 1 ? '' : 's'}` : 'Every title is linked'}
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-[44px]" onSelect={() => setCheckOpen(true)}><Link2 className="h-4 w-4" /> Check my links{linkCheck.ready && !linkCheck.failed && linkCheck.suspects.size ? ` (${linkCheck.suspects.size.toLocaleString()})` : ''}</DropdownMenuItem>
        <DropdownMenuSeparator />
        {toolsInline ? (
          // Too narrow for a side menu (a phone): the same five tools as a group at the bottom.
          <>
            <DropdownMenuLabel className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Library tools</DropdownMenuLabel>
            {tools}
          </>
        ) : (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger className="min-h-[44px]"><Wrench className="h-4 w-4" /> Library tools</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-64 bg-popover">{tools}</DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <PageShell
      title="Media"
      // One search on Media: the title box (the header icon opens ⌘K, which can't find titles).
      hideSearch
      subtitle={loaded ? `${total.toLocaleString()} titles in your library` : status === 'loading' ? 'Loading your library…' : 'Library not loaded'}
      documentTitle="Media"
      actions={<>{searchBox}{importBtn(false)}{menu('desk')}{addBtn}</>}
      mobileActions={<div className="flex gap-2">{importBtn(true)}{menu('phone')}{addBtn}</div>}
      mobileToolbar={searchBox}
      contentClassName="pb-16"
    >
      <div className="flex flex-col gap-6 lg:gap-10">
        {status === 'offline-cached' && (
          <p role="status" className="text-xs text-muted-foreground">Offline · showing what was saved</p>
        )}
        {(status === 'error' || status === 'offline') && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
            <span>{wallLoadError(error, status !== 'offline')}</span>
            <Button type="button" variant="outline" className="h-[44px] border-destructive/50 text-destructive" onClick={() => void refetch()}>Retry</Button>
          </div>
        )}

        {!filter.query && (hero ? (
          <div ref={heroRef}>
            <WallHero item={hero.item} reason={hero.reason} busy={updatingIds.has(hero.item.id)} onStep={onStep} onSet={onSet} onOpen={onOpen} />
          </div>
        ) : !topDecided && (topMemo.hero || (!topMemo.row && strip.length > 0)) ? (
          // Its place, held while the wall loads and the links are judged (a probably-wrong link is never the hero).
          <div aria-hidden="true" style={topMemo.hero ? { height: topMemo.hero } : undefined}
            className={cn('loading-shimmer rounded-2xl lg:rounded-3xl', !topMemo.hero && 'h-[132px] lg:h-[330px]')} />
        ) : null)}

        {!filter.query && (topDecided && newRow.length > 0 ? (
          <div ref={rowRef}>
            <section aria-labelledby="new-for-you" className="flex flex-col gap-3">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <h2 id="new-for-you" className="text-lg font-bold text-foreground">New for you</h2>
                  <p className="text-xs text-muted-foreground lg:text-sm">New chapters and episodes this week, and shows that came back</p>
                </div>
              </div>
              <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0 [&::-webkit-scrollbar]:hidden">
                {newRow.map(({ item }) => (
                  <WallPoster key={item.id} item={item} size="row" busy={updatingIds.has(item.id)}
                    canLink={updateTruth(item).canLink} signal={wallSignal(item, ctx)}
                    onStep={onStep} onStart={onStart} onLink={onLink} onOpen={onOpen} onEdit={onEdit} onWatched={onWatched} />
                ))}
              </div>
            </section>
          </div>
        ) : !topDecided && topMemo.row ? (
          <div aria-hidden="true" style={{ height: topMemo.row }} className="loading-shimmer rounded-2xl" />
        ) : null)}

        <section aria-labelledby="your-library" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="mr-auto flex items-baseline gap-2">
              <h2 id="your-library" className="text-lg font-bold text-foreground">Your library</h2>
              {linking && (
                // A link run he started shows here, not only inside ⋯ (Pause in one tap).
                <button type="button" onClick={() => linkRun.pause()} aria-label="Linking in progress. Pause."
                  className="flex h-8 items-center gap-1.5 self-center rounded-full border border-border bg-secondary px-3 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Linking{linkRun.counts ? ` ${linkRun.counts.done.toLocaleString()}/${linkRun.counts.total.toLocaleString()}` : ''} · Pause
                </button>
              )}
              {loaded && (
                <p className="hidden text-xs text-muted-foreground sm:block">
                  {filter.query.trim()
                    ? `${exactHits.toLocaleString()} match${exactHits === 1 ? '' : 'es'} in your list`
                    : `${view.length.toLocaleString()} ${filter.status === 'all' ? 'titles' : WALL_STATUSES.find((s) => s.id === filter.status)!.label.toLowerCase()}`} · {WALL_SORTS.find((s) => s.id === filter.sort)!.label}
                </p>
              )}
            </div>
            <Select value={filter.status} onValueChange={(v) => set('status', v as WallStatus)}>
              <SelectTrigger aria-label="Status" className="h-10 w-auto gap-2 rounded-full border-border bg-secondary px-3 text-label"><SelectValue /></SelectTrigger>
              <SelectContent>
                {WALL_STATUSES.map((s) => (
                  <SelectItem key={s.id} value={s.id}>{s.label} {loaded && <span className="text-faint">{statusCount[s.id]}</span>}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={filter.sort} onValueChange={(v) => set('sort', v as WallSort)}>
              <SelectTrigger aria-label="Sort" className="h-10 w-auto gap-2 rounded-full border-border bg-secondary px-3 text-label"><SelectValue /></SelectTrigger>
              <SelectContent>
                {WALL_SORTS.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-wrap lg:px-0 [&::-webkit-scrollbar]:hidden">
            <div ref={chipRow} role="radiogroup" aria-label="Category" className="flex gap-2 lg:flex-wrap">
              {[{ name: 'all', label: 'All', count: total, own: false }, ...chips.map((c) => ({ name: c.name, label: c.name, count: c.count, own: ownNames.some((o) => o.toLowerCase() === c.name.toLowerCase()) }))].map((c) => {
                const on = filter.category.toLowerCase() === c.name.toLowerCase();
                return (
                  <button key={c.name} type="button" role="radio" aria-checked={on} onClick={() => set('category', c.name)}
                    className={cn(
                      'flex h-10 shrink-0 items-center gap-[7px] rounded-full border px-3.5 text-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      on ? 'border-primary/60 bg-primary/20 font-semibold text-foreground' : 'border-border bg-secondary font-medium text-muted-foreground hover:text-foreground',
                      c.own && loaded && c.count === 0 && !on && 'opacity-60 hover:opacity-100', // his empty category: dim, still reachable (Edit / Delete in ⋯)
                    )}>
                    {c.label}
                    {c.own && <span aria-label="your category" className="h-1.5 w-1.5 rounded-[3px] bg-accent-2" />}
                    {loaded && <span className="text-xs text-faint">{c.count.toLocaleString()}</span>}
                  </button>
                );
              })}
            </div>
            <button type="button" onClick={() => setCategoryEdit('new')}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-dashed border-border-strong px-3.5 text-label font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Category
            </button>
          </div>

          {!loaded ? (
            status !== 'loading' ? null :
            <div className="grid grid-cols-3 gap-x-3 gap-y-[18px] sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7" aria-busy="true" aria-label="Loading your library">
              {Array.from({ length: 14 }, (_, i) => <div key={i} className="loading-shimmer aspect-[2/3] rounded-[10px]" />)}
            </div>
          ) : view.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-12 text-center text-sm text-muted-foreground">
              {emptyWhy === 'library' && <p>Nothing here yet.</p>}
              {emptyWhy === 'query' && (search.others.length > 0
                ? <p>Nothing in this filter matches “{filter.query}”; it’s in your other lists below.</p>
                : search.close.length > 0
                  ? <p>Nothing matches “{filter.query}” exactly.</p>
                  : <>
                    <p>Nothing in your library matches “{filter.query}”.</p>
                    <Button type="button" variant="outline" className="h-[44px]" onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> Add “{filter.query}”</Button>
                  </>)}
              {emptyWhy === 'filter' && <>
                <p>No titles match this filter</p>
                <Button type="button" variant="outline" className="h-[44px]" onClick={() => setFilter((f) => ({ ...f, category: 'all', status: 'all' }))}>Show all</Button>
              </>}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-x-3 gap-y-[18px] sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
                {shownView.slice(0, shown).map((item: WallRow) => (
                  <WallPoster key={item.id} item={item} busy={updatingIds.has(item.id)}
                    canLink={updateTruth(item, { checking }).canLink} signal={wallSignal(item, ctx)}
                    onStep={onStep} onStart={onStart} onLink={onLink} onOpen={onOpen} onEdit={onEdit} onWatched={onWatched} />
                ))}
              </div>
              {shown < view.length && <div ref={sentinel} aria-hidden="true" className="h-px" />}
            </>
          )}

          {loaded && search.others.length > 0 && (
            <div className="flex flex-col gap-3 pt-2">
              <h3 className="text-sm font-semibold text-foreground">In your other lists <span className="font-normal text-faint">{search.others.length.toLocaleString()}</span></h3>
              <div className="grid grid-cols-3 gap-x-3 gap-y-[18px] sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
                {/* Compact, so Close matches below stay in reach on a phone. */}
                {search.others.slice(0, othersAll ? PAGE : OTHERS_SHOWN).map((item) => (
                  <WallPoster key={item.id} item={item} busy={updatingIds.has(item.id)}
                    canLink={updateTruth(item, { checking }).canLink} signal={wallSignal(item, ctx)}
                    onStep={onStep} onStart={onStart} onLink={onLink} onOpen={onOpen} onEdit={onEdit} onWatched={onWatched} />
                ))}
              </div>
              {!othersAll && search.others.length > OTHERS_SHOWN && (
                <Button type="button" variant="ghost" className="h-[44px] self-center" onClick={() => setOthersAll(true)}>Show {Math.min(search.others.length, PAGE) - OTHERS_SHOWN} more</Button>
              )}
            </div>
          )}
          {loaded && search.close.length > 0 && (
            <div className="flex flex-col gap-3 pt-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Close matches</h3>
                <p className="text-xs text-muted-foreground">Titles in your list spelled nearly like “{filter.query.trim()}”</p>
              </div>
              <div className="grid grid-cols-3 gap-x-3 gap-y-[18px] sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
                {(closeAll ? search.close : search.close.slice(0, CLOSE_SHOWN)).map((item) => (
                  <WallPoster key={item.id} item={item} busy={updatingIds.has(item.id)}
                    canLink={updateTruth(item, { checking }).canLink} signal={wallSignal(item, ctx)}
                    onStep={onStep} onStart={onStart} onLink={onLink} onOpen={onOpen} onEdit={onEdit} onWatched={onWatched} />
                ))}
              </div>
              {!closeAll && search.close.length > CLOSE_SHOWN && (
                <Button type="button" variant="ghost" className="h-[44px] self-center" onClick={() => setCloseAll(true)}>Show {search.close.length - CLOSE_SHOWN} more</Button>
              )}
              {exactHits === 0 && (
                <Button type="button" variant="outline" className="h-[44px] self-center" onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> Add “{filter.query.trim()}”</Button>
              )}
            </div>
          )}
        </section>
      </div>

      <AlertDialog open={confirmUndo && !!prompt} onOpenChange={setConfirmUndo}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{prompt?.title}</AlertDialogTitle>
            <AlertDialogDescription className={cn(prompt?.older && 'text-warning')}>{prompt?.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirmUndo(false); void undoLastBulk(); }}>{prompt?.older ? 'Undo this older change' : 'Undo'}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <TitleSheet item={openItem} checking={checking} busy={openItem ? updatingIds.has(openItem.id) : false}
        onClose={() => setOpenId(null)} onStep={onStep} onSet={onSet} onLink={onLink} />
      <AddSheet open={addOpen || !!linkItem} category={filter.category} linkItem={linkItem} library={items}
        onClose={() => { setAddOpen(false); setLinkItem(null); }}
        onOpenTitle={(id) => { setAddOpen(false); setLinkItem(null); setOpenId(id); }}
        onAdded={(id) => setEditPos({ id, afterAdd: true })} />
      {editItem && editMode && (
        <PositionEditor title={editItem.title} mode={editMode} at={editItem} afterAdd={editPos?.afterAdd} latest={latestOf(editItem, null)}
          onSave={(patch) => onSet(editItem, patch)} onClose={() => setEditPos(null)} />
      )}
      <ImportSheet open={importOpen} onClose={() => setImportOpen(false)} />
      {moveOpen && <MoveSheet library={items} onClose={() => setMoveOpen(false)} />}
      {coversOpen && <CoverMoveSheet library={items as never} onClose={() => setCoversOpen(false)} />}
      {restoreOpen && <CoverRestoreSheet onClose={() => setRestoreOpen(false)} />}
      {wrongOpen && (
        <Suspense fallback={null}>
          {/* "Change cover" on a row opens that title; its ⋯ has Change cover…. */}
          <WrongCovers open={wrongOpen} onOpenChange={(o) => { setWrongOpen(o); if (!o) void queryClient.invalidateQueries({ queryKey: ['mediaWrongCovers'] }); }} phone={!tabletUp}
            onChangeCover={(id) => { setWrongOpen(false); setOpenId(id); }} />
        </Suspense>
      )}
      {historyOpen && (
        <Dialog open onOpenChange={(o) => { if (!o) setHistoryOpen(false); }}>
          <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-2xl">
            <DialogTitle className="pr-12 text-xl font-bold text-foreground">History</DialogTitle>
            <DialogDescription>What you logged, newest first. Tap a row to open the title.</DialogDescription>
            <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
              <Suspense fallback={<div className="loading-shimmer h-40 rounded-xl" />}>
                <HistoryView onOpen={(id) => { setHistoryOpen(false); setOpenId(id); }} />
              </Suspense>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {statsOpen && (
        <Suspense fallback={null}>
          <LibraryStatsDialog open={statsOpen} onOpenChange={setStatsOpen} metaMap={NO_META} onOpenItem={(id) => { setStatsOpen(false); setOpenId(id); }} />
        </Suspense>
      )}
      {categoryEdit != null && (
        <CategorySheet editing={categoryEdit === 'new' ? null : categories.find((c) => c.id === categoryEdit) ?? null}
          ownNames={ownNames} library={items} onClose={() => setCategoryEdit(null)}
          onRenamed={(from, to) => setFilter((f) => followCategory(f, from, to))}
          onDeleted={(name) => setFilter((f) => followCategory(f, name, null))} />
      )}
      {checkOpen && (
        <CheckLinksSheet open={checkOpen} onOpenChange={setCheckOpen} rows={items} sourceMeta={linkCheck.meta} judge={linkSuspect}
          state={!linkCheck.ready ? 'loading' : linkCheck.failed ? 'failed' : 'ready'} onRetry={() => { void linkCheck.retry(); }}
          isKept={linkCheck.isKept} onKeep={linkCheck.keep}
          onFindRight={(row) => { setCheckOpen(false); onLink(row); }}
          onUnlink={(row) => setUnlinkRow(row)} />
      )}
      <AlertDialog open={!!unlinkRow} onOpenChange={(o) => { if (!o) setUnlinkRow(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{(() => { const n = unlinkRow?.source ? linkCheck.meta.get(`${unlinkRow.source}:${unlinkRow.source_id}`)?.title : null; return n ? `Remove the link to ${n}?` : 'Remove this link?'; })()}</AlertDialogTitle>
            <AlertDialogDescription>
              {unlinkRow?.title} stays as you named it, with your progress and cover. It stops updating, and the latest and “new” count from the linked work are cleared. You can undo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              const row = unlinkRow!;
              setUnlinkRow(null);
              void unlinkEntry(row.id).then((res) => {
                for (const k of [WALL_KEY[0], 'dashboardMediaDoor']) void queryClient.invalidateQueries({ queryKey: [k] });
                if (res.ok === false) { toast({ title: 'Couldn’t remove the link', description: 'Nothing changed. Try again.', variant: 'destructive' }); return; }
                toast({ title: 'Link removed', description: `${row.title} stays as it is and no longer updates.`,
                  action: <ToastAction altText="Undo" onClick={() => { void res.undo().then((ok) => { void queryClient.invalidateQueries({ queryKey: [WALL_KEY[0]] }); if (!ok) toast({ title: 'Couldn’t undo', variant: 'destructive' }); }); }}>Undo</ToastAction> });
              });
            }}>Remove link</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {autoOpen && (
        <Suspense fallback={null}><AutoMatched open={autoOpen} onOpenChange={setAutoOpen} run={linkRun} phone={!tabletUp} /></Suspense>
      )}
      {queueOpen && (
        <Suspense fallback={null}><LinkQueue open={queueOpen} onOpenChange={setQueueOpen} run={linkRun} phone={!tabletUp} picks={linkPicks} onPicks={setLinkPicks} /></Suspense>
      )}
    </PageShell>
  );
}
