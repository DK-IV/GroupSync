-- ============================================================================
-- GroupSync Calendar Availability Status & Submission Tracking Migration
-- ============================================================================
-- Safe & idempotent: adds `availability_status` and `availability_submitted_at`
-- to `public.participants`, installs SECURITY DEFINER RPCs so any joined member
-- (or guest) can update their own status ('not_submitted', 'editing', 'submitted')
-- without granting broad UPDATE access to participant permissions, and ensures
-- `public.participants` is published to Supabase Realtime.
-- Run this script in your Supabase SQL Editor AFTER running
-- `supabase_security_and_schema_fix.sql`.
-- ============================================================================

-- 1. Add status & submission timestamp columns to public.participants
ALTER TABLE public.participants
  ADD COLUMN IF NOT EXISTS availability_status TEXT NOT NULL DEFAULT 'not_submitted';

ALTER TABLE public.participants
  DROP CONSTRAINT IF EXISTS participants_availability_status_check;

ALTER TABLE public.participants
  ADD CONSTRAINT participants_availability_status_check
  CHECK (availability_status IN ('not_submitted', 'editing', 'submitted'));

ALTER TABLE public.participants
  ADD COLUMN IF NOT EXISTS availability_submitted_at TIMESTAMPTZ;

-- Backfill rows that already had a submission timestamp
UPDATE public.participants
SET availability_status = 'submitted'
WHERE availability_submitted_at IS NOT NULL
  AND availability_status <> 'submitted';

-- 2. RPC allowing a participant to update their own availability status
CREATE OR REPLACE FUNCTION public.set_participant_availability_status(
  p_event_id UUID,
  p_participant_id UUID,
  p_status TEXT
)
RETURNS TABLE (
  id UUID,
  availability_status TEXT,
  availability_submitted_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status TEXT := LOWER(BTRIM(COALESCE(p_status, '')));
  v_row RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED: Please join the planning session before updating availability status.';
  END IF;

  IF NOT public.is_my_participant(p_participant_id, p_event_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: You can only update your own availability status.';
  END IF;

  IF v_status NOT IN ('not_submitted', 'editing', 'submitted') THEN
    RAISE EXCEPTION 'INVALID_STATUS: Status must be not_submitted, editing, or submitted.';
  END IF;

  UPDATE public.participants p
  SET availability_status = v_status,
      availability_submitted_at = CASE
        WHEN v_status = 'submitted' THEN now()
        ELSE NULL
      END
  WHERE p.id = p_participant_id
    AND p.event_id = p_event_id
  RETURNING p.id, p.availability_status, p.availability_submitted_at
  INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARTICIPANT_NOT_FOUND: Participant record not found for this event.';
  END IF;

  RETURN QUERY SELECT v_row.id, v_row.availability_status, v_row.availability_submitted_at;
END;
$$;

-- 3. Backward-compatible wrapper for set_participant_availability_submitted
CREATE OR REPLACE FUNCTION public.set_participant_availability_submitted(
  p_event_id UUID,
  p_participant_id UUID,
  p_submitted BOOLEAN DEFAULT TRUE
)
RETURNS TABLE (
  id UUID,
  availability_submitted_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target TEXT := CASE WHEN COALESCE(p_submitted, TRUE) THEN 'submitted' ELSE 'editing' END;
  v_row RECORD;
BEGIN
  SELECT r.id, r.availability_submitted_at
  INTO v_row
  FROM public.set_participant_availability_status(p_event_id, p_participant_id, v_target) r;

  RETURN QUERY SELECT v_row.id, v_row.availability_submitted_at;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_participant_availability_status(UUID, UUID, TEXT)
  TO authenticated;

GRANT EXECUTE ON FUNCTION public.set_participant_availability_submitted(UUID, UUID, BOOLEAN)
  TO authenticated;

-- 4. Ensure public.participants is published to Supabase Realtime
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.participants;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
