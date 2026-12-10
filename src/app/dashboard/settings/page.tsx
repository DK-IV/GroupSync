"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/utils/supabase";
import { formatAppError } from "@/utils/errorMessages";
import { useToast } from "@/components/ToastProvider";
import { SettingsSkeleton } from "@/components/TerminalSkeletons";
import { BackButton } from "@/components/BackButton";
import { User } from "@supabase/supabase-js";
import { CandlestickChart, ArrowLeft, Save, Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function SettingsPage() {
  const [user, setUser] = useState<User | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();
  const { toast } = useToast();

  useEffect(() => {
    const fetchSession = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        router.push("/");
        return;
      }
      setUser(session.user);

      const { data: dbUser } = await supabase
        .from("users")
        .select("display_name")
        .eq("id", session.user.id)
        .maybeSingle();

      if (dbUser?.display_name) {
        setDisplayName(dbUser.display_name);
      } else {
        setDisplayName(session.user.user_metadata?.full_name || "");
      }
      setLoading(false);
    };

    fetchSession();
  }, [router]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setError("");
    setSuccess(false);

    try {
      const trimmed = displayName.trim();
      if (!trimmed) {
        throw new Error("Display name cannot be empty.");
      }

      const { error: authErr } = await supabase.auth.updateUser({
        data: { full_name: trimmed },
      });
      if (authErr) throw authErr;

      const { error: dbErr } = await supabase
        .from("users")
        .update({ display_name: trimmed })
        .eq("id", user.id);

      if (dbErr) throw dbErr;

      setDisplayName(trimmed);
      setSuccess(true);
      toast({
        variant: "success",
        title: "Profile saved",
        description: `Your display name is now "${trimmed}".`,
      });
      setTimeout(() => setSuccess(false), 3000);
    } catch (err: unknown) {
      const msg = formatAppError(err, "Failed to update profile.");
      setError(msg);
      toast({
        variant: "error",
        code: "PROFILE_ERROR",
        title: "Could not save profile",
        description: msg,
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <SettingsSkeleton />;
  }

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <header className="sticky top-0 z-30 bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-gutter-lg">
          <div className="flex items-center gap-gutter-md">
            <BackButton fallbackHref="/dashboard" />
            <Link href="/dashboard" className="flex items-center gap-gutter-sm">
              <div className="w-8 h-8 rounded bg-primary text-on-primary flex items-center justify-center">
                <CandlestickChart size={18} aria-hidden="true" />
              </div>
              <div className="flex flex-col">
                <span className="font-display text-title-sm text-on-surface leading-none">
                  GroupSync
                </span>
                <span className="font-mono text-mono-sm text-on-surface-variant">
                  HOST TERMINAL
                </span>
              </div>
            </Link>

            <div className="hidden sm:block h-6 w-px bg-outline-variant" />
            <h1 className="hidden sm:block font-headline text-headline-md text-on-surface">
              Account Preferences
            </h1>
          </div>

          <Link
            href="/dashboard"
            className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low"
          >
            <ArrowLeft size={15} aria-hidden="true" />
            <span>Back to Dashboard</span>
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-xl w-full mx-auto px-gutter-xl py-section animate-terminal-enter">
        <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-lg">
          <div>
            <span className="font-label text-label-sm text-on-surface-variant">
              IDENTITY PROFILE
            </span>
            <h2 className="font-headline text-headline-lg text-on-surface">Profile Settings</h2>
            <p className="font-body text-body-sm text-on-surface-variant">
              Manage how your display name appears to participants in planning rooms.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded border border-status-busy bg-status-busy-container text-on-status-busy-container px-gutter-md py-gutter-sm font-body text-body-sm flex items-start gap-gutter-xs"
            >
              <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div
              role="status"
              className="rounded border border-status-open bg-status-open-container text-on-status-open-container px-gutter-md py-gutter-sm font-body text-body-sm flex items-center gap-gutter-xs"
            >
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>Profile updated successfully!</span>
            </div>
          )}

          <form onSubmit={handleSave} className="flex flex-col gap-gutter-md">
            <div className="flex flex-col gap-gutter-xs">
              <label htmlFor="settings-email" className="font-label text-label-lg text-on-surface">
                Email Address
              </label>
              <input
                id="settings-email"
                type="email"
                value={user?.email || ""}
                disabled
                className="w-full rounded border border-outline-variant bg-surface-container px-gutter-md py-gutter-sm font-mono text-mono-md text-on-surface-variant opacity-70 cursor-not-allowed"
              />
              <span className="font-body text-body-sm text-on-surface-variant">
                Primary authentication email cannot be changed here.
              </span>
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <label htmlFor="settings-name" className="font-label text-label-lg text-on-surface">
                Display Name
              </label>
              <input
                id="settings-name"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Maya Lin"
                className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface"
              />
              <span className="font-body text-body-sm text-on-surface-variant">
                Displayed on communal availability blocks, idea pitches, and roster badges.
              </span>
            </div>

            <div className="pt-gutter-xs flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Save size={16} aria-hidden="true" />
                )}
                <span>{saving ? "Saving..." : "Save Changes"}</span>
              </button>
            </div>
          </form>
        </section>
      </main>
    </div>
  );
}
