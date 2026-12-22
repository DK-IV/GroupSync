"use client";

import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "next-themes";
import { Calendar, Lightbulb, ListChecks, Moon, Sun } from "lucide-react";

export type RoomModuleTab = "calendar" | "brainstorm" | "agenda";

type MobileRoomTabBarProps = {
  activeTab: RoomModuleTab;
  onSelectTab: (tab: RoomModuleTab) => void;
};

const TABS: ReadonlyArray<{
  id: RoomModuleTab;
  label: string;
  Icon: typeof Calendar;
}> = [
  { id: "calendar", label: "Calendar", Icon: Calendar },
  { id: "brainstorm", label: "Brainstorm", Icon: Lightbulb },
  { id: "agenda", label: "Agenda", Icon: ListChecks },
];

const emptySubscribe = () => () => {};

export function MobileRoomTabBar({ activeTab, onSelectTab }: MobileRoomTabBarProps) {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.dataset.mobileRoomDock = "true";
    return () => {
      delete document.body.dataset.mobileRoomDock;
    };
  }, []);

  if (!mounted || typeof document === "undefined") return null;

  const activeIndex = Math.max(
    0,
    TABS.findIndex((t) => t.id === activeTab)
  );
  const isDark = resolvedTheme === "dark";

  return createPortal(
    <>
      {/* Floating iOS 26 Liquid Glass Tab Pill */}
      <nav
        aria-label="Workspace modules"
        className="md:hidden fixed z-30"
        style={{
          bottom: "max(0.875rem, env(safe-area-inset-bottom))",
          left: "max(0.75rem, env(safe-area-inset-left))",
          right: "calc(max(0.75rem, env(safe-area-inset-right)) + 70px)",
        }}
      >
        <div className="mx-auto max-w-[340px] h-[60px] p-[5px] rounded-full ios-liquid-glass">
          <div role="tablist" className="relative grid grid-cols-3 h-full w-full">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-1/3 rounded-full ios-liquid-glass-active-pill transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
              style={{ transform: `translateX(${activeIndex * 100}%)` }}
            />

            {TABS.map(({ id, label, Icon }) => {
              const isActive = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onSelectTab(id)}
                  className={`relative z-10 flex flex-col items-center justify-center gap-0.5 rounded-full select-none transition-colors duration-200 ${
                    isActive
                      ? "text-primary"
                      : "text-on-surface-variant hover:text-on-surface"
                  }`}
                >
                  <Icon
                    size={20}
                    strokeWidth={isActive ? 2.35 : 1.85}
                    aria-hidden="true"
                  />
                  <span className="font-label text-[11px] leading-none tracking-[-0.01em] truncate max-w-full px-1">
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Detached Liquid Glass Theme Circle on non-calendar tabs */}
      {activeTab !== "calendar" && (
        <button
          type="button"
          onClick={() => setTheme(isDark ? "light" : "dark")}
          aria-label="Toggle theme"
          title="Toggle Light / Dark Theme"
          style={{
            bottom: "max(0.875rem, env(safe-area-inset-bottom))",
            right: "max(0.75rem, env(safe-area-inset-right))",
          }}
          className="md:hidden fixed z-30 btn-press w-[60px] h-[60px] rounded-full ios-liquid-glass flex items-center justify-center text-on-surface"
        >
          {isDark ? (
            <Sun size={21} className="text-status-negotiable" aria-hidden="true" />
          ) : (
            <Moon size={21} className="text-primary" aria-hidden="true" />
          )}
        </button>
      )}
    </>,
    document.body
  );
}
