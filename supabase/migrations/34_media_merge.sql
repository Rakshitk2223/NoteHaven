-- ============================================================================
-- 34 · Media: merge two entries for the same work (a soft merge); the bulk
--      journal also records merges and bulk status changes
--
-- What it ADDS:
--   · media_tracker.merged_into  NEW nullable BIGINT, a foreign key to
--                       media_tracker(id) ON DELETE SET NULL. Set on the entry
--                       that was merged away; it points at the entry he kept.
--                       Every list in the app hides a row whose merged_into is
--                       set; the row itself stays (with its History, cover and
--                       progress), so a merge can be undone. Deleting the kept
--                       entry sets the pointer back to null, so the merged-away
--                       entry reappears instead of being lost.
--                       A CHECK stops a row pointing at itself.
--   · a partial index on merged_into (only rows that are merged), so deleting
--     a title finds what points at it without a scan.
-- What it CHANGES (a widening; every existing row still passes):
--   · media_bulk_journal.kind CHECK: link | import | cover | category, plus
--     'merge' (a merge is journaled as one batch, so Undo reverses it) and
--     'status' (a bulk status change, e.g. pausing titles he hasn't touched in
--     months, journaled so Undo reverses it).
--
-- NO ROW IS TOUCHED. No UPDATE, no DELETE, no DROP of a table or column. The
-- new column starts null on every row. Grants are unchanged: media_tracker's
-- table-level grants and his own-rows RLS policies cover the new column; the
-- journal still allows him to update only undone_at.
--
-- The app works before AND after this paste: before it, the app finds no
-- merged_into column and offers no Merge (no error); after it, every row has
-- merged_into null, so every list shows exactly what it showed before.
--
-- Run order: after 33_media_history_status.sql. Paste the WHOLE file into the
-- Supabase SQL editor. Idempotent (IF NOT EXISTS / guarded DO blocks): safe to
-- re-run; a re-run changes nothing.
-- ONE EXPLICIT TRANSACTION: an error on screen means NOTHING was changed.
-- BEFORE: a same-day backup (npm run backup:media, and Settings → Data export).
--
-- PRE-FLIGHT (read-only, optional; prints no title):
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conrelid = 'public.media_bulk_journal'::regclass AND contype = 'c';
--
-- VERIFY: the SELECT at the end prints ONE row. Expect:
--   merged_into_column true · merged_into_fk_set_null true · not_self_check true
--   merged_into_index true · journal_kind_merge true · journal_kind_status true
--   old_kind_check_gone true
--   journal_grants_ok true (only undone_at)
--   media_rows_before = media_rows_after · journal_rows_before = journal_rows_after
--   merged_rows 0
-- ============================================================================

BEGIN;

-- Fail fast instead of queueing behind a long transaction and freezing the app.
SET LOCAL lock_timeout = '5s';

-- Row counts before anything runs, carried past COMMIT to the final check.
DO $$
BEGIN
  PERFORM set_config('m34.media_before', (SELECT count(*) FROM public.media_tracker)::text, false);
  PERFORM set_config('m34.journal_before', (SELECT count(*) FROM public.media_bulk_journal)::text, false);
END
$$;

-- ---------------------------------------------------------------------------
-- 1. media_tracker.merged_into (+ no self-pointer, + partial index)
-- ---------------------------------------------------------------------------
ALTER TABLE public.media_tracker
  ADD COLUMN IF NOT EXISTS merged_into BIGINT NULL
  REFERENCES public.media_tracker(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.media_tracker'::regclass AND conname = 'media_tracker_merged_into_not_self'
  ) THEN
    ALTER TABLE public.media_tracker ADD CONSTRAINT media_tracker_merged_into_not_self
      CHECK (merged_into IS NULL OR merged_into <> id);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS media_tracker_merged_into_idx
  ON public.media_tracker (merged_into) WHERE merged_into IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. media_bulk_journal.kind: also 'merge' and 'status' (widen only)
-- ---------------------------------------------------------------------------
-- Found by COLUMN, like 31 section 5: any single-column CHECK on `kind` that
-- lists 'category' but not both 'merge' and 'status' is an old one and is
-- dropped; the wider one is added unless it already exists. The new list is a superset, so every
-- existing journal row still passes. A re-run finds nothing to drop and adds
-- nothing.
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
    WHERE con.conrelid = 'public.media_bulk_journal'::regclass
      AND con.contype = 'c'
      AND a.attname = 'kind'
      AND array_length(con.conkey, 1) = 1
      AND pg_get_constraintdef(con.oid) LIKE '%category%'
      AND (pg_get_constraintdef(con.oid) NOT LIKE '%''merge''%'
        OR pg_get_constraintdef(con.oid) NOT LIKE '%''status''%')
  LOOP
    EXECUTE format('ALTER TABLE public.media_bulk_journal DROP CONSTRAINT %I', c.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.media_bulk_journal'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%''merge''%'
      AND pg_get_constraintdef(oid) LIKE '%''status''%'
  ) THEN
    ALTER TABLE public.media_bulk_journal ADD CONSTRAINT media_bulk_journal_kind_check
      CHECK (kind IN ('link', 'import', 'cover', 'category', 'merge', 'status'));
  END IF;
END
$$;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verify, after COMMIT (read-only; one row; expected values are in the header)
-- ---------------------------------------------------------------------------
SELECT
  EXISTS (SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'media_tracker'
       AND column_name = 'merged_into' AND is_nullable = 'YES')                                    AS merged_into_column,
  EXISTS (SELECT 1 FROM pg_constraint con
     JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
     WHERE con.conrelid = 'public.media_tracker'::regclass AND con.contype = 'f'
       AND a.attname = 'merged_into' AND con.confdeltype = 'n')                                     AS merged_into_fk_set_null,
  EXISTS (SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.media_tracker'::regclass AND conname = 'media_tracker_merged_into_not_self') AS not_self_check,
  (to_regclass('public.media_tracker_merged_into_idx') IS NOT NULL)                                 AS merged_into_index,
  (SELECT count(*) = 1 FROM pg_constraint
     WHERE conrelid = 'public.media_bulk_journal'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%merge%' AND pg_get_constraintdef(oid) LIKE '%category%'
       AND pg_get_constraintdef(oid) LIKE '%cover%' AND pg_get_constraintdef(oid) LIKE '%import%'
       AND pg_get_constraintdef(oid) LIKE '%link%')                                                 AS journal_kind_merge,
  EXISTS (SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.media_bulk_journal'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%''status''%' AND pg_get_constraintdef(oid) LIKE '%''merge''%') AS journal_kind_status,
  NOT EXISTS (SELECT 1 FROM pg_constraint con
     JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
     WHERE con.conrelid = 'public.media_bulk_journal'::regclass AND con.contype = 'c'
       AND a.attname = 'kind'
       AND (pg_get_constraintdef(con.oid) NOT LIKE '%''merge''%'
         OR pg_get_constraintdef(con.oid) NOT LIKE '%''status''%'))                                 AS old_kind_check_gone,
  (has_column_privilege('authenticated', 'public.media_bulk_journal', 'undone_at', 'UPDATE')
     AND NOT has_column_privilege('authenticated', 'public.media_bulk_journal', 'kind', 'UPDATE')
     AND NOT has_column_privilege('authenticated', 'public.media_bulk_journal', 'after', 'UPDATE')
     AND NOT has_table_privilege('authenticated', 'public.media_bulk_journal', 'DELETE'))          AS journal_grants_ok,
  current_setting('m34.media_before', true)::bigint                                                 AS media_rows_before,
  (SELECT count(*) FROM public.media_tracker)                                                       AS media_rows_after,
  current_setting('m34.journal_before', true)::bigint                                               AS journal_rows_before,
  (SELECT count(*) FROM public.media_bulk_journal)                                                  AS journal_rows_after,
  (SELECT count(*) FROM public.media_tracker WHERE merged_into IS NOT NULL)                         AS merged_rows;
