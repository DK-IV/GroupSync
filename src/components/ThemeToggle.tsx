"use client";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

const emptySubscribe = () => () => {};

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  if (!mounted) {
    return (
      <div className="theme-toggle-floating fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] right-[max(1.25rem,env(safe-area-inset-right))] h-[38px] sm:h-[34px] w-[82px]" />
    );
  }

  const isDark = resolvedTheme === "dark";

  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      className="theme-toggle-floating fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] right-[max(1.25rem,env(safe-area-inset-right))] z-50 inline-flex items-center gap-gutter-xs min-h-[38px] sm:min-h-0 px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant text-on-surface shadow-sm hover:bg-surface-low transition-colors duration-state-change font-mono text-mono-sm"
      aria-label="Toggle Theme"
      title="Toggle Light / Dark Theme"
    >
      {isDark ? (
        <>
          <Sun size={14} className="text-status-negotiable" />
          <span>LIGHT</span>
        </>
      ) : (
        <>
          <Moon size={14} className="text-primary" />
          <span>DARK</span>
        </>
      )}
    </button>
  );
}
