"use client";

import {
  useEffect,
  useState,
  useMemo,
  useRef,
  useCallback,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/utils/supabase";
import { formatAppError } from "@/utils/errorMessages";
import { useToast } from "@/components/ToastProvider";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { CalendarContentSkeleton } from "@/components/TerminalSkeletons";
import {
  GoogleCalendarSideView,
  type CalendarSideSource,
  type GoogleCalendarItem,
  type GoogleCalendarMeta,
} from "@/components/GoogleCalendarSideView";
import { AppleCalendarModal } from "@/components/AppleCalendarModal";
import { MobileCalendarMenu } from "@/components/MobileCalendarMenu";
import {
  SlotDetailsDrawer,
  type InspectedSlot,
  type SlotMemberEntry,
} from "@/components/SlotDetailsDrawer";
import { buildIcsEvent, downloadIcsFile, parseIcsEvents } from "@/utils/icsCalendar";
import {
  CURATED_TIMEZONES,
  buildAutoFillAvailableIntervals,
  formatHourFull,
  formatHourLabel,
  formatSubmittedTimestamp,
  formatTimeRange,
  getConsensusSlotBackground,
  getCurrentHourInTimeZone,
  getMemberColor,
  getTimeZoneOffsetLabel,
  getTodayIsoInTimeZone,
  getZonedDayBoundsMs,
  zonedDateTimeToUtcIso,
  type TimeFormat,
} from "@/utils/calendarTime";
import type { AvailabilityStatus, BlockStatus, PermissionLevel } from "@/types/groupsync";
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
  CheckCircle2,
  Ban,
  Globe,
  Pencil,
  Users,
  LayoutGrid,
  Star,
  Check,
  RotateCcw,
  Undo2,
} from "lucide-react";

const PIXELS_PER_HOUR = 60;
const PIXELS_PER_MIN = PIXELS_PER_HOUR / 60;
const SNAP_MINS = 15;
const SNAP_PIXELS = SNAP_MINS * PIXELS_PER_MIN;
const AUTO_SCROLL_EDGE_PX = 56;
const AUTO_SCROLL_MIN_PX_PER_SEC = 140;
const AUTO_SCROLL_MAX_PX_PER_SEC = 680;
const AUTO_SCROLL_OUTSIDE_BOOST_PX_PER_SEC = 220;
const AUTO_SCROLL_OUTSIDE_RANGE_PX = 80;
const DRAG_ACTIVATION_PX = 4;
const TOUCH_HOLD_MS = 240;
const TOUCH_SLOP_PX = 10;
const AUTO_AVAILABLE_NOTE = "Auto-filled Available";
const MOBILE_VISIBLE_DAYS = 3;
const MOBILE_MEDIA_QUERY = "(max-width: 767px)";

const subscribeMobileMedia = (onStoreChange: () => void) => {
  if (typeof window === "undefined") return () => {};
  const mql = window.matchMedia(MOBILE_MEDIA_QUERY);
  mql.addEventListener("change", onStoreChange);
  return () => mql.removeEventListener("change", onStoreChange);
};

const getIsMobileSnapshot = () =>
  typeof window !== "undefined" ? window.matchMedia(MOBILE_MEDIA_QUERY).matches : false;

const getIsMobileServerSnapshot = () => false;

const readRoomHeaderHeightPx = () => {
  if (typeof window === "undefined") return 0;
  const raw = window.getComputedStyle(document.documentElement).getPropertyValue("--room-header-h");
  const parsed = parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const emptySubscribe = () => () => {};
const GCAL_SPLIT_PREF_KEY = "groupsync_gcal_split_view";
const GCAL_SELECTED_CALS_KEY = "groupsync_gcal_selected_calendars";
const TIME_FORMAT_PREF_KEY = "groupsync_time_format";

type CalendarUndoEntry = {
  label: string;
  localBlocks: RawBlock[];
};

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
  availability_status: AvailabilityStatus;
  availability_submitted_at: string | null;
  color: string;
};

type SlotTier = "all_free" | "partial" | "busy" | "empty";

type ConsensusSlotData = {
  tier: SlotTier;
  available: SlotMemberEntry[];
  maybe: SlotMemberEntry[];
  busy: SlotMemberEntry[];
  unset: SlotMemberEntry[];
  localBlock: RawBlock | null;
};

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

  // View vs Edit separation & UI controls
  const [viewLayout, setViewLayout] = useState<"consensus" | "compare">("consensus");
  const [isEditMode, setIsEditMode] = useState(true);
  const [isSubmittingAvailability, setIsSubmittingAvailability] = useState(false);
  const [isUnsubmitting, setIsUnsubmitting] = useState(false);
  const [liveEditingIds, setLiveEditingIds] = useState<Set<string>>(() => new Set());
  const [submitBanner, setSubmitBanner] = useState<string | null>(null);
  const [localSubmittedAt, setLocalSubmittedAt] = useState<string | null>(null);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[] | null>(null);
  const [inspectedSlot, setInspectedSlot] = useState<InspectedSlot | null>(null);
  const [selectedSlotKey, setSelectedSlotKey] = useState<string | null>(null);
  const [customTimeZone, setCustomTimeZone] = useState<string | null>(null);
  const [timeFormat, setTimeFormat] = useState<TimeFormat>("24h");
  const timeFormatRef = useRef<TimeFormat>("24h");
  const [undoStack, setUndoStack] = useState<CalendarUndoEntry[]>([]);
  const [isUndoing, setIsUndoing] = useState(false);

  const submittedPrefKey = `groupsync_submitted_${eventId}_${participantId}`;
  const hasInitializedModeRef = useRef(false);
  const hasSubmittedColumnRef = useRef(true);
  const prevRemoteSubmittedRef = useRef<boolean | null>(null);
  const fetchSeqRef = useRef(0);
  const activeMutationsRef = useRef(0);
  const presenceChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const isEditingRef = useRef(false);
  const effectiveCanEdit = canEdit && isEditMode;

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

  const isMobile = useSyncExternalStore(
    subscribeMobileMedia,
    getIsMobileSnapshot,
    getIsMobileServerSnapshot
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.dataset.mobileCalendarDock = "true";
    return () => {
      delete document.body.dataset.mobileCalendarDock;
    };
  }, []);

  const [mobilePageIdx, setMobilePageIdx] = useState(0);
  const pendingMobilePageEndRef = useRef(false);

  const mobilePageStarts = useMemo(() => {
    if (days.length <= MOBILE_VISIBLE_DAYS) return [0];
    const starts: number[] = [];
    const lastStart = days.length - MOBILE_VISIBLE_DAYS;
    for (let s = 0; s < lastStart; s += MOBILE_VISIBLE_DAYS) {
      starts.push(s);
    }
    starts.push(lastStart);
    return starts;
  }, [days.length]);

  useEffect(() => {
    if (pendingMobilePageEndRef.current) {
      pendingMobilePageEndRef.current = false;
      setMobilePageIdx(Math.max(0, mobilePageStarts.length - 1));
    } else {
      setMobilePageIdx((prev) => Math.min(prev, Math.max(0, mobilePageStarts.length - 1)));
    }
  }, [currentWeekOffset, mobilePageStarts.length]);

  const safeMobilePageIdx = Math.min(mobilePageIdx, Math.max(0, mobilePageStarts.length - 1));
  const visibleDays = useMemo(() => {
    if (!isMobile || days.length <= MOBILE_VISIBLE_DAYS) return days;
    const start = mobilePageStarts[safeMobilePageIdx] ?? 0;
    return days.slice(start, start + MOBILE_VISIBLE_DAYS);
  }, [isMobile, days, mobilePageStarts, safeMobilePageIdx]);

  const canMobilePrevDay = safeMobilePageIdx > 0 || currentWeekOffset > 0;
  const canMobileNextDay = safeMobilePageIdx < mobilePageStarts.length - 1 || hasNextWeek;

  const handleMobilePrevDays = useCallback(() => {
    if (safeMobilePageIdx > 0) {
      setMobilePageIdx(safeMobilePageIdx - 1);
    } else if (currentWeekOffset > 0) {
      pendingMobilePageEndRef.current = true;
      setCurrentWeekOffset((prev) => Math.max(0, prev - 1));
    }
  }, [safeMobilePageIdx, currentWeekOffset]);

  const handleMobileNextDays = useCallback(() => {
    if (safeMobilePageIdx < mobilePageStarts.length - 1) {
      setMobilePageIdx(safeMobilePageIdx + 1);
    } else if (hasNextWeek) {
      setMobilePageIdx(0);
      setCurrentWeekOffset((prev) => prev + 1);
    }
  }, [safeMobilePageIdx, mobilePageStarts.length, hasNextWeek]);

  const canPrevCalendarPage = isMobile ? canMobilePrevDay : currentWeekOffset > 0;
  const canNextCalendarPage = isMobile ? canMobileNextDay : hasNextWeek;

  const handlePrevCalendarPage = useCallback(() => {
    if (isMobile) {
      handleMobilePrevDays();
    } else {
      setCurrentWeekOffset((prev) => Math.max(0, prev - 1));
    }
  }, [isMobile, handleMobilePrevDays]);

  const handleNextCalendarPage = useCallback(() => {
    if (isMobile) {
      handleMobileNextDays();
    } else if (hasNextWeek) {
      setCurrentWeekOffset((prev) => prev + 1);
    }
  }, [isMobile, handleMobileNextDays, hasNextWeek]);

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
  const gridBodyRef = useRef<HTMLDivElement>(null);
  const gridHeaderRef = useRef<HTMLDivElement>(null);
  const gcalGridRef = useRef<HTMLDivElement>(null);

  const isGridVerticallyScrollable = useCallback(() => {
    const grid = gridRef.current;
    return Boolean(grid && grid.scrollHeight > grid.clientHeight + 1);
  }, []);
  const syncingScrollSource = useRef<"communal" | "gcal" | null>(null);
  const scrollResetTimerRef = useRef<number | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const ghostLabelRef = useRef<HTMLSpanElement | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);
  const autoScrollLastTimeRef = useRef<number | null>(null);
  const autoScrollRemainderRef = useRef<number>(0);
  const dragState = useRef<{
    isDragging: boolean;
    startY: number;
    currentY: number;
    date: string;
    startClientY: number;
    lastClientY: number;
    lastMoveDir: -1 | 0 | 1;
    hasDragged: boolean;
    activeCol: HTMLDivElement | null;
    pointerId: number | null;
  }>({
    isDragging: false,
    startY: 0,
    currentY: 0,
    date: "",
    startClientY: 0,
    lastClientY: 0,
    lastMoveDir: 0,
    hasDragged: false,
    activeCol: null,
    pointerId: null,
  });
  const canEditRef = useRef(canEdit);
  const initModalNewRef = useRef<(dateStr: string, startMins: number, endMins: number) => void>(
    () => {}
  );
  const touchState = useRef<{
    phase: "idle" | "pending" | "dragging" | "scrolling";
    touchId: number | null;
    startClientX: number;
    startClientY: number;
    startY: number;
    date: string;
    col: HTMLDivElement | null;
    holdTimer: number | null;
  }>({
    phase: "idle",
    touchId: null,
    startClientX: 0,
    startClientY: 0,
    startY: 0,
    date: "",
    col: null,
    holdTimer: null,
  });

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
    if (!loading && gridRef.current && isGridVerticallyScrollable()) {
      gridRef.current.scrollTop = 8 * PIXELS_PER_HOUR;
    }
  }, [loading, isGridVerticallyScrollable]);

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
  const displayTimeZone = customTimeZone || browserTimeZone;
  const utcOffsetLabel = useMemo(
    () => getTimeZoneOffsetLabel(displayTimeZone),
    [displayTimeZone]
  );
  const timeZoneOptions = useMemo(() => {
    const exists = CURATED_TIMEZONES.some((tz) => tz.value === browserTimeZone);
    if (exists) return CURATED_TIMEZONES;
    return [
      { value: browserTimeZone, label: `Local (${browserTimeZone.replace(/_/g, " ")})` },
      ...CURATED_TIMEZONES,
    ];
  }, [browserTimeZone]);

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

  const updateDragSelection = useCallback((col: HTMLDivElement, clientY: number) => {
    if (!ghostRef.current) return;

    const rect = col.getBoundingClientRect();
    const dropY = Math.max(0, Math.min(1440, clientY - rect.top));

    dragState.current.currentY = Math.max(
      0,
      Math.min(1440, Math.round(dropY / SNAP_PIXELS) * SNAP_PIXELS)
    );

    const top = Math.min(dragState.current.startY, dragState.current.currentY);
    const height = Math.abs(dragState.current.currentY - dragState.current.startY);

    ghostRef.current.style.top = `${top}px`;
    ghostRef.current.style.height = `${height}px`;
    const rangeText = formatTimeRange(top, top + height, timeFormatRef.current);
    if (ghostLabelRef.current) {
      ghostLabelRef.current.textContent = rangeText;
    } else {
      ghostRef.current.textContent = rangeText;
    }
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) {
      window.cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
    autoScrollLastTimeRef.current = null;
    autoScrollRemainderRef.current = 0;
  }, []);

  const computeAutoScrollVelocity = useCallback(
    (clientY: number, lastMoveDir: -1 | 0 | 1): number => {
      const grid = gridRef.current;
      if (!grid) return 0;

      const headerHeight = gridHeaderRef.current?.offsetHeight ?? 0;

      if (!isGridVerticallyScrollable()) {
        const roomHeaderHeight = readRoomHeaderHeightPx();
        const visibleTop = Math.max(roomHeaderHeight + headerHeight, 0);
        const visibleBottom = window.innerHeight;
        if (visibleBottom <= visibleTop) return 0;

        const maxScrollY = Math.max(
          0,
          document.documentElement.scrollHeight - window.innerHeight
        );
        const effectiveEdge = Math.min(AUTO_SCROLL_EDGE_PX, (visibleBottom - visibleTop) * 0.25);

        if (
          clientY > visibleBottom - effectiveEdge &&
          (lastMoveDir >= 0 || clientY >= visibleBottom)
        ) {
          if (window.scrollY >= maxScrollY - 0.5) return 0;
          const depth = Math.min(
            1,
            (clientY - (visibleBottom - effectiveEdge)) / Math.max(1, effectiveEdge)
          );
          const edgeSpeed =
            AUTO_SCROLL_MIN_PX_PER_SEC +
            (AUTO_SCROLL_MAX_PX_PER_SEC - AUTO_SCROLL_MIN_PX_PER_SEC) * depth * depth;
          const outsidePx = Math.max(0, clientY - visibleBottom);
          const outsideBoost =
            Math.min(1, outsidePx / AUTO_SCROLL_OUTSIDE_RANGE_PX) *
            AUTO_SCROLL_OUTSIDE_BOOST_PX_PER_SEC;
          return edgeSpeed + outsideBoost;
        }

        if (clientY < visibleTop + effectiveEdge && (lastMoveDir <= 0 || clientY <= visibleTop)) {
          if (window.scrollY <= 0.5) return 0;
          const depth = Math.min(
            1,
            (visibleTop + effectiveEdge - clientY) / Math.max(1, effectiveEdge)
          );
          const edgeSpeed =
            AUTO_SCROLL_MIN_PX_PER_SEC +
            (AUTO_SCROLL_MAX_PX_PER_SEC - AUTO_SCROLL_MIN_PX_PER_SEC) * depth * depth;
          const outsidePx = Math.max(0, visibleTop - clientY);
          const outsideBoost =
            Math.min(1, outsidePx / AUTO_SCROLL_OUTSIDE_RANGE_PX) *
            AUTO_SCROLL_OUTSIDE_BOOST_PX_PER_SEC;
          return -(edgeSpeed + outsideBoost);
        }

        return 0;
      }

      const gridRect = grid.getBoundingClientRect();
      const visibleTop = Math.max(gridRect.top + headerHeight, 0);
      const visibleBottom = Math.min(gridRect.top + grid.clientHeight, window.innerHeight);

      if (visibleBottom <= visibleTop) return 0;

      const effectiveEdge = Math.min(AUTO_SCROLL_EDGE_PX, (visibleBottom - visibleTop) * 0.25);

      if (
        clientY > visibleBottom - effectiveEdge &&
        (lastMoveDir >= 0 || clientY >= visibleBottom)
      ) {
        if (grid.scrollTop >= grid.scrollHeight - grid.clientHeight - 0.5) return 0;
        const depth = Math.min(
          1,
          (clientY - (visibleBottom - effectiveEdge)) / Math.max(1, effectiveEdge)
        );
        const edgeSpeed =
          AUTO_SCROLL_MIN_PX_PER_SEC +
          (AUTO_SCROLL_MAX_PX_PER_SEC - AUTO_SCROLL_MIN_PX_PER_SEC) * depth * depth;
        const outsidePx = Math.max(0, clientY - visibleBottom);
        const outsideBoost =
          Math.min(1, outsidePx / AUTO_SCROLL_OUTSIDE_RANGE_PX) *
          AUTO_SCROLL_OUTSIDE_BOOST_PX_PER_SEC;
        return edgeSpeed + outsideBoost;
      }

      if (clientY < visibleTop + effectiveEdge && (lastMoveDir <= 0 || clientY <= visibleTop)) {
        if (grid.scrollTop <= 0.5) return 0;
        const depth = Math.min(
          1,
          (visibleTop + effectiveEdge - clientY) / Math.max(1, effectiveEdge)
        );
        const edgeSpeed =
          AUTO_SCROLL_MIN_PX_PER_SEC +
          (AUTO_SCROLL_MAX_PX_PER_SEC - AUTO_SCROLL_MIN_PX_PER_SEC) * depth * depth;
        const outsidePx = Math.max(0, visibleTop - clientY);
        const outsideBoost =
          Math.min(1, outsidePx / AUTO_SCROLL_OUTSIDE_RANGE_PX) *
          AUTO_SCROLL_OUTSIDE_BOOST_PX_PER_SEC;
        return -(edgeSpeed + outsideBoost);
      }

      return 0;
    },
    [isGridVerticallyScrollable]
  );

  const ensureAutoScrollLoop = useCallback(() => {
    if (autoScrollRafRef.current !== null) return;

    const step = (now: number) => {
      const state = dragState.current;
      const grid = gridRef.current;

      if (!state.isDragging || !state.hasDragged || !state.activeCol || !grid) {
        stopAutoScroll();
        return;
      }

      const velocity = computeAutoScrollVelocity(state.lastClientY, state.lastMoveDir);
      if (velocity === 0) {
        stopAutoScroll();
        return;
      }

      const lastTime = autoScrollLastTimeRef.current;
      const dtSeconds =
        lastTime === null ? 0 : Math.min(0.064, Math.max(0, (now - lastTime) / 1000));
      autoScrollLastTimeRef.current = now;

      if (dtSeconds > 0) {
        if (
          autoScrollRemainderRef.current !== 0 &&
          Math.sign(autoScrollRemainderRef.current) !== Math.sign(velocity)
        ) {
          autoScrollRemainderRef.current = 0;
        }
        const rawDelta = velocity * dtSeconds + autoScrollRemainderRef.current;
        const wholePx = rawDelta >= 0 ? Math.floor(rawDelta) : Math.ceil(rawDelta);
        autoScrollRemainderRef.current = rawDelta - wholePx;

        if (wholePx !== 0) {
          if (isGridVerticallyScrollable()) {
            const prevScrollTop = grid.scrollTop;
            grid.scrollTop = prevScrollTop + wholePx;
            if (grid.scrollTop !== prevScrollTop) {
              updateDragSelection(state.activeCol, state.lastClientY);
            }
          } else {
            const prevScrollY = window.scrollY;
            window.scrollBy(0, wholePx);
            if (window.scrollY !== prevScrollY) {
              updateDragSelection(state.activeCol, state.lastClientY);
            }
          }
        }
      }

      autoScrollRafRef.current = window.requestAnimationFrame(step);
    };

    autoScrollLastTimeRef.current = null;
    autoScrollRemainderRef.current = 0;
    autoScrollRafRef.current = window.requestAnimationFrame(step);
  }, [computeAutoScrollVelocity, isGridVerticallyScrollable, stopAutoScroll, updateDragSelection]);

  const ensureGhostElement = useCallback(
    (col: HTMLDivElement, startY: number) => {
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

        const labelEl = document.createElement("span");
        labelEl.style.position = "sticky";
        labelEl.style.display = "inline-block";
        labelEl.style.lineHeight = "1.2";
        labelEl.style.whiteSpace = "nowrap";
        ghostRef.current.appendChild(labelEl);
        ghostLabelRef.current = labelEl;
      }

      ghostRef.current.style.boxShadow = "";
      if (ghostLabelRef.current) {
        const stickyOffset = isGridVerticallyScrollable()
          ? gridHeaderRef.current?.offsetHeight ?? 0
          : readRoomHeaderHeightPx() + (gridHeaderRef.current?.offsetHeight ?? 0);
        ghostLabelRef.current.style.top = `${stickyOffset + 4}px`;
        ghostLabelRef.current.textContent = "";
      }
      ghostRef.current.style.display = "block";
      ghostRef.current.style.top = `${startY}px`;
      ghostRef.current.style.height = "0px";
      col.appendChild(ghostRef.current);
    },
    [isGridVerticallyScrollable]
  );

  useEffect(() => {
    return () => {
      stopAutoScroll();
    };
  }, [stopAutoScroll]);

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;

    const clearHoldTimer = () => {
      if (touchState.current.holdTimer !== null) {
        window.clearTimeout(touchState.current.holdTimer);
        touchState.current.holdTimer = null;
      }
    };

    const resetTouchState = () => {
      clearHoldTimer();
      touchState.current.phase = "idle";
      touchState.current.touchId = null;
      touchState.current.col = null;
      touchState.current.date = "";
    };

    const cancelTouchDrag = () => {
      const wasDragging = touchState.current.phase === "dragging";
      resetTouchState();
      if (wasDragging) {
        stopAutoScroll();
        dragState.current.isDragging = false;
        dragState.current.activeCol = null;
        dragState.current.pointerId = null;
        dragState.current.hasDragged = false;
        dragState.current.lastMoveDir = 0;
        if (ghostRef.current) {
          ghostRef.current.style.boxShadow = "";
          ghostRef.current.style.display = "none";
        }
      }
    };

    const findTouchById = (list: TouchList, id: number): Touch | null => {
      for (let i = 0; i < list.length; i++) {
        if (list[i].identifier === id) return list[i];
      }
      return null;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (!canEditRef.current) return;
      if (e.touches.length !== 1) {
        cancelTouchDrag();
        return;
      }

      const target = e.target as HTMLElement | null;
      if (!target || target.closest(".event-piece")) return;

      const col = target.closest(".day-column") as HTMLDivElement | null;
      const dateStr = col?.dataset.date;
      if (!col || !dateStr) return;

      const touch = e.touches[0];
      const rect = col.getBoundingClientRect();
      const dropY = Math.max(0, Math.min(1440, touch.clientY - rect.top));
      const startY = Math.floor(dropY / SNAP_PIXELS) * SNAP_PIXELS;

      clearHoldTimer();
      touchState.current = {
        phase: "pending",
        touchId: touch.identifier,
        startClientX: touch.clientX,
        startClientY: touch.clientY,
        startY,
        date: dateStr,
        col,
        holdTimer: window.setTimeout(() => {
          const ts = touchState.current;
          if (ts.phase !== "pending" || !ts.col) return;
          ts.phase = "dragging";
          ts.holdTimer = null;

          const initialEndY = Math.min(1440, ts.startY + SNAP_PIXELS * 2);
          dragState.current = {
            isDragging: true,
            startY: ts.startY,
            currentY: initialEndY,
            date: ts.date,
            startClientY: ts.startClientY,
            lastClientY: ts.startClientY,
            lastMoveDir: 0,
            hasDragged: true,
            activeCol: ts.col,
            pointerId: null,
          };

          ensureGhostElement(ts.col, ts.startY);
          if (ghostRef.current) {
            ghostRef.current.style.boxShadow = "0 0 0 2px var(--primary)";
            ghostRef.current.style.height = `${initialEndY - ts.startY}px`;
          }
          const rangeText = formatTimeRange(ts.startY, initialEndY, timeFormatRef.current);
          if (ghostLabelRef.current) {
            ghostLabelRef.current.textContent = rangeText;
          } else if (ghostRef.current) {
            ghostRef.current.textContent = rangeText;
          }

          try {
            navigator.vibrate?.(15);
          } catch {
            // Ignore vibration errors on unsupported browsers
          }
        }, TOUCH_HOLD_MS),
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const ts = touchState.current;
      if (ts.phase === "idle" || ts.phase === "scrolling") return;

      if (e.touches.length > 1) {
        cancelTouchDrag();
        return;
      }

      if (ts.touchId === null) return;
      const touch = findTouchById(e.touches, ts.touchId);
      if (!touch) return;

      if (ts.phase === "pending") {
        const dx = touch.clientX - ts.startClientX;
        const dy = touch.clientY - ts.startClientY;
        if (Math.hypot(dx, dy) > TOUCH_SLOP_PX) {
          clearHoldTimer();
          ts.phase = "scrolling";
        }
        return;
      }

      if (ts.phase === "dragging" && ts.col) {
        if (e.cancelable) e.preventDefault();
        const deltaY = touch.clientY - dragState.current.lastClientY;
        if (Math.abs(deltaY) >= 1) {
          dragState.current.lastMoveDir = deltaY > 0 ? 1 : -1;
        }
        dragState.current.lastClientY = touch.clientY;
        updateDragSelection(ts.col, touch.clientY);

        const velocity = computeAutoScrollVelocity(touch.clientY, dragState.current.lastMoveDir);
        if (velocity !== 0) {
          ensureAutoScrollLoop();
        } else {
          stopAutoScroll();
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      const ts = touchState.current;
      if (ts.phase === "idle") return;
      if (ts.touchId !== null && !findTouchById(e.changedTouches, ts.touchId)) return;

      clearHoldTimer();

      if (ts.phase === "scrolling") {
        resetTouchState();
        return;
      }

      if (ts.phase === "pending" && ts.col) {
        if (e.cancelable) e.preventDefault();
        const top = ts.startY;
        const height = Math.min(PIXELS_PER_HOUR, 1440 - top);
        const dateStr = ts.date;
        ensureGhostElement(ts.col, top);
        if (ghostRef.current) {
          ghostRef.current.style.height = `${height}px`;
        }
        const rangeText = formatTimeRange(top, top + height, timeFormatRef.current);
        if (ghostLabelRef.current) {
          ghostLabelRef.current.textContent = rangeText;
        } else if (ghostRef.current) {
          ghostRef.current.textContent = rangeText;
        }
        resetTouchState();
        initModalNewRef.current(dateStr, top, top + height);
        return;
      }

      if (ts.phase === "dragging") {
        if (e.cancelable) e.preventDefault();
        stopAutoScroll();
        dragState.current.isDragging = false;
        dragState.current.activeCol = null;
        dragState.current.pointerId = null;

        const top = Math.min(dragState.current.startY, dragState.current.currentY);
        let height = Math.abs(dragState.current.currentY - dragState.current.startY);
        if (height === 0) {
          height = Math.min(PIXELS_PER_HOUR, 1440 - top);
          if (ghostRef.current) ghostRef.current.style.height = `${height}px`;
        }
        if (ghostRef.current) {
          ghostRef.current.style.boxShadow = "";
        }
        const rangeText = formatTimeRange(top, top + height, timeFormatRef.current);
        if (ghostLabelRef.current) {
          ghostLabelRef.current.textContent = rangeText;
        } else if (ghostRef.current) {
          ghostRef.current.textContent = rangeText;
        }

        const dateStr = dragState.current.date;
        resetTouchState();
        initModalNewRef.current(dateStr, top, top + height);
      }
    };

    const onTouchCancel = () => {
      cancelTouchDrag();
    };

    const onContextMenu = (e: Event) => {
      if (touchState.current.phase === "pending" || touchState.current.phase === "dragging") {
        e.preventDefault();
      }
    };

    grid.addEventListener("touchstart", onTouchStart, { passive: true });
    grid.addEventListener("touchmove", onTouchMove, { passive: false });
    grid.addEventListener("touchend", onTouchEnd);
    grid.addEventListener("touchcancel", onTouchCancel);
    grid.addEventListener("contextmenu", onContextMenu);

    return () => {
      cancelTouchDrag();
      grid.removeEventListener("touchstart", onTouchStart);
      grid.removeEventListener("touchmove", onTouchMove);
      grid.removeEventListener("touchend", onTouchEnd);
      grid.removeEventListener("touchcancel", onTouchCancel);
      grid.removeEventListener("contextmenu", onContextMenu);
    };
  }, [
    loading,
    showGoogleSplit,
    computeAutoScrollVelocity,
    ensureAutoScrollLoop,
    ensureGhostElement,
    stopAutoScroll,
    updateDragSelection,
  ]);

  useEffect(() => {
    const handleWindowScroll = () => {
      if (dragState.current.isDragging && dragState.current.activeCol) {
        updateDragSelection(dragState.current.activeCol, dragState.current.lastClientY);
      }
    };
    window.addEventListener("scroll", handleWindowScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleWindowScroll);
  }, [updateDragSelection]);

  const handleCommunalScroll = useCallback(() => {
    if (dragState.current.isDragging && dragState.current.activeCol) {
      updateDragSelection(dragState.current.activeCol, dragState.current.lastClientY);
    }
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
  }, [showGoogleSplit, updateDragSelection]);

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

  const fetchCalendarData = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++fetchSeqRef.current;
    try {
      const { data: evData } = await supabase
        .from("events")
        .select("agenda_date, agenda_start_time, agenda_end_time")
        .eq("id", eventId)
        .maybeSingle();

      if (seq !== fetchSeqRef.current) return;

      if (evData) {
        setAgendaDate(evData.agenda_date);
        setAgendaStart(evData.agenda_start_time || "");
        setAgendaEnd(evData.agenda_end_time || "");
      }

      type RosterQueryRow = {
        id: string;
        user_id: string | null;
        guest_name: string | null;
        availability_status?: string | null;
        availability_submitted_at?: string | null;
        users: { display_name?: string } | { display_name?: string }[] | null;
      };

      const loadRosterWithoutSubmitted = async (): Promise<RosterQueryRow[] | null> => {
        const fallbackRes = await supabase
          .from("participants")
          .select("id, user_id, guest_name, users(display_name)")
          .eq("event_id", eventId)
          .order("joined_at", { ascending: true });
        return fallbackRes.data as RosterQueryRow[] | null;
      };

      let rosterData: RosterQueryRow[] | null = null;
      if (hasSubmittedColumnRef.current) {
        const res = await supabase
          .from("participants")
          .select(
            "id, user_id, guest_name, availability_status, availability_submitted_at, users(display_name)"
          )
          .eq("event_id", eventId)
          .order("joined_at", { ascending: true });
        if (
          res.error &&
          (res.error.code === "42703" ||
            (res.error.message || "").toLowerCase().includes("availability_submitted_at") ||
            (res.error.message || "").toLowerCase().includes("availability_status"))
        ) {
          hasSubmittedColumnRef.current = false;
          rosterData = await loadRosterWithoutSubmitted();
        } else {
          rosterData = res.data as RosterQueryRow[] | null;
        }
      } else {
        rosterData = await loadRosterWithoutSubmitted();
      }

      if (seq !== fetchSeqRef.current) return;

      const dbTracksSubmission = hasSubmittedColumnRef.current;
      let savedLocalSub: string | null = null;
      if (!dbTracksSubmission && typeof window !== "undefined") {
        savedLocalSub = window.localStorage.getItem(submittedPrefKey);
      }

      let myName = "You";
      if (rosterData) {
        const mappedRoster: RosterMember[] = rosterData.map((r, idx) => {
          const u = r.users;
          const uName = Array.isArray(u) ? u[0]?.display_name : u?.display_name;
          const name = uName || r.guest_name || "Participant";
          if (r.id === participantId) myName = name;
          const submittedAt = dbTracksSubmission
            ? r.availability_submitted_at ?? null
            : r.availability_submitted_at ??
              (r.id === participantId ? savedLocalSub : null) ??
              null;
          const rawStatus = r.availability_status;
          const availabilityStatus: AvailabilityStatus =
            rawStatus === "submitted" || rawStatus === "editing" || rawStatus === "not_submitted"
              ? rawStatus
              : submittedAt
              ? "submitted"
              : "not_submitted";
          return {
            id: r.id,
            user_id: r.user_id,
            display_name: name,
            is_guest: Boolean(r.guest_name),
            availability_status: availabilityStatus,
            availability_submitted_at: submittedAt,
            color: getMemberColor(idx),
          };
        });
        setRoster(mappedRoster);
        setLocalUserName(`${myName} (You)`);
        const myRow = mappedRoster.find((m) => m.id === participantId);
        const myIsSubmitted = dbTracksSubmission
          ? Boolean(myRow?.availability_status === "submitted" || myRow?.availability_submitted_at)
          : Boolean(savedLocalSub);
        const mySubmittedAt = myIsSubmitted
          ? myRow?.availability_submitted_at ?? (dbTracksSubmission ? null : savedLocalSub)
          : null;
        setLocalSubmittedAt(mySubmittedAt);

        if (dbTracksSubmission && typeof window !== "undefined") {
          if (myIsSubmitted && mySubmittedAt) {
            window.localStorage.setItem(submittedPrefKey, mySubmittedAt);
          } else {
            window.localStorage.removeItem(submittedPrefKey);
          }
        }

        const nextEditMode = Boolean(canEdit && !myIsSubmitted);
        if (!hasInitializedModeRef.current) {
          hasInitializedModeRef.current = true;
          prevRemoteSubmittedRef.current = myIsSubmitted;
          setIsEditMode(nextEditMode);
        } else if (
          dbTracksSubmission &&
          activeMutationsRef.current === 0 &&
          prevRemoteSubmittedRef.current !== myIsSubmitted
        ) {
          prevRemoteSubmittedRef.current = myIsSubmitted;
          setIsEditMode(nextEditMode);
          if (!nextEditMode) {
            setIsModalOpen(false);
          } else {
            setInspectedSlot(null);
            setSelectedSlotKey(null);
            setSubmitBanner(null);
          }
        }
      } else if (!hasInitializedModeRef.current) {
        hasInitializedModeRef.current = true;
        prevRemoteSubmittedRef.current = Boolean(savedLocalSub);
        setIsEditMode(Boolean(canEdit && !savedLocalSub));
      }

      const { data: blocks, error: blocksErr } = await supabase
        .from("calendar_blocks")
        .select("*, participants(guest_name, users(display_name))")
        .eq("event_id", eventId);

      if (seq !== fetchSeqRef.current) return;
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
      if (opts?.silent) {
        console.warn("[CommunalCalendar] background refresh failed:", err);
      } else {
        toast({
          variant: "error",
          code: "CALENDAR_LOAD_ERROR",
          title: "Could not refresh calendar",
          description: formatAppError(err),
        });
      }
    } finally {
      setLoading(false);
    }
  }, [eventId, participantId, toast, canEdit, submittedPrefKey]);

  const { scheduleRefresh } = useRealtimeRefresh(
    (opts) => fetchCalendarData(opts),
    {
      debounceMs: 220,
      shouldDefer: () =>
        activeMutationsRef.current > 0 ||
        dragState.current.isDragging ||
        touchState.current.phase !== "idle",
    }
  );

  useEffect(() => {
    hasInitializedModeRef.current = false;
    prevRemoteSubmittedRef.current = null;
  }, [eventId, participantId]);

  useEffect(() => {
    void Promise.resolve().then(() => fetchCalendarData());

    let hasSubscribedOnce = false;
    const channel = supabase
      .channel(`calendar-sync-${eventId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "calendar_blocks", filter: `event_id=eq.${eventId}` },
        () => {
          scheduleRefresh();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "participants", filter: `event_id=eq.${eventId}` },
        () => {
          scheduleRefresh();
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "events", filter: `id=eq.${eventId}` },
        () => {
          scheduleRefresh();
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          if (hasSubscribedOnce) {
            scheduleRefresh();
          }
          hasSubscribedOnce = true;
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [eventId, fetchCalendarData, scheduleRefresh, participantName]);

  // Live Presence channel to show who is currently editing availability
  useEffect(() => {
    isEditingRef.current = effectiveCanEdit;
    if (presenceChannelRef.current) {
      void presenceChannelRef.current.track({
        participant_id: participantId,
        is_editing: effectiveCanEdit,
      });
    }
  }, [effectiveCanEdit, participantId]);

  useEffect(() => {
    const presenceChannel = supabase.channel(`calendar-presence-${eventId}`, {
      config: { presence: { key: participantId } },
    });
    presenceChannelRef.current = presenceChannel;

    const syncPresenceState = () => {
      const state = presenceChannel.presenceState<{
        participant_id?: string;
        is_editing?: boolean;
      }>();
      const nextEditing = new Set<string>();
      for (const [key, presences] of Object.entries(state)) {
        if (Array.isArray(presences) && presences.some((p) => Boolean(p?.is_editing))) {
          nextEditing.add(key);
        }
      }
      setLiveEditingIds(nextEditing);
    };

    presenceChannel
      .on("presence", { event: "sync" }, syncPresenceState)
      .on("presence", { event: "join" }, syncPresenceState)
      .on("presence", { event: "leave" }, syncPresenceState)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void presenceChannel.track({
            participant_id: participantId,
            is_editing: isEditingRef.current,
          });
        }
      });

    return () => {
      presenceChannelRef.current = null;
      supabase.removeChannel(presenceChannel);
    };
  }, [eventId, participantId]);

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
      const { dayStartMs: dayBaseMs } = getZonedDayBoundsMs(dateIso, displayTimeZone);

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
  }, [days, allBlocks, roster, participantId, displayTimeZone]);

  const participantsWithBlocks = useMemo(
    () => new Set(allBlocks.map((b) => b.participant_id)),
    [allBlocks]
  );

  // --- Drag Interaction Engine ---
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, dateStr: string) => {
    if (e.pointerType === "touch") return;
    if (!effectiveCanEdit) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;

    if ((e.target as HTMLElement).closest(".event-piece")) {
      e.stopPropagation();
      return;
    }

    stopAutoScroll();

    const col = e.currentTarget;
    col.setPointerCapture(e.pointerId);

    const rect = col.getBoundingClientRect();
    const dropY = Math.max(0, Math.min(1440, e.clientY - rect.top));
    const startY = Math.floor(dropY / SNAP_PIXELS) * SNAP_PIXELS;

    dragState.current = {
      isDragging: true,
      startY,
      currentY: startY,
      date: dateStr,
      startClientY: e.clientY,
      lastClientY: e.clientY,
      lastMoveDir: 0,
      hasDragged: false,
      activeCol: col,
      pointerId: e.pointerId,
    };

    ensureGhostElement(col, startY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    if (!dragState.current.isDragging || !ghostRef.current) return;

    const deltaY = e.clientY - dragState.current.lastClientY;
    if (Math.abs(deltaY) >= 1) {
      dragState.current.lastMoveDir = deltaY > 0 ? 1 : -1;
    }
    dragState.current.lastClientY = e.clientY;
    if (
      !dragState.current.hasDragged &&
      Math.abs(e.clientY - dragState.current.startClientY) >= DRAG_ACTIVATION_PX
    ) {
      dragState.current.hasDragged = true;
    }

    updateDragSelection(e.currentTarget, e.clientY);

    if (dragState.current.hasDragged) {
      const velocity = computeAutoScrollVelocity(e.clientY, dragState.current.lastMoveDir);
      if (velocity !== 0) {
        ensureAutoScrollLoop();
      } else {
        stopAutoScroll();
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    if (!dragState.current.isDragging) return;
    stopAutoScroll();
    dragState.current.isDragging = false;
    dragState.current.activeCol = null;
    dragState.current.pointerId = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const top = Math.min(dragState.current.startY, dragState.current.currentY);
    let height = Math.abs(dragState.current.currentY - dragState.current.startY);

    if (height === 0) {
      height = Math.min(PIXELS_PER_HOUR, 1440 - top);
      if (ghostRef.current) ghostRef.current.style.height = `${height}px`;
    }

    if (ghostRef.current) {
      ghostRef.current.style.boxShadow = "";
    }
    const rangeText = formatTimeRange(top, top + height, timeFormatRef.current);
    if (ghostLabelRef.current) {
      ghostLabelRef.current.textContent = rangeText;
    } else if (ghostRef.current) {
      ghostRef.current.textContent = rangeText;
    }

    initModalNew(dragState.current.date, top, top + height);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    if (!dragState.current.isDragging) return;
    stopAutoScroll();
    dragState.current.isDragging = false;
    dragState.current.activeCol = null;
    dragState.current.pointerId = null;
    dragState.current.hasDragged = false;
    dragState.current.lastMoveDir = 0;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (ghostRef.current) {
      ghostRef.current.style.boxShadow = "";
      ghostRef.current.style.display = "none";
    }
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
    if (!effectiveCanEdit) return;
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

  useEffect(() => {
    canEditRef.current = effectiveCanEdit;
    initModalNewRef.current = initModalNew;
  });

  useEffect(() => {
    if (!effectiveCanEdit) {
      stopAutoScroll();
      dragState.current.isDragging = false;
      dragState.current.activeCol = null;
      if (ghostRef.current) {
        ghostRef.current.style.boxShadow = "";
        ghostRef.current.style.display = "none";
      }
    }
  }, [effectiveCanEdit, stopAutoScroll]);

  useEffect(() => {
    if (isModalOpen && editingBlockId && ghostRef.current) {
      ghostRef.current.style.display = "none";
    }
  }, [isModalOpen, editingBlockId]);

  const initModalEdit = useCallback(
    (bData: {
      id: string;
      date: string;
      startMins: number;
      endMins: number;
      color: BlockStatus;
      note: string;
    }) => {
      if (!effectiveCanEdit) return;

      setEditingBlockId(bData.id);
      setModalDate(bData.date);
      setModalStart(mToHM(bData.startMins));
      setModalEnd(mToHM(Math.min(1439, bData.endMins)));
      setModalColor(bData.color);
      setModalNote(bData.note || "");
      setModalError(null);
      setIsModalOpen(true);
    },
    [effectiveCanEdit]
  );

  const handleCloseModal = useCallback(() => {
    setIsModalOpen(false);
    setModalError(null);
    if (ghostRef.current) ghostRef.current.style.display = "none";
  }, []);

  useEffect(() => {
    if (!isModalOpen && !syncPrivacyPromptOpen && !gcalErrorModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (gcalErrorModal) {
        setGcalErrorModal(null);
      } else if (syncPrivacyPromptOpen) {
        setSyncPrivacyPromptOpen(false);
      } else if (isModalOpen) {
        handleCloseModal();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isModalOpen, syncPrivacyPromptOpen, gcalErrorModal, handleCloseModal]);

  const HMToIsoStr = (dateStr: string, mins: number) =>
    zonedDateTimeToUtcIso(dateStr, mins, displayTimeZone);

  const handleSaveDatabaseSync = async (blocksToSave: RawBlock[] = allBlocks): Promise<boolean> => {
    if (!canEdit) return false;
    activeMutationsRef.current += 1;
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
      return true;
    } catch (err) {
      toast({
        variant: "error",
        code: "SAVE_FAILED",
        title: "Could not save availability",
        description: formatAppError(err),
      });
      return false;
    } finally {
      activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
      setIsSaving(false);
    }
  };

  const handleSubmitAvailability = async () => {
    if (!canEdit || isSubmittingAvailability) return;
    activeMutationsRef.current += 1;
    setIsSubmittingAvailability(true);
    try {
      const localBlocks = allBlocks.filter((b) => b.is_local);
      const hasExplicitAvailableOrMaybe = localBlocks.some(
        (b) => b.status_color === "green" || b.status_color === "orange"
      );

      let blocksToSave = allBlocks;
      let didAutoFill = false;

      if (!hasExplicitAvailableOrMaybe) {
        const targetDateIsos: string[] = [];
        if (startDate && endDate) {
          const sParts = startDate.split("-").map(Number);
          const eParts = endDate.split("-").map(Number);
          const cursor = new Date(sParts[0], sParts[1] - 1, sParts[2], 0, 0, 0, 0);
          const maxD = new Date(eParts[0], eParts[1] - 1, eParts[2], 0, 0, 0, 0);
          while (cursor <= maxD && targetDateIsos.length < 60) {
            targetDateIsos.push(formatObjToIsoDate(cursor));
            cursor.setDate(cursor.getDate() + 1);
          }
        } else {
          for (const d of days) {
            targetDateIsos.push(formatObjToIsoDate(d));
          }
        }

        const autoIntervals = buildAutoFillAvailableIntervals(
          targetDateIsos,
          localBlocks,
          displayTimeZone
        );

        if (autoIntervals.length > 0) {
          const stamp = Date.now();
          const autoBlocks: RawBlock[] = autoIntervals.map((iv, idx) => ({
            id: `local-auto-${stamp}-${idx}`,
            participant_id: participantId,
            is_local: true,
            user_name: localUserName,
            status_color: "green",
            custom_note: AUTO_AVAILABLE_NOTE,
            start_time: iv.start_time,
            end_time: iv.end_time,
          }));
          blocksToSave = [...allBlocks, ...autoBlocks];
          didAutoFill = true;
          setAllBlocks(blocksToSave);
        }
      }

      const savedOk = await handleSaveDatabaseSync(blocksToSave);
      if (!savedOk) return;

      let submittedIso = new Date().toISOString();
      const statusRes = await supabase.rpc("set_participant_availability_status", {
        p_event_id: eventId,
        p_participant_id: participantId,
        p_status: "submitted",
      });

      const isMissingStatusRpc =
        statusRes.error?.code === "PGRST202" ||
        (statusRes.error?.message || "")
          .toLowerCase()
          .includes("set_participant_availability_status");

      if (
        !statusRes.error &&
        Array.isArray(statusRes.data) &&
        statusRes.data[0]?.availability_submitted_at
      ) {
        submittedIso = statusRes.data[0].availability_submitted_at as string;
      } else if (isMissingStatusRpc) {
        const legacyRes = await supabase.rpc("set_participant_availability_submitted", {
          p_event_id: eventId,
          p_participant_id: participantId,
          p_submitted: true,
        });
        if (
          !legacyRes.error &&
          Array.isArray(legacyRes.data) &&
          legacyRes.data[0]?.availability_submitted_at
        ) {
          submittedIso = legacyRes.data[0].availability_submitted_at as string;
        } else if (
          legacyRes.error &&
          (legacyRes.error.code === "PGRST202" ||
            (legacyRes.error.message || "")
              .toLowerCase()
              .includes("set_participant_availability_submitted"))
        ) {
          toast({
            variant: "warning",
            code: "MIGRATION_REQUIRED",
            title: "Local submit only — SQL migration needed",
            description:
              "Run supabase_calendar_submission_migration.sql in Supabase SQL Editor so Submitted status syncs across devices and to everyone in the roster.",
          });
        } else if (legacyRes.error) {
          toast({
            variant: "warning",
            code: "ROSTER_SYNC",
            title: "Availability saved",
            description: formatAppError(
              legacyRes.error,
              "Could not sync Submitted timestamp to the server roster."
            ),
          });
        }
      } else if (statusRes.error) {
        toast({
          variant: "warning",
          code: "ROSTER_SYNC",
          title: "Availability saved",
          description: formatAppError(
            statusRes.error,
            "Could not sync Submitted status to the server roster."
          ),
        });
      }

      prevRemoteSubmittedRef.current = true;
      setLocalSubmittedAt(submittedIso);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(submittedPrefKey, submittedIso);
      }
      setRoster((prev) =>
        prev.map((m) =>
          m.id === participantId
            ? {
                ...m,
                availability_status: "submitted",
                availability_submitted_at: submittedIso,
              }
            : m
        )
      );
      setIsEditMode(false);
      setInspectedSlot(null);
      setSelectedSlotKey(null);
      stopAutoScroll();
      if (ghostRef.current) {
        ghostRef.current.style.boxShadow = "";
        ghostRef.current.style.display = "none";
      }

      const confirmMsg = didAutoFill
        ? "Submitted — unfilled slots defaulted to Available."
        : "Availability submitted — switched to View Mode.";
      setSubmitBanner(confirmMsg);
      toast({
        variant: "success",
        code: didAutoFill ? "AUTO-FILLED" : "SUBMITTED",
        title: didAutoFill ? "Submitted with defaults" : "Availability submitted",
        description: didAutoFill
          ? "No Available or Maybe blocks were set, so unfilled slots defaulted to Available."
          : "Your status is now Submitted in the roster. Click any slot to inspect details.",
      });
    } finally {
      activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
      setIsSubmittingAvailability(false);
    }
  };

  const isAutoGeneratedAvailableBlock = (b: RawBlock) =>
    Boolean(b.is_local && b.status_color === "green" && b.custom_note === AUTO_AVAILABLE_NOTE);

  const handleUnsubmitAvailability = async () => {
    if (!canEdit || isUnsubmitting) return;
    activeMutationsRef.current += 1;
    setIsUnsubmitting(true);
    try {
      const hasAutoFilled = allBlocks.some(isAutoGeneratedAvailableBlock);
      if (hasAutoFilled) {
        const remainingBlocks = allBlocks.filter((b) => !isAutoGeneratedAvailableBlock(b));
        setAllBlocks(remainingBlocks);
        const savedOk = await handleSaveDatabaseSync(remainingBlocks);
        if (!savedOk) {
          return;
        }
      }

      const statusRes = await supabase.rpc("set_participant_availability_status", {
        p_event_id: eventId,
        p_participant_id: participantId,
        p_status: "editing",
      });

      const isMissingStatusRpc =
        statusRes.error?.code === "PGRST202" ||
        (statusRes.error?.message || "")
          .toLowerCase()
          .includes("set_participant_availability_status");

      if (isMissingStatusRpc) {
        const legacyRes = await supabase.rpc("set_participant_availability_submitted", {
          p_event_id: eventId,
          p_participant_id: participantId,
          p_submitted: false,
        });
        if (legacyRes.error) {
          toast({
            variant: "warning",
            code: "ROSTER_SYNC",
            title: "Could not sync unsubmit status",
            description: formatAppError(
              legacyRes.error,
              "Run supabase_calendar_submission_migration.sql in Supabase SQL Editor to sync status across devices."
            ),
          });
        }
      } else if (statusRes.error) {
        toast({
          variant: "warning",
          code: "ROSTER_SYNC",
          title: "Could not sync unsubmit status",
          description: formatAppError(
            statusRes.error,
            "Could not update your status to Editing on the server roster."
          ),
        });
      }

      prevRemoteSubmittedRef.current = false;
      setLocalSubmittedAt(null);
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(submittedPrefKey);
      }
      setRoster((prev) =>
        prev.map((m) =>
          m.id === participantId
            ? {
                ...m,
                availability_status: "editing",
                availability_submitted_at: null,
              }
            : m
        )
      );
      setInspectedSlot(null);
      setSelectedSlotKey(null);
      setSubmitBanner(null);
      setIsEditMode(true);
      toast({
        variant: "info",
        code: "UNSUBMITTED",
        title: "Unsubmitted — Edit Mode active",
        description: hasAutoFilled
          ? "Auto-filled Available slots were cleared. Your manual blocks were kept."
          : "You can now update your availability and submit again when finished.",
      });
    } finally {
      activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
      setIsUnsubmitting(false);
    }
  };

  const scrollToHour = useCallback(
    (hour: number) => {
      const offsetPx = Math.max(0, (hour - 1) * PIXELS_PER_HOUR);
      if (isGridVerticallyScrollable()) {
        gridRef.current?.scrollTo({
          top: offsetPx,
          behavior: "smooth",
        });
      } else if (gridBodyRef.current) {
        const bodyTopDoc = gridBodyRef.current.getBoundingClientRect().top + window.scrollY;
        const headerOffset =
          readRoomHeaderHeightPx() + (gridHeaderRef.current?.offsetHeight ?? 0);
        const targetY = Math.max(0, bodyTopDoc + offsetPx - headerOffset);
        window.scrollTo({
          top: targetY,
          behavior: "smooth",
        });
      }
    },
    [isGridVerticallyScrollable]
  );

  const jumpMobileToDateIso = useCallback(
    (dateIso: string) => {
      if (!isMobile || days.length <= MOBILE_VISIBLE_DAYS) return;
      const dayIdx = days.findIndex((d) => formatObjToIsoDate(d) === dateIso);
      if (dayIdx === -1) return;
      const pageIdx = mobilePageStarts.findIndex(
        (start) => dayIdx >= start && dayIdx < start + MOBILE_VISIBLE_DAYS
      );
      if (pageIdx !== -1) {
        setMobilePageIdx(pageIdx);
      }
    },
    [isMobile, days, mobilePageStarts]
  );

  const handleJumpToToday = () => {
    const todayInTz = getTodayIsoInTimeZone(displayTimeZone);
    if (startDate) {
      const sParts = startDate.split("-").map(Number);
      const tParts = todayInTz.split("-").map(Number);
      const startMs = Date.UTC(sParts[0], sParts[1] - 1, sParts[2]);
      const todayMs = Date.UTC(tParts[0], tParts[1] - 1, tParts[2]);
      const diffDays = Math.floor((todayMs - startMs) / 86400000);
      let targetOffset = Math.max(0, Math.floor(diffDays / 7));
      if (endDate) {
        const eParts = endDate.split("-").map(Number);
        const endMs = Date.UTC(eParts[0], eParts[1] - 1, eParts[2]);
        const totalDays = Math.max(0, Math.floor((endMs - startMs) / 86400000));
        const maxOffset = Math.floor(totalDays / 7);
        targetOffset = Math.min(maxOffset, targetOffset);
      }
      setCurrentWeekOffset(targetOffset);
    } else {
      setCurrentWeekOffset(0);
    }

    jumpMobileToDateIso(todayInTz);

    const currentHour = getCurrentHourInTimeZone(displayTimeZone);
    window.requestAnimationFrame(() => {
      scrollToHour(currentHour);
    });
  };

  const handleToggleMember = (memberId: string) => {
    setSelectedMemberIds((prev) => {
      const current = prev === null ? roster.map((r) => r.id) : prev;
      if (current.includes(memberId)) {
        return current.filter((id) => id !== memberId);
      }
      const next = [...current, memberId];
      return next.length === roster.length ? null : next;
    });
  };

  const handleSelectAllMembers = () => {
    setSelectedMemberIds(null);
  };

  const handleClearMembers = () => {
    setSelectedMemberIds([]);
  };

  useEffect(() => {
    timeFormatRef.current = timeFormat;
  }, [timeFormat]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem(TIME_FORMAT_PREF_KEY);
    if (saved === "12h" || saved === "24h") {
      void Promise.resolve().then(() => setTimeFormat(saved));
    }
  }, []);

  const setTimeFormatAndPersist = useCallback((next: TimeFormat) => {
    setTimeFormat(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(TIME_FORMAT_PREF_KEY, next);
    }
  }, []);

  const toggleTimeFormat = () => {
    setTimeFormat((prev) => {
      const next: TimeFormat = prev === "24h" ? "12h" : "24h";
      if (typeof window !== "undefined") {
        window.localStorage.setItem(TIME_FORMAT_PREF_KEY, next);
      }
      return next;
    });
  };

  const pushCalendarUndo = useCallback(
    (label: string, currentBlocks: RawBlock[] = allBlocks) => {
      const snapshot = currentBlocks.filter((b) => b.is_local).map((b) => ({ ...b }));
      setUndoStack((prev) => [...prev.slice(-24), { label, localBlocks: snapshot }]);
    },
    [allBlocks]
  );

  const handleUndoCalendar = useCallback(async () => {
    if (!effectiveCanEdit || isUndoing || isSaving || undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    activeMutationsRef.current += 1;
    setIsUndoing(true);
    setUndoStack((prev) => prev.slice(0, -1));
    try {
      const otherBlocks = allBlocks.filter((b) => !b.is_local);
      const restored = [...otherBlocks, ...last.localBlocks];
      setAllBlocks(restored);
      const savedOk = await handleSaveDatabaseSync(restored);
      if (!savedOk) {
        setUndoStack((prev) => [...prev, last]);
        return;
      }
      toast({
        variant: "info",
        code: "UNDONE",
        title: "Action undone",
        description: `Reverted: ${last.label}`,
      });
    } finally {
      activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
      setIsUndoing(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveCanEdit, isUndoing, isSaving, undoStack, allBlocks, toast]);

  useEffect(() => {
    if (
      !effectiveCanEdit ||
      undoStack.length === 0 ||
      isModalOpen ||
      appleModalOpen ||
      syncPrivacyPromptOpen ||
      Boolean(gcalErrorModal)
    ) {
      return;
    }
    const handleUndoKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== "z") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      void handleUndoCalendar();
    };
    window.addEventListener("keydown", handleUndoKey);
    return () => window.removeEventListener("keydown", handleUndoKey);
  }, [
    effectiveCanEdit,
    undoStack.length,
    isModalOpen,
    appleModalOpen,
    syncPrivacyPromptOpen,
    gcalErrorModal,
    handleUndoCalendar,
  ]);

  const handleApplyModal = () => {
    if (!effectiveCanEdit) return;
    setModalError(null);

    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(modalDate) ||
      Number.isNaN(new Date(`${modalDate}T00:00:00`).getTime())
    ) {
      setModalError("Please select a valid date.");
      return;
    }

    if ((startDate && modalDate < startDate) || (endDate && modalDate > endDate)) {
      if (startDate && endDate) {
        setModalError(`Please select a date within ${startDate} to ${endDate}.`);
      } else if (startDate) {
        setModalError(`Please select a date on or after ${startDate}.`);
      } else {
        setModalError(`Please select a date on or before ${endDate}.`);
      }
      return;
    }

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

    pushCalendarUndo(editingBlockId ? "Edit block" : "Add block", allBlocks);
    setAllBlocks(newBlocks);
    handleCloseModal();
    handleSaveDatabaseSync(newBlocks);
  };

  const handleDeleteLocal = () => {
    if (!effectiveCanEdit) return;
    pushCalendarUndo("Delete block", allBlocks);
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
      pushCalendarUndo("Google Calendar sync", allBlocks);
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

    pushCalendarUndo("Quick-mark slot", allBlocks);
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
    pushCalendarUndo(`Import ${sourceLabel}`, allBlocks);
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

  // --- Filtered Visible Members ---
  const effectiveRoster: RosterMember[] = useMemo(() => {
    if (roster.length > 0) return roster;
    return [
      {
        id: participantId,
        user_id: null,
        display_name: localUserName.replace(/ \(You\)$/, "") || "You",
        is_guest: false,
        availability_status: localSubmittedAt ? "submitted" : "editing",
        availability_submitted_at: localSubmittedAt,
        color: getMemberColor(0),
      },
    ];
  }, [roster, participantId, localUserName, localSubmittedAt]);

  const activeMemberIdSet = useMemo(() => {
    if (selectedMemberIds === null) {
      return new Set(effectiveRoster.map((m) => m.id));
    }
    return new Set(selectedMemberIds);
  }, [selectedMemberIds, effectiveRoster]);

  const visibleMembers = useMemo(
    () => effectiveRoster.filter((m) => activeMemberIdSet.has(m.id)),
    [effectiveRoster, activeMemberIdSet]
  );

  // --- Grid Column Renderer ---
  const renderDayColumn = (dateIso: string, dayLabel: string) => {
    const { dayStartMs, dayEndMs } = getZonedDayBoundsMs(dateIso, displayTimeZone);
    const totalDayMins = Math.max(1, Math.round((dayEndMs - dayStartMs) / 60000));
    const totalVisible = visibleMembers.length;

    const dayBlocks = allBlocks.filter((b) => {
      const bStartMs = new Date(b.start_time).getTime();
      const bEndMs = new Date(b.end_time).getTime();
      return bEndMs > dayStartMs && bStartMs < dayEndMs;
    });

    // Build per-15-min slot consensus snapshot across visibleMembers
    const slots: ConsensusSlotData[] = Array.from({ length: 96 }, (_, i) => {
      const slotStartMs = dayStartMs + (i * SNAP_MINS * totalDayMins * 60000) / 1440;
      const slotEndMs = dayStartMs + ((i + 1) * SNAP_MINS * totalDayMins * 60000) / 1440;

      const available: SlotMemberEntry[] = [];
      const maybe: SlotMemberEntry[] = [];
      const busy: SlotMemberEntry[] = [];
      const unset: SlotMemberEntry[] = [];
      let localBlock: RawBlock | null = null;

      for (const member of visibleMembers) {
        const mBlocks = dayBlocks.filter(
          (b) =>
            b.participant_id === member.id &&
            new Date(b.end_time).getTime() > slotStartMs &&
            new Date(b.start_time).getTime() < slotEndMs
        );
        const isLocal = member.id === participantId;
        const primaryNote =
          mBlocks.find((b) => b.custom_note?.trim())?.custom_note?.trim() || undefined;
        const entry: SlotMemberEntry = {
          id: member.id,
          name: member.display_name,
          color: member.color,
          note: primaryNote,
          isLocal,
        };

        const redBlock = mBlocks.find((b) => b.status_color === "red");
        const orangeBlock = mBlocks.find((b) => b.status_color === "orange");
        const greenBlock = mBlocks.find((b) => b.status_color === "green");

        if (redBlock) {
          busy.push(entry);
          if (isLocal) localBlock = redBlock;
        } else if (orangeBlock) {
          maybe.push(entry);
          if (isLocal) localBlock = orangeBlock;
        } else if (greenBlock) {
          available.push(entry);
          if (isLocal) localBlock = greenBlock;
        } else {
          unset.push(entry);
        }
      }

      let tier: SlotTier = "empty";
      if (available.length === 0 && maybe.length === 0 && busy.length === 0) {
        tier = "empty";
      } else if (
        busy.length === 0 &&
        maybe.length === 0 &&
        available.length === totalVisible &&
        totalVisible > 0
      ) {
        tier = "all_free";
      } else if (available.length > 0 || maybe.length > 0) {
        tier = "partial";
      } else {
        tier = "busy";
      }

      return { tier, available, maybe, busy, unset, localBlock };
    });

    const openSlotDetails = (startIdx: number, endIdx: number, data: ConsensusSlotData) => {
      if (effectiveCanEdit) return;
      const slotKey = `${dateIso}:${startIdx}:${endIdx}`;
      setSelectedSlotKey(slotKey);
      setInspectedSlot({
        dateIso,
        dayLabel,
        startMins: startIdx * SNAP_MINS,
        endMins: endIdx * SNAP_MINS,
        tier: data.tier,
        available: data.available,
        maybe: data.maybe,
        busy: data.busy,
        unset: data.unset,
        totalSelected: totalVisible,
      });
    };

    const openLocalBlockEditor = (original: RawBlock, fallbackStart: number, fallbackEnd: number) => {
      const origStartMs = new Date(original.start_time).getTime();
      const origEndMs = new Date(original.end_time).getTime();
      const editStartMins =
        origStartMs >= dayStartMs && origEndMs <= dayEndMs
          ? Math.floor(((origStartMs - dayStartMs) / (dayEndMs - dayStartMs)) * 1440)
          : fallbackStart;
      const editEndMins =
        origStartMs >= dayStartMs && origEndMs <= dayEndMs
          ? Math.ceil(((origEndMs - dayStartMs) / (dayEndMs - dayStartMs)) * 1440)
          : fallbackEnd;

      initModalEdit({
        id: original.id,
        date: dateIso,
        startMins: editStartMins,
        endMins: Math.min(1439, editEndMins),
        color: original.status_color,
        note: original.custom_note || "",
      });
    };

    // Consensus view merged blocks
    const consensusBlocks: Array<{
      key: string;
      startIdx: number;
      endIdx: number;
      data: ConsensusSlotData;
    }> = [];

    if (viewLayout === "consensus") {
      let currentGroup: {
        key: string;
        startIdx: number;
        endIdx: number;
        data: ConsensusSlotData;
      } | null = null;

      for (let i = 0; i < slots.length; i++) {
        const s = slots[i];
        if (s.tier === "empty") {
          if (currentGroup) {
            consensusBlocks.push(currentGroup);
            currentGroup = null;
          }
          continue;
        }
        const sig = `${s.tier}|A:${s.available.map((x) => x.id).join(",")}|M:${s.maybe
          .map((x) => x.id)
          .join(",")}|B:${s.busy.map((x) => x.id).join(",")}|L:${s.localBlock?.id ?? ""}`;
        if (!currentGroup || currentGroup.key !== sig) {
          if (currentGroup) consensusBlocks.push(currentGroup);
          currentGroup = { key: sig, startIdx: i, endIdx: i + 1, data: s };
        } else {
          currentGroup.endIdx = i + 1;
        }
      }
      if (currentGroup) consensusBlocks.push(currentGroup);
    }

    const tierMeta: Record<
      Exclude<SlotTier, "empty">,
      { label: string; Icon: typeof CheckCircle2 }
    > = {
      all_free: {
        label: "All Free",
        Icon: CheckCircle2,
      },
      partial: {
        label: "Some Free / Maybe",
        Icon: Clock,
      },
      busy: {
        label: "Busy",
        Icon: Ban,
      },
    };

    const statusLaneStyles: Record<
      BlockStatus,
      { bg: string; cls: string; label: string; Icon: typeof CheckCircle2 }
    > = {
      green: {
        bg: "var(--slot-green)",
        cls: "text-green-950 dark:text-green-100",
        label: "Available",
        Icon: CheckCircle2,
      },
      orange: {
        bg: "var(--slot-yellow)",
        cls: "text-yellow-950 dark:text-yellow-100 slot-pattern-partial",
        label: "Maybe",
        Icon: Clock,
      },
      red: {
        bg: "var(--slot-red)",
        cls: "text-red-950 dark:text-red-100 slot-pattern-busy",
        label: "Busy",
        Icon: Ban,
      },
    };

    return (
      <div
        className="day-column flex-1 min-w-0 border-r border-outline-variant last:border-r-0 relative touch-pan-y calendar-day-column select-none"
        key={dateIso}
        data-date={dateIso}
        onPointerDown={(e) => handlePointerDown(e, dateIso)}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        style={{
          height: "1440px",
          backgroundSize: "100% 60px",
          backgroundImage: "linear-gradient(to bottom, var(--outline-variant) 1px, transparent 1px)",
          cursor: effectiveCanEdit ? "crosshair" : "default",
        }}
      >
        {viewLayout === "consensus" ? (
          consensusBlocks.map((vb) => {
            const { data } = vb;
            if (data.tier === "empty") return null;

            const top = vb.startIdx * SNAP_PIXELS;
            const height = (vb.endIdx - vb.startIdx) * SNAP_PIXELS;
            const startMins = vb.startIdx * SNAP_MINS;
            const endMins = vb.endIdx * SNAP_MINS;
            const slotKey = `${dateIso}:${vb.startIdx}:${vb.endIdx}`;
            const isSelected = selectedSlotKey === slotKey;
            const hasLocal = Boolean(data.localBlock);
            const meta = tierMeta[data.tier];
            const TierIcon = meta.Icon;

            const countLabel =
              data.tier === "busy"
                ? `${data.busy.length}/${totalVisible}`
                : `${data.available.length + data.maybe.length}/${totalVisible}`;

            const compactChips =
              data.tier === "busy"
                ? data.busy
                : [...data.available, ...data.maybe];

            const tooltipLines = [
              `${dayLabel} · ${formatTimeRange(startMins, endMins, timeFormat)} (${meta.label})`,
            ];
            if (data.available.length > 0) {
              tooltipLines.push(
                `Available (${data.available.length}): ${data.available
                  .map((m) => (m.isLocal ? `${m.name} (You)` : m.name))
                  .join(", ")}`
              );
            }
            if (data.maybe.length > 0) {
              tooltipLines.push(
                `Maybe (${data.maybe.length}): ${data.maybe
                  .map((m) => (m.isLocal ? `${m.name} (You)` : m.name))
                  .join(", ")}`
              );
            }
            if (data.busy.length > 0) {
              tooltipLines.push(
                `Busy (${data.busy.length}): ${data.busy
                  .map((m) => (m.isLocal ? `${m.name} (You)` : m.name))
                  .join(", ")}`
              );
            }
            if (data.localBlock?.custom_note) {
              tooltipLines.push(`Your note: ${data.localBlock.custom_note}`);
            }

            const ariaLabel = `${dayLabel}, ${formatTimeRange(startMins, endMins, timeFormat)}, ${
              meta.label
            }: ${data.available.length} available, ${data.maybe.length} maybe, ${
              data.busy.length
            } busy out of ${totalVisible}${hasLocal ? ", includes your availability" : ""}. ${
              effectiveCanEdit && hasLocal
                ? "Click to edit your block."
                : "Click to view details."
            }`;

            const borderClasses = isSelected
              ? "border border-primary ring-2 ring-primary z-[6]"
              : hasLocal
              ? `border border-transparent border-l-[3px] border-l-primary ring-1 ring-inset ${
                  effectiveCanEdit ? "ring-primary/70" : "ring-primary/45"
                }`
              : "border border-transparent";

            const isInteractiveBlock = !effectiveCanEdit || hasLocal;

            const activateBlock = (e: React.SyntheticEvent) => {
              e.stopPropagation();
              if (effectiveCanEdit && data.localBlock) {
                openLocalBlockEditor(data.localBlock, startMins, endMins);
              } else if (!effectiveCanEdit) {
                openSlotDetails(vb.startIdx, vb.endIdx, data);
              }
            };

            const slotBg = getConsensusSlotBackground(
              data.available.length,
              data.maybe.length,
              data.busy.length,
              totalVisible
            );
            const activeStatusCount = [
              data.available.length,
              data.maybe.length,
              data.busy.length,
            ].filter((c) => c > 0).length;
            const toneCls =
              activeStatusCount >= 2
                ? "text-on-surface"
                : data.available.length > 0
                ? "text-green-950 dark:text-green-100"
                : data.maybe.length > 0
                ? "text-yellow-950 dark:text-yellow-100"
                : "text-red-950 dark:text-red-100";
            const patternCls =
              data.tier === "partial"
                ? "slot-pattern-partial"
                : data.tier === "busy"
                ? "slot-pattern-busy"
                : "";

            const blockStyle = {
              top: `${top}px`,
              height: `${Math.max(15, height)}px`,
              zIndex: isSelected ? 6 : 2,
              background: slotBg,
            };

            const blockContent = (
              <>
                <div className="relative z-[1] flex items-center justify-between gap-1 min-w-0 leading-none w-full">
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold tabular-nums shrink-0">
                    <TierIcon size={12} aria-hidden="true" />
                    <span>{countLabel}</span>
                  </span>
                  {hasLocal && height >= 20 && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-primary shrink-0"
                      aria-hidden="true"
                    />
                  )}
                </div>

                {height >= 44 && compactChips.length > 0 && (
                  <div className="relative z-[1] flex items-center gap-0.5 pt-0.5 overflow-hidden">
                    {compactChips.slice(0, 3).map((m) => (
                      <span
                        key={m.id}
                        className="w-[18px] h-[18px] rounded-full bg-surface-lowest/90 text-on-surface font-mono text-[9px] font-semibold inline-flex items-center justify-center shrink-0"
                        style={{ boxShadow: `inset 0 0 0 1.5px ${m.color}` }}
                        aria-hidden="true"
                      >
                        {getInitials(m.name)}
                      </span>
                    ))}
                    {compactChips.length > 3 && (
                      <span className="px-1 h-[18px] rounded-full bg-surface-lowest/80 text-on-surface font-mono text-[9px] font-semibold inline-flex items-center justify-center shrink-0">
                        +{compactChips.length - 3}
                      </span>
                    )}
                  </div>
                )}
              </>
            );

            if (!isInteractiveBlock) {
              return (
                <div
                  key={slotKey}
                  className={`pointer-events-none absolute left-[3px] right-[3px] rounded-sm px-1.5 py-0.5 text-left overflow-hidden flex flex-col justify-between ${toneCls} ${patternCls} ${borderClasses}`}
                  style={blockStyle}
                  aria-hidden="true"
                >
                  {blockContent}
                </div>
              );
            }

            return (
              <button
                key={slotKey}
                type="button"
                className={`event-piece absolute left-[3px] right-[3px] rounded-sm px-1.5 py-0.5 text-left transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:z-[7] hover:ring-2 hover:ring-primary/60 hover:z-[5] cursor-pointer overflow-hidden flex flex-col justify-between ${toneCls} ${patternCls} ${borderClasses}`}
                style={blockStyle}
                onClick={activateBlock}
                title={tooltipLines.join("\n")}
                aria-label={ariaLabel}
              >
                {blockContent}
              </button>
            );
          })
        ) : (
          /* Compare View: Optional per-person swimlanes */
          <div className="absolute inset-0 flex">
            {visibleMembers.map((member) => {
              const memberBlocks = dayBlocks.filter((b) => b.participant_id === member.id);
              const laneSlots: Array<RawBlock | null> = Array.from({ length: 96 }, (_, i) => {
                const sMs = dayStartMs + (i * SNAP_MINS * totalDayMins * 60000) / 1440;
                const eMs = dayStartMs + ((i + 1) * SNAP_MINS * totalDayMins * 60000) / 1440;
                const overlapping = memberBlocks.filter(
                  (b) =>
                    new Date(b.end_time).getTime() > sMs &&
                    new Date(b.start_time).getTime() < eMs
                );
                return (
                  overlapping.find((b) => b.status_color === "red") ||
                  overlapping.find((b) => b.status_color === "orange") ||
                  overlapping.find((b) => b.status_color === "green") ||
                  null
                );
              });

              const laneGroups: Array<{ startIdx: number; endIdx: number; block: RawBlock }> = [];
              let currentLaneGroup: { startIdx: number; endIdx: number; block: RawBlock } | null =
                null;
              for (let i = 0; i < 96; i++) {
                const blk = laneSlots[i];
                if (!blk) {
                  if (currentLaneGroup) {
                    laneGroups.push(currentLaneGroup);
                    currentLaneGroup = null;
                  }
                  continue;
                }
                if (
                  !currentLaneGroup ||
                  currentLaneGroup.block.id !== blk.id ||
                  currentLaneGroup.block.status_color !== blk.status_color
                ) {
                  if (currentLaneGroup) laneGroups.push(currentLaneGroup);
                  currentLaneGroup = { startIdx: i, endIdx: i + 1, block: blk };
                } else {
                  currentLaneGroup.endIdx = i + 1;
                }
              }
              if (currentLaneGroup) laneGroups.push(currentLaneGroup);

              const isMeLane = member.id === participantId;

              return (
                <div
                  key={member.id}
                  className="flex-1 min-w-0 relative border-r border-outline-variant/40 last:border-r-0"
                >
                  {laneGroups.map((grp) => {
                    const top = grp.startIdx * SNAP_PIXELS;
                    const height = (grp.endIdx - grp.startIdx) * SNAP_PIXELS;
                    const startMins = grp.startIdx * SNAP_MINS;
                    const endMins = grp.endIdx * SNAP_MINS;
                    const laneMeta = statusLaneStyles[grp.block.status_color];
                    const LaneIcon = laneMeta.Icon;
                    const slotKey = `${dateIso}:${grp.startIdx}:${grp.endIdx}`;
                    const isSelected = selectedSlotKey === slotKey;

                    const borderCls = isSelected
                      ? "border border-primary ring-2 ring-primary z-[6]"
                      : isMeLane
                      ? "border border-transparent border-l-2 border-l-primary ring-1 ring-inset ring-primary/45"
                      : "border border-transparent";

                    const isInteractiveBlock = !effectiveCanEdit || isMeLane;
                    const laneStyle = {
                      top: `${top}px`,
                      height: `${Math.max(15, height)}px`,
                      zIndex: isSelected ? 6 : 2,
                      background: laneMeta.bg,
                    };

                    if (!isInteractiveBlock) {
                      return (
                        <div
                          key={`${member.id}-${grp.startIdx}-${grp.block.id}`}
                          className={`pointer-events-none absolute left-[1px] right-[1px] rounded-sm flex items-start justify-center pt-0.5 overflow-hidden ${laneMeta.cls} ${borderCls}`}
                          style={laneStyle}
                          aria-hidden="true"
                        >
                          <LaneIcon size={11} className="relative z-[1]" aria-hidden="true" />
                        </div>
                      );
                    }

                    return (
                      <button
                        key={`${member.id}-${grp.startIdx}-${grp.block.id}`}
                        type="button"
                        className={`event-piece absolute left-[1px] right-[1px] rounded-sm flex items-start justify-center pt-0.5 hover:ring-2 hover:ring-primary/60 hover:z-[5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:z-[7] cursor-pointer overflow-hidden ${laneMeta.cls} ${borderCls}`}
                        style={laneStyle}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (effectiveCanEdit && isMeLane) {
                            openLocalBlockEditor(grp.block, startMins, endMins);
                          } else if (!effectiveCanEdit) {
                            openSlotDetails(grp.startIdx, grp.endIdx, slots[grp.startIdx]);
                          }
                        }}
                        title={`${member.display_name}${isMeLane ? " (You)" : ""} · ${
                          laneMeta.label
                        }\n${dayLabel} · ${formatTimeRange(startMins, endMins, timeFormat)}${
                          grp.block.custom_note ? `\nNote: ${grp.block.custom_note}` : ""
                        }`}
                        aria-label={`${member.display_name}, ${laneMeta.label}, ${dayLabel} ${formatTimeRange(
                          startMins,
                          endMins,
                          timeFormat
                        )}`}
                      >
                        <LaneIcon size={11} className="relative z-[1]" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}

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

  const todayIso = getTodayIsoInTimeZone(displayTimeZone);
  const defaultModalDate = days.some((d) => formatObjToIsoDate(d) === todayIso)
    ? todayIso
    : formatObjToIsoDate(days[0]);
  const defaultStartHour = Math.min(22, getCurrentHourInTimeZone(displayTimeZone) + 1);

  const dateSpanLabel =
    days.length > 0
      ? `${days[0].toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${days[
          days.length - 1
        ].toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`
      : "";

  const mobileVisibleSpanLabel =
    visibleDays.length > 0
      ? visibleDays.length === 1
        ? visibleDays[0].toLocaleDateString(undefined, {
            weekday: "short",
            month: "short",
            day: "numeric",
          })
        : `${visibleDays[0].toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
          })} – ${visibleDays[visibleDays.length - 1].toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
          })}`
      : "";

  const mobileBrushMeta: Record<BlockStatus, { label: string; dotCls: string; pillCls: string }> = {
    green: {
      label: "Available",
      dotCls: "bg-green-500",
      pillCls:
        "bg-green-500/15 text-green-950 dark:text-green-100 border-green-600/40 dark:border-green-400/40",
    },
    orange: {
      label: "Maybe",
      dotCls: "bg-yellow-400",
      pillCls:
        "bg-yellow-400/20 text-yellow-950 dark:text-yellow-100 border-yellow-500/50 dark:border-yellow-400/40",
    },
    red: {
      label: "Busy",
      dotCls: "bg-red-500",
      pillCls:
        "bg-red-500/15 text-red-950 dark:text-red-100 border-red-600/40 dark:border-red-400/40",
    },
  };

  const topDayIso = optimalWindows[0]?.dateIso;
  const isSplitActive = showGoogleSplit;
  const submittedCount = effectiveRoster.filter(
    (m) =>
      m.availability_status === "submitted" ||
      Boolean(m.availability_submitted_at) ||
      (m.id === participantId && Boolean(localSubmittedAt))
  ).length;

  const controlBarNode = (
    <div className="flex flex-col gap-gutter-sm">
      <div className="hidden md:flex bg-surface-lowest border border-outline-variant rounded-md p-gutter-md flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex flex-wrap items-center gap-gutter-sm">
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

          {/* View vs Edit mode badge */}
          {effectiveCanEdit ? (
            <span className="inline-flex items-center gap-1.5 px-gutter-sm py-gutter-xs rounded-sm bg-primary/10 border border-primary/25 text-primary font-mono text-mono-sm uppercase">
              <Pencil size={11} aria-hidden="true" />
              <span>EDIT MODE</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-gutter-sm py-gutter-xs rounded-sm bg-surface-container border border-outline-variant text-on-surface-variant font-mono text-mono-sm uppercase">
              <Lock size={11} aria-hidden="true" />
              <span>VIEW MODE</span>
            </span>
          )}
        </div>

        {/* Brush selector shown strictly in Edit Mode */}
        {effectiveCanEdit && (
          <div className="flex flex-wrap items-center gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant mr-1">BRUSH:</span>
            {(
              [
                [
                  "green",
                  "Available",
                  CheckCircle2,
                  "bg-green-500/20 text-green-950 dark:text-green-100 border-green-600/50 dark:border-green-400/50",
                ],
                [
                  "orange",
                  "Maybe",
                  Clock,
                  "bg-yellow-400/25 text-yellow-950 dark:text-yellow-100 border-yellow-500/60 dark:border-yellow-400/50",
                ],
                [
                  "red",
                  "Busy",
                  Ban,
                  "bg-red-500/20 text-red-950 dark:text-red-100 border-red-600/50 dark:border-red-400/50",
                ],
              ] as [BlockStatus, string, typeof CheckCircle2, string][]
            ).map(([status, label, Icon, activeCls]) => {
              const active = activeBrush === status;
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveBrush(status)}
                  className={`btn-press inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm border font-label text-label-sm ${
                    active
                      ? activeCls
                      : "bg-surface-container text-on-surface-variant border-transparent hover:border-outline-variant"
                  }`}
                >
                  <Icon size={13} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Primary Action Controls */}
        <div className="flex flex-wrap items-center gap-gutter-xs">
          {effectiveCanEdit ? (
            <>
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

              <button
                type="button"
                disabled={undoStack.length === 0 || isUndoing || isSaving}
                onClick={() => void handleUndoCalendar()}
                title={
                  undoStack.length > 0
                    ? `Undo: ${undoStack[undoStack.length - 1].label} (Ctrl+Z)`
                    : "Nothing to undo yet"
                }
                aria-label={
                  undoStack.length > 0
                    ? `Undo ${undoStack[undoStack.length - 1].label}`
                    : "Undo last calendar change"
                }
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {isUndoing ? (
                  <RefreshCw size={14} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Undo2 size={14} aria-hidden="true" />
                )}
                <span>Undo</span>
                {undoStack.length > 0 && (
                  <span className="font-mono text-[10px] px-1 rounded-sm bg-surface-container text-on-surface-variant tabular-nums">
                    {undoStack.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setAppleModalOpen(true)}
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low"
                title="Import Apple iCloud, webcal:// URL, or .ics file"
              >
                <Calendar size={14} aria-hidden="true" />
                <span>Apple / .ics</span>
              </button>

              <button
                type="button"
                disabled={isSyncingGoogle}
                onClick={handleSyncGoogleCalendarClick}
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low disabled:opacity-60"
              >
                {isSyncingGoogle ? (
                  <RefreshCw size={14} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Calendar size={14} aria-hidden="true" />
                )}
                <span>{isSyncingGoogle ? "Syncing..." : "Sync Google"}</span>
              </button>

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
            </>
          ) : (
            <>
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
            </>
          )}
        </div>
      </div>

      {submitBanner && (
        <div
          role="status"
          className="animate-terminal-enter bg-emerald-500/15 dark:bg-emerald-500/15 border border-emerald-600/35 dark:border-emerald-400/35 rounded-md px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm text-emerald-950 dark:text-emerald-100"
        >
          <div className="inline-flex items-center gap-gutter-sm font-body text-body-sm">
            <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
            <span>{submitBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setSubmitBanner(null)}
            aria-label="Dismiss confirmation"
            className="p-1 rounded hover:bg-emerald-500/15 shrink-0"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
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
              No availability added yet
            </span>
            <span className="font-body text-body-sm text-on-surface-variant">
              {effectiveCanEdit
                ? "Drag vertically on any day column to mark Available, Maybe, or Busy—or click Submit / Finished to default unfilled slots to Available."
                : canEdit
                ? "Click Unsubmit in the bottom-right corner to add or update your open or busy windows."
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

  const communalGridNode = (
    <div className="bg-surface-lowest border border-outline-variant rounded-md overflow-x-clip">
      {/* Header Row: Title, Date Range, Today / < / >, View Toggle, Timezone */}
      <div className="px-gutter-md py-gutter-sm md:px-gutter-lg md:py-gutter-md border-b border-outline-variant flex flex-wrap items-center justify-between gap-gutter-sm bg-surface-low">
        <div className="flex flex-wrap items-center justify-between md:justify-start gap-gutter-sm min-w-0 w-full md:w-auto">
          <div className="flex flex-wrap items-center gap-gutter-sm min-w-0">
            <h2 className="font-headline text-headline-md text-on-surface">
              GroupSync Calendar
            </h2>
            {isSplitActive && (
              <span className="inline-flex items-center px-gutter-sm py-0.5 rounded-sm bg-status-open-container text-on-status-open-container font-mono text-mono-sm shrink-0">
                SHARED
              </span>
            )}
            <span className="md:hidden font-mono text-mono-sm text-on-surface-variant tabular-nums uppercase">
              {mobileVisibleSpanLabel}
            </span>
            <span className="hidden md:inline font-mono text-mono-sm text-on-surface-variant tabular-nums uppercase">
              {dateSpanLabel}
            </span>
            {isSaving && (
              <span className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-on-surface-variant">
                <RefreshCw size={12} className="animate-spin" aria-hidden="true" />
                SAVING...
              </span>
            )}
          </div>

          {effectiveCanEdit ? (
            <span
              className={`inline-flex md:hidden items-center gap-1.5 px-2 py-0.5 rounded-full border font-mono text-[10px] uppercase shrink-0 ${mobileBrushMeta[activeBrush].pillCls}`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${mobileBrushMeta[activeBrush].dotCls}`}
                aria-hidden="true"
              />
              <span>{mobileBrushMeta[activeBrush].label}</span>
            </span>
          ) : (
            <span className="inline-flex md:hidden items-center gap-1 px-2 py-0.5 rounded-full border border-outline-variant bg-surface-container text-on-surface-variant font-mono text-[10px] uppercase shrink-0">
              <Lock size={10} aria-hidden="true" />
              <span>View</span>
            </span>
          )}
        </div>

        <div className="hidden md:flex flex-wrap items-center gap-gutter-xs">
          {/* Today & Week Navigation */}
          <div className="inline-flex items-center gap-gutter-xs">
            <button
              type="button"
              onClick={handleJumpToToday}
              className="btn-press h-9 sm:h-7 px-gutter-sm rounded border border-outline-variant bg-surface-lowest font-label text-label-sm text-on-surface hover:bg-surface-container"
            >
              Today
            </button>
            <button
              type="button"
              disabled={currentWeekOffset === 0}
              onClick={() => setCurrentWeekOffset((prev) => Math.max(0, prev - 1))}
              aria-label="Previous week"
              className="btn-press w-9 h-9 sm:w-7 sm:h-7 rounded border border-outline-variant bg-surface-lowest flex items-center justify-center text-on-surface hover:bg-surface-container disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronLeft size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={!hasNextWeek}
              onClick={() => setCurrentWeekOffset((prev) => prev + 1)}
              aria-label="Next week"
              className="btn-press w-9 h-9 sm:w-7 sm:h-7 rounded border border-outline-variant bg-surface-lowest flex items-center justify-center text-on-surface hover:bg-surface-container disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </div>

          {/* Consensus vs Compare View Toggle */}
          <div
            role="tablist"
            aria-label="Calendar layout view"
            className="inline-flex items-center p-0.5 rounded border border-outline-variant bg-surface-container"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewLayout === "consensus"}
              onClick={() => setViewLayout("consensus")}
              className={`btn-press inline-flex items-center gap-1 h-8 sm:h-6 px-gutter-sm rounded-sm font-label text-label-sm ${
                viewLayout === "consensus"
                  ? "bg-surface-lowest text-on-surface border border-outline-variant"
                  : "text-on-surface-variant hover:text-on-surface border border-transparent"
              }`}
            >
              <LayoutGrid size={12} aria-hidden="true" />
              <span>Consensus</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewLayout === "compare"}
              onClick={() => setViewLayout("compare")}
              className={`btn-press inline-flex items-center gap-1 h-8 sm:h-6 px-gutter-sm rounded-sm font-label text-label-sm ${
                viewLayout === "compare"
                  ? "bg-surface-lowest text-on-surface border border-outline-variant"
                  : "text-on-surface-variant hover:text-on-surface border border-transparent"
              }`}
            >
              <Users size={12} aria-hidden="true" />
              <span>Compare</span>
            </button>
          </div>

          {/* Timezone Selector */}
          <label className="inline-flex items-center gap-1 h-9 sm:h-7 px-gutter-sm rounded border border-outline-variant bg-surface-lowest text-on-surface-variant">
            <Globe size={13} aria-hidden="true" className="shrink-0" />
            <select
              aria-label="Display timezone"
              value={displayTimeZone}
              onChange={(e) => setCustomTimeZone(e.target.value)}
              className="bg-transparent font-mono text-[11px] text-on-surface focus:outline-none cursor-pointer max-w-[140px]"
            >
              {timeZoneOptions.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
          </label>

          {/* 12H / 24H Time Format Toggle */}
          <button
            type="button"
            aria-pressed={timeFormat === "12h"}
            onClick={toggleTimeFormat}
            title={`Switch to ${timeFormat === "24h" ? "12-hour" : "24-hour"} time`}
            aria-label={`Time format: ${timeFormat === "24h" ? "24-hour" : "12-hour"}. Click to switch.`}
            className="btn-press inline-flex items-center gap-1 h-9 sm:h-7 px-gutter-sm rounded border border-outline-variant bg-surface-lowest font-mono text-[11px] text-on-surface hover:bg-surface-container tabular-nums shrink-0"
          >
            <Clock size={12} className="text-on-surface-variant shrink-0" aria-hidden="true" />
            <span>{timeFormat === "24h" ? "24H" : "12H"}</span>
          </button>
        </div>
      </div>

      {/* Legend & Member Filter Bar */}
      <div className="px-gutter-md py-gutter-xs md:px-gutter-lg md:py-gutter-sm border-b border-outline-variant bg-surface-lowest flex flex-col gap-gutter-sm">
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          {/* Legend */}
          <div className="flex flex-wrap items-center gap-x-gutter-md gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-on-surface-variant">
              <span
                className="relative overflow-hidden w-4 h-3 rounded-sm border border-green-600/40 inline-flex items-center justify-center"
                style={{ background: "var(--slot-green)" }}
              >
                <CheckCircle2
                  size={9}
                  className="relative z-[1] text-green-900 dark:text-green-100"
                  aria-hidden="true"
                />
              </span>
              Available
            </span>
            <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-on-surface-variant">
              <span
                className="relative overflow-hidden w-4 h-3 rounded-sm slot-pattern-partial border border-yellow-500/50 inline-flex items-center justify-center"
                style={{ background: "var(--slot-yellow)" }}
              >
                <Clock
                  size={9}
                  className="relative z-[1] text-yellow-900 dark:text-yellow-100"
                  aria-hidden="true"
                />
              </span>
              Maybe
            </span>
            <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-on-surface-variant">
              <span
                className="relative overflow-hidden w-4 h-3 rounded-sm slot-pattern-busy border border-red-600/40 inline-flex items-center justify-center"
                style={{ background: "var(--slot-red)" }}
              >
                <Ban
                  size={9}
                  className="relative z-[1] text-red-900 dark:text-red-100"
                  aria-hidden="true"
                />
              </span>
              Busy
            </span>
            <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-on-surface-variant">
              <span
                className="w-6 h-3 rounded-sm border border-outline-variant"
                style={{
                  background:
                    "linear-gradient(90deg, var(--slot-green), var(--slot-yellow), var(--slot-red))",
                }}
                aria-hidden="true"
              />
              Overlap Mix
            </span>
            <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-on-surface-variant">
              <span className="w-4 h-3 rounded-sm border border-primary/40 border-l-[3px] border-l-primary bg-surface-low" />
              Yours
            </span>
          </div>

          <span className="hidden md:inline font-body text-[11px] text-on-surface-variant">
            {effectiveCanEdit
              ? "Drag slots to add · Click your block to edit · Submit when done"
              : "Click any slot to inspect who is available"}
          </span>
        </div>

        {/* Member Filter Chips */}
        <div className="flex flex-wrap items-center gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant mr-1">
            MEMBERS:
          </span>
          {effectiveRoster.map((member) => {
            const isActive = activeMemberIdSet.has(member.id);
            const isMe = member.id === participantId;
            const isSubmitted =
              member.availability_status === "submitted" ||
              Boolean(member.availability_submitted_at) ||
              (isMe && Boolean(localSubmittedAt));
            return (
              <button
                key={member.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => handleToggleMember(member.id)}
                className={`btn-press inline-flex items-center gap-1.5 px-gutter-sm py-0.5 rounded-full border font-body text-[12px] transition-colors ${
                  isActive
                    ? "bg-surface-low border-outline text-on-surface"
                    : "bg-surface-lowest border-outline-variant/60 text-on-surface-variant opacity-55 hover:opacity-85"
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: member.color }}
                  aria-hidden="true"
                />
                <span className="truncate max-w-[120px]">
                  {member.display_name}
                  {isMe ? " (You)" : ""}
                </span>
                {isSubmitted && (
                  <Check
                    size={11}
                    className="text-emerald-700 dark:text-emerald-300 shrink-0"
                    aria-label="Submitted"
                  />
                )}
              </button>
            );
          })}

          {effectiveRoster.length > 0 && (
            <div className="inline-flex items-center gap-gutter-xs ml-1 pl-2 border-l border-outline-variant">
              <button
                type="button"
                onClick={handleSelectAllMembers}
                className="font-mono text-[11px] text-primary hover:underline"
              >
                Select All
              </button>
              <span className="text-outline-variant">·</span>
              <button
                type="button"
                onClick={handleClearMembers}
                className="font-mono text-[11px] text-on-surface-variant hover:text-on-surface hover:underline"
              >
                Clear
              </button>
            </div>
          )}
        </div>
      </div>

      {effectiveCanEdit && (
        <div className="md:hidden px-gutter-md py-gutter-xs border-b border-outline-variant bg-surface-low/60 font-body text-[11px] text-on-surface-variant">
          Tap or hold &amp; drag to add · Tap ‹ › on sides for more days
        </div>
      )}

      {/* Matrix Container (flows with main page scroll on all viewports) */}
      <div
        className="relative"
        ref={gridRef}
        onScroll={handleCommunalScroll}
      >
        <div className="flex">
          {/* Left LettuceMeet arrow rail */}
          <div className="flex flex-col w-7 md:w-9 shrink-0 bg-surface-lowest pt-[60px] pb-6">
            <div className="sticky top-[50dvh] -translate-y-1/2 flex items-center justify-center">
              <button
                type="button"
                disabled={!canPrevCalendarPage}
                onClick={handlePrevCalendarPage}
                aria-label={isMobile ? "Previous days" : "Previous week"}
                title={isMobile ? "Previous days" : "Previous week"}
                className="btn-press w-7 md:w-9 h-12 rounded flex items-center justify-center text-on-surface md:hover:bg-surface-low active:scale-90 disabled:opacity-20 disabled:cursor-not-allowed transition-all"
              >
                <ChevronLeft size={24} strokeWidth={2.5} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex-1 min-w-0">
            <div
              ref={gridHeaderRef}
              className="sticky top-[var(--room-header-h,0px)] z-20 bg-surface-low border-b border-outline-variant"
            >
              <div className="flex">
                <div className="w-[44px] min-w-[44px] md:w-[64px] md:min-w-[64px] p-1 md:p-gutter-sm border-r border-outline-variant bg-surface-low z-20 flex items-center justify-center">
                  <span className="font-mono text-[10px] md:text-mono-sm text-on-surface-variant">
                    {utcOffsetLabel}
                  </span>
                </div>

                <div className="flex flex-1">
                  {visibleDays.map((d) => {
                    const dIso = formatObjToIsoDate(d);
                    const isToday = dIso === todayIso;
                    const isTopDay = topDayIso === dIso && allBlocks.length > 0;
                    return (
                      <div
                        key={dIso}
                        className="flex-1 min-w-0 p-gutter-xs sm:p-gutter-sm border-r border-outline-variant last:border-r-0 text-center flex flex-col items-center gap-0.5"
                      >
                        <div className="inline-flex items-center gap-1 font-label text-label-sm uppercase text-on-surface-variant">
                          <span>{["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][d.getDay()]}</span>
                          {isTopDay && (
                            <Star
                              size={11}
                              className="text-emerald-600 dark:text-emerald-400 fill-emerald-500/30"
                              aria-label="Best overlap day"
                            />
                          )}
                        </div>
                        <div
                          className={`w-7 h-7 rounded-full inline-flex items-center justify-center font-mono text-mono-md tabular-nums ${
                            isToday
                              ? "bg-primary text-on-primary font-semibold"
                              : "text-on-surface"
                          }`}
                          aria-label={isToday ? `Today, ${d.toDateString()}` : d.toDateString()}
                        >
                          {String(d.getDate()).padStart(2, "0")}
                        </div>
                        {viewLayout === "compare" && visibleMembers.length > 0 && (
                          <div className="w-full flex pt-0.5 border-t border-outline-variant/50 mt-0.5">
                            {visibleMembers.map((m) => (
                              <div
                                key={m.id}
                                title={m.display_name}
                                className="flex-1 min-w-0 flex items-center justify-center"
                              >
                                <span
                                  className="w-2 h-2 rounded-full"
                                  style={{ backgroundColor: m.color }}
                                  aria-hidden="true"
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Empty filter overlay */}
            {visibleMembers.length === 0 && (
              <div className="sticky top-[calc(var(--room-header-h,0px)+64px)] z-10 flex justify-center pointer-events-none pt-gutter-md">
                <div className="px-gutter-md py-gutter-xs rounded-full bg-surface-container border border-outline-variant font-mono text-mono-sm text-on-surface-variant shadow-sm">
                  No members selected — click Select All to view availability
                </div>
              </div>
            )}

            <div ref={gridBodyRef} className="flex">
              <div className="w-[44px] min-w-[44px] md:w-[64px] md:min-w-[64px] border-r border-outline-variant bg-surface-lowest z-10">
                {hours.map((h) => (
                  <div
                    key={h}
                    className="h-[60px] pr-1.5 md:pr-gutter-sm pt-1 text-right font-mono text-[10px] md:text-mono-sm text-on-surface-variant tabular-nums border-b border-outline-variant"
                  >
                    {formatHourLabel(h, timeFormat)}
                  </div>
                ))}
              </div>

              <div className="flex flex-1 relative">
                {visibleDays.map((d) => {
                  const dIso = formatObjToIsoDate(d);
                  const dLabel = d.toLocaleDateString(undefined, {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                  });
                  return renderDayColumn(dIso, dLabel);
                })}
              </div>
            </div>
          </div>

          {/* Right LettuceMeet arrow rail */}
          <div className="flex flex-col w-7 md:w-9 shrink-0 bg-surface-lowest pt-[60px] pb-6">
            <div className="sticky top-[50dvh] -translate-y-1/2 flex items-center justify-center">
              <button
                type="button"
                disabled={!canNextCalendarPage}
                onClick={handleNextCalendarPage}
                aria-label={isMobile ? "Next days" : "Next week"}
                title={isMobile ? "Next days" : "Next week"}
                className="btn-press w-7 md:w-9 h-12 rounded flex items-center justify-center text-on-surface md:hover:bg-surface-low active:scale-90 disabled:opacity-20 disabled:cursor-not-allowed transition-all"
              >
                <ChevronRight size={24} strokeWidth={2.5} aria-hidden="true" />
              </button>
            </div>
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
              jumpMobileToDateIso(win.dateIso);
              window.requestAnimationFrame(() => {
                scrollToHour(win.hour);
              });
            }}
            className={`btn-press text-left rounded-md p-gutter-md flex flex-col gap-gutter-xs border ${
              idx === 0
                ? "bg-surface-low border-status-open"
                : "bg-surface-lowest border-outline-variant hover:bg-surface-low"
            }`}
          >
            <div className="flex items-center justify-between gap-gutter-sm">
              <span className="font-title text-title-sm text-on-surface">
                #{idx + 1} · {win.dayLabel} · {formatHourFull(win.hour, timeFormat)}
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
        <div className="flex items-center gap-gutter-xs shrink-0">
          <span className="font-mono text-mono-sm px-gutter-sm py-gutter-xs rounded-sm bg-surface-container border border-outline-variant text-on-surface tabular-nums">
            {submittedCount}/{effectiveRoster.length} SUBMITTED
          </span>
          <span
            role="status"
            className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-on-status-open-container bg-status-open-container px-gutter-sm py-gutter-xs rounded-sm"
          >
            <span className="w-2 h-2 rounded-full bg-status-open" />
            LIVE
          </span>
        </div>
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
            const submittedAt =
              member.availability_submitted_at || (isMe ? localSubmittedAt : null);
            const isSubmitted =
              member.availability_status === "submitted" || Boolean(submittedAt);
            const isCurrentlyEditing =
              (isMe && effectiveCanEdit) ||
              (!isMe &&
                (liveEditingIds.has(member.id) ||
                  (member.availability_status === "editing" && !isSubmitted)));
            const submittedLabel = submittedAt
              ? formatSubmittedTimestamp(submittedAt, displayTimeZone, timeFormat)
              : "";

            return (
              <li
                key={member.id}
                className="py-gutter-sm flex items-center justify-between gap-gutter-sm"
              >
                <div className="flex items-center gap-gutter-sm min-w-0">
                  <div
                    className="w-7 h-7 rounded-full flex items-center justify-center font-mono text-mono-sm shrink-0 text-white"
                    style={{ backgroundColor: member.color }}
                  >
                    {getInitials(member.display_name)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-title text-title-sm text-on-surface truncate">
                        {member.display_name}
                        {isRoomHost ? " (Host)" : isMe ? " (You)" : ""}
                      </span>
                      {member.is_guest && (
                        <span className="px-1 py-0.5 rounded-sm bg-surface-container text-on-surface-variant font-mono text-[9px] uppercase shrink-0">
                          Guest
                        </span>
                      )}
                    </div>
                    <div className="font-body text-body-sm text-on-surface-variant truncate">
                      {isCurrentlyEditing
                        ? "Currently editing availability"
                        : isSubmitted
                        ? submittedLabel
                          ? `Submitted ${submittedLabel}`
                          : "Availability submitted"
                        : hasBlocks
                        ? "Draft saved · not yet submitted"
                        : "Not submitted yet"}
                    </div>
                  </div>
                </div>

                {isCurrentlyEditing ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] px-gutter-sm py-gutter-xs rounded-sm shrink-0 bg-primary/10 text-primary border border-primary/25">
                    <Pencil size={11} aria-hidden="true" />
                    EDITING
                  </span>
                ) : isSubmitted ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] px-gutter-sm py-gutter-xs rounded-sm shrink-0 bg-emerald-500/15 text-emerald-900 dark:text-emerald-100 border border-emerald-600/25">
                    <CheckCircle2 size={11} aria-hidden="true" />
                    SUBMITTED
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] px-gutter-sm py-gutter-xs rounded-sm shrink-0 bg-surface-container text-on-surface-variant border border-outline-variant">
                    <Clock size={11} aria-hidden="true" />
                    NOT SUBMITTED
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  return (
    <div className="pb-24 md:pb-0">
      {isSplitActive ? (
        <div className="flex flex-col gap-gutter-lg">
          {controlBarNode}
          {emptyHintNode}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-gutter-lg items-start">
            {communalGridNode}
            <GoogleCalendarSideView
              activeSource={sideSource}
              onSourceChange={setSideSource}
              days={visibleDays}
              utcOffsetLabel={utcOffsetLabel}
              timeFormat={timeFormat}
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
              canEdit={effectiveCanEdit}
              localBlocks={localOnlyBlocks}
              scrollRef={gcalGridRef}
              onScroll={handleGcalScroll}
              onRefresh={handleRefreshSideView}
              onReconnect={triggerGoogleOAuth}
              reconnectLoading={gcalLinkLoading}
              onClose={toggleGoogleSplitView}
              onQuickMark={handleQuickMarkGoogleEvent}
              canSyncBusyBlocks={effectiveCanEdit}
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

      {/* Floating Submit / Unsubmit button stacked above ThemeToggle (desktop only) */}
      {canEdit &&
        typeof document !== "undefined" &&
        createPortal(
          effectiveCanEdit ? (
            <button
              type="button"
              disabled={isSubmittingAvailability || isSaving}
              onClick={handleSubmitAvailability}
              style={{
                bottom: "calc(max(1.25rem, env(safe-area-inset-bottom)) + 48px)",
                right: "max(1.25rem, env(safe-area-inset-right))",
              }}
              className="fixed z-40 btn-press hidden md:inline-flex items-center gap-gutter-xs min-h-[40px] sm:min-h-0 px-gutter-lg py-gutter-sm rounded bg-green-600 dark:bg-green-600 text-white font-label text-label-lg shadow-lg border border-green-700/40 hover:bg-green-700 disabled:opacity-60"
            >
              {isSubmittingAvailability ? (
                <RefreshCw size={15} className="animate-spin" aria-hidden="true" />
              ) : (
                <CheckCircle2 size={15} aria-hidden="true" />
              )}
              <span>{isSubmittingAvailability ? "Submitting..." : "Submit / Finished"}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isUnsubmitting}
              onClick={handleUnsubmitAvailability}
              style={{
                bottom: "calc(max(1.25rem, env(safe-area-inset-bottom)) + 48px)",
                right: "max(1.25rem, env(safe-area-inset-right))",
              }}
              className="fixed z-40 btn-press hidden md:inline-flex items-center gap-gutter-xs min-h-[40px] sm:min-h-0 px-gutter-lg py-gutter-sm rounded bg-surface-lowest text-on-surface font-label text-label-lg shadow-lg border border-outline hover:bg-surface-low disabled:opacity-60"
            >
              {isUnsubmitting ? (
                <RefreshCw size={15} className="animate-spin" aria-hidden="true" />
              ) : (
                <RotateCcw size={15} aria-hidden="true" />
              )}
              <span>{isUnsubmitting ? "Opening..." : "Unsubmit"}</span>
            </button>
          ),
          document.body
        )}

      {/* Mobile Bottom-Right Menu & Action Dock (md:hidden) */}
      <MobileCalendarMenu
        isHost={isHost}
        canEdit={canEdit}
        effectiveCanEdit={effectiveCanEdit}
        roomPermission={roomPermission}
        onPermissionModeChange={onPermissionModeChange}
        activeBrush={activeBrush}
        onSelectBrush={setActiveBrush}
        onAddBlock={() =>
          initModalNew(defaultModalDate, defaultStartHour * 60, (defaultStartHour + 1) * 60)
        }
        undoCount={undoStack.length}
        lastUndoLabel={undoStack.length > 0 ? undoStack[undoStack.length - 1].label : undefined}
        isUndoing={isUndoing}
        isSaving={isSaving}
        onUndo={() => void handleUndoCalendar()}
        onOpenAppleModal={() => setAppleModalOpen(true)}
        isSyncingGoogle={isSyncingGoogle}
        onSyncGoogle={handleSyncGoogleCalendarClick}
        showGoogleSplit={showGoogleSplit}
        onToggleGoogleSplit={toggleGoogleSplitView}
        dateSpanLabel={dateSpanLabel}
        canPrevWeek={currentWeekOffset > 0}
        canNextWeek={hasNextWeek}
        onJumpToToday={handleJumpToToday}
        onPrevWeek={() => setCurrentWeekOffset((prev) => Math.max(0, prev - 1))}
        onNextWeek={() => setCurrentWeekOffset((prev) => prev + 1)}
        viewLayout={viewLayout}
        onChangeViewLayout={setViewLayout}
        displayTimeZone={displayTimeZone}
        timeZoneOptions={timeZoneOptions}
        onChangeTimeZone={setCustomTimeZone}
        timeFormat={timeFormat}
        onSetTimeFormat={setTimeFormatAndPersist}
        isSubmittingAvailability={isSubmittingAvailability}
        isUnsubmitting={isUnsubmitting}
        onSubmitAvailability={handleSubmitAvailability}
        onUnsubmitAvailability={handleUnsubmitAvailability}
      />

      {/* Read-Only Slot Details Drawer (View Mode) */}
      <SlotDetailsDrawer
        slot={effectiveCanEdit ? null : inspectedSlot}
        timeZoneLabel={utcOffsetLabel}
        timeFormat={timeFormat}
        canEdit={canEdit}
        onClose={() => {
          setInspectedSlot(null);
          setSelectedSlotKey(null);
        }}
        onEnterEditMode={handleUnsubmitAvailability}
      />

      {/* Block Editor Modal */}
      {isModalOpen && effectiveCanEdit && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-gutter-lg animate-backdrop-enter"
          onClick={(e) => {
            if (e.target === e.currentTarget) handleCloseModal();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="block-editor-modal-title"
            className="animate-dialog-enter bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg w-full max-w-md max-h-[90dvh] overflow-y-auto shadow-lg flex flex-col gap-gutter-md"
          >
            <header className="flex items-center justify-between pb-gutter-sm border-b border-outline-variant">
              <div className="flex items-center gap-gutter-xs">
                <Clock size={16} className="text-primary" aria-hidden="true" />
                <h3
                  id="block-editor-modal-title"
                  className="font-headline text-headline-md text-on-surface"
                >
                  {editingBlockId ? "Adjust Availability Block" : "Add Availability Block"}
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCloseModal}
                className="w-9 h-9 sm:w-8 sm:h-8 rounded border border-outline-variant text-on-surface-variant flex items-center justify-center hover:bg-surface-low"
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
                  [
                    "green",
                    "Available",
                    CheckCircle2,
                    "bg-green-600 text-white border-green-600",
                  ],
                  [
                    "orange",
                    "Maybe",
                    Clock,
                    "bg-yellow-400 text-yellow-950 border-yellow-500",
                  ],
                  [
                    "red",
                    "Busy",
                    Ban,
                    "bg-red-600 text-white border-red-600",
                  ],
                ] as [BlockStatus, string, typeof CheckCircle2, string][]
              ).map(([col, label, Icon, activeCls]) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => setModalColor(col)}
                  className={`btn-press inline-flex items-center justify-center gap-1.5 py-gutter-xs px-gutter-sm rounded border font-label text-label-lg ${
                    modalColor === col
                      ? activeCls
                      : "bg-surface-low text-on-surface-variant border-outline-variant hover:text-on-surface"
                  }`}
                >
                  <Icon size={14} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <div className="flex items-center justify-between gap-gutter-sm">
                <label
                  htmlFor="block-modal-date"
                  className="font-label text-label-sm text-on-surface-variant"
                >
                  DATE
                </label>
                {/^\d{4}-\d{2}-\d{2}$/.test(modalDate) &&
                  !Number.isNaN(new Date(`${modalDate}T00:00:00`).getTime()) && (
                    <span className="font-mono text-mono-sm text-on-surface-variant">
                      {new Date(`${modalDate}T00:00:00`).toLocaleDateString(undefined, {
                        weekday: "short",
                        month: "short",
                        day: "numeric",
                      })}
                    </span>
                  )}
              </div>
              <input
                id="block-modal-date"
                type="date"
                value={modalDate}
                min={startDate || undefined}
                max={endDate || undefined}
                onChange={(e) => setModalDate(e.target.value)}
                className="w-full rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-xs font-mono text-mono-md text-on-surface"
              />
            </div>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <div className="flex flex-col gap-gutter-xs">
                <label
                  htmlFor="block-modal-start"
                  className="font-label text-label-sm text-on-surface-variant"
                >
                  START
                </label>
                <input
                  id="block-modal-start"
                  type="time"
                  step="60"
                  value={modalStart}
                  onChange={(e) => setModalStart(e.target.value)}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-xs font-mono text-mono-md text-on-surface"
                />
              </div>
              <div className="flex flex-col gap-gutter-xs">
                <label
                  htmlFor="block-modal-end"
                  className="font-label text-label-sm text-on-surface-variant"
                >
                  END
                </label>
                <input
                  id="block-modal-end"
                  type="time"
                  step="60"
                  value={modalEnd}
                  onChange={(e) => setModalEnd(e.target.value)}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-xs font-mono text-mono-md text-on-surface"
                />
              </div>
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <label
                htmlFor="block-modal-note"
                className="font-label text-label-sm text-on-surface-variant"
              >
                CUSTOM NOTE (OPTIONAL)
              </label>
              <input
                id="block-modal-note"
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
            role="dialog"
            aria-modal="true"
            aria-labelledby="gcal-privacy-modal-title"
            className="animate-dialog-enter bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg w-full max-w-md max-h-[90dvh] overflow-y-auto shadow-lg flex flex-col gap-gutter-md"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <span className="font-label text-label-sm text-on-surface-variant">
                PRIVACY BY DEFAULT
              </span>
              <h2
                id="gcal-privacy-modal-title"
                className="font-headline text-headline-md text-on-surface"
              >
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
            className="animate-dialog-enter bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg w-full max-w-md max-h-[90dvh] overflow-y-auto shadow-lg flex flex-col gap-gutter-md"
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
                className="w-9 h-9 sm:w-8 sm:h-8 rounded border border-outline-variant text-on-surface-variant flex items-center justify-center hover:bg-surface-low"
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
