"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { supabase } from "@/utils/supabase";
import { isSafeHttpUrl, sanitizeHttpUrl } from "@/utils/urlSafety";
import { formatAppError } from "@/utils/errorMessages";
import { useToast } from "@/components/ToastProvider";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState } from "@/components/EmptyState";
import { BrainstormContentSkeleton, UnfurlLoadingCard } from "@/components/TerminalSkeletons";
import type { BrainstormIdea, IdeaVote } from "@/types/groupsync";
import {
  Plus,
  AlertCircle,
  Edit2,
  Check,
  Trash2,
  Lock,
  Sparkles,
  ExternalLink,
  ListChecks,
  Video,
  FileText,
  Lightbulb,
  Filter,
  Undo2,
  RefreshCw,
} from "lucide-react";

type IdeaUndoEntry =
  | { type: "add"; label: string; ideaId: string }
  | { type: "edit"; label: string; previous: BrainstormIdea }
  | { type: "delete"; label: string; idea: BrainstormIdea; myVotes: IdeaVote[] }
  | { type: "vote"; label: string; previousMyVotes: IdeaVote[] };

const getVoteRank = (v: IdeaVote): number => v.rank_value ?? v.rank_position ?? 0;

function bordaPointsForRank(rank: number): number {
  if (rank === 1) return 3;
  if (rank === 2) return 2;
  if (rank === 3) return 1;
  return 0;
}

export default function BrainstormModule({
  eventId,
  participantId,
  canContribute = true,
  canEditAgenda = true,
  isHost = false,
}: {
  eventId: string;
  participantId: string;
  canContribute?: boolean;
  canEditAgenda?: boolean;
  isHost?: boolean;
}) {
  const { toast } = useToast();
  const pitchInputRef = useRef<HTMLInputElement>(null);

  const [loading, setLoading] = useState(true);
  const [inputValue, setInputValue] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUnfurling, setIsUnfurling] = useState(false);
  const [failedUnfurlText, setFailedUnfurlText] = useState<string | null>(null);
  const [ideas, setIdeas] = useState<BrainstormIdea[]>([]);
  const [votes, setVotes] = useState<IdeaVote[]>([]);
  const [error, setError] = useState("");
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [filterKind, setFilterKind] = useState<"all" | "links" | "text">("all");
  const [generatingAgenda, setGeneratingAgenda] = useState(false);

  // Confirm delete dialog state
  const [deletingIdea, setDeletingIdea] = useState<BrainstormIdea | null>(null);
  const [deletingLoading, setDeletingLoading] = useState(false);

  // Undo stack state
  const [undoStack, setUndoStack] = useState<IdeaUndoEntry[]>([]);
  const [isUndoing, setIsUndoing] = useState(false);

  const fetchSeqRef = useRef(0);
  const activeMutationsRef = useRef(0);

  const pushIdeaUndo = useCallback((entry: IdeaUndoEntry) => {
    setUndoStack((prev) => [...prev.slice(-24), entry]);
  }, []);

  const handleIdeaMutationStateChange = useCallback((active: boolean) => {
    if (active) {
      activeMutationsRef.current += 1;
    } else {
      activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
    }
  }, []);

  const fetchIdeas = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++fetchSeqRef.current;
    try {
      const { data, error: ideasErr } = await supabase
        .from("brainstorm_ideas")
        .select("*")
        .eq("event_id", eventId)
        .order("created_at", { ascending: false });

      if (seq !== fetchSeqRef.current) return;
      if (ideasErr) throw ideasErr;
      if (data) setIdeas(data as BrainstormIdea[]);

      try {
        const { data: vData } = await supabase
          .from("idea_votes")
          .select("*")
          .eq("event_id", eventId);
        if (seq !== fetchSeqRef.current) return;
        if (vData) setVotes(vData as IdeaVote[]);
      } catch (err) {
        console.log("Waiting for idea_votes table creation", err);
      }
    } catch (err) {
      if (opts?.silent) {
        console.warn("[BrainstormModule] background refresh failed:", err);
      } else {
        toast({
          variant: "error",
          code: "LOAD_IDEAS_FAILED",
          title: "Failed to load brainstorm board",
          description: formatAppError(err),
        });
      }
    } finally {
      setLoading(false);
    }
  }, [eventId, toast]);

  const { scheduleRefresh } = useRealtimeRefresh(
    (opts) => fetchIdeas(opts),
    {
      debounceMs: 220,
      shouldDefer: () => activeMutationsRef.current > 0,
    }
  );

  useEffect(() => {
    void Promise.resolve().then(() => fetchIdeas());

    let hasSubscribedOnce = false;
    const channel = supabase
      .channel(`brainstorm-sync-${eventId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "brainstorm_ideas", filter: `event_id=eq.${eventId}` },
        () => {
          scheduleRefresh();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "idea_votes", filter: `event_id=eq.${eventId}` },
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
  }, [eventId, fetchIdeas, scheduleRefresh]);

  const bordaStats = useMemo(() => {
    const validIds = new Set(ideas.map((i) => i.id));
    const pointsByIdea: Record<string, number> = {};
    const firstChoiceByIdea: Record<string, number> = {};
    const voters = new Set<string>();

    ideas.forEach((i) => {
      pointsByIdea[i.id] = 0;
      firstChoiceByIdea[i.id] = 0;
    });

    votes.forEach((v) => {
      if (!validIds.has(v.idea_id)) return;
      const rank = getVoteRank(v);
      if (rank <= 0) return;
      voters.add(v.participant_id);
      pointsByIdea[v.idea_id] = (pointsByIdea[v.idea_id] || 0) + bordaPointsForRank(rank);
      if (rank === 1) {
        firstChoiceByIdea[v.idea_id] = (firstChoiceByIdea[v.idea_id] || 0) + 1;
      }
    });

    const ranked = [...ideas].sort((a, b) => {
      const diff = (pointsByIdea[b.id] || 0) - (pointsByIdea[a.id] || 0);
      if (diff !== 0) return diff;
      return (firstChoiceByIdea[b.id] || 0) - (firstChoiceByIdea[a.id] || 0);
    });

    const positionMap: Record<string, number> = {};
    ranked.forEach((item, idx) => {
      positionMap[item.id] = idx + 1;
    });

    return {
      pointsByIdea,
      firstChoiceByIdea,
      voterCount: voters.size,
      ranked,
      positionMap,
    };
  }, [ideas, votes]);

  const myBallot = useMemo(() => {
    const mine = votes
      .filter((v) => v.participant_id === participantId && getVoteRank(v) > 0)
      .sort((a, b) => getVoteRank(a) - getVoteRank(b));

    return mine
      .map((v) => ({
        rank: getVoteRank(v),
        idea: ideas.find((i) => i.id === v.idea_id) || null,
      }))
      .filter((entry) => Boolean(entry.idea));
  }, [votes, ideas, participantId]);

  const linkIdeasCount = useMemo(
    () => ideas.filter((i) => isSafeHttpUrl(i.url)).length,
    [ideas]
  );
  const textIdeasCount = ideas.length - linkIdeasCount;

  const filteredIdeas = useMemo(() => {
    if (filterKind === "links") return ideas.filter((i) => isSafeHttpUrl(i.url));
    if (filterKind === "text") return ideas.filter((i) => !isSafeHttpUrl(i.url));
    return ideas;
  }, [ideas, filterKind]);

  const submitAsPlainText = useCallback(
    async (text: string) => {
      if (!canContribute || !text.trim()) return;
      activeMutationsRef.current += 1;
      setIsSubmitting(true);
      setError("");
      setFailedUnfurlText(null);
      try {
        const { data: inserted, error: dbError } = await supabase
          .from("brainstorm_ideas")
          .insert([
            {
              event_id: eventId,
              participant_id: participantId,
              url: "",
              title: text.trim(),
              description: "Text Idea",
              provider_name: "Member Suggestion",
            },
          ])
          .select()
          .single();
        if (dbError) throw dbError;

        if (inserted?.id) {
          pushIdeaUndo({
            type: "add",
            label: `Add "${inserted.title || text.trim()}"`,
            ideaId: inserted.id as string,
          });
        }

        setInputValue("");
        toast({
          variant: "success",
          title: "Pitch added",
          description: "Submitted as a text idea.",
        });
        fetchIdeas();
      } catch (err: unknown) {
        setError(formatAppError(err, "Failed to submit text idea."));
      } finally {
        activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
        setIsSubmitting(false);
      }
    },
    [canContribute, eventId, participantId, toast, fetchIdeas, pushIdeaUndo]
  );

  const handleIdeaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canContribute) return;
    const trimmed = inputValue.trim();
    if (!trimmed) return;

    activeMutationsRef.current += 1;
    setIsSubmitting(true);
    setError("");
    setFailedUnfurlText(null);
    setStatusBanner(null);

    const looksLikeUrl = /^(https?:\/\/)/i.test(trimmed);
    setIsUnfurling(looksLikeUrl);

    try {
      if (looksLikeUrl) {
        if (!isSafeHttpUrl(trimmed)) {
          throw new Error("Please enter a valid http:// or https:// URL.");
        }

        const res = await fetch(`/api/unfurl?url=${encodeURIComponent(trimmed)}`);
        const meta = await res.json();

        if (!res.ok) {
          setFailedUnfurlText(trimmed);
          const msg = meta.error || "Could not unfurl link metadata.";
          setError(msg);
          toast({
            variant: "error",
            code: "UNFURL_FAILED",
            title: "Unable to unfurl link",
            description: "The URL may be private or blocked. Convert it to a text pitch instead.",
            action: {
              label: "Convert to Text",
              onClick: () => {
                void submitAsPlainText(trimmed);
              },
            },
          });
          return;
        }

        const { data: inserted, error: dbError } = await supabase
          .from("brainstorm_ideas")
          .insert([
            {
              event_id: eventId,
              participant_id: participantId,
              url: sanitizeHttpUrl(meta.url) || trimmed,
              title: meta.title || "Untitled Link",
              description: meta.description,
              image_url: sanitizeHttpUrl(meta.image_url),
              provider_name: meta.provider_name,
            },
          ])
          .select()
          .single();

        if (dbError) throw dbError;
        if (inserted?.id) {
          pushIdeaUndo({
            type: "add",
            label: `Add "${inserted.title || "Untitled Link"}"`,
            ideaId: inserted.id as string,
          });
        }
      } else {
        const { data: inserted, error: dbError } = await supabase
          .from("brainstorm_ideas")
          .insert([
            {
              event_id: eventId,
              participant_id: participantId,
              url: "",
              title: trimmed,
              description: "Text Idea",
              provider_name: "Member Suggestion",
            },
          ])
          .select()
          .single();

        if (dbError) throw dbError;
        if (inserted?.id) {
          pushIdeaUndo({
            type: "add",
            label: `Add "${inserted.title || trimmed}"`,
            ideaId: inserted.id as string,
          });
        }
      }

      setInputValue("");
      toast({
        variant: "success",
        title: "Pitch submitted",
        description: looksLikeUrl ? "Link unfurled and added to board." : "Idea added to board.",
      });
      fetchIdeas();
    } catch (err: unknown) {
      setError(formatAppError(err, "Failed to submit idea."));
    } finally {
      activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
      setIsSubmitting(false);
      setIsUnfurling(false);
    }
  };

  const confirmDeleteIdea = async () => {
    if (!deletingIdea) return;
    const savedIdea = { ...deletingIdea };
    const savedMyVotes = votes
      .filter((v) => v.idea_id === deletingIdea.id && v.participant_id === participantId)
      .map((v) => ({ ...v }));

    activeMutationsRef.current += 1;
    setDeletingLoading(true);
    let delErr: unknown = null;
    try {
      const res = await supabase
        .from("brainstorm_ideas")
        .delete()
        .eq("id", deletingIdea.id);
      delErr = res.error;
    } finally {
      activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
      setDeletingLoading(false);
    }

    if (delErr) {
      toast({
        variant: "error",
        code: "DELETE_FAILED",
        title: "Could not delete pitch",
        description: formatAppError(delErr),
      });
      return;
    }

    const removedId = deletingIdea.id;
    const removedTitle = deletingIdea.title;
    pushIdeaUndo({
      type: "delete",
      label: `Delete "${removedTitle}"`,
      idea: savedIdea,
      myVotes: savedMyVotes,
    });
    setIdeas((prev) => prev.filter((item) => item.id !== removedId));
    setDeletingIdea(null);
    toast({
      variant: "success",
      title: "Pitch deleted",
      description: `"${removedTitle}" was removed from the board.`,
    });
  };

  const handleUndoIdea = useCallback(async () => {
    if (!canContribute || isUndoing || undoStack.length === 0) return;
    const entry = undoStack[undoStack.length - 1];
    activeMutationsRef.current += 1;
    setIsUndoing(true);
    setUndoStack((prev) => prev.slice(0, -1));

    try {
      if (entry.type === "add") {
        const { error: delErr } = await supabase
          .from("brainstorm_ideas")
          .delete()
          .eq("id", entry.ideaId);
        if (delErr) throw delErr;
      } else if (entry.type === "edit") {
        const { error: updErr } = await supabase
          .from("brainstorm_ideas")
          .update({
            title: entry.previous.title,
            description: entry.previous.description,
            image_url: entry.previous.image_url,
          })
          .eq("id", entry.previous.id);
        if (updErr) throw updErr;
      } else if (entry.type === "delete") {
        const { data: restored, error: insErr } = await supabase
          .from("brainstorm_ideas")
          .insert([
            {
              event_id: eventId,
              participant_id: participantId,
              url: entry.idea.url || "",
              title: entry.idea.title,
              description: entry.idea.description,
              image_url: entry.idea.image_url,
              provider_name: entry.idea.provider_name,
            },
          ])
          .select()
          .single();
        if (insErr) throw insErr;

        if (restored?.id && entry.myVotes.length > 0) {
          const occupied = new Set(
            votes
              .filter((v) => v.participant_id === participantId)
              .map((v) => getVoteRank(v))
              .filter((r) => r > 0)
          );
          const voteToRestore = entry.myVotes[0];
          const rankVal = getVoteRank(voteToRestore);
          if (rankVal > 0 && !occupied.has(rankVal)) {
            await supabase.from("idea_votes").upsert(
              {
                idea_id: restored.id as string,
                participant_id: participantId,
                event_id: eventId,
                rank_value: rankVal,
              },
              { onConflict: "idea_id, participant_id" }
            );
          }
        }
      } else if (entry.type === "vote") {
        const { error: delErr } = await supabase
          .from("idea_votes")
          .delete()
          .eq("event_id", eventId)
          .eq("participant_id", participantId);
        if (delErr) throw delErr;

        const validIds = new Set(ideas.map((i) => i.id));
        const toRestore = entry.previousMyVotes
          .filter((v) => validIds.has(v.idea_id) && getVoteRank(v) > 0)
          .map((v) => ({
            idea_id: v.idea_id,
            participant_id: participantId,
            event_id: eventId,
            rank_value: getVoteRank(v),
          }));

        if (toRestore.length > 0) {
          const { error: insErr } = await supabase.from("idea_votes").insert(toRestore);
          if (insErr) throw insErr;
        }
      }

      await fetchIdeas();
      toast({
        variant: "info",
        code: "UNDONE",
        title: "Action undone",
        description: `Reverted: ${entry.label}`,
      });
    } catch (err: unknown) {
      setUndoStack((prev) => [...prev, entry]);
      toast({
        variant: "error",
        code: "UNDO_FAILED",
        title: "Could not undo action",
        description: formatAppError(err),
      });
    } finally {
      activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
      setIsUndoing(false);
    }
  }, [canContribute, isUndoing, undoStack, eventId, participantId, votes, ideas, fetchIdeas, toast]);

  useEffect(() => {
    if (!canContribute || undoStack.length === 0 || Boolean(deletingIdea)) return;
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
      void handleUndoIdea();
    };
    window.addEventListener("keydown", handleUndoKey);
    return () => window.removeEventListener("keydown", handleUndoKey);
  }, [canContribute, undoStack.length, deletingIdea, handleUndoIdea]);

  const handleTallyVotes = () => {
    const validIdeaIds = new Set(ideas.map((i) => i.id));
    const validVotes = votes.filter((v) => validIdeaIds.has(v.idea_id) && getVoteRank(v) > 0);

    const ballots: Record<string, string[]> = {};
    validVotes.forEach((v) => {
      if (!ballots[v.participant_id]) ballots[v.participant_id] = [];
    });

    const organizedVoters = Object.keys(ballots);
    if (organizedVoters.length === 0) {
      toast({
        variant: "info",
        title: "No votes cast yet",
        description: "Rank at least one pitch (1st, 2nd, or 3rd) before tallying.",
      });
      return;
    }

    organizedVoters.forEach((vid) => {
      const userVotes = validVotes
        .filter((v) => v.participant_id === vid)
        .sort((a, b) => getVoteRank(a) - getVoteRank(b));
      ballots[vid] = userVotes.map((v) => v.idea_id);
    });

    let activeIdeas = [...new Set(validVotes.map((v) => v.idea_id))];
    let winnerId: string | null = null;
    const eliminatedOrder: string[] = [];

    while (activeIdeas.length > 0 && !winnerId) {
      const roundTallies: Record<string, number> = {};
      activeIdeas.forEach((id) => {
        roundTallies[id] = 0;
      });
      let totalValidBallots = 0;

      Object.values(ballots).forEach((ballot) => {
        const topChoice = ballot.find((id) => activeIdeas.includes(id));
        if (topChoice) {
          roundTallies[topChoice]++;
          totalValidBallots++;
        }
      });

      if (totalValidBallots === 0) break;

      let maxVotes = -1;
      let minVotes = Infinity;
      let currentLeader: string | null = null;
      let currentLoser: string | null = null;

      Object.entries(roundTallies).forEach(([id, voteCount]) => {
        if (voteCount > maxVotes) {
          maxVotes = voteCount;
          currentLeader = id;
        }
        if (voteCount <= minVotes) {
          minVotes = voteCount;
          currentLoser = id;
        }
      });

      if (currentLeader && maxVotes > totalValidBallots / 2) {
        winnerId = currentLeader;
        break;
      } else if (currentLoser) {
        eliminatedOrder.push(currentLoser);
        activeIdeas = activeIdeas.filter((id) => id !== currentLoser);
      } else {
        break;
      }
    }

    const finalRankingList: string[] = [];
    if (winnerId) finalRankingList.push(winnerId);

    for (let i = eliminatedOrder.length - 1; i >= 0; i--) {
      if (eliminatedOrder[i] !== winnerId) finalRankingList.push(eliminatedOrder[i]);
    }

    ideas.forEach((idea) => {
      if (!finalRankingList.includes(idea.id)) {
        finalRankingList.push(idea.id);
      }
    });

    const reorderedIdeas = [...ideas].sort(
      (a, b) => finalRankingList.indexOf(a.id) - finalRankingList.indexOf(b.id)
    );

    setIdeas(reorderedIdeas);

    if (winnerId) {
      const wIdea = ideas.find((i) => i.id === winnerId);
      setStatusBanner(`Board reordered by runoff consensus. Top pick: ${wIdea?.title || "Unknown"}`);
    } else {
      setStatusBanner("Board reordered by preference weight.");
    }
  };

  const handleGenerateAgendaTop3 = async () => {
    if (!canEditAgenda || bordaStats.ranked.length === 0) return;
    setGeneratingAgenda(true);
    try {
      const { data: existing, error: exErr } = await supabase
        .from("agenda_items")
        .select("idea_id, order_index")
        .eq("event_id", eventId)
        .order("order_index", { ascending: false });

      if (exErr) throw exErr;

      const existingIds = new Set((existing || []).map((e) => e.idea_id));
      let nextOrder = existing && existing.length > 0 ? existing[0].order_index + 1 : 0;

      const toInsert = bordaStats.ranked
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
          description: "Your top 3 ranked picks are already in the Agenda tab.",
        });
        return;
      }

      const { error: insErr } = await supabase.from("agenda_items").insert(toInsert);
      if (insErr) throw insErr;

      toast({
        variant: "success",
        code: "AGENDA UPDATED",
        title: `Added ${toInsert.length} idea(s) to Checklist`,
        description: "Open the Agenda tab to reorder items, add notes, and check them off.",
      });
    } catch (err: unknown) {
      toast({
        variant: "error",
        code: "AGENDA_ERROR",
        title: "Could not add top picks",
        description: formatAppError(err),
      });
    } finally {
      setGeneratingAgenda(false);
    }
  };

  if (loading) {
    return <BrainstormContentSkeleton />;
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
      {/* Left Primary Column: URL Submitter + Media & Idea Cards (8 cols) */}
      <section className="lg:col-span-8 flex flex-col gap-gutter-md">
        <div className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <div>
              <span className="font-label text-label-sm text-on-surface-variant">
                IDEA &amp; MEDIA EXCHANGE
              </span>
              <h2 className="font-headline text-headline-md text-on-surface">
                Suggestion Board
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <span className="font-mono text-mono-sm text-on-surface-variant">
                TIKTOK · REELS · SHORTS · TEXT
              </span>
              {canContribute && (
                <button
                  type="button"
                  disabled={undoStack.length === 0 || isUndoing}
                  onClick={() => void handleUndoIdea()}
                  title={
                    undoStack.length > 0
                      ? `Undo: ${undoStack[undoStack.length - 1].label} (Ctrl+Z)`
                      : "Nothing to undo yet"
                  }
                  aria-label={
                    undoStack.length > 0
                      ? `Undo ${undoStack[undoStack.length - 1].label}`
                      : "Undo last brainstorm change"
                  }
                  className="btn-press inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded border border-outline-variant bg-surface-lowest font-label text-label-sm text-on-surface hover:bg-surface-low disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {isUndoing ? (
                    <RefreshCw size={13} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Undo2 size={13} aria-hidden="true" />
                  )}
                  <span>Undo</span>
                  {undoStack.length > 0 && (
                    <span className="font-mono text-[10px] px-1 rounded-sm bg-surface-container text-on-surface-variant tabular-nums">
                      {undoStack.length}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>

          {canContribute ? (
            <form onSubmit={handleIdeaSubmit} className="flex flex-col sm:flex-row gap-gutter-sm">
              <input
                ref={pitchInputRef}
                type="text"
                placeholder="Paste TikTok, Instagram Reel, YouTube Shorts URL, or type an activity idea..."
                required
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                className="flex-1 rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface placeholder:text-on-surface-variant"
              />
              <button
                type="submit"
                disabled={isSubmitting}
                className="btn-press inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 shrink-0"
              >
                <Plus size={16} aria-hidden="true" />
                <span>{isSubmitting ? "Unfurling..." : "Submit Pitch"}</span>
              </button>
            </form>
          ) : (
            <div className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-status-negotiable-container text-on-status-negotiable-container font-body text-body-sm">
              <Lock size={14} aria-hidden="true" />
              <span>View-only mode: only the host or editors can submit ideas or vote.</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded border border-status-busy bg-status-busy-container text-on-status-busy-container px-gutter-md py-gutter-sm font-body text-body-sm flex flex-wrap items-center justify-between gap-gutter-sm"
            >
              <div className="flex items-start gap-gutter-xs">
                <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{error}</span>
              </div>
              {failedUnfurlText && (
                <button
                  type="button"
                  onClick={() => submitAsPlainText(failedUnfurlText)}
                  className="btn-press px-gutter-sm py-gutter-xs rounded-sm border border-status-busy bg-surface-lowest text-on-surface font-label text-label-sm hover:bg-surface-low"
                >
                  Convert to Text
                </button>
              )}
            </div>
          )}

          {statusBanner && (
            <div
              role="status"
              className="rounded border border-status-open bg-status-open-container text-on-status-open-container px-gutter-md py-gutter-sm font-body text-body-sm flex items-center gap-gutter-xs"
            >
              <Check size={15} aria-hidden="true" />
              <span>{statusBanner}</span>
            </div>
          )}

          {/* Filter & Borda Legend Bar */}
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-outline-variant">
            <div className="inline-flex items-center gap-gutter-xs">
              <button
                type="button"
                onClick={() => setFilterKind("all")}
                className={`btn-press px-gutter-sm py-gutter-xs rounded-sm font-label text-label-sm ${
                  filterKind === "all"
                    ? "bg-surface-container text-on-surface border border-outline-variant"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                All ({ideas.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterKind("links")}
                className={`btn-press px-gutter-sm py-gutter-xs rounded-sm font-label text-label-sm ${
                  filterKind === "links"
                    ? "bg-surface-container text-on-surface border border-outline-variant"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                Video &amp; Links ({linkIdeasCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterKind("text")}
                className={`btn-press px-gutter-sm py-gutter-xs rounded-sm font-label text-label-sm ${
                  filterKind === "text"
                    ? "bg-surface-container text-on-surface border border-outline-variant"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                Text Ideas ({textIdeasCount})
              </button>
            </div>
            <span className="font-mono text-mono-sm text-on-surface-variant">
              VOTE: 1ST = 3PT · 2ND = 2PT · 3RD = 1PT
            </span>
          </div>
        </div>

        {/* Inline Unfurl Loading Skeleton */}
        {isSubmitting && isUnfurling && <UnfurlLoadingCard />}

        {/* Submitted Media & Idea Cards Grid or Empty States */}
        {ideas.length === 0 ? (
          <EmptyState
            icon={<Lightbulb size={22} aria-hidden="true" />}
            kicker="IDEA EXCHANGE EMPTY"
            title="No Pitches Submitted Yet"
            description={
              canContribute
                ? "Paste a YouTube Short, TikTok, or Instagram Reel link—or pitch a plain-text activity—to kick off ranked voting."
                : "No ideas have been pitched to this session yet."
            }
            action={
              canContribute
                ? {
                    label: "Pitch an Idea ↑",
                    onClick: () => pitchInputRef.current?.focus(),
                  }
                : undefined
            }
          />
        ) : filteredIdeas.length === 0 ? (
          <EmptyState
            icon={<Filter size={20} aria-hidden="true" />}
            kicker="FILTER APPLIED"
            title="No Pitches Match This Filter"
            description="Switch back to All to view every submitted link and text pitch."
            action={{
              label: "Show All Pitches",
              onClick: () => setFilterKind("all"),
            }}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md items-stretch">
            {filteredIdeas.map((idea) => {
              const myVote = votes.find(
                (v) => v.idea_id === idea.id && v.participant_id === participantId
              );
              const points = bordaStats.pointsByIdea[idea.id] || 0;
              const boardPos = bordaStats.positionMap[idea.id] || 0;

              return (
                <IdeaCard
                  key={idea.id}
                  idea={idea}
                  participantId={participantId}
                  eventId={eventId}
                  currentRank={myVote ? getVoteRank(myVote) : undefined}
                  maxRank={ideas.length}
                  occupiedRanks={votes
                    .filter((v) => v.participant_id === participantId)
                    .map((v) => getVoteRank(v))
                    .filter((r) => r > 0)}
                  bordaPoints={points}
                  boardPosition={boardPos}
                  canContribute={canContribute}
                  canEditAgenda={canEditAgenda}
                  isHost={isHost}
                  onUpdated={(updated, previous) => {
                    pushIdeaUndo({
                      type: "edit",
                      label: `Edit "${previous.title}"`,
                      previous,
                    });
                    setIdeas((prev) =>
                      prev.map((item) => (item.id === updated.id ? updated : item))
                    );
                  }}
                  onVoteCommitted={(previousMyVotes, label) => {
                    pushIdeaUndo({
                      type: "vote",
                      label,
                      previousMyVotes,
                    });
                  }}
                  myVotesSnapshot={votes.filter((v) => v.participant_id === participantId)}
                  onRequestDelete={(target) => setDeletingIdea(target)}
                  onMutationStateChange={handleIdeaMutationStateChange}
                />
              );
            })}
          </div>
        )}
      </section>

      {/* Right Intelligence Rail */}
      <aside className="lg:col-span-4 flex flex-col gap-gutter-lg">
        {/* Borda Count Consensus Leaderboard */}
        <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between gap-gutter-sm">
            <div>
              <span className="font-label text-label-sm text-on-surface-variant">
                VOTE COUNT CONSENSUS
              </span>
              <h2 className="font-headline text-headline-md text-on-surface">Top Ranked Picks</h2>
            </div>
            <span
              role="status"
              className="inline-flex items-center justify-center px-gutter-sm py-gutter-xs rounded-sm bg-secondary-container text-on-secondary-container font-mono text-mono-sm tabular-nums"
            >
              {bordaStats.voterCount} VOTED
            </span>
          </div>

          {bordaStats.ranked.length === 0 ? (
            <div className="rounded border border-dashed border-outline-variant p-gutter-md text-center font-body text-body-sm text-on-surface-variant">
              Submit and rank ideas on the board to see consensus leaders appear here.
            </div>
          ) : (
            <ol className="flex flex-col gap-gutter-sm">
              {bordaStats.ranked.slice(0, 3).map((item, idx) => {
                const pts = bordaStats.pointsByIdea[item.id] || 0;
                const firsts = bordaStats.firstChoiceByIdea[item.id] || 0;
                return (
                  <li
                    key={item.id}
                    className={`rounded-md p-gutter-md flex items-center justify-between gap-gutter-sm border ${
                      idx === 0 && pts > 0
                        ? "bg-surface-low border-status-open"
                        : "bg-surface-lowest border-outline-variant"
                    }`}
                  >
                    <div className="flex flex-col gap-gutter-xs min-w-0">
                      <span className="font-title text-title-sm text-on-surface truncate">
                        #{idx + 1} · {item.title}
                      </span>
                      <span className="font-body text-body-sm text-on-surface-variant">
                        {firsts} first-choice {firsts === 1 ? "vote" : "votes"} ·{" "}
                        {item.provider_name || "Idea"}
                      </span>
                    </div>
                    <span
                      className={`font-mono text-mono-sm px-gutter-sm py-gutter-xs rounded-sm tabular-nums shrink-0 ${
                        idx === 0 && pts > 0
                          ? "bg-status-open text-on-status-open"
                          : idx === 1 && pts > 0
                          ? "bg-status-open-container text-on-status-open-container"
                          : "bg-status-negotiable-container text-on-status-negotiable-container"
                      }`}
                    >
                      {pts} PTS
                    </span>
                  </li>
                );
              })}
            </ol>
          )}

          {ideas.length > 0 && (
            <div className="flex flex-col gap-gutter-xs">
              {canEditAgenda && (
                <button
                  type="button"
                  disabled={generatingAgenda || bordaStats.ranked.length === 0}
                  onClick={handleGenerateAgendaTop3}
                  className="btn-press w-full py-gutter-sm px-gutter-md rounded bg-primary text-on-primary hover:opacity-90 disabled:opacity-50 flex items-center justify-center gap-gutter-xs font-label text-label-lg"
                >
                  <Sparkles size={15} aria-hidden="true" />
                  <span>
                    {generatingAgenda ? "Adding to Agenda..." : "Generate Agenda from Top 3"}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={handleTallyVotes}
                className="btn-press w-full py-gutter-xs px-gutter-md rounded bg-surface-lowest text-on-surface border border-outline-variant hover:bg-surface-low flex items-center justify-center gap-gutter-xs font-label text-label-lg"
              >
                <ListChecks size={15} aria-hidden="true" />
                <span>Sort Board by Runoff Consensus</span>
              </button>
            </div>
          )}
        </section>

        {/* Your Active Ballot Summary */}
        <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-on-surface-variant">
              YOUR ACTIVE BALLOT
            </span>
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              {myBallot.length} RANKED
            </span>
          </div>

          {myBallot.length === 0 ? (
            <div className="rounded border border-dashed border-outline-variant p-gutter-md text-center font-body text-body-sm text-on-surface-variant">
              Click 1st, 2nd, or 3rd on any pitch card to cast your ranked ballot.
            </div>
          ) : (
            <ul className="divide-y divide-outline-variant">
              {myBallot.map(({ rank, idea }) => (
                <li
                  key={idea!.id}
                  className="py-gutter-xs flex items-center justify-between gap-gutter-sm"
                >
                  <span className="font-body text-body-sm text-on-surface truncate">
                    #{rank} · {idea!.title}
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface-variant shrink-0">
                    {bordaPointsForRank(rank)} PT
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>

      {/* Confirm Delete Idea Dialog */}
      <ConfirmDialog
        open={Boolean(deletingIdea)}
        variant="danger"
        kicker="DELETE PITCH"
        title={deletingIdea ? `Delete "${deletingIdea.title}"?` : "Delete Pitch?"}
        description="This removes the idea and any votes cast for it from the brainstorm board."
        confirmLabel="Delete Pitch"
        loading={deletingLoading}
        onConfirm={confirmDeleteIdea}
        onCancel={() => setDeletingIdea(null)}
      />
    </div>
  );
}

function IdeaCard({
  idea,
  participantId,
  eventId,
  currentRank,
  maxRank,
  occupiedRanks,
  bordaPoints,
  boardPosition,
  canContribute,
  canEditAgenda,
  isHost,
  onUpdated,
  onVoteCommitted,
  myVotesSnapshot,
  onRequestDelete,
  onMutationStateChange,
}: {
  idea: BrainstormIdea;
  participantId: string;
  eventId: string;
  currentRank?: number;
  maxRank: number;
  occupiedRanks: number[];
  bordaPoints: number;
  boardPosition: number;
  canContribute: boolean;
  canEditAgenda: boolean;
  isHost: boolean;
  onUpdated: (updated: BrainstormIdea, previous: BrainstormIdea) => void;
  onVoteCommitted: (previousMyVotes: IdeaVote[], label: string) => void;
  myVotesSnapshot: IdeaVote[];
  onRequestDelete: (idea: BrainstormIdea) => void;
  onMutationStateChange?: (active: boolean) => void;
}) {
  const { toast } = useToast();
  const [isEditing, setIsEditing] = useState(false);
  const [editDesc, setEditDesc] = useState(idea.description || "");
  const [editTitle, setEditTitle] = useState(idea.title || "");
  const [editImage, setEditImage] = useState(idea.image_url || "");
  const [editError, setEditError] = useState<string | null>(null);
  const [isSyncingVote, setIsSyncingVote] = useState(false);

  const canModify = canContribute && (idea.participant_id === participantId || isHost);
  const safeImageUrl = sanitizeHttpUrl(idea.image_url);
  const safeLinkUrl = sanitizeHttpUrl(idea.url);
  const isLeader = boardPosition === 1 && bordaPoints > 0;

  const handleSave = async () => {
    setEditError(null);
    const trimmedImg = editImage.trim();
    if (trimmedImg && !isSafeHttpUrl(trimmedImg)) {
      setEditError("Image URL must start with http:// or https://");
      return;
    }

    if (!editTitle.trim()) {
      setEditError("Title cannot be empty.");
      return;
    }

    if (
      editDesc === (idea.description || "") &&
      editTitle.trim() === (idea.title || "") &&
      trimmedImg === (idea.image_url || "")
    ) {
      setIsEditing(false);
      return;
    }

    const sanitizedImg = sanitizeHttpUrl(trimmedImg);
    const { error } = await supabase
      .from("brainstorm_ideas")
      .update({
        description: editDesc,
        title: editTitle.trim(),
        image_url: sanitizedImg,
      })
      .eq("id", idea.id);

    if (!error) {
      const previous = { ...idea };
      onUpdated(
        {
          ...idea,
          description: editDesc,
          title: editTitle.trim(),
          image_url: sanitizedImg,
        },
        previous
      );
      setIsEditing(false);
      toast({
        variant: "success",
        title: "Pitch updated",
      });
    } else {
      setEditError(formatAppError(error, "Failed to save changes."));
    }
  };

  const handleAddToAgenda = async () => {
    const { data: existing, error: fetchErr } = await supabase
      .from("agenda_items")
      .select("order_index")
      .eq("event_id", eventId)
      .order("order_index", { ascending: false })
      .limit(1);

    if (fetchErr) {
      toast({
        variant: "error",
        code: "AGENDA_ERROR",
        title: "Could not read agenda",
        description: formatAppError(fetchErr),
      });
      return;
    }

    const nextOrder = existing && existing.length > 0 ? existing[0].order_index + 1 : 0;

    const { error } = await supabase.from("agenda_items").insert([
      {
        event_id: eventId,
        idea_id: idea.id,
        duration_mins: 60,
        order_index: nextOrder,
      },
    ]);

    if (error) {
      toast({
        variant: "error",
        code: "AGENDA_ERROR",
        title: "Failed to add to agenda",
        description: formatAppError(error),
      });
    } else {
      toast({
        variant: "success",
        code: "ADDED",
        title: "Added to Checklist",
        description: `"${idea.title}" was added to the agenda checklist.`,
      });
    }
  };

  const handleVote = async (rank: number) => {
    if (!canContribute) return;
    const prevSnapshot = myVotesSnapshot.map((v) => ({ ...v }));
    onMutationStateChange?.(true);
    setIsSyncingVote(true);
    try {
      if (currentRank === rank || rank === 0) {
        const { error } = await supabase
          .from("idea_votes")
          .delete()
          .eq("idea_id", idea.id)
          .eq("participant_id", participantId);
        if (error) throw error;
        onVoteCommitted(prevSnapshot, `Remove vote on "${idea.title}"`);
      } else {
        if (occupiedRanks.includes(rank)) {
          await supabase
            .from("idea_votes")
            .delete()
            .eq("participant_id", participantId)
            .eq("event_id", eventId)
            .eq("rank_value", rank);
        }

        const { error } = await supabase.from("idea_votes").upsert(
          {
            idea_id: idea.id,
            participant_id: participantId,
            event_id: eventId,
            rank_value: rank,
          },
          { onConflict: "idea_id, participant_id" }
        );
        if (error) throw error;
        onVoteCommitted(prevSnapshot, `Rank "${idea.title}" #${rank}`);
      }
    } catch (e: unknown) {
      toast({
        variant: "error",
        code: "VOTE_FAILED",
        title: "Could not cast vote",
        description: formatAppError(e),
      });
    } finally {
      onMutationStateChange?.(false);
      setIsSyncingVote(false);
    }
  };

  return (
    <article
      className={`bg-surface-lowest border ${
        isLeader ? "border-status-open" : "border-outline-variant"
      } rounded-md p-gutter-md flex flex-col justify-between gap-gutter-md`}
    >
      <div className="flex flex-col gap-gutter-sm">
        <header className="flex items-center justify-between gap-gutter-xs">
          <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-secondary-container text-on-secondary-container font-mono text-mono-sm uppercase truncate max-w-[160px]">
            {safeLinkUrl ? (
              <Video size={13} aria-hidden="true" />
            ) : (
              <FileText size={13} aria-hidden="true" />
            )}
            <span className="truncate">{idea.provider_name || (safeLinkUrl ? "LINK" : "TEXT")}</span>
          </span>

          <div className="flex items-center gap-gutter-xs shrink-0">
            <span
              className={`font-mono text-mono-sm px-gutter-sm py-gutter-xs rounded-sm tabular-nums ${
                isLeader
                  ? "bg-status-open text-on-status-open"
                  : bordaPoints > 0 && boardPosition <= 3
                  ? "bg-status-open-container text-on-status-open-container"
                  : "bg-surface-container text-on-surface-variant"
              }`}
            >
              {bordaPoints} PTS{bordaPoints > 0 ? ` · #${boardPosition}` : ""}
            </span>

            {canEditAgenda && (
              <button
                type="button"
                onClick={handleAddToAgenda}
                className="btn-press px-gutter-sm py-gutter-xs rounded-sm border border-outline-variant bg-surface-lowest text-on-surface hover:bg-surface-low font-label text-label-sm"
                title="Add to Agenda"
              >
                + Agenda
              </button>
            )}

            {canModify && !isEditing && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditError(null);
                    setEditDesc(idea.description || "");
                    setEditTitle(idea.title || "");
                    setEditImage(idea.image_url || "");
                    setIsEditing(true);
                  }}
                  className="btn-press p-gutter-xs rounded text-on-surface-variant hover:text-on-surface hover:bg-surface-low"
                  title="Edit Idea"
                  aria-label="Edit Idea"
                >
                  <Edit2 size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => onRequestDelete(idea)}
                  className="btn-press p-gutter-xs rounded text-on-surface-variant hover:text-status-busy hover:bg-status-busy-container"
                  title="Delete Idea"
                  aria-label="Delete Idea"
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </div>
        </header>

        {safeImageUrl && (
          <div className="rounded border border-outline-variant overflow-hidden bg-surface-low h-40">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={safeImageUrl} alt={idea.title} className="w-full h-full object-cover" />
          </div>
        )}

        {isEditing ? (
          <div
            className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
            onKeyDown={(e) => {
              if (e.key === "Escape") setIsEditing(false);
            }}
          >
            {editError && (
              <div
                role="alert"
                className="rounded border border-status-busy bg-status-busy-container text-on-status-busy-container px-gutter-sm py-gutter-xs font-body text-body-sm"
              >
                {editError}
              </div>
            )}
            <input
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="Idea Title..."
              className="w-full rounded border border-outline-variant bg-surface-lowest px-gutter-sm py-gutter-xs font-title text-title-sm text-on-surface"
              autoFocus
            />
            <input
              value={editImage}
              onChange={(e) => setEditImage(e.target.value)}
              placeholder="Image URL..."
              className="w-full rounded border border-outline-variant bg-surface-lowest px-gutter-sm py-gutter-xs font-body text-body-sm text-on-surface"
            />
            <textarea
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              placeholder="Add description or notes..."
              rows={3}
              className="w-full rounded border border-outline-variant bg-surface-lowest px-gutter-sm py-gutter-xs font-body text-body-sm text-on-surface resize-y"
            />
            <div className="flex justify-end gap-gutter-xs">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="btn-press px-gutter-sm py-gutter-xs rounded border border-outline-variant bg-surface-lowest font-label text-label-sm text-on-surface"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-primary text-on-primary font-label text-label-sm"
              >
                <Check size={13} /> Save
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded bg-surface-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
            <h3 className="font-title text-title-sm text-on-surface line-clamp-2">
              {safeLinkUrl ? (
                <a
                  href={safeLinkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-gutter-xs hover:underline"
                >
                  <span>{idea.title}</span>
                  <ExternalLink size={13} className="shrink-0 text-on-surface-variant" />
                </a>
              ) : (
                <span>{idea.title}</span>
              )}
            </h3>
            <p className="font-body text-body-sm text-on-surface-variant line-clamp-2">
              {idea.description || "No description provided."}
            </p>
          </div>
        )}
      </div>

      {/* Preferential Voting Footer */}
      <footer className="pt-gutter-sm border-t border-outline-variant flex flex-wrap items-center justify-between gap-gutter-xs">
        <span className="font-label text-label-sm text-on-surface-variant">YOUR RANK:</span>
        <div className="inline-flex items-center gap-gutter-xs">
          {([1, 2, 3] as const).map((rank) => {
            const selected = currentRank === rank;
            const activeCls =
              rank === 1
                ? "bg-status-open text-on-status-open border-status-open"
                : rank === 2
                ? "bg-status-negotiable text-on-status-negotiable border-status-negotiable"
                : "bg-primary text-on-primary border-primary";

            return (
              <button
                key={rank}
                type="button"
                disabled={isSyncingVote || !canContribute}
                onClick={() => handleVote(rank)}
                className={`btn-press px-gutter-sm py-gutter-xs rounded-sm border font-mono text-mono-sm disabled:opacity-50 disabled:cursor-not-allowed ${
                  selected
                    ? activeCls
                    : "bg-surface-container text-on-surface-variant border-outline-variant hover:text-on-surface"
                }`}
              >
                {rank === 1
                  ? selected
                    ? "1st (3pt)"
                    : "1st"
                  : rank === 2
                  ? selected
                    ? "2nd (2pt)"
                    : "2nd"
                  : selected
                  ? "3rd (1pt)"
                  : "3rd"}
              </button>
            );
          })}

          {maxRank > 3 && (
            <select
              aria-label="Additional rank choice"
              disabled={isSyncingVote || !canContribute}
              value={currentRank && currentRank > 3 ? currentRank : 0}
              onChange={(e) => handleVote(Number(e.target.value))}
              className="px-gutter-xs py-gutter-xs rounded-sm border border-outline-variant bg-surface-container font-mono text-mono-sm text-on-surface disabled:opacity-50"
            >
              <option value={0}>More</option>
              {Array.from({ length: maxRank - 3 }, (_, i) => i + 4).map((n) => (
                <option key={n} value={n}>
                  #{n}
                </option>
              ))}
            </select>
          )}
        </div>
      </footer>
    </article>
  );
}
