import { createClient } from "@supabase/supabase-js";

const rawUrl =
  typeof process !== "undefined" ? process.env.NEXT_PUBLIC_SUPABASE_URL : undefined;
const rawAnonKey =
  typeof process !== "undefined" ? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY : undefined;

export const isSupabaseConfigured = Boolean(rawUrl && rawAnonKey);

if (typeof window !== "undefined" && !isSupabaseConfigured) {
  console.warn(
    "GroupSync setup warning: Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local."
  );
}

// Provide safe placeholder values so static prerendering during `next build` does not throw
// when environment variables are absent in build-only environments.
const supabaseUrl = rawUrl || "https://placeholder.supabase.co";
const supabaseAnonKey = rawAnonKey || "placeholder-anon-key";

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
