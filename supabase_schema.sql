-- GroupSync Database Schema (Supabase)
-- NOTE: For existing databases, run `supabase_security_and_schema_fix.sql` instead.
-- This file reflects the hardened schema for fresh deployments.

-- 1. Users Table (Registered & Anonymous Guest Profiles)
CREATE TABLE public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

-- 2. Events Table (Planning Sessions)
CREATE TABLE public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT DEFAULT 'planning' CHECK (status IN ('planning', 'planned', 'finalized', 'archived')),
  start_date DATE,
  end_date DATE,
  image_url TEXT,
  agenda_date DATE,
  agenda_start_time TEXT,
  agenda_end_time TEXT,
  default_permission TEXT DEFAULT 'full_edit' CHECK (default_permission IN ('full_edit', 'suggestion', 'view_only'))
);

-- 3. Participants Table (Junction between Users/Guests and Events)
CREATE TABLE public.participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  guest_name TEXT,
  permission_level TEXT DEFAULT 'full_edit' CHECK (permission_level IN ('full_edit', 'suggestion', 'view_only')),
  joined_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX idx_participants_event_user
  ON public.participants(event_id, user_id)
  WHERE user_id IS NOT NULL;

-- 4. Calendar Blocks Table (Availability Mapping)
CREATE TABLE public.calendar_blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id UUID NOT NULL REFERENCES public.participants(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  status_color TEXT NOT NULL CHECK (status_color IN ('red', 'orange', 'green')),
  custom_note TEXT,
  CONSTRAINT calendar_blocks_time_order_check CHECK (end_time > start_time)
);

-- Enable Row Level Security (RLS)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_blocks ENABLE ROW LEVEL SECURITY;

-- Run `supabase_security_and_schema_fix.sql` after creating Module B tables
-- to install all SECURITY DEFINER helper functions, triggers, and scoped RLS policies.
