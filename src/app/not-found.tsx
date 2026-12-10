import Link from "next/link";
import { BackButton } from "@/components/BackButton";
import { CandlestickChart, ArrowLeft, LayoutDashboard, Compass } from "lucide-react";

export default function NotFound() {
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

          <Link
            href="/dashboard"
            className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low"
          >
            <LayoutDashboard size={14} aria-hidden="true" />
            <span>Host Dashboard</span>
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-gutter-xl py-section flex items-center justify-center">
        <section className="animate-terminal-enter w-full bg-surface-lowest border border-status-busy rounded-md p-section flex flex-col items-center text-center gap-gutter-md">
          <div className="w-12 h-12 rounded-full bg-status-busy-container text-on-status-busy-container flex items-center justify-center">
            <Compass size={22} aria-hidden="true" />
          </div>

          <div className="flex flex-col items-center gap-gutter-xs">
            <span className="px-gutter-sm py-gutter-xs rounded-sm bg-status-busy-container text-on-status-busy-container font-mono text-mono-sm">
              ERR_ROUTE_NOT_FOUND · HTTP 404
            </span>
            <h1 className="font-headline text-headline-lg text-on-surface">
              Page Not Found
            </h1>
            <p className="font-body text-body-md text-on-surface-variant max-w-lg text-pretty">
              The route you requested does not exist or may have moved. If you followed a planning
              session invite link, verify that the full session ID was copied.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-gutter-sm pt-gutter-xs">
            <Link
              href="/"
              className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
            >
              <ArrowLeft size={15} aria-hidden="true" />
              <span>Return Home</span>
            </Link>
            <Link
              href="/dashboard"
              className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low"
            >
              <LayoutDashboard size={15} aria-hidden="true" />
              <span>Open Host Dashboard</span>
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
