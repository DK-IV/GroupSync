import { CandlestickChart, RefreshCw } from "lucide-react";

export default function RootLoading() {
  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <header className="bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
        <div className="max-w-7xl mx-auto flex items-center gap-gutter-sm">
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
      </header>

      <main className="flex-1 max-w-md w-full mx-auto px-gutter-xl flex items-center justify-center">
        <div className="w-full bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-md animate-terminal-enter">
          <div className="flex items-center justify-between">
            <span className="font-mono text-mono-sm text-on-surface-variant">
              INITIALIZING WORKSPACE
            </span>
            <RefreshCw size={15} className="animate-spin text-primary" aria-hidden="true" />
          </div>
          <div className="w-full h-2 rounded-full bg-surface-container overflow-hidden">
            <div className="h-full w-2/3 rounded-full bg-primary skeleton-shimmer" />
          </div>
        </div>
      </main>
    </div>
  );
}
