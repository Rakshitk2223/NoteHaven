// The tidy offer's data: is migration 34 live, which titles qualify, and the one action.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { fetchAllRows } from '@/lib/fetch-all';
import { holdReload } from '@/lib/app-update';
import { WALL_KEY } from '@/hooks/media/useWallLibrary';
import type { MediaItem } from '@/components/media/types';
import { moveNeverStarted, type StatusMoveOutcome } from './move-never-started';
import { OFFER_KEY, TO_STATUS, neverStarted, offerOpen, parseOffer, type NeverStartedRow, type OfferState } from './never-started';

// One probe per page load. merged_into ships in the same transaction as the journal's 'status'
// kind (migration 34), so a clean answer means a 'status' batch can be journaled.
let probe: Promise<boolean> | null = null;
const statusKindLive = (): Promise<boolean> =>
  (probe ??= Promise.resolve(supabase.from('media_tracker').select('merged_into' as never).limit(0))
    .then(({ error }) => !error, () => false));

// Titles with any History row: one read of the ids (a few hundred rows today).
let logged: Promise<Set<number>> | null = null;
const loggedIds = (): Promise<Set<number>> =>
  (logged ??= fetchAllRows<{ media_id: number }>(() => supabase.from('media_progress_log' as never).select('media_id').order('id') as never)
    .then((rows) => new Set(rows.map((r) => r.media_id)))
    .catch((e) => { logged = null; throw e; }));

const readOffer = (): OfferState => { try { return parseOffer(localStorage.getItem(OFFER_KEY)); } catch { return null; } };
const writeOffer = (s: OfferState) => { try { localStorage.setItem(OFFER_KEY, JSON.stringify(s)); } catch { /* blocked storage: it may ask again */ } };

export interface NeverStartedOffer {
  count: number;
  busy: boolean;
  move: () => Promise<StatusMoveOutcome | null>;
  dismiss: () => void;
}

/** Null while it's finding out or when there's nothing to offer, else the offer. */
export function useNeverStartedOffer(items: Array<MediaItem & NeverStartedRow> | undefined): NeverStartedOffer | null {
  const qc = useQueryClient();
  const [now] = useState(() => Date.now());
  const [state, setState] = useState<OfferState>(readOffer);
  const [ready, setReady] = useState<Set<number> | null | false>(null); // null: finding out · false: not available
  const [busy, setBusy] = useState(false);
  const open = offerOpen(state);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void (async () => {
      try {
        if (!(await statusKindLive())) { if (live) setReady(false); return; }
        const ids = await loggedIds();
        if (live) setReady(ids);
      } catch {
        if (live) setReady(false); // can't tell which titles have History: offer nothing
      }
    })();
    return () => { live = false; };
  }, [open]);

  const targets = useMemo(() => (items && ready ? neverStarted(items, ready, now) : []), [items, ready, now]);

  const move = useCallback(async () => {
    if (busy || !targets.length) return null;
    setBusy(true);
    holdReload('never-started-offer', true);
    try {
      const out = await moveNeverStarted(targets.map((t) => t.id));
      if (out.moved > 0) {
        const moved = new Set(out.movedIds);
        for (const key of [WALL_KEY, ['dashboardMediaDoor'] as const]) {
          qc.setQueryData<MediaItem[]>(key, (old) => old?.map((i) => (moved.has(i.id) ? { ...i, status: TO_STATUS } : i)));
        }
        void qc.invalidateQueries({ queryKey: WALL_KEY });
        void qc.invalidateQueries({ queryKey: ['dashboardMediaDoor'] });
        // Done for good, whether or not he undoes it.
        setState({ state: 'done' });
        writeOffer({ state: 'done' });
      }
      return out;
    } catch {
      return null;
    } finally {
      holdReload('never-started-offer', false);
      setBusy(false);
    }
  }, [busy, targets, qc]);

  const dismiss = useCallback(() => {
    setState({ state: 'dismissed' });
    writeOffer({ state: 'dismissed' });
  }, []);

  if (!open || !ready) return null;
  // Mid-move the list empties (the wall is patched as each chunk lands): keep the line until it's done.
  if (!targets.length) return busy ? { count: 0, busy, move, dismiss } : null;
  return { count: targets.length, busy, move, dismiss };
}
