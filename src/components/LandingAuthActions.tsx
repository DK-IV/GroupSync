"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, LogOut } from "lucide-react";
import { supabase } from "@/utils/supabase";

type AuthSummary = {
  displayName: string;
  initials: string;
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "GS";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function useSignedInHost(): {
  authUser: AuthSummary | null;
  handleSignOut: () => Promise<void>;
} {
  const [authUser, setAuthUser] = useState<AuthSummary | null>(null);

  useEffect(() => {
    let active = true;

    const applySession = (
      session: {
        user?: {
          is_anonymous?: boolean;
          email?: string;
          user_metadata?: { full_name?: string };
        } | null;
      } | null
    ) => {
      if (!active) return;
      if (session?.user && !session.user.is_anonymous) {
        const displayName =
          session.user.user_metadata?.full_name || session.user.email || "Host";
        setAuthUser({
          displayName,
          initials: getInitials(displayName),
        });
      } else {
        setAuthUser(null);
      }
    };

    supabase.auth.getSession().then(({ data: { session } }) => {
      applySession(session);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      applySession(session);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setAuthUser(null);
  };

  return { authUser, handleSignOut };
}

export function LandingHeaderActions() {
  const { authUser, handleSignOut } = useSignedInHost();

  if (authUser) {
    return (
      <div className="flex items-center gap-gutter-sm">
        <Link
          href="/dashboard/settings"
          title="Account Settings"
          className="btn-press inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-xs rounded bg-surface-low border border-outline-variant hover:bg-surface-container transition-colors duration-state-change"
        >
          <span className="w-6 h-6 rounded-full bg-primary text-on-primary font-label text-label-sm flex items-center justify-center">
            {authUser.initials}
          </span>
          <span className="hidden md:inline font-label text-label-lg text-on-surface max-w-[140px] truncate">
            {authUser.displayName}
          </span>
        </Link>

        <button
          type="button"
          onClick={handleSignOut}
          className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low transition-colors duration-state-change"
        >
          <LogOut size={14} aria-hidden="true" />
          <span className="hidden sm:inline">Sign Out</span>
        </button>

        <Link
          href="/dashboard"
          className="inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 transition-opacity duration-state-change"
        >
          <span>My Dashboard</span>
          <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-gutter-sm">
      <Link
        href="/login"
        className="px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low transition-colors duration-state-change"
      >
        Host Sign In
      </Link>
      <Link
        href="/login"
        className="inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 transition-opacity duration-state-change"
      >
        <span>Launch Workspace</span>
        <ArrowRight size={15} aria-hidden="true" />
      </Link>
    </div>
  );
}

export function LandingHeroCta() {
  const { authUser } = useSignedInHost();
  const targetHref = authUser ? "/dashboard" : "/login";

  return (
    <Link
      href={targetHref}
      className="inline-flex items-center gap-gutter-sm px-gutter-xl py-gutter-md rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 transition-opacity duration-state-change"
    >
      <span>{authUser ? "Go to My Sessions" : "Create New Session"}</span>
      <ArrowRight size={16} aria-hidden="true" />
    </Link>
  );
}
