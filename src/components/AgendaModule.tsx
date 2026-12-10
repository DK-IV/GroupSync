"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { supabase } from "@/utils/supabase";
import { formatAppError } from "@/utils/errorMessages";
import { useToast } from "@/components/ToastProvider";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState } from "@/components/EmptyState";
import { AgendaContentSkeleton } from "@/components/TerminalSkeletons";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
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
} from "lucide-react";

type ScheduledAgendaItem = {
  item: AgendaItem;
  timeLabel: string;
  isOverflowing: boolean;
};

function formatDurationBadge(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const hrs = (mins / 60).toFixed(1).replace(/\.0$/, "");
  return `${hrs} hr${hrs === "1" ? "" : "s"}`;
}

export default function AgendaModule({
  eventId,
  startDate,
  endDate,
  canEdit = true,
  isHost = false,
  eventStatus = "planning",
  onFinalizeToggle,
}: {
  eventId: string;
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

  // Confirm Clear Timeline dialog state
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearingLoading, setClearingLoading] = useState(false);

  // Synced configuration state
  const [dateStr, setDateStr] = useState("");
  const [startTimeStr, setStartTimeStr] = useState("");
  const [endTimeStr, setEndTimeStr] = useState("");

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const fetchAgenda = useCallback(async () => {
    try {
      const { data: evData } = await supabase
        .from("events")
        .select("agenda_date, agenda_start_time, agenda_end_time")
        .eq("id", eventId)
        .maybeSingle();

      if (evData) {
        setDateStr(evData.agenda_date || startDate || "");
        setStartTimeStr(evData.agenda_start_time || "");
        setEndTimeStr(evData.agenda_end_time || "");
      }

      const [{ data, error }, { data: ideasData }] = await Promise.all([
        supabase
          .from("agenda_items")
          .select(
            `
            id, event_id, idea_id, duration_mins, order_index,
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

      if (error) throw error;
      const formatted = (data || []).map((d) => ({
        ...d,
        idea: Array.isArray(d.idea) ? d.idea[0] ?? null : d.idea ?? null,
      })) as AgendaItem[];
      setItems(formatted);

      if (ideasData) {
        setAllIdeas(ideasData as BrainstormIdea[]);
      }
    } catch (err) {
      toast({
        variant: "error",
        code: "AGENDA_LOAD_FAILED",
        title: "Failed to load agenda",
        description: formatAppError(err),
      });
    } finally {
      setLoading(false);
    }
  }, [eventId, startDate, toast]);

  useEffect(() => {
    void Promise.resolve().then(() => fetchAgenda());

    const channel = supabase
      .channel(`agenda-sync-${eventId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "agenda_items", filter: `event_id=eq.${eventId}` },
        () => {
          fetchAgenda();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "brainstorm_ideas", filter: `event_id=eq.${eventId}` },
        () => {
          fetchAgenda();
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "events", filter: `id=eq.${eventId}` },
        () => {
          fetchAgenda();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [eventId, fetchAgenda]);

  const updateEventBounds = async (
    field: "agenda_date" | "agenda_start_time" | "agenda_end_time",
    val: string
  ) => {
    if (!canEdit) return;
    if (field === "agenda_date") setDateStr(val);
    if (field === "agenda_start_time") setStartTimeStr(val);
    if (field === "agenda_end_time") setEndTimeStr(val);

    const { error } = await supabase
      .from("events")
      .update({ [field]: val || null })
      .eq("id", eventId);

    if (error) {
      toast({
        variant: "error",
        code: "BOUNDS_SAVE_FAILED",
        title: "Failed to save schedule window",
        description: formatAppError(error),
      });
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    if (!canEdit) return;
    const { active, over } = event;

    if (over && active.id !== over.id) {
      const oldIndex = items.findIndex((item) => item.id === active.id);
      const newIndex = items.findIndex((item) => item.id === over.id);

      const reordered = arrayMove(items, oldIndex, newIndex);
      setItems(reordered.map((item, index) => ({ ...item, order_index: index })));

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
    }
  };

  const updateDuration = async (id: string, newDuration: number) => {
    if (!canEdit) return;
    const previous = items;
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, duration_mins: newDuration } : item))
    );
    const { error } = await supabase
      .from("agenda_items")
      .update({ duration_mins: newDuration })
      .eq("id", id);

    if (error) {
      setItems(previous);
      toast({
        variant: "error",
        code: "DURATION_FAILED",
        title: "Could not update duration",
        description: formatAppError(error),
      });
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
        title: "Could not remove block",
        description: formatAppError(error),
      });
    }
  };

  const confirmClearTimeline = async () => {
    if (!canEdit || items.length === 0) return;
    setClearingLoading(true);
    const previous = items;
    setItems([]);

    const { error } = await supabase.from("agenda_items").delete().eq("event_id", eventId);
    setClearingLoading(false);
    setClearConfirmOpen(false);

    if (error) {
      setItems(previous);
      toast({
        variant: "error",
        code: "CLEAR_FAILED",
        title: "Failed to clear timeline",
        description: formatAppError(error),
      });
    } else {
      toast({
        variant: "success",
        title: "Timeline cleared",
        description: "All blocks were returned to the Unscheduled Pool.",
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
        title: "Added to timeline",
      });
      fetchAgenda();
    }
  };

  const handleAutoGenerateTop3 = async () => {
    if (!canEdit) return;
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
          description: "Submit ideas in the Brainstorm tab first to auto-generate a timeline.",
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
      const existingIds = new Set(items.map((i) => i.idea_id));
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
          title: "Already scheduled",
          description: "Top 3 ranked ideas are already on the timeline.",
        });
        return;
      }

      const { error } = await supabase.from("agenda_items").insert(toInsert);
      if (error) throw error;

      toast({
        variant: "success",
        code: "GENERATED",
        title: `Scheduled ${toInsert.length} top pick(s)`,
        description: "Drag blocks to adjust order or change durations.",
      });
      fetchAgenda();
    } catch (err: unknown) {
      toast({
        variant: "error",
        code: "AUTOGEN_FAILED",
        title: "Could not auto-generate agenda",
        description: formatAppError(err),
      });
    } finally {
      setAutoGenerating(false);
    }
  };

  // Pure calculation of scheduled time blocks & summary KPIs
  const { scheduledItems, totalMins, anyOverflow, endpointLabel, bufferText } = useMemo(() => {
    const hasStartTime = Boolean(startTimeStr);
    const hasEndTime = Boolean(endTimeStr);

    let runningMs = 0;
    let initialMs = 0;
    if (hasStartTime) {
      const base = new Date();
      const [startHour, startMinute] = startTimeStr.split(":").map(Number);
      base.setHours(startHour, startMinute || 0, 0, 0);
      runningMs = base.getTime();
      initialMs = runningMs;
    }

    let masterEndMs = 0;
    if (hasEndTime) {
      const endBase = new Date();
      const [endHour, endMinute] = endTimeStr.split(":").map(Number);
      endBase.setHours(endHour, endMinute || 0, 0, 0);
      masterEndMs = endBase.getTime();
    }

    let accumulatedMins = 0;
    let overflowFlag = false;
    const result: ScheduledAgendaItem[] = [];

    for (const item of items) {
      if (hasStartTime) {
        const blockStartStr = new Date(runningMs).toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
        });
        runningMs += item.duration_mins * 60000;
        const blockEndStr = new Date(runningMs).toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
        });
        const overflowing = hasEndTime ? runningMs > masterEndMs : false;
        if (overflowing) overflowFlag = true;
        result.push({
          item,
          timeLabel: `${blockStartStr} – ${blockEndStr}`,
          isOverflowing: overflowing,
        });
      } else {
        const startOffset = accumulatedMins;
        accumulatedMins += item.duration_mins;
        result.push({
          item,
          timeLabel: `T+${startOffset}m – ${accumulatedMins}m`,
          isOverflowing: false,
        });
      }
    }

    const totalDurationMins = items.reduce((acc, i) => acc + i.duration_mins, 0);

    let endpoint = "Set Start Time";
    if (hasStartTime) {
      const sLabel = new Date(initialMs).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      });
      const eLabel = new Date(runningMs).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      });
      endpoint = `${sLabel} – ${eLabel}`;
    } else if (totalDurationMins > 0) {
      endpoint = `${totalDurationMins}m total`;
    }

    let buffer = "FLEXIBLE";
    if (hasStartTime && hasEndTime) {
      const diffMins = Math.round((masterEndMs - runningMs) / 60000);
      buffer = diffMins >= 0 ? `${diffMins}m BUFFER` : `${Math.abs(diffMins)}m OVER`;
    }

    return {
      scheduledItems: result,
      totalMins: totalDurationMins,
      anyOverflow: overflowFlag,
      endpointLabel: endpoint,
      bufferText: buffer,
    };
  }, [items, startTimeStr, endTimeStr]);

  const unscheduledPool = useMemo(() => {
    const scheduledIds = new Set(items.map((i) => i.idea_id));
    return allIdeas.filter((idea) => !scheduledIds.has(idea.id));
  }, [allIdeas, items]);

  if (loading) {
    return <AgendaContentSkeleton />;
  }

  const isLocked = eventStatus === "planned";

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
      {/* Left Primary Column */}
      <section className="lg:col-span-8 flex flex-col gap-gutter-md">
        {/* Schedule Execution Control Header */}
        <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex flex-wrap items-center justify-between gap-gutter-md">
            <div>
              <span className="font-label text-label-sm text-on-surface-variant">
                SCHEDULE EXECUTION
              </span>
              <h2 className="font-headline text-headline-md text-on-surface">
                Auto-Generated Run of Show
              </h2>
            </div>

            {canEdit ? (
              <div className="flex flex-wrap items-center gap-gutter-sm">
                {items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setClearConfirmOpen(true)}
                    className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low"
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    <span>Clear Timeline</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={autoGenerating}
                  onClick={handleAutoGenerateTop3}
                  className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
                >
                  <Sparkles size={15} aria-hidden="true" />
                  <span>{autoGenerating ? "Generating..." : "Auto-Generate from Top 3"}</span>
                </button>
              </div>
            ) : (
              <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-status-negotiable-container text-on-status-negotiable-container font-mono text-mono-sm">
                <Lock size={12} aria-hidden="true" />
                READ-ONLY
              </span>
            )}
          </div>

          <div className="pt-gutter-sm border-t border-outline-variant flex flex-wrap items-center justify-between gap-gutter-md">
            <div className="flex flex-wrap items-center gap-gutter-md">
              <div className="flex items-center gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface-variant">DATE:</span>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={dateStr}
                  min={startDate || undefined}
                  max={endDate || undefined}
                  onChange={(e) => updateEventBounds("agenda_date", e.target.value)}
                  className="rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface disabled:opacity-60"
                />
              </div>

              <div className="flex items-center gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface-variant">START:</span>
                <input
                  type="time"
                  disabled={!canEdit}
                  value={startTimeStr}
                  onChange={(e) => updateEventBounds("agenda_start_time", e.target.value)}
                  className="rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface disabled:opacity-60"
                />
                {canEdit && startTimeStr && (
                  <button
                    type="button"
                    onClick={() => updateEventBounds("agenda_start_time", "")}
                    className="text-on-surface-variant hover:text-on-surface px-1 font-mono text-mono-md"
                    aria-label="Clear start time"
                  >
                    &times;
                  </button>
                )}
              </div>

              <div className="flex items-center gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface-variant">
                  END LIMIT:
                </span>
                <input
                  type="time"
                  disabled={!canEdit}
                  value={endTimeStr}
                  onChange={(e) => updateEventBounds("agenda_end_time", e.target.value)}
                  className="rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface disabled:opacity-60"
                />
                {canEdit && endTimeStr && (
                  <button
                    type="button"
                    onClick={() => updateEventBounds("agenda_end_time", "")}
                    className="text-on-surface-variant hover:text-on-surface px-1 font-mono text-mono-md"
                    aria-label="Clear end time"
                  >
                    &times;
                  </button>
                )}
              </div>
            </div>

            <span className="font-mono text-mono-sm text-on-surface-variant">
              {canEdit ? "DRAG BLOCKS TO REORDER" : "LOCKED RUN OF SHOW"}
            </span>
          </div>
        </div>

        {/* Timeline Ledger or Empty State */}
        {items.length === 0 ? (
          <EmptyState
            icon={<ListChecks size={22} aria-hidden="true" />}
            kicker={allIdeas.length > 0 ? "TIMELINE READY" : "NO PITCHES AVAILABLE"}
            title={
              allIdeas.length > 0 ? "Timeline Cleared" : "No Brainstorm Ideas to Schedule Yet"
            }
            description={
              allIdeas.length > 0
                ? canEdit
                  ? "Generate a sequence from your top Borda-ranked ideas or add items from the Unscheduled Pool on the right."
                  : "No activities are currently scheduled on this timeline."
                : "Head over to the Brainstorm tab to submit video links or activity ideas, then return here to assemble your run of show."
            }
            action={
              canEdit && allIdeas.length > 0
                ? {
                    label: autoGenerating ? "Generating..." : "Auto-Generate from Top 3",
                    onClick: handleAutoGenerateTop3,
                  }
                : undefined
            }
          />
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={items.map((i) => i.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="flex flex-col gap-gutter-md">
                {scheduledItems.map(({ item, timeLabel, isOverflowing }) => (
                  <SortableAgendaCard
                    key={item.id}
                    item={item}
                    timeLabel={timeLabel}
                    isOverflowing={isOverflowing}
                    canEdit={canEdit}
                    onUpdateDuration={updateDuration}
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
        <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <header className="flex items-center justify-between gap-gutter-sm">
            <div>
              <span className="font-label text-label-sm text-on-surface-variant">
                TERMINAL SUMMARY
              </span>
              <h2 className="font-headline text-headline-md text-on-surface">
                Window &amp; Capacity
              </h2>
            </div>
            <span
              className={`font-mono text-mono-sm px-gutter-sm py-gutter-xs rounded-sm tabular-nums ${
                anyOverflow
                  ? "bg-status-busy-container text-on-status-busy-container"
                  : "bg-status-open-container text-on-status-open-container"
              }`}
            >
              {anyOverflow ? "OVER LIMIT" : "ON SCHEDULE"}
            </span>
          </header>

          <div className="grid grid-cols-2 gap-gutter-sm">
            <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">
                TOTAL DURATION
              </span>
              <span className="font-mono text-headline-md text-on-surface tabular-nums">
                {formatDurationBadge(totalMins)}
              </span>
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {totalMins} mins total
              </span>
            </div>

            <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">
                ACTIVE BLOCKS
              </span>
              <span className="font-mono text-headline-md text-on-surface tabular-nums">
                {items.length}
              </span>
              <span className="font-mono text-mono-sm text-on-surface-variant">
                Scheduled items
              </span>
            </div>
          </div>

          <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex items-center justify-between gap-gutter-sm">
            <div className="flex flex-col min-w-0">
              <span className="font-label text-label-sm text-on-surface-variant">
                WINDOW ENDPOINT
              </span>
              <span className="font-mono text-mono-md text-on-surface tabular-nums truncate">
                {endpointLabel}
              </span>
            </div>
            <span
              className={`font-mono text-mono-sm px-gutter-sm py-gutter-xs rounded-sm tabular-nums shrink-0 ${
                anyOverflow
                  ? "bg-status-busy-container text-on-status-busy-container"
                  : "bg-secondary-container text-on-secondary-container"
              }`}
            >
              {bufferText}
            </span>
          </div>
        </section>

        {/* Unscheduled Ideas Pool */}
        <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <header className="flex items-center justify-between gap-gutter-sm">
            <div>
              <span className="font-label text-label-sm text-on-surface-variant">
                BRAINSTORM BACKLOG
              </span>
              <h2 className="font-headline text-headline-md text-on-surface">
                Unscheduled Pool
              </h2>
            </div>
            <span className="font-mono text-mono-sm px-gutter-sm py-gutter-xs rounded-sm bg-surface-container text-on-surface tabular-nums">
              {unscheduledPool.length} {unscheduledPool.length === 1 ? "ITEM" : "ITEMS"}
            </span>
          </header>

          {unscheduledPool.length === 0 ? (
            <div className="rounded border border-dashed border-outline-variant p-gutter-md text-center font-body text-body-sm text-on-surface-variant">
              {allIdeas.length === 0
                ? "Submitted brainstorm ideas will appear here for quick scheduling."
                : "All brainstormed ideas are scheduled on your timeline."}
            </div>
          ) : (
            <div className="flex flex-col gap-gutter-sm">
              {unscheduledPool.map((idea) => (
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
                  Finalize Run of Show
                </h2>
              </div>
              <span className="font-mono text-mono-sm text-on-surface-variant uppercase">
                {isLocked ? "LOCKED" : "OPEN"}
              </span>
            </div>

            <p className="font-body text-body-sm text-on-surface-variant">
              {isLocked
                ? "The agenda is currently finalized and guests are set to View-Only mode."
                : "Locking the agenda marks this session as Planned and switches non-hosts to View-Only."}
            </p>

            <button
              type="button"
              onClick={onFinalizeToggle}
              className={`btn-press w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm rounded font-label text-label-lg ${
                isLocked
                  ? "bg-surface-lowest text-on-surface border border-outline-variant hover:bg-surface-low"
                  : "bg-primary text-on-primary hover:opacity-90"
              }`}
            >
              {isLocked ? (
                <>
                  <Unlock size={15} aria-hidden="true" />
                  <span>Unlock for Editing</span>
                </>
              ) : (
                <>
                  <Lock size={15} aria-hidden="true" />
                  <span>Lock Final Agenda</span>
                </>
              )}
            </button>
          </section>
        )}
      </aside>

      {/* Confirm Clear Timeline Dialog */}
      <ConfirmDialog
        open={clearConfirmOpen}
        variant="danger"
        kicker="RESET TIMELINE"
        title="Clear Entire Timeline?"
        description="This removes all scheduled blocks from the timeline and returns them to your Unscheduled Pool. Your brainstorm pitches and votes remain safe."
        confirmLabel="Clear Timeline"
        loading={clearingLoading}
        onConfirm={confirmClearTimeline}
        onCancel={() => setClearConfirmOpen(false)}
      />
    </div>
  );
}

function SortableAgendaCard({
  item,
  timeLabel,
  isOverflowing,
  canEdit,
  onUpdateDuration,
  onRemove,
}: {
  item: AgendaItem;
  timeLabel: string;
  isOverflowing: boolean;
  canEdit: boolean;
  onUpdateDuration: (id: string, v: number) => void;
  onRemove: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: !canEdit,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 100 : 1,
  };

  return (
    <article
      ref={setNodeRef}
      style={style}
      className={`bg-surface-lowest border rounded-md p-gutter-lg flex flex-wrap sm:flex-nowrap items-center justify-between gap-gutter-md transition-colors duration-state-change ${
        isDragging
          ? "border-primary shadow-md opacity-90"
          : isOverflowing
          ? "border-status-busy bg-status-busy-container/20"
          : "border-outline-variant"
      }`}
    >
      <div className="flex items-start gap-gutter-md flex-1 min-w-0">
        {canEdit && (
          <div
            {...attributes}
            {...listeners}
            className="pt-1 text-on-surface-variant hover:text-on-surface cursor-grab active:cursor-grabbing shrink-0"
            title="Drag to reorder"
          >
            <GripVertical size={18} aria-hidden="true" />
          </div>
        )}

        <div className="flex flex-col gap-gutter-xs flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <span
              className={`font-mono text-mono-md tabular-nums ${
                isOverflowing ? "text-status-busy font-semibold" : "text-on-surface"
              }`}
            >
              {timeLabel}
            </span>
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              · {formatDurationBadge(item.duration_mins)}
            </span>
            {item.idea?.provider_name && (
              <span className="px-gutter-sm py-gutter-xs rounded-sm bg-secondary-container text-on-secondary-container font-mono text-mono-sm uppercase">
                {item.idea.provider_name}
              </span>
            )}
            {isOverflowing && (
              <span className="px-gutter-sm py-gutter-xs rounded-sm bg-status-busy-container text-on-status-busy-container font-mono text-mono-sm">
                OVER TIME LIMIT
              </span>
            )}
          </div>

          <h3 className="font-title text-title-sm text-on-surface truncate">
            {item.idea?.title || "Unknown Idea"}
          </h3>
        </div>
      </div>

      <div className="flex items-center gap-gutter-sm shrink-0">
        {canEdit ? (
          <>
            <select
              aria-label={`Duration for ${item.idea?.title || "activity"}`}
              value={item.duration_mins}
              onChange={(e) => onUpdateDuration(item.id, Number(e.target.value))}
              className="rounded border border-outline-variant bg-surface-low px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface cursor-pointer"
            >
              <option value={15}>15 mins</option>
              <option value={30}>30 mins</option>
              <option value={45}>45 mins</option>
              <option value={60}>1 hour</option>
              <option value={90}>1.5 hours</option>
              <option value={120}>2 hours</option>
              <option value={180}>3 hours</option>
            </select>

            <button
              type="button"
              onClick={() => onRemove(item.id)}
              className="btn-press p-gutter-xs rounded text-on-surface-variant hover:text-status-busy hover:bg-status-busy-container"
              title="Remove from agenda"
              aria-label="Remove from agenda"
            >
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </>
        ) : (
          <span className="px-gutter-sm py-gutter-xs rounded-sm bg-surface-container border border-outline-variant font-mono text-mono-sm text-on-surface-variant">
            {formatDurationBadge(item.duration_mins)}
          </span>
        )}
      </div>
    </article>
  );
}
