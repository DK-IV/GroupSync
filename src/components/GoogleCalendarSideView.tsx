"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { BlockStatus } from "@/types/groupsync";
import { formatHourLabel, type TimeFormat } from "@/utils/calendarTime";
import {
  AlertCircle,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Download,
  KeyRound,
  Link2,
  Lock,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";

const PIXELS_PER_HOUR = 60;
const PIXELS_PER_MIN = PIXELS_PER_HOUR / 60;

function sanitizeHexColor(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(trimmed) ? trimmed : undefined;
}

export type CalendarSideSource = "google" | "icloud" | "ics";

export type GoogleCalendarMeta = {
  id: string;
  summary: string;
  primary?: boolean;
  backgroundColor?: string;
};

export type GoogleCalendarItem = {
  id: string;
  summary: string;
  location?: string;
  startIso: string;
  endIso: string;
  isAllDay: boolean;
  allDayDateIso?: string;
  calendarId?: string;
  calendarName?: string;
  calendarColor?: string;
  isBusy?: boolean;
};

type LocalBlockRef = {
  id: string;
  start_time: string;
  end_time: string;
  status_color: BlockStatus;
};

type TimedPlacement = {
  item: GoogleCalendarItem;
  startMins: number;
  endMins: number;
  lane: number;
  laneCount: number;
};

interface GoogleCalendarSideViewProps {
  activeSource: CalendarSideSource;
  onSourceChange: (source: CalendarSideSource) => void;
  days: Date[];
  utcOffsetLabel: string;
  timeFormat?: TimeFormat;
  dateSpanLabel: string;
  hours: number[];
  calendars: GoogleCalendarMeta[];
  selectedCalendarIds: string[];
  onToggleCalendar: (calendarId: string) => void;
  onSelectAllCalendars: () => void;
  onSelectPrimaryOnly: () => void;
  events: GoogleCalendarItem[];
  loading: boolean;
  needsReconnect: boolean;
  errorMessage: string | null;
  canEdit: boolean;
  localBlocks: LocalBlockRef[];
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  onRefresh: () => void;
  onReconnect: () => void;
  reconnectLoading: boolean;
  onClose: () => void;
  onQuickMark: (
    item: GoogleCalendarItem,
    status: BlockStatus,
    includeTitle: boolean
  ) => Promise<void> | void;
  canSyncBusyBlocks?: boolean;
  onSyncVisibleBusy?: () => void;
  syncingBusy?: boolean;
  // iCloud CalDAV
  icloudConnected: boolean;
  icloudConnecting: boolean;
  icloudEmailLabel?: string;
  onConnectIcloud: (appleId: string, appPassword: string) => Promise<void>;
  onDisconnectIcloud: () => void;
  // .ics / webcal
  icsConnected: boolean;
  icsLoading: boolean;
  icsSourceLabel?: string;
  icsFeedUrl?: string;
  onLoadIcsUrl: (url: string) => Promise<void>;
  onLoadIcsFile: (file: File) => Promise<void>;
  onClearIcs: () => void;
}

function formatObjToIsoDate(d: Date): string {
  const tz = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - tz).toISOString().slice(0, 10);
}

function formatTimeHm(iso: string, format: TimeFormat = "24h"): string {
  const d = new Date(iso);
  if (format === "12h") {
    const h24 = d.getHours();
    const suffix = h24 >= 12 ? "PM" : "AM";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${String(d.getMinutes()).padStart(2, "0")} ${suffix}`;
  }
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function layoutDayTimedEvents(
  dayEvents: GoogleCalendarItem[],
  dayStartMs: number,
  dayEndMs: number
): TimedPlacement[] {
  const clipped = dayEvents
    .map((item) => {
      const sMs = Math.max(dayStartMs, new Date(item.startIso).getTime());
      const eMs = Math.min(dayEndMs, new Date(item.endIso).getTime());
      const startMins = Math.floor((sMs - dayStartMs) / 60000);
      const endMins = Math.max(startMins + 15, Math.ceil((eMs - dayStartMs) / 60000));
      return { item, startMins, endMins };
    })
    .filter((entry) => entry.endMins > entry.startMins)
    .sort((a, b) => a.startMins - b.startMins || a.endMins - b.endMins);

  if (clipped.length === 0) return [];

  const placements: TimedPlacement[] = [];
  let cluster: typeof clipped = [];
  let clusterMaxEnd = -1;

  const flushCluster = () => {
    if (cluster.length === 0) return;
    const laneEndTimes: number[] = [];
    const assigned: Array<{
      item: GoogleCalendarItem;
      startMins: number;
      endMins: number;
      lane: number;
    }> = [];

    for (const ev of cluster) {
      let assignedLane = laneEndTimes.findIndex((endT) => endT <= ev.startMins);
      if (assignedLane === -1) {
        assignedLane = laneEndTimes.length;
        laneEndTimes.push(ev.endMins);
      } else {
        laneEndTimes[assignedLane] = ev.endMins;
      }
      assigned.push({ ...ev, lane: assignedLane });
    }

    const laneCount = Math.max(1, laneEndTimes.length);
    for (const a of assigned) {
      placements.push({ ...a, laneCount });
    }
    cluster = [];
    clusterMaxEnd = -1;
  };

  for (const ev of clipped) {
    if (cluster.length > 0 && ev.startMins >= clusterMaxEnd) {
      flushCluster();
    }
    cluster.push(ev);
    clusterMaxEnd = Math.max(clusterMaxEnd, ev.endMins);
  }
  flushCluster();

  return placements;
}

const MATCHED_BADGE: Record<BlockStatus, { text: string; cls: string }> = {
  red: {
    text: "BUSY",
    cls: "bg-status-busy text-on-status-busy",
  },
  orange: {
    text: "NEGOTIABLE",
    cls: "bg-status-negotiable text-on-status-negotiable",
  },
  green: {
    text: "OPEN",
    cls: "bg-status-open text-on-status-open",
  },
};

export function GoogleCalendarSideView({
  activeSource,
  onSourceChange,
  days,
  utcOffsetLabel,
  timeFormat = "24h",
  dateSpanLabel,
  hours,
  calendars,
  selectedCalendarIds,
  onToggleCalendar,
  onSelectAllCalendars,
  onSelectPrimaryOnly,
  events,
  loading,
  needsReconnect,
  errorMessage,
  canEdit,
  localBlocks,
  scrollRef,
  onScroll,
  onRefresh,
  onReconnect,
  reconnectLoading,
  onClose,
  onQuickMark,
  canSyncBusyBlocks = false,
  onSyncVisibleBusy,
  syncingBusy = false,
  icloudConnected,
  icloudConnecting,
  icloudEmailLabel,
  onConnectIcloud,
  onDisconnectIcloud,
  icsConnected,
  icsLoading,
  icsSourceLabel,
  icsFeedUrl,
  onLoadIcsUrl,
  onLoadIcsFile,
  onClearIcs,
}: GoogleCalendarSideViewProps) {
  const [selectedEvent, setSelectedEvent] = useState<GoogleCalendarItem | null>(null);
  const [includeTitle, setIncludeTitle] = useState(false);
  const [marking, setMarking] = useState(false);
  const [pickerState, setPickerState] = useState<"closed" | "open" | "closing">("closed");
  const [pickerPos, setPickerPos] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const pickerTimerRef = useRef<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Inline iCloud CalDAV connection form state (kept in memory only)
  const [appleIdInput, setAppleIdInput] = useState("");
  const [appPasswordInput, setAppPasswordInput] = useState("");

  // Inline .ics / webcal input state
  const [icsUrlInput, setIcsUrlInput] = useState(icsFeedUrl || "");
  const icsFileInputRef = useRef<HTMLInputElement>(null);

  const isPickerOpen = pickerState === "open";
  const isPickerMounted = pickerState !== "closed";
  const isPickerClosing = pickerState === "closing";

  const clearPickerTimer = useCallback(() => {
    if (pickerTimerRef.current !== null) {
      window.clearTimeout(pickerTimerRef.current);
      pickerTimerRef.current = null;
    }
  }, []);

  const computePickerPosition = useCallback(() => {
    if (typeof window === "undefined" || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const width = Math.min(300, window.innerWidth - 24);
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12);
    const top = Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - 160));
    setPickerPos({ top, left, width });
  }, []);

  const openPicker = useCallback(() => {
    clearPickerTimer();
    computePickerPosition();
    setPickerState("open");
  }, [clearPickerTimer, computePickerPosition]);

  const closePicker = useCallback(() => {
    clearPickerTimer();
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setPickerState("closed");
      return;
    }
    setPickerState("closing");
    pickerTimerRef.current = window.setTimeout(() => {
      setPickerState("closed");
      pickerTimerRef.current = null;
    }, 180);
  }, [clearPickerTimer]);

  const togglePicker = useCallback(() => {
    if (pickerState === "open") {
      closePicker();
    } else {
      openPicker();
    }
  }, [pickerState, closePicker, openPicker]);

  useEffect(() => {
    return () => clearPickerTimer();
  }, [clearPickerTimer]);

  useEffect(() => {
    if (!isPickerOpen) return;
    const handlePickerKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closePicker();
      }
    };
    const handleViewportChange = () => {
      computePickerPosition();
    };
    window.addEventListener("keydown", handlePickerKey);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      window.removeEventListener("keydown", handlePickerKey);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [isPickerOpen, closePicker, computePickerPosition]);

  useEffect(() => {
    if (!selectedEvent) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedEvent(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedEvent]);

  const openEventModal = (item: GoogleCalendarItem) => {
    setIncludeTitle(false);
    setSelectedEvent(item);
  };

  const getMatchedStatus = useMemo(() => {
    return (item: GoogleCalendarItem): BlockStatus | null => {
      const evStart = new Date(item.startIso).getTime();
      const evEnd = new Date(item.endIso).getTime();
      let bestMatch: BlockStatus | null = null;
      for (const b of localBlocks) {
        const bStart = new Date(b.start_time).getTime();
        const bEnd = new Date(b.end_time).getTime();
        if (bStart === evStart && bEnd === evEnd) {
          return b.status_color;
        }
        const overlap = Math.min(evEnd, bEnd) - Math.max(evStart, bStart);
        if (overlap > 0 && overlap >= (evEnd - evStart) * 0.6) {
          bestMatch = b.status_color;
        }
      }
      return bestMatch;
    };
  }, [localBlocks]);

  const allDayEvents = useMemo(() => events.filter((ev) => ev.isAllDay), [events]);
  const timedEvents = useMemo(() => events.filter((ev) => !ev.isAllDay), [events]);

  const handleMarkClick = async (status: BlockStatus) => {
    if (!selectedEvent || !canEdit || marking) return;
    setMarking(true);
    try {
      await onQuickMark(selectedEvent, status, includeTitle);
      setSelectedEvent(null);
    } finally {
      setMarking(false);
    }
  };

  const handleIcloudSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appleIdInput.trim() || !appPasswordInput.trim() || icloudConnecting) return;
    await onConnectIcloud(appleIdInput.trim(), appPasswordInput.trim());
    setAppPasswordInput("");
  };

  const handleIcsUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!icsUrlInput.trim() || icsLoading) return;
    await onLoadIcsUrl(icsUrlInput.trim());
  };

  const isSourceConnected =
    activeSource === "google"
      ? !needsReconnect
      : activeSource === "icloud"
      ? icloudConnected
      : icsConnected;

  const showCalendarPicker =
    (activeSource === "google" || activeSource === "icloud") &&
    calendars.length > 0 &&
    isSourceConnected;

  const headerTitle =
    activeSource === "google"
      ? "My Google Calendar"
      : activeSource === "icloud"
      ? icloudEmailLabel
        ? `iCloud · ${icloudEmailLabel}`
        : "My iCloud Calendar"
      : icsSourceLabel || "Subscribed Calendar";

  const sourceLabelUpper =
    activeSource === "google"
      ? "GOOGLE"
      : activeSource === "icloud"
      ? "ICLOUD"
      : ".ICS";

  return (
    <div className="bg-[#f8faff] dark:bg-[#0a1220] border border-blue-300/80 dark:border-blue-800/60 border-t-2 border-t-blue-500 dark:border-t-blue-400 rounded-md animate-terminal-enter">
      {/* Header matching GroupSync Calendar height & typography */}
      <div className="px-gutter-lg py-gutter-md border-b border-blue-200/80 dark:border-blue-800/60 rounded-t-md flex flex-col gap-gutter-sm bg-[#edf3ff] dark:bg-[#101c33]">
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-sm min-w-0">
            <span className="w-6 h-6 rounded bg-blue-600/15 dark:bg-blue-400/15 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
              <Calendar size={14} aria-hidden="true" />
            </span>
            <h2 className="font-headline text-headline-md text-on-surface truncate">
              {headerTitle}
            </h2>
            <span className="inline-flex items-center gap-1 px-gutter-sm py-0.5 rounded-sm bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200 border border-blue-200/80 dark:border-blue-700/50 font-mono text-mono-sm shrink-0">
              <Lock size={10} aria-hidden="true" />
              PRIVATE
            </span>
            <span className="hidden xl:inline font-mono text-mono-sm text-on-surface-variant tabular-nums uppercase truncate">
              {dateSpanLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-gutter-xs">
            {/* Source Switcher */}
            <div
              role="tablist"
              aria-label="Private calendar source"
              className="inline-flex items-center p-0.5 rounded border border-outline-variant bg-surface-lowest"
            >
              {(
                [
                  ["google", "Google"],
                  ["icloud", "iCloud"],
                  ["ics", ".ics"],
                ] as [CalendarSideSource, string][]
              ).map(([src, label]) => {
                const selected = activeSource === src;
                return (
                  <button
                    key={src}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => onSourceChange(src)}
                    className={`btn-press px-gutter-sm py-0.5 rounded-sm font-label text-label-sm ${
                      selected
                        ? "bg-primary text-on-primary"
                        : "text-on-surface-variant hover:text-on-surface"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {showCalendarPicker && (
              <button
                ref={triggerRef}
                type="button"
                onClick={togglePicker}
                aria-expanded={isPickerOpen}
                aria-haspopup="dialog"
                title={`Choose which ${sourceLabelUpper} calendars to preview`}
                className="btn-press inline-flex items-center gap-gutter-xs h-7 px-gutter-sm rounded border border-outline-variant bg-surface-lowest font-label text-label-sm text-on-surface hover:bg-surface-container"
              >
                <span className="truncate">Calendars ({selectedCalendarIds.length})</span>
                <ChevronDown
                  size={13}
                  aria-hidden="true"
                  className={`text-on-surface-variant transition-transform duration-200 ${
                    isPickerOpen ? "rotate-180" : ""
                  }`}
                />
              </button>
            )}

            {canSyncBusyBlocks && isSourceConnected && events.length > 0 && onSyncVisibleBusy && (
              <button
                type="button"
                disabled={syncingBusy || loading}
                onClick={onSyncVisibleBusy}
                title="Import visible busy events onto the GroupSync grid"
                className="btn-press inline-flex items-center gap-1 h-7 px-gutter-sm rounded bg-primary text-on-primary font-label text-label-sm hover:opacity-90 disabled:opacity-50"
              >
                <Download size={12} aria-hidden="true" />
                <span>{syncingBusy ? "Syncing..." : "Sync Busy"}</span>
              </button>
            )}

            {activeSource === "icloud" && icloudConnected && (
              <button
                type="button"
                onClick={onDisconnectIcloud}
                className="btn-press h-7 px-gutter-sm rounded border border-outline-variant bg-surface-lowest font-label text-label-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container"
              >
                Disconnect
              </button>
            )}

            {activeSource === "ics" && icsConnected && (
              <button
                type="button"
                onClick={onClearIcs}
                className="btn-press h-7 px-gutter-sm rounded border border-outline-variant bg-surface-lowest font-label text-label-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container"
              >
                Clear
              </button>
            )}

            {isSourceConnected && (
              <button
                type="button"
                disabled={loading}
                onClick={onRefresh}
                aria-label="Refresh calendar view"
                title="Refresh calendar"
                className="btn-press w-9 h-9 sm:w-7 sm:h-7 rounded border border-outline-variant bg-surface-lowest flex items-center justify-center text-on-surface hover:bg-surface-container disabled:opacity-50"
              >
                <RefreshCw
                  size={14}
                  className={loading ? "animate-spin" : ""}
                  aria-hidden="true"
                />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close calendar side view"
              title="Hide side calendar view"
              className="btn-press w-9 h-9 sm:w-7 sm:h-7 rounded border border-outline-variant bg-surface-lowest flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="rounded-b-md overflow-x-clip md:overflow-hidden">
        {activeSource === "google" && needsReconnect ? (
          <div className="min-h-[380px] md:h-[540px] px-gutter-xl flex flex-col items-center justify-center text-center gap-gutter-md">
            <div className="w-11 h-11 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center">
              <Calendar size={20} aria-hidden="true" />
            </div>
            <div className="flex flex-col items-center gap-gutter-xs max-w-md">
              <span className="font-mono text-mono-sm text-on-surface-variant">
                OAUTH TOKEN EXPIRED OR NOT CONNECTED
              </span>
              <h3 className="font-headline text-headline-md text-on-surface">
                Connect Google to Preview Your Calendar
              </h3>
              <p className="font-body text-body-sm text-on-surface-variant text-pretty">
                Authorize read-only Google Calendar access to view your private schedule right next
                to the communal grid—or switch tabs above for Apple iCloud or .ics.
              </p>
            </div>
            <button
              type="button"
              disabled={reconnectLoading}
              onClick={onReconnect}
              className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
            >
              <Calendar size={15} aria-hidden="true" />
              <span>
                {reconnectLoading ? "Redirecting to Google..." : "Connect Google Calendar"}
              </span>
            </button>
          </div>
        ) : activeSource === "icloud" && !icloudConnected ? (
          <div className="min-h-[380px] md:h-[540px] px-gutter-lg py-gutter-lg md:overflow-y-auto flex flex-col items-center justify-center">
            <form
              onSubmit={handleIcloudSubmit}
              className="w-full max-w-md bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md shadow-sm"
            >
              <div className="flex items-start gap-gutter-sm">
                <div className="w-9 h-9 rounded bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0">
                  <KeyRound size={18} aria-hidden="true" />
                </div>
                <div>
                  <span className="font-mono text-mono-sm text-on-surface-variant">
                    APPLE ICLOUD CALDAV
                  </span>
                  <h3 className="font-headline text-headline-md text-on-surface">
                    Connect Private iCloud Calendars
                  </h3>
                </div>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="rounded border border-status-busy bg-status-busy-container text-on-status-busy-container px-gutter-md py-gutter-xs font-body text-body-sm flex items-start gap-gutter-xs"
                >
                  <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div className="flex flex-col gap-gutter-xs">
                <label htmlFor="side-apple-id" className="font-label text-label-lg text-on-surface">
                  Apple ID Email
                </label>
                <input
                  id="side-apple-id"
                  type="email"
                  required
                  placeholder="you@icloud.com"
                  value={appleIdInput}
                  onChange={(e) => setAppleIdInput(e.target.value)}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-xs font-body text-body-md text-on-surface"
                />
              </div>

              <div className="flex flex-col gap-gutter-xs">
                <label
                  htmlFor="side-app-pass"
                  className="font-label text-label-lg text-on-surface"
                >
                  App-Specific Password
                </label>
                <input
                  id="side-app-pass"
                  type="password"
                  required
                  placeholder="xxxx-xxxx-xxxx-xxxx"
                  value={appPasswordInput}
                  onChange={(e) => setAppPasswordInput(e.target.value)}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-xs font-mono text-mono-sm text-on-surface"
                />
                <p className="font-body text-body-sm text-on-surface-variant">
                  Generate at{" "}
                  <span className="font-mono text-mono-sm text-on-surface">account.apple.com</span>{" "}
                  → Sign-In &amp; Security → App-Specific Passwords.
                </p>
              </div>

              <div className="rounded bg-surface-low border border-outline-variant p-gutter-sm flex items-start gap-gutter-xs">
                <ShieldCheck
                  size={15}
                  className="text-status-open shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span className="font-body text-body-sm text-on-surface-variant">
                  Session-only in memory — your Apple credentials are never stored on our servers.
                </span>
              </div>

              <button
                type="submit"
                disabled={icloudConnecting || !appleIdInput.trim() || !appPasswordInput.trim()}
                className="btn-press w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
              >
                <KeyRound size={15} aria-hidden="true" />
                <span>{icloudConnecting ? "Connecting iCloud..." : "Connect iCloud"}</span>
              </button>
            </form>
          </div>
        ) : activeSource === "ics" && !icsConnected ? (
          <div className="min-h-[380px] md:h-[540px] px-gutter-lg py-gutter-lg md:overflow-y-auto flex flex-col items-center justify-center">
            <div className="w-full max-w-md bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md shadow-sm">
              <div>
                <span className="font-mono text-mono-sm text-on-surface-variant">
                  APPLE / UNIVERSAL .ICS
                </span>
                <h3 className="font-headline text-headline-md text-on-surface">
                  Preview a Calendar Feed or .ics File
                </h3>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="rounded border border-status-busy bg-status-busy-container text-on-status-busy-container px-gutter-md py-gutter-xs font-body text-body-sm flex items-start gap-gutter-xs"
                >
                  <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleIcsUrlSubmit} className="flex flex-col gap-gutter-xs">
                <label htmlFor="side-ics-url" className="font-label text-label-lg text-on-surface">
                  Apple Public Calendar / webcal:// URL
                </label>
                <div className="flex gap-gutter-xs">
                  <input
                    id="side-ics-url"
                    type="text"
                    placeholder="webcal://p123-caldav.icloud.com/..."
                    value={icsUrlInput}
                    onChange={(e) => setIcsUrlInput(e.target.value)}
                    className="flex-1 min-w-0 rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-xs font-mono text-mono-sm text-on-surface"
                  />
                  <button
                    type="submit"
                    disabled={icsLoading || !icsUrlInput.trim()}
                    className="btn-press inline-flex items-center gap-1 px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 shrink-0"
                  >
                    <Link2 size={14} aria-hidden="true" />
                    <span>{icsLoading ? "Loading..." : "Load"}</span>
                  </button>
                </div>
              </form>

              <div className="flex items-center gap-gutter-sm text-on-surface-variant">
                <div className="flex-1 h-px bg-outline-variant" />
                <span className="font-mono text-mono-sm">OR UPLOAD FILE</span>
                <div className="flex-1 h-px bg-outline-variant" />
              </div>

              <input
                ref={icsFileInputRef}
                type="file"
                accept=".ics,text/calendar"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void onLoadIcsFile(file);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={icsLoading}
                onClick={() => icsFileInputRef.current?.click()}
                className="btn-press w-full py-gutter-md px-gutter-md rounded border border-dashed border-outline-variant bg-surface-low hover:bg-surface-container flex flex-col items-center justify-center gap-gutter-xs text-center"
              >
                <Upload size={18} className="text-primary" aria-hidden="true" />
                <span className="font-label text-label-lg text-on-surface">
                  Choose .ics file from Apple Calendar
                </span>
                <span className="font-body text-body-sm text-on-surface-variant">
                  Parsed 100% locally in your browser — no credentials needed
                </span>
              </button>
            </div>
          </div>
        ) : errorMessage ? (
          <div className="min-h-[380px] md:h-[540px] px-gutter-xl flex flex-col items-center justify-center text-center gap-gutter-md">
            <div className="w-11 h-11 rounded-full bg-status-busy-container text-on-status-busy-container flex items-center justify-center">
              <AlertCircle size={20} aria-hidden="true" />
            </div>
            <div className="flex flex-col items-center gap-gutter-xs max-w-md">
              <span className="font-mono text-mono-sm text-on-status-busy-container">
                ERR_CALENDAR_VIEW
              </span>
              <h3 className="font-headline text-headline-md text-on-surface">
                Unable to Load {headerTitle}
              </h3>
              <p className="font-body text-body-sm text-on-surface-variant text-pretty">
                {errorMessage}
              </p>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : loading ? (
          <div className="min-h-[380px] md:h-[540px] p-gutter-md flex flex-col gap-gutter-sm">
            <div className="grid grid-cols-7 gap-gutter-xs">
              {days.map((d) => (
                <div
                  key={formatObjToIsoDate(d)}
                  className="skeleton-shimmer h-10 rounded-sm"
                />
              ))}
            </div>
            <div className="grid grid-cols-7 gap-gutter-xs flex-1">
              {days.map((d, idx) => (
                <div
                  key={formatObjToIsoDate(d)}
                  className="flex flex-col gap-gutter-sm pt-gutter-sm"
                >
                  <div className="skeleton-shimmer h-16 rounded-sm" />
                  {idx % 2 === 0 && <div className="skeleton-shimmer h-24 rounded-sm mt-8" />}
                  {idx % 3 === 0 && <div className="skeleton-shimmer h-14 rounded-sm mt-4" />}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div
            ref={scrollRef}
            onScroll={onScroll}
            className="md:h-[540px] md:overflow-y-auto md:overflow-x-auto md:overscroll-contain relative"
          >
            {/* Sticky Day Header */}
            <div className="sticky top-[var(--room-header-h,0px)] md:top-0 z-20 bg-[#f1f6ff] dark:bg-[#0e192e] border-b border-blue-200/75 dark:border-blue-900/60 md:min-w-[520px]">
              <div className="flex">
                <div className="w-[48px] min-w-[48px] md:w-[64px] md:min-w-[64px] p-1 md:p-gutter-sm border-r border-blue-200/75 dark:border-blue-900/60 md:sticky md:left-0 bg-[#f1f6ff] dark:bg-[#0e192e] z-20 flex items-center justify-center">
                  <span className="font-mono text-[10px] md:text-mono-sm text-on-surface-variant">
                    {utcOffsetLabel}
                  </span>
                </div>

                <div className="flex flex-1">
                  {days.map((d) => {
                    const dIso = formatObjToIsoDate(d);
                    const isToday = d.toDateString() === new Date().toDateString();
                    return (
                      <div
                        key={dIso}
                        className="flex-1 p-gutter-sm border-r border-blue-200/75 dark:border-blue-900/60 last:border-r-0 text-center"
                      >
                        <div className="font-label text-label-sm uppercase text-on-surface-variant">
                          {["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][d.getDay()]}
                          {isToday ? " · NOW" : ""}
                        </div>
                        <div className="font-mono text-mono-md tabular-nums text-on-surface">
                          {String(d.getDate()).padStart(2, "0")}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* All-Day Events Strip (when present) */}
              {allDayEvents.length > 0 && (
                <div className="flex border-t border-blue-200/70 dark:border-blue-900/50 bg-[#f5f8ff] dark:bg-[#0c1628]">
                  <div className="w-[48px] min-w-[48px] md:w-[64px] md:min-w-[64px] px-1 py-1 border-r border-blue-200/70 dark:border-blue-900/50 md:sticky md:left-0 bg-[#f5f8ff] dark:bg-[#0c1628] z-20 flex items-center justify-center">
                    <span className="font-mono text-[10px] text-on-surface-variant uppercase">
                      ALL DAY
                    </span>
                  </div>
                  <div className="flex flex-1">
                    {days.map((d) => {
                      const dIso = formatObjToIsoDate(d);
                      const dayAllDay = allDayEvents.filter((ev) => {
                        if (ev.allDayDateIso) return ev.allDayDateIso === dIso;
                        const dayMs = new Date(`${dIso}T00:00:00`).getTime();
                        const sMs = new Date(ev.startIso).getTime();
                        const eMs = new Date(ev.endIso).getTime();
                        return eMs > dayMs && sMs < dayMs + 86400000;
                      });
                      return (
                        <div
                          key={dIso}
                          className="flex-1 p-1 border-r border-blue-200/70 dark:border-blue-900/50 last:border-r-0 flex flex-col gap-1 min-w-0"
                        >
                          {dayAllDay.map((ev) => {
                            const matched = getMatchedStatus(ev);
                            return (
                              <button
                                key={`${ev.id}-${dIso}`}
                                type="button"
                                onClick={() => openEventModal(ev)}
                                title={`${ev.summary}${
                                  ev.calendarName ? ` · ${ev.calendarName}` : ""
                                } (All day)`}
                                style={
                                  sanitizeHexColor(ev.calendarColor)
                                    ? {
                                        borderLeft: `3px solid ${sanitizeHexColor(
                                          ev.calendarColor
                                        )}`,
                                      }
                                    : undefined
                                }
                                className="btn-press w-full text-left rounded-sm px-1.5 py-0.5 bg-secondary-container text-on-secondary-container border border-outline-variant font-body text-[11px] truncate flex items-center justify-between gap-1 hover:opacity-90"
                              >
                                <span className="truncate">{ev.summary}</span>
                                {matched && (
                                  <span
                                    className={`px-1 rounded-sm font-mono text-[9px] shrink-0 ${MATCHED_BADGE[matched].cls}`}
                                  >
                                    {MATCHED_BADGE[matched].text}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Empty Banner overlay (non-blocking) */}
            {events.length === 0 && (
              <div className="sticky top-[62px] z-10 flex justify-center pointer-events-none pt-gutter-sm">
                <div className="px-gutter-md py-gutter-xs rounded-full bg-surface-container border border-outline-variant font-mono text-mono-sm text-on-surface-variant shadow-sm">
                  {selectedCalendarIds.length === 0 && calendars.length > 0
                    ? "No calendars selected — choose calendars above"
                    : "No events this week — completely free"}
                </div>
              </div>
            )}

            {/* 24-Hour Scrollable Columns */}
            <div className="flex md:min-w-[520px] bg-[#f8faff] dark:bg-[#0a1220]">
              <div className="w-[48px] min-w-[48px] md:w-[64px] md:min-w-[64px] border-r border-blue-200/70 dark:border-blue-900/50 md:sticky md:left-0 bg-[#f5f8ff] dark:bg-[#0c1628] z-10">
                {hours.map((h) => (
                  <div
                    key={h}
                    className="h-[60px] pr-1.5 md:pr-gutter-sm pt-1 text-right font-mono text-[10px] md:text-mono-sm text-on-surface-variant tabular-nums border-b border-blue-200/60 dark:border-blue-900/45"
                  >
                    {formatHourLabel(h, timeFormat)}
                  </div>
                ))}
              </div>

              <div className="flex flex-1 relative">
                {days.map((d) => {
                  const dIso = formatObjToIsoDate(d);
                  const dayStartMs = new Date(`${dIso}T00:00:00`).getTime();
                  const dayEndMs = dayStartMs + 86400000;
                  const dayTimed = timedEvents.filter((ev) => {
                    const sMs = new Date(ev.startIso).getTime();
                    const eMs = new Date(ev.endIso).getTime();
                    return eMs > dayStartMs && sMs < dayEndMs;
                  });
                  const placed = layoutDayTimedEvents(dayTimed, dayStartMs, dayEndMs);

                  return (
                    <div
                      key={dIso}
                      className="relative flex-1 min-w-0 border-r border-blue-200/60 dark:border-blue-900/45 last:border-r-0"
                      style={{ height: "1440px" }}
                    >
                      {hours.map((h) => (
                        <div
                          key={h}
                          className="h-[60px] border-b border-blue-200/60 dark:border-blue-900/45 relative"
                        >
                          <div className="absolute inset-x-0 top-1/2 border-b border-blue-200/50 dark:border-blue-900/35 opacity-50" />
                        </div>
                      ))}

                      {placed.map(({ item, startMins, endMins, lane, laneCount }) => {
                        const top = startMins * PIXELS_PER_MIN;
                        const height = Math.max(22, (endMins - startMins) * PIXELS_PER_MIN);
                        const widthPct = 100 / laneCount;
                        const leftPct = lane * widthPct;
                        const matched = getMatchedStatus(item);

                        return (
                          <button
                            key={`${item.id}-${dIso}`}
                            type="button"
                            onClick={() => openEventModal(item)}
                            title={`${item.summary}${
                              item.calendarName ? ` · ${item.calendarName}` : ""
                            } (${formatTimeHm(item.startIso, timeFormat)} – ${formatTimeHm(
                              item.endIso,
                              timeFormat
                            )})`}
                            style={{
                              position: "absolute",
                              top: `${top}px`,
                              height: `${height}px`,
                              left: `calc(${leftPct}% + 2px)`,
                              width: `calc(${widthPct}% - 4px)`,
                              zIndex: 2,
                              borderLeft: sanitizeHexColor(item.calendarColor)
                                ? `3px solid ${sanitizeHexColor(item.calendarColor)}`
                                : undefined,
                            }}
                            className="btn-press text-left rounded-sm px-1.5 py-1 overflow-hidden border border-primary/40 bg-primary-container text-on-primary-container hover:border-primary shadow-sm flex flex-col justify-between"
                          >
                            <div className="min-w-0">
                              <div className="font-title text-[11px] leading-tight font-semibold truncate">
                                {item.summary}
                              </div>
                              {height >= 36 && (
                                <div className="font-mono text-[10px] opacity-80 truncate">
                                  {formatTimeHm(item.startIso, timeFormat)} –{" "}
                                  {formatTimeHm(item.endIso, timeFormat)}
                                </div>
                              )}
                            </div>
                            {matched && height >= 46 && (
                              <span
                                className={`self-start px-1 py-0.2 rounded-sm font-mono text-[9px] leading-tight ${MATCHED_BADGE[matched].cls}`}
                              >
                                {MATCHED_BADGE[matched].text}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Multi-Select Calendar Picker Portal */}
      {isPickerMounted &&
        pickerPos &&
        typeof document !== "undefined" &&
        createPortal(
          <>
            <div
              aria-hidden="true"
              onClick={closePicker}
              className={`fixed inset-0 z-40 bg-black/20 ${
                isPickerClosing
                  ? "animate-backdrop-exit pointer-events-none"
                  : "animate-backdrop-enter"
              }`}
            />
            <section
              role="dialog"
              aria-label={`Select ${sourceLabelUpper} calendars`}
              style={{
                position: "fixed",
                top: `${pickerPos.top}px`,
                left: `${pickerPos.left}px`,
                width: `${pickerPos.width}px`,
                transformOrigin: "top left",
              }}
              className={`z-50 max-h-[calc(100dvh-24px)] overflow-y-auto bg-surface-lowest border border-outline-variant rounded-md shadow-2xl p-gutter-md flex flex-col gap-gutter-sm ${
                isPickerClosing
                  ? "animate-dropdown-exit pointer-events-none"
                  : "animate-dropdown-enter"
              }`}
            >
              <div className="flex items-center justify-between gap-gutter-sm">
                <span className="font-label text-label-sm text-on-surface-variant">
                  {sourceLabelUpper} CALENDARS
                </span>
                <div className="flex items-center gap-gutter-xs">
                  <button
                    type="button"
                    onClick={onSelectAllCalendars}
                    className="font-mono text-[11px] text-primary hover:underline"
                  >
                    All
                  </button>
                  <span className="text-outline-variant">·</span>
                  <button
                    type="button"
                    onClick={onSelectPrimaryOnly}
                    className="font-mono text-[11px] text-primary hover:underline"
                  >
                    Primary
                  </button>
                </div>
              </div>

              <div className="max-h-[240px] overflow-y-auto divide-y divide-outline-variant">
                {calendars.map((cal) => {
                  const checked = selectedCalendarIds.includes(cal.id);
                  return (
                    <label
                      key={cal.id}
                      className="py-gutter-xs flex items-center gap-gutter-sm cursor-pointer select-none hover:bg-surface-low px-1 rounded-sm"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => onToggleCalendar(cal.id)}
                        className="rounded border-outline-variant shrink-0"
                      />
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{
                          backgroundColor:
                            sanitizeHexColor(cal.backgroundColor) || "var(--primary)",
                        }}
                        aria-hidden="true"
                      />
                      <span className="font-body text-body-sm text-on-surface truncate flex-1">
                        {cal.summary}
                      </span>
                      {cal.primary && (
                        <span className="px-1 py-0.5 rounded-sm bg-secondary-container text-on-secondary-container font-mono text-[9px] shrink-0">
                          PRIMARY
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>

              <div className="pt-gutter-xs border-t border-outline-variant font-body text-[11px] text-on-surface-variant">
                {activeSource === "google"
                  ? "Preview only — “Sync Google” imports your Primary calendar."
                  : "Use “Sync Busy” in the header to import all selected calendars."}
              </div>
            </section>
          </>,
          document.body
        )}

      {/* Quick-Mark Private Calendar Event Modal Portal */}
      {selectedEvent &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            onClick={() => setSelectedEvent(null)}
            className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-gutter-md animate-backdrop-enter"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="gcal-quickmark-title"
              onClick={(e) => e.stopPropagation()}
              className="animate-dialog-enter w-full max-w-md max-h-[90dvh] overflow-y-auto bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md shadow-2xl"
            >
              <div className="flex items-start justify-between gap-gutter-sm">
                <div className="flex flex-col gap-gutter-xs min-w-0">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    PRIVATE {sourceLabelUpper} EVENT
                  </span>
                  <h3
                    id="gcal-quickmark-title"
                    className="font-headline text-headline-md text-on-surface break-words"
                  >
                    {selectedEvent.summary}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEvent(null)}
                  aria-label="Close event preview"
                  className="btn-press p-1 rounded text-on-surface-variant hover:text-on-surface hover:bg-surface-container shrink-0"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              <div className="flex flex-col gap-gutter-xs font-mono text-mono-sm text-on-surface-variant">
                {selectedEvent.calendarName && (
                  <div className="flex items-center gap-gutter-xs">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{
                        backgroundColor:
                          sanitizeHexColor(selectedEvent.calendarColor) || "var(--primary)",
                      }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{selectedEvent.calendarName}</span>
                  </div>
                )}
                <div className="flex items-center gap-gutter-xs">
                  <Clock size={14} aria-hidden="true" />
                  <span>
                    {selectedEvent.isAllDay
                      ? `${
                          selectedEvent.allDayDateIso ||
                          formatObjToIsoDate(new Date(selectedEvent.startIso))
                        } · All day (${
                          timeFormat === "12h" ? "12:00 AM – 11:59 PM" : "00:00 – 23:59"
                        })`
                      : `${new Date(selectedEvent.startIso).toLocaleDateString(undefined, {
                          weekday: "short",
                          month: "short",
                          day: "numeric",
                        })} · ${formatTimeHm(selectedEvent.startIso, timeFormat)} – ${formatTimeHm(
                          selectedEvent.endIso,
                          timeFormat
                        )}`}
                  </span>
                </div>
                {selectedEvent.location && (
                  <div className="flex items-center gap-gutter-xs">
                    <MapPin size={14} aria-hidden="true" />
                    <span className="truncate">{selectedEvent.location}</span>
                  </div>
                )}
              </div>

              <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex items-start gap-gutter-sm">
                <ShieldCheck
                  size={16}
                  className="text-status-open shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <p className="font-body text-body-sm text-on-surface-variant">
                  Only you see this title. Marking the group grid adds a color block without sharing
                  the event name unless you opt in below.
                </p>
              </div>

              {canEdit ? (
                <div className="flex flex-col gap-gutter-sm">
                  <label className="inline-flex items-center gap-gutter-xs font-body text-body-sm text-on-surface cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeTitle}
                      onChange={(e) => setIncludeTitle(e.target.checked)}
                      className="rounded border-outline-variant"
                    />
                    <span>Include event title as custom note on the group grid</span>
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-xs pt-gutter-xs">
                    <button
                      type="button"
                      disabled={marking}
                      onClick={() => handleMarkClick("red")}
                      className="btn-press inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-status-busy text-on-status-busy font-label text-label-lg hover:opacity-90 disabled:opacity-60"
                    >
                      <Check size={14} aria-hidden="true" />
                      <span>Mark Busy (Red)</span>
                    </button>
                    <button
                      type="button"
                      disabled={marking}
                      onClick={() => handleMarkClick("orange")}
                      className="btn-press inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-status-negotiable text-on-status-negotiable font-label text-label-lg hover:opacity-90 disabled:opacity-60"
                    >
                      <Check size={14} aria-hidden="true" />
                      <span>Mark Negotiable</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={marking}
                    onClick={() => handleMarkClick("green")}
                    className="btn-press w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-status-open-container text-on-status-open-container border border-status-open font-label text-label-sm hover:opacity-90 disabled:opacity-60"
                  >
                    <span>Or Mark Open (Green)</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-outline-variant">
                  <span className="font-mono text-mono-sm text-on-surface-variant">
                    VIEW-ONLY MODE · READ-ONLY PREVIEW
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedEvent(null)}
                    className="btn-press px-gutter-md py-gutter-xs rounded bg-surface-low border border-outline-variant font-label text-label-lg text-on-surface"
                  >
                    Close
                  </button>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
