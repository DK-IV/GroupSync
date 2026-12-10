import type { User } from "@supabase/supabase-js";
import { supabase } from "@/utils/supabase";

/**
 * Ensures an authenticated user (including anonymous guests) has a matching row
 * in `public.users` without overwriting any custom display_name saved in Settings.
 */
export async function ensureUserProfile(authUser: User): Promise<void> {
  const { data: existingUser } = await supabase
    .from("users")
    .select("id")
    .eq("id", authUser.id)
    .maybeSingle();

  if (existingUser) return;

  const safeEmail = authUser.email || `anon_${authUser.id}@groupsync.local`;
  const defaultName =
    authUser.user_metadata?.full_name ||
    authUser.email?.split("@")[0] ||
    "User";

  await supabase.from("users").insert({
    id: authUser.id,
    email: safeEmail,
    display_name: defaultName,
  });
}
