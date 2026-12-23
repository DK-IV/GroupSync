-- ============================================================================
-- GroupSync Realtime Live-Updates Migration (Supabase)
-- ============================================================================
-- Safe & idempotent: enables Supabase Realtime (`supabase_realtime`
-- publication) and sets `REPLICA IDENTITY FULL` on all 6 collaborative tables
-- so INSERT, UPDATE, and filtered DELETE events (e.g., `event_id=eq.<uuid>`)
-- push live to every connected participant without requiring manual refreshes.
--
-- Run this script in your Supabase SQL Editor AFTER:
--   1. supabase_schema.sql
--   2. supabase_module_b.sql
--   3. supabase_security_and_schema_fix.sql
-- (Optional: supabase_agenda_checklist_migration.sql, supabase_calendar_submission_migration.sql)
-- ============================================================================

DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'events',
    'participants',
    'calendar_blocks',
    'brainstorm_ideas',
    'idea_votes',
    'agenda_items'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables
  LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL THEN
      -- Ensure WAL records for UPDATE/DELETE include full row data (including event_id)
      -- so filtered Supabase Realtime subscriptions never silently drop DELETE events.
      EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', v_table);

      -- Add table to the supabase_realtime publication if not already published.
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      EXCEPTION
        WHEN duplicate_object THEN
          NULL;
      END;
    ELSE
      RAISE NOTICE 'Skipping missing table public.%', v_table;
    END IF;
  END LOOP;
END;
$$;

-- ============================================================================
-- Verification Output (inspect in Supabase SQL Editor results grid)
-- ============================================================================
SELECT
  t.table_name AS tablename,
  COALESCE(pt.schemaname, 'not_published') AS schemaname,
  (pt.tablename IS NOT NULL) AS in_supabase_realtime,
  CASE c.relreplident
    WHEN 'f' THEN 'FULL'
    WHEN 'd' THEN 'DEFAULT'
    WHEN 'i' THEN 'INDEX'
    WHEN 'n' THEN 'NOTHING'
    ELSE c.relreplident::TEXT
  END AS replica_identity
FROM unnest(ARRAY[
  'events',
  'participants',
  'calendar_blocks',
  'brainstorm_ideas',
  'idea_votes',
  'agenda_items'
]) AS t(table_name)
LEFT JOIN pg_publication_tables pt
  ON pt.pubname = 'supabase_realtime'
 AND pt.schemaname = 'public'
 AND pt.tablename = t.table_name
LEFT JOIN pg_class c
  ON c.oid = to_regclass('public.' || t.table_name)
ORDER BY t.table_name;
