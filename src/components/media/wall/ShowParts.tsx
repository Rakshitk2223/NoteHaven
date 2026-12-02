// A show's watch order (Figma 33:2 / 41:16; start of a show 52:2 / 52:274),
// shown in the title sheet when the source knows the show's parts (migration 32).
//
//   · His place is the part his title is LINKED to (lib/show-parts).
//   · +1 moves his episode (casProgressWrite). At a part's end, "Start <next>"
//     moves the link and his position in ONE write (casPartMove), with Undo.
//   · A part before him or a film / special: Watched / Skipped / Clear
//     (casPartWrite). A part after him: "Watch this next" (the same move).
//   · "+ Add season" when he's past what the source lists (never blocked).
//   · "Use this poster on the wall" = his cover pick (copy-first, pinned).
//   · "You're on Season N, point this entry at it?" once per title when his
//     season doesn't match the part he's linked to (no automatic relink).
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Circle, ImageIcon, Loader2, Minus, Play, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PositionEditor } from './PositionEditor';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/components/ui/use-toast';
import { cn } from '@/lib/utils';
import { CoverArt } from '@/components/media/CoverArt';
import type { MediaItem } from '@/components/media/types';
import {
  aheadSummary, cursorIndex, episodeLine, linkedIndex, nextPart, partOwnName, partViews, partsSummary, pastListedSeasons,
  type Cursor, type PartView, type ShowPart,
} from '@/lib/show-parts';
import {
  casPartMove, casPartWrite, planPartMove, PartConflictError, ProgressConflictError,
  type PartMoveState,
} from '@/lib/media-progress-write';
import type { ProgressPosition } from '@/lib/media-progress';
import { WALL_KEY } from '@/hooks/media/useWallLibrary';
import type { ShowItem } from '@/hooks/media/useShowParts';
import { isPlanTo } from './wall-view';

const ASKED_KEY = 'notehaven.mediaRelinkAsked:v1';
const asked = (id: number): boolean => { try { return (JSON.parse(localStorage.getItem(ASKED_KEY) ?? '[]') as number[]).includes(id); } catch { return false; } };
const markAsked = (id: number) => { try { const s = new Set(JSON.parse(localStorage.getItem(ASKED_KEY) ?? '[]') as number[]); s.add(id); localStorage.setItem(ASKED_KEY, JSON.stringify([...s])); } catch { /* ignore */ } };

interface ShowPartsProps {
  item: ShowItem;
  parts: ShowPart[];
  complete: boolean;
  busy: boolean;
  onStep: (item: MediaItem, delta: 1 | -1) => void;
  onSet: (item: MediaItem, patch: Partial<ProgressPosition>) => void;
  onUsePoster: (url: string) => void;
  /** The selected part (top poster / "Showing …"). */
  selected: string | null;
  onSelect: (key: string) => void;
  /** The rest of the parts couldn't be loaded: say so, with Retry (no endless "loading"). */
  walkFailed?: boolean;
  /** A parts request is queued or running for it (the only time "More parts loading" spins). */
  walking?: boolean;
  onRetryWalk?: () => void;
}

export function ShowParts({ item, parts, complete, busy, onStep, onSet, onUsePoster, selected, onSelect, walkFailed, walking, onRetryWalk }: ShowPartsProps) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [working, setWorking] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const cursor: Cursor = useMemo(() => ({
    current_season: item.current_season ?? null,
    current_episode: item.current_episode ?? null,
    linkedKey: item.source === 'anilist' && item.source_id ? `anilist:${item.source_id}` : null,
  }), [item.current_season, item.current_episode, item.source, item.source_id]);
  const views = useMemo(() => partViews(parts, cursor, item.part_progress), [parts, cursor, item.part_progress]);
  const at = cursorIndex(views, cursor);
  const mine = at >= 0 ? views[at] : null;
  const next = nextPart(views, cursor);
  const ep = item.current_episode ?? 0;
  const atEnd = !!mine && mine.episodes != null && ep >= mine.episodes;
  // His season is more than the source lists; or it can't be placed on one part (the cours-split cases).
  const ahead = pastListedSeasons(views, cursor);
  const ambiguous = at < 0;
  // Counted only from the COMPLETE part list, so it never changes under him ("5 seasons and an OVA" →
  // "6 seasons and 3 OVAs" as the walk fills in): until then no summary; the Watch order list
  // says once that more parts are loading (or couldn't load, with Retry).
  const summary = !complete && (walking || walkFailed) ? null
    : ep <= 0 || (mine && mine.season === 1 && ep < (mine.episodes ?? Infinity)) ? aheadSummary(views, cursor) ?? partsSummary(views) : partsSummary(views);
  const sel = views.find((v) => v.key === selected) ?? mine;
  // "Season 2", not "Season 2 · <Show> 2": a part's name only when it says something of its own.
  const showNames = [item.title, views[0]?.title ?? ''];
  const ownName = (v: PartView) => partOwnName(v.title, showNames);

  // He's shown on his own season's part, but the entry still points at another: offer once to point it there.
  const li = linkedIndex(views, cursor);
  const linkedView = li >= 0 ? views[li] : null;
  // Only for REAL progress (a season and an episode he logged) that contradicts the linked part: never for a
  // not-started entry, never with a blank number, never to re-point a correct link.
  const realProgress = (item.current_season ?? 0) >= 1 && (item.current_episode ?? 0) >= 1;
  const offerRelink = realProgress && !!mine && !!linkedView && li !== at && mine.source === 'anilist' && !asked(item.id);

  const refresh = () => { void qc.invalidateQueries({ queryKey: WALL_KEY }); void qc.invalidateQueries({ queryKey: ['mediaHistory'] }); };

  const stateOf = (): PartMoveState => ({
    source_id: item.source_id!, current_season: item.current_season ?? null, current_episode: item.current_episode ?? null,
    part_progress: item.part_progress ?? null, last_known_latest_season: item.last_known_latest_season ?? null,
    last_known_latest_episode: item.last_known_latest_episode ?? null, last_known_latest_chapter: item.last_known_latest_chapter ?? null,
    linked_at: item.linked_at ?? null,
  });

  /** Move the link and his position to `to`, in one write; the part he's leaving is recorded finished when he finished it. */
  const moveTo = async (to: PartView, episode: number, season = (to.season ?? item.current_season ?? 1)) => {
    if (to.source !== 'anilist' || !item.source_id) return;
    setWorking(to.key);
    const before = stateOf();
    const finished = mine && atEnd && mine.key !== to.key ? { key: mine.key, episodes: mine.episodes } : null;
    const after = planPartMove(before, { source_id: to.source_id, season, episode }, finished, new Date().toISOString());
    try {
      await casPartMove(item, before, after, { partKey: to.key });
      refresh();
      // The new part's first look (its latest, its details) right away.
      void import('@/lib/media-update').then((m) => m.getUpdater().checkSoon([item.id])).catch(() => undefined);
      toast({
        title: `${to.label} · E${episode}`, description: item.title,
        action: <ToastAction altText="Undo" onClick={() => { void casPartMove(item, after, before, { kind: 'undo', partKey: mine?.key ?? to.key }).then(refresh).catch(() => toast({ title: 'Couldn’t undo', description: 'It changed since.', variant: 'destructive' })); }}>Undo</ToastAction>,
      });
    } catch (e) {
      toast({ title: e instanceof ProgressConflictError ? 'Changed on another device' : 'Couldn’t move on', description: e instanceof Error ? e.message : 'Error', variant: 'destructive' });
      refresh();
    } finally {
      setWorking(null);
    }
  };

  const setPart = async (v: PartView, to: number | null) => {
    setWorking(v.key);
    try {
      const seen = item.part_progress && Object.prototype.hasOwnProperty.call(item.part_progress, v.key) ? item.part_progress[v.key] : undefined;
      const out = await casPartWrite(item, v.key, to, seen);
      refresh();
      if (out.wrote) {
        toast({
          title: to == null ? `${v.label}: back to automatic` : to === 0 ? `${v.label}: skipped` : `${v.label}: watched`,
          description: item.title,
          action: <ToastAction altText="Undo" onClick={() => { void casPartWrite(item, v.key, out.from, out.to ?? undefined, { kind: 'undo' }).then(refresh).catch(() => undefined); }}>Undo</ToastAction>,
        });
      }
    } catch (e) {
      toast({ title: e instanceof PartConflictError ? 'Changed on another device' : 'Couldn’t save', description: e instanceof Error ? e.message : 'Error', variant: 'destructive' });
      refresh();
    } finally {
      setWorking(null);
    }
  };

  const stepBtn = 'grid h-14 shrink-0 place-items-center rounded-2xl border px-4 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

  return (
    <div className="flex flex-col gap-4">
      {sel && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="text-sm font-semibold text-accent-2">Showing {sel.label}{ownName(sel) ? ` · ${ownName(sel)}` : ''}</p>
          {sel.cover && sel.cover !== item.cover_image && (
            <button type="button" onClick={() => onUsePoster(sel.cover!)} className="flex items-center gap-1.5 text-sm font-semibold text-primary">
              <ImageIcon className="h-4 w-4" aria-hidden="true" /> Use this poster on the wall
            </button>
          )}
        </div>
      )}

      {offerRelink && (
        <div className="flex flex-col gap-2 rounded-xl border border-accent-2/40 bg-accent-2/10 p-3 text-sm">
          <p className="text-foreground">You’re on Season {item.current_season}. This entry still points at {linkedView!.label} ({linkedView!.title}). Point it at {mine!.title}?</p>
          <div className="flex gap-2">
            <Button type="button" size="sm" className="h-10" disabled={!!working} onClick={() => { markAsked(item.id); void moveTo(mine!, ep, item.current_season ?? 1); }}>Point it there</Button>
            <Button type="button" size="sm" variant="ghost" className="h-10" onClick={() => { markAsked(item.id); refresh(); }}>Leave it</Button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <h3 className="text-xl font-bold text-foreground">
          {/* Never more than his data says: a season with no episode reads "Season 6" (Plan-to: "· not started"). */}
          {(() => {
            const head = mine ? mine.label : `Season ${item.current_season ?? 1}`;
            if (ep > 0) return `${head} · ${episodeLine(mine, ep)}`;
            return isPlanTo(item.status) ? `${head} · not started` : head;
          })()}
        </h3>
        {summary && <p className="text-sm text-muted-foreground">{summary}</p>}
        {ahead && <p className="text-sm text-muted-foreground">The source doesn’t list this season yet. You added it, so nothing is blocked.</p>}
        {ambiguous && views.length > 0 && <p className="text-sm font-medium text-foreground">Pick the part you’re on</p>}
      </div>

      <div className="flex gap-2">
        <button type="button" disabled={busy || ep <= 0} onClick={() => onStep(item, -1)} aria-label="One less" className={cn(stepBtn, 'w-14 border-border-strong bg-secondary text-muted-foreground')}>
          <Minus className="h-5 w-5" />
        </button>
        {/* Tap the position to pick the part and type the episode. */}
        <button type="button" onClick={() => setEditing(true)} aria-label="Type where you are"
          className={cn(stepBtn, 'border-border-strong bg-secondary text-foreground underline decoration-border-strong decoration-dotted underline-offset-4 hover:decoration-foreground')}>
          {mine && mine.kind !== 'season' ? mine.label : `S${item.current_season ?? 1}`}{ep > 0 ? ` · E${ep}` : isPlanTo(item.status) ? ' · not started' : ''}
        </button>
        {atEnd && next ? (
          <Button type="button" variant="gradient" className="h-14 flex-1 rounded-2xl text-base" disabled={busy || !!working} onClick={() => void moveTo(next, 1)}>
            {working === next.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Play className="h-4 w-4" aria-hidden="true" /> Start {next.label}</>}
          </Button>
        ) : (
          <Button type="button" variant="gradient" className="h-14 flex-1 rounded-2xl text-base" disabled={busy} onClick={() => onStep(item, 1)}>
            +1 · Episode {ep + 1}
          </Button>
        )}
      </div>

      <section aria-label="Watch order" className="flex flex-col gap-2">
        <p className="text-base font-bold text-foreground">Watch order <span className="text-xs font-normal text-muted-foreground">{complete || !walking ? `${views.length} part${views.length === 1 ? '' : 's'}` : `${views.length}+ parts`}</span></p>
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {views.map((v, i) => {
            const isMine = i === at;
            const isSel = sel?.key === v.key;
            return (
              <li key={v.key} className={cn(isMine && 'bg-primary/10 ring-1 ring-inset ring-primary/60', isSel && !isMine && 'bg-secondary')}>
                <button type="button" onClick={() => onSelect(v.key)} aria-pressed={isSel}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  <span className="relative h-12 w-8 shrink-0 overflow-hidden rounded bg-secondary">
                    <CoverArt src={v.cover} title={v.title} initials={1} letterClassName="text-xs" lazy />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm"><b className="text-foreground">{v.label}</b>{ownName(v) && <span className="text-muted-foreground"> · {ownName(v)}</span>}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[v.kind === 'movie' ? 'Film' : v.episodes != null ? `${v.episodes} episode${v.episodes === 1 ? '' : 's'}` : null, v.year].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <PartBadge v={v} mine={isMine} />
                </button>
                {isSel && !isMine && (
                  <div className="flex flex-wrap gap-2 px-3 pb-3 pl-14">
                    {ambiguous && v.source === 'anilist' && v.state !== 'upcoming' ? (
                      <Button type="button" size="sm" className="h-10" disabled={!!working} onClick={() => void moveTo(v, ep, item.current_season ?? 1)}>
                        {working === v.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Check className="h-4 w-4" /> I’m on this one</>}
                      </Button>
                    ) : i > at && at >= 0 && v.state !== 'upcoming' && v.source === 'anilist' ? (
                      <Button type="button" size="sm" className="h-10" disabled={!!working} onClick={() => void moveTo(v, 1)}>
                        {working === v.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Play className="h-4 w-4" /> Watch this next</>}
                      </Button>
                    ) : (
                      <>
                        <Button type="button" size="sm" variant="outline" className="h-10" disabled={!!working || v.episodes == null} onClick={() => void setPart(v, v.episodes)}><Check className="h-4 w-4" /> Watched</Button>
                        <Button type="button" size="sm" variant="outline" className="h-10" disabled={!!working} onClick={() => void setPart(v, 0)}>Skipped</Button>
                        {v.stored && <Button type="button" size="sm" variant="ghost" className="h-10" disabled={!!working} onClick={() => void setPart(v, null)}>Automatic</Button>}
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
          {!complete && (walkFailed ? (
            <li role="alert" className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs text-muted-foreground">
              <span>Couldn’t load the rest of the parts.</span>
              <Button type="button" size="sm" variant="outline" className="h-10" onClick={onRetryWalk}>Retry</Button>
            </li>
          ) : walking ? (
            <li className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> More parts loading</li>
          ) : onRetryWalk ? (
            // The walk ended without the whole list and nothing is asking: what it found stands, more on tap.
            <li className="px-3 py-1">
              <Button type="button" variant="ghost" size="sm" className="h-10 px-0 text-xs text-muted-foreground hover:text-foreground" onClick={onRetryWalk}>Check for more parts</Button>
            </li>
          ) : null)}
        </ul>
        {(ahead || (atEnd && !next)) && (
          <button type="button" disabled={busy} onClick={() => onSet(item, { current_season: (item.current_season ?? 1) + 1, current_episode: 0 })}
            className="flex items-center gap-2 rounded-xl border border-dashed border-border-strong px-4 py-3 text-left text-sm disabled:opacity-60">
            <Plus className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <span className="font-semibold text-foreground">Add season</span>
            <span className="text-xs text-muted-foreground">for a season the source doesn’t list yet</span>
          </button>
        )}
      </section>
      {editing && (
        <PositionEditor title={item.title} mode="episode" at={item}
          parts={views.filter((v) => v.kind === 'season' && v.season != null).map((v) => ({ key: v.key, label: ownName(v) ? `${v.label} · ${ownName(v)}` : v.label, season: v.season!, episodes: v.episodes ?? null }))}
          partKey={mine?.kind === 'season' ? mine.key : null}
          onSave={(patch, part) => {
            const to = part ? views.find((v) => v.key === part.key) : null;
            // A different AniList part than the one linked: move the link with his position (one write, Undo).
            if (to && to.source === 'anilist' && item.source === 'anilist' && cursor.linkedKey !== to.key) void moveTo(to, patch.current_episode ?? 0, to.season ?? 1);
            else onSet(item, patch);
          }}
          onClose={() => setEditing(false)} />
      )}
    </div>
  );
}

function PartBadge({ v, mine }: { v: PartView; mine: boolean }) {
  if (mine || v.state === 'current') {
    const pct = v.episodes ? Math.min(100, Math.round((v.watched / v.episodes) * 100)) : null;
    return (
      <span className="flex w-20 shrink-0 flex-col items-end gap-1">
        <span className="text-xs font-bold text-foreground">{v.episodes != null && v.watched <= v.episodes ? `${v.watched} of ${v.episodes}` : `Ep ${v.watched}`}</span>
        {pct != null && <span className="h-1 w-full overflow-hidden rounded-full bg-foreground/15"><span className="block h-full bg-gradient-brand" style={{ width: `${pct}%` }} /></span>}
      </span>
    );
  }
  if (v.state === 'done') return <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-success"><Check className="h-4 w-4" aria-hidden="true" /> Finished</span>;
  if (v.state === 'skipped') return <span className="shrink-0 text-xs font-semibold text-muted-foreground">Skipped</span>;
  if (v.state === 'unmarked') return <span className="shrink-0 text-xs text-muted-foreground">Not watched yet</span>;
  if (v.state === 'upcoming') return <span className="shrink-0 text-xs font-semibold text-muted-foreground">Not yet</span>;
  return <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground"><Circle className="h-3.5 w-3.5" aria-hidden="true" /> Available</span>;
}
