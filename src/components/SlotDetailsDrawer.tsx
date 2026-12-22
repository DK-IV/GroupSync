"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Ban, CheckCircle2, Clock, HelpCircle, RotateCcw, X } from "lucide-react";
import {
  formatTimeRange,
  getConsensusSlotBackground,
  type TimeFormat,
} from "@/utils/calendarTime";

export type SlotMemberEntry = {
  id: string;
  name: string;
  color: string;
  note?: string;
  isLocal?: boolean;
};

export type InspectedSlot = {
  dateIso: string;
  dayLabel: string;
  startMins: number;
  endMins: number;
  tier: "all_free" | "partial" | "busy" | "empty";
  available: SlotMemberEntry[];
  maybe: SlotMemberEntry[];
  busy: SlotMemberEntry[];
  unset: SlotMemberEntry[];
  totalSelected: number;
};

interface SlotDetailsDrawerProps {
  slot: InspectedSlot | null;
  timeZoneLabel: string;
  timeFormat?: TimeFormat;
  canEdit: boolean;
  onClose: () => void;
  onEnterEditMode?: () => void;
}

export function SlotDetailsDrawer({
  slot,
  timeZoneLabel,
  timeFormat = "24h",
  canEdit,
  onClose,
  onEnterEditMode,
}: SlotDetailsDrawerProps) {
  useEffect(() => {
    if (!slot) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [slot, onClose]);

  if (!slot || typeof document === "undefined") return null;

  const hasMixedOverlap =
    [slot.available.length, slot.maybe.length, slot.busy.length].filter((c) => c > 0).length >= 2;
  const mixedBg = hasMixedOverlap
    ? getConsensusSlotBackground(
        slot.available.length,
        slot.maybe.length,
        slot.busy.length,
        slot.totalSelected
      )
    : undefined;

  const summary =
    slot.tier === "all_free"
      ? {
          label: `All Free · ${slot.available.length}/${slot.totalSelected}`,
          badgeCls:
            "bg-green-500/20 text-green-950 dark:text-green-100 border-green-600/35 dark:border-green-400/35",
          Icon: CheckCircle2,
          bg: undefined as string | undefined,
        }
      : slot.tier === "partial"
      ? {
          label: `Some Free / Maybe · ${slot.available.length + slot.maybe.length}/${slot.totalSelected}`,
          badgeCls: hasMixedOverlap
            ? "text-on-surface border-outline-variant"
            : "bg-yellow-400/25 text-yellow-950 dark:text-yellow-100 border-yellow-500/40 dark:border-yellow-400/40",
          Icon: Clock,
          bg: mixedBg,
        }
      : slot.tier === "busy"
      ? {
          label: `Busy · 0/${slot.totalSelected} free`,
          badgeCls:
            "bg-red-500/20 text-red-950 dark:text-red-100 border-red-600/35 dark:border-red-400/35",
          Icon: Ban,
          bg: undefined as string | undefined,
        }
      : {
          label: "No responses yet",
          badgeCls: "bg-surface-container text-on-surface-variant border-outline-variant",
          Icon: HelpCircle,
          bg: undefined as string | undefined,
        };

  const SummaryIcon = summary.Icon;

  const renderGroup = (
    title: string,
    entries: SlotMemberEntry[],
    icon: React.ReactNode,
    badgeCls: string
  ) => {
    if (entries.length === 0) return null;
    return (
      <section className="flex flex-col gap-gutter-xs">
        <div className="flex items-center justify-between gap-gutter-xs">
          <div className="inline-flex items-center gap-gutter-xs font-label text-label-sm text-on-surface">
            {icon}
            <span className="uppercase">{title}</span>
          </div>
          <span
            className={`px-gutter-sm py-0.5 rounded-sm font-mono text-mono-sm tabular-nums ${badgeCls}`}
          >
            {entries.length}
          </span>
        </div>
        <ul className="divide-y divide-outline-variant rounded border border-outline-variant bg-surface-low/60">
          {entries.map((entry) => (
            <li key={entry.id} className="px-gutter-md py-gutter-sm flex flex-col gap-1">
              <div className="flex items-center justify-between gap-gutter-sm min-w-0">
                <div className="flex items-center gap-gutter-sm min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: entry.color }}
                    aria-hidden="true"
                  />
                  <span className="font-title text-title-sm text-on-surface truncate">
                    {entry.name}
                    {entry.isLocal ? " (You)" : ""}
                  </span>
                </div>
              </div>
              {entry.note && (
                <p className="pl-[18px] font-body text-body-sm text-on-surface-variant break-words">
                  {entry.note}
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>
    );
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/35 flex items-end sm:items-stretch sm:justify-end animate-backdrop-enter"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="slot-drawer-title"
        className="animate-dialog-enter bg-surface-lowest border-t sm:border-t-0 sm:border-l border-outline-variant rounded-t-lg sm:rounded-none shadow-2xl w-full sm:max-w-sm max-h-[85dvh] sm:max-h-none sm:h-full flex flex-col"
      >
        {/* Header */}
        <header className="px-gutter-lg py-gutter-md border-b border-outline-variant flex items-start justify-between gap-gutter-sm bg-surface-low shrink-0">
          <div className="flex flex-col gap-gutter-xs min-w-0">
            <span className="font-mono text-mono-sm text-on-surface-variant uppercase">
              SLOT DETAILS · READ-ONLY
            </span>
            <h3
              id="slot-drawer-title"
              className="font-headline text-headline-md text-on-surface"
            >
              {slot.dayLabel}
            </h3>
            <div className="flex flex-wrap items-center gap-gutter-xs">
              <span className="font-mono text-mono-md text-on-surface tabular-nums">
                {formatTimeRange(slot.startMins, slot.endMins, timeFormat)}
              </span>
              <span className="px-1.5 py-0.5 rounded-sm bg-surface-container border border-outline-variant font-mono text-[10px] text-on-surface-variant">
                {timeZoneLabel}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close slot details"
            className="btn-press w-9 h-9 sm:w-8 sm:h-8 rounded border border-outline-variant bg-surface-lowest text-on-surface-variant flex items-center justify-center hover:bg-surface-container shrink-0"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        {/* Summary Badge */}
        <div className="px-gutter-lg py-gutter-sm border-b border-outline-variant shrink-0">
          <span
            className={`inline-flex items-center gap-1.5 px-gutter-sm py-1 rounded-sm border font-label text-label-sm ${summary.badgeCls}`}
            style={summary.bg ? { background: summary.bg } : undefined}
          >
            <SummaryIcon size={14} aria-hidden="true" />
            <span>{summary.label}</span>
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-gutter-lg py-gutter-md flex flex-col gap-gutter-md">
          {renderGroup(
            "Available",
            slot.available,
            <CheckCircle2
              size={14}
              className="text-green-700 dark:text-green-300"
              aria-hidden="true"
            />,
            "bg-green-500/20 text-green-950 dark:text-green-100"
          )}

          {renderGroup(
            "Maybe / Flexible",
            slot.maybe,
            <Clock
              size={14}
              className="text-yellow-700 dark:text-yellow-300"
              aria-hidden="true"
            />,
            "bg-yellow-400/25 text-yellow-950 dark:text-yellow-100"
          )}

          {renderGroup(
            "Busy",
            slot.busy,
            <Ban
              size={14}
              className="text-red-700 dark:text-red-300"
              aria-hidden="true"
            />,
            "bg-red-500/20 text-red-950 dark:text-red-100"
          )}

          {renderGroup(
            "No Response",
            slot.unset,
            <HelpCircle size={14} className="text-on-surface-variant" aria-hidden="true" />,
            "bg-surface-container text-on-surface-variant"
          )}

          {slot.available.length === 0 &&
            slot.maybe.length === 0 &&
            slot.busy.length === 0 &&
            slot.unset.length === 0 && (
              <div className="rounded border border-dashed border-outline-variant p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
                No participants selected in the filter bar.
              </div>
            )}
        </div>

        {/* Footer */}
        <footer className="px-gutter-lg py-gutter-md border-t border-outline-variant bg-surface-low flex items-center justify-between gap-gutter-sm shrink-0">
          {canEdit && onEnterEditMode ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onEnterEditMode();
              }}
              className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-container"
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>Unsubmit to Edit</span>
            </button>
          ) : (
            <div />
          )}
          <button
            type="button"
            onClick={onClose}
            className="btn-press px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
          >
            Close
          </button>
        </footer>
      </aside>
    </div>,
    document.body
  );
}
