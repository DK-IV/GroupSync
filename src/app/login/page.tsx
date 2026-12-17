"use client";

import { Suspense, useState, useEffect } from "react";
import Link from "next/link";
import { supabase } from "@/utils/supabase";
import { sanitizeInternalRedirect } from "@/utils/urlSafety";
import { formatAppError } from "@/utils/errorMessages";
import { AuthSkeleton } from "@/components/TerminalSkeletons";
import { BackButton } from "@/components/BackButton";
import { CandlestickChart, LogIn, UserPlus, ShieldCheck, ArrowLeft, AlertCircle } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const safeNext = sanitizeInternalRedirect(searchParams.get("next"), "/dashboard");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isAnonymous, setIsAnonymous] = useState(false);

  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!active || !session?.user) return;
      if (session.user.is_anonymous) {
        setIsAnonymous(true);
      } else {
        router.replace(safeNext);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active || !session?.user) return;
      if (session.user.is_anonymous) {
        setIsAnonymous(true);
      } else {
        router.replace(safeNext);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [router, safeNext]);

  const handleEmailSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      setError(null);
      setSuccessMsg(null);

      let resError;
      let hasSession = false;

      if (isAnonymous) {
        const { error: updateErr } = await supabase.auth.updateUser({
          email,
          password,
        });
        resError = updateErr;
        hasSession = !updateErr;
      } else {
        const { error: signUpErr, data } = await supabase.auth.signUp({
          email,
          password,
        });
        resError = signUpErr;
        hasSession = Boolean(data?.session);
      }

      if (resError) throw resError;

      if (hasSession) {
        router.push(safeNext);
      } else {
        setSuccessMsg("Check your email for the confirmation link!");
      }
    } catch (err: unknown) {
      setError(formatAppError(err, "An error occurred during sign up."));
    } finally {
      setLoading(false);
    }
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      setError(null);
      setSuccessMsg(null);
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (signInErr) throw signInErr;
      router.push(safeNext);
    } catch (err: unknown) {
      setError(formatAppError(err, "Invalid email or password."));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleAuth = async () => {
    try {
      setLoading(true);
      setError(null);

      const opts = {
        redirectTo: `${window.location.origin}${safeNext}`,
        scopes: "https://www.googleapis.com/auth/calendar.readonly",
        queryParams: { prompt: "consent" },
      };

      if (isAnonymous) {
        const { error: linkErr } = await supabase.auth.linkIdentity({
          provider: "google",
          options: opts,
        });

        if (linkErr) {
          console.warn("Link failed, falling back to sign-in", linkErr);
          const { error: fallbackErr } = await supabase.auth.signInWithOAuth({
            provider: "google",
            options: opts,
          });
          if (fallbackErr) throw fallbackErr;
        }
      } else {
        const { error: oauthErr } = await supabase.auth.signInWithOAuth({
          provider: "google",
          options: opts,
        });
        if (oauthErr) throw oauthErr;
      }
    } catch (err: unknown) {
      setError(formatAppError(err, "Failed to authenticate with Google."));
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      {/* Minimal Entry Header */}
      <header className="bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-gutter-lg">
          <div className="flex items-center gap-gutter-md">
            <BackButton fallbackHref="/" />
            <Link href="/" className="flex items-center gap-gutter-sm">
              <div className="w-8 h-8 rounded bg-primary text-on-primary flex items-center justify-center">
                <CandlestickChart size={18} aria-hidden="true" />
              </div>
              <div className="flex flex-col">
                <span className="font-display text-title-sm text-on-surface leading-none">
                  GroupSync
                </span>
                <span className="font-mono text-mono-sm text-on-surface-variant">
                  MARKET TERMINAL
                </span>
              </div>
            </Link>
          </div>

          <Link
            href="/"
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low transition-colors duration-state-change"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Back to Overview</span>
          </Link>
        </div>
      </header>

      {/* Centered Two-Column Entry Layout */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-gutter-xl py-section grid grid-cols-1 lg:grid-cols-12 gap-gutter-xl items-center animate-terminal-enter">
        {/* Left: Terminal Briefing Card (5 cols) */}
        <section className="lg:col-span-5 bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-lg">
          <div className="flex items-center justify-between gap-gutter-sm">
            <span className="font-mono text-mono-sm text-on-surface-variant">
              {isAnonymous ? "UPGRADE GUEST SESSION" : "HOST ACCESS"}
            </span>
            <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-status-open-container text-on-status-open-container font-label text-label-sm">
              TERMINAL AUTH
            </span>
          </div>

          <div className="flex flex-col gap-gutter-xs">
            <h1 className="font-headline text-headline-lg text-on-surface text-balance">
              {isAnonymous ? "Claim Your GroupSync Account" : "Sign In to Host Dashboard"}
            </h1>
            <p className="font-body text-body-md text-on-surface-variant">
              {isAnonymous
                ? "Link an email or Google account to keep your sessions and sync your calendar."
                : "Create planning sessions, manage guest permission modes, and finalize group agendas."}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-gutter-sm pt-gutter-sm border-t border-outline-variant">
            <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">WORKSPACE</span>
              <span className="font-mono text-mono-md text-on-surface tabular-nums">3 MODULES</span>
            </div>
            <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">REALTIME</span>
              <span className="font-mono text-mono-md text-on-surface tabular-nums">LIVE SYNC</span>
            </div>
          </div>

          <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex items-start gap-gutter-sm">
            <ShieldCheck size={18} className="text-status-open shrink-0 mt-0.5" aria-hidden="true" />
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-title text-title-sm text-on-surface">Privacy by Default</span>
              <p className="font-body text-body-sm text-on-surface-variant">
                Google Calendar integration reads busy intervals only and strips event titles unless
                you explicitly opt in.
              </p>
            </div>
          </div>
        </section>

        {/* Right: Auth Form Card (7 cols) */}
        <section className="lg:col-span-7 bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-lg">
          <div className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant">
              CREDENTIALS OR GOOGLE OAUTH
            </span>
            <h2 className="font-headline text-headline-lg text-on-surface">
              {isAnonymous ? "Upgrade Account" : "Authenticate Session"}
            </h2>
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

          {successMsg && (
            <div
              role="status"
              className="rounded border border-status-open bg-status-open-container text-on-status-open-container px-gutter-md py-gutter-sm font-body text-body-sm"
            >
              {successMsg}
            </div>
          )}

          <form onSubmit={handleEmailSignIn} className="flex flex-col gap-gutter-md">
            <div className="flex flex-col gap-gutter-xs">
              <label htmlFor="auth-email" className="font-label text-label-lg text-on-surface">
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                placeholder="you@domain.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface placeholder:text-on-surface-variant"
                required
              />
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <label htmlFor="auth-password" className="font-label text-label-lg text-on-surface">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                placeholder="Enter password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface placeholder:text-on-surface-variant"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-gutter-sm pt-gutter-xs">
              <button
                type="submit"
                disabled={loading || !email || !password}
                className="btn-press inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <LogIn size={16} aria-hidden="true" />
                <span>{loading ? "Signing in..." : "Sign In"}</span>
              </button>

              <button
                type="button"
                onClick={handleEmailSignUp}
                disabled={loading || !email || !password}
                className="btn-press inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <UserPlus size={16} aria-hidden="true" />
                <span>{loading ? "..." : isAnonymous ? "Save Account" : "Sign Up"}</span>
              </button>
            </div>
          </form>

          <div className="flex items-center gap-gutter-sm text-on-surface-variant">
            <div className="flex-1 h-px bg-outline-variant" />
            <span className="font-mono text-mono-sm">OR CONTINUE WITH</span>
            <div className="flex-1 h-px bg-outline-variant" />
          </div>

          <button
            type="button"
            onClick={handleGoogleAuth}
            disabled={loading}
            className="btn-press w-full py-gutter-sm px-gutter-lg bg-surface-low hover:bg-surface-container text-on-surface border border-outline-variant rounded font-label text-label-lg flex items-center justify-center gap-gutter-md disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" xmlns="http://www.w3.org/2000/svg">
              <path
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                fill="#4285F4"
              />
              <path
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                fill="#34A853"
              />
              <path
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                fill="#FBBC05"
              />
              <path
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                fill="#EA4335"
              />
            </svg>
            <span>
              {isAnonymous ? "Link Google Account" : "Sign in with Google (Calendar Sync)"}
            </span>
          </button>

          <p className="font-body text-body-sm text-on-surface-variant text-center">
            By continuing, you agree to our{" "}
            <Link href="/terms" className="text-primary hover:underline">
              Terms of Service
            </Link>{" "}
            and{" "}
            <Link href="/privacy" className="text-primary hover:underline">
              Privacy Policy
            </Link>
            .
          </p>

          <div className="pt-gutter-sm border-t border-outline-variant flex items-center justify-between">
            <span className="font-mono text-mono-sm text-on-surface-variant">
              CALENDAR.READONLY SCOPE
            </span>
            <span className="font-mono text-mono-sm text-on-surface-variant">SUPABASE AUTH</span>
          </div>
        </section>
      </main>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<AuthSkeleton />}>
      <LoginContent />
    </Suspense>
  );
}
