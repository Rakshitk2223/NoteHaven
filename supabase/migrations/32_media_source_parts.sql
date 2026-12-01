-- ============================================================================
-- 32 · Media: a show's parts, stored where the source's facts live
--
-- What it ADDS (nothing else):
--   · media_source_meta.parts  NEW nullable JSONB: the show's parts in release
--                       order, each with its own title and cover as the source
--                       gives them (seasons, cours, ONAs, specials, OVAs,
--                       movies). An AniList row holds its franchise walk; a
--                       TMDB row holds its seasons, specials (season 0) last.
--                       Each part: key ('anilist:<id>' | 'tmdb:s<n>'), order,
--                       source, source_id, title, year, episodes, format,
--                       status, cover, url. Guard: an array (≤ 200) or NULL.
--   · media_source_meta.parts_complete  NEW nullable BOOLEAN: false = the walk
--                       ran out of time or was rate-limited, more parts exist;
--                       the update pass finishes it. NULL = no parts known.
--
-- media_source_meta stays edge-only: the edge function (service role) is the
-- only writer; clients can read and never write (28's revoke and missing write
-- policies cover the new columns too; the verify row proves it).
--
-- NO ROW IS TOUCHED. No UPDATE, no DELETE, no DROP. Every existing row reads
-- NULL for both columns until the edge next fetches its source. His own rows
-- (media_tracker) are not involved at all.
--
-- The deployed edge already copes with this column missing (it writes the row
-- without parts), so code and paste can happen in either order.
--
-- Run order: after 31_media_categories.sql. Paste the WHOLE file into the
-- Supabase SQL editor. Idempotent: safe to re-run; a re-run changes nothing.
-- ONE EXPLICIT TRANSACTION: an error on screen means NOTHING was changed.
-- BEFORE: a same-day backup (npm run backup:media).
--
-- VERIFY: the SELECT at the end prints ONE row. Expect:
--   parts_columns 2 · parts_check_present true · client_write_blocked true
--   client_read_ok true · meta_rows_before = meta_rows_after
--   rows_with_parts 0 (or more, if the edge wrote some since the paste)
-- ============================================================================

BEGIN;

-- Fail fast instead of queueing behind a long transaction and freezing the app.
SET LOCAL lock_timeout = '5s';

-- Row count before anything runs, carried past COMMIT to the final check.
DO $$
BEGIN
  PERFORM set_config('m32.rows_before', (SELECT count(*) FROM public.media_source_meta)::text, false);
END
$$;

ALTER TABLE public.media_source_meta ADD COLUMN IF NOT EXISTS parts JSONB;
ALTER TABLE public.media_source_meta ADD COLUMN IF NOT EXISTS parts_complete BOOLEAN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_source_meta_parts_check') THEN
    ALTER TABLE public.media_source_meta ADD CONSTRAINT media_source_meta_parts_check
      CHECK (parts IS NULL OR (jsonb_typeof(parts) = 'array' AND jsonb_array_length(parts) <= 200));
  END IF;
END
$$;

-- Belt and braces, as 28 did: clients never write this table, new columns included.
REVOKE INSERT, UPDATE, DELETE ON public.media_source_meta FROM anon, authenticated;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verify, after COMMIT (read-only; one row; expected values are in the header)
-- ---------------------------------------------------------------------------
SELECT
  (SELECT count(*) FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'media_source_meta'
       AND column_name IN ('parts', 'parts_complete'))                                            AS parts_columns,
  EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_source_meta_parts_check')             AS parts_check_present,
  (NOT has_column_privilege('authenticated', 'public.media_source_meta', 'parts', 'INSERT')
     AND NOT has_column_privilege('authenticated', 'public.media_source_meta', 'parts', 'UPDATE')
     AND NOT has_column_privilege('anon', 'public.media_source_meta', 'parts', 'UPDATE')
     AND NOT has_table_privilege('authenticated', 'public.media_source_meta', 'DELETE'))           AS client_write_blocked,
  has_column_privilege('authenticated', 'public.media_source_meta', 'parts', 'SELECT')            AS client_read_ok,
  current_setting('m32.rows_before', true)::bigint                                                 AS meta_rows_before,
  (SELECT count(*) FROM public.media_source_meta)                                                  AS meta_rows_after,
  (SELECT count(*) FROM public.media_source_meta WHERE parts IS NOT NULL)                          AS rows_with_parts;
