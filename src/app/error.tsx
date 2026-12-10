"use client";

import { useEffect } from "react";
import Link from "next/link";
import { formatAppError } from "@/utils/errorMessages";
import { BackButton } from "@/components/BackButton";
import { CandlestickChart, AlertOctagon, RefreshCw, LayoutDashboard } from "lucide-react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("GroupSync runtime error:", error);
  }, [error]);

  const friendlyMessage = formatAppError(
    error,
    "An unexpected error occurred while rendering this workspace."
  );

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <header className="bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-gutter-lg">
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
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-gutter-xl py-section flex items-center justify-center">
        <section className="animate-terminal-enter w-full bg-surface-lowest border border-status-busy rounded-md p-section flex flex-col items-center text-center gap-gutter-md">
          <div className="w-12 h-12 rounded-full bg-status-busy-container text-on-status-busy-container flex items-center justify-center">
            <AlertOctagon size={22} aria-hidden="true" />
          </div>

          <div className="flex flex-col items-center gap-gutter-xs">
            <span className="px-gutter-sm py-gutter-xs rounded-sm bg-status-busy-container text-on-status-busy-container font-mono text-mono-sm">
              ERR_UNEXPECTED_RUNTIME{error.digest ? ` · ${error.digest}` : ""}
            </span>
            <h1 className="font-headline text-headline-lg text-on-surface">
              Workspace Encountered an Error
            </h1>
            <p className="font-body text-body-md text-on-surface-variant max-w-lg text-pretty">
              {friendlyMessage}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-gutter-sm pt-gutter-xs">
            <button
              type="button"
              onClick={() => reset()}
              className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
            >
              <RefreshCw size={15} aria-hidden="true" />
              <span>Try Again</span>
            </button>
            <Link
              href="/dashboard"
              className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low"
            >
              <LayoutDashboard size={15} aria-hidden="true" />
              <span>Return to Dashboard</span>
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
