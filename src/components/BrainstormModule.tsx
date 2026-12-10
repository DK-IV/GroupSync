"use client";

import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/utils/supabase";
import { isSafeHttpUrl, sanitizeHttpUrl } from "@/utils/urlSafety";
import type { BrainstormIdea, IdeaVote } from "@/types/groupsync";
import { Plus, Sparkles, AlertCircle, MessageSquare, Edit2, Check, Trash2, Lock } from "lucide-react";

const getVoteRank = (v: IdeaVote): number => v.rank_value ?? v.rank_position ?? 0;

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
  const [inputValue, setInputValue] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [ideas, setIdeas] = useState<BrainstormIdea[]>([]);
  const [votes, setVotes] = useState<IdeaVote[]>([]);
  const [error, setError] = useState("");
  const [winnerStr, setWinnerStr] = useState<string | null>(null);
  const [talliedRanking, setTalliedRanking] = useState<string[] | null>(null);

  const fetchIdeas = useCallback(async () => {
    const { data } = await supabase
      .from("brainstorm_ideas")
      .select("*")
      .eq("event_id", eventId)
      .order("created_at", { ascending: false });

    if (data) setIdeas(data as BrainstormIdea[]);

    try {
      const { data: vData } = await supabase
        .from("idea_votes")
        .select("*")
        .eq("event_id", eventId);
      if (vData) setVotes(vData as IdeaVote[]);
    } catch (err) {
      console.log("Waiting for idea_votes table creation", err);
    }
  }, [eventId]);

  useEffect(() => {
    void Promise.resolve().then(() => fetchIdeas());

    const channel = supabase
      .channel(`brainstorm-sync-${eventId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "brainstorm_ideas", filter: `event_id=eq.${eventId}` },
        () => {
          fetchIdeas();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "idea_votes", filter: `event_id=eq.${eventId}` },
        () => {
          fetchIdeas();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [eventId, fetchIdeas]);

  const handleIdeaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canContribute) return;
    const trimmed = inputValue.trim();
    if (!trimmed) return;

    setIsSubmitting(true);
    setError("");

    try {
      const looksLikeUrl = /^(https?:\/\/)/i.test(trimmed);

      if (looksLikeUrl) {
        if (!isSafeHttpUrl(trimmed)) {
          throw new Error("Please enter a valid http:// or https:// URL.");
        }

        const res = await fetch(`/api/unfurl?url=${encodeURIComponent(trimmed)}`);
        const meta = await res.json();

        if (!res.ok) throw new Error(meta.error || "Failed to unfurl URL");

        const { error: dbError } = await supabase.from("brainstorm_ideas").insert([
          {
            event_id: eventId,
            participant_id: participantId,
            url: sanitizeHttpUrl(meta.url) || trimmed,
            title: meta.title || "Untitled Link",
            description: meta.description,
            image_url: sanitizeHttpUrl(meta.image_url),
            provider_name: meta.provider_name,
          },
        ]);

        if (dbError) throw dbError;
      } else {
        const { error: dbError } = await supabase.from("brainstorm_ideas").insert([
          {
            event_id: eventId,
            participant_id: participantId,
            url: "",
            title: trimmed,
            description: "Text Idea",
            provider_name: "Member Suggestion",
          },
        ]);

        if (dbError) throw dbError;
      }

      setInputValue("");
      setTalliedRanking(null);
      setWinnerStr(null);
      fetchIdeas();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to submit idea.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTallyVotes = () => {
    const validIdeaIds = new Set(ideas.map((i) => i.id));
    const validVotes = votes.filter((v) => validIdeaIds.has(v.idea_id) && getVoteRank(v) > 0);

    const ballots: Record<string, string[]> = {};
    validVotes.forEach((v) => {
      if (!ballots[v.participant_id]) ballots[v.participant_id] = [];
    });

    const organizedVoters = Object.keys(ballots);
    if (organizedVoters.length === 0) {
      setWinnerStr("No votes cast yet!");
      setTalliedRanking(null);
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
    setTalliedRanking(finalRankingList);

    if (winnerId) {
      const wIdea = ideas.find((i) => i.id === winnerId);
      setWinnerStr(`Results are in! Board reordered. Winner: ${wIdea?.title || "Unknown"}`);
    } else {
      setWinnerStr("Simulation finished. Board reordered based on preference weight (Tie broken).");
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
      {/* The URL Submitter Section */}
      <div className="glass-panel animate-in" style={{ padding: "2rem" }}>
        <h2 style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "1rem" }}>
          Brainstorm Hub <Sparkles size={20} color="var(--accent-primary)" />
        </h2>
        <p>Paste TikToks, YouTube videos, or Instagram posts below to drop them onto the group board.</p>

        {canContribute ? (
          <form onSubmit={handleIdeaSubmit} style={{ display: "flex", gap: "1rem", marginTop: "1rem" }}>
            <div style={{ flex: 1, position: "relative" }}>
              <div style={{ position: "absolute", left: "16px", top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }}>
                <MessageSquare size={18} />
              </div>
              <input
                type="text"
                placeholder="Drop a link or type an idea..."
                required
                className="input-glass"
                style={{ paddingLeft: "44px" }}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
              />
            </div>
            <button type="submit" className="btn-primary" disabled={isSubmitting}>
              {isSubmitting ? "Adding..." : "Drop Idea"} <Plus size={18} />
            </button>
          </form>
        ) : (
          <div
            style={{
              marginTop: "1rem",
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              padding: "8px 14px",
              borderRadius: "10px",
              background: "rgba(251, 191, 36, 0.12)",
              border: "1px solid rgba(251, 191, 36, 0.3)",
              color: "#fbbf24",
              fontSize: "0.9rem",
            }}
          >
            <Lock size={15} /> View-only mode: only the host or editors can submit ideas or vote.
          </div>
        )}

        {error && (
          <p style={{ color: "#fca5a5", marginTop: "1rem", display: "flex", alignItems: "center", gap: "6px", fontSize: "0.9rem" }}>
            <AlertCircle size={16} /> {error}
          </p>
        )}
      </div>

      {/* Tally Runoff Voting */}
      {ideas.length > 0 && (
        <div className="glass-panel animate-in" style={{ padding: "1.5rem", background: "var(--subtle-gray)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h3 style={{ margin: "0 0 5px 0", color: "var(--text-main)", display: "flex", alignItems: "center", gap: "8px" }}>
              Find best ideas <Check size={18} color="var(--accent-secondary)" />
            </h3>
            <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--text-muted)" }}>
              Rank ideas 1, 2, 3... then calculate the winner!
            </p>
          </div>
          <button className="btn-primary" onClick={handleTallyVotes}>
            Tally Votes
          </button>
        </div>
      )}

      {winnerStr && (
        <div style={{ background: "rgba(251, 191, 36, 0.15)", border: "1px solid #fbbf24", padding: "16px", borderRadius: "12px", color: "#fbbf24", fontSize: "1.2rem", fontWeight: "bold", textAlign: "center", animation: "slideUpFade 0.3s" }}>
          {winnerStr}
        </div>
      )}

      {/* The Dynamic Ideas Board */}
      {ideas.length > 0 && (
        <div className="columns-1 md:columns-2 lg:columns-3 gap-6 space-y-6">
          {ideas.map((idea, idx) => {
            const myVote = votes.find(
              (v) => v.idea_id === idea.id && v.participant_id === participantId
            );
            const placeIndex = talliedRanking ? talliedRanking.indexOf(idea.id) : -1;

            return (
              <IdeaCard
                key={idea.id}
                idea={idea}
                idx={idx}
                participantId={participantId}
                eventId={eventId}
                currentRank={myVote ? getVoteRank(myVote) : undefined}
                maxRank={ideas.length}
                occupiedRanks={votes
                  .filter((v) => v.participant_id === participantId)
                  .map((v) => getVoteRank(v))
                  .filter((r) => r > 0)}
                placeIndex={placeIndex}
                canContribute={canContribute}
                canEditAgenda={canEditAgenda}
                isHost={isHost}
                onUpdated={(updated) => {
                  setIdeas((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
                }}
                onDeleted={(deletedId) => {
                  setIdeas((prev) => prev.filter((item) => item.id !== deletedId));
                  setTalliedRanking((prev) =>
                    prev ? prev.filter((id) => id !== deletedId) : null
                  );
                }}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

function IdeaCard({
  idea,
  idx,
  participantId,
  eventId,
  currentRank,
  maxRank,
  occupiedRanks,
  placeIndex,
  canContribute,
  canEditAgenda,
  isHost,
  onUpdated,
  onDeleted,
}: {
  idea: BrainstormIdea;
  idx: number;
  participantId: string;
  eventId: string;
  currentRank?: number;
  maxRank: number;
  occupiedRanks: number[];
  placeIndex: number;
  canContribute: boolean;
  canEditAgenda: boolean;
  isHost: boolean;
  onUpdated: (updated: BrainstormIdea) => void;
  onDeleted: (deletedId: string) => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [editDesc, setEditDesc] = useState(idea.description || "");
  const [editTitle, setEditTitle] = useState(idea.title || "");
  const [editImage, setEditImage] = useState(idea.image_url || "");

  const canModify = canContribute && (idea.participant_id === participantId || isHost);
  const safeImageUrl = sanitizeHttpUrl(idea.image_url);
  const safeLinkUrl = sanitizeHttpUrl(idea.url);

  const handleSave = async () => {
    const trimmedImg = editImage.trim();
    if (trimmedImg && !isSafeHttpUrl(trimmedImg)) {
      alert("Image URL must start with http:// or https://");
      return;
    }

    if (
      editDesc === (idea.description || "") &&
      editTitle === (idea.title || "") &&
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
        title: editTitle,
        image_url: sanitizedImg,
      })
      .eq("id", idea.id);

    if (!error) {
      onUpdated({
        ...idea,
        description: editDesc,
        title: editTitle,
        image_url: sanitizedImg,
      });
      setIsEditing(false);
    } else {
      alert("Failed to save changes: " + error.message);
    }
  };

  const handleDelete = async () => {
    if (!confirm("Delete this idea from the brainstorm board?")) return;
    const { error } = await supabase.from("brainstorm_ideas").delete().eq("id", idea.id);
    if (!error) {
      onDeleted(idea.id);
    } else {
      alert("Failed to delete idea: " + error.message);
    }
  };

  const handleAddToAgenda = async () => {
    const { data: existing } = await supabase
      .from("agenda_items")
      .select("order_index")
      .eq("event_id", eventId)
      .order("order_index", { ascending: false })
      .limit(1);

    const nextOrder = existing && existing.length > 0 ? existing[0].order_index + 1 : 0;

    const { error } = await supabase.from("agenda_items").insert([
      {
        event_id: eventId,
        idea_id: idea.id,
        duration_mins: 60,
        order_index: nextOrder,
      },
    ]);
    if (error) alert("Failed to add to agenda: " + error.message);
    else alert("Added to Agenda!");
  };

  return (
    <div className={`bg-surface-bg border border-[var(--border-subtle)] rounded-2xl delay-${(idx % 3) + 1} animate-in flex flex-col overflow-hidden relative shadow-lg break-inside-avoid hover:shadow-xl transition-shadow duration-300`}>
      {/* Tally Badge Overlay */}
      {placeIndex >= 0 && (
        <div
          style={{
            position: "absolute",
            top: "10px",
            left: "10px",
            zIndex: 10,
            background:
              placeIndex === 0
                ? "linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%)"
                : placeIndex === 1
                ? "linear-gradient(135deg, #e5e7eb 0%, #9ca3af 100%)"
                : placeIndex === 2
                ? "linear-gradient(135deg, #fcd34d 0%, #b45309 100%)"
                : "rgba(0,0,0,0.6)",
            color: placeIndex < 3 ? "#000" : "#fff",
            padding: "6px 12px",
            borderRadius: "12px",
            fontWeight: "bold",
            fontSize: "0.9rem",
            boxShadow: "0 4px 6px rgba(0,0,0,0.1)",
            border: placeIndex < 3 ? "2px solid #fff" : "1px solid rgba(255,255,255,0.2)",
          }}
        >
          {placeIndex === 0
            ? "1st Place"
            : placeIndex === 1
            ? "2nd Place"
            : placeIndex === 2
            ? "3rd Place"
            : `#${placeIndex + 1} Place`}
        </div>
      )}

      {/* Unfurled Media Image Header */}
      {safeImageUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={safeImageUrl} alt={idea.title} className="w-full h-[220px] object-cover" />
      ) : (
        <div className="h-[220px] bg-[var(--subtle-gray)] flex items-center justify-center text-text-muted font-medium">
          No Preview
        </div>
      )}

      {/* Meta Content Section */}
      <div className="p-6 flex flex-col gap-3 flex-1 bg-black/20">
        <div className="flex justify-between items-start gap-2">
          <div className="flex items-center gap-2">
            {idea.provider_name && (
              <span className="text-xs uppercase tracking-widest text-accent-secondary font-bold">
                {idea.provider_name}
              </span>
            )}
          </div>
          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            {canEditAgenda && (
              <button
                onClick={handleAddToAgenda}
                className="bg-transparent hover:bg-teal-400/10 border border-[var(--border-subtle)] text-accent-secondary cursor-pointer px-2 py-1 rounded-2xl transition-colors text-xs font-bold"
                title="Add to Agenda"
              >
                + Agenda
              </button>
            )}

            {canModify && !isEditing && (
              <>
                <button
                  onClick={() => {
                    setEditDesc(idea.description || "");
                    setEditTitle(idea.title || "");
                    setEditImage(idea.image_url || "");
                    setIsEditing(true);
                  }}
                  className="bg-transparent border-none text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer p-1 rounded transition-colors"
                  title="Edit Idea"
                >
                  <Edit2 size={16} />
                </button>
                <button
                  onClick={handleDelete}
                  className="bg-transparent border-none text-[var(--text-muted)] hover:text-red-400 cursor-pointer p-1 rounded transition-colors"
                  title="Delete Idea"
                >
                  <Trash2 size={16} />
                </button>
              </>
            )}
          </div>
        </div>

        <h3 style={{ fontSize: "1.15rem", fontWeight: 700, margin: 0, color: "var(--text-main)", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
          {safeLinkUrl ? (
            <a href={safeLinkUrl} target="_blank" rel="noopener noreferrer" style={{ color: "inherit", textDecoration: "none" }}>
              {idea.title}
            </a>
          ) : (
            <span>{idea.title}</span>
          )}
        </h3>

        {isEditing ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginTop: "0.5rem", animation: "slideUpFade 0.2s" }}>
            <input
              className="input-glass"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              style={{ fontSize: "1.05rem", fontWeight: "bold", padding: "10px", margin: 0, width: "100%" }}
              placeholder="Idea Title..."
              autoFocus
            />
            <input
              className="input-glass"
              value={editImage}
              onChange={(e) => setEditImage(e.target.value)}
              style={{ fontSize: "0.9rem", padding: "10px", margin: 0, width: "100%" }}
              placeholder="Image URL..."
            />
            <textarea
              className="input-glass"
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              style={{ fontSize: "0.9rem", minHeight: "80px", resize: "vertical", padding: "10px", margin: 0, width: "100%" }}
              placeholder="Add a description or notes..."
              onKeyDown={(e) => {
                if (e.key === "Escape") setIsEditing(false);
              }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
              <button
                onClick={() => setIsEditing(false)}
                style={{ background: "transparent", border: "1px solid var(--border-subtle)", color: "var(--text-main)", padding: "6px 12px", borderRadius: "6px", cursor: "pointer", fontSize: "0.85rem" }}
              >
                Cancel
              </button>
              <button
                onClick={handleSave}
                style={{ background: "var(--accent-secondary)", border: "none", color: "var(--text-main)", padding: "6px 12px", borderRadius: "6px", cursor: "pointer", display: "flex", alignItems: "center", gap: "4px", fontSize: "0.85rem" }}
              >
                <Check size={14} /> Save
              </button>
            </div>
          </div>
        ) : (
          <p style={{ fontSize: "0.95rem", color: "var(--text-muted)", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden", margin: 0 }}>
            {idea.description || <span style={{ opacity: 0.5, fontStyle: "italic" }}>No description yet...</span>}
          </p>
        )}
      </div>

      {/* Voting Interface Component */}
      <VotingControls
        ideaId={idea.id}
        participantId={participantId}
        eventId={eventId}
        currentRank={currentRank}
        maxRank={maxRank}
        occupiedRanks={occupiedRanks}
        canContribute={canContribute}
      />
    </div>
  );
}

function VotingControls({
  ideaId,
  participantId,
  eventId,
  currentRank,
  maxRank,
  occupiedRanks,
  canContribute,
}: {
  ideaId: string;
  participantId: string;
  eventId: string;
  currentRank?: number;
  maxRank: number;
  occupiedRanks: number[];
  canContribute: boolean;
}) {
  const [isSyncing, setIsSyncing] = useState(false);

  const handleVote = async (rank: number) => {
    if (!canContribute) return;
    setIsSyncing(true);
    if (currentRank === rank) {
      const { error } = await supabase
        .from("idea_votes")
        .delete()
        .eq("idea_id", ideaId)
        .eq("participant_id", participantId);
      if (error) alert("Error un-ranking: " + error.message);
    } else {
      try {
        if (rank !== 0 && occupiedRanks.includes(rank)) {
          await supabase
            .from("idea_votes")
            .delete()
            .eq("participant_id", participantId)
            .eq("event_id", eventId)
            .eq("rank_value", rank);
        }

        if (rank === 0) {
          const { error } = await supabase
            .from("idea_votes")
            .delete()
            .eq("idea_id", ideaId)
            .eq("participant_id", participantId);
          if (error) throw error;
        } else {
          const { error } = await supabase.from("idea_votes").upsert(
            {
              idea_id: ideaId,
              participant_id: participantId,
              event_id: eventId,
              rank_value: rank,
            },
            { onConflict: "idea_id, participant_id" }
          );
          if (error) throw error;
        }
      } catch (e: unknown) {
        alert("Error casting vote: " + (e instanceof Error ? e.message : "Unknown error"));
      }
    }
    setIsSyncing(false);
  };

  return (
    <div className={`p-4 border-t border-[var(--border-subtle)] flex justify-between items-center transition-colors duration-300 ${currentRank === 1 ? "bg-neon-lime/10" : "bg-black/30"}`}>
      <span className="text-sm text-text-muted font-medium">Rank Choice:</span>
      <select
        disabled={isSyncing || !canContribute}
        value={currentRank || 0}
        onChange={(e) => handleVote(Number(e.target.value))}
        className={`px-3 py-2 rounded-lg text-sm font-bold outline-none border transition-colors ${
          !canContribute ? "cursor-not-allowed opacity-60" : "cursor-pointer"
        } ${
          currentRank === 1
            ? "bg-neon-lime text-black border-neon-lime shadow-[0_0_15px_rgba(57,255,20,0.4)]"
            : "bg-[rgba(128,128,128,0.1)] text-text-main border-[var(--border-subtle)]"
        }`}
      >
        <option value={0} style={{ color: "black", fontWeight: "normal" }}>
          -- Blank --
        </option>
        {Array.from({ length: maxRank }, (_, i) => i + 1).map((n) => {
          const inUse = n !== currentRank && occupiedRanks.includes(n);
          return (
            <option key={n} value={n} style={{ color: "black" }}>
              {inUse ? `Rank ${n} (Swap)` : `#${n} Choice`}
            </option>
          );
        })}
      </select>
    </div>
  );
}
