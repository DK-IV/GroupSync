"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/utils/supabase";
import { ensureUserProfile } from "@/utils/userProfile";
import { formatAppError } from "@/utils/errorMessages";
import { useToast } from "@/components/ToastProvider";
import { EventRoomSkeleton } from "@/components/TerminalSkeletons";
import { BackButton } from "@/components/BackButton";
import type { EventRecord, ParticipantRecord, PermissionLevel } from "@/types/groupsync";
import BrainstormModule from "@/components/BrainstormModule";
import CommunalCalendar from "@/components/CommunalCalendar";
import AgendaModule from "@/components/AgendaModule";
import { User } from "@supabase/supabase-js";
import {
  CandlestickChart,
  Calendar,
  Lightbulb,
  ListChecks,
  Edit2,
  Check,
  Link2,
  UserPlus,
  ShieldCheck,
  ArrowRight,
  ArrowLeft,
  RefreshCw,
  Link2Off,
  Lock,
  AlertCircle,
} from "lucide-react";

type RoomErrorState = {
  code: string;
  title: string;
  message: string;
  isNotFound: boolean;
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function EventPlanningRoom() {
  const params = useParams();
  const eventId = params.id as string;
  const router = useRouter();
  const { toast } = useToast();

  const [user, setUser] = useState<User | null>(null);
  const [eventDetails, setEventDetails] = useState<EventRecord | null>(null);
  const [roomError, setRoomError] = useState<RoomErrorState | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const [participant, setParticipant] = useState<ParticipantRecord | null>(null);

  // Title editing state
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [editedTitle, setEditedTitle] = useState("");
  const [copied, setCopied] = useState(false);

  // Guest flow state
  const [showGuestPrompt, setShowGuestPrompt] = useState(false);
  const [guestNameInput, setGuestNameInput] = useState("");
  const [guestError, setGuestError] = useState<string | null>(null);
  const [guestLoading, setGuestLoading] = useState(false);

  // Tab State
  const [activeTab, setActiveTab] = useState<"calendar" | "brainstorm" | "agenda">("calendar");

  useEffect(() => {
    let isCancelled = false;

    const initRoom = async () => {
      setRoomError(null);

      if (!eventId || !UUID_REGEX.test(eventId)) {
        setRoomError({
          code: "ERR_INVALID_SESSION_ID · HTTP 400",
          title: "Invalid Planning Session Link",
          message:
            "This invite link is malformed or incomplete. Ask the host to copy and resend the full GroupSync URL.",
          isNotFound: true,
        });
        return;
      }

      const { data: ev, error: evError } = await supabase
        .from("events")
        .select("*")
        .eq("id", eventId)
        .maybeSingle();

      if (isCancelled) return;

      if (evError) {
        console.error("Failed to load event:", evError);
        setRoomError({
          code: "ERR_CONNECTION_FAILED",
          title: "Unable to Reach Planning Session",
          message: formatAppError(evError, "Could not load session details from the server."),
          isNotFound: false,
        });
        return;
      }

      if (!ev) {
        setRoomError({
          code: "ERR_SESSION_NOT_FOUND · HTTP 404",
          title: "This Planning Session Link Is Unavailable",
          message:
            "The host may have deleted this GroupSync room or the invite URL is no longer active. Request a fresh invite link or return to your dashboard.",
          isNotFound: true,
        });
        return;
      }

      const typedEv = ev as EventRecord;
      setEventDetails(typedEv);
      setEditedTitle(typedEv.title);

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (isCancelled) return;

      if (!session) {
        setShowGuestPrompt(true);
        return;
      }

      setUser(session.user);
      await ensureUserProfile(session.user);
      if (isCancelled) return;

      const { data: part, error: partLoadErr } = await supabase
        .from("participants")
        .select("*")
        .eq("event_id", eventId)
        .eq("user_id", session.user.id)
        .maybeSingle();

      if (isCancelled) return;

      if (partLoadErr) {
        setRoomError({
          code: "ERR_PARTICIPANT_LOOKUP",
          title: "Could Not Verify Session Membership",
          message: formatAppError(partLoadErr),
          isNotFound: false,
        });
        return;
      }

      let currentPart = part as ParticipantRecord | null;

      if (!currentPart) {
        const isEventHost = typedEv.host_id === session.user.id;
        const roomPerm: PermissionLevel = typedEv.default_permission || "full_edit";

        const { data: newPart, error: insertErr } = await supabase
          .from("participants")
          .insert([
            {
              event_id: eventId,
              user_id: session.user.id,
              permission_level: isEventHost ? "full_edit" : roomPerm,
            },
          ])
          .select()
          .maybeSingle();

        if (isCancelled) return;

        if (newPart) {
          currentPart = newPart as ParticipantRecord;
        } else if (insertErr) {
          const { data: retryPart } = await supabase
            .from("participants")
            .select("*")
            .eq("event_id", eventId)
            .eq("user_id", session.user.id)
            .maybeSingle();
          if (!isCancelled && retryPart) {
            currentPart = retryPart as ParticipantRecord;
          } else if (!isCancelled) {
            setRoomError({
              code: "ERR_JOIN_FAILED",
              title: "Unable to Join Session",
              message: formatAppError(insertErr),
              isNotFound: false,
            });
            return;
          }
        }
      }

      if (!isCancelled) {
        setParticipant(currentPart);
      }
    };

    initRoom();

    return () => {
      isCancelled = true;
    };
  }, [eventId, retryToken]);

  // Realtime listener for event settings and current participant permission level
  useEffect(() => {
    if (!participant?.id) return;

    const channel = supabase
      .channel(`room-meta-${eventId}-${participant.id}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "events", filter: `id=eq.${eventId}` },
        (payload) => {
          const updated = payload.new as EventRecord;
          setEventDetails((prev) => (prev ? { ...prev, ...updated } : updated));
          if (updated.title) setEditedTitle(updated.title);
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "participants",
          filter: `id=eq.${participant.id}`,
        },
        (payload) => {
          const updated = payload.new as ParticipantRecord;
          setParticipant((prev) => (prev ? { ...prev, ...updated } : updated));
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [eventId, participant?.id]);

  const handleGuestJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuestError(null);
    const trimmedName = guestNameInput.trim();
    if (!trimmedName) {
      setGuestError("Please enter a display name so your group recognizes you.");
      return;
    }

    setGuestLoading(true);
    try {
      const { data: authData, error: authError } = await supabase.auth.signInAnonymously();

      if (authError || !authData.user) {
        const msg = formatAppError(authError, "Could not start guest session.");
        setGuestError(msg);
        toast({
          variant: "error",
          code: "GUEST_AUTH_ERROR",
          title: "Guest sign-in failed",
          description: msg,
        });
        return;
      }

      const newUserId = authData.user.id;

      await supabase.auth.updateUser({
        data: { full_name: trimmedName },
      });

      await supabase.from("users").upsert({
        id: newUserId,
        email: `anon_${newUserId}@groupsync.local`,
        display_name: trimmedName,
      });

      const roomPerm: PermissionLevel = eventDetails?.default_permission || "full_edit";

      const { data: newGuestPart, error: partError } = await supabase
        .from("participants")
        .insert([
          {
            event_id: eventId,
            user_id: newUserId,
            guest_name: trimmedName,
            permission_level: roomPerm,
          },
        ])
        .select()
        .maybeSingle();

      if (newGuestPart) {
        setUser(authData.user);
        setParticipant(newGuestPart as ParticipantRecord);
        setShowGuestPrompt(false);
        toast({
          variant: "success",
          title: "Joined session",
          description: `Welcome, ${trimmedName}! Paint your availability on the grid.`,
        });
      } else {
        const msg = formatAppError(partError, "Could not join planning session.");
        setGuestError(msg);
        toast({
          variant: "error",
          code: "JOIN_FAILED",
          title: "Unable to join room",
          description: msg,
        });
      }
    } finally {
      setGuestLoading(false);
    }
  };

  const handleTitleUpdate = async () => {
    if (!eventDetails || eventDetails.host_id !== user?.id) return;
    if (!editedTitle.trim()) return;
    setIsEditingTitle(false);

    const trimmedTitle = editedTitle.trim();
    const prevTitle = eventDetails.title;
    setEventDetails({ ...eventDetails, title: trimmedTitle });

    const { error } = await supabase
      .from("events")
      .update({ title: trimmedTitle })
      .eq("id", eventId)
      .eq("host_id", user.id);

    if (error) {
      setEventDetails({ ...eventDetails, title: prevTitle });
      setEditedTitle(prevTitle);
      toast({
        variant: "error",
        code: "TITLE_UPDATE_FAILED",
        title: "Failed to update title",
        description: formatAppError(error),
      });
    } else {
      toast({
        variant: "success",
        title: "Title updated",
        description: `Renamed session to "${trimmedTitle}".`,
      });
    }
  };

  const handlePermissionModeChange = async (newPerm: PermissionLevel) => {
    if (!eventDetails || !user || eventDetails.host_id !== user.id) return;

    const prevPerm = eventDetails.default_permission;
    setEventDetails({ ...eventDetails, default_permission: newPerm });

    const { error: partErr } = await supabase
      .from("participants")
      .update({ permission_level: newPerm })
      .eq("event_id", eventId)
      .neq("user_id", user.id);

    if (partErr) {
      setEventDetails({ ...eventDetails, default_permission: prevPerm });
      toast({
        variant: "error",
        code: "PERM_UPDATE_FAILED",
        title: "Failed to update permissions",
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
      console.warn("Could not save default_permission on event:", evErr.message);
    }

    toast({
      variant: "success",
      code: "MODE UPDATED",
      title: "Participant mode changed",
      description: `Non-hosts are now in ${
        newPerm === "full_edit"
          ? "Full Edit"
          : newPerm === "suggestion"
          ? "Suggestion Mode"
          : "View Only"
      }.`,
    });
  };

  const handleStatusChange = async (newStatus: string) => {
    if (!eventDetails || !user || eventDetails.host_id !== user.id) return;
    const prevStatus = eventDetails.status;
    setEventDetails({ ...eventDetails, status: newStatus });

    const { error } = await supabase
      .from("events")
      .update({ status: newStatus })
      .eq("id", eventId)
      .eq("host_id", user.id);

    if (error) {
      setEventDetails({ ...eventDetails, status: prevStatus });
      toast({
        variant: "error",
        code: "STATUS_FAILED",
        title: "Failed to save session status",
        description: formatAppError(error),
      });
    } else {
      toast({
        variant: "success",
        title: newStatus === "planned" ? "Session finalized" : "Session reopened",
        description:
          newStatus === "planned"
            ? "Marked as Planned."
            : "Session is open for active planning.",
      });
    }
  };

  const handleFinalizeToggle = async () => {
    if (!eventDetails || !user || eventDetails.host_id !== user.id) return;
    const isCurrentlyLocked = eventDetails.status === "planned";
    const nextStatus = isCurrentlyLocked ? "planning" : "planned";
    const nextPerm: PermissionLevel = isCurrentlyLocked ? "full_edit" : "view_only";

    await handleStatusChange(nextStatus);
    await handlePermissionModeChange(nextPerm);
  };

  // --- 1. Error State (Not Found / Invalid ID / Connection Error) ---
  if (roomError) {
    return (
      <div className="min-h-screen flex flex-col bg-surface text-on-surface">
        <header className="bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-gutter-lg">
            <div className="flex items-center gap-gutter-md">
              <BackButton fallbackHref="/dashboard" />
              <Link href="/" className="flex items-center gap-gutter-sm">
                <div className="w-8 h-8 rounded bg-primary text-on-primary flex items-center justify-center">
                  <CandlestickChart size={18} aria-hidden="true" />
                </div>
                <div className="flex flex-col">
                  <span className="font-display text-title-sm text-on-surface leading-none">
                    GroupSync
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface-variant">
                    MARKET TERMINAL
                  </span>
                </div>
              </Link>
            </div>

            <Link
              href="/dashboard"
              className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low"
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>Dashboard</span>
            </Link>
          </div>
        </header>

        <main className="flex-1 max-w-3xl w-full mx-auto px-gutter-xl py-section flex items-center justify-center">
          <section className="animate-terminal-enter w-full bg-surface-lowest border border-status-busy rounded-md p-section flex flex-col items-center text-center gap-gutter-md">
            <div className="w-12 h-12 rounded-full bg-status-busy-container text-on-status-busy-container flex items-center justify-center">
              <Link2Off size={22} aria-hidden="true" />
            </div>

            <div className="flex flex-col items-center gap-gutter-xs">
              <span className="px-gutter-sm py-gutter-xs rounded-sm bg-status-busy-container text-on-status-busy-container font-mono text-mono-sm">
                {roomError.code}
              </span>
              <h1 className="font-headline text-headline-lg text-on-surface">
                {roomError.title}
              </h1>
              <p className="font-body text-body-md text-on-surface-variant max-w-lg text-pretty">
                {roomError.message}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-gutter-sm pt-gutter-xs">
              <button
                type="button"
                onClick={() => setRetryToken((t) => t + 1)}
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
              >
                <RefreshCw size={15} aria-hidden="true" />
                <span>Retry Connection</span>
              </button>
              <Link
                href="/dashboard"
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low"
              >
                <ArrowLeft size={15} aria-hidden="true" />
                <span>Return to Dashboard</span>
              </Link>
            </div>
          </section>
        </main>
      </div>
    );
  }

  // --- 2. Guest Link Entry (when unauthenticated) ---
  if (eventDetails && !participant && showGuestPrompt) {
    const loginRedirect = `/login?next=${encodeURIComponent(`/events/${eventId}`)}`;
    const roomPerm = (eventDetails.default_permission || "full_edit")
      .replace("_", " ")
      .toUpperCase();

    return (
      <div className="min-h-screen flex flex-col bg-surface text-on-surface">
        <header className="bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-gutter-lg">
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
                    MARKET TERMINAL
                  </span>
                </div>
              </Link>
            </div>

            <div className="flex items-center gap-gutter-sm">
              <span className="hidden sm:inline font-body text-body-sm text-on-surface-variant">
                Have an account?
              </span>
              <button
                type="button"
                onClick={() => router.push(loginRedirect)}
                className="btn-press px-gutter-md py-gutter-xs rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low"
              >
                Host / Member Sign In
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-5xl w-full mx-auto px-gutter-xl py-section grid grid-cols-1 lg:grid-cols-12 gap-gutter-xl items-center animate-terminal-enter">
          {/* Left: Session Briefing Card */}
          <section className="lg:col-span-5 bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-lg">
            <div className="flex items-center justify-between gap-gutter-sm">
              <span className="font-mono text-mono-sm text-on-surface-variant">
                INVITE LINK ACTIVE
              </span>
              <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-status-open-container text-on-status-open-container font-label text-label-sm">
                {roomPerm}
              </span>
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <h1 className="font-headline text-headline-lg text-on-surface text-balance">
                {eventDetails.title}
              </h1>
              <p className="font-body text-body-md text-on-surface-variant">
                Invited via shareable link · No account required to contribute.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-gutter-sm pt-gutter-sm border-t border-outline-variant">
              <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface-variant">
                  PLANNING WINDOW
                </span>
                <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                  {eventDetails.start_date || "Flexible"}
                  {eventDetails.end_date ? ` – ${eventDetails.end_date}` : ""}
                </span>
              </div>
              <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface-variant">STATUS</span>
                <span className="font-mono text-mono-md text-on-surface uppercase">
                  {eventDetails.status || "PLANNING"}
                </span>
              </div>
            </div>

            <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex items-start gap-gutter-sm">
              <ShieldCheck size={18} className="text-status-open shrink-0 mt-0.5" aria-hidden="true" />
              <div className="flex flex-col gap-gutter-xs">
                <span className="font-title text-title-sm text-on-surface">Privacy by Default</span>
                <p className="font-body text-body-sm text-on-surface-variant">
                  Other participants only see Open, Negotiable, or Busy blocks—never private
                  calendar titles unless you add a custom note.
                </p>
              </div>
            </div>
          </section>

          {/* Right: Guest Onboarding Form */}
          <section className="lg:col-span-7 bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-lg">
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">
                GUEST ENTRY · NO SIGN-UP REQUIRED
              </span>
              <h2 className="font-headline text-headline-lg text-on-surface">
                Join the Planning Session
              </h2>
            </div>

            {guestError && (
              <div
                role="alert"
                className="rounded border border-status-busy bg-status-busy-container text-on-status-busy-container px-gutter-md py-gutter-sm font-body text-body-sm flex items-start gap-gutter-xs"
              >
                <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{guestError}</span>
              </div>
            )}

            <form onSubmit={handleGuestJoin} className="flex flex-col gap-gutter-md">
              <div className="flex flex-col gap-gutter-xs">
                <label htmlFor="guest-name" className="font-label text-label-lg text-on-surface">
                  Display Name
                </label>
                <input
                  id="guest-name"
                  type="text"
                  required
                  placeholder="How should the group see you? (e.g. Alex Rivera)"
                  value={guestNameInput}
                  onChange={(e) => setGuestNameInput(e.target.value)}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface"
                />
              </div>

              <button
                type="submit"
                disabled={guestLoading}
                className="btn-press w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-md rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
              >
                <span>{guestLoading ? "Entering Workspace..." : "Enter Communal Workspace"}</span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => router.push(loginRedirect)}
                className="w-full py-gutter-xs font-label text-label-lg text-on-surface-variant hover:text-on-surface underline"
              >
                Or Sign In with your existing GroupSync / Google account
              </button>
            </form>

            <div className="pt-gutter-sm border-t border-outline-variant flex items-center justify-between">
              <span className="font-mono text-mono-sm text-on-surface-variant">
                SESSION ID: {eventId.slice(0, 8).toUpperCase()}
              </span>
              <span className="font-mono text-mono-sm text-on-surface-variant">
                ANONYMOUS SESSION AUTH
              </span>
            </div>
          </section>
        </main>
      </div>
    );
  }

  // --- 3. Loading & Skeleton State ---
  if (!eventDetails || !participant) {
    return <EventRoomSkeleton />;
  }

  // --- 4. Active Terminal Room ---
  const isHost = eventDetails.host_id === user?.id;
  const roomPermission: PermissionLevel = eventDetails.default_permission || "full_edit";
  const effectivePerm: PermissionLevel = isHost
    ? "full_edit"
    : participant.permission_level || roomPermission;
  const canContribute = isHost || effectivePerm === "full_edit" || effectivePerm === "suggestion";
  const canEditAgenda = isHost || effectivePerm === "full_edit";
  const claimRedirect = `/login?next=${encodeURIComponent(`/events/${eventId}`)}`;
  const isPlanning = (eventDetails.status || "planning") === "planning";

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      {/* Persistent Terminal Top Bar (Shell Parity across all 3 modules) */}
      <header className="sticky top-0 z-30 bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-gutter-md">
          {/* Left: Brand + Session Title + Status */}
          <div className="flex items-center gap-gutter-md min-w-0">
            <BackButton fallbackHref={user?.is_anonymous ? "/" : "/dashboard"} />
            <button
              type="button"
              onClick={() => router.push(user?.is_anonymous ? "/" : "/dashboard")}
              className="btn-press flex items-center gap-gutter-sm text-left hover:opacity-80"
              title={user?.is_anonymous ? "Back to Home" : "Back to Host Dashboard"}
            >
              <div className="w-8 h-8 rounded bg-primary text-on-primary flex items-center justify-center shrink-0">
                <CandlestickChart size={18} aria-hidden="true" />
              </div>
              <div className="hidden sm:flex flex-col">
                <span className="font-display text-title-sm text-on-surface leading-none">
                  GroupSync
                </span>
                <span className="font-mono text-mono-sm text-on-surface-variant">
                  MARKET TERMINAL
                </span>
              </div>
            </button>

            <div className="hidden sm:block h-6 w-px bg-outline-variant" />

            {isEditingTitle && isHost ? (
              <div className="flex items-center gap-gutter-xs">
                <input
                  type="text"
                  value={editedTitle}
                  onChange={(e) => setEditedTitle(e.target.value)}
                  className="rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-xs font-headline text-headline-md text-on-surface"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleTitleUpdate();
                    if (e.key === "Escape") setIsEditingTitle(false);
                  }}
                />
                <button
                  type="button"
                  onClick={handleTitleUpdate}
                  className="btn-press p-gutter-xs rounded bg-primary text-on-primary hover:opacity-90"
                  aria-label="Save title"
                >
                  <Check size={16} />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-gutter-sm min-w-0">
                <h1 className="font-headline text-headline-md text-on-surface truncate max-w-[220px] sm:max-w-[300px]">
                  {eventDetails.title}
                </h1>
                {isHost && (
                  <button
                    type="button"
                    onClick={() => setIsEditingTitle(true)}
                    className="btn-press p-gutter-xs rounded text-on-surface-variant hover:bg-surface-low hover:text-on-surface"
                    title="Edit Session Name"
                    aria-label="Edit Session Name"
                  >
                    <Edit2 size={14} />
                  </button>
                )}
                {isHost ? (
                  <select
                    aria-label="Event status"
                    value={eventDetails.status || "planning"}
                    onChange={(e) => handleStatusChange(e.target.value)}
                    className={`px-gutter-sm py-gutter-xs rounded-sm font-mono text-mono-sm uppercase cursor-pointer border-0 ${
                      isPlanning
                        ? "bg-status-open-container text-on-status-open-container"
                        : "bg-secondary-container text-on-secondary-container"
                    }`}
                  >
                    <option value="planning">PLANNING</option>
                    <option value="planned">PLANNED</option>
                  </select>
                ) : (
                  <span
                    className={`inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm font-mono text-mono-sm uppercase ${
                      isPlanning
                        ? "bg-status-open-container text-on-status-open-container"
                        : "bg-secondary-container text-on-secondary-container"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isPlanning ? "bg-status-open" : "bg-secondary"
                      }`}
                    />
                    {eventDetails.status || "PLANNING"}
                  </span>
                )}
                {!isHost && effectivePerm !== "full_edit" && (
                  <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-status-negotiable-container text-on-status-negotiable-container font-mono text-mono-sm">
                    <Lock size={11} aria-hidden="true" />
                    {effectivePerm === "suggestion" ? "SUGGESTION" : "VIEW ONLY"}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Center: Module Switcher Tabs */}
          <nav aria-label="Workspace modules" className="order-3 lg:order-2 w-full lg:w-auto">
            <div role="tablist" className="inline-flex items-center gap-gutter-lg">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "calendar"}
                onClick={() => setActiveTab("calendar")}
                className={`btn-press inline-flex items-center gap-gutter-sm py-gutter-xs border-b-2 ${
                  activeTab === "calendar"
                    ? "border-primary text-on-surface"
                    : "border-transparent text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <Calendar size={15} aria-hidden="true" />
                <span className="font-label text-label-lg">Calendar</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "brainstorm"}
                onClick={() => setActiveTab("brainstorm")}
                className={`btn-press inline-flex items-center gap-gutter-sm py-gutter-xs border-b-2 ${
                  activeTab === "brainstorm"
                    ? "border-primary text-on-surface"
                    : "border-transparent text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <Lightbulb size={15} aria-hidden="true" />
                <span className="font-label text-label-lg">Brainstorm</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "agenda"}
                onClick={() => setActiveTab("agenda")}
                className={`btn-press inline-flex items-center gap-gutter-sm py-gutter-xs border-b-2 ${
                  activeTab === "agenda"
                    ? "border-primary text-on-surface"
                    : "border-transparent text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <ListChecks size={15} aria-hidden="true" />
                <span className="font-label text-label-lg">Agenda</span>
              </button>
            </div>
          </nav>

          {/* Right: Global Session Actions */}
          <div className="order-2 lg:order-3 flex items-center gap-gutter-sm">
            {user && user.is_anonymous && (
              <button
                type="button"
                onClick={() => router.push(claimRedirect)}
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low"
              >
                <UserPlus size={15} aria-hidden="true" />
                <span className="hidden sm:inline">Claim Account</span>
              </button>
            )}

            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(window.location.href);
                  setCopied(true);
                  toast({
                    variant: "success",
                    code: "COPIED",
                    title: "Invite link copied",
                    description: "Share this URL with participants to collaborate live.",
                  });
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  toast({
                    variant: "warning",
                    code: "CLIPBOARD",
                    title: "Copy link manually",
                    description: window.location.href,
                    durationMs: 8000,
                  });
                }
              }}
              className={`btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-xs rounded font-label text-label-lg ${
                copied
                  ? "bg-status-open text-on-status-open"
                  : "bg-primary text-on-primary hover:opacity-90"
              }`}
              title="Copy Invite Link"
            >
              {copied ? (
                <Check size={15} aria-hidden="true" />
              ) : (
                <Link2 size={15} aria-hidden="true" />
              )}
              <span>{copied ? "Copied!" : "Copy invite link"}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main 12-Column Module Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-xl py-gutter-lg">
        <div key={activeTab} className="animate-terminal-enter">
          {activeTab === "calendar" && (
            <CommunalCalendar
              eventId={eventId}
              participantId={participant.id}
              startDate={eventDetails.start_date ?? undefined}
              endDate={eventDetails.end_date ?? undefined}
              canEdit={canContribute}
              isHost={isHost}
              hostId={eventDetails.host_id}
              roomPermission={roomPermission}
              onPermissionModeChange={handlePermissionModeChange}
            />
          )}

          {activeTab === "brainstorm" && (
            <BrainstormModule
              eventId={eventId}
              participantId={participant.id}
              canContribute={canContribute}
              canEditAgenda={canEditAgenda}
              isHost={isHost}
            />
          )}

          {activeTab === "agenda" && (
            <AgendaModule
              eventId={eventId}
              startDate={eventDetails.start_date ?? undefined}
              endDate={eventDetails.end_date ?? undefined}
              canEdit={canEditAgenda}
              isHost={isHost}
              eventStatus={eventDetails.status || "planning"}
              onFinalizeToggle={handleFinalizeToggle}
            />
          )}
        </div>
      </main>
    </div>
  );
}
