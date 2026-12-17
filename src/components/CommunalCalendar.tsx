"use client";

import {
  useEffect,
  useState,
  useMemo,
  useRef,
  useCallback,
  useSyncExternalStore,
} from "react";
import { supabase } from "@/utils/supabase";
import { formatAppError } from "@/utils/errorMessages";
import { useToast } from "@/components/ToastProvider";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { CalendarContentSkeleton } from "@/components/TerminalSkeletons";
import {
  GoogleCalendarSideView,
  type CalendarSideSource,
  type GoogleCalendarItem,
  type GoogleCalendarMeta,
} from "@/components/GoogleCalendarSideView";
import { AppleCalendarModal } from "@/components/AppleCalendarModal";
import { buildIcsEvent, downloadIcsFile, parseIcsEvents } from "@/utils/icsCalendar";
import type { BlockStatus, PermissionLevel } from "@/types/groupsync";
import {
  Calendar,
  Columns2,
  Download,
  RefreshCw,
  X,
  Clock,
  Lock,
  ChevronLeft,
  ChevronRight,
  Plus,
  AlertCircle,
  CloudOff,
  Info,
} from "lucide-react";

const PIXELS_PER_HOUR = 60;
const PIXELS_PER_MIN = PIXELS_PER_HOUR / 60;
const SNAP_MINS = 15;
const SNAP_PIXELS = SNAP_MINS * PIXELS_PER_MIN;

const emptySubscribe = () => () => {};
const GCAL_SPLIT_PREF_KEY = "groupsync_gcal_split_view";
const GCAL_SELECTED_CALS_KEY = "groupsync_gcal_selected_calendars";

type GoogleCalendarListApiItem = {
  id: string;
  summary?: string;
  summaryOverride?: string;
  primary?: boolean;
  backgroundColor?: string;
  hidden?: boolean;
  deleted?: boolean;
};

const getNext7Days = () => {
  const days = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = 0; i < 7; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    days.push(d);
  }
  return days;
};

const formatObjToIsoDate = (d: Date) => {
  const tz = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - tz).toISOString().slice(0, 10);
};

const formatTimeRange = (startMins: number, endMins: number) => {
  const parse = (m: number) => {
    const clamped = Math.max(0, Math.min(1440, m));
    const h = Math.floor(clamped / 60)
      .toString()
      .padStart(2, "0");
    const min = (clamped % 60).toString().padStart(2, "0");
    return `${h}:${min}`;
  };
  return `${parse(startMins)} – ${parse(endMins)}`;
};

const formatHour12 = (hour24: number) => {
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const h12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${h12}:00 ${suffix}`;
};

const getInitials = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

type RawBlock = {
  id: string;
  start_time: string;
  end_time: string;
  status_color: BlockStatus;
  custom_note: string;
  participant_id: string;
  is_local?: boolean;
  user_name: string;
};

type RosterMember = {
  id: string;
  user_id: string | null;
  display_name: string;
  is_guest: boolean;
};

type BlockMap = Record<
  BlockStatus,
  { names: Set<string>; isLocal: boolean; localId?: string; localNote?: string }
>;

type GoogleCalendarEvent = {
  id: string;
  summary?: string;
  location?: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
};

export default function CommunalCalendar({
  eventId,
  eventTitle,
  participantId,
  participantName,
  startDate,
  endDate,
  canEdit = true,
  isHost = false,
  hostId,
  roomPermission = "full_edit",
  onPermissionModeChange,
}: {
  eventId: string;
  eventTitle?: string;
  participantId: string;
  participantName?: string;
  startDate?: string;
  endDate?: string;
  canEdit?: boolean;
  isHost?: boolean;
  hostId?: string;
  roomPermission?: PermissionLevel;
  onPermissionModeChange?: (perm: PermissionLevel) => void;
}) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [currentWeekOffset, setCurrentWeekOffset] = useState(0);
  const [activeBrush, setActiveBrush] = useState<BlockStatus>("green");
  const [dismissedEmptyHint, setDismissedEmptyHint] = useState(false);

  const utcOffsetLabel = useSyncExternalStore(
    emptySubscribe,
    () => {
      const offsetMins = -new Date().getTimezoneOffset();
      const hrs = Math.trunc(offsetMins / 60);
      return `UTC${hrs >= 0 ? `+${hrs}` : hrs}`;
    },
    () => "UTC"
  );

  // Generate Days limit 7
  const days = useMemo(() => {
    let baseDate = new Date();
    baseDate.setHours(0, 0, 0, 0);

    if (startDate && endDate) {
      const partsStart = startDate.split("-");
      baseDate = new Date(
        parseInt(partsStart[0], 10),
        parseInt(partsStart[1], 10) - 1,
        parseInt(partsStart[2], 10),
        0,
        0,
        0,
        0
      );
    }

    baseDate.setDate(baseDate.getDate() + currentWeekOffset * 7);

    const range = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(baseDate);
      d.setDate(baseDate.getDate() + i);

      if (endDate) {
        const partsEnd = endDate.split("-");
        const maxDate = new Date(
          parseInt(partsEnd[0], 10),
          parseInt(partsEnd[1], 10) - 1,
          parseInt(partsEnd[2], 10),
          0,
          0,
          0,
          0
        );
        if (d > maxDate) break;
      }
      range.push(d);
    }

    if (range.length === 0) return getNext7Days();
    return range;
  }, [startDate, endDate, currentWeekOffset]);

  const hasNextWeek = useMemo(() => {
    if (!endDate || !startDate) return true;
    const partsStart = startDate.split("-");
    const partsEnd = endDate.split("-");
    const s = new Date(
      parseInt(partsStart[0], 10),
      parseInt(partsStart[1], 10) - 1,
      parseInt(partsStart[2], 10),
      0,
      0,
      0,
      0
    );
    const e = new Date(
      parseInt(partsEnd[0], 10),
      parseInt(partsEnd[1], 10) - 1,
      parseInt(partsEnd[2], 10),
      0,
      0,
      0,
      0
    );

    const nextWeekStart = new Date(s);
    nextWeekStart.setDate(s.getDate() + (currentWeekOffset + 1) * 7);
    return nextWeekStart <= e;
  }, [startDate, endDate, currentWeekOffset]);

  const hours = useMemo(() => Array.from({ length: 24 }, (_, i) => i), []);

  // State
  const [allBlocks, setAllBlocks] = useState<RawBlock[]>([]);
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [localUserName, setLocalUserName] = useState("You");

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [modalDate, setModalDate] = useState("");
  const [modalStart, setModalStart] = useState("");
  const [modalEnd, setModalEnd] = useState("");
  const [modalColor, setModalColor] = useState<BlockStatus>("green");
  const [modalNote, setModalNote] = useState("");
  const [modalError, setModalError] = useState<string | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [isSyncingGoogle, setIsSyncingGoogle] = useState(false);
  const [syncPrivacyPromptOpen, setSyncPrivacyPromptOpen] = useState(false);
  const [gcalLinkPromptOpen, setGcalLinkPromptOpen] = useState(false);
  const [gcalLinkLoading, setGcalLinkLoading] = useState(false);
  const [gcalErrorModal, setGcalErrorModal] = useState<{
    code: string;
    message: string;
  } | null>(null);

  const gridRef = useRef<HTMLDivElement>(null);
  const gcalGridRef = useRef<HTMLDivElement>(null);
  const syncingScrollSource = useRef<"communal" | "gcal" | null>(null);
  const scrollResetTimerRef = useRef<number | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const dragState = useRef({ isDragging: false, startY: 0, currentY: 0, date: "" });

  // Side-by-Side Private Calendar View state (Google, iCloud CalDAV, .ics)
  const [isGoogleLinked, setIsGoogleLinked] = useState(false);
  const [showGoogleSplit, setShowGoogleSplit] = useState(false);
  const [sideSource, setSideSource] = useState<CalendarSideSource>("google");
  const [appleModalOpen, setAppleModalOpen] = useState(false);
  const [syncingSideBusy, setSyncingSideBusy] = useState(false);

  const [gcalCalendars, setGcalCalendars] = useState<GoogleCalendarMeta[]>([]);
  const [gcalCalendarsLoaded, setGcalCalendarsLoaded] = useState(false);
  const [selectedCalendarIds, setSelectedCalendarIds] = useState<string[]>([]);
  const [gcalViewEvents, setGcalViewEvents] = useState<GoogleCalendarItem[]>([]);
  const [gcalViewLoading, setGcalViewLoading] = useState(false);
  const [gcalViewNeedsReconnect, setGcalViewNeedsReconnect] = useState(false);
  const [gcalViewError, setGcalViewError] = useState<string | null>(null);

  // iCloud CalDAV state (kept strictly in memory for this session)
  const [icloudCreds, setIcloudCreds] = useState<{
    appleId: string;
    appPassword: string;
  } | null>(null);
  const [icloudCalendars, setIcloudCalendars] = useState<GoogleCalendarMeta[]>([]);
  const [selectedIcloudIds, setSelectedIcloudIds] = useState<string[]>([]);
  const [icloudEvents, setIcloudEvents] = useState<GoogleCalendarItem[]>([]);
  const [icloudLoading, setIcloudLoading] = useState(false);
  const [icloudError, setIcloudError] = useState<string | null>(null);

  // Universal .ics / webcal state
  const [icsSourceType, setIcsSourceType] = useState<"file" | "url" | null>(null);
  const [icsRawText, setIcsRawText] = useState<string | null>(null);
  const [icsFeedUrl, setIcsFeedUrl] = useState<string | null>(null);
  const [icsCalendarName, setIcsCalendarName] = useState("Subscribed Calendar");
  const [icsEvents, setIcsEvents] = useState<GoogleCalendarItem[]>([]);
  const [icsLoading, setIcsLoading] = useState(false);
  const [icsError, setIcsError] = useState<string | null>(null);

  // Agenda Sync State
  const [agendaDate, setAgendaDate] = useState<string | null>(null);
  const [agendaStart, setAgendaStart] = useState<string | null>(null);
  const [agendaEnd, setAgendaEnd] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && gridRef.current) {
      gridRef.current.scrollTop = 8 * PIXELS_PER_HOUR;
    }
  }, [loading]);

  useEffect(() => {
    let cancelled = false;
    const checkGoogleLink = async () => {
      const [
        {
          data: { session },
        },
        {
          data: { user },
        },
      ] = await Promise.all([supabase.auth.getSession(), supabase.auth.getUser()]);
      if (cancelled) return;
      const linked = Boolean(
        user &&
          !user.is_anonymous &&
          (user.identities?.some((id) => id.provider === "google") ||
            Boolean(session?.provider_token))
      );
      setIsGoogleLinked(linked);
      if (!linked) {
        setSideSource((prev) => (prev === "google" ? "ics" : prev));
      }
      if (linked && typeof window !== "undefined") {
        if (window.localStorage.getItem(GCAL_SPLIT_PREF_KEY) === "true") {
          setShowGoogleSplit(true);
        }
      }
    };

    void checkGoogleLink();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session?.user || session.user.is_anonymous) {
        setIsGoogleLinked(false);
        setShowGoogleSplit(false);
        return;
      }
      const linked = Boolean(
        session.user.identities?.some((id) => id.provider === "google") ||
          Boolean(session.provider_token)
      );
      setIsGoogleLinked(linked);
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
      if (scrollResetTimerRef.current !== null) {
        window.clearTimeout(scrollResetTimerRef.current);
      }
    };
  }, []);

  const toggleGoogleSplitView = () => {
    setShowGoogleSplit((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        window.localStorage.setItem(GCAL_SPLIT_PREF_KEY, next ? "true" : "false");
      }
      return next;
    });
  };

  const persistSelectedCalendars = useCallback((ids: string[]) => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(GCAL_SELECTED_CALS_KEY, JSON.stringify(ids));
    }
  }, []);

  const handleToggleCalendar = useCallback(
    (calendarId: string) => {
      setSelectedCalendarIds((prev) => {
        const next = prev.includes(calendarId)
          ? prev.filter((id) => id !== calendarId)
          : [...prev, calendarId];
        persistSelectedCalendars(next);
        return next;
      });
    },
    [persistSelectedCalendars]
  );

  const handleSelectAllCalendars = useCallback(() => {
    const allIds = gcalCalendars.map((c) => c.id);
    setSelectedCalendarIds(allIds);
    persistSelectedCalendars(allIds);
  }, [gcalCalendars, persistSelectedCalendars]);

  const handleSelectPrimaryOnly = useCallback(() => {
    const primaryCal = gcalCalendars.find((c) => c.primary) || gcalCalendars[0];
    const nextIds = primaryCal ? [primaryCal.id] : [];
    setSelectedCalendarIds(nextIds);
    persistSelectedCalendars(nextIds);
  }, [gcalCalendars, persistSelectedCalendars]);

  const fetchGoogleCalendarList = useCallback(async () => {
    setGcalViewLoading(true);
    setGcalViewError(null);
    setGcalViewNeedsReconnect(false);

    try {
      const {
        data: { session },
        error: sessionErr,
      } = await supabase.auth.getSession();
      if (sessionErr) throw sessionErr;

      const providerToken = session?.provider_token;
      if (!providerToken) {
        setGcalViewNeedsReconnect(true);
        setGcalCalendars([]);
        setGcalViewEvents([]);
        return;
      }

      const res = await fetch(
        "https://www.googleapis.com/calendar/v3/users/me/calendarList",
        {
          headers: { Authorization: `Bearer ${providerToken}` },
        }
      );

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          setGcalViewNeedsReconnect(true);
          setGcalCalendars([]);
          setGcalViewEvents([]);
          return;
        }
        let errorDetails = "";
        try {
          const errBody = await res.json();
          errorDetails = errBody?.error?.message || JSON.stringify(errBody);
        } catch {
          errorDetails = await res.text();
        }
        throw new Error(`Google CalendarList returned HTTP ${res.status}: ${errorDetails}`);
      }

      const data = (await res.json()) as { items?: GoogleCalendarListApiItem[] };
      const mapped: GoogleCalendarMeta[] = (data.items || [])
        .filter((item) => !item.hidden && !item.deleted && Boolean(item.id))
        .map((item) => ({
          id: item.id,
          summary: (item.summaryOverride || item.summary || item.id).trim(),
          primary: Boolean(item.primary),
          backgroundColor: item.backgroundColor,
        }))
        .sort((a, b) => {
          if (a.primary && !b.primary) return -1;
          if (!a.primary && b.primary) return 1;
          return a.summary.localeCompare(b.summary);
        });

      const validIdSet = new Set(mapped.map((c) => c.id));
      let initialSelected: string[] | null = null;
      if (typeof window !== "undefined") {
        const rawSaved = window.localStorage.getItem(GCAL_SELECTED_CALS_KEY);
        if (rawSaved !== null) {
          try {
            const parsedIds: unknown = JSON.parse(rawSaved);
            if (Array.isArray(parsedIds)) {
              initialSelected = parsedIds.filter(
                (id): id is string => typeof id === "string" && validIdSet.has(id)
              );
            }
          } catch {
            initialSelected = null;
          }
        }
      }

      if (initialSelected === null) {
        const primaryCal = mapped.find((c) => c.primary) || mapped[0];
        initialSelected = primaryCal ? [primaryCal.id] : [];
      }

      setGcalCalendars(mapped);
      setSelectedCalendarIds(initialSelected);
      setGcalCalendarsLoaded(true);
    } catch (err: unknown) {
      setGcalViewError(formatAppError(err, "Could not load your Google Calendar list."));
    } finally {
      setGcalViewLoading(false);
    }
  }, []);

  const fetchGoogleSideViewEvents = useCallback(async () => {
    if (!gcalCalendarsLoaded || days.length === 0) return;

    if (selectedCalendarIds.length === 0) {
      setGcalViewEvents([]);
      setGcalViewError(null);
      setGcalViewLoading(false);
      return;
    }

    setGcalViewLoading(true);
    setGcalViewError(null);
    setGcalViewNeedsReconnect(false);

    try {
      const {
        data: { session },
        error: sessionErr,
      } = await supabase.auth.getSession();
      if (sessionErr) throw sessionErr;

      const providerToken = session?.provider_token;
      if (!providerToken) {
        setGcalViewNeedsReconnect(true);
        setGcalViewEvents([]);
        return;
      }

      const fetchStart = new Date(days[0]);
      fetchStart.setHours(0, 0, 0, 0);
      const fetchEnd = new Date(days[days.length - 1]);
      fetchEnd.setHours(23, 59, 59, 999);
      const timeMin = encodeURIComponent(fetchStart.toISOString());
      const timeMax = encodeURIComponent(fetchEnd.toISOString());

      const calMetaMap = new Map(gcalCalendars.map((c) => [c.id, c]));

      const responses = await Promise.all(
        selectedCalendarIds.map(async (calId) => {
          const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
            calId
          )}/events?timeMin=${timeMin}&timeMax=${timeMax}&singleEvents=true&orderBy=startTime`;
          const res = await fetch(url, {
            headers: { Authorization: `Bearer ${providerToken}` },
          });
          return { calId, res };
        })
      );

      if (responses.some((r) => r.res.status === 401)) {
        setGcalViewNeedsReconnect(true);
        setGcalViewEvents([]);
        return;
      }

      const okResponses = responses.filter((r) => r.res.ok);
      if (okResponses.length === 0 && responses.length > 0) {
        const firstFailed = responses[0].res;
        if (firstFailed.status === 403) {
          setGcalViewNeedsReconnect(true);
          setGcalViewEvents([]);
          return;
        }
        let errorDetails = "";
        try {
          const errBody = await firstFailed.json();
          errorDetails = errBody?.error?.message || JSON.stringify(errBody);
        } catch {
          errorDetails = await firstFailed.text();
        }
        throw new Error(
          `Google Calendar returned HTTP ${firstFailed.status}: ${errorDetails}`
        );
      }

      const parsed: GoogleCalendarItem[] = [];
      for (const { calId, res } of okResponses) {
        const calMeta = calMetaMap.get(calId);
        const data = (await res.json()) as { items?: GoogleCalendarEvent[] };
        for (const ev of data.items || []) {
          if (ev.status === "cancelled" || !ev.start) continue;
          const summary = ev.summary?.trim() || "(No title)";
          if (ev.start.date && !ev.start.dateTime) {
            const startDay = new Date(`${ev.start.date}T00:00:00`);
            const endExclusive = ev.end?.date
              ? new Date(`${ev.end.date}T00:00:00`)
              : new Date(startDay.getTime() + 86400000);
            const cursor = new Date(startDay);
            let dayIdx = 0;
            while (cursor < endExclusive) {
              const blockStart = new Date(cursor);
              blockStart.setHours(0, 0, 0, 0);
              const blockEnd = new Date(cursor);
              blockEnd.setHours(23, 59, 0, 0);
              parsed.push({
                id: `${calId}::${ev.id}-d${dayIdx}`,
                summary,
                location: ev.location,
                startIso: blockStart.toISOString(),
                endIso: blockEnd.toISOString(),
                isAllDay: true,
                allDayDateIso: formatObjToIsoDate(cursor),
                calendarId: calId,
                calendarName: calMeta?.summary,
                calendarColor: calMeta?.backgroundColor,
              });
              cursor.setDate(cursor.getDate() + 1);
              dayIdx++;
            }
          } else if (ev.start.dateTime) {
            const startIso = new Date(ev.start.dateTime).toISOString();
            const endIso = ev.end?.dateTime
              ? new Date(ev.end.dateTime).toISOString()
              : new Date(new Date(ev.start.dateTime).getTime() + 3600000).toISOString();
            if (new Date(endIso).getTime() > new Date(startIso).getTime()) {
              parsed.push({
                id: `${calId}::${ev.id}`,
                summary,
                location: ev.location,
                startIso,
                endIso,
                isAllDay: false,
                calendarId: calId,
                calendarName: calMeta?.summary,
                calendarColor: calMeta?.backgroundColor,
              });
            }
          }
        }
      }
      setGcalViewEvents(parsed);
    } catch (err: unknown) {
      setGcalViewError(formatAppError(err, "Could not load your Google Calendar events."));
    } finally {
      setGcalViewLoading(false);
    }
  }, [days, gcalCalendars, gcalCalendarsLoaded, selectedCalendarIds]);

  const browserTimeZone = useSyncExternalStore(
    emptySubscribe,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    () => "UTC"
  );

  const weekRangeIso = useMemo(() => {
    const fetchStart = new Date(days[0]);
    fetchStart.setHours(0, 0, 0, 0);
    const fetchEnd = new Date(days[days.length - 1]);
    fetchEnd.setHours(23, 59, 59, 999);
    return {
      startIso: fetchStart.toISOString(),
      endIso: fetchEnd.toISOString(),
    };
  }, [days]);

  const handleToggleIcloudCalendar = (calendarId: string) => {
    setSelectedIcloudIds((prev) =>
      prev.includes(calendarId)
        ? prev.filter((id) => id !== calendarId)
        : [...prev, calendarId]
    );
  };

  const handleSelectAllIcloudCalendars = () => {
    setSelectedIcloudIds(icloudCalendars.map((c) => c.id));
  };

  const handleSelectPrimaryIcloudOnly = () => {
    const primaryCal = icloudCalendars.find((c) => c.primary) || icloudCalendars[0];
    setSelectedIcloudIds(primaryCal ? [primaryCal.id] : []);
  };

  const fetchIcloudEventsForWeek = async (
    creds: { appleId: string; appPassword: string },
    cals: GoogleCalendarMeta[]
  ) => {
    if (cals.length === 0) {
      setIcloudEvents([]);
      return;
    }
    setIcloudLoading(true);
    setIcloudError(null);
    try {
      const res = await fetch("/api/calendar/icloud", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "events",
          appleId: creds.appleId,
          appPassword: creds.appPassword,
          calendars: cals,
          startIso: weekRangeIso.startIso,
          endIso: weekRangeIso.endIso,
          timeZone: browserTimeZone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIcloudError(data?.error || "Could not refresh iCloud events.");
        return;
      }
      setIcloudEvents(Array.isArray(data.events) ? data.events : []);
    } catch {
      setIcloudError("Network error while loading iCloud calendar events.");
    } finally {
      setIcloudLoading(false);
    }
  };

  const handleConnectIcloud = async (appleId: string, appPassword: string) => {
    setIcloudLoading(true);
    setIcloudError(null);
    try {
      const res = await fetch("/api/calendar/icloud", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "connect",
          appleId,
          appPassword,
          startIso: weekRangeIso.startIso,
          endIso: weekRangeIso.endIso,
          timeZone: browserTimeZone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIcloudError(data?.error || "Unable to connect to iCloud CalDAV.");
        return;
      }
      const cals: GoogleCalendarMeta[] = Array.isArray(data.calendars) ? data.calendars : [];
      const evs: GoogleCalendarItem[] = Array.isArray(data.events) ? data.events : [];
      setIcloudCreds({ appleId, appPassword });
      setIcloudCalendars(cals);
      setSelectedIcloudIds(cals.map((c) => c.id));
      setIcloudEvents(evs);
      toast({
        variant: "success",
        code: "ICLOUD CONNECTED",
        title: `Loaded ${cals.length} iCloud calendar(s)`,
        description: "Toggle calendars above or click any event to mark availability.",
      });
    } catch {
      setIcloudError("Network error while connecting to iCloud CalDAV.");
    } finally {
      setIcloudLoading(false);
    }
  };

  const handleDisconnectIcloud = () => {
    setIcloudCreds(null);
    setIcloudCalendars([]);
    setSelectedIcloudIds([]);
    setIcloudEvents([]);
    setIcloudError(null);
  };

  const handleLoadIcsUrl = async (feedUrl: string) => {
    setIcsLoading(true);
    setIcsError(null);
    try {
      const res = await fetch("/api/calendar/ics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: feedUrl,
          startIso: weekRangeIso.startIso,
          endIso: weekRangeIso.endIso,
          timeZone: browserTimeZone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIcsError(data?.error || "Unable to fetch that calendar URL.");
        return;
      }
      setIcsSourceType("url");
      setIcsFeedUrl(feedUrl);
      setIcsRawText(null);
      setIcsCalendarName(data.calendarName || "Subscribed Calendar");
      setIcsEvents(Array.isArray(data.events) ? data.events : []);
    } catch {
      setIcsError("Network error while loading the calendar feed.");
    } finally {
      setIcsLoading(false);
    }
  };

  const handleLoadIcsFile = async (file: File) => {
    setIcsLoading(true);
    setIcsError(null);
    try {
      const text = await file.text();
      if (!text.includes("BEGIN:VCALENDAR")) {
        setIcsError("That file does not look like a valid .ics calendar export.");
        return;
      }
      const parsed = parseIcsEvents(text, {
        rangeStartIso: weekRangeIso.startIso,
        rangeEndIso: weekRangeIso.endIso,
        fallbackTimeZone: browserTimeZone,
        calendarId: "ics-file",
        calendarName: file.name.replace(/\.ics$/i, ""),
      });
      setIcsSourceType("file");
      setIcsRawText(text);
      setIcsFeedUrl(null);
      setIcsCalendarName(parsed.calendarName || file.name);
      setIcsEvents(parsed.events);
    } catch {
      setIcsError("Could not parse that .ics file.");
    } finally {
      setIcsLoading(false);
    }
  };

  const handleClearIcs = () => {
    setIcsSourceType(null);
    setIcsRawText(null);
    setIcsFeedUrl(null);
    setIcsCalendarName("Subscribed Calendar");
    setIcsEvents([]);
    setIcsError(null);
  };

  const displayedIcsEvents = useMemo(() => {
    if (icsSourceType === "file" && icsRawText) {
      return parseIcsEvents(icsRawText, {
        rangeStartIso: weekRangeIso.startIso,
        rangeEndIso: weekRangeIso.endIso,
        fallbackTimeZone: browserTimeZone,
        calendarId: "ics-file",
        calendarName: icsCalendarName,
      }).events;
    }
    return icsEvents;
  }, [icsSourceType, icsRawText, weekRangeIso, browserTimeZone, icsCalendarName, icsEvents]);

  // Re-fetch iCloud or .ics URL when the user navigates between weeks
  useEffect(() => {
    if (!showGoogleSplit) return;
    let cancelled = false;

    if (sideSource === "icloud" && icloudCreds && icloudCalendars.length > 0) {
      const creds = icloudCreds;
      const cals = icloudCalendars;
      void (async () => {
        setIcloudLoading(true);
        setIcloudError(null);
        try {
          const res = await fetch("/api/calendar/icloud", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "events",
              appleId: creds.appleId,
              appPassword: creds.appPassword,
              calendars: cals,
              startIso: weekRangeIso.startIso,
              endIso: weekRangeIso.endIso,
              timeZone: browserTimeZone,
            }),
          });
          const data = await res.json();
          if (cancelled) return;
          if (!res.ok) {
            setIcloudError(data?.error || "Could not refresh iCloud events.");
            return;
          }
          setIcloudEvents(Array.isArray(data.events) ? data.events : []);
        } catch {
          if (!cancelled) {
            setIcloudError("Network error while loading iCloud calendar events.");
          }
        } finally {
          if (!cancelled) setIcloudLoading(false);
        }
      })();
    } else if (sideSource === "ics" && icsSourceType === "url" && icsFeedUrl) {
      const url = icsFeedUrl;
      void (async () => {
        setIcsLoading(true);
        setIcsError(null);
        try {
          const res = await fetch("/api/calendar/ics", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              url,
              startIso: weekRangeIso.startIso,
              endIso: weekRangeIso.endIso,
              timeZone: browserTimeZone,
            }),
          });
          const data = await res.json();
          if (cancelled) return;
          if (!res.ok) {
            setIcsError(data?.error || "Unable to fetch that calendar URL.");
            return;
          }
          setIcsCalendarName(data.calendarName || "Subscribed Calendar");
          setIcsEvents(Array.isArray(data.events) ? data.events : []);
        } catch {
          if (!cancelled) {
            setIcsError("Network error while loading the calendar feed.");
          }
        } finally {
          if (!cancelled) setIcsLoading(false);
        }
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [
    weekRangeIso,
    showGoogleSplit,
    sideSource,
    icloudCreds,
    icloudCalendars,
    icsSourceType,
    icsFeedUrl,
    browserTimeZone,
  ]);

  useEffect(() => {
    if (!showGoogleSplit || sideSource !== "google" || !isGoogleLinked || gcalCalendarsLoaded) {
      return;
    }
    void Promise.resolve().then(() => fetchGoogleCalendarList());
  }, [showGoogleSplit, sideSource, isGoogleLinked, gcalCalendarsLoaded, fetchGoogleCalendarList]);

  useEffect(() => {
    if (!showGoogleSplit || sideSource !== "google" || !isGoogleLinked || !gcalCalendarsLoaded) {
      return;
    }
    void Promise.resolve().then(() => fetchGoogleSideViewEvents());
  }, [showGoogleSplit, sideSource, isGoogleLinked, gcalCalendarsLoaded, fetchGoogleSideViewEvents]);

  const handleRefreshSideView = async () => {
    if (sideSource === "icloud") {
      if (icloudCreds && icloudCalendars.length > 0) {
        await fetchIcloudEventsForWeek(icloudCreds, icloudCalendars);
      }
      return;
    }
    if (sideSource === "ics") {
      if (icsSourceType === "url" && icsFeedUrl) {
        await handleLoadIcsUrl(icsFeedUrl);
      }
      return;
    }
    if (!gcalCalendarsLoaded || gcalViewNeedsReconnect) {
      await fetchGoogleCalendarList();
      return;
    }
    await fetchGoogleSideViewEvents();
  };

  useEffect(() => {
    if (showGoogleSplit && !gcalViewLoading && gcalGridRef.current && gridRef.current) {
      gcalGridRef.current.scrollTop = gridRef.current.scrollTop;
    }
  }, [showGoogleSplit, gcalViewLoading]);

  const handleCommunalScroll = useCallback(() => {
    if (!showGoogleSplit) return;
    if (syncingScrollSource.current === "gcal") return;
    const source = gridRef.current;
    const target = gcalGridRef.current;
    if (!source || !target) return;

    syncingScrollSource.current = "communal";
    target.scrollTop = source.scrollTop;
    target.scrollLeft = source.scrollLeft;

    if (scrollResetTimerRef.current !== null) {
      window.clearTimeout(scrollResetTimerRef.current);
    }
    scrollResetTimerRef.current = window.setTimeout(() => {
      syncingScrollSource.current = null;
      scrollResetTimerRef.current = null;
    }, 40);
  }, [showGoogleSplit]);

  const handleGcalScroll = useCallback(() => {
    if (!showGoogleSplit) return;
    if (syncingScrollSource.current === "communal") return;
    const source = gcalGridRef.current;
    const target = gridRef.current;
    if (!source || !target) return;

    syncingScrollSource.current = "gcal";
    target.scrollTop = source.scrollTop;
    target.scrollLeft = source.scrollLeft;

    if (scrollResetTimerRef.current !== null) {
      window.clearTimeout(scrollResetTimerRef.current);
    }
    scrollResetTimerRef.current = window.setTimeout(() => {
      syncingScrollSource.current = null;
      scrollResetTimerRef.current = null;
    }, 40);
  }, [showGoogleSplit]);

  const fetchCalendarData = useCallback(async () => {
    try {
      const { data: evData } = await supabase
        .from("events")
        .select("agenda_date, agenda_start_time, agenda_end_time")
        .eq("id", eventId)
        .maybeSingle();

      if (evData) {
        setAgendaDate(evData.agenda_date);
        setAgendaStart(evData.agenda_start_time || "");
        setAgendaEnd(evData.agenda_end_time || "");
      }

      const { data: rosterData } = await supabase
        .from("participants")
        .select("id, user_id, guest_name, users(display_name)")
        .eq("event_id", eventId)
        .order("joined_at", { ascending: true });

      let myName = "You";
      if (rosterData) {
        const mappedRoster: RosterMember[] = rosterData.map((r) => {
          const u = r.users as { display_name?: string } | { display_name?: string }[] | null;
          const uName = Array.isArray(u) ? u[0]?.display_name : u?.display_name;
          const name = uName || r.guest_name || "Participant";
          if (r.id === participantId) myName = name;
          return {
            id: r.id,
            user_id: r.user_id,
            display_name: name,
            is_guest: Boolean(r.guest_name),
          };
        });
        setRoster(mappedRoster);
        setLocalUserName(`${myName} (You)`);
      }

      const { data: blocks, error: blocksErr } = await supabase
        .from("calendar_blocks")
        .select("*, participants(guest_name, users(display_name))")
        .eq("event_id", eventId);

      if (blocksErr) throw blocksErr;

      if (blocks) {
        const formatted: RawBlock[] = blocks.map((b) => {
          const p = b.participants as
            | { guest_name?: string; users?: { display_name?: string } | { display_name?: string }[] }
            | null;
          const pUser = p?.users;
          const pDisplay = Array.isArray(pUser) ? pUser[0]?.display_name : pUser?.display_name;
          const displayName = pDisplay || p?.guest_name || "Unknown";

          return {
            id: b.id,
            start_time: b.start_time,
            end_time: b.end_time,
            status_color: b.status_color as BlockStatus,
            custom_note: b.custom_note || "",
            participant_id: b.participant_id,
            is_local: b.participant_id === participantId,
            user_name: b.participant_id === participantId ? `${myName} (You)` : displayName,
          };
        });
        setAllBlocks(formatted);
      }
    } catch (err) {
      toast({
        variant: "error",
        code: "CALENDAR_LOAD_ERROR",
        title: "Could not refresh calendar",
        description: formatAppError(err),
      });
    } finally {
      setLoading(false);
    }
  }, [eventId, participantId, toast]);

  useEffect(() => {
    void Promise.resolve().then(() => fetchCalendarData());

    const channel = supabase
      .channel(`calendar-sync-${eventId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "calendar_blocks", filter: `event_id=eq.${eventId}` },
        () => {
          fetchCalendarData();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "participants", filter: `event_id=eq.${eventId}` },
        () => {
          fetchCalendarData();
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "events", filter: `id=eq.${eventId}` },
        () => {
          fetchCalendarData();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [eventId, fetchCalendarData, participantName]);

  // --- Best Time Calculator ---
  const optimalWindows = useMemo(() => {
    const totalParticipants = Math.max(1, roster.length);
    const participantIds = roster.length > 0 ? roster.map((r) => r.id) : [participantId];

    type Candidate = {
      dateIso: string;
      dayLabel: string;
      hour: number;
      openCount: number;
      negCount: number;
      busyCount: number;
      matchPct: number;
      score: number;
    };

    const candidates: Candidate[] = [];

    for (const d of days) {
      const dateIso = formatObjToIsoDate(d);
      const dayLabel = d.toLocaleDateString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
      });
      const dayBaseMs = new Date(`${dateIso}T00:00:00`).getTime();

      for (let h = 8; h <= 21; h++) {
        const winStart = dayBaseMs + h * 3600000;
        const winEnd = winStart + 3600000;

        let openCount = 0;
        let negCount = 0;
        let busyCount = 0;
        let explicitGreen = 0;

        for (const pid of participantIds) {
          const pBlocks = allBlocks.filter((b) => {
            if (b.participant_id !== pid) return false;
            const s = new Date(b.start_time).getTime();
            const e = new Date(b.end_time).getTime();
            return e > winStart && s < winEnd;
          });

          if (pBlocks.some((b) => b.status_color === "red")) {
            busyCount++;
          } else if (pBlocks.some((b) => b.status_color === "orange")) {
            negCount++;
          } else if (pBlocks.some((b) => b.status_color === "green")) {
            openCount++;
            explicitGreen++;
          } else {
            openCount++;
          }
        }

        const rawRatio = (openCount + negCount * 0.6) / totalParticipants;
        const matchPct = Math.round(rawRatio * 100);
        const score = rawRatio + explicitGreen * 0.01;

        candidates.push({
          dateIso,
          dayLabel,
          hour: h,
          openCount,
          negCount,
          busyCount,
          matchPct,
          score,
        });
      }
    }

    candidates.sort((a, b) => b.score - a.score || a.hour - b.hour);

    const picked: Candidate[] = [];
    const usedDays = new Set<string>();

    for (const c of candidates) {
      if (picked.length >= 3) break;
      if (!usedDays.has(c.dateIso)) {
        picked.push(c);
        usedDays.add(c.dateIso);
      }
    }

    if (picked.length < 3) {
      for (const c of candidates) {
        if (picked.length >= 3) break;
        if (!picked.some((p) => p.dateIso === c.dateIso && p.hour === c.hour)) {
          picked.push(c);
        }
      }
    }

    return picked;
  }, [days, allBlocks, roster, participantId]);

  const participantsWithBlocks = useMemo(
    () => new Set(allBlocks.map((b) => b.participant_id)),
    [allBlocks]
  );

  // --- Drag Interaction Engine ---
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, dateStr: string) => {
    if (!canEdit) return;

    if ((e.target as HTMLElement).closest(".event-piece")) {
      e.stopPropagation();
      return;
    }

    const col = e.currentTarget;
    col.setPointerCapture(e.pointerId);

    const rect = col.getBoundingClientRect();
    const dropY = Math.max(0, Math.min(1440, e.clientY - rect.top));
    const startY = Math.floor(dropY / SNAP_PIXELS) * SNAP_PIXELS;

    dragState.current = { isDragging: true, startY, currentY: startY, date: dateStr };

    if (!ghostRef.current) {
      ghostRef.current = document.createElement("div");
      ghostRef.current.className = "selection-block";
      ghostRef.current.style.position = "absolute";
      ghostRef.current.style.left = "2px";
      ghostRef.current.style.right = "2px";
      ghostRef.current.style.background = "rgba(0, 20, 40, 0.14)";
      ghostRef.current.style.border = "1px solid var(--primary)";
      ghostRef.current.style.borderRadius = "4px";
      ghostRef.current.style.padding = "4px 6px";
      ghostRef.current.style.fontSize = "11px";
      ghostRef.current.style.fontFamily = "var(--font-mono), monospace";
      ghostRef.current.style.color = "var(--on-surface)";
      ghostRef.current.style.fontWeight = "600";
      ghostRef.current.style.pointerEvents = "none";
      ghostRef.current.style.zIndex = "10";
    }

    ghostRef.current.style.display = "block";
    ghostRef.current.style.top = `${startY}px`;
    ghostRef.current.style.height = "0px";
    col.appendChild(ghostRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState.current.isDragging || !ghostRef.current) return;

    const col = e.currentTarget;
    const rect = col.getBoundingClientRect();
    const dropY = Math.max(0, Math.min(1440, e.clientY - rect.top));

    dragState.current.currentY = Math.max(
      0,
      Math.min(1440, Math.round(dropY / SNAP_PIXELS) * SNAP_PIXELS)
    );

    const top = Math.min(dragState.current.startY, dragState.current.currentY);
    const height = Math.abs(dragState.current.currentY - dragState.current.startY);

    ghostRef.current.style.top = `${top}px`;
    ghostRef.current.style.height = `${height}px`;
    ghostRef.current.textContent = formatTimeRange(top, top + height);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState.current.isDragging) return;
    dragState.current.isDragging = false;
    e.currentTarget.releasePointerCapture(e.pointerId);

    const top = Math.min(dragState.current.startY, dragState.current.currentY);
    let height = Math.abs(dragState.current.currentY - dragState.current.startY);

    if (height === 0) {
      height = Math.min(PIXELS_PER_HOUR, 1440 - top);
      if (ghostRef.current) ghostRef.current.style.height = `${height}px`;
    }

    if (ghostRef.current) {
      ghostRef.current.textContent = formatTimeRange(top, top + height);
    }

    initModalNew(dragState.current.date, top, top + height);
  };

  const mToHM = (mins: number) => {
    const clamped = Math.max(0, Math.min(1439, Math.round(mins)));
    const h = Math.floor(clamped / 60)
      .toString()
      .padStart(2, "0");
    const m = (clamped % 60).toString().padStart(2, "0");
    return `${h}:${m}`;
  };

  const initModalNew = (dateStr: string, startMins: number, endMins: number) => {
    if (!canEdit) return;
    const safeStart = Math.max(0, Math.min(1425, startMins));
    const safeEnd = Math.max(safeStart + 15, Math.min(1439, endMins));
    setEditingBlockId(null);
    setModalDate(dateStr);
    setModalStart(mToHM(safeStart));
    setModalEnd(mToHM(safeEnd));
    setModalColor(activeBrush);
    setModalNote("");
    setModalError(null);
    setIsModalOpen(true);
  };

  const initModalEdit = (bData: {
    id: string;
    date: string;
    startMins: number;
    endMins: number;
    color: BlockStatus;
    note: string;
  }) => {
    if (!canEdit) return;
    if (ghostRef.current) ghostRef.current.style.display = "none";

    setEditingBlockId(bData.id);
    setModalDate(bData.date);
    setModalStart(mToHM(bData.startMins));
    setModalEnd(mToHM(Math.min(1439, bData.endMins)));
    setModalColor(bData.color);
    setModalNote(bData.note || "");
    setModalError(null);
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setModalError(null);
    if (ghostRef.current) ghostRef.current.style.display = "none";
  };

  const HMToIsoStr = (dateStr: string, mins: number) => {
    const d = new Date(`${dateStr}T00:00:00`);
    d.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
    return d.toISOString();
  };

  const handleSaveDatabaseSync = async (blocksToSave: RawBlock[] = allBlocks) => {
    if (!canEdit) return;
    setIsSaving(true);
    try {
      const { error: delErr } = await supabase
        .from("calendar_blocks")
        .delete()
        .eq("event_id", eventId)
        .eq("participant_id", participantId);

      if (delErr) throw delErr;

      const payload = blocksToSave
        .filter((b) => b.is_local)
        .map((b) => ({
          event_id: eventId,
          participant_id: participantId,
          start_time: b.start_time,
          end_time: b.end_time,
          status_color: b.status_color,
          custom_note: b.custom_note,
        }));

      if (payload.length > 0) {
        const { error } = await supabase.from("calendar_blocks").insert(payload);
        if (error) throw error;
      }
      await fetchCalendarData();
    } catch (err) {
      toast({
        variant: "error",
        code: "SAVE_FAILED",
        title: "Could not save availability",
        description: formatAppError(err),
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleApplyModal = () => {
    if (!canEdit) return;
    setModalError(null);

    if (!modalStart || !modalEnd) {
      setModalError("Please enter valid start and end times.");
      return;
    }

    const [sh, sm] = modalStart.split(":").map(Number);
    const [eh, em] = modalEnd.split(":").map(Number);
    const startMins = sh * 60 + sm;
    const endMins = eh * 60 + em;

    if (Number.isNaN(startMins) || Number.isNaN(endMins)) {
      setModalError("Please enter valid start and end times.");
      return;
    }

    if (endMins <= startMins) {
      setModalError("End time must be after start time.");
      return;
    }

    let newBlocks: RawBlock[];
    if (editingBlockId) {
      newBlocks = allBlocks.map((b) =>
        b.id === editingBlockId
          ? {
              ...b,
              status_color: modalColor,
              custom_note: modalNote,
              start_time: HMToIsoStr(modalDate, startMins),
              end_time: HMToIsoStr(modalDate, endMins),
            }
          : b
      );
    } else {
      newBlocks = [
        ...allBlocks,
        {
          id: `local-${Date.now()}`,
          participant_id: participantId,
          is_local: true,
          user_name: localUserName,
          status_color: modalColor,
          custom_note: modalNote,
          start_time: HMToIsoStr(modalDate, startMins),
          end_time: HMToIsoStr(modalDate, endMins),
        },
      ];
    }

    setAllBlocks(newBlocks);
    handleCloseModal();
    handleSaveDatabaseSync(newBlocks);
  };

  const handleDeleteLocal = () => {
    if (!canEdit) return;
    const newBlocks = allBlocks.filter((b) => b.id !== editingBlockId);
    setAllBlocks(newBlocks);
    handleCloseModal();
    handleSaveDatabaseSync(newBlocks);
  };

  // --- Google Calendar Sync ---
  const triggerGoogleOAuth = async () => {
    setGcalLinkLoading(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const isLinked = user?.identities?.some((id) => id.provider === "google");

      const redirectTarget = `${window.location.origin}${window.location.pathname}`;
      if (isLinked) {
        const { error } = await supabase.auth.signInWithOAuth({
          provider: "google",
          options: {
            scopes: "https://www.googleapis.com/auth/calendar.readonly",
            redirectTo: redirectTarget,
            queryParams: { prompt: "consent" },
          },
        });
        if (error) throw error;
      } else {
        const { error } = await supabase.auth.linkIdentity({
          provider: "google",
          options: {
            scopes: "https://www.googleapis.com/auth/calendar.readonly",
            redirectTo: redirectTarget,
          },
        });
        if (error) throw error;
      }
    } catch (err) {
      toast({
        variant: "error",
        code: "GOOGLE_AUTH",
        title: "Google authorization failed",
        description: formatAppError(err),
      });
      setGcalLinkLoading(false);
    }
  };

  const handleSyncGoogleCalendarClick = async () => {
    if (!canEdit) return;
    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;

      const providerToken = session?.provider_token;
      if (!providerToken) {
        setGcalLinkPromptOpen(true);
        return;
      }

      setSyncPrivacyPromptOpen(true);
    } catch (err) {
      toast({
        variant: "error",
        code: "SESSION_ERROR",
        title: "Unable to check Google connection",
        description: formatAppError(err),
      });
    }
  };

  const performGcalSync = async (includeTitles: boolean) => {
    if (!canEdit) return;
    setSyncPrivacyPromptOpen(false);
    setIsSyncingGoogle(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const providerToken = session?.provider_token;
      if (!providerToken) {
        setGcalErrorModal({
          code: "OAUTH_SYNC_FAILED · TOKEN MISSING",
          message:
            "Your Google Calendar authorization token is missing or expired. Your existing painted blocks are safe—reconnect Google to refresh busy blocks.",
        });
        return;
      }

      const fetchStart = new Date(days[0]);
      fetchStart.setHours(0, 0, 0, 0);

      const fetchEnd = new Date(days[days.length - 1]);
      fetchEnd.setHours(23, 59, 59, 999);

      const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(
        fetchStart.toISOString()
      )}&timeMax=${encodeURIComponent(fetchEnd.toISOString())}&singleEvents=true`;

      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${providerToken}` },
      });

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          setGcalErrorModal({
            code: `OAUTH_SYNC_FAILED · CODE ${res.status}`,
            message:
              "Your Google OAuth token expired while reading busy blocks for this date window. Your existing painted blocks are safe, but calendar import is paused until you reconnect.",
          });
          return;
        }
        let errorDetails = "";
        try {
          const errBody = await res.json();
          errorDetails = errBody?.error?.message || JSON.stringify(errBody);
        } catch {
          errorDetails = await res.text();
        }
        throw new Error(`Google Calendar returned HTTP ${res.status}: ${errorDetails}`);
      }

      const data = await res.json();
      const gcalBlocks: RawBlock[] = [];
      const items: GoogleCalendarEvent[] = data.items || [];

      items.forEach((ev) => {
        if (!ev.start || (!ev.start.dateTime && !ev.start.date)) return;
        const noteText = includeTitles
          ? ev.summary || "Busy (Google Calendar)"
          : "Busy (Google Calendar)";

        if (ev.start.date && !ev.start.dateTime) {
          const startDay = new Date(`${ev.start.date}T00:00:00`);
          const endExclusive = ev.end?.date
            ? new Date(`${ev.end.date}T00:00:00`)
            : new Date(startDay.getTime() + 86400000);

          const cursor = new Date(startDay);
          let dayIdx = 0;
          while (cursor < endExclusive) {
            const blockStart = new Date(cursor);
            blockStart.setHours(0, 0, 0, 0);
            const blockEnd = new Date(cursor);
            blockEnd.setHours(23, 59, 0, 0);

            gcalBlocks.push({
              id: `gcal-${ev.id}-d${dayIdx}`,
              participant_id: participantId,
              is_local: true,
              user_name: localUserName,
              status_color: "red",
              custom_note: noteText,
              start_time: blockStart.toISOString(),
              end_time: blockEnd.toISOString(),
            });

            cursor.setDate(cursor.getDate() + 1);
            dayIdx++;
          }
        } else if (ev.start.dateTime) {
          const startIso = new Date(ev.start.dateTime).toISOString();
          const endIso = ev.end?.dateTime
            ? new Date(ev.end.dateTime).toISOString()
            : new Date(new Date(ev.start.dateTime).getTime() + 3600000).toISOString();

          if (new Date(endIso).getTime() > new Date(startIso).getTime()) {
            gcalBlocks.push({
              id: `gcal-${ev.id}`,
              participant_id: participantId,
              is_local: true,
              user_name: localUserName,
              status_color: "red",
              custom_note: noteText,
              start_time: startIso,
              end_time: endIso,
            });
          }
        }
      });

      if (gcalBlocks.length === 0) {
        toast({
          variant: "info",
          code: "ALL CLEAR",
          title: "No calendar conflicts found",
          description: "Your Google Calendar has no busy events in this timeframe.",
        });
        return;
      }

      const incomingTimeKeys = new Set(
        gcalBlocks.map(
          (g) => `${new Date(g.start_time).getTime()}-${new Date(g.end_time).getTime()}`
        )
      );

      const preservedLocalBlocks = allBlocks.filter((b) => {
        if (!b.is_local) return true;
        if (b.id.startsWith("gcal-")) return false;
        if (b.custom_note === "Busy (Google Calendar)") return false;
        const timeKey = `${new Date(b.start_time).getTime()}-${new Date(b.end_time).getTime()}`;
        if (b.status_color === "red" && incomingTimeKeys.has(timeKey)) return false;
        return true;
      });

      const newBlocks = [...preservedLocalBlocks, ...gcalBlocks];
      setAllBlocks(newBlocks);
      await handleSaveDatabaseSync(newBlocks);
      toast({
        variant: "success",
        code: "GCAL SYNCED",
        title: "Google Calendar imported",
        description: `Synced ${gcalBlocks.length} busy block(s) to the grid.`,
      });
    } catch (err: unknown) {
      setGcalErrorModal({
        code: "GCAL_SYNC_ERROR",
        message: formatAppError(err, "Unable to sync events from Google Calendar."),
      });
    } finally {
      setIsSyncingGoogle(false);
    }
  };

  const handleQuickMarkGoogleEvent = async (
    item: GoogleCalendarItem,
    status: BlockStatus,
    includeTitle: boolean
  ) => {
    if (!canEdit) return;
    const customNote = includeTitle ? item.summary : "";
    const evStartMs = new Date(item.startIso).getTime();
    const evEndMs = new Date(item.endIso).getTime();

    const existingMatch = allBlocks.find(
      (b) =>
        b.is_local &&
        new Date(b.start_time).getTime() === evStartMs &&
        new Date(b.end_time).getTime() === evEndMs
    );

    const newBlocks: RawBlock[] = existingMatch
      ? allBlocks.map((b) =>
          b.id === existingMatch.id
            ? { ...b, status_color: status, custom_note: customNote }
            : b
        )
      : [
          ...allBlocks,
          {
            id: `local-gcal-${Date.now()}`,
            participant_id: participantId,
            is_local: true,
            user_name: localUserName,
            status_color: status,
            custom_note: customNote,
            start_time: item.startIso,
            end_time: item.endIso,
          },
        ];

    setAllBlocks(newBlocks);
    await handleSaveDatabaseSync(newBlocks);
    const statusLabel =
      status === "red" ? "Busy" : status === "orange" ? "Negotiable" : "Open";
    toast({
      variant: "success",
      code: "SLOT MARKED",
      title: `Marked ${statusLabel}`,
      description: includeTitle
        ? `Added "${item.summary}" to the communal grid.`
        : "Added color block to the communal grid (title kept private).",
    });
  };

  const importBusyBlocksFromItems = async (
    items: GoogleCalendarItem[],
    sourcePrefix: "gcal" | "icloud" | "ics",
    sourceLabel: string,
    includeTitles: boolean
  ) => {
    if (!canEdit) return;
    const busyItems = items.filter((it) => it.isBusy !== false);
    const defaultNote = `Busy (${sourceLabel})`;
    const importedBlocks: RawBlock[] = busyItems
      .filter((it) => new Date(it.endIso).getTime() > new Date(it.startIso).getTime())
      .map((it) => ({
        id: `${sourcePrefix}-${it.id}`,
        participant_id: participantId,
        is_local: true,
        user_name: localUserName,
        status_color: "red" as BlockStatus,
        custom_note: includeTitles ? it.summary || defaultNote : defaultNote,
        start_time: it.startIso,
        end_time: it.endIso,
      }));

    if (importedBlocks.length === 0) {
      toast({
        variant: "info",
        code: "ALL CLEAR",
        title: "No busy conflicts found",
        description: `No busy ${sourceLabel} events fall inside this timeframe.`,
      });
      return;
    }

    const incomingTimeKeys = new Set(
      importedBlocks.map(
        (g) => `${new Date(g.start_time).getTime()}-${new Date(g.end_time).getTime()}`
      )
    );

    const preservedLocalBlocks = allBlocks.filter((b) => {
      if (!b.is_local) return true;
      if (b.id.startsWith(`${sourcePrefix}-`)) return false;
      if (b.custom_note === defaultNote) return false;
      const timeKey = `${new Date(b.start_time).getTime()}-${new Date(b.end_time).getTime()}`;
      if (b.status_color === "red" && incomingTimeKeys.has(timeKey)) return false;
      return true;
    });

    const newBlocks = [...preservedLocalBlocks, ...importedBlocks];
    setAllBlocks(newBlocks);
    await handleSaveDatabaseSync(newBlocks);
    toast({
      variant: "success",
      code: `${sourcePrefix.toUpperCase()} SYNCED`,
      title: `${sourceLabel} imported`,
      description: `Synced ${importedBlocks.length} busy block(s) to the grid.`,
    });
  };

  const filteredIcloudEvents = useMemo(
    () =>
      icloudEvents.filter(
        (ev) => !ev.calendarId || selectedIcloudIds.includes(ev.calendarId)
      ),
    [icloudEvents, selectedIcloudIds]
  );

  const handleSyncVisibleSideBusy = async () => {
    if (!canEdit || syncingSideBusy) return;
    setSyncingSideBusy(true);
    try {
      if (sideSource === "icloud") {
        await importBusyBlocksFromItems(
          filteredIcloudEvents,
          "icloud",
          "iCloud Calendar",
          false
        );
      } else if (sideSource === "ics") {
        await importBusyBlocksFromItems(
          displayedIcsEvents,
          "ics",
          icsCalendarName || "Subscribed Calendar",
          false
        );
      } else {
        await importBusyBlocksFromItems(
          gcalViewEvents,
          "gcal",
          "Google Calendar",
          false
        );
      }
    } finally {
      setSyncingSideBusy(false);
    }
  };

  // --- Grid Column Renderer ---
  const renderDayColumn = (dateIso: string) => {
    const dayStartMs = new Date(`${dateIso}T00:00:00`).getTime();
    const dayEndMs = dayStartMs + 86400000;

    const dayBlocks = allBlocks.filter((b) => {
      const bStartMs = new Date(b.start_time).getTime();
      const bEndMs = new Date(b.end_time).getTime();
      return bEndMs > dayStartMs && bStartMs < dayEndMs;
    });

    const segments: BlockMap[] = Array.from({ length: 96 }, () => ({
      green: { names: new Set(), isLocal: false },
      orange: { names: new Set(), isLocal: false },
      red: { names: new Set(), isLocal: false },
    }));

    dayBlocks.forEach((b) => {
      const bStartMs = new Date(b.start_time).getTime();
      const bEndMs = new Date(b.end_time).getTime();
      const clampedStartMs = Math.max(bStartMs, dayStartMs);
      const clampedEndMs = Math.min(bEndMs, dayEndMs);

      const startMins = Math.floor((clampedStartMs - dayStartMs) / 60000);
      const endMins = Math.ceil((clampedEndMs - dayStartMs) / 60000);

      const sIdx = Math.max(0, Math.floor(startMins / SNAP_MINS));
      const eIdx = Math.min(96, Math.ceil(endMins / SNAP_MINS));

      for (let i = sIdx; i < eIdx; i++) {
        const map = segments[i][b.status_color];
        map.names.add(b.user_name);
        if (b.is_local) {
          map.isLocal = true;
          map.localId = b.id;
          map.localNote = b.custom_note;
        }
      }
    });

    const visualBlocks: { key: string; startIdx: number; endIdx: number; data: BlockMap }[] = [];
    let currentGroup: { key: string; startIdx: number; endIdx: number; data: BlockMap } | null =
      null;

    const getSegKey = (seg: BlockMap) => {
      const arr: string[] = [];
      (["green", "orange", "red"] as BlockStatus[]).forEach((col) => {
        const names = Array.from(seg[col].names).sort();
        arr.push(`${col}:${names.join(",")}:${seg[col].isLocal}`);
      });
      return arr.join("|");
    };

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const isEmpty =
        seg.green.names.size === 0 && seg.orange.names.size === 0 && seg.red.names.size === 0;

      if (isEmpty) {
        if (currentGroup) {
          visualBlocks.push(currentGroup);
          currentGroup = null;
        }
        continue;
      }

      const key = getSegKey(seg);
      if (!currentGroup || currentGroup.key !== key) {
        if (currentGroup) visualBlocks.push(currentGroup);
        currentGroup = { key, startIdx: i, endIdx: i + 1, data: seg };
      } else {
        currentGroup.endIdx = i + 1;
      }
    }
    if (currentGroup) visualBlocks.push(currentGroup);

    const statusStyles: Record<BlockStatus, { card: string; ring: string; label: string }> = {
      green: {
        card: "bg-status-open-container text-on-status-open-container",
        ring: "ring-1 ring-inset ring-status-open",
        label: "Open",
      },
      orange: {
        card: "bg-status-negotiable-container text-on-status-negotiable-container",
        ring: "ring-1 ring-inset ring-status-negotiable",
        label: "Flex",
      },
      red: {
        card: "bg-status-busy-container text-on-status-busy-container",
        ring: "ring-1 ring-inset ring-status-busy",
        label: "Busy",
      },
    };

    return (
      <div
        className="day-column flex-1 border-r border-outline-variant last:border-r-0 relative touch-none select-none"
        key={dateIso}
        data-date={dateIso}
        onPointerDown={(e) => handlePointerDown(e, dateIso)}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        style={{
          height: "1440px",
          backgroundSize: "100% 60px",
          backgroundImage: "linear-gradient(to bottom, var(--outline-variant) 1px, transparent 1px)",
          cursor: canEdit ? "crosshair" : "default",
        }}
      >
        {visualBlocks.map((vb, i) => {
          const top = vb.startIdx * SNAP_PIXELS;
          const height = (vb.endIdx - vb.startIdx) * SNAP_PIXELS;
          const activeColors = (["green", "orange", "red"] as BlockStatus[]).filter(
            (c) => vb.data[c].names.size > 0
          );

          return (
            <div
              key={i}
              style={{
                position: "absolute",
                top: `${top}px`,
                height: `${height}px`,
                left: "2px",
                right: "2px",
                display: "flex",
                gap: "2px",
                zIndex: 2,
              }}
            >
              {activeColors.map((col) => {
                const isLocal = vb.data[col].isLocal;
                const bData = vb.data[col];
                const isClickable = Boolean(canEdit && isLocal && bData.localId);
                const styles = statusStyles[col];

                return (
                  <div
                    key={col}
                    className={`event-piece flex-1 rounded-sm px-1.5 py-1 overflow-hidden transition-opacity ${
                      styles.card
                    } ${isLocal ? styles.ring : ""} ${
                      isClickable
                        ? "pointer-events-auto cursor-pointer hover:opacity-90"
                        : "pointer-events-none"
                    }`}
                    onClick={(e) => {
                      if (isClickable && bData.localId) {
                        e.stopPropagation();
                        const original = allBlocks.find((b) => b.id === bData.localId);
                        let editStartMins = vb.startIdx * SNAP_MINS;
                        let editEndMins = vb.endIdx * SNAP_MINS;

                        if (original) {
                          const origStartMs = new Date(original.start_time).getTime();
                          const origEndMs = new Date(original.end_time).getTime();
                          editStartMins = Math.floor(
                            (Math.max(origStartMs, dayStartMs) - dayStartMs) / 60000
                          );
                          editEndMins = Math.ceil(
                            (Math.min(origEndMs, dayEndMs) - dayStartMs) / 60000
                          );
                        }

                        initModalEdit({
                          id: bData.localId,
                          date: dateIso,
                          startMins: editStartMins,
                          endMins: editEndMins,
                          color: col,
                          note: original?.custom_note ?? bData.localNote ?? "",
                        });
                      }
                    }}
                    title={bData.localNote || ""}
                  >
                    <div className="font-mono text-mono-sm font-semibold leading-tight truncate">
                      {bData.names.size} {styles.label}
                    </div>
                    <div className="font-body text-[11px] leading-tight opacity-85 truncate">
                      {Array.from(bData.names).join(", ")}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}

        {/* Finalised Agenda Overlay */}
        {agendaDate === dateIso && agendaStart && agendaEnd && (
          <div
            style={{
              position: "absolute",
              left: "2px",
              right: "2px",
              top: `${(() => {
                const [h, m] = agendaStart.split(":").map(Number);
                return (h * 60 + (m || 0)) * (PIXELS_PER_HOUR / 60);
              })()}px`,
              height: `${(() => {
                const [sh, sm] = agendaStart.split(":").map(Number);
                const [eh, em] = agendaEnd.split(":").map(Number);
                return Math.max(
                  24,
                  (eh * 60 + (em || 0) - (sh * 60 + (sm || 0))) * (PIXELS_PER_HOUR / 60)
                );
              })()}px`,
              zIndex: 10,
            }}
            className="pointer-events-none rounded border-2 border-dashed border-primary bg-primary/10 flex items-center justify-center"
          >
            <span className="px-gutter-sm py-gutter-xs rounded-sm bg-primary text-on-primary font-mono text-mono-sm">
              FINAL AGENDA WINDOW
            </span>
          </div>
        )}
      </div>
    );
  };

  const localOnlyBlocks = useMemo(
    () =>
      allBlocks
        .filter((b) => b.is_local)
        .map((b) => ({
          id: b.id,
          start_time: b.start_time,
          end_time: b.end_time,
          status_color: b.status_color,
        })),
    [allBlocks]
  );

  if (loading) {
    return <CalendarContentSkeleton />;
  }

  const todayIso = formatObjToIsoDate(new Date());
  const defaultModalDate = days.some((d) => formatObjToIsoDate(d) === todayIso)
    ? todayIso
    : formatObjToIsoDate(days[0]);
  const defaultStartHour = Math.min(22, new Date().getHours() + 1);

  const dateSpanLabel =
    days.length > 0
      ? `${days[0].toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${days[
          days.length - 1
        ].toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`
      : "";

  const topDayIso = optimalWindows[0]?.dateIso;
  const isSplitActive = showGoogleSplit;

  const controlBarNode = (
    <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-md flex flex-wrap items-center justify-between gap-gutter-md">
      <div className="flex items-center gap-gutter-sm">
        <span className="font-label text-label-sm text-on-surface-variant">MODE:</span>
        {isHost && onPermissionModeChange ? (
          <div
            role="tablist"
            aria-label="Permission modes"
            className="inline-flex items-center p-gutter-xs rounded bg-surface-container border border-outline-variant gap-gutter-xs"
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
                  className={`btn-press px-gutter-md py-gutter-xs rounded-sm font-label text-label-sm ${
                    selected
                      ? "bg-surface-lowest text-on-surface border border-outline-variant"
                      : "text-on-surface-variant hover:text-on-surface"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="px-gutter-sm py-gutter-xs rounded-sm bg-surface-container border border-outline-variant font-mono text-mono-sm text-on-surface uppercase">
            {canEdit ? "CONTRIBUTOR" : "VIEW-ONLY"}
          </span>
        )}
      </div>

      {canEdit ? (
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <span className="font-label text-label-sm text-on-surface-variant">BRUSH:</span>
          <div className="inline-flex items-center gap-gutter-xs">
            {(
              [
                [
                  "green",
                  "Open",
                  "bg-status-open",
                  "bg-status-open-container text-on-status-open-container border-status-open",
                ],
                [
                  "orange",
                  "Negotiable",
                  "bg-status-negotiable",
                  "bg-status-negotiable-container text-on-status-negotiable-container border-status-negotiable",
                ],
                [
                  "red",
                  "Busy",
                  "bg-status-busy",
                  "bg-status-busy-container text-on-status-busy-container border-status-busy",
                ],
              ] as [BlockStatus, string, string, string][]
            ).map(([status, label, dotCls, activeCls]) => {
              const active = activeBrush === status;
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => setActiveBrush(status)}
                  className={`btn-press inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm border font-label text-label-sm ${
                    active
                      ? activeCls
                      : "bg-surface-container text-on-surface-variant border-transparent hover:border-outline-variant"
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${dotCls}`} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-status-negotiable-container text-on-status-negotiable-container font-mono text-mono-sm">
          <Lock size={12} aria-hidden="true" />
          <span>VIEW-ONLY MODE</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-gutter-xs">
        {canEdit && (
          <button
            type="button"
            onClick={() =>
              initModalNew(
                defaultModalDate,
                defaultStartHour * 60,
                (defaultStartHour + 1) * 60
              )
            }
            className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low"
          >
            <Plus size={14} aria-hidden="true" />
            <span>Add Block</span>
          </button>
        )}

        <button
          type="button"
          aria-pressed={showGoogleSplit}
          onClick={toggleGoogleSplitView}
          className={`btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded border font-label text-label-lg ${
            showGoogleSplit
              ? "bg-secondary-container text-on-secondary-container border-primary"
              : "bg-surface-lowest text-on-surface border-outline-variant hover:bg-surface-low"
          }`}
          title="Toggle side-by-side Google, Apple iCloud, or .ics calendar reference"
        >
          <Columns2 size={14} aria-hidden="true" />
          <span>Calendar View</span>
        </button>

        {canEdit && (
          <button
            type="button"
            onClick={() => setAppleModalOpen(true)}
            className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low"
            title="Import Apple iCloud, webcal:// URL, or .ics file"
          >
            <Calendar size={14} aria-hidden="true" />
            <span>Apple / .ics</span>
          </button>
        )}

        {canEdit && (
          <button
            type="button"
            disabled={isSyncingGoogle}
            onClick={handleSyncGoogleCalendarClick}
            className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
          >
            {isSyncingGoogle ? (
              <RefreshCw size={14} className="animate-spin" aria-hidden="true" />
            ) : (
              <Calendar size={14} aria-hidden="true" />
            )}
            <span>{isSyncingGoogle ? "Syncing..." : "Sync Google"}</span>
          </button>
        )}
      </div>
    </div>
  );

  const emptyHintNode =
    allBlocks.length === 0 && !dismissedEmptyHint ? (
      <div className="animate-terminal-enter bg-surface-lowest border border-outline-variant rounded-md px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-md">
        <div className="flex items-center gap-gutter-sm">
          <div className="w-8 h-8 rounded bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0">
            <Info size={16} aria-hidden="true" />
          </div>
          <div>
            <span className="font-title text-title-sm text-on-surface block">
              No availability painted yet
            </span>
            <span className="font-body text-body-sm text-on-surface-variant">
              {canEdit
                ? "Drag vertically on any day column to mark Open, Negotiable, or Busy windows—or click Sync Google."
                : "Participants have not added availability blocks to this grid yet."}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDismissedEmptyHint(true)}
          aria-label="Dismiss hint"
          className="w-7 h-7 rounded border border-outline-variant text-on-surface-variant flex items-center justify-center hover:bg-surface-low shrink-0"
        >
          <X size={13} />
        </button>
      </div>
    ) : null;

  const gridMinWidthCls = isSplitActive ? "min-w-[520px]" : "min-w-[680px]";

  const communalGridNode = (
    <div className="bg-surface-lowest border border-outline-variant rounded-md overflow-hidden">
      <div className="px-gutter-lg py-gutter-md border-b border-outline-variant flex flex-wrap items-center justify-between gap-gutter-sm bg-surface-low">
        <div className="flex items-center gap-gutter-sm">
          <h2 className="font-headline text-headline-md text-on-surface">
            GroupSync Calendar
          </h2>
          {isSplitActive && (
            <span className="inline-flex items-center px-gutter-sm py-0.5 rounded-sm bg-status-open-container text-on-status-open-container font-mono text-mono-sm shrink-0">
              SHARED
            </span>
          )}
          <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums uppercase">
            {dateSpanLabel}
          </span>
        </div>

        <div className="flex items-center gap-gutter-sm">
          {isSaving ? (
            <span className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-on-surface-variant">
              <RefreshCw size={12} className="animate-spin" />
              SAVING...
            </span>
          ) : (
            <span className="hidden sm:inline font-body text-body-sm text-on-surface-variant">
              {canEdit ? "Drag slots to paint or click a block to edit" : "Read-only schedule"}
            </span>
          )}

          <div className="flex items-center gap-gutter-xs">
            <button
              type="button"
              disabled={currentWeekOffset === 0}
              onClick={() => setCurrentWeekOffset((prev) => Math.max(0, prev - 1))}
              aria-label="Previous week"
              className="btn-press w-7 h-7 rounded border border-outline-variant bg-surface-lowest flex items-center justify-center text-on-surface hover:bg-surface-container disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronLeft size={15} />
            </button>
            <button
              type="button"
              disabled={!hasNextWeek}
              onClick={() => setCurrentWeekOffset((prev) => prev + 1)}
              aria-label="Next week"
              className="btn-press w-7 h-7 rounded border border-outline-variant bg-surface-lowest flex items-center justify-center text-on-surface hover:bg-surface-container disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Matrix Container */}
      <div
        className="h-[540px] overflow-y-auto overflow-x-auto relative"
        ref={gridRef}
        onScroll={handleCommunalScroll}
      >
        <div
          className={`flex sticky top-0 z-10 bg-surface-low border-b border-outline-variant ${gridMinWidthCls}`}
        >
          <div className="w-[64px] min-w-[64px] p-gutter-sm border-r border-outline-variant sticky left-0 bg-surface-low z-20 flex items-center justify-center">
            <span className="font-mono text-mono-sm text-on-surface-variant">
              {utcOffsetLabel}
            </span>
          </div>

          <div className="flex flex-1">
            {days.map((d) => {
              const dIso = formatObjToIsoDate(d);
              const isToday = d.toDateString() === new Date().toDateString();
              const isTopDay = topDayIso === dIso && allBlocks.length > 0;
              return (
                <div
                  key={dIso}
                  className={`flex-1 p-gutter-sm border-r border-outline-variant last:border-r-0 text-center ${
                    isTopDay ? "bg-status-open-container" : ""
                  }`}
                >
                  <div
                    className={`font-label text-label-sm uppercase ${
                      isTopDay ? "text-on-status-open-container" : "text-on-surface-variant"
                    }`}
                  >
                    {["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][d.getDay()]}
                    {isTopDay ? " · TOP" : isToday ? " · NOW" : ""}
                  </div>
                  <div
                    className={`font-mono text-mono-md tabular-nums ${
                      isTopDay ? "text-on-status-open-container" : "text-on-surface"
                    }`}
                  >
                    {String(d.getDate()).padStart(2, "0")}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className={`flex ${gridMinWidthCls}`}>
          <div className="w-[64px] min-w-[64px] border-r border-outline-variant sticky left-0 bg-surface-lowest z-10">
            {hours.map((h) => (
              <div
                key={h}
                className="h-[60px] pr-gutter-sm pt-1 text-right font-mono text-mono-sm text-on-surface-variant tabular-nums border-b border-outline-variant"
              >
                {`${String(h).padStart(2, "0")}:00`}
              </div>
            ))}
          </div>

          <div className="flex flex-1 relative">
            {days.map((d) => renderDayColumn(formatObjToIsoDate(d)))}
          </div>
        </div>
      </div>
    </div>
  );

  const bestTimeSectionNode = (
    <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
      <div className="flex items-center justify-between gap-gutter-sm">
        <div>
          <span className="font-label text-label-sm text-on-surface-variant">
            BEST TIME SUMMARY
          </span>
          <h2 className="font-headline text-headline-md text-on-surface">
            Optimal Date
          </h2>
        </div>
        <div className="flex items-center gap-gutter-xs">
          {(agendaDate || optimalWindows[0]?.dateIso || startDate) && (
            <button
              type="button"
              onClick={() => {
                const targetDate =
                  agendaDate || optimalWindows[0]?.dateIso || startDate || todayIso;
                const startT =
                  agendaDate && agendaStart
                    ? agendaStart
                    : optimalWindows[0]
                    ? `${String(optimalWindows[0].hour).padStart(2, "0")}:00:00`
                    : null;
                const endT =
                  agendaDate && agendaEnd
                    ? agendaEnd
                    : optimalWindows[0]
                    ? `${String(Math.min(23, optimalWindows[0].hour + 1)).padStart(2, "0")}:00:00`
                    : null;
                const ics = buildIcsEvent({
                  uid: `${eventId}-${targetDate}`,
                  title: eventTitle || "GroupSync Session",
                  description: `GroupSync planning session (${targetDate})`,
                  startDate: targetDate,
                  startTime: startT,
                  endTime: endT,
                  url: typeof window !== "undefined" ? window.location.href : undefined,
                });
                const slug = (eventTitle || "groupsync-event")
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/^-|-$/g, "");
                downloadIcsFile(`${slug || "groupsync-event"}.ics`, ics);
              }}
              title="Download .ics file to add to Apple, Google, or Outlook Calendar"
              className="btn-press inline-flex items-center gap-1 px-gutter-sm py-gutter-xs rounded border border-outline-variant bg-surface-lowest font-label text-label-sm text-on-surface hover:bg-surface-low"
            >
              <Download size={12} aria-hidden="true" />
              <span>Export .ics</span>
            </button>
          )}
          <span className="inline-flex items-center justify-center px-gutter-sm py-gutter-xs rounded-sm bg-secondary-container text-on-secondary-container font-mono text-mono-sm tabular-nums">
            TOP 3
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-gutter-sm">
        {optimalWindows.map((win, idx) => (
          <button
            key={`${win.dateIso}-${win.hour}`}
            type="button"
            onClick={() => {
              if (gridRef.current) {
                gridRef.current.scrollTo({
                  top: Math.max(0, (win.hour - 1) * PIXELS_PER_HOUR),
                  behavior: "smooth",
                });
              }
            }}
            className={`btn-press text-left rounded-md p-gutter-md flex flex-col gap-gutter-xs border ${
              idx === 0
                ? "bg-surface-low border-status-open"
                : "bg-surface-lowest border-outline-variant hover:bg-surface-low"
            }`}
          >
            <div className="flex items-center justify-between gap-gutter-sm">
              <span className="font-title text-title-sm text-on-surface">
                #{idx + 1} · {win.dayLabel} · {formatHour12(win.hour)}
              </span>
              <span
                className={`font-mono text-mono-sm px-gutter-sm py-gutter-xs rounded-sm tabular-nums ${
                  idx === 0
                    ? "bg-status-open text-on-status-open"
                    : win.matchPct >= 75
                    ? "bg-status-open-container text-on-status-open-container"
                    : "bg-status-negotiable-container text-on-status-negotiable-container"
                }`}
              >
                {win.matchPct}% MATCH
              </span>
            </div>
            <p className="font-body text-body-sm text-on-surface-variant">
              {win.openCount}/{Math.max(1, roster.length)} Open
              {win.negCount > 0 ? ` · ${win.negCount} Negotiable` : ""}
              {win.busyCount > 0 ? ` · ${win.busyCount} Busy` : ""}
            </p>
          </button>
        ))}
      </div>
    </section>
  );

  const rosterSectionNode = (
    <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
      <div className="flex items-center justify-between gap-gutter-sm">
        <div>
          <span className="font-label text-label-sm text-on-surface-variant">
            PARTICIPANT ROSTER
          </span>
          <h2 className="font-headline text-headline-md text-on-surface">
            {roster.length} {roster.length === 1 ? "Contributor" : "Contributors"}
          </h2>
        </div>
        <span
          role="status"
          className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-on-status-open-container bg-status-open-container px-gutter-sm py-gutter-xs rounded-sm"
        >
          <span className="w-2 h-2 rounded-full bg-status-open" />
          LIVE
        </span>
      </div>

      {roster.length === 0 ? (
        <div className="rounded border border-dashed border-outline-variant p-gutter-md text-center font-body text-body-sm text-on-surface-variant">
          Share your invite link to add participants to the roster.
        </div>
      ) : (
        <ul className="divide-y divide-outline-variant">
          {roster.map((member) => {
            const isRoomHost = Boolean(hostId && member.user_id === hostId);
            const hasBlocks = participantsWithBlocks.has(member.id);
            const isMe = member.id === participantId;

            return (
              <li
                key={member.id}
                className="py-gutter-sm flex items-center justify-between gap-gutter-sm"
              >
                <div className="flex items-center gap-gutter-sm min-w-0">
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center font-mono text-mono-sm shrink-0 ${
                      isRoomHost
                        ? "bg-primary text-on-primary"
                        : member.is_guest
                        ? "bg-status-negotiable-container text-on-status-negotiable-container"
                        : "bg-secondary-container text-on-secondary-container"
                    }`}
                  >
                    {getInitials(member.display_name)}
                  </div>
                  <div className="min-w-0">
                    <div className="font-title text-title-sm text-on-surface truncate">
                      {member.display_name}
                      {isRoomHost ? " (Host)" : isMe ? " (You)" : ""}
                    </div>
                    <div className="font-body text-body-sm text-on-surface-variant">
                      {hasBlocks ? "Availability submitted" : "Awaiting blocks"}
                    </div>
                  </div>
                </div>

                <span
                  className={`font-mono text-mono-sm px-gutter-sm py-gutter-xs rounded-sm shrink-0 ${
                    hasBlocks
                      ? "text-on-status-open-container bg-status-open-container"
                      : member.is_guest
                      ? "text-on-status-negotiable-container bg-status-negotiable-container"
                      : "text-on-surface-variant bg-surface-container"
                  }`}
                >
                  {hasBlocks ? "READY" : member.is_guest ? "GUEST" : "PENDING"}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  return (
    <div>
      {isSplitActive ? (
        <div className="flex flex-col gap-gutter-lg">
          {controlBarNode}
          {emptyHintNode}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-gutter-lg items-start">
            {communalGridNode}
            <GoogleCalendarSideView
              activeSource={sideSource}
              onSourceChange={setSideSource}
              days={days}
              utcOffsetLabel={utcOffsetLabel}
              dateSpanLabel={dateSpanLabel}
              hours={hours}
              calendars={
                sideSource === "google"
                  ? gcalCalendars
                  : sideSource === "icloud"
                  ? icloudCalendars
                  : []
              }
              selectedCalendarIds={
                sideSource === "google"
                  ? selectedCalendarIds
                  : sideSource === "icloud"
                  ? selectedIcloudIds
                  : []
              }
              onToggleCalendar={
                sideSource === "icloud" ? handleToggleIcloudCalendar : handleToggleCalendar
              }
              onSelectAllCalendars={
                sideSource === "icloud"
                  ? handleSelectAllIcloudCalendars
                  : handleSelectAllCalendars
              }
              onSelectPrimaryOnly={
                sideSource === "icloud"
                  ? handleSelectPrimaryIcloudOnly
                  : handleSelectPrimaryOnly
              }
              events={
                sideSource === "google"
                  ? gcalViewEvents
                  : sideSource === "icloud"
                  ? filteredIcloudEvents
                  : displayedIcsEvents
              }
              loading={
                sideSource === "google"
                  ? gcalViewLoading
                  : sideSource === "icloud"
                  ? icloudLoading
                  : icsLoading
              }
              needsReconnect={
                sideSource === "google" && (!isGoogleLinked || gcalViewNeedsReconnect)
              }
              errorMessage={
                sideSource === "google"
                  ? gcalViewError
                  : sideSource === "icloud"
                  ? icloudError
                  : icsError
              }
              canEdit={canEdit}
              localBlocks={localOnlyBlocks}
              scrollRef={gcalGridRef}
              onScroll={handleGcalScroll}
              onRefresh={handleRefreshSideView}
              onReconnect={triggerGoogleOAuth}
              reconnectLoading={gcalLinkLoading}
              onClose={toggleGoogleSplitView}
              onQuickMark={handleQuickMarkGoogleEvent}
              canSyncBusyBlocks={canEdit}
              onSyncVisibleBusy={handleSyncVisibleSideBusy}
              syncingBusy={syncingSideBusy}
              icloudConnected={Boolean(icloudCreds)}
              icloudConnecting={icloudLoading}
              icloudEmailLabel={icloudCreds?.appleId}
              onConnectIcloud={handleConnectIcloud}
              onDisconnectIcloud={handleDisconnectIcloud}
              icsConnected={Boolean(icsSourceType)}
              icsLoading={icsLoading}
              icsSourceLabel={icsCalendarName}
              icsFeedUrl={icsFeedUrl || undefined}
              onLoadIcsUrl={handleLoadIcsUrl}
              onLoadIcsFile={handleLoadIcsFile}
              onClearIcs={handleClearIcs}
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-lg items-start">
            {bestTimeSectionNode}
            {rosterSectionNode}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
          {/* Left Primary Column: Control Bar + Communal Liquidity Grid (8 cols) */}
          <section className="lg:col-span-8 flex flex-col gap-gutter-md">
            {controlBarNode}
            {emptyHintNode}
            {communalGridNode}
          </section>

          {/* Right Intelligence Rail */}
          <aside className="lg:col-span-4 flex flex-col gap-gutter-lg">
            {bestTimeSectionNode}
            {rosterSectionNode}
          </aside>
        </div>
      )}

      {/* Apple Calendar / .ics Import Modal */}
      <AppleCalendarModal
        open={appleModalOpen}
        onClose={() => setAppleModalOpen(false)}
        rangeStartIso={weekRangeIso.startIso}
        rangeEndIso={weekRangeIso.endIso}
        timeZone={browserTimeZone}
        onImportBlocks={importBusyBlocksFromItems}
        onOpenIcsInSideView={(payload) => {
          setIcsSourceType(payload.sourceType);
          setIcsRawText(payload.rawText || null);
          setIcsFeedUrl(payload.feedUrl || null);
          setIcsCalendarName(payload.calendarName);
          setIcsEvents(payload.events);
          setIcsError(null);
          setSideSource("ics");
          setShowGoogleSplit(true);
          if (typeof window !== "undefined") {
            window.localStorage.setItem(GCAL_SPLIT_PREF_KEY, "true");
          }
        }}
        onOpenIcloudInSideView={(payload) => {
          setIcloudCreds({ appleId: payload.appleId, appPassword: payload.appPassword });
          setIcloudCalendars(payload.calendars);
          setSelectedIcloudIds(payload.selectedIds);
          setIcloudEvents(payload.events);
          setIcloudError(null);
          setSideSource("icloud");
          setShowGoogleSplit(true);
          if (typeof window !== "undefined") {
            window.localStorage.setItem(GCAL_SPLIT_PREF_KEY, "true");
          }
        }}
      />

      {/* Block Editor Modal */}
      {isModalOpen && canEdit && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-gutter-lg animate-backdrop-enter"
          onClick={(e) => {
            if (e.target === e.currentTarget) handleCloseModal();
          }}
        >
          <div className="animate-dialog-enter bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg w-full max-w-md shadow-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between pb-gutter-sm border-b border-outline-variant">
              <div className="flex items-center gap-gutter-xs">
                <Clock size={16} className="text-primary" aria-hidden="true" />
                <h3 className="font-headline text-headline-md text-on-surface">
                  {editingBlockId ? "Adjust Availability Block" : "Paint Availability Block"}
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCloseModal}
                className="w-8 h-8 rounded border border-outline-variant text-on-surface-variant flex items-center justify-center hover:bg-surface-low"
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </header>

            {modalError && (
              <div
                role="alert"
                className="rounded border border-status-busy bg-status-busy-container text-on-status-busy-container px-gutter-md py-gutter-xs font-body text-body-sm flex items-start gap-gutter-xs"
              >
                <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{modalError}</span>
              </div>
            )}

            <div className="grid grid-cols-3 gap-gutter-xs">
              {(
                [
                  ["green", "Open", "bg-status-open text-on-status-open border-status-open"],
                  [
                    "orange",
                    "Negotiable",
                    "bg-status-negotiable text-on-status-negotiable border-status-negotiable",
                  ],
                  ["red", "Busy", "bg-status-busy text-on-status-busy border-status-busy"],
                ] as [BlockStatus, string, string][]
              ).map(([col, label, activeCls]) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => setModalColor(col)}
                  className={`btn-press py-gutter-xs px-gutter-sm rounded border font-label text-label-lg ${
                    modalColor === col
                      ? activeCls
                      : "bg-surface-low text-on-surface-variant border-outline-variant hover:text-on-surface"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <div className="flex flex-col gap-gutter-xs">
                <label className="font-label text-label-sm text-on-surface-variant">START</label>
                <input
                  type="time"
                  step="60"
                  value={modalStart}
                  onChange={(e) => setModalStart(e.target.value)}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-xs font-mono text-mono-md text-on-surface"
                />
              </div>
              <div className="flex flex-col gap-gutter-xs">
                <label className="font-label text-label-sm text-on-surface-variant">END</label>
                <input
                  type="time"
                  step="60"
                  value={modalEnd}
                  onChange={(e) => setModalEnd(e.target.value)}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-xs font-mono text-mono-md text-on-surface"
                />
              </div>
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <label className="font-label text-label-sm text-on-surface-variant">
                CUSTOM NOTE (OPT-IN)
              </label>
              <input
                type="text"
                placeholder="e.g. Can join after 6:15 PM"
                value={modalNote}
                onChange={(e) => setModalNote(e.target.value)}
                className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-xs font-body text-body-md text-on-surface"
              />
            </div>

            <footer className="flex items-center justify-between pt-gutter-xs">
              {editingBlockId ? (
                <button
                  type="button"
                  onClick={handleDeleteLocal}
                  className="font-label text-label-lg text-status-busy hover:underline"
                >
                  Delete Block
                </button>
              ) : (
                <div />
              )}
              <div className="flex items-center gap-gutter-xs">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="btn-press px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleApplyModal}
                  className="btn-press px-gutter-lg py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
                >
                  Save Block
                </button>
              </div>
            </footer>
          </div>
        </div>
      )}

      {/* Google Calendar Privacy Modal */}
      {syncPrivacyPromptOpen && canEdit && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-gutter-lg animate-backdrop-enter"
          onClick={() => setSyncPrivacyPromptOpen(false)}
        >
          <div
            className="animate-dialog-enter bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg w-full max-w-md shadow-lg flex flex-col gap-gutter-md"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <span className="font-label text-label-sm text-on-surface-variant">
                PRIVACY BY DEFAULT
              </span>
              <h2 className="font-headline text-headline-md text-on-surface">
                Calendar Sync Privacy
              </h2>
            </div>

            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              Choose whether to include Google Calendar event titles on the shared grid:
              <br />
              • <strong>Keep Anonymous (Recommended):</strong> Imports intervals as generic
              &ldquo;Busy&rdquo; blocks.
              <br />
              • <strong>Include Titles:</strong> Shares event titles as custom notes.
            </p>

            <footer className="flex items-center justify-end gap-gutter-xs pt-gutter-xs">
              <button
                type="button"
                onClick={() => performGcalSync(false)}
                className="btn-press px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
              >
                Keep Anonymous
              </button>
              <button
                type="button"
                onClick={() => performGcalSync(true)}
                className="btn-press px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low"
              >
                Include Titles
              </button>
            </footer>
          </div>
        </div>
      )}

      {/* Confirm Google Account Link Dialog */}
      <ConfirmDialog
        open={gcalLinkPromptOpen}
        kicker="GOOGLE CALENDAR OAUTH"
        title="Connect Your Google Account"
        description="GroupSync needs read-only access to your Google Calendar busy intervals. You will be redirected to Google to authorize access."
        confirmLabel="Continue to Google"
        loading={gcalLinkLoading}
        onConfirm={triggerGoogleOAuth}
        onCancel={() => setGcalLinkPromptOpen(false)}
      />

      {/* Google Calendar Sync Interrupted Modal (Stitch error_states_desktop pattern) */}
      {gcalErrorModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-gutter-lg animate-backdrop-enter"
          onClick={() => setGcalErrorModal(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="gcal-err-title"
            className="animate-dialog-enter bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg w-full max-w-md shadow-lg flex flex-col gap-gutter-md"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="flex items-start justify-between gap-gutter-sm pb-gutter-sm border-b border-outline-variant">
              <div className="flex items-center gap-gutter-sm">
                <div className="w-9 h-9 rounded bg-status-busy-container text-on-status-busy-container flex items-center justify-center shrink-0">
                  <CloudOff size={18} aria-hidden="true" />
                </div>
                <div>
                  <span className="font-mono text-mono-sm text-on-status-busy-container">
                    {gcalErrorModal.code}
                  </span>
                  <h3 id="gcal-err-title" className="font-headline text-headline-md text-on-surface">
                    Google Calendar Sync Interrupted
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGcalErrorModal(null)}
                aria-label="Dismiss modal"
                className="w-8 h-8 rounded border border-outline-variant text-on-surface-variant flex items-center justify-center hover:bg-surface-low"
              >
                <X size={15} />
              </button>
            </header>

            <p className="font-body text-body-md text-on-surface-variant text-pretty">
              {gcalErrorModal.message}
            </p>

            <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex items-center justify-between gap-gutter-sm">
              <span className="font-mono text-mono-sm text-on-surface-variant">
                SCOPE: calendar.readonly
              </span>
              <span className="font-mono text-mono-sm text-on-surface">MANUAL EDITING ACTIVE</span>
            </div>

            <footer className="flex items-center justify-end gap-gutter-xs pt-gutter-xs">
              <button
                type="button"
                onClick={() => setGcalErrorModal(null)}
                className="btn-press px-gutter-md py-gutter-xs rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low"
              >
                Continue Manually
              </button>
              <button
                type="button"
                disabled={gcalLinkLoading}
                onClick={() => {
                  setGcalErrorModal(null);
                  triggerGoogleOAuth();
                }}
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>Reconnect Google</span>
              </button>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}
