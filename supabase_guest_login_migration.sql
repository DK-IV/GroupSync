-- ============================================================================
-- GroupSync Guest Name-as-Login & Optional 4-Digit Passcode Migration
-- ============================================================================
-- Safe & idempotent: run this script in your Supabase SQL Editor AFTER running
-- `supabase_security_and_schema_fix.sql`.
-- Also make sure Anonymous Sign-Ins are enabled in:
--   Supabase Dashboard -> Authentication -> Providers -> Anonymous Sign-Ins
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- 1. Locked-down table for optional guest 4-digit passcode hashes
CREATE TABLE IF NOT EXISTS public.guest_passcodes (
  participant_id UUID PRIMARY KEY REFERENCES public.participants(id) ON DELETE CASCADE,
  pin_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

ALTER TABLE public.guest_passcodes
  ADD COLUMN IF NOT EXISTS failed_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.guest_passcodes
  ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;

ALTER TABLE public.guest_passcodes ENABLE ROW LEVEL SECURITY;

-- Remove any policies so PIN hashes are never readable or writable directly by clients
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'guest_passcodes'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.guest_passcodes', pol.policyname);
  END LOOP;
END $$;

-- 2. Deduplicate existing guest names per event (case-insensitive) & add unique index
DO $$
DECLARE
  dup RECORD;
  keep_id UUID;
BEGIN
  FOR dup IN
    SELECT p.event_id, LOWER(BTRIM(p.guest_name)) AS norm_name
    FROM public.participants p
    WHERE p.guest_name IS NOT NULL AND BTRIM(p.guest_name) <> ''
    GROUP BY p.event_id, LOWER(BTRIM(p.guest_name))
    HAVING COUNT(*) > 1
  LOOP
    SELECT p.id INTO keep_id
    FROM public.participants p
    WHERE p.event_id = dup.event_id
      AND p.guest_name IS NOT NULL
      AND LOWER(BTRIM(p.guest_name)) = dup.norm_name
    ORDER BY p.joined_at ASC, p.id ASC
    LIMIT 1;

    UPDATE public.calendar_blocks cb
    SET participant_id = keep_id
    WHERE cb.event_id = dup.event_id
      AND cb.participant_id IN (
        SELECT p.id FROM public.participants p
        WHERE p.event_id = dup.event_id
          AND p.guest_name IS NOT NULL
          AND LOWER(BTRIM(p.guest_name)) = dup.norm_name
          AND p.id <> keep_id
      );

    UPDATE public.brainstorm_ideas bi
    SET participant_id = keep_id
    WHERE bi.event_id = dup.event_id
      AND bi.participant_id IN (
        SELECT p.id FROM public.participants p
        WHERE p.event_id = dup.event_id
          AND p.guest_name IS NOT NULL
          AND LOWER(BTRIM(p.guest_name)) = dup.norm_name
          AND p.id <> keep_id
      );

    DELETE FROM public.idea_votes iv
    WHERE iv.event_id = dup.event_id
      AND iv.participant_id IN (
        SELECT p.id FROM public.participants p
        WHERE p.event_id = dup.event_id
          AND p.guest_name IS NOT NULL
          AND LOWER(BTRIM(p.guest_name)) = dup.norm_name
          AND p.id <> keep_id
      );

    DELETE FROM public.participants p
    WHERE p.event_id = dup.event_id
      AND p.guest_name IS NOT NULL
      AND LOWER(BTRIM(p.guest_name)) = dup.norm_name
      AND p.id <> keep_id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_event_guest_name
  ON public.participants(event_id, LOWER(BTRIM(guest_name)))
  WHERE guest_name IS NOT NULL AND BTRIM(guest_name) <> '';

-- 3. Directory RPC: lists guest names & PIN status for the invite landing screen
CREATE OR REPLACE FUNCTION public.get_event_guest_directory(p_event_id UUID)
RETURNS TABLE (
  guest_name TEXT,
  has_pin BOOLEAN,
  joined_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT
    p.guest_name,
    EXISTS (
      SELECT 1
      FROM public.guest_passcodes gp
      WHERE gp.participant_id = p.id
    ) AS has_pin,
    p.joined_at
  FROM public.participants p
  INNER JOIN public.events e ON e.id = p.event_id
  LEFT JOIN public.users u ON u.id = p.user_id
  WHERE p.event_id = p_event_id
    AND p.guest_name IS NOT NULL
    AND BTRIM(p.guest_name) <> ''
    AND (
      p.user_id IS NULL
      OR (
        p.user_id IS DISTINCT FROM e.host_id
        AND (u.email IS NULL OR u.email LIKE 'anon_%@groupsync.local')
      )
    )
  ORDER BY p.joined_at ASC, p.id ASC;
$$;

-- 4. Join or resume guest session by display name (+ optional 4-digit PIN & brute-force lockout)
DROP FUNCTION IF EXISTS public.join_or_resume_guest(UUID, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.join_or_resume_guest(
  p_event_id UUID,
  p_guest_name TEXT,
  p_pin TEXT DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  event_id UUID,
  user_id UUID,
  guest_name TEXT,
  permission_level TEXT,
  has_pin BOOLEAN,
  resumed BOOLEAN,
  error_code TEXT,
  error_message TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_name TEXT := BTRIM(COALESCE(p_guest_name, ''));
  v_pin TEXT := BTRIM(COALESCE(p_pin, ''));
  v_host_id UUID;
  v_default_perm TEXT;
  v_existing RECORD;
  v_existing_email TEXT;
  v_pin_hash TEXT;
  v_failed_attempts INTEGER := 0;
  v_locked_until TIMESTAMPTZ;
  v_next_attempts INTEGER := 0;
  v_result RECORD;
  v_resumed BOOLEAN := FALSE;
  v_has_pin BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED: Anonymous guest authentication is required before joining.';
  END IF;

  IF char_length(v_name) < 1 OR char_length(v_name) > 60 THEN
    RAISE EXCEPTION 'INVALID_NAME: Please enter a display name between 1 and 60 characters.';
  END IF;

  IF v_pin <> '' AND v_pin !~ '^[0-9]{4}$' THEN
    RAISE EXCEPTION 'INVALID_PIN_FORMAT: Passcode must be exactly 4 digits.';
  END IF;

  SELECT e.host_id, e.default_permission
  INTO v_host_id, v_default_perm
  FROM public.events e
  WHERE e.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND: This planning session no longer exists.';
  END IF;

  -- Ensure caller has a public.users profile row without overwriting registered emails
  INSERT INTO public.users (id, email, display_name)
  VALUES (v_uid, 'anon_' || v_uid::text || '@groupsync.local', v_name)
  ON CONFLICT ON CONSTRAINT users_pkey DO UPDATE
    SET display_name = CASE
      WHEN public.users.email LIKE 'anon_%@groupsync.local' THEN EXCLUDED.display_name
      ELSE public.users.display_name
    END;

  -- Look up existing participant using the same guest name in this event
  SELECT p.id, p.user_id, p.guest_name, p.permission_level
  INTO v_existing
  FROM public.participants p
  WHERE p.event_id = p_event_id
    AND p.guest_name IS NOT NULL
    AND LOWER(BTRIM(p.guest_name)) = LOWER(v_name)
  LIMIT 1;

  IF FOUND THEN
    IF v_existing.user_id IS NOT NULL THEN
      SELECT u.email INTO v_existing_email
      FROM public.users u
      WHERE u.id = v_existing.user_id;

      IF v_existing.user_id = v_host_id OR (
        v_existing_email IS NOT NULL AND v_existing_email NOT LIKE 'anon_%@groupsync.local'
      ) THEN
        RAISE EXCEPTION 'NAME_RESERVED: That name belongs to a registered member in this session. Please sign in or pick a different display name.';
      END IF;
    END IF;

    SELECT gp.pin_hash, gp.failed_attempts, gp.locked_until
    INTO v_pin_hash, v_failed_attempts, v_locked_until
    FROM public.guest_passcodes gp
    WHERE gp.participant_id = v_existing.id;

    IF v_pin_hash IS NOT NULL THEN
      IF v_locked_until IS NOT NULL AND v_locked_until > now() THEN
        RETURN QUERY SELECT
          NULL::UUID, NULL::UUID, NULL::UUID, NULL::TEXT, NULL::TEXT,
          TRUE, FALSE,
          'PIN_LOCKED'::TEXT,
          'Too many incorrect passcode attempts. Wait 15 minutes before trying again.'::TEXT;
        RETURN;
      END IF;

      IF v_pin = '' THEN
        RETURN QUERY SELECT
          NULL::UUID, NULL::UUID, NULL::UUID, NULL::TEXT, NULL::TEXT,
          TRUE, FALSE,
          'PIN_REQUIRED'::TEXT,
          'This guest name is protected by a 4-digit passcode.'::TEXT;
        RETURN;
      END IF;

      IF v_pin_hash <> crypt(v_pin, v_pin_hash) THEN
        v_next_attempts := COALESCE(v_failed_attempts, 0) + 1;
        IF v_next_attempts >= 5 THEN
          UPDATE public.guest_passcodes gp
          SET failed_attempts = v_next_attempts,
              locked_until = now() + interval '15 minutes',
              updated_at = now()
          WHERE gp.participant_id = v_existing.id;

          RETURN QUERY SELECT
            NULL::UUID, NULL::UUID, NULL::UUID, NULL::TEXT, NULL::TEXT,
            TRUE, FALSE,
            'PIN_LOCKED'::TEXT,
            'Too many incorrect passcode attempts. Locked for 15 minutes.'::TEXT;
          RETURN;
        ELSE
          UPDATE public.guest_passcodes gp
          SET failed_attempts = v_next_attempts,
              locked_until = NULL,
              updated_at = now()
          WHERE gp.participant_id = v_existing.id;

          RETURN QUERY SELECT
            NULL::UUID, NULL::UUID, NULL::UUID, NULL::TEXT, NULL::TEXT,
            TRUE, FALSE,
            'INVALID_PIN'::TEXT,
            format('Incorrect 4-digit passcode (%s attempt%s remaining before temporary lockout).', 5 - v_next_attempts, CASE WHEN 5 - v_next_attempts = 1 THEN '' ELSE 's' END)::TEXT;
          RETURN;
        END IF;
      END IF;

      UPDATE public.guest_passcodes gp
      SET failed_attempts = 0,
          locked_until = NULL,
          updated_at = now()
      WHERE gp.participant_id = v_existing.id;

      v_has_pin := TRUE;
    ELSIF v_pin <> '' THEN
      INSERT INTO public.guest_passcodes (participant_id, pin_hash, failed_attempts, locked_until)
      VALUES (v_existing.id, crypt(v_pin, gen_salt('bf')), 0, NULL)
      ON CONFLICT (participant_id) DO UPDATE
        SET pin_hash = EXCLUDED.pin_hash,
            failed_attempts = 0,
            locked_until = NULL,
            updated_at = now();
      v_has_pin := TRUE;
    END IF;

    -- Detach any other guest slot currently bound to this auth user in this room
    UPDATE public.participants p
    SET user_id = NULL
    WHERE p.event_id = p_event_id
      AND p.user_id = v_uid
      AND p.id <> v_existing.id
      AND p.guest_name IS NOT NULL;

    -- Bind the resumed participant slot to the current auth user
    UPDATE public.participants p
    SET user_id = v_uid
    WHERE p.id = v_existing.id
    RETURNING p.id, p.event_id, p.user_id, p.guest_name, p.permission_level
    INTO v_result;

    v_resumed := TRUE;
  ELSE
    -- Detach any existing guest slot currently bound to this auth user in this room
    UPDATE public.participants p
    SET user_id = NULL
    WHERE p.event_id = p_event_id
      AND p.user_id = v_uid
      AND p.guest_name IS NOT NULL;

    INSERT INTO public.participants (event_id, user_id, guest_name, permission_level)
    VALUES (p_event_id, v_uid, v_name, COALESCE(v_default_perm, 'full_edit'))
    RETURNING participants.id, participants.event_id, participants.user_id, participants.guest_name, participants.permission_level
    INTO v_result;

    IF v_pin <> '' THEN
      INSERT INTO public.guest_passcodes (participant_id, pin_hash, failed_attempts, locked_until)
      VALUES (v_result.id, crypt(v_pin, gen_salt('bf')), 0, NULL);
      v_has_pin := TRUE;
    END IF;

    v_resumed := FALSE;
  END IF;

  RETURN QUERY SELECT
    v_result.id,
    v_result.event_id,
    v_result.user_id,
    v_result.guest_name,
    v_result.permission_level,
    v_has_pin,
    v_resumed,
    NULL::TEXT,
    NULL::TEXT;
END;
$$;

-- 5. Update current guest's display name or 4-digit passcode in-room
CREATE OR REPLACE FUNCTION public.update_guest_profile(
  p_event_id UUID,
  p_new_name TEXT,
  p_new_pin TEXT DEFAULT NULL,
  p_clear_pin BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
  id UUID,
  guest_name TEXT,
  has_pin BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_name TEXT := BTRIM(COALESCE(p_new_name, ''));
  v_pin TEXT := BTRIM(COALESCE(p_new_pin, ''));
  v_part_id UUID;
  v_has_pin BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED: Session expired. Please rejoin as a guest.';
  END IF;

  IF char_length(v_name) < 1 OR char_length(v_name) > 60 THEN
    RAISE EXCEPTION 'INVALID_NAME: Please enter a display name between 1 and 60 characters.';
  END IF;

  SELECT p.id INTO v_part_id
  FROM public.participants p
  WHERE p.event_id = p_event_id
    AND p.user_id = v_uid
    AND p.guest_name IS NOT NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_A_GUEST: Active guest participant record was not found for this room.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.participants p2
    WHERE p2.event_id = p_event_id
      AND p2.id <> v_part_id
      AND p2.guest_name IS NOT NULL
      AND LOWER(BTRIM(p2.guest_name)) = LOWER(v_name)
  ) THEN
    RAISE EXCEPTION 'NAME_TAKEN: Another guest in this session is already using that name.';
  END IF;

  UPDATE public.participants p
  SET guest_name = v_name
  WHERE p.id = v_part_id;

  UPDATE public.users u
  SET display_name = v_name
  WHERE u.id = v_uid
    AND u.email LIKE 'anon_%@groupsync.local';

  IF p_clear_pin THEN
    DELETE FROM public.guest_passcodes gp
    WHERE gp.participant_id = v_part_id;
    v_has_pin := FALSE;
  ELSIF v_pin <> '' THEN
    IF v_pin !~ '^[0-9]{4}$' THEN
      RAISE EXCEPTION 'INVALID_PIN_FORMAT: Passcode must be exactly 4 digits.';
    END IF;
    INSERT INTO public.guest_passcodes (participant_id, pin_hash, failed_attempts, locked_until)
    VALUES (v_part_id, crypt(v_pin, gen_salt('bf')), 0, NULL)
    ON CONFLICT (participant_id) DO UPDATE
      SET pin_hash = EXCLUDED.pin_hash,
          failed_attempts = 0,
          locked_until = NULL,
          updated_at = now();
    v_has_pin := TRUE;
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM public.guest_passcodes gp WHERE gp.participant_id = v_part_id
    ) INTO v_has_pin;
  END IF;

  RETURN QUERY SELECT v_part_id, v_name, v_has_pin;
END;
$$;

-- 6. Detach active guest slot (preserves availability/ideas/votes while switching guests)
CREATE OR REPLACE FUNCTION public.detach_guest_session(p_event_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.participants p
  SET user_id = NULL
  WHERE p.event_id = p_event_id
    AND p.user_id = v_uid
    AND p.guest_name IS NOT NULL;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_event_guest_directory(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.join_or_resume_guest(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_guest_profile(UUID, TEXT, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.detach_guest_session(UUID) TO authenticated;
