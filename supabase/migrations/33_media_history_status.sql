-- ============================================================================
-- 33 · Media: History remembers a film marked Watched; the bulk journal
--      outlives a deleted title
--
-- What it ADDS:
--   · media_progress_log.from_status / to_status  NEW nullable TEXT (1–40
--                       characters): a status change as History shows it
--                       ("Plan to Watch → Completed" when a film is marked
--                       Watched, and its Undo). Only rows with field = 'status'
--                       use them. Still append-only: the table-level INSERT
--                       grant covers the new columns, UPDATE / DELETE stay revoked.
-- What it CHANGES (each a widening; every existing row still passes):
--   · media_progress_log.field CHECK: current_chapter | current_episode |
--     current_season, plus 'status'. A 'status' row must carry to_status (a
--     second CHECK; no existing row has field = 'status').
--   · media_bulk_journal.media_id: NOT NULL dropped, and its foreign key goes
--     from ON DELETE CASCADE to ON DELETE SET NULL. Deleting a title no longer
--     deletes the record of the bulk changes that touched it; the entry stays,
--     pointing at no title, and Undo skips it. Grants unchanged (still only
--     undone_at is updatable by him; the database itself does the SET NULL).
--
-- NO ROW IS TOUCHED. No UPDATE, no DELETE, no DROP of a table or column. The
-- foreign-key swap re-checks existing journal rows (a read) and writes nothing.
--
-- The app works before AND after this paste: before it, a film marked Watched
-- simply writes no History line (the insert is refused and ignored, never an
-- error on screen), and History reads without the new columns.
--
-- Run order: after 32_media_source_parts.sql. Paste the WHOLE file into the
-- Supabase SQL editor. Idempotent (IF NOT EXISTS / guarded DO blocks): safe to
-- re-run; a re-run changes nothing.
-- ONE EXPLICIT TRANSACTION: an error on screen means NOTHING was changed.
-- BEFORE: a same-day backup (npm run backup:media, and Settings → Data export).
--
-- PRE-FLIGHT (read-only, optional; prints no title):
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conrelid IN ('public.media_progress_log'::regclass, 'public.media_bulk_journal'::regclass);
--
-- VERIFY: the SELECT at the end prints ONE row. Expect:
--   status_columns 2 · field_check_has_status true · old_field_check_gone true
--   status_shape_check true · log_grants_ok true (insert yes, update / delete no)
--   journal_media_id_nullable true · journal_fk_set_null true · journal_fk_cascade_gone true
--   journal_grants_ok true (only undone_at)
--   log_rows_before = log_rows_after · journal_rows_before = journal_rows_after
--   status_rows 0 (or more, if a film was marked Watched since the paste)
-- ============================================================================

BEGIN;

-- Fail fast instead of queueing behind a long transaction and freezing the app.
SET LOCAL lock_timeout = '5s';

-- Row counts before anything runs, carried past COMMIT to the final check.
DO $$
BEGIN
  PERFORM set_config('m33.log_before', (SELECT count(*) FROM public.media_progress_log)::text, false);
  PERFORM set_config('m33.journal_before', (SELECT count(*) FROM public.media_bulk_journal)::text, false);
END
$$;

-- ---------------------------------------------------------------------------
-- 1. media_progress_log: status columns, and 'status' in the field CHECK
-- ---------------------------------------------------------------------------
ALTER TABLE public.media_progress_log ADD COLUMN IF NOT EXISTS from_status TEXT;
ALTER TABLE public.media_progress_log ADD COLUMN IF NOT EXISTS to_status TEXT;

-- 28 declared the field check inline, so it is found by COLUMN (as 31 did for
-- the journal's kind): any single-column CHECK on `field` that lists
-- current_chapter but not 'status' is the old one and is dropped; the wider one
-- is added unless it already exists. A re-run finds nothing to drop.
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
    WHERE con.conrelid = 'public.media_progress_log'::regclass
      AND con.contype = 'c'
      AND a.attname = 'field'
      AND array_length(con.conkey, 1) = 1
      AND pg_get_constraintdef(con.oid) LIKE '%current_chapter%'
      AND pg_get_constraintdef(con.oid) NOT LIKE '%''status''%'
  LOOP
    EXECUTE format('ALTER TABLE public.media_progress_log DROP CONSTRAINT %I', c.conname);
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_progress_log_field_status_check') THEN
    ALTER TABLE public.media_progress_log ADD CONSTRAINT media_progress_log_field_status_check
      CHECK (field IN ('current_chapter', 'current_episode', 'current_season', 'status'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_progress_log_status_shape_check') THEN
    ALTER TABLE public.media_progress_log ADD CONSTRAINT media_progress_log_status_shape_check
      CHECK (
        (from_status IS NULL OR length(from_status) BETWEEN 1 AND 40)
        AND (to_status IS NULL OR length(to_status) BETWEEN 1 AND 40)
        AND (field <> 'status' OR to_status IS NOT NULL)
      );
  END IF;
END
$$;

-- Append-only, as 28 made it (belt and braces; the new columns inherit it).
REVOKE UPDATE, DELETE ON public.media_progress_log FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. media_bulk_journal.media_id: ON DELETE SET NULL (was CASCADE)
-- ---------------------------------------------------------------------------
ALTER TABLE public.media_bulk_journal ALTER COLUMN media_id DROP NOT NULL;

DO $$
DECLARE
  c RECORD;
BEGIN
  -- The cascading foreign key on media_id (29 declared it inline, so its name is generated).
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
    WHERE con.conrelid = 'public.media_bulk_journal'::regclass
      AND con.contype = 'f'
      AND con.confrelid = 'public.media_tracker'::regclass
      AND a.attname = 'media_id'
      AND con.confdeltype = 'c'
  LOOP
    EXECUTE format('ALTER TABLE public.media_bulk_journal DROP CONSTRAINT %I', c.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.media_bulk_journal'::regclass AND contype = 'f'
      AND confrelid = 'public.media_tracker'::regclass AND confdeltype = 'n'
  ) THEN
    ALTER TABLE public.media_bulk_journal ADD CONSTRAINT media_bulk_journal_media_id_fkey_set_null
      FOREIGN KEY (media_id) REFERENCES public.media_tracker(id) ON DELETE SET NULL;
  END IF;
END
$$;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verify, after COMMIT (read-only; one row; expected values are in the header)
-- ---------------------------------------------------------------------------
SELECT
  (SELECT count(*) FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'media_progress_log'
       AND column_name IN ('from_status', 'to_status'))                                            AS status_columns,
  EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_progress_log_field_status_check')     AS field_check_has_status,
  NOT EXISTS (SELECT 1 FROM pg_constraint con
     JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
     WHERE con.conrelid = 'public.media_progress_log'::regclass AND con.contype = 'c'
       AND a.attname = 'field' AND array_length(con.conkey, 1) = 1
       AND pg_get_constraintdef(con.oid) NOT LIKE '%''status''%')                                  AS old_field_check_gone,
  EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_progress_log_status_shape_check')     AS status_shape_check,
  (has_column_privilege('authenticated', 'public.media_progress_log', 'to_status', 'INSERT')
     AND NOT has_column_privilege('authenticated', 'public.media_progress_log', 'to_status', 'UPDATE')
     AND NOT has_table_privilege('authenticated', 'public.media_progress_log', 'DELETE'))          AS log_grants_ok,
  (SELECT is_nullable = 'YES' FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'media_bulk_journal' AND column_name = 'media_id') AS journal_media_id_nullable,
  EXISTS (SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.media_bulk_journal'::regclass AND contype = 'f'
       AND confrelid = 'public.media_tracker'::regclass AND confdeltype = 'n')                     AS journal_fk_set_null,
  NOT EXISTS (SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.media_bulk_journal'::regclass AND contype = 'f'
       AND confrelid = 'public.media_tracker'::regclass AND confdeltype = 'c')                     AS journal_fk_cascade_gone,
  (has_column_privilege('authenticated', 'public.media_bulk_journal', 'undone_at', 'UPDATE')
     AND NOT has_column_privilege('authenticated', 'public.media_bulk_journal', 'media_id', 'UPDATE')
     AND NOT has_column_privilege('authenticated', 'public.media_bulk_journal', 'after', 'UPDATE')
     AND NOT has_table_privilege('authenticated', 'public.media_bulk_journal', 'DELETE'))          AS journal_grants_ok,
  current_setting('m33.log_before', true)::bigint                                                  AS log_rows_before,
  (SELECT count(*) FROM public.media_progress_log)                                                 AS log_rows_after,
  current_setting('m33.journal_before', true)::bigint                                              AS journal_rows_before,
  (SELECT count(*) FROM public.media_bulk_journal)                                                 AS journal_rows_after,
  (SELECT count(*) FROM public.media_progress_log WHERE field = 'status')                          AS status_rows;
