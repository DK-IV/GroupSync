-- Module B & C: Brainstorming Hub and Agenda Additions
-- NOTE: Run `supabase_security_and_schema_fix.sql` afterwards to enable hardened RLS policies.

-- 1. Table to store submitted media URLs and their unfurled metadata
CREATE TABLE public.brainstorm_ideas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES public.participants(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  title TEXT,
  description TEXT,
  image_url TEXT,
  provider_name TEXT,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

-- 2. Table to handle preferential voting
CREATE TABLE public.idea_votes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  idea_id UUID NOT NULL REFERENCES public.brainstorm_ideas(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES public.participants(id) ON DELETE CASCADE,
  rank_value INTEGER NOT NULL CHECK (rank_value > 0),

  -- Prevent a participant from voting on the exact same idea twice
  UNIQUE (participant_id, idea_id),

  -- Prevent a participant from giving two different ideas the exact same rank within the same event
  UNIQUE (participant_id, event_id, rank_value)
);

-- 3. Table to store ordered agenda timeline items
CREATE TABLE public.agenda_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  idea_id UUID NOT NULL REFERENCES public.brainstorm_ideas(id) ON DELETE CASCADE,
  duration_mins INTEGER NOT NULL DEFAULT 60 CHECK (duration_mins > 0 AND duration_mins <= 1440),
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

-- Enable RLS
ALTER TABLE public.brainstorm_ideas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.idea_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_items ENABLE ROW LEVEL SECURITY;
