-- ============================================================================
-- 31 · Media: his own categories, a show-structure link, and per-part progress
--
-- What it ADDS:
--   · media_categories  NEW table: the categories he creates (e.g. Donghua).
--                       The eight built-ins (Manga, Manhwa, Manhua, Anime,
--                       Series, KDrama, JDrama, Movie) stay in code
--                       (src/lib/media-types.ts) and are NOT rows here.
--                       Each row: name, kind (how progress counts: chapters |
--                       episodes = season + episode | one-shot), family (what
--                       the sources call it: comic | anime | screen | novel |
--                       other, which decides where search looks; other = no
--                       source fits, so no search: a plain entry by name with
--                       his own cover), origin (optional country
--                       codes, e.g. {CN} for Donghua), tone (its colour), order.
--                       Owner-only RLS.
--   · media_tracker.structure_source / structure_id  NEW nullable columns: a
--                       second, optional link to the source that knows the
--                       SHOW's seasons (TMDB or TVmaze), beside the existing
--                       link (source / source_id, e.g. AniList for art). Both
--                       set or both empty.
--   · media_tracker.part_progress  NEW nullable JSONB: progress per PART of a
--                       show ({"tmdb:s2": 12, "anilist:12345": 0}), written only
--                       for a part he touches. Absent = implied by the cursor
--                       (current_season / current_episode stay as they are).
--                       Guard: an object or NULL, nothing more.
--   · media_progress_log.part_key  NEW nullable TEXT: which part a History row
--                       moved. field stays 'current_episode', so the log's
--                       field CHECK is untouched; still append-only (its
--                       table-level INSERT grant covers the new column, and
--                       UPDATE / DELETE stay revoked).
-- What it CHANGES (two CHECK swaps, guarded the same way 29 did for status):
--   · media_tracker.type CHECK: the fixed eight-name list is replaced by
--     "any name 1–40 characters", so a row can carry a category of his own.
--     Every existing value is one of the eight, so every row still passes.
--   · media_bulk_journal.kind CHECK: WIDENED from link | import | cover to also
--     allow 'category' (renaming one of his categories rewrites type on its
--     titles: a bulk write, journaled so it can be undone). Every existing kind
--     stays allowed; grants unchanged (still only undone_at is updatable).
--
-- NO ROW IS TOUCHED. No UPDATE, no DELETE, no DROP of a table or column. His
-- media_tracker rows keep their type strings, links and progress exactly as
-- they are; nothing is relinked. media_metadata is not changed (its own type
-- CHECK stays: it is the legacy cache, and a custom category never uses it).
--
-- Run order: after 30_media_covers_bucket.sql. Paste the whole file into the
-- Supabase SQL editor. Idempotent (IF NOT EXISTS / guarded DO blocks): safe
-- to re-run, a re-run changes nothing.
-- ONE EXPLICIT TRANSACTION: everything that changes anything sits between
-- BEGIN and COMMIT below, so it doesn't depend on how the editor batches a
-- paste. If ANY statement fails (the pre-check RAISEs on purpose), Postgres
-- stops there, nothing after it runs, and the transaction rolls back: an error
-- on screen means NOTHING was changed. Paste and run the WHOLE file, never a
-- selection of it.
-- BEFORE: a same-day backup (npm run backup:media, and Settings → Data export).
--
-- PRE-FLIGHT (read-only, optional; prints no title):
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conrelid = 'public.media_tracker'::regclass AND contype = 'c';
--   SELECT type, count(*) FROM public.media_tracker GROUP BY 1 ORDER BY 2 DESC;
--
-- VERIFY: the SELECT at the end prints ONE row (the SQL editor shows only the
-- last result). Expect:
--   categories_table true · categories_rls true · categories_policies 4
--   families_include_novel_other true · structure_columns 2
--   part_columns 2 · log_grants_ok true (insert yes, update / delete no)
--   journal_kind_category true · journal_grants_ok true (only undone_at) · old_type_check_gone true · new_type_check_present true
--   media_rows_before = media_rows_after (no row added or removed)
--   rows_failing_new_type_check 0 · structure_set 0 (nothing linked yet)
--   part_progress_set 0 · log_rows_with_part 0
-- ============================================================================

BEGIN;

-- Fail fast instead of queueing behind a long transaction and freezing the app.
SET LOCAL lock_timeout = '5s';

-- The row count before anything runs, carried past COMMIT to the final check in
-- a session setting (is_local = false). It lives only as long as this editor
-- session, and a rollback discards it with everything else.
DO $$
BEGIN
  PERFORM set_config('m31.rows_before', (SELECT count(*) FROM public.media_tracker)::text, false);
END
$$;

-- ---------------------------------------------------------------------------
-- 0. Pre-check: every existing type must fit the new rule (section 3).
--    Otherwise stop here, loudly, before anything changes.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  bad INTEGER;
BEGIN
  SELECT count(*) INTO bad FROM public.media_tracker
   WHERE type IS NOT NULL AND length(btrim(type)) NOT BETWEEN 1 AND 40;
  IF bad > 0 THEN
    RAISE EXCEPTION '31: % media_tracker row(s) have a type the new check would reject; nothing was changed', bad;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 1. media_categories: his own categories
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.media_categories (
  id          BIGSERIAL PRIMARY KEY,
  user_id     UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL,
  family      TEXT NOT NULL,
  origin      TEXT[],
  tone        TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT media_categories_name_check
    CHECK (length(btrim(name)) BETWEEN 1 AND 40),
  -- A category of his own can't shadow a built-in one.
  CONSTRAINT media_categories_not_builtin_check
    CHECK (lower(btrim(name)) NOT IN ('manga', 'manhwa', 'manhua', 'anime', 'series', 'kdrama', 'jdrama', 'movie')),
  CONSTRAINT media_categories_kind_check
    CHECK (kind IN ('chapters', 'episodes', 'one-shot')),
  CONSTRAINT media_categories_family_check
    CHECK (family IN ('comic', 'anime', 'screen', 'novel', 'other')),
  CONSTRAINT media_categories_origin_check
    CHECK (origin IS NULL OR (cardinality(origin) BETWEEN 1 AND 5
           AND array_to_string(origin, ',') ~ '^[A-Z]{2}(,[A-Z]{2})*$')),
  CONSTRAINT media_categories_tone_check
    CHECK (tone IS NULL OR tone IN ('sky', 'violet', 'rose', 'amber', 'blue', 'red', 'emerald', 'teal', 'neutral'))
);

-- One name per account, ignoring case and stray spaces.
CREATE UNIQUE INDEX IF NOT EXISTS media_categories_user_name_key
  ON public.media_categories (user_id, lower(btrim(name)));

ALTER TABLE public.media_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS media_categories_select_own ON public.media_categories;
CREATE POLICY media_categories_select_own ON public.media_categories
  FOR SELECT USING (user_id = auth.uid());
DROP POLICY IF EXISTS media_categories_insert_own ON public.media_categories;
CREATE POLICY media_categories_insert_own ON public.media_categories
  FOR INSERT WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS media_categories_update_own ON public.media_categories;
CREATE POLICY media_categories_update_own ON public.media_categories
  FOR UPDATE USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS media_categories_delete_own ON public.media_categories;
CREATE POLICY media_categories_delete_own ON public.media_categories
  FOR DELETE USING (user_id = auth.uid());

-- Signed-in only: Supabase default-grants new tables to anon, so take them away.
REVOKE ALL ON public.media_categories FROM anon;

-- ---------------------------------------------------------------------------
-- 2. media_tracker: the show-structure link (TMDB / TVmaze), optional
-- ---------------------------------------------------------------------------
ALTER TABLE public.media_tracker ADD COLUMN IF NOT EXISTS structure_source TEXT;
ALTER TABLE public.media_tracker ADD COLUMN IF NOT EXISTS structure_id TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_tracker_structure_source_check') THEN
    ALTER TABLE public.media_tracker ADD CONSTRAINT media_tracker_structure_source_check
      CHECK (structure_source IS NULL OR structure_source IN ('tmdb', 'tvmaze'));
  END IF;
  -- Both set or both empty: a structure link must say what it points at.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_tracker_structure_pair_check') THEN
    ALTER TABLE public.media_tracker ADD CONSTRAINT media_tracker_structure_pair_check
      CHECK ((structure_source IS NULL) = (structure_id IS NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_tracker_structure_id_check') THEN
    ALTER TABLE public.media_tracker ADD CONSTRAINT media_tracker_structure_id_check
      CHECK (structure_id IS NULL OR structure_id ~ '^[0-9]{1,10}$');
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 3. media_tracker.type: any category name, not a fixed list
-- ---------------------------------------------------------------------------
-- Found by COLUMN, not by name (prod's media_tracker predates every file in
-- git, so the old CHECK's name is unknown): every single-column CHECK on `type`
-- that still lists the built-ins (it mentions 'KDrama') is dropped, then the
-- length check is added unless one already exists. Section 0 proved every
-- existing value fits; a re-run finds nothing to drop and adds nothing.
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
    WHERE con.conrelid = 'public.media_tracker'::regclass
      AND con.contype = 'c'
      AND a.attname = 'type'
      AND array_length(con.conkey, 1) = 1
      AND pg_get_constraintdef(con.oid) LIKE '%KDrama%'
  LOOP
    EXECUTE format('ALTER TABLE public.media_tracker DROP CONSTRAINT %I', c.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
    WHERE con.conrelid = 'public.media_tracker'::regclass
      AND con.contype = 'c'
      AND a.attname = 'type'
      AND array_length(con.conkey, 1) = 1
      AND pg_get_constraintdef(con.oid) LIKE '%length%'
  ) THEN
    ALTER TABLE public.media_tracker ADD CONSTRAINT media_tracker_type_name_check
      CHECK (type IS NULL OR length(btrim(type)) BETWEEN 1 AND 40);
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Per-part progress (a show's seasons, specials, ONAs, movies)
-- ---------------------------------------------------------------------------
-- New nullable columns: every existing row reads NULL = "no part touched",
-- and its cursor (current_season / current_episode) keeps meaning what it
-- means today. The guards stay light on purpose so the UI can still move.
ALTER TABLE public.media_tracker ADD COLUMN IF NOT EXISTS part_progress JSONB;
ALTER TABLE public.media_progress_log ADD COLUMN IF NOT EXISTS part_key TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_tracker_part_progress_check') THEN
    ALTER TABLE public.media_tracker ADD CONSTRAINT media_tracker_part_progress_check
      CHECK (part_progress IS NULL OR jsonb_typeof(part_progress) = 'object');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_progress_log_part_key_check') THEN
    ALTER TABLE public.media_progress_log ADD CONSTRAINT media_progress_log_part_key_check
      CHECK (part_key IS NULL OR length(part_key) BETWEEN 1 AND 80);
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 5. media_bulk_journal.kind: also 'category' (widen only)
-- ---------------------------------------------------------------------------
-- 29 declared the check inline, so it is found by COLUMN, like section 3: any
-- single-column CHECK on `kind` that lists 'cover' but not 'category' is the
-- old one and is dropped; the wider one is added unless it already exists.
-- The new list is a superset, so every existing journal row still passes. A
-- re-run finds nothing to drop and adds nothing.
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
      AND pg_get_constraintdef(con.oid) LIKE '%cover%'
      AND pg_get_constraintdef(con.oid) NOT LIKE '%category%'
  LOOP
    EXECUTE format('ALTER TABLE public.media_bulk_journal DROP CONSTRAINT %I', c.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.media_bulk_journal'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%category%'
  ) THEN
    ALTER TABLE public.media_bulk_journal ADD CONSTRAINT media_bulk_journal_kind_check
      CHECK (kind IN ('link', 'import', 'cover', 'category'));
  END IF;
END
$$;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verify, after COMMIT (read-only; one row; expected values are in the header)
-- ---------------------------------------------------------------------------
SELECT
  (to_regclass('public.media_categories') IS NOT NULL)                                           AS categories_table,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.media_categories'::regclass)            AS categories_rls,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'media_categories') AS categories_policies,
  EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_categories_family_check'
     AND pg_get_constraintdef(oid) LIKE '%novel%' AND pg_get_constraintdef(oid) LIKE '%other%')     AS families_include_novel_other,
  (SELECT count(*) FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'media_tracker'
       AND column_name IN ('structure_source', 'structure_id'))                                    AS structure_columns,
  (SELECT count(*) FROM information_schema.columns
     WHERE table_schema = 'public'
       AND ((table_name = 'media_tracker' AND column_name = 'part_progress')
         OR (table_name = 'media_progress_log' AND column_name = 'part_key')))                     AS part_columns,
  (has_column_privilege('authenticated', 'public.media_progress_log', 'part_key', 'INSERT')
     AND NOT has_column_privilege('authenticated', 'public.media_progress_log', 'part_key', 'UPDATE')
     AND NOT has_table_privilege('authenticated', 'public.media_progress_log', 'DELETE'))          AS log_grants_ok,
  (SELECT count(*) = 1 FROM pg_constraint
     WHERE conrelid = 'public.media_bulk_journal'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%category%' AND pg_get_constraintdef(oid) LIKE '%cover%'
       AND pg_get_constraintdef(oid) LIKE '%import%' AND pg_get_constraintdef(oid) LIKE '%link%')
   AND NOT EXISTS (SELECT 1 FROM pg_constraint con
     JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
     WHERE con.conrelid = 'public.media_bulk_journal'::regclass AND con.contype = 'c'
       AND a.attname = 'kind' AND pg_get_constraintdef(con.oid) NOT LIKE '%category%')            AS journal_kind_category,
  (has_column_privilege('authenticated', 'public.media_bulk_journal', 'undone_at', 'UPDATE')
     AND NOT has_column_privilege('authenticated', 'public.media_bulk_journal', 'kind', 'UPDATE')
     AND NOT has_column_privilege('authenticated', 'public.media_bulk_journal', 'after', 'UPDATE')
     AND NOT has_table_privilege('authenticated', 'public.media_bulk_journal', 'DELETE'))          AS journal_grants_ok,
  NOT EXISTS (SELECT 1 FROM pg_constraint con
     JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
     WHERE con.conrelid = 'public.media_tracker'::regclass AND con.contype = 'c'
       AND a.attname = 'type' AND pg_get_constraintdef(con.oid) LIKE '%KDrama%')                   AS old_type_check_gone,
  EXISTS (SELECT 1 FROM pg_constraint con
     JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
     WHERE con.conrelid = 'public.media_tracker'::regclass AND con.contype = 'c'
       AND a.attname = 'type' AND pg_get_constraintdef(con.oid) LIKE '%length%')                   AS new_type_check_present,
  current_setting('m31.rows_before', true)::bigint                                                 AS media_rows_before,
  (SELECT count(*) FROM public.media_tracker)                                                      AS media_rows_after,
  (SELECT count(*) FROM public.media_tracker
     WHERE type IS NOT NULL AND length(btrim(type)) NOT BETWEEN 1 AND 40)                          AS rows_failing_new_type_check,
  (SELECT count(*) FROM public.media_tracker WHERE structure_source IS NOT NULL)                    AS structure_set,
  (SELECT count(*) FROM public.media_tracker WHERE part_progress IS NOT NULL)                       AS part_progress_set,
  (SELECT count(*) FROM public.media_progress_log WHERE part_key IS NOT NULL)                       AS log_rows_with_part;
