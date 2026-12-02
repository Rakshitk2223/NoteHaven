// Which linked titles look like the wrong work (lib/link-suspect), for the wall:
// they stay out of the hero, "New for you" and the Dashboard door until he says
// Keep, and "Check my links (N)" lists them. The source facts come from
// media_source_meta (public, read-only) in a few batched reads.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { linkSuspect } from '@/lib/link-suspect';
import { addKeep, isKeptIn, readKeeps, writeSuspectIds } from '@/lib/link-keep';
import type { LinkSourceFacts } from '@/components/media/wall/CheckLinksSheet';
import type { MediaItem } from '@/components/media/types';

const CHUNK = 150;
const linkedOf = (i: MediaItem) => i.link_status === 'linked' && !!i.source && !!i.source_id;
export const metaKey = (source: string, id: string) => `${source}:${id}`;

async function loadFacts(pairs: Array<{ source: string; id: string }>): Promise<Map<string, LinkSourceFacts>> {
  const out = new Map<string, LinkSourceFacts>();
  const bySource = new Map<string, string[]>();
  for (const p of pairs) bySource.set(p.source, [...(bySource.get(p.source) ?? []), p.id]);
  // Every chunk at once (one round trip, not ten in a row: the hero waits on this).
  const reads: Array<PromiseLike<void>> = [];
  for (const [source, ids] of bySource) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      reads.push(supabase.from('media_source_meta')
        .select('source, source_id, title, alt_titles, country, format, medium, latest_chapter')
        .eq('source', source).in('source_id', ids.slice(i, i + CHUNK))
        .then(({ data, error }) => {
          if (error) throw error;
          for (const r of (data ?? []) as Array<LinkSourceFacts & { source: string; source_id: string }>) out.set(metaKey(r.source, r.source_id), r);
        }));
    }
  }
  await Promise.all(reads);
  return out;
}

export function useLinkSuspects(items: MediaItem[], enabled: boolean) {
  const linked = useMemo(() => items.filter(linkedOf), [items]);
  const pairs = useMemo(() => [...new Set(linked.map((i) => metaKey(i.source!, i.source_id!)))].sort(), [linked]);
  const facts = useQuery({
    queryKey: ['linkSourceFacts', pairs.length, pairs[0] ?? '', pairs[pairs.length - 1] ?? ''],
    enabled: enabled && pairs.length > 0,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: () => loadFacts(pairs.map((p) => { const at = p.indexOf(':'); return { source: p.slice(0, at), id: p.slice(at + 1) }; })),
  });
  const [keeps, setKeeps] = useState<Set<string>>(() => readKeeps());
  const meta = useMemo(() => facts.data ?? new Map<string, LinkSourceFacts>(), [facts.data]);
  const isKept = useCallback((row: MediaItem) => isKeptIn(keeps, row), [keeps]);
  const suspects = useMemo(() => {
    const s = new Set<number>();
    if (!facts.data) return s;
    for (const row of linked) {
      if (isKeptIn(keeps, row)) continue;
      if (linkSuspect(row, facts.data.get(metaKey(row.source!, row.source_id!)) ?? null).suspect) s.add(row.id);
    }
    return s;
  }, [facts.data, linked, keeps]);
  // The Dashboard door reads this list (it never loads the source facts).
  useEffect(() => { if (facts.data) writeSuspectIds(suspects); }, [facts.data, suspects]);
  const keep = useCallback((row: MediaItem) => setKeeps(addKeep(row)), []);
  /** Ready once judged (or nothing to judge / the read failed): the hero may be chosen then. */
  const ready = !enabled ? false : pairs.length === 0 || facts.isFetched;
  /** The source facts couldn't be read: no verdict at all (never a false "nothing looks off"). */
  const failed = facts.isError;
  return { suspects, meta, isKept, keep, ready, failed, retry: facts.refetch };
}
