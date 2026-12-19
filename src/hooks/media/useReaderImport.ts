// The weekly reader import, headless (the sheet's JSX sits on top, later).
//
//   start(file) → parsing → [rules: the FIRST import only, pre-filled] → ready(summary)
//   → (new titles are matched to a source in the background) → apply() → done → undo()
//
// No step waits on a shelf: every shelf has a default (ruleOf), and a shelf seen
// for the first time is just counted on the summary ("N new shelves").
//
// Everything the summary says comes from lib/tachimanga/weekly (pure). Answers
// inside an expanded line (pick / not this one / skip / set back) re-plan on
// the spot; tie answers are remembered only once he applies.
//
// PRIVACY (CLAUDE.md #19): reader titles and shelf names live in this hook's
// memory and in localStorage rules; nothing is logged, toasted or sent.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { holdReload } from '@/lib/app-update';
import type { UndoOutcome } from '@/lib/media-bulk';
import type { Candidate } from '@/lib/media-sources';
import { parseReaderBackup } from '@/lib/tachimanga/parse';
import type { PlanImportMapRow, PlanTrackerRow, ReaderParseStage, ReaderTitle } from '@/lib/tachimanga/types';
import {
  planWeekly, ruleOf, shelvesToAsk, summarizeWeekly, NO_SHELF,
  type NewMatch, type ShelfRule, type ShelfRules, type ShelfToAsk, type TieMemory, type WeeklyPlan, type WeeklySummary,
} from '@/lib/tachimanga/weekly';
import { loadImportMap, loadTrackerRows, readShelfRules, readTieMemory, rememberTies, saveShelfRules } from '@/components/media/import/import-inputs';
import { applyWeekly, undoWeekly, type WeeklyOutcome } from '@/components/media/import/weekly-apply';
import { matchNewTitles, type FullMatch } from '@/components/media/import/match-new';

/** Every query an import can change. */
const TOUCHED = ['mediaItems', 'mediaRails', 'groupCounts', 'mediaTitleIndex', 'mediaHistory', 'mediaBulkLatest', 'mediaWall'];

export type ReaderImportPhase =
  | { kind: 'idle' }
  | { kind: 'parsing'; stage: ReaderParseStage | null }
  | { kind: 'error'; message: string }
  /** Every shelf with its rule pre-filled; confirmRules() saves. `all` = he opened "Shelf rules" himself. */
  | { kind: 'rules'; shelves: ShelfToAsk[]; draft: ShelfRules; all: boolean }
  | { kind: 'planning' }
  | { kind: 'ready'; summary: WeeklySummary; extra: ReadyExtra }
  | { kind: 'applying'; summary: WeeklySummary; extra: ReadyExtra }
  /** Apply refused before writing anything. */
  | { kind: 'blocked'; summary: WeeklySummary; extra: ReadyExtra; reason: 'journal-unreachable' | 'needs-confirm' }
  | { kind: 'done'; summary: WeeklySummary; outcome: WeeklyOutcome; undone?: UndoOutcome; undoError?: string };

export interface ReadyExtra {
  /** Shelves in this backup he has never set (synced by their default). */
  newShelves: number;
  /** New titles still being matched to a source: done of total, null when not running. */
  matching: { done: number; total: number } | null;
}

/** Every shelf, each with the rule in force (his, else the default). */
function rulesDraft(titles: readonly ReaderTitle[]): { shelves: ShelfToAsk[]; draft: ShelfRules } {
  const rules = readShelfRules();
  const shelves = shelvesToAsk(titles, {});
  return { shelves, draft: Object.fromEntries(shelves.map((sh) => [sh.key, ruleOf(sh.key, rules)])) };
}

const extraOf = (titles: readonly ReaderTitle[], matching: ReadyExtra['matching']): ReadyExtra =>
  ({ newShelves: shelvesToAsk(titles, readShelfRules()).length, matching });

export function useReaderImport() {
  const qc = useQueryClient();
  const [phase, setPhase] = useState<ReaderImportPhase>({ kind: 'idle' });
  const titles = useRef<ReaderTitle[]>([]);
  const inputs = useRef<{ rows: PlanTrackerRow[]; map: PlanImportMapRow[] } | null>(null);
  const weekly = useRef<WeeklyPlan | null>(null);
  const picks = useRef(new Map<string, number>());
  const answers = useRef<TieMemory>({});
  const setBack = useRef(new Set<number>());
  const matches = useRef(new Map<string, FullMatch>());
  const categories = useRef(new Map<string, string>());
  const linkFlip = useRef(new Set<string>());
  const matching = useRef<{ done: number; total: number } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const applying = phase.kind === 'applying';

  useEffect(() => { holdReload('media-weekly-import', applying); return () => holdReload('media-weekly-import', false); }, [applying]);
  useEffect(() => () => abort.current?.abort(), []);

  const refresh = useCallback(() => { for (const key of TOUCHED) void qc.invalidateQueries({ queryKey: [key] }); }, [qc]);

  /** Re-plan from what's in memory (pure, ~ms) and show the summary. */
  const replan = useCallback(() => {
    if (!inputs.current) return;
    const planMatches = new Map<string, NewMatch>([...matches.current].map(([k, m]) => [k, m.plan]));
    const w = planWeekly({
      titles: titles.current,
      rows: inputs.current.rows,
      map: inputs.current.map,
      rules: readShelfRules(),
      ties: { ...readTieMemory(), ...answers.current },
      picks: picks.current,
      setBack: setBack.current,
      matches: planMatches,
      categories: categories.current,
      linkFlip: linkFlip.current,
    });
    weekly.current = w;
    setPhase((p) => (p.kind === 'applying' || p.kind === 'done' || p.kind === 'rules' ? p : { kind: 'ready', summary: summarizeWeekly(w), extra: extraOf(titles.current, matching.current) }));
  }, []);

  /** Match every new title not matched yet (one run at a time; a re-plan that adds titles starts another after). */
  const matchRun = useRef(false);
  const matchMissing = useCallback(() => {
    const w = weekly.current;
    if (!w || !inputs.current || matchRun.current) return;
    const jobs = w.adds.filter((a) => !matches.current.has(a.reader.origin_key)).map((a) => ({
      key: a.reader.origin_key,
      title: a.reader.title,
      // What the shelves (or the reader's language, or his pick) say; a bare guess searches every country.
      category: a.categoryFrom === 'guess' || a.categoryFrom === 'match' ? null : a.category,
      progress: a.progress,
    }));
    if (!jobs.length) return;
    const linked = new Map(inputs.current.rows
      .filter((r) => r.link_status === 'linked' && r.source && r.source_id)
      .map((r) => [`${r.source}:${r.source_id}`, r.id] as const));
    const signal = abort.current?.signal;
    matchRun.current = true;
    matching.current = { done: 0, total: jobs.length };
    replan();
    void matchNewTitles(jobs, linked, {
      signal,
      onBatch: (got) => {
        for (const [k, m] of got) matches.current.set(k, m);
        matching.current = { done: Math.min(jobs.length, (matching.current?.done ?? 0) + got.size), total: jobs.length };
        replan();
      },
      onDone: () => {
        matchRun.current = false;
        matching.current = null;
        if (signal?.aborted) return;
        // Titles that couldn't be searched stay unmatched (added unlinked); never loop on them.
        for (const j of jobs) if (!matches.current.has(j.key)) matches.current.set(j.key, { plan: { best: null, sure: false, category: null, existingId: null }, candidate: null });
        replan();
        // Titles that became new while this run went ("None, add it", a shelf rule change): their turn now.
        matchMissing();
      },
    });
  }, [replan]);

  const plan = useCallback(async () => {
    setPhase({ kind: 'planning' });
    try {
      inputs.current ??= { rows: await loadTrackerRows(), map: await loadImportMap() };
      replan();
      matchMissing();
    } catch (e) {
      setPhase({ kind: 'error', message: e instanceof Error ? e.message : 'Couldn’t read your library to compare.' });
    }
  }, [replan, matchMissing]);

  /** The very first import shows the shelves (pre-filled, nothing required); after that, straight to the summary. */
  const next = useCallback(() => {
    if (Object.keys(readShelfRules()).length === 0 && titles.current.length) setPhase({ kind: 'rules', ...rulesDraft(titles.current), all: false });
    else void plan();
  }, [plan]);

  const start = useCallback((file: File) => {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    titles.current = []; inputs.current = null; weekly.current = null;
    picks.current = new Map(); answers.current = {}; setBack.current = new Set();
    matches.current = new Map(); categories.current = new Map(); linkFlip.current = new Set(); matching.current = null; matchRun.current = false;
    setPhase({ kind: 'parsing', stage: null });
    void parseReaderBackup(file, { signal: ac.signal, onStage: (stage) => setPhase({ kind: 'parsing', stage }) }).then((r) => {
      if (ac.signal.aborted) return;
      if ('error' in r) { setPhase({ kind: 'error', message: r.error.message }); return; }
      titles.current = r.backup.titles;
      next();
    }).catch(() => {
      // The file couldn't be read (an iCloud file not downloaded yet) or the worker didn't start: never a spinner forever.
      if (!ac.signal.aborted) setPhase({ kind: 'error', message: 'Couldn’t open that backup. If it’s in iCloud, wait for it to download, then try again.' });
    });
  }, [next]);

  const setRule = useCallback((key: string, rule: ShelfRule) => {
    setPhase((p) => (p.kind === 'rules' ? { ...p, draft: { ...p.draft, [key]: rule } } : p));
  }, []);

  /** Save every shelf's rule as shown (defaults included, so they stop counting as new) and carry on. */
  const confirmRules = useCallback(() => {
    if (phase.kind !== 'rules') return;
    saveShelfRules(phase.draft);
    // Leave the rules screen first: a background re-plan never pulls him out of it.
    setPhase({ kind: 'planning' });
    if (inputs.current) { replan(); matchMissing(); } else void plan();
  }, [phase, plan, replan, matchMissing]);

  /** "Shelf rules": every shelf in this backup, with its rule in force pre-filled. */
  const editRules = useCallback(() => {
    setPhase({ kind: 'rules', all: true, ...rulesDraft(titles.current) });
  }, []);

  /** A new line's category, his pick. */
  const setCategory = useCallback((originKey: string, category: string) => {
    categories.current.set(originKey, category);
    replan();
  }, [replan]);

  /** A new line: link its match or not (flips the default: sure → linked, unsure → not). */
  const toggleLink = useCallback((originKey: string) => {
    if (linkFlip.current.has(originKey)) linkFlip.current.delete(originKey); else linkFlip.current.add(originKey);
    replan();
  }, [replan]);

  /** A fuzzy tie: it's this row of his. */
  const pickTie = useCallback((originKey: string, mediaId: number) => {
    picks.current.set(originKey, mediaId);
    delete answers.current[originKey];
    replan();
  }, [replan]);

  /** A fuzzy tie: not any of these, add it as new (remembered on Apply). */
  const tieIsNew = useCallback((originKey: string) => {
    picks.current.delete(originKey);
    answers.current = { ...answers.current, [originKey]: 'new' };
    replan();
    matchMissing(); // or its line waits on "Finding a match…" forever
  }, [replan, matchMissing]);

  /** A new line is one of his titles after all (his pick, from "Looks like …"). */
  const sameAs = useCallback((originKey: string, mediaId: number) => {
    picks.current.set(originKey, mediaId);
    replan();
  }, [replan]);

  /** A fuzzy tie or a new line: leave it out, and don't ask again (remembered on Apply). */
  const skipTie = useCallback((originKey: string) => {
    picks.current.delete(originKey);
    answers.current = { ...answers.current, [originKey]: 'skip' };
    replan();
  }, [replan]);

  /** "NoteHaven ahead": set this one back to the reader's chapter (off by default). */
  const setBackRow = useCallback((mediaId: number, on: boolean) => {
    if (on) setBack.current.add(mediaId); else setBack.current.delete(mediaId);
    replan();
  }, [replan]);

  const apply = useCallback(async (opts: { confirmBigAdd?: boolean } = {}) => {
    const w = weekly.current;
    if (!w || !inputs.current || phase.kind === 'applying') return;
    const summary = summarizeWeekly(w);
    const ex = extraOf(titles.current, matching.current);
    setPhase({ kind: 'applying', summary, extra: ex });
    try {
      const candidates = new Map([...matches.current].flatMap(([k, m]) => (m.candidate ? [[k, m.candidate] as [string, Candidate]] : [])));
      const r = await applyWeekly(w, inputs.current.rows, { ...opts, candidates });
      if (r.ok === false) {
        if (r.reason === 'nothing-to-do') { setPhase({ kind: 'ready', summary, extra: ex }); return; }
        setPhase({ kind: 'blocked', summary, extra: ex, reason: r.reason });
        return;
      }
      rememberTies(answers.current);
      refresh();
      setPhase({ kind: 'done', summary: r.summary, outcome: r.outcome });
    } catch (e) {
      setPhase({ kind: 'error', message: e instanceof Error ? e.message : 'The import stopped.' });
    }
  }, [phase.kind, refresh]);

  // One Undo at a time, never cut off by an app update, and a failure says so (the Done screen stays).
  const [undoing, setUndoing] = useState(false);
  const undo = useCallback(async () => {
    if (phase.kind !== 'done' || phase.undone || undoing) return;
    const outcome = phase.outcome;
    setUndoing(true);
    holdReload('media-weekly-undo', true);
    try {
      const u = await undoWeekly(outcome);
      refresh();
      setPhase((p) => (p.kind === 'done' && p.outcome === outcome ? { ...p, undone: u, undoError: undefined } : p));
    } catch (e) {
      setPhase((p) => (p.kind === 'done' && p.outcome === outcome
        ? { ...p, undoError: navigator.onLine === false ? 'You’re offline. Nothing was undone; try again when you’re back.' : 'Couldn’t undo the import. Nothing was changed; try again.' } : p));
      console.warn('Import undo failed:', e instanceof Error ? e.name : 'error');
    } finally {
      setUndoing(false);
      holdReload('media-weekly-undo', false);
    }
  }, [phase, refresh, undoing]);

  const close = useCallback(() => {
    if (applying) return;
    abort.current?.abort();
    titles.current = []; inputs.current = null; weekly.current = null;
    setPhase({ kind: 'idle' });
  }, [applying]);

  return { phase, start, setRule, confirmRules, editRules, pickTie, tieIsNew, skipTie, setBackRow, setCategory, toggleLink, sameAs, apply, undo, undoing, close, NO_SHELF };
}
