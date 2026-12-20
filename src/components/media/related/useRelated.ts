// "More like this" data: one edge call per work, made only once the sheet has shown that title for
// RELATED_SETTLE_MS, cached a day (a rate-limit answer only until its wait is up). Reads only.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { mediaSearchCall, type EdgeResult } from '@/lib/edge-function';
import {
  parseRelated, RELATED_SETTLE_MS, relatedStaleMs, relatedTarget, settler, type RelatedAnswer, type RelatedLibRow, type RelatedSource,
} from './related';

export const RELATED_KEY = 'mediaRelated';

export async function fetchRelated(source: RelatedSource, id: string, signal?: AbortSignal): Promise<RelatedAnswer> {
  const r = await mediaSearchCall({ action: 'related', source, id }, { signal, retry: false, timeoutMs: 20_000 });
  if (r.ok) return parseRelated(r.data) ?? { state: 'unavailable', items: [] };
  const f = r as Extract<EdgeResult, { ok: false }>;
  if (f.reason === 'rate_limited') return { state: 'rate_limited', items: [], ...(f.retryAfterMs ? { retry_after: Math.ceil(f.retryAfterMs / 1000) } : {}) };
  // Not his link (403), or the edge is older than this action (400): nothing to show, ask again later.
  return { state: 'unavailable', items: [] };
}

/** The key the sheet has shown for RELATED_SETTLE_MS, else null. */
function useSettled(key: string | null): string | null {
  const [settled, setSettled] = useState<string | null>(null);
  const [s] = useState(() => settler<string | null>(RELATED_SETTLE_MS, setSettled));
  useEffect(() => {
    s.push(key);
    return () => s.cancel();
  }, [key, s]);
  return key && settled === key ? key : null;
}

export function useRelated(item: RelatedLibRow | null | undefined) {
  const target = relatedTarget(item);
  const key = target ? `${target.source}:${target.id}` : null;
  const settled = useSettled(key);
  const q = useQuery({
    queryKey: [RELATED_KEY, target?.source, target?.id],
    queryFn: ({ signal }) => fetchRelated(target!.source, target!.id, signal),
    enabled: !!target && settled === key,
    staleTime: (query) => relatedStaleMs(query.state.data as RelatedAnswer | undefined),
    gcTime: 24 * 3_600_000,
    retry: 0,
    refetchOnWindowFocus: false,
  });
  return { target, answer: q.data ?? null, waiting: !!target && !q.data };
}
