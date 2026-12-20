-- ============================================================================
-- 35 · Media: the wall's source facts in ONE read, started alongside the wall
--
-- What it ADDS:
--   · public.get_wall_source_facts()  NEW function, SECURITY INVOKER, STABLE.
--     Returns, for every title of HIS that is linked, the source facts the wall
--     judges links with (title, alt_titles, country, format, medium,
--     latest_chapter), one row per (source, source_id).
--     It is a plain join of his own media_tracker rows (his own-rows RLS
--     applies, because it runs as him) with media_source_meta (public-read).
--     It needs nothing from the client, so the app can call it at the same
--     moment it starts loading the wall instead of after: on a cold open, that
--     removes the serial "tracker pages → 11 source_meta reads" step
--     (~0.6 s measured on his library at 4× CPU + Fast 4G).
--
-- NO ROW IS TOUCHED. No table, column, policy or grant on a table changes.
-- EXECUTE is granted to authenticated only (not anon, not PUBLIC).
--
-- The app works before AND after this paste: before it, the call answers
-- "function not found" and the app reads the facts the old way (chunked
-- selects); after it, the facts arrive in one round trip, identical rows.
--
-- Run order: after 34_media_merge.sql. Paste the WHOLE file into the Supabase
-- SQL editor. Idempotent (CREATE OR REPLACE + REVOKE/GRANT): a re-run changes
-- nothing. ONE EXPLICIT TRANSACTION: an error on screen means NOTHING changed.
-- No backup needed (no data is written), though one never hurts.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.get_wall_source_facts()
RETURNS TABLE (
  source         TEXT,
  source_id      TEXT,
  title          TEXT,
  alt_titles     TEXT[],
  country        TEXT,
  format         TEXT,
  medium         TEXT,
  latest_chapter NUMERIC
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT m.source, m.source_id, m.title, m.alt_titles, m.country, m.format, m.medium, m.latest_chapter
    FROM public.media_source_meta m
   WHERE (m.source, m.source_id) IN (
     SELECT t.source, t.source_id
       FROM public.media_tracker t
      WHERE t.user_id = auth.uid()
        AND t.link_status = 'linked'
        AND t.source IS NOT NULL
        AND t.source_id IS NOT NULL
   );
$$;

REVOKE ALL ON FUNCTION public.get_wall_source_facts() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_wall_source_facts() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_wall_source_facts() TO authenticated;

COMMIT;

-- VERIFY (read-only; counts only, prints no title). Run signed in as him in
-- the app, or here, where auth.uid() is null and the function returns 0 rows:
--   SELECT proname, prosecdef AS security_definer, provolatile
--     FROM pg_proc WHERE proname = 'get_wall_source_facts';
--   -- expected: one row, security_definer = false, provolatile = 's'
--   SELECT has_function_privilege('anon', 'public.get_wall_source_facts()', 'EXECUTE') AS anon_can,
--          has_function_privilege('authenticated', 'public.get_wall_source_facts()', 'EXECUTE') AS user_can;
--   -- expected: anon_can = false, user_can = true
