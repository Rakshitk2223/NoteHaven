// Reads next_airing for the countdown: one request per source per AIRING_CHUNK ids, rows that
// have one only. Never a write, never a source call (the update pass keeps next_airing fresh).
import { supabase } from '@/integrations/supabase/client';
import { AIRING_CHUNK, type AiringPair, type NextAiring } from './airing';

export const AIRING_KEY = ['mediaAiring'] as const;

export type AiringReader = (source: string, ids: string[]) => Promise<Array<{ source: string; source_id: string; next_airing: unknown }>>;

const readMeta: AiringReader = async (source, ids) => {
  const { data, error } = await supabase.from('media_source_meta').select('source, source_id, next_airing')
    .eq('source', source).in('source_id', ids).not('next_airing', 'is', null);
  if (error) throw error;
  return (data ?? []) as Array<{ source: string; source_id: string; next_airing: unknown }>;
};

export async function loadAiring(pairs: readonly AiringPair[], read: AiringReader = readMeta): Promise<Map<string, NextAiring>> {
  const bySource = new Map<string, string[]>();
  for (const p of pairs) bySource.set(p.source, [...(bySource.get(p.source) ?? []), p.id]);
  const out = new Map<string, NextAiring>();
  for (const [source, ids] of bySource) {
    for (let i = 0; i < ids.length; i += AIRING_CHUNK) {
      for (const r of await read(source, ids.slice(i, i + AIRING_CHUNK))) {
        const n = r.next_airing as NextAiring | null;
        if (n && typeof n === 'object') out.set(`${r.source}:${r.source_id}`, n);
      }
    }
  }
  return out;
}
