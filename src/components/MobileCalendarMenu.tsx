"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "next-themes";
import type { BlockStatus, PermissionLevel } from "@/types/groupsync";
import type { TimeFormat } from "@/utils/calendarTime";
import {
  Ban,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns2,
  Globe,
  LayoutGrid,
  Lock,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Undo2,
  Users,
  X,
} from "lucide-react";

export type MobileCalendarMenuProps = {
  isHost: boolean;
  canEdit: boolean;
  effectiveCanEdit: boolean;
  roomPermission: PermissionLevel;
  onPermissionModeChange?: (perm: PermissionLevel) => void;
  activeBrush: BlockStatus;
  onSelectBrush: (status: BlockStatus) => void;
  onAddBlock: () => void;
  undoCount: number;
  lastUndoLabel?: string;
  isUndoing: boolean;
  isSaving: boolean;
  onUndo: () => void;
  onOpenAppleModal: () => void;
  isSyncingGoogle: boolean;
  onSyncGoogle: () => void;
  showGoogleSplit: boolean;
  onToggleGoogleSplit: () => void;
  dateSpanLabel: string;
  canPrevWeek: boolean;
  canNextWeek: boolean;
  onJumpToToday: () => void;
  onPrevWeek: () => void;
  onNextWeek: () => void;
  viewLayout: "consensus" | "compare";
  onChangeViewLayout: (layout: "consensus" | "compare") => void;
  displayTimeZone: string;
  timeZoneOptions: ReadonlyArray<{ value: string; label: string }>;
  onChangeTimeZone: (tz: string) => void;
  timeFormat: TimeFormat;
  onSetTimeFormat: (fmt: TimeFormat) => void;
  isSubmittingAvailability: boolean;
  isUnsubmitting: boolean;
  onSubmitAvailability: () => void;
  onUnsubmitAvailability: () => void;
};

const BRUSH_DOT_CLASS: Record<BlockStatus, string> = {
  green: "bg-green-500",
  orange: "bg-yellow-400",
  red: "bg-red-500",
};

export function MobileCalendarMenu({
  isHost,
  canEdit,
  effectiveCanEdit,
  roomPermission,
  onPermissionModeChange,
  activeBrush,
  onSelectBrush,
  onAddBlock,
  undoCount,
  lastUndoLabel,
  isUndoing,
  isSaving,
  onUndo,
  onOpenAppleModal,
  isSyncingGoogle,
  onSyncGoogle,
  showGoogleSplit,
  onToggleGoogleSplit,
  dateSpanLabel,
  canPrevWeek,
  canNextWeek,
  onJumpToToday,
  onPrevWeek,
  onNextWeek,
  viewLayout,
  onChangeViewLayout,
  displayTimeZone,
  timeZoneOptions,
  onChangeTimeZone,
  timeFormat,
  onSetTimeFormat,
  isSubmittingAvailability,
  isUnsubmitting,
  onSubmitAvailability,
  onUnsubmitAvailability,
}: MobileCalendarMenuProps) {
  const { resolvedTheme, setTheme } = useTheme();
  const [menuState, setMenuState] = useState<"closed" | "open" | "closing">("closed");
  const closeTimerRef = useRef<number | null>(null);

  const isOpen = menuState === "open";
  const isMounted = menuState !== "closed";
  const isClosing = menuState === "closing";

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const closeMenu = useCallback(() => {
    clearCloseTimer();
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setMenuState("closed");
      return;
    }
    setMenuState("closing");
    closeTimerRef.current = window.setTimeout(() => {
      setMenuState("closed");
      closeTimerRef.current = null;
    }, 160);
  }, [clearCloseTimer]);

  const openMenu = useCallback(() => {
    clearCloseTimer();
    setMenuState("open");
  }, [clearCloseTimer]);

  const toggleMenu = useCallback(() => {
    if (menuState === "open") {
      closeMenu();
    } else {
      openMenu();
    }
  }, [menuState, closeMenu, openMenu]);

  useEffect(() => {
    return () => clearCloseTimer();
  }, [clearCloseTimer]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenu();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, closeMenu]);

  if (typeof document === "undefined") return null;

  const isDark = resolvedTheme === "dark";

  return createPortal(
    <>
      {/* Backdrop & Pop-up Menu Panel */}
      {isMounted && (
        <>
          <div
            aria-hidden="true"
            onClick={closeMenu}
            className={`fixed inset-0 z-[45] bg-black/25 backdrop-blur-[2px] md:hidden ${
              isClosing
                ? "animate-backdrop-exit pointer-events-none"
                : "animate-backdrop-enter"
            }`}
          />

          <div
            role="dialog"
            aria-modal="true"
            aria-label="Calendar controls"
            className={`fixed z-50 md:hidden right-[max(0.75rem,env(safe-area-inset-right))] bottom-[calc(max(0.875rem,env(safe-area-inset-bottom))+72px)] w-[min(calc(100vw-1.5rem),340px)] max-h-[min(76dvh,600px)] overflow-y-auto overscroll-contain rounded-[20px] bg-surface-lowest/95 dark:bg-surface-low/95 backdrop-blur-xl border border-outline-variant/80 shadow-[0_20px_50px_rgba(0,0,0,0.28)] p-3.5 flex flex-col gap-3 ${
              isClosing
                ? "animate-ios-popover-exit pointer-events-none"
                : "animate-ios-popover-enter"
            }`}
          >
            {/* 1. Header */}
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-outline-variant/60">
              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                {effectiveCanEdit ? (
                  <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-primary/10 border border-primary/25 text-primary font-mono text-[11px] uppercase">
                    <Pencil size={11} aria-hidden="true" />
                    <span>EDIT MODE</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-surface-container border border-outline-variant text-on-surface-variant font-mono text-[11px] uppercase">
                    <Lock size={11} aria-hidden="true" />
                    <span>VIEW MODE</span>
                  </span>
                )}

                {!isHost && (
                  <span className="px-2 py-1 rounded-full bg-surface-container border border-outline-variant font-mono text-[10px] text-on-surface-variant uppercase">
                    {canEdit ? "CONTRIBUTOR" : "VIEW-ONLY"}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={closeMenu}
                aria-label="Close calendar menu"
                className="btn-press w-9 h-9 rounded-full bg-surface-container text-on-surface-variant hover:text-on-surface flex items-center justify-center shrink-0"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            {/* 2. Brush (Edit Mode only) */}
            {effectiveCanEdit && (
              <section className="flex flex-col gap-1.5">
                <span className="font-label text-[11px] uppercase tracking-wider text-on-surface-variant px-1">
                  Brush
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-[14px] bg-surface-container border border-outline-variant/60">
                  {(
                    [
                      [
                        "green",
                        "Available",
                        CheckCircle2,
                        "bg-green-500/20 text-green-950 dark:text-green-100 border-green-600/50 dark:border-green-400/50 shadow-sm",
                      ],
                      [
                        "orange",
                        "Maybe",
                        Clock,
                        "bg-yellow-400/25 text-yellow-950 dark:text-yellow-100 border-yellow-500/60 dark:border-yellow-400/50 shadow-sm",
                      ],
                      [
                        "red",
                        "Busy",
                        Ban,
                        "bg-red-500/20 text-red-950 dark:text-red-100 border-red-600/50 dark:border-red-400/50 shadow-sm",
                      ],
                    ] as [BlockStatus, string, typeof CheckCircle2, string][]
                  ).map(([status, label, Icon, activeCls]) => {
                    const active = activeBrush === status;
                    return (
                      <button
                        key={status}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onSelectBrush(status)}
                        className={`btn-press min-h-[44px] inline-flex flex-col items-center justify-center gap-0.5 px-2 py-1.5 rounded-[10px] border font-label text-[11px] ${
                          active
                            ? activeCls
                            : "bg-transparent text-on-surface-variant border-transparent"
                        }`}
                      >
                        <Icon size={15} aria-hidden="true" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* 3. Actions */}
            <section className="flex flex-col gap-2">
              <span className="font-label text-[11px] uppercase tracking-wider text-on-surface-variant px-1">
                Actions
              </span>

              {effectiveCanEdit && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onAddBlock();
                    }}
                    className="btn-press min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[14px] bg-primary text-on-primary font-label text-label-lg shadow-sm"
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span>Add Block</span>
                  </button>

                  <button
                    type="button"
                    disabled={undoCount === 0 || isUndoing || isSaving}
                    onClick={() => {
                      closeMenu();
                      onUndo();
                    }}
                    aria-label={
                      undoCount > 0 && lastUndoLabel
                        ? `Undo ${lastUndoLabel}`
                        : "Undo last calendar change"
                    }
                    className="btn-press min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[14px] bg-surface-container border border-outline-variant/70 text-on-surface font-label text-label-lg disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {isUndoing ? (
                      <RefreshCw size={15} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Undo2 size={15} aria-hidden="true" />
                    )}
                    <span>Undo</span>
                    {undoCount > 0 && (
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-full bg-surface-lowest text-on-surface-variant tabular-nums border border-outline-variant/60">
                        {undoCount}
                      </span>
                    )}
                  </button>
                </div>
              )}

              <div className="rounded-[14px] bg-surface-container/70 border border-outline-variant/60 divide-y divide-outline-variant/60 overflow-hidden">
                {effectiveCanEdit && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        closeMenu();
                        onOpenAppleModal();
                      }}
                      className="btn-press w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-surface-container active:bg-surface-high"
                    >
                      <span className="inline-flex items-center gap-2.5 font-label text-body-md text-on-surface">
                        <Calendar size={16} className="text-on-surface-variant" aria-hidden="true" />
                        <span>Apple / .ics</span>
                      </span>
                      <ChevronRight size={15} className="text-on-surface-variant" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      disabled={isSyncingGoogle}
                      onClick={() => {
                        closeMenu();
                        onSyncGoogle();
                      }}
                      className="btn-press w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-surface-container active:bg-surface-high disabled:opacity-60"
                    >
                      <span className="inline-flex items-center gap-2.5 font-label text-body-md text-on-surface">
                        {isSyncingGoogle ? (
                          <RefreshCw size={16} className="animate-spin text-primary" aria-hidden="true" />
                        ) : (
                          <Calendar size={16} className="text-on-surface-variant" aria-hidden="true" />
                        )}
                        <span>{isSyncingGoogle ? "Syncing..." : "Sync Google"}</span>
                      </span>
                      <ChevronRight size={15} className="text-on-surface-variant" aria-hidden="true" />
                    </button>
                  </>
                )}

                <button
                  type="button"
                  aria-pressed={showGoogleSplit}
                  onClick={() => {
                    closeMenu();
                    onToggleGoogleSplit();
                  }}
                  className="btn-press w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-surface-container active:bg-surface-high"
                >
                  <span className="inline-flex items-center gap-2.5 font-label text-body-md text-on-surface">
                    <Columns2 size={16} className="text-on-surface-variant" aria-hidden="true" />
                    <span>Calendar View</span>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full font-mono text-[10px] font-semibold uppercase ${
                      showGoogleSplit
                        ? "bg-primary text-on-primary"
                        : "bg-surface-lowest text-on-surface-variant border border-outline-variant/70"
                    }`}
                  >
                    {showGoogleSplit ? "ON" : "OFF"}
                  </span>
                </button>
              </div>
            </section>

            {/* 4. View & Schedule */}
            <section className="flex flex-col gap-2">
              <span className="font-label text-[11px] uppercase tracking-wider text-on-surface-variant px-1">
                View &amp; Schedule
              </span>

              {/* Consensus | Compare segmented control */}
              <div
                role="tablist"
                aria-label="Calendar layout view"
                className="grid grid-cols-2 gap-1 p-1 rounded-[14px] bg-surface-container border border-outline-variant/60"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewLayout === "consensus"}
                  onClick={() => onChangeViewLayout("consensus")}
                  className={`btn-press min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-[10px] font-label text-label-sm ${
                    viewLayout === "consensus"
                      ? "bg-surface-lowest text-on-surface border border-outline-variant shadow-sm"
                      : "text-on-surface-variant border border-transparent"
                  }`}
                >
                  <LayoutGrid size={14} aria-hidden="true" />
                  <span>Consensus</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewLayout === "compare"}
                  onClick={() => onChangeViewLayout("compare")}
                  className={`btn-press min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-[10px] font-label text-label-sm ${
                    viewLayout === "compare"
                      ? "bg-surface-lowest text-on-surface border border-outline-variant shadow-sm"
                      : "text-on-surface-variant border border-transparent"
                  }`}
                >
                  <Users size={14} aria-hidden="true" />
                  <span>Compare</span>
                </button>
              </div>

              {/* Week navigation bar */}
              <div className="flex items-center justify-between gap-1.5 p-1.5 rounded-[14px] bg-surface-container/70 border border-outline-variant/60">
                <button
                  type="button"
                  onClick={() => {
                    closeMenu();
                    onJumpToToday();
                  }}
                  className="btn-press min-h-[40px] px-3 rounded-[10px] bg-surface-lowest border border-outline-variant font-label text-label-sm text-on-surface shrink-0"
                >
                  Today
                </button>

                <span className="font-mono text-[10px] text-on-surface-variant uppercase truncate text-center flex-1 tabular-nums">
                  {dateSpanLabel}
                </span>

                <div className="inline-flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={!canPrevWeek}
                    onClick={onPrevWeek}
                    aria-label="Previous week"
                    className="btn-press w-10 h-10 rounded-[10px] bg-surface-lowest border border-outline-variant flex items-center justify-center text-on-surface disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <ChevronLeft size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={!canNextWeek}
                    onClick={onNextWeek}
                    aria-label="Next week"
                    className="btn-press w-10 h-10 rounded-[10px] bg-surface-lowest border border-outline-variant flex items-center justify-center text-on-surface disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Inset Settings Group: Timezone, Time Format, Appearance */}
              <div className="rounded-[14px] bg-surface-container/70 border border-outline-variant/60 divide-y divide-outline-variant/60 overflow-hidden">
                <label className="min-h-[44px] px-3.5 py-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-label text-body-sm text-on-surface shrink-0">
                    <Globe size={15} className="text-on-surface-variant" aria-hidden="true" />
                    <span>Timezone</span>
                  </span>
                  <select
                    aria-label="Display timezone"
                    value={displayTimeZone}
                    onChange={(e) => onChangeTimeZone(e.target.value)}
                    className="bg-transparent font-mono text-[12px] text-on-surface text-right focus:outline-none max-w-[165px] cursor-pointer"
                  >
                    {timeZoneOptions.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="min-h-[44px] px-3.5 py-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-label text-body-sm text-on-surface">
                    <Clock size={15} className="text-on-surface-variant" aria-hidden="true" />
                    <span>Time Format</span>
                  </span>
                  <div className="inline-flex items-center p-0.5 rounded-[10px] bg-surface-lowest border border-outline-variant/70">
                    {(["12h", "24h"] as TimeFormat[]).map((fmt) => {
                      const active = timeFormat === fmt;
                      return (
                        <button
                          key={fmt}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onSetTimeFormat(fmt)}
                          className={`btn-press min-h-[32px] px-2.5 rounded-[8px] font-mono text-[11px] uppercase tabular-nums ${
                            active
                              ? "bg-primary text-on-primary"
                              : "text-on-surface-variant"
                          }`}
                        >
                          {fmt.toUpperCase()}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="min-h-[44px] px-3.5 py-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-label text-body-sm text-on-surface">
                    {isDark ? (
                      <Moon size={15} className="text-on-surface-variant" aria-hidden="true" />
                    ) : (
                      <Sun size={15} className="text-on-surface-variant" aria-hidden="true" />
                    )}
                    <span>Appearance</span>
                  </span>
                  <div className="inline-flex items-center p-0.5 rounded-[10px] bg-surface-lowest border border-outline-variant/70">
                    <button
                      type="button"
                      aria-pressed={!isDark}
                      onClick={() => setTheme("light")}
                      className={`btn-press min-h-[32px] px-2.5 rounded-[8px] font-mono text-[11px] inline-flex items-center gap-1 ${
                        !isDark
                          ? "bg-primary text-on-primary"
                          : "text-on-surface-variant"
                      }`}
                    >
                      <Sun size={11} aria-hidden="true" />
                      <span>Light</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={isDark}
                      onClick={() => setTheme("dark")}
                      className={`btn-press min-h-[32px] px-2.5 rounded-[8px] font-mono text-[11px] inline-flex items-center gap-1 ${
                        isDark
                          ? "bg-primary text-on-primary"
                          : "text-on-surface-variant"
                      }`}
                    >
                      <Moon size={11} aria-hidden="true" />
                      <span>Dark</span>
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* 5. Room Permissions (Host only) */}
            {isHost && onPermissionModeChange && (
              <section className="flex flex-col gap-1.5">
                <span className="font-label text-[11px] uppercase tracking-wider text-on-surface-variant px-1">
                  Room Permissions
                </span>
                <div
                  role="tablist"
                  aria-label="Permission modes"
                  className="grid grid-cols-3 gap-1 p-1 rounded-[14px] bg-surface-container border border-outline-variant/60"
                >
                  {(
                    [
                      ["full_edit", "Full Edit"],
                      ["suggestion", "Suggestion"],
                      ["view_only", "View-Only"],
                    ] as [PermissionLevel, string][]
                  ).map(([perm, label]) => {
                    const selected = roomPermission === perm;
                    return (
                      <button
                        key={perm}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => onPermissionModeChange(perm)}
                        className={`btn-press min-h-[44px] px-1.5 py-1 rounded-[10px] font-label text-[11px] ${
                          selected
                            ? "bg-surface-lowest text-on-surface border border-outline-variant shadow-sm"
                            : "text-on-surface-variant border border-transparent"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </>
      )}

      {/* Floating Submit / Unsubmit Pill stacked above the Circular Menu Button */}
      {canEdit &&
        !isMounted &&
        (effectiveCanEdit ? (
          <button
            type="button"
            disabled={isSubmittingAvailability || isSaving}
            onClick={onSubmitAvailability}
            style={{
              bottom: "calc(max(0.875rem, env(safe-area-inset-bottom)) + 70px)",
              right: "max(0.75rem, env(safe-area-inset-right))",
            }}
            className="md:hidden fixed z-30 btn-press inline-flex items-center gap-1.5 h-[40px] px-3.5 rounded-full bg-green-600 text-white font-label text-label-lg shadow-[0_6px_20px_rgba(0,0,0,0.18)] hover:bg-green-700 disabled:opacity-60"
          >
            {isSubmittingAvailability ? (
              <RefreshCw size={15} className="animate-spin" aria-hidden="true" />
            ) : (
              <CheckCircle2 size={15} aria-hidden="true" />
            )}
            <span>{isSubmittingAvailability ? "Submitting..." : "Submit"}</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={isUnsubmitting}
            onClick={onUnsubmitAvailability}
            style={{
              bottom: "calc(max(0.875rem, env(safe-area-inset-bottom)) + 70px)",
              right: "max(0.75rem, env(safe-area-inset-right))",
            }}
            className="md:hidden fixed z-30 btn-press inline-flex items-center gap-1.5 h-[40px] px-3.5 rounded-full ios-liquid-glass text-on-surface font-label text-label-lg disabled:opacity-60"
          >
            {isUnsubmitting ? (
              <RefreshCw size={15} className="animate-spin" aria-hidden="true" />
            ) : (
              <RotateCcw size={15} aria-hidden="true" />
            )}
            <span>{isUnsubmitting ? "Opening..." : "Unsubmit"}</span>
          </button>
        ))}

      {/* Bottom-Right Liquid Glass Circular Menu Button */}
      <button
        type="button"
        onClick={toggleMenu}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={isOpen ? "Close calendar menu" : "Open calendar menu"}
        style={{
          bottom: "max(0.875rem, env(safe-area-inset-bottom))",
          right: "max(0.75rem, env(safe-area-inset-right))",
        }}
        className={`md:hidden fixed ${
          isMounted ? "z-50" : "z-30"
        } btn-press w-[60px] h-[60px] rounded-full flex items-center justify-center transition-colors duration-200 ${
          isOpen
            ? "bg-primary text-on-primary shadow-[0_8px_24px_rgba(0,0,0,0.28)] ring-1 ring-white/15 dark:ring-black/15"
            : "ios-liquid-glass text-primary"
        }`}
      >
        {isOpen ? (
          <X size={22} aria-hidden="true" />
        ) : (
          <SlidersHorizontal size={21} strokeWidth={2.1} aria-hidden="true" />
        )}
        {effectiveCanEdit && !isOpen && (
          <span
            aria-hidden="true"
            className={`absolute top-1.5 right-1.5 w-3 h-3 rounded-full ring-2 ring-surface-lowest ${BRUSH_DOT_CLASS[activeBrush]}`}
          />
        )}
      </button>
    </>,
    document.body
  );
}
