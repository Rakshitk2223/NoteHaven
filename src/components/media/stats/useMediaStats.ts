import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { fetchAllRows } from '@/lib/fetch-all';
import { isMissingColumn, STATUS_COLS } from '@/components/media/history-labels';
import type { StatsLogRow } from './week-stats';

/** Covers this year, the month and week before, and a year of streak. */
const LOOK_BACK_DAYS = 400;

/**
 * His progress log for the stats, newest first. Under 'mediaHistory', so every logged step
 * (progress-runner invalidates that prefix) refreshes the line and the sheet too.
 */
// shortcut: reads every log row of the last 400 days (paged 1000 at a time; about 350 rows today).
// Move to a per-day sum in SQL if that passes ~20,000 rows.
export function useMediaStatsRows() {
  return useQuery<StatsLogRow[]>({
    queryKey: ['mediaHistory', 'stats'],
    staleTime: 30 * 1000,
    queryFn: async () => {
      const since = new Date();
      since.setHours(0, 0, 0, 0);
      since.setDate(since.getDate() - LOOK_BACK_DAYS);
      const BASE = 'id, media_id, field, from_value, to_value, season, kind, created_at, media_tracker(id, title, type, cover_image, status)';
      const read = (cols: string) => fetchAllRows<StatsLogRow>(() => supabase
        .from('media_progress_log' as never)
        .select(cols)
        .gte('created_at', since.toISOString())
        .order('created_at', { ascending: false })
        .order('id', { ascending: false }) as never);
      // origin arrives with migration 29, the status columns with 33 (both live; kept as History does).
      for (const cols of [`${BASE}, origin, ${STATUS_COLS}`, `${BASE}, origin`, BASE]) {
        try { return await read(cols); } catch (e) { if (!isMissingColumn(e)) throw e; }
      }
      return [];
    },
  });
}
