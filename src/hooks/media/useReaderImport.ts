// The weekly reader import, headless (the sheet's JSX sits on top, later).
//
//   start(file) → parsing → [rules: only shelves it hasn't seen] → ready(summary)
//   → apply() → done(outcome) → undo()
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
import { undoBatch, type UndoOutcome } from '@/lib/media-bulk';
import { parseReaderBackup } from '@/lib/tachimanga/parse';
import type { PlanImportMapRow, PlanTrackerRow, ReaderParseStage, ReaderTitle } from '@/lib/tachimanga/types';
import {
  planWeekly, shelfKeysOf, shelvesToAsk, summarizeWeekly, NO_SHELF,
  type ShelfRule, type ShelfRules, type ShelfToAsk, type TieMemory, type WeeklyPlan, type WeeklySummary,
} from '@/lib/tachimanga/weekly';
import { loadImportMap, loadTrackerRows, readShelfRules, readTieMemory, rememberTies, saveShelfRules } from '@/components/media/import/import-inputs';
import { applyWeekly } from '@/components/media/import/weekly-apply';
import type { ApplyOutcome } from '@/components/media/import/apply';

/** Every query an import can change. */
const TOUCHED = ['mediaItems', 'mediaRails', 'groupCounts', 'mediaTitleIndex', 'mediaHistory', 'mediaBulkLatest', 'mediaWall'];

export type ReaderImportPhase =
  | { kind: 'idle' }
  | { kind: 'parsing'; stage: ReaderParseStage | null }
  | { kind: 'error'; message: string }
  /** Set a rule for each listed shelf, then confirmRules(). `all` = he opened "Shelf rules" himself. */
  | { kind: 'rules'; shelves: ShelfToAsk[]; draft: ShelfRules; all: boolean }
  | { kind: 'planning' }
  | { kind: 'ready'; summary: WeeklySummary }
  | { kind: 'applying'; summary: WeeklySummary }
  /** Apply refused before writing anything. */
  | { kind: 'blocked'; summary: WeeklySummary; reason: 'journal-unreachable' | 'needs-confirm' }
  | { kind: 'done'; summary: WeeklySummary; outcome: ApplyOutcome; undone?: UndoOutcome };

export function useReaderImport() {
  const qc = useQueryClient();
  const [phase, setPhase] = useState<ReaderImportPhase>({ kind: 'idle' });
  const titles = useRef<ReaderTitle[]>([]);
  const inputs = useRef<{ rows: PlanTrackerRow[]; map: PlanImportMapRow[] } | null>(null);
  const weekly = useRef<WeeklyPlan | null>(null);
  const picks = useRef(new Map<string, number>());
  const answers = useRef<TieMemory>({});
  const setBack = useRef(new Set<number>());
  const abort = useRef<AbortController | null>(null);
  const applying = phase.kind === 'applying';

  useEffect(() => { holdReload('media-weekly-import', applying); return () => holdReload('media-weekly-import', false); }, [applying]);
  useEffect(() => () => abort.current?.abort(), []);

  const refresh = useCallback(() => { for (const key of TOUCHED) void qc.invalidateQueries({ queryKey: [key] }); }, [qc]);

  /** Re-plan from what's in memory (pure, ~ms) and show the summary. */
  const replan = useCallback(() => {
    if (!inputs.current) return;
    const w = planWeekly({
      titles: titles.current,
      rows: inputs.current.rows,
      map: inputs.current.map,
      rules: readShelfRules(),
      ties: { ...readTieMemory(), ...answers.current },
      picks: picks.current,
      setBack: setBack.current,
    });
    weekly.current = w;
    setPhase({ kind: 'ready', summary: summarizeWeekly(w) });
  }, []);

  const plan = useCallback(async () => {
    setPhase({ kind: 'planning' });
    try {
      inputs.current ??= { rows: await loadTrackerRows(), map: await loadImportMap() };
      replan();
    } catch (e) {
      setPhase({ kind: 'error', message: e instanceof Error ? e.message : 'Couldn’t read your library to compare.' });
    }
  }, [replan]);

  /** Shelves still without a rule → the rules step; else straight to the summary. */
  const next = useCallback(() => {
    const ask = shelvesToAsk(titles.current, readShelfRules());
    if (ask.length) setPhase({ kind: 'rules', shelves: ask, draft: {}, all: false });
    else void plan();
  }, [plan]);

  const start = useCallback((file: File) => {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    titles.current = []; inputs.current = null; weekly.current = null;
    picks.current = new Map(); answers.current = {}; setBack.current = new Set();
    setPhase({ kind: 'parsing', stage: null });
    void parseReaderBackup(file, { signal: ac.signal, onStage: (stage) => setPhase({ kind: 'parsing', stage }) }).then((r) => {
      if (ac.signal.aborted) return;
      if ('error' in r) { setPhase({ kind: 'error', message: r.error.message }); return; }
      titles.current = r.backup.titles;
      next();
    });
  }, [next]);

  const setRule = useCallback((key: string, rule: ShelfRule) => {
    setPhase((p) => (p.kind === 'rules' ? { ...p, draft: { ...p.draft, [key]: rule } } : p));
  }, []);

  /** Save the rules he set (every listed shelf needs one) and carry on. */
  const confirmRules = useCallback(() => {
    if (phase.kind !== 'rules') return;
    if (phase.shelves.some((s) => !phase.draft[s.key])) return;
    saveShelfRules(phase.draft);
    if (inputs.current) replan(); else void plan();
  }, [phase, plan, replan]);

  /** "Shelf rules": every shelf in this backup, with its current rule pre-filled. */
  const editRules = useCallback(() => {
    const rules = readShelfRules();
    const keys = new Set(titles.current.flatMap((t) => shelfKeysOf(t)));
    const shelves = shelvesToAsk(titles.current, {});
    setPhase({
      kind: 'rules', all: true, shelves,
      draft: Object.fromEntries([...keys].filter((k) => rules[k]).map((k) => [k, rules[k]])),
    });
  }, []);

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
  }, [replan]);

  /** A fuzzy tie: leave it out, and don't ask again (remembered on Apply). */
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
    setPhase({ kind: 'applying', summary });
    try {
      const r = await applyWeekly(w, inputs.current.rows, opts);
      if (r.ok === false) {
        if (r.reason === 'nothing-to-do') { setPhase({ kind: 'ready', summary }); return; }
        setPhase({ kind: 'blocked', summary, reason: r.reason });
        return;
      }
      rememberTies(answers.current);
      refresh();
      setPhase({ kind: 'done', summary: r.summary, outcome: r.outcome });
    } catch (e) {
      setPhase({ kind: 'error', message: e instanceof Error ? e.message : 'The import stopped.' });
    }
  }, [phase.kind, refresh]);

  const undo = useCallback(async () => {
    if (phase.kind !== 'done' || phase.undone) return;
    const u = await undoBatch(phase.outcome.batchId);
    refresh();
    setPhase({ ...phase, undone: u });
  }, [phase, refresh]);

  const close = useCallback(() => {
    if (applying) return;
    abort.current?.abort();
    titles.current = []; inputs.current = null; weekly.current = null;
    setPhase({ kind: 'idle' });
  }, [applying]);

  return { phase, start, setRule, confirmRules, editRules, pickTie, tieIsNew, skipTie, setBackRow, apply, undo, close, NO_SHELF };
}
