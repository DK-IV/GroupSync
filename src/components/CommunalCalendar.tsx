"use client";

import { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { supabase } from "@/utils/supabase";
import type { BlockStatus } from "@/types/groupsync";
import { Calendar, RefreshCw, X, Clock, Lock } from "lucide-react";

// --- Time Constants & Helpers ---
const PIXELS_PER_HOUR = 60;
const PIXELS_PER_MIN = PIXELS_PER_HOUR / 60;
const SNAP_MINS = 15;
const SNAP_PIXELS = SNAP_MINS * PIXELS_PER_MIN;

const COLOR_MAP = {
  green: "var(--neon-lime, #86efac)",
  orange: "var(--neon-amber, #fbbf24)",
  red: "var(--neon-red, #fb7185)",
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
    const h = Math.floor(clamped / 60).toString().padStart(2, "0");
    const min = (clamped % 60).toString().padStart(2, "0");
    return `${h}:${min}`;
  };
  return `${parse(startMins)} – ${parse(endMins)}`;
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

type BlockMap = Record<
  BlockStatus,
  { names: Set<string>; isLocal: boolean; localId?: string; localNote?: string }
>;

type GoogleCalendarEvent = {
  id: string;
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
};

export default function CommunalCalendar({
  eventId,
  participantId,
  startDate,
  endDate,
  canEdit = true,
}: {
  eventId: string;
  participantId: string;
  startDate?: string;
  endDate?: string;
  canEdit?: boolean;
}) {
  // Pagination
  const [currentWeekOffset, setCurrentWeekOffset] = useState(0);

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
  const [localUserName, setLocalUserName] = useState("You");

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [modalDate, setModalDate] = useState("");
  const [modalStart, setModalStart] = useState("");
  const [modalEnd, setModalEnd] = useState("");
  const [modalColor, setModalColor] = useState<BlockStatus>("green");
  const [modalNote, setModalNote] = useState("");

  const [isSaving, setIsSaving] = useState(false);
  const [isSyncingGoogle, setIsSyncingGoogle] = useState(false);
  const [syncPrivacyPromptOpen, setSyncPrivacyPromptOpen] = useState(false);

  const gridRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const dragState = useRef({ isDragging: false, startY: 0, currentY: 0, date: "" });

  // Agenda Sync State
  const [agendaDate, setAgendaDate] = useState<string | null>(null);
  const [agendaStart, setAgendaStart] = useState<string | null>(null);
  const [agendaEnd, setAgendaEnd] = useState<string | null>(null);

  // Scroll to 7 AM on mount
  useEffect(() => {
    if (gridRef.current) {
      gridRef.current.scrollTop = 7 * PIXELS_PER_HOUR;
    }
  }, []);

  const fetchCalendarData = useCallback(async () => {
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

    const { data: me } = await supabase
      .from("participants")
      .select("guest_name, users(display_name)")
      .eq("id", participantId)
      .maybeSingle();

    const meUser = me?.users as { display_name?: string } | { display_name?: string }[] | null;
    const myJoinedName = Array.isArray(meUser) ? meUser[0]?.display_name : meUser?.display_name;
    const myName = myJoinedName || me?.guest_name || "You";
    setLocalUserName(`${myName} (You)`);

    const { data: blocks } = await supabase
      .from("calendar_blocks")
      .select("*, participants(guest_name, users(display_name))")
      .eq("event_id", eventId);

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
  }, [eventId, participantId]);

  // Fetch DB & Realtime Sync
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
        { event: "UPDATE", schema: "public", table: "events", filter: `id=eq.${eventId}` },
        () => {
          fetchCalendarData();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [eventId, fetchCalendarData]);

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
      ghostRef.current.style.left = "0";
      ghostRef.current.style.right = "0";
      ghostRef.current.style.background = "rgba(26, 115, 232, 0.3)";
      ghostRef.current.style.border = "1px solid #1a73e8";
      ghostRef.current.style.borderRadius = "4px";
      ghostRef.current.style.padding = "4px 8px";
      ghostRef.current.style.fontSize = "12px";
      ghostRef.current.style.color = "#1a73e8";
      ghostRef.current.style.fontWeight = "500";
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

    dragState.current.currentY = Math.max(0, Math.min(1440, Math.round(dropY / SNAP_PIXELS) * SNAP_PIXELS));

    const top = Math.min(dragState.current.startY, dragState.current.currentY);
    const height = Math.abs(dragState.current.currentY - dragState.current.startY);

    ghostRef.current.style.top = `${top}px`;
    ghostRef.current.style.height = `${height}px`;
    ghostRef.current.innerHTML = `<span>${formatTimeRange(top, top + height)}</span>`;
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

    if (ghostRef.current) ghostRef.current.innerHTML = `<span>${formatTimeRange(top, top + height)}</span>`;

    initModalNew(dragState.current.date, top, top + height);
  };

  const mToHM = (mins: number) => {
    const clamped = Math.max(0, Math.min(1439, Math.round(mins)));
    const h = Math.floor(clamped / 60).toString().padStart(2, "0");
    const m = (clamped % 60).toString().padStart(2, "0");
    return `${h}:${m}`;
  };

  // --- Modal Configuration Flow ---
  const initModalNew = (dateStr: string, startMins: number, endMins: number) => {
    if (!canEdit) return;
    const safeStart = Math.max(0, Math.min(1425, startMins));
    const safeEnd = Math.max(safeStart + 15, Math.min(1439, endMins));
    setEditingBlockId(null);
    setModalDate(dateStr);
    setModalStart(mToHM(safeStart));
    setModalEnd(mToHM(safeEnd));
    setModalColor("green");
    setModalNote("");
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
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    if (ghostRef.current) ghostRef.current.style.display = "none";
  };

  const HMToIsoStr = (dateStr: string, mins: number) => {
    const d = new Date(`${dateStr}T00:00:00`);
    d.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
    return d.toISOString();
  };

  // --- Core Supabase Sync ---
  const handleSaveDatabaseSync = async (blocksToSave: RawBlock[] = allBlocks) => {
    if (!canEdit) return;
    setIsSaving(true);
    try {
      await supabase
        .from("calendar_blocks")
        .delete()
        .eq("event_id", eventId)
        .eq("participant_id", participantId);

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
      console.error(err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleApplyModal = () => {
    if (!canEdit) return;
    if (!modalStart || !modalEnd) {
      alert("Please enter valid start and end times.");
      return;
    }

    const [sh, sm] = modalStart.split(":").map(Number);
    const [eh, em] = modalEnd.split(":").map(Number);
    const startMins = sh * 60 + sm;
    const endMins = eh * 60 + em;

    if (Number.isNaN(startMins) || Number.isNaN(endMins)) {
      alert("Please enter valid start and end times.");
      return;
    }

    if (endMins <= startMins) {
      alert("End time must be after Start time.");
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
        const wantsToLink = window.confirm(
          "You need to securely connect your Google account to sync your calendar. Click OK to be redirected to Google for authorization."
        );
        if (wantsToLink) {
          const {
            data: { user },
          } = await supabase.auth.getUser();
          const isLinked = user?.identities?.some((id) => id.provider === "google");

          if (isLinked) {
            const { error } = await supabase.auth.signInWithOAuth({
              provider: "google",
              options: {
                scopes: "https://www.googleapis.com/auth/calendar.readonly",
                redirectTo: window.location.href,
                queryParams: { prompt: "consent" },
              },
            });
            if (error) alert("Failed to re-authenticate Google connection: " + error.message);
          } else {
            const { error } = await supabase.auth.linkIdentity({
              provider: "google",
              options: {
                scopes: "https://www.googleapis.com/auth/calendar.readonly",
                redirectTo: window.location.href,
              },
            });
            if (error) alert("Failed to link Google connection: " + error.message);
          }
        }
        return;
      }

      setSyncPrivacyPromptOpen(true);
    } catch (err) {
      console.error("Failed to start sync:", err);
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
      if (!providerToken) throw new Error("Missing provider token during final sync.");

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
        if (res.status === 401) {
          alert(
            "Your Google Calendar connection has expired (1 hour limit). Please log out and log back in to sync."
          );
          return;
        }
        let errorDetails = "";
        try {
          const errBody = await res.json();
          errorDetails = errBody?.error?.message || JSON.stringify(errBody);
        } catch {
          errorDetails = await res.text();
        }
        throw new Error(`Google API responded with status ${res.status}: ${errorDetails}`);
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
          // All-day / multi-day date-only events: parse in local midnight and split per day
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
        alert("No events found in this timeframe on your Google Calendar.");
        return;
      }

      // Deduplicate against previously synced Google Calendar blocks stored in DB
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
      handleSaveDatabaseSync(newBlocks);
    } catch (err: unknown) {
      console.error("Failed to sync GCAL:", err);
      const msg = err instanceof Error ? err.message : "Unknown error";
      alert("Failed to sync with Google Calendar: " + msg);
    } finally {
      setIsSyncingGoogle(false);
    }
  };

  // --- Complex Visualization Logic ---
  const renderDayColumn = (dateIso: string) => {
    const dayStartMs = new Date(`${dateIso}T00:00:00`).getTime();
    const dayEndMs = dayStartMs + 86400000;

    // Collect blocks overlapping this local day [00:00, 24:00)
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
    let currentGroup: { key: string; startIdx: number; endIdx: number; data: BlockMap } | null = null;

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

    return (
      <div
        className="day-column"
        key={dateIso}
        data-date={dateIso}
        onPointerDown={(e) => handlePointerDown(e, dateIso)}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        style={{
          flex: 1,
          height: "1440px",
          borderRight: "1px solid var(--subtle-gray)",
          position: "relative",
          backgroundSize: "100% 60px",
          touchAction: "none",
          backgroundImage: "linear-gradient(to bottom, var(--border-subtle) 1px, transparent 1px)",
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
                left: "1px",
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
                const isLocalBorder = isLocal
                  ? "1px solid rgba(255,255,255,0.9)"
                  : "1px solid transparent";
                const bgCol = COLOR_MAP[col];

                return (
                  <div
                    key={col}
                    className="event-piece animate-in shadow-[0_0_10px_rgba(0,0,0,0.5)]"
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
                    style={{
                      flex: 1,
                      background: bgCol,
                      borderRadius: "2px",
                      padding: "4px 6px",
                      overflow: "hidden",
                      pointerEvents: isClickable ? "auto" : "none",
                      cursor: isClickable ? "pointer" : "default",
                      border: isLocalBorder,
                      animation: "fadeOpac 0.2s",
                    }}
                    title={bData.localNote || ""}
                  >
                    <div
                      style={{
                        fontWeight: 800,
                        fontSize: "11px",
                        color: col === "green" || col === "orange" ? "black" : "white",
                        marginBottom: "2px",
                        textTransform: "uppercase",
                        letterSpacing: "1px",
                      }}
                    >
                      {col === "green" ? "Free" : col === "orange" ? "Maybe" : "Busy"}
                    </div>
                    <div
                      style={{
                        fontSize: "10px",
                        opacity: 0.9,
                        color: col === "green" || col === "orange" ? "black" : "white",
                        lineHeight: 1.2,
                        fontWeight: 500,
                      }}
                    >
                      {Array.from(bData.names).join(", ")}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}

        {/* Finalised Agenda Overlay (Gold Gradient) */}
        {agendaDate === dateIso && agendaStart && agendaEnd && (
          <div
            style={{
              position: "absolute",
              left: "-4px",
              right: "-4px",
              top: `${(() => {
                const [h, m] = agendaStart.split(":").map(Number);
                return (h * 60 + (m || 0)) * (PIXELS_PER_HOUR / 60);
              })()}px`,
              height: `${(() => {
                const [sh, sm] = agendaStart.split(":").map(Number);
                const [eh, em] = agendaEnd.split(":").map(Number);
                return Math.max(20, (eh * 60 + (em || 0) - (sh * 60 + (sm || 0))) * (PIXELS_PER_HOUR / 60));
              })()}px`,
              zIndex: 10,
              border: "2px dashed #fbbf24",
              borderRadius: "8px",
              background:
                "linear-gradient(135deg, rgba(251, 191, 36, 0.3) 0%, rgba(245, 158, 11, 0.4) 100%)",
              boxShadow: "0 0 20px rgba(245, 158, 11, 0.3)",
              pointerEvents: "none",
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <div
              style={{
                background: "var(--bg-surface)",
                border: "1px solid #fbbf24",
                color: "#fbbf24",
                padding: "4px 12px",
                borderRadius: "12px",
                fontWeight: "bold",
                fontSize: "0.85rem",
                backdropFilter: "blur(4px)",
                boxShadow: "0 4px 6px rgba(0,0,0,0.3)",
              }}
            >
              Finalised Agenda Time
            </div>
          </div>
        )}
      </div>
    );
  };

  const todayIso = formatObjToIsoDate(new Date());
  const defaultModalDate = days.some((d) => formatObjToIsoDate(d) === todayIso)
    ? todayIso
    : formatObjToIsoDate(days[0]);
  const defaultStartHour = Math.min(22, new Date().getHours() + 1);

  return (
    <div
      className="glass-panel animate-in"
      style={{
        padding: "0 0 0 0",
        display: "flex",
        flexDirection: "column",
        background: "var(--bg-base)",
        overflow: "hidden",
        borderRadius: "12px",
        border: "1px solid var(--border-subtle)",
      }}
    >
      {/* Action Header */}
      <div
        style={{
          padding: "16px",
          borderBottom: "1px solid var(--border-subtle)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          background: "var(--subtle-gray)",
          flexWrap: "wrap",
          gap: "12px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          {canEdit ? (
            <>
              <button
                className="btn-outline !px-4 !py-2 !text-sm"
                onClick={() =>
                  initModalNew(
                    defaultModalDate,
                    defaultStartHour * 60,
                    (defaultStartHour + 1) * 60
                  )
                }
              >
                + Create Event
              </button>

              <button
                className="btn-outline !px-4 !py-2 !text-sm !bg-[#4285F4]/10 hover:!bg-[#4285F4]/20 !border-[#4285F4]/40 !text-[#4285F4]"
                disabled={isSyncingGoogle}
                onClick={handleSyncGoogleCalendarClick}
                style={{ cursor: isSyncingGoogle ? "wait" : "pointer" }}
              >
                {isSyncingGoogle ? (
                  <RefreshCw size={16} className="animate-spin" />
                ) : (
                  <Calendar size={16} />
                )}
                {isSyncingGoogle ? "Syncing..." : "Sync Google Calendar"}
              </button>
            </>
          ) : (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                padding: "6px 14px",
                borderRadius: "20px",
                background: "rgba(251, 191, 36, 0.12)",
                border: "1px solid rgba(251, 191, 36, 0.3)",
                color: "#fbbf24",
                fontSize: "0.85rem",
                fontWeight: 600,
              }}
            >
              <Lock size={14} /> View-only mode
            </div>
          )}

          <div style={{ display: "flex", gap: "4px", alignItems: "center", marginLeft: "12px" }}>
            <button
              disabled={currentWeekOffset === 0}
              onClick={() => setCurrentWeekOffset((prev) => Math.max(0, prev - 1))}
              style={{
                width: "32px",
                height: "32px",
                borderRadius: "50%",
                border: "1px solid var(--border-subtle)",
                background: "var(--subtle-gray)",
                color: currentWeekOffset === 0 ? "var(--text-muted)" : "var(--text-main)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: currentWeekOffset === 0 ? "not-allowed" : "pointer",
              }}
            >
              &lt;
            </button>
            <button
              disabled={!hasNextWeek}
              onClick={() => setCurrentWeekOffset((prev) => prev + 1)}
              style={{
                width: "32px",
                height: "32px",
                borderRadius: "50%",
                border: "1px solid var(--border-subtle)",
                background: "var(--subtle-gray)",
                color: !hasNextWeek ? "var(--text-muted)" : "var(--text-main)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: !hasNextWeek ? "not-allowed" : "pointer",
              }}
            >
              &gt;
            </button>
          </div>
        </div>

        <div style={{ display: "flex", gap: "1rem", alignItems: "center", minHeight: "36px" }}>
          {isSaving && (
            <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "var(--text-muted)", fontSize: "0.85rem" }}>
              <RefreshCw size={14} className="animate-spin" /> Saving to cloud...
            </div>
          )}
        </div>
      </div>

      {/* Grid Container */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          height: "500px",
          overflowY: "auto",
          overflowX: "auto",
          position: "relative",
        }}
        ref={gridRef}
      >
        {/* Headers Row (Sticky Top) */}
        <div
          style={{
            display: "flex",
            position: "sticky",
            top: 0,
            zIndex: 10,
            background: "var(--bg-base)",
            width: "100%",
            minWidth: "min-content",
          }}
        >
          {/* Top-Left Corner */}
          <div
            style={{
              width: "60px",
              minWidth: "60px",
              borderRight: "1px solid var(--border-subtle)",
              borderBottom: "1px solid var(--border-subtle)",
              position: "sticky",
              left: 0,
              background: "var(--bg-base)",
              zIndex: 11,
            }}
          ></div>

          {/* Day Headers */}
          <div
            style={{
              display: "flex",
              flex: 1,
              minWidth: "700px",
              borderBottom: "1px solid var(--subtle-gray)",
            }}
            className="bg-dashboard-bg"
          >
            {days.map((d) => {
              const isToday = d.toDateString() === new Date().toDateString();
              return (
                <div
                  key={d.toISOString()}
                  style={{
                    flex: 1,
                    textAlign: "center",
                    borderRight: "1px solid var(--subtle-gray)",
                    fontSize: "12px",
                    color: "var(--text-muted)",
                    textTransform: "uppercase",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "center",
                    padding: "4px 0",
                    height: "50px",
                    fontWeight: "700",
                    fontFamily: "sans-serif",
                    letterSpacing: "1px",
                  }}
                >
                  <span style={{ color: isToday ? "var(--neon-blue, #00e5ff)" : "inherit", lineHeight: 1 }}>
                    {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]}
                  </span>
                  <span
                    style={{
                      fontSize: "20px",
                      color: isToday ? "black" : "var(--text-main)",
                      background: isToday ? "var(--neon-blue, #00e5ff)" : "transparent",
                      borderRadius: "50%",
                      width: "28px",
                      height: "28px",
                      display: "inline-flex",
                      justifyContent: "center",
                      alignItems: "center",
                      margin: "2px auto 0",
                      lineHeight: 1,
                    }}
                  >
                    {d.getDate()}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Body Row */}
        <div style={{ display: "flex", flex: 1, width: "100%", minWidth: "min-content" }}>
          {/* Time Gutter */}
          <div
            style={{
              width: "60px",
              minWidth: "60px",
              borderRight: "1px solid var(--border-subtle)",
              position: "sticky",
              left: 0,
              background: "var(--bg-base)",
              zIndex: 5,
            }}
          >
            {hours.map((h) => (
              <div
                key={h}
                style={{
                  height: "60px",
                  textAlign: "right",
                  paddingRight: "8px",
                  color: "var(--text-muted)",
                  fontSize: "11px",
                  transform: "translateY(-7px)",
                  position: "relative",
                }}
              >
                {h === 0 ? "" : `${h % 12 || 12} ${h >= 12 ? "PM" : "AM"}`}
              </div>
            ))}
          </div>

          {/* Day Columns */}
          <div style={{ display: "flex", flex: 1, minWidth: "700px", position: "relative" }}>
            {days.map((d) => renderDayColumn(formatObjToIsoDate(d)))}
          </div>
        </div>
      </div>

      {/* Block Editor Modal */}
      {isModalOpen && canEdit && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "rgba(0,0,0,0.6)",
            backdropFilter: "blur(4px)",
            zIndex: 1000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) handleCloseModal();
          }}
        >
          <div
            className="glass-panel animate-in"
            style={{
              padding: "1.5rem",
              width: "90%",
              maxWidth: "420px",
              position: "relative",
              display: "flex",
              flexDirection: "column",
              gap: "1.2rem",
              background: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
              borderRadius: "12px",
              boxShadow: "0 24px 38px 3px rgba(0,0,0,0.4)",
            }}
          >
            <button
              onClick={handleCloseModal}
              style={{
                position: "absolute",
                top: 15,
                right: 15,
                background: "transparent",
                border: "none",
                color: "var(--text-muted)",
                cursor: "pointer",
              }}
            >
              <X size={18} />
            </button>

            <h3
              style={{
                margin: 0,
                color: "var(--text-main)",
                fontSize: "1.2rem",
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              {editingBlockId ? "Edit Block" : "Time Scheduler"} <Clock size={16} />
            </h3>

            {/* Status Type */}
            <div style={{ display: "flex", gap: "0.5rem" }}>
              {([["green", "Free"], ["orange", "Maybe"], ["red", "Busy"]] as [BlockStatus, string][]).map(
                ([col, label]) => (
                  <button
                    key={col}
                    onClick={() => setModalColor(col)}
                    style={{
                      flex: 1,
                      padding: "8px",
                      borderRadius: "8px",
                      border:
                        modalColor === col ? "2px solid var(--text-main)" : "2px solid transparent",
                      background: COLOR_MAP[col],
                      color: col === "red" ? "#fff" : "#000",
                      cursor: "pointer",
                      fontWeight: 600,
                      transition: "0.2s",
                    }}
                  >
                    {label}
                  </button>
                )
              )}
            </div>

            {/* Time Setup */}
            <div style={{ display: "flex", gap: "1rem" }}>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "4px" }}>
                <label style={{ fontSize: "0.75rem", color: "var(--text-muted)", textTransform: "uppercase" }}>
                  Start
                </label>
                <input
                  type="time"
                  step="60"
                  style={{
                    border: "1px solid var(--border-subtle)",
                    background: "var(--subtle-gray)",
                    padding: "10px",
                    borderRadius: "4px",
                    color: "var(--text-main)",
                  }}
                  value={modalStart}
                  onChange={(e) => setModalStart(e.target.value)}
                />
              </div>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "4px" }}>
                <label style={{ fontSize: "0.75rem", color: "var(--text-muted)", textTransform: "uppercase" }}>
                  End
                </label>
                <input
                  type="time"
                  step="60"
                  style={{
                    border: "1px solid var(--border-subtle)",
                    background: "var(--subtle-gray)",
                    padding: "10px",
                    borderRadius: "4px",
                    color: "var(--text-main)",
                  }}
                  value={modalEnd}
                  onChange={(e) => setModalEnd(e.target.value)}
                />
              </div>
            </div>

            {/* Note area */}
            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <label style={{ fontSize: "0.75rem", color: "var(--text-muted)", textTransform: "uppercase" }}>
                Notes (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Call me if absolutely needed"
                value={modalNote}
                onChange={(e) => setModalNote(e.target.value)}
                style={{
                  border: "1px solid var(--border-subtle)",
                  background: "var(--subtle-gray)",
                  padding: "10px",
                  borderRadius: "4px",
                  color: "var(--text-main)",
                }}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", marginTop: "0.5rem" }}>
              {editingBlockId ? (
                <button
                  onClick={handleDeleteLocal}
                  style={{
                    background: "transparent",
                    color: "#fca5a5",
                    border: "none",
                    cursor: "pointer",
                    fontSize: "0.9rem",
                  }}
                >
                  Delete Block
                </button>
              ) : (
                <div></div>
              )}
              <div style={{ display: "flex", gap: "0.5rem", marginLeft: "auto" }}>
                <button
                  onClick={handleCloseModal}
                  style={{
                    background: "transparent",
                    border: "1px solid var(--border-subtle)",
                    padding: "8px 12px",
                    borderRadius: "8px",
                    color: "var(--text-main)",
                    cursor: "pointer",
                    fontSize: "0.9rem",
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleApplyModal}
                  className="btn-primary"
                  style={{ padding: "8px 16px", borderRadius: "8px", fontSize: "0.9rem" }}
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {syncPrivacyPromptOpen && canEdit && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(0,0,0,0.7)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: "20px",
          }}
          onClick={() => setSyncPrivacyPromptOpen(false)}
        >
          <div
            style={{
              background: "var(--bg-surface)",
              padding: "32px",
              borderRadius: "16px",
              width: "100%",
              maxWidth: "450px",
              border: "1px solid var(--border-subtle)",
              boxShadow: "0 25px 50px -12px rgba(0,0,0,0.5)",
              animation: "slideUpFade 0.2s ease-out",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                margin: "0 0 16px 0",
                color: "var(--text-main)",
                fontSize: "1.25rem",
              }}
            >
              Calendar Privacy Settings
            </h2>
            <p style={{ color: "var(--text-muted)", fontSize: "1rem", lineHeight: 1.5, marginBottom: "24px" }}>
              Do you want to include the real event titles on the grid? <br />
              <br />
              • <strong>Yes</strong>: Share the titles (e.g. &apos;Doctor Appointment&apos;).
              <br />
              • <strong>No</strong>: Keep them completely anonymous (&apos;Busy&apos;).
            </p>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "12px", marginTop: "1rem" }}>
              <button
                onClick={() => performGcalSync(false)}
                className="btn-outline !rounded-lg !px-6 !py-2.5"
              >
                No
              </button>
              <button
                onClick={() => performGcalSync(true)}
                style={{
                  background: "var(--accent-primary)",
                  border: "1px solid var(--accent-primary)",
                  color: "#fff",
                  padding: "10px 24px",
                  borderRadius: "8px",
                  cursor: "pointer",
                  fontWeight: 500,
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                Yes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
