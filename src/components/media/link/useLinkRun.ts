// "Link your library" run state for the UI: the resolver engine (loaded lazily,
// it pulls in the edge search), its live progress, and the counts the More row,
// the pill and the "Needs a pick" chip show.
//
// It survives a tab close: the intent ("running" / "paused") is kept on this
// device, and the resolver resumes from the proposals it already saved. It
// follows his eyes: a tab hidden for a while lets go (lib/media-resolve), and
// any visible tab with the intent "running" picks the run up.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { runUpdatePass } from '../update-pass';
import type { ResolverProgress } from '@/lib/media-resolve';
import { type LinkRow, type LinkState, buildLinkView, loadLinkState, unlinkedCount, type QueueItem } from './link-data';

type ResolveModule = typeof import('@/lib/media-resolve');
type Intent = 'running' | 'paused' | null;

const INTENT_KEY = 'mediaLinkRun:v1';
const readIntent = (): Intent => {
  try { const v = localStorage.getItem(INTENT_KEY); return v === 'running' || v === 'paused' ? v : null; } catch { return null; }
};
const writeIntent = (v: Intent) => {
  try { if (v) localStorage.setItem(INTENT_KEY, v); else localStorage.removeItem(INTENT_KEY); } catch { /* per-device only */ }
};

export interface LinkRun {
  ready: boolean;
  progress: ResolverProgress | null;
  intent: Intent;
  unlinked: number;
  /** done / total for the pill. */
  counts: { done: number; total: number } | null;
  queue: QueueItem[];
  /** Proposals the resolver auto-matched (band 'auto'), undecided and current: U3-4's list. */
  autoMatched: QueueItem[];
  /** Rows whose best candidate is the same work as another of his rows, or one already linked. */
  duplicateIds: Set<number>;
  /** Works already linked to one of his titles (source:source_id → that title). */
  takenWorks: Map<string, { id: number; title: string }>;
  /** Linked titles by "type::normalised name": spots the same work linked under another source. */
  linkedNames: Map<string, { id: number; title: string }>;
  start: () => void;
  /** "Link here": run in this tab now; any other tab stops. */
  takeOver: () => void;
  pause: () => void;
  resume: () => void;
  cancel: () => void;
  /** Re-read rows + proposals (after a decision or an apply). */
  refresh: () => Promise<void>;
}

const ACTIVE = new Set(['running', 'waiting', 'paused']);
/** A proposals read this recent is reused when the menu reopens. */
const STATE_FRESH_MS = 2 * 60_000;

/**
 * `opts.rows`: his rows from the caller's own list (the wall's), so only the
 * proposals are read. `opts.load`: read the proposals now (the ⋯ menu, the
 * queue or the auto list is open). Proposals carry every candidate (~450 KB),
 * so the wall reads them on demand, never on open; a live run always reads them.
 */
export function useLinkRun(enabled: boolean, opts: { rows?: LinkRow[]; load?: boolean } = {}): LinkRun {
  const [mod, setMod] = useState<ResolveModule | null>(null);
  const [progress, setProgress] = useState<ResolverProgress | null>(null);
  const [loaded, setState] = useState<LinkState | null>(null);
  const givenRows = opts.rows;
  const state = useMemo<LinkState | null>(() => (givenRows ? (loaded ? { rows: givenRows, proposals: loaded.proposals } : null) : loaded), [givenRows, loaded]);
  const running = !!progress && ACTIVE.has(progress.state);
  const want = enabled && ((opts.load ?? true) || running);
  const wantRef = useRef(want);
  wantRef.current = want;
  const proposalsOnly = !!givenRows;
  const inflight = useRef<Promise<void> | null>(null);
  const loadedAt = useRef(0);
  const [intent, setIntentState] = useState<Intent>(readIntent);
  const lastDone = useRef(-1);
  const lastState = useRef<string | null>(null);
  const queryClient = useQueryClient();

  const setIntent = useCallback((v: Intent) => { writeIntent(v); setIntentState(v); }, []);
  // One read at a time: a second ask while one is in flight shares it (the
  // subscription's first tick used to read everything a second time on open).
  const refresh = useCallback(async () => {
    if (inflight.current) return inflight.current;
    const p = (async () => {
      try { setState(await loadLinkState({ proposalsOnly })); loadedAt.current = Date.now(); } catch (e) { console.error('Link state load failed:', e); }
    })().finally(() => { inflight.current = null; });
    inflight.current = p;
    return p;
  }, [proposalsOnly]);
  // Background re-reads (proposals landing, another tab's run) only once they're wanted.
  const refreshIfWanted = useCallback(() => (wantRef.current ? refresh() : Promise.resolve()), [refresh]);

  // Load the engine once the feature is live (migration 29).
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void import('@/lib/media-resolve').then((m) => { if (!cancelled) setMod(m); });
    return () => { cancelled = true; };
  }, [enabled]);
  // The state: when first wanted, and again when wanted after a while (the ⋯ menu reopened).
  useEffect(() => {
    if (want && (!loaded || Date.now() - loadedAt.current > STATE_FRESH_MS)) void refresh();
  }, [want]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live progress; re-read the counts as proposals land (not every tick) and when a run stops.
  useEffect(() => {
    if (!mod) return;
    const r = mod.getResolver();
    setProgress(r.getProgress());
    return r.subscribe((p) => {
      setProgress(p);
      const moved = p.state !== lastState.current;
      lastState.current = p.state;
      if (p.done - lastDone.current >= 10 || (moved && !ACTIVE.has(p.state))) { lastDone.current = p.done; void refreshIfWanted(); }
      if (moved && (p.state === 'done' || p.state === 'cancelled')) {
        setIntent(null);
        // Linking let go of the sources: give what he approved meanwhile its details.
        void runUpdatePass(queryClient, { wait: true });
      }
    });
  }, [mod, refreshIfWanted, setIntent, queryClient]);

  // Resume after a tab close (not when he'd paused it).
  const resumed = useRef(false);
  useEffect(() => {
    if (!mod || resumed.current) return;
    resumed.current = true;
    if (intent === 'running' && !ACTIVE.has(mod.getResolver().getProgress().state)) void mod.getResolver().start();
  }, [mod, intent]);

  // Pick the run up in whichever tab he's looking at: on becoming visible, and every
  // few seconds while another tab holds it (it lets go 15 s after being hidden).
  useEffect(() => {
    if (!mod || intent !== 'running') return;
    const r = mod.getResolver();
    const take = () => {
      if (document.visibilityState === 'visible' && !r.isRunning()) void r.start();
    };
    document.addEventListener('visibilitychange', take);
    // While another tab runs it, re-read the counts every 30 s so the pill still moves here.
    let ticks = 0;
    const t = window.setInterval(() => {
      if (!r.getProgress().runningElsewhere) return;
      take();
      if (++ticks % 6 === 0) void refreshIfWanted();
    }, 5000);
    return () => { document.removeEventListener('visibilitychange', take); window.clearInterval(t); };
  }, [mod, intent, refreshIfWanted]);

  // Every start he taps takes over: he never has to find the tab that has it.
  const start = useCallback(() => { if (!mod) return; setIntent('running'); void mod.getResolver().start({ takeOver: true }); }, [mod, setIntent]);
  const takeOver = start;
  const pause = useCallback(() => { if (!mod) return; setIntent('paused'); mod.getResolver().pause(); }, [mod, setIntent]);
  const resume = useCallback(() => {
    if (!mod) return;
    setIntent('running');
    const r = mod.getResolver();
    // Paused in this tab → resume; paused before a reload (engine idle) → start picks up where it stopped.
    if (r.getProgress().state === 'paused') r.resume(); else void r.start({ takeOver: true });
  }, [mod, setIntent]);
  const cancel = useCallback(() => { if (!mod) return; setIntent(null); mod.getResolver().cancel(); }, [mod, setIntent]);

  // One view for the pill, the chips, the queue and the auto list (duplicates never auto-link).
  // Built only while wanted (the menu or a link sheet open, a run live), once per change of his
  // rows or the proposals: with the wall's list, a +1 changes the rows, and rebuilding this
  // (every proposal's candidates against every title) on each tap made taps slow.
  const view = useMemo(() => (want && mod && state ? buildLinkView(state, mod.isCurrent, mod.findDuplicates) : null), [want, mod, state]);
  const tally = useMemo(() => (want && mod && state ? mod.tally(state.rows, state.proposals) : null), [want, mod, state]);
  // "812/1,259" even when no run is live in this tab (paused before a reload, say).
  const counts = progress && ACTIVE.has(progress.state) ? { done: progress.done, total: progress.total } : tally;

  return {
    ready: !!mod && !!state,
    progress,
    intent,
    // From his rows alone: the wall knows it before (or without) reading any proposal.
    unlinked: givenRows ? unlinkedCount({ rows: givenRows, proposals: [] }) : state ? unlinkedCount(state) : 0,
    counts,
    queue: view?.queue ?? [],
    autoMatched: view?.autoMatched ?? [],
    duplicateIds: view?.duplicateIds ?? new Set(),
    takenWorks: view?.takenWorks ?? new Map(),
    linkedNames: view?.linkedNames ?? new Map(),
    start, takeOver, pause, resume, cancel, refresh,
  };
}
