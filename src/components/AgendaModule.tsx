"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { supabase } from "@/utils/supabase";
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
import type { AgendaItem } from "@/types/groupsync";
import { Clock, GripVertical, Trash2, RotateCcw, Lock } from "lucide-react";

type ScheduledAgendaItem = {
  item: AgendaItem;
  timeLabel: string;
  isOverflowing: boolean;
};

function formatDurationBadge(mins: number): string {
  if (mins < 60) return `${mins} mins`;
  const hrs = mins / 60;
  return hrs === 1 ? "1 hour" : `${hrs} hours`;
}

export default function AgendaModule({
  eventId,
  startDate,
  endDate,
  canEdit = true,
}: {
  eventId: string;
  startDate?: string;
  endDate?: string;
  canEdit?: boolean;
}) {
  const [items, setItems] = useState<AgendaItem[]>([]);
  const [loading, setLoading] = useState(true);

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

      const { data, error } = await supabase
        .from("agenda_items")
        .select(
          `
          id, event_id, idea_id, duration_mins, order_index,
          idea:brainstorm_ideas ( title, url, provider_name )
        `
        )
        .eq("event_id", eventId)
        .order("order_index", { ascending: true });

      if (error) throw error;
      const formatted = (data || []).map((d) => ({
        ...d,
        idea: Array.isArray(d.idea) ? d.idea[0] ?? null : d.idea ?? null,
      })) as AgendaItem[];
      setItems(formatted);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [eventId, startDate]);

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
      console.error("Failed to update agenda bounds:", error.message);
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
        console.error("Failed to reorder agenda items:", failed.error.message);
        fetchAgenda();
      }
    }
  };

  const updateDuration = async (id: string, newDuration: number) => {
    if (!canEdit) return;
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, duration_mins: newDuration } : item))
    );
    await supabase.from("agenda_items").update({ duration_mins: newDuration }).eq("id", id);
  };

  const removeFromAgenda = async (id: string) => {
    if (!canEdit) return;
    setItems((prev) => prev.filter((item) => item.id !== id));
    await supabase.from("agenda_items").delete().eq("id", id);
  };

  const handleClearTimeline = async () => {
    if (!canEdit || items.length === 0) return;
    if (!window.confirm("Clear all activities from this timeline?")) return;

    const previous = items;
    setItems([]);
    const { error } = await supabase.from("agenda_items").delete().eq("event_id", eventId);
    if (error) {
      alert("Failed to clear timeline: " + error.message);
      setItems(previous);
    }
  };

  // Pure calculation of scheduled time blocks
  const scheduledItems = useMemo<ScheduledAgendaItem[]>(() => {
    const hasStartTime = Boolean(startTimeStr);
    const hasEndTime = Boolean(endTimeStr);

    let runningMs = 0;
    if (hasStartTime) {
      const base = new Date();
      const [startHour, startMinute] = startTimeStr.split(":").map(Number);
      base.setHours(startHour, startMinute || 0, 0, 0);
      runningMs = base.getTime();
    }

    let masterEndMs = 0;
    if (hasEndTime) {
      const endBase = new Date();
      const [endHour, endMinute] = endTimeStr.split(":").map(Number);
      endBase.setHours(endHour, endMinute || 0, 0, 0);
      masterEndMs = endBase.getTime();
    }

    let accumulatedMins = 0;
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
        result.push({
          item,
          timeLabel: `${blockStartStr} - ${blockEndStr}`,
          isOverflowing: hasEndTime ? runningMs > masterEndMs : false,
        });
      } else {
        const startOffset = accumulatedMins;
        accumulatedMins += item.duration_mins;
        result.push({
          item,
          timeLabel: `T+ ${startOffset}m to ${accumulatedMins}m`,
          isOverflowing: false,
        });
      }
    }

    return result;
  }, [items, startTimeStr, endTimeStr]);

  return (
    <div className="glass-panel animate-in" style={{ padding: "2rem" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-end",
          marginBottom: "1.5rem",
          flexWrap: "wrap",
          gap: "1rem",
        }}
      >
        <div>
          <h2 style={{ display: "flex", alignItems: "center", gap: "10px", margin: "0 0 10px 0" }}>
            <Clock size={20} color="var(--accent-secondary)" />
            Smart Agenda Timeline
          </h2>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "15px",
              color: "var(--text-muted)",
              fontSize: "0.95rem",
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <span>Date:</span>
              <input
                type="date"
                disabled={!canEdit}
                value={dateStr}
                min={startDate || undefined}
                max={endDate || undefined}
                onChange={(e) => updateEventBounds("agenda_date", e.target.value)}
                style={{
                  background: "var(--subtle-gray)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-main)",
                  padding: "4px 8px",
                  borderRadius: "8px",
                  outline: "none",
                  cursor: canEdit ? "pointer" : "not-allowed",
                  opacity: canEdit ? 1 : 0.65,
                  fontFamily: "inherit",
                }}
              />
            </div>
            <div style={{ borderLeft: "1px solid var(--border-subtle)", height: "20px" }}></div>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <span>Start:</span>
              <input
                type="time"
                disabled={!canEdit}
                value={startTimeStr}
                onChange={(e) => updateEventBounds("agenda_start_time", e.target.value)}
                style={{
                  background: "var(--subtle-gray)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-main)",
                  padding: "4px 8px",
                  borderRadius: "8px",
                  outline: "none",
                  cursor: canEdit ? "pointer" : "not-allowed",
                  opacity: canEdit ? 1 : 0.65,
                  fontFamily: "inherit",
                }}
              />
              {canEdit && startTimeStr && (
                <button
                  onClick={() => updateEventBounds("agenda_start_time", "")}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                    padding: "0 4px",
                    fontSize: "1.2rem",
                    lineHeight: 1,
                  }}
                >
                  &times;
                </button>
              )}
            </div>
            <div style={{ borderLeft: "1px solid var(--border-subtle)", height: "20px" }}></div>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <span>End constraint:</span>
              <input
                type="time"
                disabled={!canEdit}
                value={endTimeStr}
                onChange={(e) => updateEventBounds("agenda_end_time", e.target.value)}
                style={{
                  background: "var(--subtle-gray)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-main)",
                  padding: "4px 8px",
                  borderRadius: "8px",
                  outline: "none",
                  cursor: canEdit ? "pointer" : "not-allowed",
                  opacity: canEdit ? 1 : 0.65,
                  fontFamily: "inherit",
                }}
              />
              {canEdit && endTimeStr && (
                <button
                  onClick={() => updateEventBounds("agenda_end_time", "")}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                    padding: "0 4px",
                    fontSize: "1.2rem",
                    lineHeight: 1,
                  }}
                >
                  &times;
                </button>
              )}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          {!canEdit && (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                fontSize: "0.8rem",
                color: "#fbbf24",
                background: "rgba(251, 191, 36, 0.12)",
                border: "1px solid rgba(251, 191, 36, 0.3)",
                padding: "4px 10px",
                borderRadius: "12px",
                fontWeight: 600,
              }}
            >
              <Lock size={12} /> Read-only
            </span>
          )}
          <span
            style={{
              fontSize: "0.85rem",
              color: "var(--text-muted)",
              background: "var(--subtle-gray)",
              padding: "4px 10px",
              borderRadius: "12px",
            }}
          >
            {items.length} Activities
          </span>
          {canEdit && items.length > 0 && (
            <button
              onClick={handleClearTimeline}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                background: "rgba(239, 68, 68, 0.1)",
                border: "1px solid rgba(239, 68, 68, 0.3)",
                color: "#fca5a5",
                padding: "6px 12px",
                borderRadius: "10px",
                cursor: "pointer",
                fontSize: "0.85rem",
                fontWeight: 600,
              }}
            >
              <RotateCcw size={14} /> Clear Timeline
            </button>
          )}
        </div>
      </div>

      <p style={{ color: "var(--text-muted)", marginBottom: "2rem" }}>
        {canEdit
          ? "Drag and drop your finalised brainstorms to build the locked itinerary. Assign durations and the timeline will automatically calculate your schedule!"
          : "View the group itinerary and scheduled durations below."}
      </p>

      {loading ? (
        <div style={{ textAlign: "center", padding: "2rem", color: "var(--text-muted)" }}>
          Loading timeline...
        </div>
      ) : items.length === 0 ? (
        <div
          style={{
            textAlign: "center",
            padding: "3rem",
            border: "1px dashed var(--border-subtle)",
            borderRadius: "12px",
            color: "var(--text-muted)",
          }}
        >
          Your timeline is empty. Add items from the Brainstorming tab!
        </div>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
            <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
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

  const containerStyle = `flex items-center gap-4 p-4 rounded-xl transition-all duration-200 border-l-[3px] ${
    isDragging
      ? "opacity-80 bg-black/60 shadow-[0_0_15px_rgba(0,229,255,0.3)] border-neon-blue"
      : isOverflowing
      ? "bg-red-500/5 hover:bg-black/40 border-neon-red"
      : "bg-black/20 hover:bg-black/40 border-transparent hover:border-[var(--border-subtle)]"
  } border-y border-r border-y-white/5 border-r-white/5 backdrop-blur-md`;

  const optionStyle = { color: "#000", background: "#fff" };

  return (
    <div ref={setNodeRef} style={style} className={containerStyle}>
      {canEdit && (
        <div
          {...attributes}
          {...listeners}
          style={{ cursor: "grab", color: "var(--text-muted)", padding: "4px" }}
        >
          <GripVertical size={20} />
        </div>
      )}

      <div
        style={{
          minWidth: "140px",
          fontWeight: "bold",
          color: isOverflowing ? "#ef4444" : "var(--accent-secondary)",
          fontSize: "0.95rem",
        }}
      >
        {timeLabel}
        {isOverflowing && (
          <div style={{ fontSize: "0.7rem", color: "#ef4444", marginTop: "2px" }}>
            Over time limit
          </div>
        )}
      </div>

      <div style={{ flex: 1 }}>
        <h4 style={{ margin: "0 0 4px 0", fontSize: "1.1rem", color: isOverflowing ? "#fca5a5" : "inherit" }}>
          {item.idea?.title || "Unknown Idea"}
        </h4>
        <div
          style={{
            fontSize: "0.8rem",
            color: "var(--text-muted)",
            display: "flex",
            gap: "8px",
            alignItems: "center",
          }}
        >
          {item.idea?.provider_name && (
            <span style={{ textTransform: "uppercase" }}>{item.idea.provider_name}</span>
          )}
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
        {canEdit ? (
          <>
            <select
              value={item.duration_mins}
              onChange={(e) => onUpdateDuration(item.id, Number(e.target.value))}
              style={{
                background: "var(--subtle-gray)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-main)",
                padding: "6px 12px",
                borderRadius: "8px",
                outline: "none",
                cursor: "pointer",
              }}
            >
              <option value={15} style={optionStyle}>15 mins</option>
              <option value={30} style={optionStyle}>30 mins</option>
              <option value={45} style={optionStyle}>45 mins</option>
              <option value={60} style={optionStyle}>1 hour</option>
              <option value={90} style={optionStyle}>1.5 hours</option>
              <option value={120} style={optionStyle}>2 hours</option>
              <option value={180} style={optionStyle}>3 hours</option>
            </select>

            <button
              onClick={() => onRemove(item.id)}
              className="bg-transparent border-none text-[var(--text-muted)] hover:text-red-400 cursor-pointer transition-colors"
              title="Remove from block"
            >
              <Trash2 size={18} />
            </button>
          </>
        ) : (
          <span
            style={{
              background: "var(--subtle-gray)",
              border: "1px solid var(--border-subtle)",
              color: "var(--text-muted)",
              padding: "4px 10px",
              borderRadius: "8px",
              fontSize: "0.85rem",
            }}
          >
            {formatDurationBadge(item.duration_mins)}
          </span>
        )}
      </div>
    </div>
  );
}
