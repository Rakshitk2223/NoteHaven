// The countdown's data flow: the Media page reads next_airing once (useAiringData) into one small
// module store (no provider to wrap; cleared when the page goes away). Every poster and the title
// sheet read their own title's words from it (useAiringFor) through useSyncExternalStore, so the
// minute clock re-renders only a card whose words changed, never the whole wall. A Map lookup per
// card, never a request.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { airingCaption, airingEligible, airingKeys, airingOf, airingPairs, airingSheetText, type AiringItem, type AiringMap } from './airing';
import { AIRING_KEY, loadAiring } from './airing-load';

export interface AiringState { map: AiringMap; now: number }
export interface AiringStore {
  subscribe: (cb: () => void) => () => void;
  get: () => AiringState | null;
  set: (s: AiringState | null) => void;
}

export function createAiringStore(): AiringStore {
  let state: AiringState | null = null;
  const subs = new Set<() => void>();
  return {
    subscribe: (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
    get: () => state,
    set: (s) => { state = s; for (const cb of subs) cb(); },
  };
}

/** The one store the Media page feeds and every card reads. */
export const airingStore = createAiringStore();

const STALE_MS = 30 * 60_000;
/** The clock the countdown reads: a minute is fine-grained enough for "in 5 min". */
const TICK_MS = 60_000;

/** One read per Media open (cached 30 min), fed into `store`; the clock ticks only while there's a countdown. */
export function useAiringData(items: readonly AiringItem[] | undefined, store: AiringStore = airingStore): void {
  const pairs = useMemo(() => airingPairs(items ?? []), [items]);
  const sig = useMemo(() => pairs.map((p) => `${p.source}:${p.id}`).join(','), [pairs]);
  const q = useQuery({
    queryKey: [...AIRING_KEY, sig],
    queryFn: () => loadAiring(pairs),
    enabled: pairs.length > 0,
    staleTime: STALE_MS,
    gcTime: 6 * 60 * 60_000,
    retry: 0,
    refetchOnWindowFocus: false,
  });
  const map = q.data && q.data.size ? q.data : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!map) return;
    const t = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(t);
  }, [map]);
  useEffect(() => { store.set(map ? { map, now } : null); }, [store, map, now]);
  // Off the Media page, no countdown anywhere.
  useEffect(() => () => store.set(null), [store]);
}

/** This title's words as one string (a stable snapshot): "caption\nsheet", or '' for none. */
export function airingSnapshot(item: AiringItem | null | undefined, s: AiringState | null): string {
  if (!s || !item || !airingEligible(item) || !airingKeys(item).some((k) => s.map.has(k))) return '';
  const a = airingOf(item, s.map, s.now);
  return a ? `${airingCaption(a, s.now)}\n${airingSheetText(a, s.now)}` : '';
}

/** This title's countdown (the card's part, the episode, the sheet's line), or null (also off the Media page). */
export function useAiringFor(item: AiringItem | null | undefined, store: AiringStore = airingStore): { caption: string; episode: string; sheet: string } | null {
  const snap = useSyncExternalStore(store.subscribe, () => airingSnapshot(item, store.get()));
  if (!snap) return null;
  const [caption, sheet] = snap.split('\n');
  return { caption, episode: sheet.split(' · ')[0].replace(/^Next: /, ''), sheet };
}
