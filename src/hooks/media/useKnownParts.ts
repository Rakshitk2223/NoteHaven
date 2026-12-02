// The part counts NoteHaven already holds for search results (media_source_meta,
// written by a parts walk), so an Add / Link row never says "5+ parts inside"
// for a show whose sheet already knows it has 8. One batched read per source,
// cached with the search; nothing when no row is a multi-part show.
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { parseParts } from '@/lib/show-parts';

export function useKnownParts(rows: ReadonlyArray<{ source: string; source_id: string; parts?: unknown[] | null }>) {
  const keys = useMemo(() => [...new Set(rows.filter((r) => (r.parts?.length ?? 0) >= 2).map((r) => `${r.source}:${r.source_id}`))].sort(), [rows]);
  const q = useQuery({
    queryKey: ['knownParts', keys.join('|')],
    enabled: keys.length > 0,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const out = new Map<string, number>();
      const bySource = new Map<string, string[]>();
      for (const k of keys) { const at = k.indexOf(':'); bySource.set(k.slice(0, at), [...(bySource.get(k.slice(0, at)) ?? []), k.slice(at + 1)]); }
      for (const [source, ids] of bySource) {
        const { data, error } = await supabase.from('media_source_meta').select('source_id, parts').eq('source', source).in('source_id', ids);
        if (error) continue; // no parts column yet, or a hiccup: the rows keep the search's own count
        for (const r of (data ?? []) as Array<{ source_id: string; parts: unknown }>) {
          const n = parseParts(r.parts).length;
          if (n > 0) out.set(`${source}:${r.source_id}`, n);
        }
      }
      return out;
    },
  });
  return q.data ?? new Map<string, number>();
}
