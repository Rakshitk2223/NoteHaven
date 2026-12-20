// The wall's link facts in ONE read (migration 35's get_wall_source_facts), started the moment the
// wall starts loading, so a cold open no longer waits for the tracker pages before asking for them.
// useLinkSuspects takes the started read if it's recent; anything else (the function isn't pasted
// yet, an error, nothing started) means it reads the facts the old way. No write, no cache of its own.
import { supabase } from '@/integrations/supabase/client';

/** What the linked source says about the work (media_source_meta), as much as is known. */
export interface LinkSourceFacts {
  title: string | null;
  alt_titles?: string[] | null;
  country?: string | null;
  format?: string | null;
  medium?: string | null;
  latest_chapter?: number | null;
}

export type WallFactRow = LinkSourceFacts & { source: string; source_id: string };

/** A started read older than this isn't used (the wall's own read has long finished by then). */
const FRESH_MS = 60_000;
let started: { at: number; read: Promise<WallFactRow[] | null> } | null = null;

/** PostgREST answers at most this many rows a call (max_rows), for a function too: read in pages. */
const PAGE = 1000;

/** Every row, paged in a stable order (his ~1,300 linked titles are past one page). Null on any error. */
async function readAll(): Promise<WallFactRow[] | null> {
  const out: WallFactRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.rpc('get_wall_source_facts')
      .order('source').order('source_id').range(from, from + PAGE - 1);
    if (error) return null;
    const page = (data ?? []) as WallFactRow[];
    out.push(...page);
    if (page.length < PAGE) return out;
  }
}

/** Start the one-read call; null when the function isn't there (before the paste) or it failed. */
export function startWallFacts(): void {
  const read = readAll().catch(() => null);
  started = { at: Date.now(), read };
}

/** The read started for this load, once; null → read the facts the old way. */
export function takeWallFacts(): Promise<WallFactRow[] | null> | null {
  const s = started;
  started = null;
  return s && Date.now() - s.at < FRESH_MS ? s.read : null;
}
