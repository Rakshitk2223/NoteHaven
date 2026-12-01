-- ============================================================================
-- 31 · Media: his own categories, and a show-structure link for anime
--
-- What it ADDS:
--   · media_categories  NEW table: the categories he creates (e.g. Donghua).
--                       The eight built-ins (Manga, Manhwa, Manhua, Anime,
--                       Series, KDrama, JDrama, Movie) stay in code
--                       (src/lib/media-types.ts) and are NOT rows here.
--                       Each row: name, kind (how progress counts: chapters |
--                       episodes = season + episode | one-shot), family (what
--                       the sources call it: comic | anime | screen, which
--                       decides where search looks), origin (optional country
--                       codes, e.g. {CN} for Donghua), tone (its colour), order.
--                       Owner-only RLS.
--   · media_tracker.structure_source / structure_id  NEW nullable columns: a
--                       second, optional link to the source that knows the
--                       SHOW's seasons (TMDB or TVmaze), beside the existing
--                       link (source / source_id, e.g. AniList for art). Both
--                       set or both empty.
-- What it CHANGES (the one non-ADD, guarded the same way 29 did for status):
--   · media_tracker.type CHECK: the fixed eight-name list is replaced by
--     "any name 1–40 characters", so a row can carry a category of his own.
--     Every existing value is one of the eight, so every row still passes.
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
--   structure_columns 2 · old_type_check_gone true · new_type_check_present true
--   media_rows_before = media_rows_after (no row added or removed)
--   rows_failing_new_type_check 0 · structure_set 0 (nothing linked yet)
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
    CHECK (family IN ('comic', 'anime', 'screen')),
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

COMMIT;

-- ---------------------------------------------------------------------------
-- Verify, after COMMIT (read-only; one row; expected values are in the header)
-- ---------------------------------------------------------------------------
SELECT
  (to_regclass('public.media_categories') IS NOT NULL)                                           AS categories_table,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.media_categories'::regclass)            AS categories_rls,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'media_categories') AS categories_policies,
  (SELECT count(*) FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'media_tracker'
       AND column_name IN ('structure_source', 'structure_id'))                                    AS structure_columns,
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
  (SELECT count(*) FROM public.media_tracker WHERE structure_source IS NOT NULL)                    AS structure_set;
