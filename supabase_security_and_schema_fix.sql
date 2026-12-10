-- ============================================================================
-- GroupSync Security Hardening & Schema Reconciliation Migration
-- ============================================================================
-- Safe & idempotent: can be run on an existing Supabase database without
-- dropping user data. Run this entire script in your Supabase SQL Editor.
-- ============================================================================

-- 1. Reconcile public.events columns & constraints
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS start_date DATE;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS end_date DATE;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS agenda_date DATE;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS agenda_start_time TEXT;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS agenda_end_time TEXT;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS default_permission TEXT DEFAULT 'full_edit';

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_status_check;
ALTER TABLE public.events
  ADD CONSTRAINT events_status_check
  CHECK (status IN ('planning', 'planned', 'finalized', 'archived'));

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_default_permission_check;
ALTER TABLE public.events
  ADD CONSTRAINT events_default_permission_check
  CHECK (default_permission IN ('full_edit', 'suggestion', 'view_only'));

UPDATE public.events
SET default_permission = 'full_edit'
WHERE default_permission IS NULL;

-- 2. Reconcile public.participants (deduplicate existing rows & enforce uniqueness)
DO $$
DECLARE
  dup RECORD;
  keep_id UUID;
BEGIN
  FOR dup IN
    SELECT event_id, user_id
    FROM public.participants
    WHERE user_id IS NOT NULL
    GROUP BY event_id, user_id
    HAVING COUNT(*) > 1
  LOOP
    SELECT id INTO keep_id
    FROM public.participants
    WHERE event_id = dup.event_id AND user_id = dup.user_id
    ORDER BY joined_at ASC, id ASC
    LIMIT 1;

    -- Re-point child records to the kept participant before removing duplicates
    UPDATE public.calendar_blocks
    SET participant_id = keep_id
    WHERE event_id = dup.event_id
      AND participant_id IN (
        SELECT id FROM public.participants
        WHERE event_id = dup.event_id AND user_id = dup.user_id AND id <> keep_id
      );

    UPDATE public.brainstorm_ideas
    SET participant_id = keep_id
    WHERE event_id = dup.event_id
      AND participant_id IN (
        SELECT id FROM public.participants
        WHERE event_id = dup.event_id AND user_id = dup.user_id AND id <> keep_id
      );

    DELETE FROM public.idea_votes
    WHERE event_id = dup.event_id
      AND participant_id IN (
        SELECT id FROM public.participants
        WHERE event_id = dup.event_id AND user_id = dup.user_id AND id <> keep_id
      );

    DELETE FROM public.participants
    WHERE event_id = dup.event_id AND user_id = dup.user_id AND id <> keep_id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_event_user
  ON public.participants(event_id, user_id)
  WHERE user_id IS NOT NULL;

-- 3. Reconcile public.calendar_blocks time sanity constraint
DO $$
BEGIN
  ALTER TABLE public.calendar_blocks
    ADD CONSTRAINT calendar_blocks_time_order_check
    CHECK (end_time > start_time) NOT VALID;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 4. Reconcile public.idea_votes column name (rank_position -> rank_value)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'idea_votes' AND column_name = 'rank_position'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'idea_votes' AND column_name = 'rank_value'
  ) THEN
    ALTER TABLE public.idea_votes RENAME COLUMN rank_position TO rank_value;
  END IF;
END $$;

-- 5. Ensure public.agenda_items table exists
CREATE TABLE IF NOT EXISTS public.agenda_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  idea_id UUID NOT NULL REFERENCES public.brainstorm_ideas(id) ON DELETE CASCADE,
  duration_mins INTEGER NOT NULL DEFAULT 60 CHECK (duration_mins > 0 AND duration_mins <= 1440),
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

-- ============================================================================
-- 6. SECURITY DEFINER Helper Functions (prevent RLS infinite recursion)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_event_host(p_event_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.events
    WHERE id = p_event_id
      AND host_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.is_event_member(p_event_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.participants
    WHERE event_id = p_event_id
      AND user_id = auth.uid()
  ) OR public.is_event_host(p_event_id);
$$;

CREATE OR REPLACE FUNCTION public.can_contribute_to_event(p_event_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_event_host(p_event_id) OR EXISTS (
    SELECT 1
    FROM public.participants
    WHERE event_id = p_event_id
      AND user_id = auth.uid()
      AND permission_level IN ('full_edit', 'suggestion')
  );
$$;

CREATE OR REPLACE FUNCTION public.can_edit_event_agenda(p_event_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_event_host(p_event_id) OR EXISTS (
    SELECT 1
    FROM public.participants
    WHERE event_id = p_event_id
      AND user_id = auth.uid()
      AND permission_level = 'full_edit'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_my_participant(p_participant_id UUID, p_event_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.participants
    WHERE id = p_participant_id
      AND event_id = p_event_id
      AND user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.shares_event_with_user(p_target_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_target_user_id = auth.uid() OR EXISTS (
    SELECT 1
    FROM public.events e
    WHERE (
      e.host_id = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.participants p_me
        WHERE p_me.event_id = e.id AND p_me.user_id = auth.uid()
      )
    )
    AND (
      e.host_id = p_target_user_id
      OR EXISTS (
        SELECT 1 FROM public.participants p_other
        WHERE p_other.event_id = e.id AND p_other.user_id = p_target_user_id
      )
    )
  );
$$;

-- ============================================================================
-- 7. Database Triggers for Column-Level Integrity
-- ============================================================================

-- Prevent non-host full_edit members from modifying host-only event fields
CREATE OR REPLACE FUNCTION public.protect_event_host_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS DISTINCT FROM OLD.host_id THEN
    IF NEW.host_id IS DISTINCT FROM OLD.host_id
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.start_date IS DISTINCT FROM OLD.start_date
       OR NEW.end_date IS DISTINCT FROM OLD.end_date
       OR NEW.image_url IS DISTINCT FROM OLD.image_url
       OR NEW.default_permission IS DISTINCT FROM OLD.default_permission THEN
      RAISE EXCEPTION 'Only the event host can modify event details and permissions.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_event_host_fields ON public.events;
CREATE TRIGGER trg_protect_event_host_fields
  BEFORE UPDATE ON public.events
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_event_host_fields();

-- Enforce event default_permission when non-hosts join an event
CREATE OR REPLACE FUNCTION public.enforce_participant_default_permission()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_host_id UUID;
  v_default_perm TEXT;
BEGIN
  SELECT host_id, default_permission
  INTO v_host_id, v_default_perm
  FROM public.events
  WHERE id = NEW.event_id;

  IF NEW.user_id IS NOT NULL AND NEW.user_id = v_host_id THEN
    NEW.permission_level := 'full_edit';
  ELSE
    NEW.permission_level := COALESCE(v_default_perm, 'full_edit');
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_participant_default_permission ON public.participants;
CREATE TRIGGER trg_enforce_participant_default_permission
  BEFORE INSERT ON public.participants
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_participant_default_permission();

-- ============================================================================
-- 8. Enable RLS & Replace Permissive Policies
-- ============================================================================

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brainstorm_ideas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.idea_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_items ENABLE ROW LEVEL SECURITY;

-- Drop all existing policies on GroupSync tables (handles custom/old names safely)
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'users',
        'events',
        'participants',
        'calendar_blocks',
        'brainstorm_ideas',
        'idea_votes',
        'agenda_items'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;

-- public.users policies
CREATE POLICY "Users can view self and co-participants"
  ON public.users FOR SELECT TO authenticated
  USING (public.shares_event_with_user(id));

CREATE POLICY "Users can insert own profile"
  ON public.users FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = id);

CREATE POLICY "Users can update own profile"
  ON public.users FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- public.events policies
-- Note: Public SELECT allows invite links (/events/<uuid>) to render event info before
-- an anonymous guest completes onboarding. UUIDv4 event IDs act as capability tokens.
CREATE POLICY "Anyone with event UUID can read event"
  ON public.events FOR SELECT
  USING (true);

CREATE POLICY "Authenticated users can create own events"
  ON public.events FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = host_id);

CREATE POLICY "Full-edit members and host can update event"
  ON public.events FOR UPDATE TO authenticated
  USING (public.can_edit_event_agenda(id))
  WITH CHECK (public.can_edit_event_agenda(id));

CREATE POLICY "Only host can delete event"
  ON public.events FOR DELETE TO authenticated
  USING (auth.uid() = host_id);

-- public.participants policies
CREATE POLICY "Event members can view participants"
  ON public.participants FOR SELECT TO authenticated
  USING (public.is_event_member(event_id));

CREATE POLICY "Users can join events as themselves"
  ON public.participants FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Only host can update participant permissions"
  ON public.participants FOR UPDATE TO authenticated
  USING (public.is_event_host(event_id))
  WITH CHECK (public.is_event_host(event_id));

CREATE POLICY "Users can leave or host can remove participants"
  ON public.participants FOR DELETE TO authenticated
  USING (auth.uid() = user_id OR public.is_event_host(event_id));

-- public.calendar_blocks policies
CREATE POLICY "Event members can view calendar blocks"
  ON public.calendar_blocks FOR SELECT TO authenticated
  USING (public.is_event_member(event_id));

CREATE POLICY "Contributors can insert own calendar blocks"
  ON public.calendar_blocks FOR INSERT TO authenticated
  WITH CHECK (
    public.is_my_participant(participant_id, event_id)
    AND public.can_contribute_to_event(event_id)
  );

CREATE POLICY "Contributors can update own calendar blocks"
  ON public.calendar_blocks FOR UPDATE TO authenticated
  USING (
    public.is_my_participant(participant_id, event_id)
    AND public.can_contribute_to_event(event_id)
  )
  WITH CHECK (
    public.is_my_participant(participant_id, event_id)
    AND public.can_contribute_to_event(event_id)
  );

CREATE POLICY "Contributors or host can delete calendar blocks"
  ON public.calendar_blocks FOR DELETE TO authenticated
  USING (
    (
      public.is_my_participant(participant_id, event_id)
      AND public.can_contribute_to_event(event_id)
    )
    OR public.is_event_host(event_id)
  );

-- public.brainstorm_ideas policies
CREATE POLICY "Event members can view brainstorm ideas"
  ON public.brainstorm_ideas FOR SELECT TO authenticated
  USING (public.is_event_member(event_id));

CREATE POLICY "Contributors can insert own brainstorm ideas"
  ON public.brainstorm_ideas FOR INSERT TO authenticated
  WITH CHECK (
    public.is_my_participant(participant_id, event_id)
    AND public.can_contribute_to_event(event_id)
  );

CREATE POLICY "Author or host can update brainstorm ideas"
  ON public.brainstorm_ideas FOR UPDATE TO authenticated
  USING (
    (
      public.is_my_participant(participant_id, event_id)
      AND public.can_contribute_to_event(event_id)
    )
    OR public.is_event_host(event_id)
  )
  WITH CHECK (
    (
      public.is_my_participant(participant_id, event_id)
      AND public.can_contribute_to_event(event_id)
    )
    OR public.is_event_host(event_id)
  );

CREATE POLICY "Author or host can delete brainstorm ideas"
  ON public.brainstorm_ideas FOR DELETE TO authenticated
  USING (
    (
      public.is_my_participant(participant_id, event_id)
      AND public.can_contribute_to_event(event_id)
    )
    OR public.is_event_host(event_id)
  );

-- public.idea_votes policies
CREATE POLICY "Event members can view votes"
  ON public.idea_votes FOR SELECT TO authenticated
  USING (public.is_event_member(event_id));

CREATE POLICY "Contributors can insert own votes"
  ON public.idea_votes FOR INSERT TO authenticated
  WITH CHECK (
    public.is_my_participant(participant_id, event_id)
    AND public.can_contribute_to_event(event_id)
  );

CREATE POLICY "Contributors can update own votes"
  ON public.idea_votes FOR UPDATE TO authenticated
  USING (
    public.is_my_participant(participant_id, event_id)
    AND public.can_contribute_to_event(event_id)
  )
  WITH CHECK (
    public.is_my_participant(participant_id, event_id)
    AND public.can_contribute_to_event(event_id)
  );

CREATE POLICY "Contributors can delete own votes"
  ON public.idea_votes FOR DELETE TO authenticated
  USING (
    public.is_my_participant(participant_id, event_id)
    AND public.can_contribute_to_event(event_id)
  );

-- public.agenda_items policies
CREATE POLICY "Event members can view agenda items"
  ON public.agenda_items FOR SELECT TO authenticated
  USING (public.is_event_member(event_id));

CREATE POLICY "Full-edit members and host can insert agenda items"
  ON public.agenda_items FOR INSERT TO authenticated
  WITH CHECK (public.can_edit_event_agenda(event_id));

CREATE POLICY "Full-edit members and host can update agenda items"
  ON public.agenda_items FOR UPDATE TO authenticated
  USING (public.can_edit_event_agenda(event_id))
  WITH CHECK (public.can_edit_event_agenda(event_id));

CREATE POLICY "Full-edit members and host can delete agenda items"
  ON public.agenda_items FOR DELETE TO authenticated
  USING (public.can_edit_event_agenda(event_id));
