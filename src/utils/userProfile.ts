import type { User } from "@supabase/supabase-js";
import { supabase } from "@/utils/supabase";

/**
 * Ensures an authenticated user (including anonymous guests) has a matching row
 * in `public.users` without overwriting any custom display_name saved in Settings.
 */
export async function ensureUserProfile(authUser: User): Promise<void> {
  const { data: existingUser } = await supabase
    .from("users")
    .select("id, email")
    .eq("id", authUser.id)
    .maybeSingle();

  if (existingUser) {
    if (
      !authUser.is_anonymous &&
      authUser.email &&
      existingUser.email?.startsWith("anon_") &&
      existingUser.email?.endsWith("@groupsync.local")
    ) {
      await supabase
        .from("users")
        .update({ email: authUser.email })
        .eq("id", authUser.id);
    }
    return;
  }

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
