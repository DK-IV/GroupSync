"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/utils/supabase";
import { ensureUserProfile } from "@/utils/userProfile";
import type { EventRecord, ParticipantRecord, PermissionLevel } from "@/types/groupsync";
import BrainstormModule from "@/components/BrainstormModule";
import CommunalCalendar from "@/components/CommunalCalendar";
import AgendaModule from "@/components/AgendaModule";
import { User } from "@supabase/supabase-js";
import { ArrowLeft, Edit2, Check, Copy, UserPlus, Shield } from "lucide-react";

export default function EventPlanningRoom() {
  const params = useParams();
  const eventId = params.id as string;
  const router = useRouter();

  const [user, setUser] = useState<User | null>(null);
  const [eventDetails, setEventDetails] = useState<EventRecord | null>(null);
  const [eventNotFound, setEventNotFound] = useState(false);
  const [participant, setParticipant] = useState<ParticipantRecord | null>(null);

  // Title editing state
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [editedTitle, setEditedTitle] = useState("");
  const [copied, setCopied] = useState(false);

  // Guest flow state
  const [showGuestPrompt, setShowGuestPrompt] = useState(false);
  const [guestNameInput, setGuestNameInput] = useState("");
  const [guestLoading, setGuestLoading] = useState(false);

  // Tab State
  const [activeTab, setActiveTab] = useState<"calendar" | "brainstorm" | "agenda">("calendar");

  useEffect(() => {
    let isCancelled = false;

    const initRoom = async () => {
      // 1. Fetch Event Details first to verify room exists
      const { data: ev, error: evError } = await supabase
        .from("events")
        .select("*")
        .eq("id", eventId)
        .maybeSingle();

      if (isCancelled) return;

      if (evError || !ev) {
        console.error("Failed to load event:", evError);
        setEventNotFound(true);
        return;
      }

      const typedEv = ev as EventRecord;
      setEventDetails(typedEv);
      setEditedTitle(typedEv.title);

      // 2. Auth Check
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

      // Fetch existing authed participant
      const { data: part } = await supabase
        .from("participants")
        .select("*")
        .eq("event_id", eventId)
        .eq("user_id", session.user.id)
        .maybeSingle();

      if (isCancelled) return;

      let currentPart = part as ParticipantRecord | null;

      // Auto-join if no participant record exists yet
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
          // Recover cleanly if a concurrent mount inserted first
          const { data: retryPart } = await supabase
            .from("participants")
            .select("*")
            .eq("event_id", eventId)
            .eq("user_id", session.user.id)
            .maybeSingle();
          if (!isCancelled && retryPart) {
            currentPart = retryPart as ParticipantRecord;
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
  }, [eventId]);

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
    if (!guestNameInput.trim()) return;
    setGuestLoading(true);

    // Sign in anonymously
    const { data: authData, error: authError } = await supabase.auth.signInAnonymously();

    if (authError || !authData.user) {
      alert(`Failed to authenticate as guest: ${authError?.message || "Missing user data"}`);
      setGuestLoading(false);
      return;
    }

    const newUserId = authData.user.id;
    const trimmedName = guestNameInput.trim();

    // Update auth user metadata
    await supabase.auth.updateUser({
      data: { full_name: trimmedName },
    });

    // Upsert into public.users to satisfy foreign keys
    await supabase.from("users").upsert({
      id: newUserId,
      email: `anon_${newUserId}@groupsync.local`,
      display_name: trimmedName,
    });

    const roomPerm: PermissionLevel = eventDetails?.default_permission || "full_edit";

    // Create participant row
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
    } else {
      alert(`Failed to join: ${partError?.message || "Unknown error"}`);
    }
    setGuestLoading(false);
  };

  // Saves the edited title back to Supabase (Host only)
  const handleTitleUpdate = async () => {
    if (!eventDetails || eventDetails.host_id !== user?.id) return;
    if (!editedTitle.trim()) return;
    setIsEditingTitle(false);

    const trimmedTitle = editedTitle.trim();
    const { error } = await supabase
      .from("events")
      .update({ title: trimmedTitle })
      .eq("id", eventId)
      .eq("host_id", user.id);

    if (!error) {
      setEventDetails({ ...eventDetails, title: trimmedTitle });
    } else {
      alert("Failed to update title: " + error.message);
    }
  };

  const handlePermissionModeChange = async (newPerm: PermissionLevel) => {
    if (!eventDetails || !user || eventDetails.host_id !== user.id) return;

    setEventDetails({ ...eventDetails, default_permission: newPerm });

    // 1. Update all existing non-host participants
    const { error: partErr } = await supabase
      .from("participants")
      .update({ permission_level: newPerm })
      .eq("event_id", eventId)
      .neq("user_id", user.id);

    if (partErr) {
      alert("Failed to update participant permissions: " + partErr.message);
      return;
    }

    // 2. Persist default_permission on the event if column exists
    const { error: evErr } = await supabase
      .from("events")
      .update({ default_permission: newPerm })
      .eq("id", eventId)
      .eq("host_id", user.id);

    if (evErr && !evErr.message.includes("default_permission")) {
      console.warn("Could not save default_permission on event:", evErr.message);
    }
  };

  if (eventNotFound) {
    return (
      <div style={{ display: "flex", minHeight: "80vh", alignItems: "center", justifyContent: "center", padding: "20px" }}>
        <div className="glass-panel animate-in" style={{ padding: "3rem", maxWidth: "440px", width: "100%", textAlign: "center" }}>
          <h2 className="text-gradient" style={{ margin: "0 0 1rem 0", fontSize: "2rem" }}>Event Not Found</h2>
          <p style={{ color: "var(--text-muted)", marginBottom: "2rem" }}>
            This planning session does not exist or may have been deleted by the host.
          </p>
          <Link href="/" className="btn-primary" style={{ textDecoration: "none", justifyContent: "center" }}>
            Return Home
          </Link>
        </div>
      </div>
    );
  }

  if (!eventDetails) {
    return (
      <div style={{ padding: "2rem", color: "var(--text-muted)", display: "flex", justifyContent: "center" }}>
        Loading planning room...
      </div>
    );
  }

  if (!participant) {
    if (showGuestPrompt) {
      const loginRedirect = `/login?next=${encodeURIComponent(`/events/${eventId}`)}`;
      return (
        <div style={{ display: "flex", minHeight: "100vh", alignItems: "center", justifyContent: "center", padding: "20px" }}>
          <div className="glass-panel animate-in" style={{ padding: "3rem", maxWidth: "400px", width: "100%", textAlign: "center" }}>
            <h2 className="text-gradient" style={{ margin: "0 0 1rem 0", fontSize: "2rem" }}>Join as Guest</h2>
            <p style={{ color: "var(--text-muted)", marginBottom: "2rem" }}>
              You&apos;ve been invited to collaborate! Please enter your name so others recognize you.
            </p>
            <form onSubmit={handleGuestJoin} style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
              <input
                type="text"
                required
                placeholder="e.g. Sarah J."
                className="input-glass"
                value={guestNameInput}
                onChange={(e) => setGuestNameInput(e.target.value)}
                style={{ textAlign: "center", fontSize: "1.2rem" }}
              />
              <button type="submit" disabled={guestLoading} className="btn-primary" style={{ justifyContent: "center", marginTop: "1rem", padding: "12px" }}>
                {guestLoading ? "Joining..." : "Join Event"}
              </button>
              <button
                type="button"
                onClick={() => router.push(loginRedirect)}
                style={{ background: "transparent", border: "none", color: "var(--accent-secondary)", cursor: "pointer", textDecoration: "underline", fontSize: "0.9rem", marginTop: "0.5rem" }}
              >
                Or Log In to your account
              </button>
            </form>
          </div>
        </div>
      );
    }
    return (
      <div style={{ padding: "2rem", color: "var(--text-muted)", display: "flex", justifyContent: "center" }}>
        Loading planning room...
      </div>
    );
  }

  const isHost = eventDetails.host_id === user?.id;
  const roomPermission: PermissionLevel = eventDetails.default_permission || "full_edit";
  const effectivePerm: PermissionLevel = isHost
    ? "full_edit"
    : participant.permission_level || roomPermission;
  const canContribute = isHost || effectivePerm === "full_edit" || effectivePerm === "suggestion";
  const canEditAgenda = isHost || effectivePerm === "full_edit";
  const claimRedirect = `/login?next=${encodeURIComponent(`/events/${eventId}`)}`;

  return (
    <main className="app-container">
      <header style={{ marginBottom: "3rem", display: "flex", gap: "1.5rem", alignItems: "center" }}>
        <button
          onClick={() => router.push(user?.is_anonymous ? "/" : "/dashboard")}
          className="bg-transparent hover:bg-[var(--subtle-gray)] border border-[var(--border-subtle)] text-[var(--text-main)] p-[10px] rounded-xl cursor-pointer transition-colors"
          title={user?.is_anonymous ? "Back to Home" : "Back to Dashboard"}
        >
          <ArrowLeft size={20} />
        </button>

        <div style={{ flex: 1 }}>
          {/* Inline Title Editor logic */}
          {isEditingTitle && isHost ? (
            <div style={{ display: "flex", alignItems: "center", gap: "0.8rem", animation: "slideUpFade 0.2s" }}>
              <input
                type="text"
                value={editedTitle}
                onChange={(e) => setEditedTitle(e.target.value)}
                className="input-glass"
                style={{ fontSize: "1.5rem", fontWeight: "bold", padding: "8px 16px", margin: 0, width: "100%", maxWidth: "400px" }}
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleTitleUpdate();
                  if (e.key === "Escape") setIsEditingTitle(false);
                }}
              />
              <button
                onClick={handleTitleUpdate}
                style={{ background: "var(--accent-secondary)", border: "none", color: "white", padding: "12px", borderRadius: "12px", cursor: "pointer" }}
              >
                <Check size={20} />
              </button>
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
              <h1 className="text-gradient" style={{ margin: 0, fontSize: "2.2rem", display: "flex", alignItems: "center" }}>
                {eventDetails.title}
              </h1>
              {isHost && (
                <button
                  onClick={() => setIsEditingTitle(true)}
                  className="bg-transparent hover:bg-[var(--subtle-gray)] border-none text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer p-2 rounded-lg transition-colors"
                  title="Edit Session Name"
                >
                  <Edit2 size={18} />
                </button>
              )}
              {user && user.is_anonymous && (
                <button
                  onClick={() => router.push(claimRedirect)}
                  className="btn-outline !rounded-lg !px-3 !py-2 !text-sm !font-bold ml-auto"
                >
                  <UserPlus size={16} /> Claim Account
                </button>
              )}
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(window.location.href);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  } catch (err) {
                    console.error("Failed to copy: ", err);
                    prompt("Copy the link manually:", window.location.href);
                  }
                }}
                style={{ background: copied ? "var(--success)" : "var(--accent-secondary)", border: "none", color: "white", padding: "8px 12px", borderRadius: "8px", cursor: "pointer", display: "flex", alignItems: "center", gap: "6px", fontSize: "0.9rem", fontWeight: "bold", marginLeft: user?.is_anonymous ? "0" : "auto", transition: "all 0.2s" }}
                title="Copy Invite Link"
              >
                {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? "Copied!" : "Share"}
              </button>
            </div>
          )}

          <div style={{ display: "flex", gap: "10px", alignItems: "center", margin: "5px 0 0 0", flexWrap: "wrap" }}>
            <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.95rem" }}>Event Planning Room</p>
            {isHost ? (
              <>
                <select
                  value={eventDetails.status || "planning"}
                  onChange={async (e) => {
                    const newStatus = e.target.value;
                    setEventDetails({ ...eventDetails, status: newStatus });
                    const { error } = await supabase
                      .from("events")
                      .update({ status: newStatus })
                      .eq("id", eventId)
                      .eq("host_id", user!.id);
                    if (error) {
                      alert("Failed to save to DB: " + error.message);
                    }
                  }}
                  style={{
                    background: "var(--subtle-gray)",
                    border: "1px solid var(--border-subtle)",
                    color: "var(--text-main)",
                    padding: "2px 8px",
                    borderRadius: "12px",
                    fontSize: "0.80rem",
                    fontWeight: "bold",
                    outline: "none",
                    cursor: "pointer",
                    textTransform: "uppercase",
                  }}
                >
                  <option value="planning" style={{ color: "#f8fafc", background: "#0f172a" }}>PLANNING</option>
                  <option value="planned" style={{ color: "#f8fafc", background: "#0f172a" }}>PLANNED</option>
                </select>

                <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                  <Shield size={14} className="text-text-muted" />
                  <select
                    aria-label="Participant Permission Mode"
                    value={roomPermission}
                    onChange={(e) => handlePermissionModeChange(e.target.value as PermissionLevel)}
                    style={{
                      background: "var(--subtle-gray)",
                      border: "1px solid var(--border-subtle)",
                      color: "var(--text-main)",
                      padding: "2px 8px",
                      borderRadius: "12px",
                      fontSize: "0.80rem",
                      fontWeight: "bold",
                      outline: "none",
                      cursor: "pointer",
                    }}
                  >
                    <option value="full_edit" style={{ color: "#f8fafc", background: "#0f172a" }}>Full Edit</option>
                    <option value="suggestion" style={{ color: "#f8fafc", background: "#0f172a" }}>Suggestion Mode</option>
                    <option value="view_only" style={{ color: "#f8fafc", background: "#0f172a" }}>View Only</option>
                  </select>
                </div>
              </>
            ) : (
              <>
                {eventDetails.status && (
                  <span
                    style={{
                      background: "var(--subtle-gray)",
                      border: "1px solid var(--border-subtle)",
                      color: "var(--text-main)",
                      padding: "2px 8px",
                      borderRadius: "12px",
                      fontSize: "0.80rem",
                      fontWeight: "bold",
                      textTransform: "uppercase",
                    }}
                  >
                    {eventDetails.status}
                  </span>
                )}
                {effectivePerm !== "full_edit" && (
                  <span
                    style={{
                      background: "rgba(251, 191, 36, 0.15)",
                      border: "1px solid rgba(251, 191, 36, 0.4)",
                      color: "#fbbf24",
                      padding: "2px 10px",
                      borderRadius: "12px",
                      fontSize: "0.80rem",
                      fontWeight: "bold",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <Shield size={12} />
                    {effectivePerm === "suggestion" ? "Suggestion Mode" : "View Only"}
                  </span>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      {/* Tabs Navigation */}
      <div style={{ display: "flex", gap: "1rem", borderBottom: "1px solid var(--border-subtle)", marginBottom: "2rem" }}>
        {(["calendar", "brainstorm", "agenda"] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            style={{
              background: "transparent",
              border: "none",
              padding: "10px 20px",
              fontSize: "1rem",
              fontWeight: "bold",
              color: activeTab === tab ? "var(--accent-primary)" : "var(--text-muted)",
              borderBottom: activeTab === tab ? "2px solid var(--accent-primary)" : "2px solid transparent",
              cursor: "pointer",
              textTransform: "capitalize",
              transition: "0.2s",
            }}
          >
            {tab === "calendar" ? "Availability Calendar" : tab === "brainstorm" ? "Brainstorming" : "Final Agenda"}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
        {activeTab === "calendar" && (
          <CommunalCalendar
            eventId={eventId}
            participantId={participant.id}
            startDate={eventDetails.start_date ?? undefined}
            endDate={eventDetails.end_date ?? undefined}
            canEdit={canContribute}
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
          />
        )}
      </div>
    </main>
  );
}
