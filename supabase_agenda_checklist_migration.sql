-- ============================================================================
-- GroupSync Module 3 Agenda Checklist Migration
-- ============================================================================
-- Safe & idempotent: upgrades `public.agenda_items` from a rigid timeline into
-- an interactive meeting/event checklist supporting Brainstorm picks, custom
-- quick-add tasks, optional item notes, and live group completion checkoffs.
-- Run this script in your Supabase SQL Editor AFTER running
-- `supabase_security_and_schema_fix.sql`.
-- ============================================================================

-- 1. Allow standalone quick-add checklist items (not strictly tied to idea_id)
ALTER TABLE public.agenda_items
  ALTER COLUMN idea_id DROP NOT NULL;

ALTER TABLE public.agenda_items
  ADD COLUMN IF NOT EXISTS custom_title TEXT;

ALTER TABLE public.agenda_items
  ADD COLUMN IF NOT EXISTS notes TEXT;

ALTER TABLE public.agenda_items
  ADD COLUMN IF NOT EXISTS is_completed BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.agenda_items
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

ALTER TABLE public.agenda_items
  ADD COLUMN IF NOT EXISTS completed_by_name TEXT;

ALTER TABLE public.agenda_items
  DROP CONSTRAINT IF EXISTS agenda_items_title_or_idea_check;

ALTER TABLE public.agenda_items
  ADD CONSTRAINT agenda_items_title_or_idea_check
  CHECK (
    idea_id IS NOT NULL
    OR (custom_title IS NOT NULL AND BTRIM(custom_title) <> '')
  );

-- 2. RPC allowing any joined session member to check off checklist items live
--    (even when structure editing is locked in View-Only / Finalized mode),
--    while preventing non-members from modifying anything and preventing
--    restricted members from altering item titles, order, or deletions.
CREATE OR REPLACE FUNCTION public.toggle_agenda_item_completion(
  p_item_id UUID,
  p_is_completed BOOLEAN
)
RETURNS TABLE (
  id UUID,
  is_completed BOOLEAN,
  completed_at TIMESTAMPTZ,
  completed_by_name TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_event_id UUID;
  v_actor_name TEXT;
  v_row RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED: Please join the planning session before checking off items.';
  END IF;

  SELECT ai.event_id INTO v_event_id
  FROM public.agenda_items ai
  WHERE ai.id = p_item_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'AGENDA_ITEM_NOT_FOUND: This checklist item no longer exists.';
  END IF;

  IF NOT public.is_event_member(v_event_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only joined session members can check off checklist items.';
  END IF;

  SELECT COALESCE(
    NULLIF(BTRIM(p.guest_name), ''),
    NULLIF(BTRIM(u.display_name), ''),
    'Participant'
  )
  INTO v_actor_name
  FROM public.users u
  LEFT JOIN public.participants p
    ON p.event_id = v_event_id AND p.user_id = u.id
  WHERE u.id = v_uid
  LIMIT 1;

  IF v_actor_name IS NULL THEN
    SELECT NULLIF(BTRIM(p.guest_name), '')
    INTO v_actor_name
    FROM public.participants p
    WHERE p.event_id = v_event_id AND p.user_id = v_uid
    LIMIT 1;
  END IF;

  v_actor_name := COALESCE(v_actor_name, 'Participant');

  UPDATE public.agenda_items ai
  SET is_completed = COALESCE(p_is_completed, FALSE),
      completed_at = CASE WHEN COALESCE(p_is_completed, FALSE) THEN now() ELSE NULL END,
      completed_by_name = CASE WHEN COALESCE(p_is_completed, FALSE) THEN v_actor_name ELSE NULL END
  WHERE ai.id = p_item_id
  RETURNING ai.id, ai.is_completed, ai.completed_at, ai.completed_by_name
  INTO v_row;

  RETURN QUERY SELECT v_row.id, v_row.is_completed, v_row.completed_at, v_row.completed_by_name;
END;
$$;

GRANT EXECUTE ON FUNCTION public.toggle_agenda_item_completion(UUID, BOOLEAN) TO authenticated;
