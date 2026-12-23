"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { supabase } from "@/utils/supabase";
import { sanitizeHttpUrl } from "@/utils/urlSafety";
import { buildIcsEvent, downloadIcsFile } from "@/utils/icsCalendar";
import { formatAppError } from "@/utils/errorMessages";
import { useToast } from "@/components/ToastProvider";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState } from "@/components/EmptyState";
import { AgendaContentSkeleton } from "@/components/TerminalSkeletons";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { AgendaItem, BrainstormIdea, IdeaVote } from "@/types/groupsync";
import {
  GripVertical,
  Trash2,
  RotateCcw,
  Lock,
  Unlock,
  Sparkles,
  Plus,
  ListChecks,
  Check,
  StickyNote,
  ExternalLink,
  AlertCircle,
  CalendarPlus,
} from "lucide-react";

type FilterMode = "all" | "remaining" | "done";

export default function AgendaModule({
  eventId,
  eventTitle,
  startDate,
  endDate,
  canEdit = true,
  isHost = false,
  eventStatus = "planning",
  onFinalizeToggle,
}: {
  eventId: string;
  eventTitle?: string;
  startDate?: string;
  endDate?: string;
  canEdit?: boolean;
  isHost?: boolean;
  eventStatus?: string;
  onFinalizeToggle?: () => Promise<void> | void;
}) {
  const { toast } = useToast();
  const [items, setItems] = useState<AgendaItem[]>([]);
  const [allIdeas, setAllIdeas] = useState<BrainstormIdea[]>([]);
  const [loading, setLoading] = useState(true);
  const [autoGenerating, setAutoGenerating] = useState(false);
  const [needsChecklistMigration, setNeedsChecklistMigration] = useState(false);

  // Quick-add custom task state
  const [quickTitle, setQuickTitle] = useState("");
  const [quickNote, setQuickNote] = useState("");
  const [addingCustom, setAddingCustom] = useState(false);

  // Inline note editing & filtering
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [resettingChecks, setResettingChecks] = useState(false);
  const [finalizing, setFinalizing] = useState(false);

  // Confirm Clear Checklist dialog state
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearingLoading, setClearingLoading] = useState(false);

  // Optional target date & time synced to event
  const [dateStr, setDateStr] = useState("");
  const [agendaStartTime, setAgendaStartTime] = useState<string | null>(null);
  const [agendaEndTime, setAgendaEndTime] = useState<string | null>(null);

  const fetchSeqRef = useRef(0);
  const activeMutationsRef = useRef(0);
  const isDraggingRef = useRef(false);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const fetchAgenda = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++fetchSeqRef.current;
    try {
      const { data: evData } = await supabase
        .from("events")
        .select("agenda_date, agenda_start_time, agenda_end_time")
        .eq("id", eventId)
        .maybeSingle();

      if (seq !== fetchSeqRef.current) return;

      if (evData) {
        setDateStr(evData.agenda_date || startDate || "");
        setAgendaStartTime(evData.agenda_start_time || null);
        setAgendaEndTime(evData.agenda_end_time || null);
      }

      const [agendaRes, ideasRes] = await Promise.all([
        supabase
          .from("agenda_items")
          .select(
            `
            id, event_id, idea_id, custom_title, notes, is_completed, completed_at, completed_by_name, duration_mins, order_index,
            idea:brainstorm_ideas ( title, url, provider_name )
          `
          )
          .eq("event_id", eventId)
          .order("order_index", { ascending: true }),
        supabase
          .from("brainstorm_ideas")
          .select("*")
          .eq("event_id", eventId)
          .order("created_at", { ascending: false }),
      ]);

      if (seq !== fetchSeqRef.current) return;

      let rawItems = agendaRes.data as unknown[] | null;

      if (agendaRes.error) {
        const msg = agendaRes.error.message.toLowerCase();
        const isMissingCol =
          agendaRes.error.code === "42703" ||
          msg.includes("is_completed") ||
          msg.includes("custom_title") ||
          msg.includes("notes");

        if (!isMissingCol) throw agendaRes.error;

        setNeedsChecklistMigration(true);
        const legacyRes = await supabase
          .from("agenda_items")
          .select(
            `
            id, event_id, idea_id, duration_mins, order_index,
            idea:brainstorm_ideas ( title, url, provider_name )
          `
          )
          .eq("event_id", eventId)
          .order("order_index", { ascending: true });

        if (seq !== fetchSeqRef.current) return;
        if (legacyRes.error) throw legacyRes.error;
        rawItems = (legacyRes.data || []).map((d) => ({
          ...d,
          custom_title: null,
          notes: null,
          is_completed: false,
          completed_at: null,
          completed_by_name: null,
        }));
      } else {
        setNeedsChecklistMigration(false);
      }

      const formatted = (rawItems || []).map((row) => {
        const d = row as Record<string, unknown>;
        return {
          ...d,
          is_completed: Boolean(d.is_completed),
          idea: Array.isArray(d.idea) ? d.idea[0] ?? null : d.idea ?? null,
        } as AgendaItem;
      });
      setItems(formatted);

      if (ideasRes.data) {
        setAllIdeas(ideasRes.data as BrainstormIdea[]);
      }
    } catch (err) {
      if (opts?.silent) {
        console.warn("[AgendaModule] background refresh failed:", err);
      } else {
        toast({
          variant: "error",
          code: "AGENDA_LOAD_FAILED",
          title: "Failed to load checklist",
          description: formatAppError(err),
        });
      }
    } finally {
      setLoading(false);
    }
  }, [eventId, startDate, toast]);

  const { scheduleRefresh } = useRealtimeRefresh(
    (opts) => fetchAgenda(opts),
    {
      debounceMs: 220,
      shouldDefer: () => activeMutationsRef.current > 0 || isDraggingRef.current,
    }
  );

  useEffect(() => {
    void Promise.resolve().then(() => fetchAgenda());

    let hasSubscribedOnce = false;
    const channel = supabase
      .channel(`agenda-sync-${eventId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "agenda_items", filter: `event_id=eq.${eventId}` },
        () => {
          scheduleRefresh();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "brainstorm_ideas", filter: `event_id=eq.${eventId}` },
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
  }, [eventId, fetchAgenda, scheduleRefresh]);

  const updateAgendaDate = async (val: string) => {
    if (!canEdit) return;
    setDateStr(val);

    const { error } = await supabase
      .from("events")
      .update({ agenda_date: val || null })
      .eq("id", eventId);

    if (error) {
      toast({
        variant: "error",
        code: "DATE_SAVE_FAILED",
        title: "Failed to save target date",
        description: formatAppError(error),
      });
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    isDraggingRef.current = false;
    if (!canEdit || filterMode !== "all") return;
    const { active, over } = event;

    if (over && active.id !== over.id) {
      const oldIndex = items.findIndex((item) => item.id === active.id);
      const newIndex = items.findIndex((item) => item.id === over.id);
      if (oldIndex < 0 || newIndex < 0) return;

      const reordered = arrayMove(items, oldIndex, newIndex);
      setItems(reordered.map((item, index) => ({ ...item, order_index: index })));

      activeMutationsRef.current += 1;
      try {
        const results = await Promise.all(
          reordered.map((item, index) =>
            supabase.from("agenda_items").update({ order_index: index }).eq("id", item.id)
          )
        );

        const failed = results.find((r) => r.error);
        if (failed?.error) {
          toast({
            variant: "error",
            code: "REORDER_FAILED",
            title: "Could not save new order",
            description: formatAppError(failed.error),
          });
          fetchAgenda();
        }
      } finally {
        activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
      }
    }
  };

  const handleToggleComplete = async (item: AgendaItem) => {
    const nextCompleted = !Boolean(item.is_completed);
    const previous = items;

    setItems((prev) =>
      prev.map((row) =>
        row.id === item.id
          ? {
              ...row,
              is_completed: nextCompleted,
              completed_at: nextCompleted ? new Date().toISOString() : null,
              completed_by_name: nextCompleted ? row.completed_by_name || "You" : null,
            }
          : row
      )
    );

    const { data, error } = await supabase.rpc("toggle_agenda_item_completion", {
      p_item_id: item.id,
      p_is_completed: nextCompleted,
    });

    const isMissingRpc =
      error?.code === "PGRST202" ||
      (error?.message || "").toLowerCase().includes("toggle_agenda_item_completion");

    if (isMissingRpc) {
      if (canEdit && !needsChecklistMigration) {
        const { error: updErr } = await supabase
          .from("agenda_items")
          .update({
            is_completed: nextCompleted,
            completed_at: nextCompleted ? new Date().toISOString() : null,
          })
          .eq("id", item.id);
        if (!updErr) return;
      }

      setItems(previous);
      toast({
        variant: "warning",
        code: "MIGRATION_REQUIRED",
        title: "Checklist SQL update required",
        description:
          "Run supabase_agenda_checklist_migration.sql in your Supabase SQL Editor to enable live checklist checkoffs.",
      });
      return;
    }

    if (error) {
      setItems(previous);
      toast({
        variant: "error",
        code: "CHECK_FAILED",
        title: "Could not update checklist item",
        description: formatAppError(error),
      });
      return;
    }

    const updated = Array.isArray(data) ? data[0] : null;
    if (updated) {
      setItems((prev) =>
        prev.map((row) =>
          row.id === item.id
            ? {
                ...row,
                is_completed: Boolean(updated.is_completed),
                completed_at: (updated.completed_at as string | null) ?? null,
                completed_by_name: (updated.completed_by_name as string | null) ?? null,
              }
            : row
        )
      );
    }
  };

  const handleResetCheckmarks = async () => {
    if (!canEdit || resettingChecks) return;
    const checkedItems = items.filter((i) => i.is_completed);
    if (checkedItems.length === 0) return;

    activeMutationsRef.current += 1;
    setResettingChecks(true);
    const previous = items;
    setItems((prev) =>
      prev.map((row) => ({
        ...row,
        is_completed: false,
        completed_at: null,
        completed_by_name: null,
      }))
    );

    try {
      const results = await Promise.all(
        checkedItems.map((i) =>
          supabase.rpc("toggle_agenda_item_completion", {
            p_item_id: i.id,
            p_is_completed: false,
          })
        )
      );
      const firstErr = results.find((r) => r.error)?.error;
      if (firstErr) throw firstErr;

      toast({
        variant: "success",
        title: "Checkmarks reset",
        description: `Unchecked ${checkedItems.length} completed item(s).`,
      });
    } catch (err: unknown) {
      setItems(previous);
      toast({
        variant: "error",
        code: "RESET_CHECKS_FAILED",
        title: "Could not reset checkmarks",
        description: formatAppError(err),
      });
    } finally {
      activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
      setResettingChecks(false);
    }
  };

  const handleSaveNote = async (itemId: string, noteText: string) => {
    if (!canEdit) return;
    const trimmed = noteText.trim();
    const previous = items;
    setItems((prev) =>
      prev.map((row) => (row.id === itemId ? { ...row, notes: trimmed || null } : row))
    );
    setEditingNoteId(null);

    const { error } = await supabase
      .from("agenda_items")
      .update({ notes: trimmed || null })
      .eq("id", itemId);

    if (error) {
      setItems(previous);
      toast({
        variant: "error",
        code: "NOTE_SAVE_FAILED",
        title: "Could not save item note",
        description: formatAppError(error),
      });
    }
  };

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || addingCustom) return;
    const trimmedTitle = quickTitle.trim();
    const trimmedNote = quickNote.trim();
    if (!trimmedTitle) return;

    setAddingCustom(true);
    try {
      const nextOrder =
        items.length > 0 ? Math.max(...items.map((i) => i.order_index)) + 1 : 0;

      const { error } = await supabase.from("agenda_items").insert([
        {
          event_id: eventId,
          idea_id: null,
          custom_title: trimmedTitle,
          notes: trimmedNote || null,
          duration_mins: 60,
          order_index: nextOrder,
          is_completed: false,
        },
      ]);

      if (error) {
        const lower = error.message.toLowerCase();
        if (lower.includes("null value in column") || lower.includes("custom_title")) {
          toast({
            variant: "warning",
            code: "MIGRATION_REQUIRED",
            title: "Checklist SQL update required",
            description:
              "Run supabase_agenda_checklist_migration.sql in Supabase SQL Editor to add standalone checklist tasks.",
          });
        } else {
          toast({
            variant: "error",
            code: "ADD_TASK_FAILED",
            title: "Failed to add checklist item",
            description: formatAppError(error),
          });
        }
        return;
      }

      setQuickTitle("");
      setQuickNote("");
      toast({
        variant: "success",
        code: "ADDED",
        title: "Added to checklist",
        description: `"${trimmedTitle}" is ready on the agenda checklist.`,
      });
      await fetchAgenda();
    } finally {
      setAddingCustom(false);
    }
  };

  const removeFromAgenda = async (id: string) => {
    if (!canEdit) return;
    const previous = items;
    setItems((prev) => prev.filter((item) => item.id !== id));
    const { error } = await supabase.from("agenda_items").delete().eq("id", id);
    if (error) {
      setItems(previous);
      toast({
        variant: "error",
        code: "REMOVE_FAILED",
        title: "Could not remove item",
        description: formatAppError(error),
      });
    }
  };

  const confirmClearChecklist = async () => {
    if (!canEdit || items.length === 0) return;
    activeMutationsRef.current += 1;
    setClearingLoading(true);
    const previous = items;
    setItems([]);

    let error: unknown = null;
    try {
      const res = await supabase.from("agenda_items").delete().eq("event_id", eventId);
      error = res.error;
    } finally {
      activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
      setClearingLoading(false);
      setClearConfirmOpen(false);
    }

    if (error) {
      setItems(previous);
      toast({
        variant: "error",
        code: "CLEAR_FAILED",
        title: "Failed to clear checklist",
        description: formatAppError(error),
      });
    } else {
      toast({
        variant: "success",
        title: "Checklist cleared",
        description: "Brainstorm ideas remain available in the backlog on the right.",
      });
    }
  };

  const handleAddPoolIdea = async (ideaId: string) => {
    if (!canEdit) return;
    const nextOrder =
      items.length > 0 ? Math.max(...items.map((i) => i.order_index)) + 1 : 0;

    const { error } = await supabase.from("agenda_items").insert([
      {
        event_id: eventId,
        idea_id: ideaId,
        duration_mins: 60,
        order_index: nextOrder,
      },
    ]);

    if (error) {
      toast({
        variant: "error",
        code: "ADD_FAILED",
        title: "Failed to add item",
        description: formatAppError(error),
      });
    } else {
      toast({
        variant: "success",
        title: "Added to checklist",
      });
      fetchAgenda();
    }
  };

  const handleAutoGenerateTop3 = async () => {
    if (!canEdit) return;
    activeMutationsRef.current += 1;
    setAutoGenerating(true);
    try {
      const [{ data: ideaRows, error: ideaErr }, { data: voteRows, error: voteErr }] =
        await Promise.all([
          supabase.from("brainstorm_ideas").select("*").eq("event_id", eventId),
          supabase.from("idea_votes").select("*").eq("event_id", eventId),
        ]);

      if (ideaErr) throw ideaErr;
      if (voteErr) throw voteErr;

      const pool = (ideaRows || []) as BrainstormIdea[];
      if (pool.length === 0) {
        toast({
          variant: "info",
          title: "No brainstorm pitches yet",
          description: "Submit ideas in the Brainstorm tab first to pull top picks here.",
        });
        return;
      }

      const points: Record<string, number> = {};
      ((voteRows || []) as IdeaVote[]).forEach((v) => {
        const rank = v.rank_value ?? v.rank_position ?? 0;
        const pts = rank === 1 ? 3 : rank === 2 ? 2 : rank === 3 ? 1 : 0;
        points[v.idea_id] = (points[v.idea_id] || 0) + pts;
      });

      const sorted = [...pool].sort((a, b) => (points[b.id] || 0) - (points[a.id] || 0));
      const existingIds = new Set(items.map((i) => i.idea_id).filter(Boolean));
      let nextOrder =
        items.length > 0 ? Math.max(...items.map((i) => i.order_index)) + 1 : 0;

      const toInsert = sorted
        .slice(0, 3)
        .filter((idea) => !existingIds.has(idea.id))
        .map((idea) => ({
          event_id: eventId,
          idea_id: idea.id,
          duration_mins: 60,
          order_index: nextOrder++,
        }));

      if (toInsert.length === 0) {
        toast({
          variant: "info",
          title: "Already on checklist",
          description: "Top 3 ranked ideas are already in your agenda checklist.",
        });
        return;
      }

      const { error } = await supabase.from("agenda_items").insert(toInsert);
      if (error) throw error;

      toast({
        variant: "success",
        code: "CHECKLIST UPDATED",
        title: `Added ${toInsert.length} top pick(s)`,
        description: "Drag items to reorder, add notes, or check them off live.",
      });
      fetchAgenda();
    } catch (err: unknown) {
      toast({
        variant: "error",
        code: "AUTOGEN_FAILED",
        title: "Could not pull top ideas",
        description: formatAppError(err),
      });
    } finally {
      activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
      setAutoGenerating(false);
    }
  };

  const { completedCount, remainingCount, progressPct } = useMemo(() => {
    const done = items.filter((i) => Boolean(i.is_completed)).length;
    const total = items.length;
    const rem = total - done;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { completedCount: done, remainingCount: rem, progressPct: pct };
  }, [items]);

  const indexedItems = useMemo(() => {
    const withIndex = items.map((item, idx) => ({ item, stepNumber: idx + 1 }));
    if (filterMode === "remaining") {
      return withIndex.filter(({ item }) => !item.is_completed);
    }
    if (filterMode === "done") {
      return withIndex.filter(({ item }) => Boolean(item.is_completed));
    }
    return withIndex;
  }, [items, filterMode]);

  const unaddedIdeas = useMemo(() => {
    const scheduledIds = new Set(items.map((i) => i.idea_id).filter(Boolean));
    return allIdeas.filter((idea) => !scheduledIds.has(idea.id));
  }, [allIdeas, items]);

  const handleExportAgendaIcs = () => {
    const targetDate =
      dateStr || startDate || new Date().toISOString().slice(0, 10);
    const checklistLines = items.map((it, idx) => {
      const title = it.custom_title || it.idea?.title || "Agenda Item";
      const status = it.is_completed ? "[x]" : "[ ]";
      const note = it.notes ? ` — ${it.notes}` : "";
      return `${idx + 1}. ${status} ${title}${note}`;
    });
    const description =
      checklistLines.length > 0
        ? `Agenda Checklist:\n${checklistLines.join("\n")}`
        : "GroupSync Event";

    const ics = buildIcsEvent({
      uid: `agenda-${eventId}`,
      title: eventTitle || "GroupSync Event",
      description,
      startDate: targetDate,
      startTime: agendaStartTime,
      endTime: agendaEndTime,
      url: typeof window !== "undefined" ? window.location.href : undefined,
    });
    const slug = (eventTitle || "groupsync-agenda")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    downloadIcsFile(`${slug || "groupsync-agenda"}.ics`, ics);
  };

  if (loading) {
    return <AgendaContentSkeleton />;
  }

  const isLocked = eventStatus === "planned";

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
      {/* Left Primary Column */}
      <section className="lg:col-span-8 flex flex-col gap-gutter-md">
        {needsChecklistMigration && (
          <div
            role="status"
            className="rounded-md border border-status-negotiable bg-status-negotiable-container text-on-status-negotiable-container px-gutter-lg py-gutter-md flex items-start gap-gutter-sm"
          >
            <AlertCircle size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
            <div className="font-body text-body-sm">
              <strong>Checklist database upgrade needed:</strong> Run{" "}
              <code className="font-mono text-mono-sm">supabase_agenda_checklist_migration.sql</code>{" "}
              in your Supabase SQL Editor to enable custom quick-add items, notes, and live checkoffs.
            </div>
          </div>
        )}

        {/* Agenda Checklist Control Header */}
        <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex flex-wrap items-center justify-between gap-gutter-md">
            <div>
              <span className="font-label text-label-sm text-on-surface-variant">
                FINALIZED AGENDA CHECKLIST
              </span>
              <h2 className="font-headline text-headline-md text-on-surface">
                Meeting &amp; Event Checklist
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-gutter-sm">
              <button
                type="button"
                onClick={handleExportAgendaIcs}
                title="Download .ics file to add this event and checklist to Apple, Google, or Outlook Calendar"
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low"
              >
                <CalendarPlus size={14} aria-hidden="true" />
                <span>Add to Calendar (.ics)</span>
              </button>

              {canEdit ? (
                <>
                  {items.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setClearConfirmOpen(true)}
                      className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low"
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                      <span>Clear Checklist</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={autoGenerating}
                    onClick={handleAutoGenerateTop3}
                    className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
                  >
                    <Sparkles size={15} aria-hidden="true" />
                    <span>{autoGenerating ? "Pulling Picks..." : "Pull Top 3 from Brainstorm"}</span>
                  </button>
                </>
              ) : (
                <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-status-open-container text-on-status-open-container font-mono text-mono-sm">
                  <Lock size={12} aria-hidden="true" />
                  LOCKED · LIVE CHECKOFF ACTIVE
                </span>
              )}
            </div>
          </div>

          <div className="pt-gutter-sm border-t border-outline-variant flex flex-wrap items-center justify-between gap-gutter-md">
            <div className="flex flex-wrap items-center gap-gutter-md">
              <div className="flex items-center gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface-variant">
                  EVENT DATE:
                </span>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={dateStr}
                  min={startDate || undefined}
                  max={endDate || undefined}
                  onChange={(e) => updateAgendaDate(e.target.value)}
                  className="rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface disabled:opacity-60"
                />
                {canEdit && dateStr && (
                  <button
                    type="button"
                    onClick={() => updateAgendaDate("")}
                    className="text-on-surface-variant hover:text-on-surface px-1 font-mono text-mono-md"
                    aria-label="Clear event date"
                  >
                    &times;
                  </button>
                )}
              </div>

              {/* Filter Tabs */}
              <div
                role="tablist"
                aria-label="Filter checklist items"
                className="inline-flex items-center p-gutter-xs rounded bg-surface-container border border-outline-variant gap-gutter-xs"
              >
                {(
                  [
                    ["all", `All (${items.length})`],
                    ["remaining", `Remaining (${remainingCount})`],
                    ["done", `Done (${completedCount})`],
                  ] as [FilterMode, string][]
                ).map(([mode, label]) => {
                  const selected = filterMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setFilterMode(mode)}
                      className={`btn-press px-gutter-sm py-1 rounded-sm font-label text-label-sm ${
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
            </div>

            <span className="font-mono text-mono-sm text-on-surface-variant">
              {canEdit
                ? filterMode === "all"
                  ? "DRAG ITEMS TO REORDER · CHECK TO COMPLETE"
                  : "SWITCH TO ALL TO REORDER"
                : "CLICK CHECKBOXES AS YOU COMPLETE ITEMS"}
            </span>
          </div>
        </div>

        {/* Quick-Add Checklist Item Form */}
        {canEdit && (
          <form
            onSubmit={handleQuickAdd}
            className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-md flex flex-col sm:flex-row items-stretch sm:items-center gap-gutter-sm"
          >
            <input
              type="text"
              maxLength={140}
              required
              placeholder="Add an agenda task or item (e.g., Book venue, Confirm reservations)..."
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              className="flex-1 rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface"
            />
            <input
              type="text"
              maxLength={240}
              placeholder="Optional note..."
              value={quickNote}
              onChange={(e) => setQuickNote(e.target.value)}
              className="sm:w-52 rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface"
            />
            <button
              type="submit"
              disabled={addingCustom || !quickTitle.trim()}
              className="btn-press inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-50 shrink-0"
            >
              <Plus size={15} aria-hidden="true" />
              <span>{addingCustom ? "Adding..." : "Add Item"}</span>
            </button>
          </form>
        )}

        {/* Checklist Items or Empty State */}
        {items.length === 0 ? (
          <EmptyState
            icon={<ListChecks size={22} aria-hidden="true" />}
            kicker={allIdeas.length > 0 ? "CHECKLIST READY" : "NO ITEMS YET"}
            title={
              allIdeas.length > 0
                ? "Your Agenda Checklist Is Empty"
                : "Build Your Meeting or Event Checklist"
            }
            description={
              allIdeas.length > 0
                ? canEdit
                  ? "Pull your top-voted pitches from Brainstorm, add items from the Backlog on the right, or type a task above."
                  : "No items have been added to this checklist yet."
                : canEdit
                ? "Add tasks directly above, or submit & vote on ideas in the Brainstorm tab and pull your favorites into this checklist."
                : "Check back once the host adds items to the checklist."
            }
            action={
              canEdit && allIdeas.length > 0
                ? {
                    label: autoGenerating ? "Pulling Picks..." : "Pull Top 3 from Brainstorm",
                    onClick: handleAutoGenerateTop3,
                  }
                : undefined
            }
          />
        ) : indexedItems.length === 0 ? (
          <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl text-center flex flex-col items-center gap-gutter-sm">
            <span className="font-mono text-mono-sm text-on-surface-variant uppercase">
              {filterMode === "remaining" ? "ALL ITEMS COMPLETED" : "NO COMPLETED ITEMS YET"}
            </span>
            <p className="font-body text-body-md text-on-surface-variant">
              {filterMode === "remaining"
                ? "Everything on this agenda checklist is checked off."
                : "Tick any checklist item to track what your group has finished."}
            </p>
            <button
              type="button"
              onClick={() => setFilterMode("all")}
              className="btn-press px-gutter-md py-gutter-xs rounded border border-outline-variant bg-surface-low font-label text-label-sm text-on-surface hover:bg-surface-container"
            >
              Show All ({items.length})
            </button>
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={() => {
              isDraggingRef.current = true;
            }}
            onDragCancel={() => {
              isDraggingRef.current = false;
            }}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={indexedItems.map(({ item }) => item.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="flex flex-col gap-gutter-sm">
                {indexedItems.map(({ item, stepNumber }) => (
                  <SortableChecklistCard
                    key={item.id}
                    item={item}
                    stepNumber={stepNumber}
                    canEdit={canEdit}
                    canDrag={canEdit && filterMode === "all"}
                    isEditingNote={editingNoteId === item.id}
                    onToggleComplete={handleToggleComplete}
                    onStartEditNote={() => setEditingNoteId(item.id)}
                    onCancelEditNote={() => setEditingNoteId(null)}
                    onSaveNote={handleSaveNote}
                    onRemove={removeFromAgenda}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </section>

      {/* Right Intelligence Rail */}
      <aside className="lg:col-span-4 flex flex-col gap-gutter-md">
        {/* Completion Progress Card */}
        <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <header className="flex items-center justify-between gap-gutter-sm">
            <div>
              <span className="font-label text-label-sm text-on-surface-variant">
                COMPLETION TRACKER
              </span>
              <h2 className="font-headline text-headline-md text-on-surface">
                Agenda Progress
              </h2>
            </div>
            <span
              className={`font-mono text-mono-sm px-gutter-sm py-gutter-xs rounded-sm tabular-nums ${
                items.length > 0 && remainingCount === 0
                  ? "bg-status-open text-on-status-open"
                  : completedCount > 0
                  ? "bg-status-open-container text-on-status-open-container"
                  : "bg-surface-container text-on-surface-variant"
              }`}
            >
              {items.length > 0 && remainingCount === 0
                ? "ALL DONE"
                : completedCount > 0
                ? `${progressPct}% DONE`
                : "NOT STARTED"}
            </span>
          </header>

          {/* Progress Bar */}
          <div className="flex flex-col gap-gutter-xs">
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPct}
              aria-label="Checklist completion progress"
              className="h-2.5 w-full rounded-full bg-surface-container overflow-hidden border border-outline-variant"
            >
              <div
                className="h-full bg-status-open transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-gutter-sm">
            <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">COMPLETED</span>
              <span className="font-mono text-headline-md text-on-surface tabular-nums">
                {completedCount} / {items.length}
              </span>
              <span className="font-mono text-mono-sm text-on-surface-variant">
                Checked off
              </span>
            </div>

            <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">REMAINING</span>
              <span className="font-mono text-headline-md text-on-surface tabular-nums">
                {remainingCount}
              </span>
              <span className="font-mono text-mono-sm text-on-surface-variant">
                Still to do
              </span>
            </div>
          </div>

          {canEdit && completedCount > 0 && (
            <button
              type="button"
              disabled={resettingChecks}
              onClick={handleResetCheckmarks}
              className="btn-press w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-sm text-on-surface hover:bg-surface-low disabled:opacity-60"
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>{resettingChecks ? "Resetting..." : "Reset Checkmarks"}</span>
            </button>
          )}
        </section>

        {/* Brainstorm Ideas Backlog */}
        <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <header className="flex items-center justify-between gap-gutter-sm">
            <div>
              <span className="font-label text-label-sm text-on-surface-variant">
                BRAINSTORM BACKLOG
              </span>
              <h2 className="font-headline text-headline-md text-on-surface">
                Ready to Add
              </h2>
            </div>
            <span className="font-mono text-mono-sm px-gutter-sm py-gutter-xs rounded-sm bg-surface-container text-on-surface tabular-nums">
              {unaddedIdeas.length} {unaddedIdeas.length === 1 ? "IDEA" : "IDEAS"}
            </span>
          </header>

          {unaddedIdeas.length === 0 ? (
            <div className="rounded border border-dashed border-outline-variant p-gutter-md text-center font-body text-body-sm text-on-surface-variant">
              {allIdeas.length === 0
                ? "Submitted brainstorm ideas will appear here so you can add them with one click."
                : "All brainstormed ideas are already on your checklist."}
            </div>
          ) : (
            <div className="flex flex-col gap-gutter-sm">
              {unaddedIdeas.map((idea) => (
                <div
                  key={idea.id}
                  className="rounded bg-surface-low border border-outline-variant p-gutter-sm flex items-center justify-between gap-gutter-sm"
                >
                  <div className="min-w-0">
                    <div className="font-title text-title-sm text-on-surface truncate">
                      {idea.title}
                    </div>
                    <div className="font-mono text-mono-sm text-on-surface-variant uppercase truncate">
                      {idea.provider_name || "IDEA"}
                    </div>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => handleAddPoolIdea(idea.id)}
                      className="btn-press inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-sm text-on-surface hover:bg-surface-container shrink-0"
                    >
                      <Plus size={13} aria-hidden="true" />
                      <span>Add</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Host Finalize & Lock Card */}
        {isHost && onFinalizeToggle && (
          <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between gap-gutter-sm">
              <div>
                <span className="font-label text-label-sm text-on-surface-variant">
                  HOST EXECUTION
                </span>
                <h2 className="font-headline text-headline-md text-on-surface">
                  Finalize Agenda
                </h2>
              </div>
              <span className="font-mono text-mono-sm text-on-surface-variant uppercase">
                {isLocked ? "LOCKED" : "OPEN"}
              </span>
            </div>

            <p className="font-body text-body-sm text-on-surface-variant">
              {isLocked
                ? "Checklist items and order are locked. Everyone in the session can still check off completed items live."
                : "Locking the checklist freezes its items and order while letting the whole group check things off live."}
            </p>

            <button
              type="button"
              disabled={finalizing}
              onClick={async () => {
                if (finalizing) return;
                setFinalizing(true);
                try {
                  await onFinalizeToggle();
                } finally {
                  setFinalizing(false);
                }
              }}
              className={`btn-press w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm rounded font-label text-label-lg disabled:opacity-60 ${
                isLocked
                  ? "bg-surface-lowest text-on-surface border border-outline-variant hover:bg-surface-low"
                  : "bg-primary text-on-primary hover:opacity-90"
              }`}
            >
              {isLocked ? (
                <>
                  <Unlock size={15} aria-hidden="true" />
                  <span>{finalizing ? "Unlocking..." : "Unlock Structure"}</span>
                </>
              ) : (
                <>
                  <Lock size={15} aria-hidden="true" />
                  <span>{finalizing ? "Locking..." : "Lock Final Checklist"}</span>
                </>
              )}
            </button>
          </section>
        )}
      </aside>

      {/* Confirm Clear Checklist Dialog */}
      <ConfirmDialog
        open={clearConfirmOpen}
        variant="danger"
        kicker="RESET CHECKLIST"
        title="Clear Entire Checklist?"
        description="This removes all items from the checklist. Your brainstorm pitches and votes remain safe in the Brainstorm Backlog."
        confirmLabel="Clear Checklist"
        loading={clearingLoading}
        onConfirm={confirmClearChecklist}
        onCancel={() => setClearConfirmOpen(false)}
      />
    </div>
  );
}

function SortableChecklistCard({
  item,
  stepNumber,
  canEdit,
  canDrag,
  isEditingNote,
  onToggleComplete,
  onStartEditNote,
  onCancelEditNote,
  onSaveNote,
  onRemove,
}: {
  item: AgendaItem;
  stepNumber: number;
  canEdit: boolean;
  canDrag: boolean;
  isEditingNote: boolean;
  onToggleComplete: (item: AgendaItem) => void;
  onStartEditNote: () => void;
  onCancelEditNote: () => void;
  onSaveNote: (itemId: string, note: string) => void;
  onRemove: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: !canDrag,
  });

  const [noteDraft, setNoteDraft] = useState(item.notes || "");

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 100 : 1,
  };

  const title = item.custom_title || item.idea?.title || "Untitled Agenda Item";
  const isDone = Boolean(item.is_completed);
  const safeIdeaUrl = sanitizeHttpUrl(item.idea?.url);

  return (
    <article
      ref={setNodeRef}
      style={style}
      className={`bg-surface-lowest border rounded-md p-gutter-md flex flex-col gap-gutter-sm transition-colors duration-state-change ${
        isDragging
          ? "border-primary shadow-md opacity-90"
          : isDone
          ? "border-status-open/45 bg-surface-low/60"
          : "border-outline-variant"
      }`}
    >
      <div className="flex items-start justify-between gap-gutter-md">
        <div className="flex items-start gap-gutter-sm flex-1 min-w-0">
          {canDrag && (
            <div
              {...attributes}
              {...listeners}
              className="touch-none select-none p-2 -m-1.5 rounded flex items-center justify-center text-on-surface-variant hover:text-on-surface cursor-grab active:cursor-grabbing shrink-0"
              title="Drag to reorder"
              aria-label={`Reorder ${title}`}
            >
              <GripVertical size={17} aria-hidden="true" />
            </div>
          )}

          {/* Accessible Checklist Checkbox */}
          <button
            type="button"
            role="checkbox"
            aria-checked={isDone}
            aria-label={`Mark "${title}" as ${isDone ? "incomplete" : "completed"}`}
            onClick={() => onToggleComplete(item)}
            className={`btn-press mt-0.5 w-7 h-7 sm:w-6 sm:h-6 rounded border flex items-center justify-center shrink-0 transition-colors ${
              isDone
                ? "bg-status-open border-status-open text-on-status-open"
                : "bg-surface-low border-outline hover:border-primary text-transparent"
            }`}
          >
            <Check size={14} strokeWidth={2.75} aria-hidden="true" />
          </button>

          <div className="flex flex-col gap-gutter-xs flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-gutter-xs">
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {String(stepNumber).padStart(2, "0")}
              </span>
              <span
                className={`px-gutter-sm py-0.5 rounded-sm font-mono text-[10px] uppercase ${
                  item.idea_id
                    ? "bg-secondary-container text-on-secondary-container"
                    : "bg-surface-container text-on-surface-variant"
                }`}
              >
                {item.idea?.provider_name || (item.idea_id ? "BRAINSTORM" : "TASK")}
              </span>
              {isDone && item.completed_by_name && (
                <span className="inline-flex items-center gap-1 px-gutter-sm py-0.5 rounded-sm bg-status-open-container text-on-status-open-container font-mono text-[10px]">
                  <Check size={10} aria-hidden="true" />
                  {item.completed_by_name}
                </span>
              )}
            </div>

            <div className="flex items-center gap-gutter-xs min-w-0">
              <h3
                className={`font-title text-title-sm break-words ${
                  isDone ? "line-through text-on-surface-variant" : "text-on-surface"
                }`}
              >
                {title}
              </h3>
              {safeIdeaUrl && (
                <a
                  href={safeIdeaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-on-surface-variant hover:text-primary shrink-0 p-0.5"
                  title="Open source link"
                  aria-label={`Open link for ${title}`}
                >
                  <ExternalLink size={13} aria-hidden="true" />
                </a>
              )}
            </div>

            {!isEditingNote && item.notes && (
              <p className="font-body text-body-sm text-on-surface-variant break-words">
                {item.notes}
              </p>
            )}
          </div>
        </div>

        {canEdit && (
          <div className="flex items-center gap-gutter-xs shrink-0">
            <button
              type="button"
              onClick={() => {
                if (isEditingNote) {
                  onCancelEditNote();
                } else {
                  setNoteDraft(item.notes || "");
                  onStartEditNote();
                }
              }}
              className={`btn-press p-2 sm:p-gutter-xs rounded ${
                isEditingNote
                  ? "bg-secondary-container text-on-secondary-container"
                  : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container"
              }`}
              title={item.notes ? "Edit note" : "Add note"}
              aria-label={item.notes ? "Edit note" : "Add note"}
            >
              <StickyNote size={15} aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onRemove(item.id)}
              className="btn-press p-2 sm:p-gutter-xs rounded text-on-surface-variant hover:text-status-busy hover:bg-status-busy-container"
              title="Remove from checklist"
              aria-label="Remove from checklist"
            >
              <Trash2 size={15} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {canEdit && isEditingNote && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSaveNote(item.id, noteDraft);
          }}
          className="pl-8 flex flex-wrap items-center gap-gutter-xs"
        >
          <input
            type="text"
            autoFocus
            maxLength={240}
            placeholder="Add details, links, or reminders..."
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onCancelEditNote();
            }}
            className="flex-1 min-w-[180px] rounded border border-outline-variant bg-surface-low px-gutter-sm py-1 font-body text-body-sm text-on-surface"
          />
          <button
            type="submit"
            className="btn-press px-gutter-sm py-1 rounded bg-primary text-on-primary font-label text-label-sm hover:opacity-90"
          >
            Save
          </button>
          <button
            type="button"
            onClick={onCancelEditNote}
            className="btn-press px-gutter-sm py-1 rounded bg-surface-lowest border border-outline-variant font-label text-label-sm text-on-surface-variant hover:bg-surface-low"
          >
            Cancel
          </button>
        </form>
      )}
    </article>
  );
}
