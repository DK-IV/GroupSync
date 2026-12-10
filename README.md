# GroupSync

A collaborative web workspace that streamlines planning group hangouts and meetings by combining:
1. **Communal Calendar** — Group availability grid with Google Calendar sync and privacy controls.
2. **Brainstorming Hub** — Link unfurling (YouTube, TikTok, Instagram, etc.) and Instant Runoff ranked-choice voting.
3. **Smart Agenda Timeline** — Drag-and-drop itinerary builder with time bounds and duration calculations.

## Local Setup

1. Install dependencies inside `GroupSync/`:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and add your Supabase project credentials:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=https://your-project-id.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
   ```
3. **Database & Security Setup (Supabase SQL Editor):**
   - For an existing Supabase database: run `supabase_security_and_schema_fix.sql` in the Supabase SQL Editor.
   - For a brand-new Supabase project: run `supabase_schema.sql`, then `supabase_module_b.sql`, then `supabase_security_and_schema_fix.sql`.
4. Start the development server:
   ```bash
   npm run dev
   ```
