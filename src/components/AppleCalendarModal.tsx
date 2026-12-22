"use client";

import { useEffect, useRef, useState } from "react";
import { parseIcsEvents } from "@/utils/icsCalendar";
import type { GoogleCalendarItem, GoogleCalendarMeta } from "@/components/GoogleCalendarSideView";
import {
  AlertCircle,
  Columns2,
  Download,
  KeyRound,
  Link2,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";

type ModalTab = "file" | "url" | "icloud";

interface AppleCalendarModalProps {
  open: boolean;
  onClose: () => void;
  rangeStartIso: string;
  rangeEndIso: string;
  timeZone: string;
  onImportBlocks: (
    items: GoogleCalendarItem[],
    sourcePrefix: "icloud" | "ics",
    sourceLabel: string,
    includeTitles: boolean
  ) => Promise<void>;
  onOpenIcsInSideView: (payload: {
    sourceType: "file" | "url";
    rawText?: string;
    feedUrl?: string;
    calendarName: string;
    events: GoogleCalendarItem[];
  }) => void;
  onOpenIcloudInSideView: (payload: {
    appleId: string;
    appPassword: string;
    calendars: GoogleCalendarMeta[];
    selectedIds: string[];
    events: GoogleCalendarItem[];
  }) => void;
}

export function AppleCalendarModal({
  open,
  onClose,
  rangeStartIso,
  rangeEndIso,
  timeZone,
  onImportBlocks,
  onOpenIcsInSideView,
  onOpenIcloudInSideView,
}: AppleCalendarModalProps) {
  const [tab, setTab] = useState<ModalTab>("file");
  const [includeTitles, setIncludeTitles] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  // .ics file state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [fileRawText, setFileRawText] = useState("");
  const [fileCalName, setFileCalName] = useState("");
  const [fileEvents, setFileEvents] = useState<GoogleCalendarItem[] | null>(null);

  // webcal / URL state
  const [feedUrl, setFeedUrl] = useState("");
  const [urlCalName, setUrlCalName] = useState("");
  const [urlEvents, setUrlEvents] = useState<GoogleCalendarItem[] | null>(null);

  // iCloud CalDAV state (kept strictly in memory)
  const [appleId, setAppleId] = useState("");
  const [appPassword, setAppPassword] = useState("");
  const [icloudCalendars, setIcloudCalendars] = useState<GoogleCalendarMeta[]>([]);
  const [selectedIcloudIds, setSelectedIcloudIds] = useState<string[]>([]);
  const [icloudEvents, setIcloudEvents] = useState<GoogleCalendarItem[] | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busyAction) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, busyAction, onClose]);

  if (!open) return null;

  const handleFilePicked = async (file: File) => {
    setError(null);
    try {
      const text = await file.text();
      if (!text.includes("BEGIN:VCALENDAR")) {
        setError("That file does not look like a valid .ics calendar export.");
        return;
      }
      const parsed = parseIcsEvents(text, {
        rangeStartIso,
        rangeEndIso,
        fallbackTimeZone: timeZone,
        calendarId: "ics-file",
        calendarName: file.name.replace(/\.ics$/i, ""),
      });
      setFileName(file.name);
      setFileRawText(text);
      setFileCalName(parsed.calendarName || file.name);
      setFileEvents(parsed.events);
    } catch {
      setError("Could not read that .ics file.");
    }
  };

  const handleFetchUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedUrl.trim() || busyAction) return;
    setError(null);
    setBusyAction(true);
    try {
      const res = await fetch("/api/calendar/ics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: feedUrl.trim(),
          startIso: rangeStartIso,
          endIso: rangeEndIso,
          timeZone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || "Unable to fetch that calendar URL.");
        return;
      }
      setUrlCalName(data.calendarName || "Subscribed Calendar");
      setUrlEvents(Array.isArray(data.events) ? data.events : []);
    } catch {
      setError("Network error while fetching the calendar feed.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleConnectIcloud = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appleId.trim() || !appPassword.trim() || busyAction) return;
    setError(null);
    setBusyAction(true);
    try {
      const res = await fetch("/api/calendar/icloud", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "connect",
          appleId: appleId.trim(),
          appPassword: appPassword.trim(),
          startIso: rangeStartIso,
          endIso: rangeEndIso,
          timeZone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || "Could not connect to iCloud CalDAV.");
        return;
      }
      const cals: GoogleCalendarMeta[] = Array.isArray(data.calendars) ? data.calendars : [];
      const evs: GoogleCalendarItem[] = Array.isArray(data.events) ? data.events : [];
      setIcloudCalendars(cals);
      setSelectedIcloudIds(cals.map((c) => c.id));
      setIcloudEvents(evs);
    } catch {
      setError("Network error while contacting iCloud CalDAV.");
    } finally {
      setBusyAction(false);
    }
  };

  const toggleIcloudCalendar = (calId: string) => {
    setSelectedIcloudIds((prev) =>
      prev.includes(calId) ? prev.filter((id) => id !== calId) : [...prev, calId]
    );
  };

  const filteredIcloudEvents = (icloudEvents || []).filter(
    (ev) => !ev.calendarId || selectedIcloudIds.includes(ev.calendarId)
  );

  const handleImportClick = async (
    items: GoogleCalendarItem[],
    sourcePrefix: "icloud" | "ics",
    sourceLabel: string
  ) => {
    setBusyAction(true);
    setError(null);
    try {
      await onImportBlocks(items, sourcePrefix, sourceLabel, includeTitles);
      onClose();
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-gutter-lg animate-backdrop-enter"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busyAction) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="apple-cal-modal-title"
        className="animate-dialog-enter bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg w-full max-w-lg max-h-[90dvh] overflow-y-auto shadow-lg flex flex-col gap-gutter-md"
      >
        <header className="flex items-start justify-between gap-gutter-sm pb-gutter-sm border-b border-outline-variant">
          <div>
            <span className="font-label text-label-sm text-on-surface-variant">
              APPLE CALENDAR &amp; .ICS SYNC
            </span>
            <h3 id="apple-cal-modal-title" className="font-headline text-headline-md text-on-surface">
              Import Apple or Universal Calendar
            </h3>
          </div>
          <button
            type="button"
            disabled={busyAction}
            onClick={onClose}
            aria-label="Close modal"
            className="w-9 h-9 sm:w-8 sm:h-8 rounded border border-outline-variant text-on-surface-variant flex items-center justify-center hover:bg-surface-low"
          >
            <X size={15} />
          </button>
        </header>

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Apple calendar import methods"
          className="grid grid-cols-3 p-gutter-xs rounded bg-surface-container border border-outline-variant gap-gutter-xs"
        >
          {(
            [
              ["file", ".ics File", Upload],
              ["url", "Public URL", Link2],
              ["icloud", "iCloud CalDAV", KeyRound],
            ] as const
          ).map(([key, label, Icon]) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setError(null);
                  setTab(key);
                }}
                className={`btn-press inline-flex items-center justify-center gap-1.5 px-gutter-sm py-gutter-xs rounded-sm font-label text-label-sm ${
                  active
                    ? "bg-surface-lowest text-on-surface border border-outline-variant"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <Icon size={13} aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded border border-status-busy bg-status-busy-container text-on-status-busy-container px-gutter-md py-gutter-xs font-body text-body-sm flex items-start gap-gutter-xs"
          >
            <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {/* Tab 1: .ics File */}
        {tab === "file" && (
          <div className="flex flex-col gap-gutter-md">
            <input
              ref={fileInputRef}
              type="file"
              accept=".ics,text/calendar"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFilePicked(file);
                e.target.value = "";
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file) void handleFilePicked(file);
              }}
              className="btn-press w-full py-gutter-lg px-gutter-md rounded border border-dashed border-outline-variant bg-surface-low hover:bg-surface-container flex flex-col items-center justify-center gap-gutter-xs text-center"
            >
              <Upload size={20} className="text-primary" aria-hidden="true" />
              <span className="font-label text-label-lg text-on-surface">
                {fileName ? `Loaded: ${fileName}` : "Drop .ics file here or click to choose"}
              </span>
              <span className="font-body text-body-sm text-on-surface-variant">
                Apple Calendar: File → Export → Export… · Parsed locally in your browser
              </span>
            </button>

            {fileEvents && (
              <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="font-title text-title-sm text-on-surface truncate">
                    {fileCalName}
                  </span>
                  <span className="font-mono text-mono-sm text-status-open shrink-0">
                    {fileEvents.filter((e) => e.isBusy !== false).length} busy in window
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-gutter-xs pt-gutter-xs">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() =>
                      handleImportClick(fileEvents, "ics", "Apple / .ics Calendar")
                    }
                    className="btn-press flex-1 inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
                  >
                    <Download size={14} aria-hidden="true" />
                    <span>Import Busy Blocks</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenIcsInSideView({
                        sourceType: "file",
                        rawText: fileRawText,
                        calendarName: fileCalName,
                        events: fileEvents,
                      });
                      onClose();
                    }}
                    className="btn-press inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-container"
                  >
                    <Columns2 size={14} aria-hidden="true" />
                    <span>Open Side View</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Public webcal:// URL */}
        {tab === "url" && (
          <div className="flex flex-col gap-gutter-md">
            <form onSubmit={handleFetchUrl} className="flex flex-col gap-gutter-xs">
              <label htmlFor="modal-ics-url" className="font-label text-label-lg text-on-surface">
                Apple Public Calendar / webcal:// URL
              </label>
              <div className="flex gap-gutter-xs">
                <input
                  id="modal-ics-url"
                  type="text"
                  required
                  placeholder="webcal://p123-caldav.icloud.com/..."
                  value={feedUrl}
                  onChange={(e) => setFeedUrl(e.target.value)}
                  className="flex-1 min-w-0 rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-xs font-mono text-mono-sm text-on-surface"
                />
                <button
                  type="submit"
                  disabled={busyAction || !feedUrl.trim()}
                  className="btn-press inline-flex items-center gap-1 px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 shrink-0"
                >
                  <Link2 size={14} aria-hidden="true" />
                  <span>{busyAction ? "Loading..." : "Fetch"}</span>
                </button>
              </div>
              <p className="font-body text-body-sm text-on-surface-variant">
                On iPhone/Mac: Calendar → Info (i) next to calendar → turn on{" "}
                <strong>Public Calendar</strong> → Share Link. Also works with Outlook or Google
                secret iCal URLs.
              </p>
            </form>

            {urlEvents && (
              <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="font-title text-title-sm text-on-surface truncate">
                    {urlCalName}
                  </span>
                  <span className="font-mono text-mono-sm text-status-open shrink-0">
                    {urlEvents.filter((e) => e.isBusy !== false).length} busy in window
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-gutter-xs pt-gutter-xs">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => handleImportClick(urlEvents, "ics", "Subscribed Calendar")}
                    className="btn-press flex-1 inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
                  >
                    <Download size={14} aria-hidden="true" />
                    <span>Import Busy Blocks</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenIcsInSideView({
                        sourceType: "url",
                        feedUrl: feedUrl.trim(),
                        calendarName: urlCalName,
                        events: urlEvents,
                      });
                      onClose();
                    }}
                    className="btn-press inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-container"
                  >
                    <Columns2 size={14} aria-hidden="true" />
                    <span>Open Side View</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 3: iCloud CalDAV */}
        {tab === "icloud" && (
          <div className="flex flex-col gap-gutter-md">
            <form onSubmit={handleConnectIcloud} className="flex flex-col gap-gutter-sm">
              <div className="flex flex-col gap-gutter-xs">
                <label htmlFor="modal-apple-id" className="font-label text-label-lg text-on-surface">
                  Apple ID Email
                </label>
                <input
                  id="modal-apple-id"
                  type="email"
                  required
                  placeholder="you@icloud.com"
                  value={appleId}
                  onChange={(e) => setAppleId(e.target.value)}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-xs font-body text-body-md text-on-surface"
                />
              </div>

              <div className="flex flex-col gap-gutter-xs">
                <label htmlFor="modal-app-pass" className="font-label text-label-lg text-on-surface">
                  App-Specific Password
                </label>
                <input
                  id="modal-app-pass"
                  type="password"
                  required
                  placeholder="xxxx-xxxx-xxxx-xxxx"
                  value={appPassword}
                  onChange={(e) => setAppPassword(e.target.value)}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-xs font-mono text-mono-sm text-on-surface"
                />
                <p className="font-body text-body-sm text-on-surface-variant">
                  Create one at{" "}
                  <span className="font-mono text-mono-sm text-on-surface">account.apple.com</span>{" "}
                  → Sign-In &amp; Security → App-Specific Passwords.
                </p>
              </div>

              <button
                type="submit"
                disabled={busyAction || !appleId.trim() || !appPassword.trim()}
                className="btn-press w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
              >
                <KeyRound size={15} aria-hidden="true" />
                <span>
                  {busyAction
                    ? "Connecting to iCloud..."
                    : icloudCalendars.length > 0
                    ? "Refresh iCloud Calendars"
                    : "Connect iCloud Calendars"}
                </span>
              </button>
            </form>

            {icloudCalendars.length > 0 && icloudEvents && (
              <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    SELECT ICLOUD CALENDARS ({selectedIcloudIds.length}/{icloudCalendars.length})
                  </span>
                  <span className="font-mono text-mono-sm text-status-open">
                    {filteredIcloudEvents.filter((e) => e.isBusy !== false).length} busy in window
                  </span>
                </div>

                <div className="max-h-36 overflow-y-auto divide-y divide-outline-variant">
                  {icloudCalendars.map((cal) => (
                    <label
                      key={cal.id}
                      className="py-gutter-xs flex items-center gap-gutter-sm cursor-pointer select-none"
                    >
                      <input
                        type="checkbox"
                        checked={selectedIcloudIds.includes(cal.id)}
                        onChange={() => toggleIcloudCalendar(cal.id)}
                        className="rounded border-outline-variant"
                      />
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: cal.backgroundColor || "var(--primary)",
                        }}
                        aria-hidden="true"
                      />
                      <span className="font-body text-body-sm text-on-surface truncate flex-1">
                        {cal.summary}
                      </span>
                    </label>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-gutter-xs pt-gutter-xs">
                  <button
                    type="button"
                    disabled={busyAction || selectedIcloudIds.length === 0}
                    onClick={() =>
                      handleImportClick(filteredIcloudEvents, "icloud", "iCloud Calendar")
                    }
                    className="btn-press flex-1 inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
                  >
                    <Download size={14} aria-hidden="true" />
                    <span>Import Busy Blocks</span>
                  </button>
                  <button
                    type="button"
                    disabled={selectedIcloudIds.length === 0}
                    onClick={() => {
                      onOpenIcloudInSideView({
                        appleId: appleId.trim(),
                        appPassword: appPassword.trim(),
                        calendars: icloudCalendars,
                        selectedIds: selectedIcloudIds,
                        events: filteredIcloudEvents,
                      });
                      onClose();
                    }}
                    className="btn-press inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-container"
                  >
                    <Columns2 size={14} aria-hidden="true" />
                    <span>Open Multi-Calendar View</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Privacy Option & Guarantee */}
        <div className="pt-gutter-sm border-t border-outline-variant flex flex-col gap-gutter-xs">
          <label className="inline-flex items-center gap-gutter-xs font-body text-body-sm text-on-surface cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeTitles}
              onChange={(e) => setIncludeTitles(e.target.checked)}
              className="rounded border-outline-variant"
            />
            <span>Include event titles on the group grid (otherwise stripped to Busy)</span>
          </label>
          <div className="flex items-start gap-gutter-xs text-on-surface-variant">
            <ShieldCheck size={15} className="text-status-open shrink-0 mt-0.5" aria-hidden="true" />
            <span className="font-body text-body-sm">
              Privacy by default: titles are stripped unless opted in, and iCloud credentials stay
              in memory for this tab only.
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
