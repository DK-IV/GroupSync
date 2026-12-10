"use client";

import { useEffect, useState, useCallback, useRef, useMemo, useSyncExternalStore } from "react";
import { supabase } from "@/utils/supabase";
import { isSafeHttpUrl, sanitizeHttpUrl } from "@/utils/urlSafety";
import { ensureUserProfile } from "@/utils/userProfile";
import { formatAppError } from "@/utils/errorMessages";
import { useToast } from "@/components/ToastProvider";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState } from "@/components/EmptyState";
import { DashboardSkeleton } from "@/components/TerminalSkeletons";
import { BackButton } from "@/components/BackButton";
import type { EventRecord, PermissionLevel } from "@/types/groupsync";
import { User } from "@supabase/supabase-js";
import {
  CandlestickChart,
  LogOut,
  Plus,
  Trash2,
  X,
  Edit2,
  Link2,
  ArrowRight,
  Check,
  Settings,
  CalendarPlus,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

const emptySubscribe = () => () => {};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "GS";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function DashboardPage() {
  const [user, setUser] = useState<User | null>(null);
  const [loadingSession, setLoadingSession] = useState(true);
  const [loadingEvents, setLoadingEvents] = useState(true);
  const [eventsLoadError, setEventsLoadError] = useState<string | null>(null);
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const router = useRouter();
  const createTitleRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

  const localTimezone = useSyncExternalStore(
    emptySubscribe,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Local",
    () => "UTC"
  );

  // Quick Create Form state (Right Rail)
  const [createTitle, setCreateTitle] = useState("");
  const [createStart, setCreateStart] = useState("");
  const [createEnd, setCreateEnd] = useState("");
  const [createPerm, setCreatePerm] = useState<PermissionLevel>("full_edit");
  const [createImageUrl, setCreateImageUrl] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createMenuState, setCreateMenuState] = useState<"closed" | "open" | "closing">("closed");
  const closeTimerRef = useRef<number | null>(null);
  const isCreateOpen = createMenuState === "open";
  const isCreateMounted = createMenuState !== "closed";
  const isCreateClosing = createMenuState === "closing";

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const openCreateMenu = useCallback(() => {
    clearCloseTimer();
    setCreateMenuState("open");
  }, [clearCloseTimer]);

  const closeCreateMenu = useCallback(() => {
    clearCloseTimer();
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setCreateMenuState("closed");
      return;
    }
    setCreateMenuState("closing");
    closeTimerRef.current = window.setTimeout(() => {
      setCreateMenuState("closed");
      closeTimerRef.current = null;
    }, 180);
  }, [clearCloseTimer]);

  const toggleCreateMenu = useCallback(() => {
    if (createMenuState === "open") {
      closeCreateMenu();
    } else {
      openCreateMenu();
    }
  }, [createMenuState, closeCreateMenu, openCreateMenu]);

  // Edit Modal state
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editStart, setEditStart] = useState("");
  const [editEnd, setEditEnd] = useState("");
  const [editImageUrl, setEditImageUrl] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete Confirm Dialog state
  const [deletingEvent, setDeletingEvent] = useState<EventRecord | null>(null);
  const [deletingLoading, setDeletingLoading] = useState(false);

  const openEditModal = (ev: EventRecord) => {
    setEditError(null);
    setEditingEventId(ev.id);
    setEditTitle(ev.title || "");
    setEditStart(ev.start_date || "");
    setEditEnd(ev.end_date || "");
    setEditImageUrl(ev.image_url || "");
  };

  const fetchUserEvents = useCallback(async (userId: string) => {
    setLoadingEvents(true);
    setEventsLoadError(null);

    const { data, error } = await supabase
      .from("participants")
      .select("event_id, events(*)")
      .eq("user_id", userId);

    if (error) {
      setEventsLoadError(formatAppError(error, "Unable to load your planning sessions."));
      setLoadingEvents(false);
      return;
    }

    if (data) {
      const extractedEvents = data
        .map((p) => (Array.isArray(p.events) ? p.events[0] : p.events))
        .filter((ev): ev is EventRecord => Boolean(ev));
      setEvents(extractedEvents.reverse());
    }
    setLoadingEvents(false);
  }, []);

  useEffect(() => {
    const fetchSession = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (session) {
        if (session.user.is_anonymous) {
          router.push("/login");
          return;
        }
        setUser(session.user);
        setLoadingSession(false);
        await ensureUserProfile(session.user);
        fetchUserEvents(session.user.id);
      } else {
        router.push("/");
      }
    };

    fetchSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        setUser(null);
        router.push("/");
      } else if (session.user.is_anonymous) {
        setUser(null);
        router.push("/login");
      } else {
        setUser(session.user);
      }
    });

    return () => subscription.unsubscribe();
  }, [router, fetchUserEvents]);

  useEffect(() => {
    return () => clearCloseTimer();
  }, [clearCloseTimer]);

  useEffect(() => {
    if (!isCreateOpen) return;

    const focusTimer = window.setTimeout(() => {
      createTitleRef.current?.focus();
    }, 60);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeCreateMenu();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isCreateOpen, closeCreateMenu]);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
  };

  const confirmDeleteEvent = async () => {
    if (!user || !deletingEvent) return;
    setDeletingLoading(true);

    const { error } = await supabase
      .from("events")
      .delete()
      .eq("id", deletingEvent.id)
      .eq("host_id", user.id);

    setDeletingLoading(false);

    if (error) {
      toast({
        variant: "error",
        code: "DELETE_FAILED",
        title: "Could not delete session",
        description: formatAppError(error),
      });
      return;
    }

    const removedTitle = deletingEvent.title;
    setEvents((prev) => prev.filter((ev) => ev.id !== deletingEvent.id));
    setDeletingEvent(null);
    toast({
      variant: "success",
      title: "Session deleted",
      description: `"${removedTitle}" was permanently removed.`,
    });
  };

  const handleCopyInvite = async (eventId: string) => {
    const url = `${window.location.origin}/events/${eventId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(eventId);
      toast({
        variant: "success",
        code: "COPIED",
        title: "Invite link copied",
        description: "Share this link with guests so they can join without an account.",
      });
      setTimeout(() => setCopiedId((curr) => (curr === eventId ? null : curr)), 1800);
    } catch {
      toast({
        variant: "warning",
        code: "CLIPBOARD",
        title: "Clipboard access blocked",
        description: `Copy this link manually: ${url}`,
        durationMs: 8000,
      });
    }
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if (!user || !createTitle.trim() || !createStart || !createEnd) {
      setCreateError("Please enter an event title, start date, and end date.");
      return;
    }

    if (createEnd < createStart) {
      setCreateError("End date must be on or after the start date.");
      return;
    }

    const trimmedImg = createImageUrl.trim();
    if (trimmedImg && !isSafeHttpUrl(trimmedImg)) {
      setCreateError("Cover image URL must start with http:// or https://");
      return;
    }

    setCreating(true);
    try {
      const basePayload: {
        host_id: string;
        title: string;
        start_date: string;
        end_date: string;
        image_url?: string;
        default_permission?: PermissionLevel;
      } = {
        host_id: user.id,
        title: createTitle.trim(),
        start_date: createStart,
        end_date: createEnd,
        default_permission: createPerm,
      };

      const safeImg = sanitizeHttpUrl(trimmedImg);
      if (safeImg) {
        basePayload.image_url = safeImg;
      }

      let { data: evData, error } = await supabase
        .from("events")
        .insert([basePayload])
        .select();

      if (error && error.message.includes("default_permission")) {
        const fallbackPayload = { ...basePayload };
        delete fallbackPayload.default_permission;
        const retry = await supabase.from("events").insert([fallbackPayload]).select();
        evData = retry.data;
        error = retry.error;
      }

      if (error) {
        setCreateError(formatAppError(error, "Failed to create event."));
        return;
      }

      if (evData && evData[0]) {
        const newEventId = evData[0].id;
        await supabase.from("participants").insert([
          {
            event_id: newEventId,
            user_id: user.id,
            permission_level: "full_edit",
          },
        ]);

        try {
          await navigator.clipboard.writeText(`${window.location.origin}/events/${newEventId}`);
        } catch {
          // Clipboard optional
        }

        toast({
          variant: "success",
          title: "Session launched",
          description: "Invite link copied. Opening your planning room...",
        });
        router.push(`/events/${newEventId}`);
      }
    } finally {
      setCreating(false);
    }
  };

  const handleUpdateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setEditError(null);
    if (!user || !editingEventId || !editTitle.trim() || !editStart || !editEnd) {
      setEditError("Please fill out the title, start date, and end date.");
      return;
    }

    if (editEnd < editStart) {
      setEditError("End date must be on or after the start date.");
      return;
    }

    const trimmedImg = editImageUrl.trim();
    if (trimmedImg && !isSafeHttpUrl(trimmedImg)) {
      setEditError("Cover image URL must start with http:// or https://");
      return;
    }

    setSavingEdit(true);
    const payload = {
      title: editTitle.trim(),
      start_date: editStart,
      end_date: editEnd,
      image_url: sanitizeHttpUrl(trimmedImg),
    };

    const { error } = await supabase
      .from("events")
      .update(payload)
      .eq("id", editingEventId)
      .eq("host_id", user.id);

    setSavingEdit(false);

    if (error) {
      setEditError(formatAppError(error, "Failed to update event details."));
      return;
    }

    setEvents((prev) =>
      prev.map((ev) => (ev.id === editingEventId ? { ...ev, ...payload } : ev))
    );
    setEditingEventId(null);
    toast({
      variant: "success",
      title: "Session updated",
      description: `Saved changes to "${payload.title}".`,
    });
  };

  const handleInlinePermissionChange = async (eventId: string, newPerm: PermissionLevel) => {
    if (!user) return;
    const prevEvents = events;
    setEvents((prev) =>
      prev.map((ev) => (ev.id === eventId ? { ...ev, default_permission: newPerm } : ev))
    );

    const { error: partErr } = await supabase
      .from("participants")
      .update({ permission_level: newPerm })
      .eq("event_id", eventId)
      .neq("user_id", user.id);

    if (partErr) {
      setEvents(prevEvents);
      toast({
        variant: "error",
        code: "PERM_UPDATE_FAILED",
        title: "Failed to update guest permission",
        description: formatAppError(partErr),
      });
      return;
    }

    const { error: evErr } = await supabase
      .from("events")
      .update({ default_permission: newPerm })
      .eq("id", eventId)
      .eq("host_id", user.id);

    if (evErr && !evErr.message.includes("default_permission")) {
      console.warn("Could not update default_permission:", evErr.message);
    }

    toast({
      variant: "success",
      code: "MODE UPDATED",
      title: "Guest permission updated",
      description: `Set to ${
        newPerm === "full_edit"
          ? "Full Edit"
          : newPerm === "suggestion"
          ? "Suggestion Mode"
          : "View Only"
      }.`,
    });
  };

  const kpis = useMemo(() => {
    const planningCount = events.filter((e) => (e.status || "planning") === "planning").length;
    const lockedCount = events.length - planningCount;
    const hostedCount = user ? events.filter((e) => e.host_id === user.id).length : 0;
    const joinedCount = events.length - hostedCount;

    const sortedWithDates = events
      .filter((e) => Boolean(e.start_date))
      .sort((a, b) => (a.start_date || "").localeCompare(b.start_date || ""));
    const nextEvent = sortedWithDates[0] || events[0] || null;

    return { planningCount, lockedCount, hostedCount, joinedCount, nextEvent };
  }, [events, user]);

  if (loadingSession || !user) {
    return <DashboardSkeleton />;
  }

  const displayName = user.user_metadata?.full_name || user.email || "Guest";
  const initials = getInitials(displayName);

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      {/* Persistent Host Terminal Header */}
      <header className="sticky top-0 z-30 bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-md">
            <BackButton fallbackHref="/" />
            <Link href="/" className="flex items-center gap-gutter-sm">
              <div className="w-8 h-8 rounded bg-primary text-on-primary flex items-center justify-center">
                <CandlestickChart size={18} aria-hidden="true" />
              </div>
              <div className="flex flex-col">
                <span className="font-display text-title-sm text-on-surface leading-none">
                  GroupSync
                </span>
                <span className="font-mono text-mono-sm text-on-surface-variant">
                  HOST TERMINAL
                </span>
              </div>
            </Link>

            <div className="hidden sm:block h-6 w-px bg-outline-variant" />

            <div className="hidden sm:flex items-center gap-gutter-sm">
              <h1 className="font-headline text-headline-md text-on-surface">
                My Planning Sessions
              </h1>
              <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-status-open-container text-on-status-open-container font-mono text-mono-sm">
                LIVE WORKSPACE
              </span>
            </div>
          </div>

          <div className="flex items-center gap-gutter-sm">
            <Link
              href="/dashboard/settings"
              className="btn-press inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-xs rounded bg-surface-low border border-outline-variant hover:bg-surface-container"
              title="Account Settings"
            >
              <span className="w-6 h-6 rounded-full bg-primary text-on-primary font-label text-label-sm flex items-center justify-center">
                {initials}
              </span>
              <span className="hidden md:inline font-label text-label-lg text-on-surface max-w-[140px] truncate">
                {displayName}
              </span>
              <Settings size={14} className="text-on-surface-variant" aria-hidden="true" />
            </Link>

            <button
              type="button"
              onClick={handleSignOut}
              className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low"
            >
              <LogOut size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={toggleCreateMenu}
                aria-expanded={isCreateOpen}
                aria-haspopup="dialog"
                className="relative z-40 btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
              >
                <Plus
                  size={16}
                  aria-hidden="true"
                  className={`transition-transform duration-200 ${isCreateOpen ? "rotate-45" : ""}`}
                />
                <span>New Session</span>
              </button>

              {isCreateMounted && (
                <>
                  <div
                    aria-hidden="true"
                    onClick={closeCreateMenu}
                    className={`fixed inset-0 z-30 bg-black/20 ${
                      isCreateClosing
                        ? "animate-backdrop-exit pointer-events-none"
                        : "animate-backdrop-enter"
                    }`}
                  />
                  <section
                    role="dialog"
                    aria-label="Create New Session"
                    className={`fixed left-4 right-4 top-20 sm:absolute sm:left-auto sm:right-0 sm:top-[calc(100%+10px)] z-40 w-auto sm:w-[400px] max-h-[calc(100vh-6rem)] overflow-y-auto bg-surface-lowest border border-outline-variant rounded-md shadow-2xl p-gutter-lg flex flex-col gap-gutter-md ${
                      isCreateClosing
                        ? "animate-dropdown-exit pointer-events-none"
                        : "animate-dropdown-enter"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-gutter-sm">
                      <div>
                        <span className="font-label text-label-sm text-on-surface-variant">
                          LAUNCH WORKSPACE
                        </span>
                        <h2 className="font-headline text-headline-md text-on-surface">
                          Create New Session
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={closeCreateMenu}
                        aria-label="Close Create New Session menu"
                        className="btn-press p-1 rounded text-on-surface-variant hover:text-on-surface hover:bg-surface-container"
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    </div>

                    {createError && (
                      <div
                        role="alert"
                        className="rounded border border-status-busy bg-status-busy-container text-on-status-busy-container px-gutter-md py-gutter-xs font-body text-body-sm flex items-start gap-gutter-xs"
                      >
                        <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{createError}</span>
                      </div>
                    )}

                    <form onSubmit={handleCreateEvent} className="flex flex-col gap-gutter-md">
                      <div className="flex flex-col gap-gutter-xs">
                        <label
                          htmlFor="new-title"
                          className="font-label text-label-lg text-on-surface"
                        >
                          Event Title
                        </label>
                        <input
                          ref={createTitleRef}
                          id="new-title"
                          type="text"
                          required
                          placeholder="e.g., Q4 Team Offsite & Dinner"
                          value={createTitle}
                          onChange={(e) => setCreateTitle(e.target.value)}
                          className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-gutter-sm">
                        <div className="flex flex-col gap-gutter-xs">
                          <label
                            htmlFor="new-start"
                            className="font-label text-label-lg text-on-surface"
                          >
                            Start Date
                          </label>
                          <input
                            id="new-start"
                            type="date"
                            required
                            value={createStart}
                            onChange={(e) => setCreateStart(e.target.value)}
                            className="w-full rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-sm font-mono text-mono-sm text-on-surface"
                          />
                        </div>
                        <div className="flex flex-col gap-gutter-xs">
                          <label
                            htmlFor="new-end"
                            className="font-label text-label-lg text-on-surface"
                          >
                            End Date
                          </label>
                          <input
                            id="new-end"
                            type="date"
                            required
                            min={createStart || undefined}
                            value={createEnd}
                            onChange={(e) => setCreateEnd(e.target.value)}
                            className="w-full rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-sm font-mono text-mono-sm text-on-surface"
                          />
                        </div>
                      </div>

                      <div className="flex flex-col gap-gutter-xs">
                        <label
                          htmlFor="new-perm"
                          className="font-label text-label-lg text-on-surface"
                        >
                          Default Guest Permission
                        </label>
                        <select
                          id="new-perm"
                          value={createPerm}
                          onChange={(e) => setCreatePerm(e.target.value as PermissionLevel)}
                          className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface"
                        >
                          <option value="full_edit">Full Edit (Default)</option>
                          <option value="suggestion">Suggestion Mode</option>
                          <option value="view_only">View Only</option>
                        </select>
                      </div>

                      <div className="flex flex-col gap-gutter-xs">
                        <label
                          htmlFor="new-img"
                          className="font-label text-label-lg text-on-surface"
                        >
                          Cover Image URL (Optional)
                        </label>
                        <input
                          id="new-img"
                          type="url"
                          placeholder="https://images.unsplash.com/..."
                          value={createImageUrl}
                          onChange={(e) => setCreateImageUrl(e.target.value)}
                          className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={creating}
                        className="btn-press w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
                      >
                        <Link2 size={16} aria-hidden="true" />
                        <span>
                          {creating ? "Creating Session..." : "Create & Copy Invite Link"}
                        </span>
                      </button>
                    </form>
                  </section>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main 12-Column Host Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-xl py-gutter-lg grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start animate-terminal-enter">
        {/* Left Column: KPI Strip + Active Sessions Ledger (8 cols) */}
        <section className="lg:col-span-8 flex flex-col gap-gutter-md">
          {/* Host Metrics Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
            <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-md flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">
                ACTIVE SESSIONS
              </span>
              <span className="font-mono text-headline-lg text-on-surface tabular-nums">
                {loadingEvents ? "—" : events.length}
              </span>
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {loadingEvents
                  ? "Syncing ledger..."
                  : `${kpis.planningCount} planning · ${kpis.lockedCount} locked`}
              </span>
            </div>

            <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-md flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">
                HOSTED / JOINED
              </span>
              <span className="font-mono text-headline-lg text-on-surface tabular-nums">
                {loadingEvents ? "— / —" : `${kpis.hostedCount} / ${kpis.joinedCount}`}
              </span>
              <span className="font-mono text-mono-sm text-on-surface-variant">
                Owner vs. invited rooms
              </span>
            </div>

            <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-md flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">
                NEXT WINDOW
              </span>
              <span className="font-mono text-headline-lg text-on-surface tabular-nums truncate">
                {loadingEvents ? "—" : kpis.nextEvent?.start_date || "—"}
              </span>
              <span className="font-mono text-mono-sm text-on-surface-variant truncate">
                {loadingEvents
                  ? "Loading dates..."
                  : kpis.nextEvent?.title || "No scheduled sessions"}
              </span>
            </div>
          </div>

          {/* Sessions Ledger States: Loading -> Error -> Empty -> List */}
          {loadingEvents ? (
            <div className="flex flex-col gap-gutter-md">
              {[0, 1].map((i) => (
                <div
                  key={i}
                  className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md"
                >
                  <div className="flex items-start justify-between gap-gutter-md">
                    <div className="flex flex-col gap-gutter-xs flex-1">
                      <div className="skeleton-shimmer h-5 w-24 rounded-sm" />
                      <div className="skeleton-shimmer h-6 w-2/3 rounded-sm" />
                      <div className="skeleton-shimmer h-4 w-1/2 rounded-sm" />
                    </div>
                    <div className="skeleton-shimmer h-8 w-36 rounded" />
                  </div>
                </div>
              ))}
            </div>
          ) : eventsLoadError ? (
            <div className="bg-surface-lowest border border-status-busy rounded-md p-gutter-xl flex flex-col items-center text-center gap-gutter-md animate-terminal-enter">
              <div className="w-10 h-10 rounded-full bg-status-busy-container text-on-status-busy-container flex items-center justify-center">
                <AlertCircle size={20} aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-gutter-xs">
                <span className="font-mono text-mono-sm text-on-status-busy-container">
                  ERR_LOAD_SESSIONS
                </span>
                <h2 className="font-headline text-headline-md text-on-surface">
                  Unable to Load Planning Sessions
                </h2>
                <p className="font-body text-body-sm text-on-surface-variant max-w-md">
                  {eventsLoadError}
                </p>
              </div>
              <button
                type="button"
                onClick={() => fetchUserEvents(user.id)}
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          ) : events.length === 0 ? (
            <EmptyState
              icon={<CalendarPlus size={22} aria-hidden="true" />}
              kicker="SESSION LEDGER EMPTY"
              title="Launch Your First Planning Session"
              description="Click + New Session to launch a planning room, generate an invite link, sync calendars, rank ideas, and build a shared agenda."
              action={{
                label: "Start Creating Session →",
                onClick: openCreateMenu,
              }}
            >
              <div className="w-full max-w-md grid grid-cols-3 gap-gutter-xs pt-gutter-xs text-left">
                <div className="rounded bg-surface-low border border-outline-variant p-gutter-sm">
                  <div className="font-mono text-mono-sm text-primary">01</div>
                  <div className="font-body text-body-sm text-on-surface">Set date range</div>
                </div>
                <div className="rounded bg-surface-low border border-outline-variant p-gutter-sm">
                  <div className="font-mono text-mono-sm text-primary">02</div>
                  <div className="font-body text-body-sm text-on-surface">Share invite URL</div>
                </div>
                <div className="rounded bg-surface-low border border-outline-variant p-gutter-sm">
                  <div className="font-mono text-mono-sm text-primary">03</div>
                  <div className="font-body text-body-sm text-on-surface">Lock best agenda</div>
                </div>
              </div>
            </EmptyState>
          ) : (
            <div className="flex flex-col gap-gutter-md">
              {events.map((ev) => {
                const isHost = ev.host_id === user.id;
                const isPlanning = (ev.status || "planning") === "planning";
                const isCopied = copiedId === ev.id;
                const safeImg = sanitizeHttpUrl(ev.image_url);

                return (
                  <article
                    key={ev.id}
                    className={`bg-surface-lowest border ${
                      isPlanning ? "border-status-open" : "border-outline-variant"
                    } rounded-md p-gutter-lg flex flex-col gap-gutter-md`}
                  >
                    <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-gutter-md">
                      <div className="flex items-start gap-gutter-md min-w-0">
                        {safeImg && (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={safeImg}
                            alt={ev.title}
                            className="w-16 h-16 rounded border border-outline-variant object-cover shrink-0 bg-surface-low"
                          />
                        )}
                        <div className="flex flex-col gap-gutter-xs min-w-0">
                          <div className="flex flex-wrap items-center gap-gutter-sm">
                            <span
                              className={`px-gutter-sm py-gutter-xs rounded-sm font-mono text-mono-sm uppercase ${
                                isPlanning
                                  ? "bg-status-open-container text-on-status-open-container"
                                  : "bg-secondary-container text-on-secondary-container"
                              }`}
                            >
                              {ev.status || "PLANNING"}
                            </span>
                            {(ev.start_date || ev.end_date) && (
                              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                                {ev.start_date || "?"} – {ev.end_date || "?"}
                              </span>
                            )}
                          </div>
                          <h2 className="font-headline text-headline-md text-on-surface truncate">
                            {ev.title || "Untitled Session"}
                          </h2>
                          <p className="font-body text-body-sm text-on-surface-variant">
                            {isHost ? "You host this session" : "Invited collaborator"} · Click Open
                            to edit calendar, ideas &amp; agenda
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-gutter-xs shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopyInvite(ev.id)}
                          className={`btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded border font-label text-label-lg ${
                            isCopied
                              ? "bg-status-open-container border-status-open text-on-status-open-container"
                              : "bg-surface-lowest border-outline-variant text-on-surface hover:bg-surface-low"
                          }`}
                        >
                          {isCopied ? (
                            <Check size={14} aria-hidden="true" />
                          ) : (
                            <Link2 size={14} aria-hidden="true" />
                          )}
                          <span>{isCopied ? "Copied!" : "Copy Link"}</span>
                        </button>

                        {isHost && (
                          <button
                            type="button"
                            onClick={() => openEditModal(ev)}
                            className="btn-press inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low"
                            title="Edit Session"
                          >
                            <Edit2 size={14} aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                        )}

                        {isHost && (
                          <button
                            type="button"
                            onClick={() => setDeletingEvent(ev)}
                            className="btn-press inline-flex items-center justify-center p-gutter-xs rounded bg-surface-lowest border border-outline-variant text-status-busy hover:bg-status-busy-container"
                            title="Delete Session"
                            aria-label="Delete Session"
                          >
                            <Trash2 size={15} aria-hidden="true" />
                          </button>
                        )}

                        <Link
                          href={`/events/${ev.id}`}
                          className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
                        >
                          <span>Open</span>
                          <ArrowRight size={14} aria-hidden="true" />
                        </Link>
                      </div>
                    </header>

                    <footer className="pt-gutter-sm border-t border-outline-variant flex flex-wrap items-center justify-between gap-gutter-sm">
                      {isHost ? (
                        <div className="flex items-center gap-gutter-sm">
                          <span className="font-label text-label-sm text-on-surface-variant">
                            GUEST PERMISSION:
                          </span>
                          <select
                            aria-label={`Permission mode for ${ev.title}`}
                            value={ev.default_permission || "full_edit"}
                            onChange={(e) =>
                              handleInlinePermissionChange(
                                ev.id,
                                e.target.value as PermissionLevel
                              )
                            }
                            className="rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-xs font-label text-label-sm text-on-surface cursor-pointer"
                          >
                            <option value="full_edit">Full Edit (Default)</option>
                            <option value="suggestion">Suggestion Mode</option>
                            <option value="view_only">View Only</option>
                          </select>
                        </div>
                      ) : (
                        <span className="font-mono text-mono-sm text-on-surface-variant">
                          ROLE: COLLABORATOR
                        </span>
                      )}

                      <span className="font-mono text-mono-sm text-on-surface-variant">
                        /events/{ev.id.slice(0, 8)}...
                      </span>
                    </footer>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Intelligence Rail: Stored Preferences (4 cols) */}
        <aside className="lg:col-span-4 flex flex-col gap-gutter-md">
          {/* Stored Preferences Card */}
          <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-sm text-on-surface-variant">
                STORED PREFERENCES
              </span>
              <Link
                href="/dashboard/settings"
                className="font-mono text-mono-sm text-primary hover:underline"
              >
                EDIT PROFILE
              </Link>
            </div>
            <div className="flex items-center justify-between py-gutter-xs border-b border-outline-variant">
              <span className="font-body text-body-sm text-on-surface">Google Calendar Scope</span>
              <span className="font-mono text-mono-sm text-status-open">READONLY</span>
            </div>
            <div className="flex items-center justify-between py-gutter-xs border-b border-outline-variant">
              <span className="font-body text-body-sm text-on-surface">Local Timezone</span>
              <span className="font-mono text-mono-sm text-on-surface truncate max-w-[160px]">
                {localTimezone}
              </span>
            </div>
            <div className="flex items-center justify-between py-gutter-xs">
              <span className="font-body text-body-sm text-on-surface">Privacy Mode</span>
              <span className="font-mono text-mono-sm text-on-surface">BUSY_ONLY</span>
            </div>
          </section>
        </aside>
      </main>

      {/* Edit Event Modal */}
      {editingEventId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-gutter-lg animate-backdrop-enter"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingEdit) setEditingEventId(null);
          }}
        >
          <div className="animate-dialog-enter bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg w-full max-w-md shadow-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between pb-gutter-sm border-b border-outline-variant">
              <div>
                <span className="font-label text-label-sm text-on-surface-variant">
                  HOST CONTROL
                </span>
                <h2 className="font-headline text-headline-md text-on-surface">
                  Edit Session Details
                </h2>
              </div>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditingEventId(null)}
                className="w-8 h-8 rounded border border-outline-variant text-on-surface-variant flex items-center justify-center hover:bg-surface-low"
                aria-label="Close modal"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </header>

            {editError && (
              <div
                role="alert"
                className="rounded border border-status-busy bg-status-busy-container text-on-status-busy-container px-gutter-md py-gutter-xs font-body text-body-sm flex items-start gap-gutter-xs"
              >
                <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{editError}</span>
              </div>
            )}

            <form onSubmit={handleUpdateEvent} className="flex flex-col gap-gutter-md">
              <div className="flex flex-col gap-gutter-xs">
                <label htmlFor="edit-title" className="font-label text-label-lg text-on-surface">
                  Event Title
                </label>
                <input
                  id="edit-title"
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface"
                />
              </div>

              <div className="flex flex-col gap-gutter-xs">
                <label htmlFor="edit-img" className="font-label text-label-lg text-on-surface">
                  Cover Image URL (Optional)
                </label>
                <input
                  id="edit-img"
                  type="url"
                  placeholder="https://images.unsplash.com/..."
                  value={editImageUrl}
                  onChange={(e) => setEditImageUrl(e.target.value)}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface"
                />
              </div>

              <div className="grid grid-cols-2 gap-gutter-sm">
                <div className="flex flex-col gap-gutter-xs">
                  <label htmlFor="edit-start" className="font-label text-label-lg text-on-surface">
                    Start Date
                  </label>
                  <input
                    id="edit-start"
                    type="date"
                    required
                    value={editStart}
                    onChange={(e) => setEditStart(e.target.value)}
                    className="w-full rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-sm font-mono text-mono-sm text-on-surface"
                  />
                </div>
                <div className="flex flex-col gap-gutter-xs">
                  <label htmlFor="edit-end" className="font-label text-label-lg text-on-surface">
                    End Date
                  </label>
                  <input
                    id="edit-end"
                    type="date"
                    required
                    min={editStart || undefined}
                    value={editEnd}
                    onChange={(e) => setEditEnd(e.target.value)}
                    className="w-full rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-sm font-mono text-mono-sm text-on-surface"
                  />
                </div>
              </div>

              <footer className="flex items-center justify-end gap-gutter-xs pt-gutter-xs">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => setEditingEventId(null)}
                  className="btn-press px-gutter-md py-gutter-sm rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="btn-press px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
                >
                  {savingEdit ? "Saving..." : "Save Changes"}
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Delete Session Dialog */}
      <ConfirmDialog
        open={Boolean(deletingEvent)}
        variant="danger"
        kicker="DELETE PLANNING SESSION"
        title={deletingEvent ? `Delete "${deletingEvent.title}"?` : "Delete Session?"}
        description="This permanently removes the planning room, all submitted availability blocks, brainstorm pitches, votes, and agenda items. This action cannot be undone."
        confirmLabel="Delete Session"
        loading={deletingLoading}
        onConfirm={confirmDeleteEvent}
        onCancel={() => setDeletingEvent(null)}
      />
    </div>
  );
}
