"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/utils/supabase";
import { ensureUserProfile } from "@/utils/userProfile";
import { formatAppError } from "@/utils/errorMessages";
import { useToast } from "@/components/ToastProvider";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { EventRoomSkeleton } from "@/components/TerminalSkeletons";
import { BackButton } from "@/components/BackButton";
import { GuestIdentityMenu } from "@/components/GuestIdentityMenu";
import { MobileRoomTabBar } from "@/components/MobileRoomTabBar";
import type {
  EventRecord,
  GuestDirectoryEntry,
  ParticipantRecord,
  PermissionLevel,
} from "@/types/groupsync";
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
  UserCheck,
  KeyRound,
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
  const isEditingTitleRef = useRef(false);
  const [editedTitle, setEditedTitle] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    isEditingTitleRef.current = isEditingTitle;
  }, [isEditingTitle]);

  // Guest flow state
  const [showGuestPrompt, setShowGuestPrompt] = useState(false);
  const [guestNameInput, setGuestNameInput] = useState("");
  const [guestPinInput, setGuestPinInput] = useState("");
  const [guestDirectory, setGuestDirectory] = useState<GuestDirectoryEntry[]>([]);
  const [guestError, setGuestError] = useState<string | null>(null);
  const [guestLoading, setGuestLoading] = useState(false);
  const guestPinInputRef = useRef<HTMLInputElement>(null);
  const roomHeaderRef = useRef<HTMLElement>(null);
  const isRoomReady = Boolean(eventDetails && participant);

  useEffect(() => {
    if (!isRoomReady) return;
    const el = roomHeaderRef.current;
    if (!el) return;

    const updateHeaderHeight = () => {
      document.documentElement.style.setProperty(
        "--room-header-h",
        `${Math.round(el.getBoundingClientRect().height)}px`
      );
    };

    updateHeaderHeight();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateHeaderHeight);
      resizeObserver.observe(el);
    }
    window.addEventListener("resize", updateHeaderHeight);

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updateHeaderHeight);
      document.documentElement.style.removeProperty("--room-header-h");
    };
  }, [isRoomReady]);

  const refreshGuestDirectory = useCallback(async () => {
    const { data, error } = await supabase.rpc("get_event_guest_directory", {
      p_event_id: eventId,
    });
    if (!error && Array.isArray(data)) {
      setGuestDirectory(data as GuestDirectoryEntry[]);
    }
  }, [eventId]);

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

      const [{ data: dirData, error: dirError }, { data: { session } }] = await Promise.all([
        supabase.rpc("get_event_guest_directory", { p_event_id: eventId }),
        supabase.auth.getSession(),
      ]);

      if (isCancelled) return;

      const directoryList: GuestDirectoryEntry[] =
        !dirError && Array.isArray(dirData) ? (dirData as GuestDirectoryEntry[]) : [];
      setGuestDirectory(directoryList);

      if (!session) {
        setShowGuestPrompt(true);
        return;
      }

      setUser(session.user);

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

      if (currentPart) {
        await ensureUserProfile(session.user);
        if (isCancelled) return;

        if (currentPart.guest_name) {
          const matchedEntry = directoryList.find(
            (g) => g.guest_name.trim().toLowerCase() === currentPart?.guest_name?.trim().toLowerCase()
          );
          if (matchedEntry) {
            currentPart = { ...currentPart, has_pin: matchedEntry.has_pin };
          }
        }
      } else if (session.user.is_anonymous) {
        const storedName =
          typeof session.user.user_metadata?.full_name === "string"
            ? session.user.user_metadata.full_name.trim()
            : "";
        if (storedName) {
          setGuestNameInput((prev) => prev || storedName);
        }
        setShowGuestPrompt(true);
        return;
      } else {
        await ensureUserProfile(session.user);
        if (isCancelled) return;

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

  const participantId = participant?.id ?? null;

  const refreshRoomMeta = useCallback(async () => {
    if (!participantId) return;
    try {
      const [{ data: evRow }, { data: partRow }] = await Promise.all([
        supabase.from("events").select("*").eq("id", eventId).maybeSingle(),
        supabase.from("participants").select("*").eq("id", participantId).maybeSingle(),
      ]);

      if (evRow) {
        const updated = evRow as EventRecord;
        setEventDetails((prev) => (prev ? { ...prev, ...updated } : updated));
        if (updated.title && !isEditingTitleRef.current) {
          setEditedTitle(updated.title);
        }
      }

      if (partRow) {
        const updated = partRow as ParticipantRecord;
        setParticipant((prev) => (prev ? { ...prev, ...updated } : updated));
      }
    } catch (err) {
      console.warn("[EventPlanningRoom] background metadata refresh failed:", err);
    }
  }, [eventId, participantId]);

  const { scheduleRefresh: scheduleRoomMetaRefresh } = useRealtimeRefresh(
    refreshRoomMeta,
    {
      debounceMs: 250,
      enabled: Boolean(participantId),
    }
  );

  // Realtime listener for event settings and current participant permission level
  useEffect(() => {
    if (!participantId) return;

    let hasSubscribedOnce = false;
    const channel = supabase
      .channel(`room-meta-${eventId}-${participantId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "events", filter: `id=eq.${eventId}` },
        (payload) => {
          const updated = payload.new as EventRecord;
          setEventDetails((prev) => (prev ? { ...prev, ...updated } : updated));
          if (updated.title && !isEditingTitleRef.current) {
            setEditedTitle(updated.title);
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "participants",
          filter: `id=eq.${participantId}`,
        },
        (payload) => {
          const updated = payload.new as ParticipantRecord;
          setParticipant((prev) => (prev ? { ...prev, ...updated } : updated));
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          if (hasSubscribedOnce) {
            scheduleRoomMetaRefresh();
          }
          hasSubscribedOnce = true;
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [eventId, participantId, scheduleRoomMetaRefresh]);

  const joinAsGuest = async (nameToUse: string, pinToUse: string) => {
    setGuestError(null);
    const trimmedName = nameToUse.trim();
    if (!trimmedName) {
      setGuestError("Please enter a display name so your group recognizes you.");
      return;
    }
    if (trimmedName.length > 60) {
      setGuestError("Display name must be 60 characters or fewer.");
      return;
    }

    const cleanPin = pinToUse.trim();
    if (cleanPin !== "" && !/^\d{4}$/.test(cleanPin)) {
      setGuestError("Passcode must be exactly 4 digits (or leave it blank).");
      guestPinInputRef.current?.focus();
      return;
    }

    setGuestLoading(true);
    try {
      let activeUser: User | null = null;
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (session?.user) {
        activeUser = session.user;
      } else {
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
        activeUser = authData.user;
      }

      const { data: rpcRows, error: rpcErr } = await supabase.rpc("join_or_resume_guest", {
        p_event_id: eventId,
        p_guest_name: trimmedName,
        p_pin: cleanPin || null,
      });

      if (!rpcErr && Array.isArray(rpcRows) && rpcRows[0]) {
        const joined = rpcRows[0] as ParticipantRecord & {
          has_pin?: boolean;
          resumed?: boolean;
          error_code?: string | null;
          error_message?: string | null;
        };

        if (joined.error_code) {
          const msg = joined.error_message || "Could not verify guest passcode.";
          setGuestError(msg);
          if (joined.error_code === "PIN_REQUIRED" || joined.error_code === "INVALID_PIN") {
            guestPinInputRef.current?.focus();
          }
          toast({
            variant: "error",
            code: joined.error_code,
            title:
              joined.error_code === "PIN_LOCKED"
                ? "Passcode temporarily locked"
                : "Passcode required",
            description: msg,
          });
          return;
        }

        await supabase.auth.updateUser({
          data: { full_name: joined.guest_name || trimmedName },
        });

        setUser(activeUser);
        setParticipant({
          id: joined.id,
          event_id: joined.event_id,
          user_id: joined.user_id,
          guest_name: joined.guest_name,
          permission_level: joined.permission_level,
          has_pin: Boolean(joined.has_pin),
        });
        setShowGuestPrompt(false);
        setGuestPinInput("");
        void refreshGuestDirectory();

        toast({
          variant: "success",
          title: joined.resumed
            ? `Welcome back, ${joined.guest_name}!`
            : "Joined session",
          description: joined.resumed
            ? "Your previous availability, ideas, and votes are ready to update."
            : `Welcome, ${joined.guest_name}! Paint your availability on the grid.`,
        });
        return;
      }

      const isMissingRpc =
        rpcErr?.code === "PGRST202" ||
        (rpcErr?.message || "").toLowerCase().includes("join_or_resume_guest");

      if (isMissingRpc) {
        await supabase.auth.updateUser({
          data: { full_name: trimmedName },
        });

        await supabase.from("users").upsert({
          id: activeUser.id,
          email: `anon_${activeUser.id}@groupsync.local`,
          display_name: trimmedName,
        });

        const roomPerm: PermissionLevel = eventDetails?.default_permission || "full_edit";

        const { data: existingPart } = await supabase
          .from("participants")
          .select("*")
          .eq("event_id", eventId)
          .eq("user_id", activeUser.id)
          .maybeSingle();

        let fallbackPart = existingPart as ParticipantRecord | null;
        let partError: unknown = null;

        if (!fallbackPart) {
          const insertRes = await supabase
            .from("participants")
            .insert([
              {
                event_id: eventId,
                user_id: activeUser.id,
                guest_name: trimmedName,
                permission_level: roomPerm,
              },
            ])
            .select()
            .maybeSingle();
          fallbackPart = insertRes.data as ParticipantRecord | null;
          partError = insertRes.error;
        }

        if (fallbackPart) {
          setUser(activeUser);
          setParticipant(fallbackPart);
          setShowGuestPrompt(false);
          setGuestPinInput("");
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
        return;
      }

      const rawMsg = rpcErr?.message || "";
      const msg = formatAppError(rpcErr, "Could not join planning session.");
      setGuestError(msg);
      if (
        rawMsg.includes("PIN_REQUIRED") ||
        rawMsg.includes("INVALID_PIN") ||
        rawMsg.includes("INVALID_PIN_FORMAT")
      ) {
        guestPinInputRef.current?.focus();
      }
      toast({
        variant: "error",
        code: rawMsg.includes("PIN") ? "PASSCODE_CHECK" : "JOIN_FAILED",
        title: rawMsg.includes("PIN") ? "Passcode required" : "Unable to join room",
        description: msg,
      });
    } finally {
      setGuestLoading(false);
    }
  };

  const handleGuestJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    await joinAsGuest(guestNameInput, guestPinInput);
  };

  const handleUpdateGuestProfile = async (
    newName: string,
    newPin: string | null,
    clearPin: boolean
  ) => {
    const trimmed = newName.trim();
    const { data, error } = await supabase.rpc("update_guest_profile", {
      p_event_id: eventId,
      p_new_name: trimmed,
      p_new_pin: newPin,
      p_clear_pin: clearPin,
    });

    const isMissingRpc =
      error?.code === "PGRST202" ||
      (error?.message || "").toLowerCase().includes("update_guest_profile");

    if (isMissingRpc) {
      if (newPin || clearPin) {
        throw new Error(
          "Run supabase_guest_login_migration.sql in Supabase SQL Editor to enable 4-digit guest passcodes."
        );
      }
      if (!user || !participant) return;
      const { error: uErr } = await supabase
        .from("users")
        .update({ display_name: trimmed })
        .eq("id", user.id);
      if (uErr) throw uErr;

      await supabase.auth.updateUser({ data: { full_name: trimmed } });
      setParticipant((prev) => (prev ? { ...prev, guest_name: trimmed } : prev));
      toast({
        variant: "success",
        title: "Name updated",
        description: `You are now appearing as "${trimmed}".`,
      });
      return;
    }

    if (error) {
      throw error;
    }

    const updated = Array.isArray(data) ? data[0] : null;
    const finalName = (updated?.guest_name as string | undefined) || trimmed;
    const finalHasPin = Boolean(updated?.has_pin);

    await supabase.auth.updateUser({ data: { full_name: finalName } });
    setParticipant((prev) =>
      prev ? { ...prev, guest_name: finalName, has_pin: finalHasPin } : prev
    );
    void refreshGuestDirectory();
    toast({
      variant: "success",
      title: "Guest profile saved",
      description: finalHasPin
        ? `Appearing as "${finalName}" (passcode enabled).`
        : `Appearing as "${finalName}".`,
    });
  };

  const handleSwitchGuest = async () => {
    const { error } = await supabase.rpc("detach_guest_session", {
      p_event_id: eventId,
    });

    const isMissingRpc =
      error?.code === "PGRST202" ||
      (error?.message || "").toLowerCase().includes("detach_guest_session");

    if (isMissingRpc) {
      await supabase.auth.signOut();
      setUser(null);
    } else if (error) {
      throw error;
    }

    setParticipant(null);
    setGuestNameInput("");
    setGuestPinInput("");
    setGuestError(null);
    void refreshGuestDirectory();
    setShowGuestPrompt(true);
  };

  const handleTitleUpdate = async () => {
    if (!eventDetails || eventDetails.host_id !== user?.id) return;
    if (!editedTitle.trim()) return;
    setIsEditingTitle(false);

    const trimmedTitle = editedTitle.trim();
    const prevTitle = eventDetails.title;
    setEventDetails((prev) => (prev ? { ...prev, title: trimmedTitle } : prev));

    const { error } = await supabase
      .from("events")
      .update({ title: trimmedTitle })
      .eq("id", eventId)
      .eq("host_id", user.id);

    if (error) {
      setEventDetails((prev) => (prev ? { ...prev, title: prevTitle } : prev));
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
    setEventDetails((prev) => (prev ? { ...prev, default_permission: newPerm } : prev));

    const { error: partErr } = await supabase
      .from("participants")
      .update({ permission_level: newPerm })
      .eq("event_id", eventId)
      .or(`user_id.is.null,user_id.neq.${user.id}`);

    if (partErr) {
      setEventDetails((prev) => (prev ? { ...prev, default_permission: prevPerm } : prev));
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
    setEventDetails((prev) => (prev ? { ...prev, status: newStatus } : prev));

    const { error } = await supabase
      .from("events")
      .update({ status: newStatus })
      .eq("id", eventId)
      .eq("host_id", user.id);

    if (error) {
      setEventDetails((prev) => (prev ? { ...prev, status: prevStatus } : prev));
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
    const prevStatus = eventDetails.status;
    const prevPerm = eventDetails.default_permission;
    const isCurrentlyLocked = prevStatus === "planned";
    const nextStatus = isCurrentlyLocked ? "planning" : "planned";
    const nextPerm: PermissionLevel = isCurrentlyLocked ? "full_edit" : "view_only";

    setEventDetails((prev) =>
      prev ? { ...prev, status: nextStatus, default_permission: nextPerm } : prev
    );

    let { error: evErr } = await supabase
      .from("events")
      .update({ status: nextStatus, default_permission: nextPerm })
      .eq("id", eventId)
      .eq("host_id", user.id);

    if (evErr && evErr.message.includes("default_permission")) {
      const retry = await supabase
        .from("events")
        .update({ status: nextStatus })
        .eq("id", eventId)
        .eq("host_id", user.id);
      evErr = retry.error;
    }

    if (evErr) {
      setEventDetails((prev) =>
        prev ? { ...prev, status: prevStatus, default_permission: prevPerm } : prev
      );
      toast({
        variant: "error",
        code: "FINALIZE_FAILED",
        title: "Could not update checklist status",
        description: formatAppError(evErr),
      });
      return;
    }

    const { error: partErr } = await supabase
      .from("participants")
      .update({ permission_level: nextPerm })
      .eq("event_id", eventId)
      .or(`user_id.is.null,user_id.neq.${user.id}`);

    if (partErr) {
      toast({
        variant: "warning",
        code: "PERM_SYNC_WARNING",
        title: nextStatus === "planned" ? "Checklist locked" : "Checklist unlocked",
        description: `Status updated to ${
          nextStatus === "planned" ? "Planned" : "Planning"
        }, though participant permissions had a sync issue: ${formatAppError(partErr)}`,
      });
      return;
    }

    toast({
      variant: "success",
      code: nextStatus === "planned" ? "PLANNED" : "REOPENED",
      title:
        nextStatus === "planned"
          ? "Checklist locked & marked Planned"
          : "Checklist unlocked for editing",
      description:
        nextStatus === "planned"
          ? "Structure is frozen while participants can still check off completed items."
          : "Session reopened to Planning and Full Edit access restored.",
    });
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

  // --- 2. Guest Link Entry (when unauthenticated or resuming as a guest) ---
  if (eventDetails && !participant && showGuestPrompt) {
    const loginRedirect = `/login?next=${encodeURIComponent(`/events/${eventId}`)}`;
    const roomPerm = (eventDetails.default_permission || "full_edit")
      .replace("_", " ")
      .toUpperCase();
    const trimmedNameLower = guestNameInput.trim().toLowerCase();
    const matchedReturningGuest = trimmedNameLower
      ? guestDirectory.find((g) => g.guest_name.trim().toLowerCase() === trimmedNameLower)
      : undefined;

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
                GUEST ENTRY · NAME AS YOUR LOGIN
              </span>
              <h2 className="font-headline text-headline-lg text-on-surface">
                Join or Resume Planning Session
              </h2>
            </div>

            {guestDirectory.length > 0 && (
              <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    RETURNING GUEST? TAP YOUR NAME TO RESUME
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface-variant">
                    {guestDirectory.length} IN ROOM
                  </span>
                </div>
                <div className="flex flex-wrap gap-gutter-xs pt-gutter-xs">
                  {guestDirectory.map((entry) => {
                    const isSelected =
                      entry.guest_name.trim().toLowerCase() === trimmedNameLower;
                    return (
                      <button
                        key={entry.guest_name}
                        type="button"
                        disabled={guestLoading}
                        onClick={() => {
                          setGuestNameInput(entry.guest_name);
                          setGuestPinInput("");
                          setGuestError(null);
                          if (entry.has_pin) {
                            setTimeout(() => guestPinInputRef.current?.focus(), 30);
                          } else {
                            void joinAsGuest(entry.guest_name, "");
                          }
                        }}
                        className={`btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded border font-label text-label-sm transition-colors ${
                          isSelected
                            ? "border-primary bg-primary-container text-on-primary-container"
                            : "border-outline-variant bg-surface-lowest text-on-surface hover:bg-surface-container"
                        }`}
                      >
                        <UserCheck size={13} aria-hidden="true" />
                        <span>{entry.guest_name}</span>
                        {entry.has_pin && (
                          <Lock
                            size={11}
                            className="text-on-surface-variant"
                            aria-label="Passcode protected"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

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
                <div className="flex items-center justify-between gap-gutter-sm">
                  <label htmlFor="guest-name" className="font-label text-label-lg text-on-surface">
                    Display Name
                  </label>
                  {matchedReturningGuest && (
                    <span
                      className={`inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded-sm font-mono text-mono-sm ${
                        matchedReturningGuest.has_pin
                          ? "bg-status-negotiable-container text-on-status-negotiable-container"
                          : "bg-status-open-container text-on-status-open-container"
                      }`}
                    >
                      {matchedReturningGuest.has_pin ? (
                        <>
                          <Lock size={10} aria-hidden="true" />
                          PASSCODE REQUIRED
                        </>
                      ) : (
                        "INSTANT RESUME READY"
                      )}
                    </span>
                  )}
                </div>
                <input
                  id="guest-name"
                  type="text"
                  required
                  maxLength={60}
                  placeholder="Enter your name to join or log back in (e.g. Alex Rivera)"
                  value={guestNameInput}
                  onChange={(e) => {
                    setGuestNameInput(e.target.value);
                    if (guestError) setGuestError(null);
                  }}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface"
                />
              </div>

              <div className="flex flex-col gap-gutter-xs">
                <label
                  htmlFor="guest-pin"
                  className="font-label text-label-lg text-on-surface flex items-center gap-gutter-xs"
                >
                  <KeyRound size={14} className="text-on-surface-variant" aria-hidden="true" />
                  <span>
                    {matchedReturningGuest?.has_pin
                      ? "4-Digit Passcode (Required)"
                      : "4-Digit Passcode (Optional)"}
                  </span>
                </label>
                <input
                  ref={guestPinInputRef}
                  id="guest-pin"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={4}
                  required={Boolean(matchedReturningGuest?.has_pin)}
                  placeholder={
                    matchedReturningGuest?.has_pin
                      ? "Enter your 4-digit passcode"
                      : "Optional 4 digits (e.g. 1234)"
                  }
                  value={guestPinInput}
                  onChange={(e) => {
                    setGuestPinInput(e.target.value.replace(/\D/g, "").slice(0, 4));
                    if (guestError) setGuestError(null);
                  }}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-mono text-mono-md text-on-surface tracking-widest"
                />
                <span className="font-body text-body-sm text-on-surface-variant">
                  {matchedReturningGuest?.has_pin
                    ? "Enter the 4-digit PIN set for this guest name to load your availability."
                    : "Leave blank for instant name-only return, or add 4 digits to lock your name."}
                </span>
              </div>

              <button
                type="submit"
                disabled={guestLoading}
                className="btn-press w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-md rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
              >
                <span>
                  {guestLoading
                    ? "Entering Workspace..."
                    : matchedReturningGuest?.has_pin
                    ? "Unlock & Resume Session"
                    : matchedReturningGuest
                    ? `Resume as ${matchedReturningGuest.guest_name}`
                    : "Enter Communal Workspace"}
                </span>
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

            <div className="pt-gutter-sm border-t border-outline-variant flex flex-wrap items-center justify-between gap-gutter-sm">
              <span className="font-mono text-mono-sm text-on-surface-variant">
                SESSION ID: {eventId.slice(0, 8).toUpperCase()}
              </span>
              <div className="flex items-center gap-gutter-md font-label text-label-sm">
                <Link href="/terms" className="text-on-surface-variant hover:text-on-surface">
                  Terms
                </Link>
                <Link href="/privacy" className="text-on-surface-variant hover:text-on-surface">
                  Privacy
                </Link>
                <span className="font-mono text-mono-sm text-on-surface-variant">
                  ANONYMOUS SESSION AUTH
                </span>
              </div>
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
      <header
        ref={roomHeaderRef}
        className="sticky top-0 z-30 bg-surface-lowest border-b border-outline-variant px-gutter-md md:px-gutter-xl py-gutter-sm md:py-gutter-md"
      >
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

          {/* Center: Module Switcher Tabs (desktop; mobile uses floating Liquid Glass tab bar) */}
          <nav aria-label="Workspace modules" className="hidden md:block order-3 lg:order-2 w-full lg:w-auto">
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
              <GuestIdentityMenu
                guestName={
                  participant.guest_name ||
                  (typeof user.user_metadata?.full_name === "string"
                    ? user.user_metadata.full_name
                    : "Guest")
                }
                hasPin={Boolean(participant.has_pin)}
                onUpdateProfile={handleUpdateGuestProfile}
                onSwitchGuest={handleSwitchGuest}
                onUpgradeAccount={() => router.push(claimRedirect)}
              />
            )}

            <button
              type="button"
              onClick={async () => {
                const inviteUrl = `${window.location.origin}/events/${eventId}`;
                try {
                  await navigator.clipboard.writeText(inviteUrl);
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
                    description: inviteUrl,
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
      <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-sm sm:px-gutter-md md:px-gutter-xl pt-gutter-md pb-28 md:py-gutter-lg">
        <div key={activeTab} className="animate-terminal-enter">
          {activeTab === "calendar" && (
            <CommunalCalendar
              eventId={eventId}
              eventTitle={eventDetails.title}
              participantId={participant.id}
              participantName={participant.guest_name ?? undefined}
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
              eventTitle={eventDetails.title}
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

      {/* Mobile-only iOS 26 Liquid Glass Floating Bottom Tab Bar */}
      <MobileRoomTabBar activeTab={activeTab} onSelectTab={setActiveTab} />
    </div>
  );
}
