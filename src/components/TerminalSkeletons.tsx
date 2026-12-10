import { CandlestickChart, Link2, RefreshCw } from "lucide-react";

function SkeletonBlock({ className }: { className: string }) {
  return <div className={`skeleton-shimmer rounded-sm ${className}`} aria-hidden="true" />;
}

export function DashboardSkeleton() {
  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <header className="sticky top-0 z-30 bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-lg">
            <div className="flex items-center gap-gutter-sm">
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
            </div>
            <div className="hidden sm:block h-6 w-px bg-outline-variant" />
            <div className="hidden sm:flex items-center gap-gutter-sm">
              <SkeletonBlock className="h-5 w-40" />
              <span className="px-gutter-sm py-gutter-xs rounded-sm bg-status-negotiable-container text-on-status-negotiable-container font-mono text-mono-sm">
                SYNCING
              </span>
            </div>
          </div>

          <div className="flex items-center gap-gutter-sm">
            <SkeletonBlock className="h-8 w-28 rounded" />
            <SkeletonBlock className="h-8 w-28 rounded" />
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-xl py-gutter-lg grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        <section className="lg:col-span-8 flex flex-col gap-gutter-md">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-md flex flex-col gap-gutter-xs"
              >
                <SkeletonBlock className="h-3 w-24" />
                <SkeletonBlock className="h-7 w-16" />
                <SkeletonBlock className="h-3 w-28" />
              </div>
            ))}
          </div>

          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md"
            >
              <div className="flex items-start justify-between gap-gutter-md">
                <div className="flex flex-col gap-gutter-xs flex-1">
                  <div className="flex items-center gap-gutter-sm">
                    <SkeletonBlock className="h-5 w-20" />
                    <SkeletonBlock className="h-4 w-32" />
                  </div>
                  <SkeletonBlock className="h-6 w-2/3" />
                  <SkeletonBlock className="h-4 w-1/2" />
                </div>
                <div className="flex items-center gap-gutter-xs">
                  <SkeletonBlock className="h-8 w-24 rounded" />
                  <SkeletonBlock className="h-8 w-20 rounded" />
                </div>
              </div>
              <div className="pt-gutter-sm border-t border-outline-variant flex items-center justify-between">
                <SkeletonBlock className="h-6 w-48" />
                <SkeletonBlock className="h-4 w-28" />
              </div>
            </div>
          ))}
        </section>

        <aside className="lg:col-span-4 flex flex-col gap-gutter-md">
          <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between">
              <SkeletonBlock className="h-3 w-36" />
              <SkeletonBlock className="h-3 w-20" />
            </div>
            <SkeletonBlock className="h-6 w-full" />
            <SkeletonBlock className="h-6 w-full" />
            <SkeletonBlock className="h-6 w-full" />
          </div>
        </aside>
      </main>
    </div>
  );
}

export function EventRoomSkeleton() {
  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <header className="sticky top-0 z-30 bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-gutter-lg">
          <div className="flex items-center gap-gutter-lg">
            <div className="flex items-center gap-gutter-sm">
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
            </div>
            <div className="h-6 w-px bg-outline-variant" />
            <div className="flex items-center gap-gutter-sm">
              <SkeletonBlock className="h-5 w-44" />
              <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-status-negotiable-container text-on-status-negotiable-container font-mono text-mono-sm">
                <RefreshCw size={11} className="animate-spin" aria-hidden="true" />
                SYNCING
              </span>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-gutter-md">
            <SkeletonBlock className="h-6 w-20" />
            <SkeletonBlock className="h-6 w-24" />
            <SkeletonBlock className="h-6 w-20" />
          </div>

          <SkeletonBlock className="h-8 w-36 rounded" />
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-xl py-gutter-lg grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        <section className="lg:col-span-8 flex flex-col gap-gutter-md">
          <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between gap-gutter-md">
              <div className="flex items-center gap-gutter-sm">
                <div className="w-9 h-9 rounded bg-secondary-container text-on-secondary-container flex items-center justify-center">
                  <RefreshCw size={18} className="animate-spin" aria-hidden="true" />
                </div>
                <div>
                  <span className="font-label text-label-sm text-on-surface-variant">
                    SESSION INITIALIZATION
                  </span>
                  <h2 className="font-headline text-headline-md text-on-surface">
                    Fetching Group Availability &amp; Session State
                  </h2>
                </div>
              </div>
              <span className="font-mono text-mono-sm text-on-surface-variant">LIVE</span>
            </div>
            <div className="w-full h-2 rounded-full bg-surface-container overflow-hidden">
              <div className="h-full w-2/3 rounded-full bg-primary skeleton-shimmer" />
            </div>
          </div>

          <CalendarGridSkeleton />
        </section>

        <aside className="lg:col-span-4 flex flex-col gap-gutter-md">
          <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
            <SkeletonBlock className="h-3 w-32" />
            <SkeletonBlock className="h-5 w-44" />
            <SkeletonBlock className="h-16 w-full rounded" />
            <SkeletonBlock className="h-16 w-full rounded" />
            <SkeletonBlock className="h-16 w-full rounded" />
          </div>
          <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
            <SkeletonBlock className="h-3 w-28" />
            <SkeletonBlock className="h-10 w-full rounded" />
            <SkeletonBlock className="h-10 w-full rounded" />
            <SkeletonBlock className="h-10 w-full rounded" />
          </div>
        </aside>
      </main>
    </div>
  );
}

function CalendarGridSkeleton() {
  return (
    <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
      <div className="flex items-center justify-between gap-gutter-sm">
        <SkeletonBlock className="h-5 w-44" />
        <div className="flex items-center gap-gutter-xs">
          <SkeletonBlock className="h-6 w-20" />
          <SkeletonBlock className="h-6 w-20" />
        </div>
      </div>

      <div className="grid grid-cols-8 gap-gutter-sm pt-gutter-sm border-t border-outline-variant">
        {Array.from({ length: 32 }).map((_, i) => (
          <SkeletonBlock key={i} className={i < 8 ? "h-8" : "h-12"} />
        ))}
      </div>
    </div>
  );
}

export function CalendarContentSkeleton() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start animate-terminal-enter">
      <section className="lg:col-span-8 flex flex-col gap-gutter-md">
        <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-md flex items-center justify-between gap-gutter-md">
          <SkeletonBlock className="h-8 w-52 rounded" />
          <SkeletonBlock className="h-8 w-44 rounded" />
        </div>
        <CalendarGridSkeleton />
      </section>

      <aside className="lg:col-span-4 flex flex-col gap-gutter-lg">
        <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
          <SkeletonBlock className="h-3 w-32" />
          <SkeletonBlock className="h-5 w-40" />
          <SkeletonBlock className="h-16 w-full rounded" />
          <SkeletonBlock className="h-16 w-full rounded" />
          <SkeletonBlock className="h-16 w-full rounded" />
        </div>
        <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
          <SkeletonBlock className="h-3 w-28" />
          <SkeletonBlock className="h-10 w-full rounded" />
          <SkeletonBlock className="h-10 w-full rounded" />
        </div>
      </aside>
    </div>
  );
}

export function BrainstormContentSkeleton() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start animate-terminal-enter">
      <section className="lg:col-span-8 flex flex-col gap-gutter-md">
        <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <SkeletonBlock className="h-4 w-36" />
          <SkeletonBlock className="h-6 w-64" />
          <SkeletonBlock className="h-10 w-full rounded" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-md flex flex-col gap-gutter-sm"
            >
              <div className="flex justify-between">
                <SkeletonBlock className="h-5 w-24" />
                <SkeletonBlock className="h-5 w-16" />
              </div>
              <SkeletonBlock className="h-24 w-full rounded" />
              <div className="pt-gutter-sm border-t border-outline-variant flex justify-between">
                <SkeletonBlock className="h-6 w-20" />
                <SkeletonBlock className="h-6 w-32" />
              </div>
            </div>
          ))}
        </div>
      </section>

      <aside className="lg:col-span-4 flex flex-col gap-gutter-lg">
        <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
          <SkeletonBlock className="h-4 w-36" />
          <SkeletonBlock className="h-14 w-full rounded" />
          <SkeletonBlock className="h-14 w-full rounded" />
          <SkeletonBlock className="h-14 w-full rounded" />
        </div>
      </aside>
    </div>
  );
}

export function UnfurlLoadingCard() {
  return (
    <div
      role="status"
      className="animate-terminal-enter bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex items-center justify-between gap-gutter-md"
    >
      <div className="flex items-center gap-gutter-md flex-1 min-w-0">
        <div className="w-12 h-12 rounded bg-surface-container flex items-center justify-center text-on-surface-variant shrink-0">
          <Link2 size={20} aria-hidden="true" />
        </div>
        <div className="flex flex-col gap-gutter-xs flex-1 min-w-0">
          <span className="font-mono text-mono-sm text-on-surface-variant">
            UNFURLING LINK METADATA...
          </span>
          <SkeletonBlock className="h-4 w-2/3" />
          <SkeletonBlock className="h-3 w-1/3" />
        </div>
      </div>
      <span className="inline-flex items-center gap-1 px-gutter-sm py-gutter-xs rounded-sm bg-surface-container text-on-surface-variant font-mono text-mono-sm shrink-0">
        <RefreshCw size={11} className="animate-spin" aria-hidden="true" />
        FETCHING
      </span>
    </div>
  );
}

export function AgendaContentSkeleton() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start animate-terminal-enter">
      <section className="lg:col-span-8 flex flex-col gap-gutter-md">
        <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between">
            <SkeletonBlock className="h-6 w-52" />
            <SkeletonBlock className="h-9 w-44 rounded" />
          </div>
          <SkeletonBlock className="h-8 w-full rounded" />
        </div>

        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex items-center justify-between gap-gutter-md"
          >
            <div className="flex flex-col gap-gutter-xs flex-1">
              <SkeletonBlock className="h-4 w-40" />
              <SkeletonBlock className="h-5 w-2/3" />
            </div>
            <SkeletonBlock className="h-8 w-24 rounded" />
          </div>
        ))}
      </section>

      <aside className="lg:col-span-4 flex flex-col gap-gutter-md">
        <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
          <SkeletonBlock className="h-4 w-32" />
          <div className="grid grid-cols-2 gap-gutter-sm">
            <SkeletonBlock className="h-20 rounded" />
            <SkeletonBlock className="h-20 rounded" />
          </div>
          <SkeletonBlock className="h-12 w-full rounded" />
        </div>
      </aside>
    </div>
  );
}

export function SettingsSkeleton() {
  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <header className="sticky top-0 z-30 bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <SkeletonBlock className="h-8 w-44" />
          <SkeletonBlock className="h-8 w-36 rounded" />
        </div>
      </header>
      <main className="flex-1 max-w-xl w-full mx-auto px-gutter-xl py-section">
        <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-md">
          <SkeletonBlock className="h-4 w-28" />
          <SkeletonBlock className="h-7 w-44" />
          <SkeletonBlock className="h-10 w-full rounded" />
          <SkeletonBlock className="h-10 w-full rounded" />
          <SkeletonBlock className="h-9 w-32 rounded self-end" />
        </div>
      </main>
    </div>
  );
}

export function AuthSkeleton() {
  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <header className="bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <SkeletonBlock className="h-8 w-40" />
          <SkeletonBlock className="h-8 w-32 rounded" />
        </div>
      </header>
      <main className="flex-1 max-w-5xl w-full mx-auto px-gutter-xl py-section grid grid-cols-1 lg:grid-cols-12 gap-gutter-xl items-center">
        <div className="lg:col-span-5 bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-md">
          <SkeletonBlock className="h-5 w-28" />
          <SkeletonBlock className="h-8 w-3/4" />
          <SkeletonBlock className="h-16 w-full rounded" />
        </div>
        <div className="lg:col-span-7 bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-md">
          <SkeletonBlock className="h-5 w-36" />
          <SkeletonBlock className="h-10 w-full rounded" />
          <SkeletonBlock className="h-10 w-full rounded" />
          <SkeletonBlock className="h-10 w-full rounded" />
        </div>
      </main>
    </div>
  );
}
