"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  evalOU,
  evalSpread,
  formatSpread,
  isGameStarted,
  pointsFor,
} from "@/lib/scoring";
import type { Game, LeaguePayload, OUSide, SpreadSide } from "@/lib/types";
import CommissionerPanel from "./CommissionerPanel";

type Tab = "picks" | "board" | "season" | "audit" | "admin";

interface DraftEntry {
  spread?: { side: SpreadSide; bb: boolean };
  ou?: OUSide;
}

export default function PickemApp() {
  const [tab, setTab] = useState<Tab>("picks");
  const [selectedWeek, setSelectedWeek] = useState<number | null>(null);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>("");
  const [data, setData] = useState<LeaguePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Filters
  const [leagueFilter, setLeagueFilter] = useState<"ALL" | "NFL" | "NCAA" | "OPEN">("ALL");
  const [boardFilter, setBoardFilter] = useState<"ALL" | "REVEALED" | "LIVE" | "UPCOMING">("ALL");
  const [highlightPlayerId, setHighlightPlayerId] = useState<string>("");
  const [inspectPlayerId, setInspectPlayerId] = useState<string | null>(null);

  // Local draft picks for current player
  const [draft, setDraft] = useState<Record<string, DraftEntry>>({});
  const [showConfirm, setShowConfirm] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<
    (Event & { prompt: () => Promise<void> }) | null
  >(null);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as Event & { prompt: () => Promise<void> });
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3800);
  }, []);

  const loadLeague = useCallback(
    async (wk?: number | null, viewerId?: string) => {
      try {
        const params = new URLSearchParams();
        if (wk) params.set("week", String(wk));
        if (viewerId) params.set("viewerPlayerId", viewerId);
        const res = await fetch(`/api/league?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Failed to load league");
        setData(json as LeaguePayload);
        setError(null);
        if (wk === null || wk === undefined) {
          setSelectedWeek(json.week.week_number);
        }
        if (!viewerId && json.players?.length && !selectedPlayerId) {
          setSelectedPlayerId(json.players[0].id);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load league");
      } finally {
        setLoading(false);
      }
    },
    [selectedPlayerId]
  );

  useEffect(() => {
    loadLeague(selectedWeek, selectedPlayerId);
  }, [selectedWeek, selectedPlayerId, loadLeague]);

  // Auto-sync live ESPN scores + refresh every 90s while on Live Board for an open week
  useEffect(() => {
    if (tab !== "board" || !data || data.week.status !== "open") return;
    const wk = data.week.week_number;
    const id = setInterval(async () => {
      try {
        await fetch(`/api/scores/sync?week=${wk}`, { method: "POST" });
      } catch {
        // ignore transient network errors on background poll
      }
      await loadLeague(wk, selectedPlayerId);
    }, 90_000);
    return () => clearInterval(id);
  }, [tab, data?.week.week_number, data?.week.status, selectedPlayerId, loadLeague]);

  async function handleSyncScores() {
    if (!data) return;
    setSyncing(true);
    try {
      const res = await fetch(`/api/scores/sync?week=${data.week.week_number}&force=1`, {
        method: "POST",
      });
      const j = await res.json();
      if (!res.ok) {
        showToast(j.error || "Live score sync failed");
      } else {
        showToast(`Synced live ESPN scores (${j.updated} game(s) updated).`);
        await loadLeague(data.week.week_number, selectedPlayerId);
      }
    } finally {
      setSyncing(false);
    }
  }

  function countDraft(): { picks: number; bbs: number } {
    let picks = 0;
    let bbs = 0;
    for (const e of Object.values(draft)) {
      if (e.spread) {
        picks++;
        if (e.spread.bb) bbs++;
      }
      if (e.ou) picks++;
    }
    return { picks, bbs };
  }

  function toggleSpread(gameId: string, side: SpreadSide) {
    setDraft((prev) => {
      const cur = { ...(prev[gameId] || {}) };
      if (cur.spread?.side === side) {
        delete cur.spread;
      } else {
        cur.spread = { side, bb: cur.spread?.bb || false };
      }
      return { ...prev, [gameId]: cur };
    });
  }

  function toggleOU(gameId: string, side: OUSide) {
    setDraft((prev) => {
      const cur = { ...(prev[gameId] || {}) };
      if (cur.ou === side) delete cur.ou;
      else cur.ou = side;
      return { ...prev, [gameId]: cur };
    });
  }

  function toggleBestBet(gameId: string) {
    if (!data) return;
    const maxBB = data.week.max_best_bets;
    setDraft((prev) => {
      const cur = prev[gameId];
      if (!cur?.spread) return prev;
      if (cur.spread.bb) {
        return {
          ...prev,
          [gameId]: { ...cur, spread: { ...cur.spread, bb: false } },
        };
      }
      const next: Record<string, DraftEntry> = {};
      for (const [k, v] of Object.entries(prev)) {
        next[k] = v.spread ? { ...v, spread: { ...v.spread } } : { ...v };
      }
      const currentBBs = Object.values(next).filter((v) => v.spread?.bb).length;
      if (currentBBs >= maxBB) {
        if (maxBB === 1) {
          for (const v of Object.values(next)) {
            if (v.spread) v.spread.bb = false;
          }
          next[gameId].spread!.bb = true;
          showToast("Moved Best Bet ★ to this game (max 1 per week).");
          return next;
        }
        showToast(`Max ${maxBB} Best Bets allowed. Uncheck one first.`);
        return prev;
      }
      next[gameId].spread!.bb = true;
      return next;
    });
  }

  async function confirmSubmitPicks() {
    if (!data || !selectedPlayerId) return;
    const payloadPicks: Array<{
      game_id: string;
      market: "spread" | "ou";
      selection: SpreadSide | OUSide;
      is_best_bet: boolean;
    }> = [];

    for (const [gameId, entry] of Object.entries(draft)) {
      if (entry.spread) {
        payloadPicks.push({
          game_id: gameId,
          market: "spread",
          selection: entry.spread.side,
          is_best_bet: entry.spread.bb,
        });
      }
      if (entry.ou) {
        payloadPicks.push({
          game_id: gameId,
          market: "ou",
          selection: entry.ou,
          is_best_bet: false,
        });
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/picks/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          week_number: data.week.week_number,
          player_id: selectedPlayerId,
          picks: payloadPicks,
        }),
      });
      const j = await res.json();
      if (!res.ok) {
        showToast(j.error || "Submission failed");
      } else {
        setShowConfirm(false);
        setDraft({});
        showToast(
          j.emailed
            ? "Your 12 picks are locked in and a summary was emailed to you!"
            : "Your 12 picks are locked in! They will reveal on the Live Board at kickoff."
        );
        await loadLeague(data.week.week_number, selectedPlayerId);
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-16 text-center text-sm text-slate-400">
        Loading 2026 Football Pick&apos;em League...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="bg-slate-900 border border-rose-500/40 rounded-xl p-6 space-y-3">
          <h1 className="text-lg font-bold text-rose-400">Database Not Connected Yet</h1>
          <p className="text-xs text-slate-300 leading-relaxed">{error}</p>
          <p className="text-xs text-slate-400">
            Make sure you&apos;ve run <code className="text-slate-200">supabase/schema.sql</code> and{" "}
            <code className="text-slate-200">supabase/seed_weeks_1_to_13.sql</code> in Supabase and set{" "}
            <code className="text-slate-200">NEXT_PUBLIC_SUPABASE_URL</code> +{" "}
            <code className="text-slate-200">SUPABASE_SERVICE_ROLE_KEY</code> in your environment variables.
          </p>
        </div>
      </div>
    );
  }

  const nowMs = Date.parse(data.server_time) || Date.now();
  const subMap = new Map(data.submissions.map((s) => [s.player_id, s]));
  const playerMap = new Map(data.players.map((p) => [p.id, p]));
  const currentPlayer = playerMap.get(selectedPlayerId) || data.players[0];
  const isCurrentSubmitted = Boolean(subMap.get(currentPlayer?.id || "")?.locked);

  const { picks: draftCount, bbs: draftBBs } = countDraft();
  const openGames = data.games.filter((g) => !isGameStarted(g, nowMs));
  const filteredPickGames = data.games.filter((g) => {
    if (leagueFilter === "NFL" && g.league !== "NFL") return false;
    if (leagueFilter === "NCAA" && g.league !== "NCAA") return false;
    if (leagueFilter === "OPEN" && isGameStarted(g, nowMs)) return false;
    return true;
  });

  const liveCount = data.games.filter((g) => g.status === "live").length;
  const finalCount = data.games.filter((g) => g.status === "final").length;
  const revealedGamesCount = data.games.filter((g) => isGameStarted(g, nowMs)).length;
  const upcomingCount = data.games.length - revealedGamesCount;

  const topLive = data.leaderboard[0]?.live_pts ?? 0;
  const leaders = data.leaderboard.filter((r) => r.submitted && r.live_pts === topLive);
  const splitPrize = leaders.length
    ? (Number(data.week.weekly_pot) / leaders.length).toFixed(2).replace(/\.00$/, "")
    : String(data.week.weekly_pot);

  const readyToSubmit =
    draftCount === 12 && draftBBs <= data.week.max_best_bets && data.week.status === "open";

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-6 py-4 space-y-4">
      {/* Header */}
      <header className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
                2026 Football Pick&apos;em
              </h1>
              <select
                value={data.week.week_number}
                onChange={(e) => {
                  setDraft({});
                  setSelectedWeek(Number(e.target.value));
                }}
                className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-blue-600 text-white border border-blue-500 cursor-pointer"
              >
                {data.weeks.map((w) => (
                  <option key={w.week_number} value={w.week_number}>
                    {w.label}
                    {w.status === "open" ? " (Open)" : w.status === "completed" ? " (Final)" : " (Draft)"}
                  </option>
                ))}
              </select>
              <span className="text-xs text-slate-400">
                {data.players.length} Players · $5/wk · Max {data.week.max_best_bets} ★
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Pick 12 (NFL &amp; NCAA spreads or O/U) · +2 W / +1 P / 0 L · Best Bet (Spreads only): +3 W / -1 L or P
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setShowInstallModal(true)}
              className="text-xs px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 font-medium cursor-pointer"
            >
              📱 Add to Phone
            </button>
            <button
              onClick={handleSyncScores}
              disabled={syncing}
              className="text-xs px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-medium cursor-pointer disabled:opacity-50"
            >
              {syncing ? "Syncing ESPN..." : "↻ Refresh Live Scores"}
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav className="flex items-center gap-1 border-t border-slate-800 pt-3 overflow-x-auto whitespace-nowrap">
          {(
            [
              ["picks", "Make Picks"],
              ["board", "Live Board & Reveal"],
              ["season", "Season Standings"],
              ["audit", "Commish Edits"],
              ["admin", "Commissioner"],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`text-xs sm:text-sm font-medium px-3 py-1.5 rounded-lg transition cursor-pointer inline-flex items-center gap-1.5 ${
                tab === k
                  ? "bg-blue-600 text-white"
                  : "text-slate-400 hover:text-white hover:bg-slate-800"
              }`}
            >
              {lbl}
              {k === "audit" && (
                <span
                  className={`text-xs font-mono px-1.5 rounded-full ${
                    data.audit_log.length > 0
                      ? "bg-amber-400 text-slate-950 font-bold"
                      : "bg-slate-950 border border-slate-700 text-slate-400"
                  }`}
                >
                  {data.audit_log.length}
                </span>
              )}
            </button>
          ))}
        </nav>
      </header>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm bg-slate-900 border border-blue-500 text-slate-100 shadow-2xl rounded-xl px-4 py-2.5 text-xs font-medium">
          {toast}
        </div>
      )}

      {/* ==================== TAB 1: MAKE PICKS ==================== */}
      {tab === "picks" && (
        <section className="space-y-4">
          {isCurrentSubmitted || data.week.status !== "open" ? (
            <>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 flex-wrap">
                  <label className="text-xs font-medium text-slate-400">Your Name</label>
                  <select
                    value={selectedPlayerId}
                    onChange={(e) => {
                      setDraft({});
                      setSelectedPlayerId(e.target.value);
                    }}
                    className="text-sm font-medium bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5"
                  >
                    {data.players.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {subMap.get(p.id)?.locked ? " ✓ Submitted" : " (Pending)"}
                      </option>
                    ))}
                  </select>
                  {isCurrentSubmitted ? (
                    <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                      ✓ Picks Locked &amp; Submitted
                    </span>
                  ) : (
                    <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-800 text-slate-300">
                      Week {data.week.week_number} is {data.week.status}
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-400">
                  Need an adjustment? Reach out to the Commissioner.
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                {(() => {
                  const revealedForPlayer = data.revealed_picks.filter(
                    (pk) => pk.player_id === currentPlayer?.id
                  );
                  const hiddenCount = isCurrentSubmitted
                    ? Math.max(0, 12 - revealedForPlayer.length)
                    : 0;
                  return (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-bold">
                          {currentPlayer?.name}&apos;s Revealed Week {data.week.week_number} Picks ({revealedForPlayer.length})
                        </h2>
                        <span className="text-xs text-slate-400">
                          Unstarted picks stay hidden until each game kicks off
                        </span>
                      </div>

                      {hiddenCount > 0 && (
                        <div className="p-3 rounded-lg border border-dashed border-slate-700 bg-slate-950/60 text-xs text-slate-300">
                          🔒 <strong>{hiddenCount}</strong> pick{hiddenCount === 1 ? "" : "s"} locked in and hidden until kickoff (keeps everyone&apos;s picks private).
                        </div>
                      )}

                      {revealedForPlayer.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {revealedForPlayer.map((pk) => {
                            const g = data.games.find((x) => x.id === pk.game_id);
                            if (!g) return null;
                            const res =
                              pk.market === "spread"
                                ? evalSpread(g, pk.selection as SpreadSide)
                                : evalOU(g, pk.selection as OUSide);
                            const pts = pointsFor(res, pk.is_best_bet);
                            const label =
                              pk.market === "spread"
                                ? `${pk.selection === "away" ? g.away_team : g.home_team} ${formatSpread(
                                    g,
                                    pk.selection as SpreadSide
                                  )}`
                                : `${pk.selection === "O" ? "Over" : "Under"} ${g.total}`;
                            const color =
                              res === "win"
                                ? "text-emerald-400"
                                : res === "loss"
                                ? "text-rose-400"
                                : res === "push"
                                ? "text-amber-300"
                                : "text-slate-400";
                            return (
                              <div
                                key={`${pk.game_id}:${pk.market}`}
                                className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-800 bg-slate-950/60 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold truncate">
                                    {pk.is_best_bet && (
                                      <span className="text-amber-400 mr-1">★ BB</span>
                                    )}
                                    {label}
                                  </div>
                                  <div className="text-slate-400 truncate">
                                    {g.league} · {g.away_team} @ {g.home_team}
                                  </div>
                                </div>
                                <span className={`shrink-0 font-mono font-semibold ${color}`}>
                                  {g.status === "live"
                                    ? `LIVE (${pts > 0 ? "+" : ""}${pts})`
                                    : `${g.status.toUpperCase()} (${pts > 0 ? "+" : ""}${pts})`}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            </>
          ) : (
            <>
              {/* Sticky Validation Bar */}
              <div className="sticky top-2 z-30 bg-slate-900/95 backdrop-blur border border-slate-700 rounded-xl p-3.5 shadow-lg space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <label className="text-xs font-medium text-slate-400">Your Name</label>
                    <select
                      value={selectedPlayerId}
                      onChange={(e) => {
                        setDraft({});
                        setSelectedPlayerId(e.target.value);
                      }}
                      className="text-sm font-medium bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5"
                    >
                      {data.players.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} {subMap.get(p.id)?.locked ? " ✓ Submitted" : " (Pending)"}
                        </option>
                      ))}
                    </select>
                    <span className="text-xs text-slate-400">
                      {openGames.length} of {data.games.length} games still open
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5 flex-wrap">
                    <div className="flex items-center gap-3 text-xs font-mono tabular-nums px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800">
                      <span>
                        Picks:{" "}
                        <strong
                          className={
                            draftCount === 12
                              ? "text-emerald-400"
                              : draftCount > 12
                              ? "text-rose-400"
                              : "text-white"
                          }
                        >
                          {draftCount}/12
                        </strong>
                      </span>
                      <span className="text-slate-700">|</span>
                      <span>
                        Best Bet:{" "}
                        <strong
                          className={
                            draftBBs > data.week.max_best_bets
                              ? "text-rose-400"
                              : "text-amber-400"
                          }
                        >
                          ★ {draftBBs}/{data.week.max_best_bets}
                        </strong>
                      </span>
                    </div>
                    <button
                      onClick={() => setDraft({})}
                      className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-700 hover:border-rose-400 cursor-pointer"
                    >
                      Clear
                    </button>
                    <button
                      disabled={!readyToSubmit}
                      onClick={() => setShowConfirm(true)}
                      className={`text-xs px-4 py-1.5 rounded-lg font-semibold transition ${
                        readyToSubmit
                          ? "bg-blue-600 hover:bg-blue-500 text-white cursor-pointer"
                          : "bg-slate-800 text-slate-500 cursor-not-allowed"
                      }`}
                    >
                      Submit Picks
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(["ALL", "NFL", "NCAA", "OPEN"] as const).map((f) => (
                      <button
                        key={f}
                        onClick={() => setLeagueFilter(f)}
                        className={`text-xs px-2.5 py-1 rounded-md border cursor-pointer ${
                          leagueFilter === f
                            ? "bg-blue-600 border-blue-500 text-white font-medium"
                            : "border-slate-700 text-slate-400 hover:text-white"
                        }`}
                      >
                        {f === "ALL"
                          ? `All (${data.games.length})`
                          : f === "OPEN"
                          ? `Open (${openGames.length})`
                          : f}
                      </button>
                    ))}
                  </div>
                  <span
                    className={`text-xs font-medium ${
                      readyToSubmit
                        ? "text-emerald-400"
                        : draftCount > 12
                        ? "text-rose-400"
                        : "text-slate-400"
                    }`}
                  >
                    {draftCount < 12
                      ? `Select ${12 - draftCount} more pick${12 - draftCount === 1 ? "" : "s"}`
                      : draftCount > 12
                      ? `Remove ${draftCount - 12} pick${draftCount - 12 === 1 ? "" : "s"}`
                      : "Ready to submit!"}
                  </span>
                </div>
              </div>

              {/* Game Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredPickGames.map((g) => {
                  const locked = isGameStarted(g, nowMs);
                  const entry = draft[g.id] || {};
                  const awaySel = entry.spread?.side === "away";
                  const homeSel = entry.spread?.side === "home";
                  const isBB = Boolean(entry.spread?.bb);
                  const overSel = entry.ou === "O";
                  const underSel = entry.ou === "U";

                  return (
                    <div
                      key={g.id}
                      className={`bg-slate-900 border rounded-xl p-3.5 space-y-2.5 ${
                        awaySel || homeSel || overSel || underSel
                          ? "border-blue-500"
                          : "border-slate-800"
                      } ${locked ? "opacity-60" : ""}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold px-2 py-0.5 rounded bg-slate-950 border border-slate-800">
                          {g.league}
                        </span>
                        {g.status === "live" ? (
                          <span className="text-xs font-semibold text-rose-400">
                            ● LIVE · {g.clock} ({g.away_score}-{g.home_score})
                          </span>
                        ) : g.status === "final" ? (
                          <span className="text-xs font-semibold text-slate-400">
                            🔒 FINAL ({g.away_score}-{g.home_score})
                          </span>
                        ) : locked ? (
                          <span className="text-xs font-semibold text-amber-400">
                            🔒 Locked at Kickoff
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">
                            {new Date(g.commence_time).toLocaleString([], {
                              weekday: "short",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </span>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs text-slate-400">
                          <span>Spread</span>
                          {(awaySel || homeSel) && !locked ? (
                            <button
                              onClick={() => toggleBestBet(g.id)}
                              className={`text-xs px-2 py-0.5 rounded-full border cursor-pointer ${
                                isBB
                                  ? "bg-amber-500/20 border-amber-400 text-amber-300 font-semibold"
                                  : "border-slate-700 hover:border-amber-400"
                              }`}
                            >
                              {isBB ? "★ Best Bet (+3 / -1)" : "☆ Make Best Bet"}
                            </button>
                          ) : (
                            <span className="opacity-70">
                              {locked ? "Locked" : "Pick spread for ★ Best Bet"}
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            disabled={locked}
                            onClick={() => toggleSpread(g.id, "away")}
                            className={`text-left px-3 py-2 rounded-lg border text-xs transition ${
                              awaySel
                                ? "bg-blue-600 border-blue-500 text-white font-semibold"
                                : "bg-slate-950 border-slate-800 hover:border-blue-500"
                            } ${locked ? "cursor-not-allowed" : "cursor-pointer"}`}
                          >
                            <div className="truncate">{g.away_team}</div>
                            <div className="font-mono tabular-nums opacity-90">
                              {formatSpread(g, "away")}
                              {awaySel && isBB ? " ★" : ""}
                            </div>
                          </button>
                          <button
                            disabled={locked}
                            onClick={() => toggleSpread(g.id, "home")}
                            className={`text-left px-3 py-2 rounded-lg border text-xs transition ${
                              homeSel
                                ? "bg-blue-600 border-blue-500 text-white font-semibold"
                                : "bg-slate-950 border-slate-800 hover:border-blue-500"
                            } ${locked ? "cursor-not-allowed" : "cursor-pointer"}`}
                          >
                            <div className="truncate">{g.home_team}</div>
                            <div className="font-mono tabular-nums opacity-90">
                              {formatSpread(g, "home")}
                              {homeSel && isBB ? " ★" : ""}
                            </div>
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs text-slate-400">
                          <span>Total (O/U {g.total})</span>
                          <span className="opacity-60">No Best Bet on O/U</span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            disabled={locked}
                            onClick={() => toggleOU(g.id, "O")}
                            className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition ${
                              overSel
                                ? "bg-blue-600 border-blue-500 text-white font-semibold"
                                : "bg-slate-950 border-slate-800 hover:border-blue-500"
                            } ${locked ? "cursor-not-allowed" : "cursor-pointer"}`}
                          >
                            Over {g.total}
                          </button>
                          <button
                            disabled={locked}
                            onClick={() => toggleOU(g.id, "U")}
                            className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition ${
                              underSel
                                ? "bg-blue-600 border-blue-500 text-white font-semibold"
                                : "bg-slate-950 border-slate-800 hover:border-blue-500"
                            } ${locked ? "cursor-not-allowed" : "cursor-pointer"}`}
                          >
                            Under {g.total}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}

      {/* ==================== TAB 2: LIVE BOARD & REVEAL ==================== */}
      {tab === "board" && (
        <section className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
              <div className="text-xs text-slate-400">Submitted</div>
              <div className="text-lg font-bold tabular-nums mt-0.5">
                {data.submissions.filter((s) => s.locked).length} / {data.players.length}
              </div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
              <div className="text-xs text-slate-400">Games Status</div>
              <div className="text-xs font-semibold mt-1.5 flex items-center gap-2 flex-wrap">
                <span className="text-rose-400">{liveCount} Live</span>
                <span>·</span>
                <span className="text-emerald-400">{finalCount} Final</span>
                <span>·</span>
                <span className="text-slate-400">{upcomingCount} Hidden</span>
              </div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
              <div className="text-xs text-slate-400">Weekly Pot</div>
              <div className="text-lg font-bold tabular-nums mt-0.5">
                ${data.week.weekly_pot}
              </div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
              <div className="text-xs text-slate-400">
                Projected Leader{leaders.length > 1 ? ` (Tie · $${splitPrize} ea)` : ""}
              </div>
              <div className="text-sm font-bold truncate mt-1 text-blue-400">
                {leaders.length
                  ? `${leaders.map((l) => l.player_name).join(", ")} (${topLive} pts)`
                  : "—"}
              </div>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold">Week {data.week.week_number} Live Leaderboard</h2>
              <span className="text-xs text-slate-400">
                Click any player to view their revealed picks · Auto-refreshes every 90s
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Player</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Live Proj.</th>
                    <th className="px-3 py-2 text-right">Final</th>
                    <th className="px-3 py-2 text-right" title="Max possible points if all remaining live & upcoming picks (including Best Bet) win">
                      Max Poss.
                    </th>
                    <th className="px-3 py-2 text-right">Final W-L-P</th>
                    <th className="px-3 py-2 text-right">Live W-L-P</th>
                    <th className="px-3 py-2 text-right">Best Bet</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {data.leaderboard.map((row, idx) => {
                    const isLeader = row.submitted && row.live_pts === topLive && topLive > 0;
                    const hl = highlightPlayerId === row.player_id;
                    const hasLiveGames =
                      row.live_wins + row.live_losses + row.live_pushes > 0;
                    return (
                      <tr
                        key={row.player_id}
                        className={`hover:bg-slate-800/50 transition ${hl ? "bg-blue-500/10" : ""}`}
                      >
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2 font-semibold">
                          <button
                            onClick={() => setInspectPlayerId(row.player_id)}
                            className="text-left hover:text-blue-400 hover:underline cursor-pointer"
                            title={`View ${row.player_name}'s revealed picks`}
                          >
                            {row.player_name}
                          </button>
                          {isLeader && <span className="ml-1">🏆</span>}
                          {row.commish_edited && (
                            <button
                              onClick={() => setTab("audit")}
                              className="ml-1.5 text-[11px] font-medium px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 cursor-pointer"
                            >
                              Commish Edited
                            </button>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {row.submitted ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-medium">
                              Submitted
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 font-medium">
                              Pending
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-sm text-blue-400">
                          {row.live_pts}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-300">
                          {row.final_pts}
                        </td>
                        <td
                          className="px-3 py-2 text-right font-mono tabular-nums text-emerald-300"
                          title={`${row.remaining_picks} non-final pick(s) remaining`}
                        >
                          {row.submitted ? row.max_pts : "—"}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-200">
                          {row.final_wins}-{row.final_losses}-{row.final_pushes}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {hasLiveGames ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
                              <span className="text-[10px]">●</span>
                              {row.live_wins}-{row.live_losses}-{row.live_pushes}
                            </span>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{row.best_bet_status}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Game-by-Game Reveal */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    ["ALL", `All (${data.games.length})`],
                    ["REVEALED", `Revealed (${revealedGamesCount})`],
                    ["LIVE", `Live (${liveCount})`],
                    ["UPCOMING", `Hidden (${upcomingCount})`],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    onClick={() => setBoardFilter(k)}
                    className={`text-xs px-2.5 py-1 rounded-md border cursor-pointer ${
                      boardFilter === k
                        ? "bg-blue-600 border-blue-500 text-white font-medium"
                        : "border-slate-700 text-slate-400"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <select
                value={highlightPlayerId}
                onChange={(e) => setHighlightPlayerId(e.target.value)}
                className="text-xs bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5"
              >
                <option value="">Highlight any player...</option>
                {data.players.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {data.games
                .filter((g) => {
                  const started = isGameStarted(g, nowMs);
                  if (boardFilter === "REVEALED") return started;
                  if (boardFilter === "LIVE") return g.status === "live";
                  if (boardFilter === "UPCOMING") return !started;
                  return true;
                })
                .map((g: Game) => {
                  const started = isGameStarted(g, nowMs);
                  if (!started) {
                    const count = data.hidden_pick_counts[g.id] || 0;
                    return (
                      <div
                        key={g.id}
                        className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="font-bold">
                            {g.league} · {g.away_team} ({formatSpread(g, "away")}) @{" "}
                            {g.home_team} ({formatSpread(g, "home")})
                          </span>
                          <span className="text-slate-400 shrink-0">
                            {new Date(g.commence_time).toLocaleString([], {
                              weekday: "short",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-xs text-slate-400 bg-slate-950 border border-dashed border-slate-800 rounded-lg px-3 py-2.5">
                          <span>🔒 Picks hidden until kickoff · O/U {g.total}</span>
                          <span className="font-mono font-medium">{count} picks locked in</span>
                        </div>
                      </div>
                    );
                  }

                  const gamePicks = data.revealed_picks.filter((pk) => pk.game_id === g.id);
                  const awayCov = evalSpread(g, "away");
                  const overCov = evalOU(g, "O");
                  const covTeam =
                    awayCov === "win"
                      ? `${g.away_team} ${formatSpread(g, "away")}`
                      : awayCov === "loss"
                      ? `${g.home_team} ${formatSpread(g, "home")}`
                      : awayCov === "push"
                      ? "Spread Push"
                      : "Pending";
                  const covOU =
                    overCov === "win"
                      ? `Over ${g.total}`
                      : overCov === "loss"
                      ? `Under ${g.total}`
                      : overCov === "push"
                      ? `Push ${g.total}`
                      : "Pending";

                  return (
                    <div
                      key={g.id}
                      className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold px-2 py-0.5 rounded bg-slate-950 border border-slate-800">
                          {g.league}
                        </span>
                        {g.status === "live" ? (
                          <span className="text-xs font-semibold text-rose-400">
                            ● LIVE · {g.clock}
                          </span>
                        ) : g.status === "final" ? (
                          <span className="text-xs font-semibold text-emerald-400">FINAL</span>
                        ) : (
                          <span className="text-xs font-semibold text-amber-400">PRE-GAME</span>
                        )}
                      </div>

                      <div className="flex items-center justify-between bg-slate-950 rounded-lg px-3 py-2 border border-slate-800">
                        <div className="space-y-0.5 text-xs">
                          <div className="font-semibold">
                            {g.away_team}{" "}
                            <span className="text-slate-400 font-mono">
                              {formatSpread(g, "away")}
                            </span>
                          </div>
                          <div className="font-semibold">
                            {g.home_team}{" "}
                            <span className="text-slate-400 font-mono">
                              {formatSpread(g, "home")}
                            </span>
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums font-bold text-sm space-y-0.5">
                          <div>{g.away_score}</div>
                          <div>{g.home_score}</div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span>
                          Covering: <strong className="text-slate-100">{covTeam}</strong>
                        </span>
                        <span>·</span>
                        <span>
                          Total ({g.away_score + g.home_score}):{" "}
                          <strong className="text-slate-100">{covOU}</strong>
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-800">
                        {gamePicks.length === 0 ? (
                          <span className="text-xs text-slate-500">No picks on this game</span>
                        ) : (
                          gamePicks.map((pk) => {
                            const pName = playerMap.get(pk.player_id)?.name || pk.player_id;
                            const res =
                              pk.market === "spread"
                                ? evalSpread(g, pk.selection as SpreadSide)
                                : evalOU(g, pk.selection as OUSide);
                            const pts = pointsFor(res, pk.is_best_bet);
                            const label =
                              pk.market === "spread"
                                ? `${(pk.selection === "away"
                                    ? g.away_team
                                    : g.home_team
                                  ).split(" ")[0]}${pk.is_best_bet ? " ★" : ""}`
                                : pk.selection;
                            const cls =
                              res === "win"
                                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                : res === "push"
                                ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                                : res === "loss"
                                ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                                : "bg-slate-800 text-slate-300 border-slate-700";
                            const hl = highlightPlayerId === pk.player_id;
                            return (
                              <span
                                key={`${pk.player_id}:${pk.market}`}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-xs ${cls} ${
                                  hl ? "ring-2 ring-blue-400 font-bold" : ""
                                }`}
                              >
                                {pName}: {label} ({pts > 0 ? "+" : ""}
                                {pts})
                              </span>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </section>
      )}

      {/* ==================== TAB 3: SEASON STANDINGS ==================== */}
      {tab === "season" && (
        <section className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
              <div className="text-xs text-slate-400">Season Prize Pot ($2/wk × 15 wks)</div>
              <div className="text-xl font-bold tabular-nums mt-0.5">$540</div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
              <div className="text-xs text-slate-400">1st Place (70%)</div>
              <div className="text-xl font-bold tabular-nums text-emerald-400 mt-0.5">
                $378{" "}
                <span className="text-xs font-medium text-slate-200">
                  · {data.season[0]?.player_name || "—"}
                </span>
              </div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
              <div className="text-xs text-slate-400">2nd Place (30%)</div>
              <div className="text-xl font-bold tabular-nums text-blue-400 mt-0.5">
                $162{" "}
                <span className="text-xs font-medium text-slate-200">
                  · {data.season[1]?.player_name || "—"}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800">
              <h2 className="text-sm font-bold">2026 Season Standings</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Player</th>
                    <th className="px-3 py-2 text-right">Prior Weeks</th>
                    <th className="px-3 py-2 text-right">Wk {data.week.week_number}</th>
                    <th className="px-3 py-2 text-right">Total</th>
                    <th className="px-3 py-2 text-right">Behind 1st</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {data.season.map((row, idx) => (
                    <tr key={row.player_id}>
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-2 font-semibold">
                        {row.player_name} {idx === 0 ? "🥇" : idx === 1 ? "🥈" : ""}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {row.completed_total}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-mono tabular-nums ${
                          row.current_week_live > 0
                            ? "text-emerald-400"
                            : row.current_week_live < 0
                            ? "text-rose-400"
                            : "text-slate-400"
                        }`}
                      >
                        {row.current_week_live > 0 ? "+" : ""}
                        {row.current_week_live}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-sm">
                        {row.projected_total}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-400">
                        {idx === 0
                          ? "—"
                          : `-${data.season[0].projected_total - row.projected_total}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* ==================== TAB 4: COMMISH EDITS (AUDIT LOG) ==================== */}
      {tab === "audit" && (
        <section className="space-y-4">
          {data.audit_log.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-8 text-center space-y-2">
              <div className="text-2xl">🛡️</div>
              <h2 className="text-sm font-bold">
                No Commissioner Pick Edits in Week {data.week.week_number}
              </h2>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Whenever the commissioner edits or unlocks any player&apos;s picks, the exact before/after changes, timestamp, and reason appear here publicly.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {data.audit_log.map((entry) => (
                <div
                  key={entry.id}
                  className="bg-slate-900 border border-amber-500/40 rounded-xl p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold px-2 py-0.5 rounded bg-amber-500/20 text-amber-300">
                        {entry.action.replace("_", " ")}
                      </span>
                      <span className="text-sm font-bold">{entry.player_name}</span>
                    </div>
                    <span className="text-xs font-mono text-slate-400">
                      {new Date(entry.created_at).toLocaleString()}
                    </span>
                  </div>
                  <div className="text-xs">
                    <span className="text-slate-400">Reason: </span>
                    <strong>{entry.reason}</strong>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-800">
                    {entry.changes.map((ch, idx) => (
                      <span
                        key={idx}
                        className={`text-xs px-2 py-0.5 rounded border ${
                          ch.type === "added"
                            ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                            : ch.type === "removed"
                            ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                            : "bg-blue-500/15 text-blue-300 border-blue-500/30"
                        }`}
                      >
                        {ch.text}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ==================== TAB 5: COMMISSIONER ==================== */}
      {tab === "admin" && (
        <CommissionerPanel
          data={data}
          onRefresh={() => loadLeague(data.week.week_number, selectedPlayerId)}
          onToast={showToast}
        />
      )}

      {/* ==================== CONFIRM SUBMIT MODAL ==================== */}
      {showConfirm && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div>
              <h2 className="text-base font-bold">Lock &amp; Submit Week {data.week.week_number} Picks?</h2>
              <p className="text-xs text-slate-400 mt-1">
                Submitting 12 picks for <strong>{currentPlayer?.name}</strong>
              </p>
            </div>
            <div className="max-h-60 overflow-y-auto border border-slate-800 rounded-lg divide-y divide-slate-800 text-xs">
              {data.games.flatMap((g) => {
                const e = draft[g.id];
                if (!e) return [];
                const rows: React.ReactNode[] = [];
                if (e.spread) {
                  const team = e.spread.side === "away" ? g.away_team : g.home_team;
                  rows.push(
                    <div key={`${g.id}:sp`} className="px-3 py-2 flex justify-between gap-2">
                      <span>
                        {e.spread.bb && <strong className="text-amber-400 mr-1">★ BB</strong>}
                        {team} {formatSpread(g, e.spread.side)}
                      </span>
                      <span className="text-slate-400">{g.league}</span>
                    </div>
                  );
                }
                if (e.ou) {
                  rows.push(
                    <div key={`${g.id}:ou`} className="px-3 py-2 flex justify-between gap-2">
                      <span>
                        {e.ou === "O" ? "Over" : "Under"} {g.total} ({g.away_team} @ {g.home_team})
                      </span>
                      <span className="text-slate-400">O/U</span>
                    </div>
                  );
                }
                return rows;
              })}
            </div>
            <div className="p-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-200">
              <strong>Heads up:</strong> Once submitted, your picks are locked and cannot be changed.
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowConfirm(false)}
                className="text-xs px-3 py-2 rounded-lg border border-slate-700 hover:border-slate-500 cursor-pointer"
              >
                Cancel
              </button>
              <button
                disabled={submitting}
                onClick={confirmSubmitPicks}
                className="text-xs px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {submitting ? "Submitting..." : "Confirm & Lock Picks"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== PLAYER REVEALED PICKS MODAL ==================== */}
      {inspectPlayerId && (() => {
        const row = data.leaderboard.find((r) => r.player_id === inspectPlayerId);
        const pPicks = data.revealed_picks
          .filter((pk) => {
            if (pk.player_id !== inspectPlayerId) return false;
            const g = data.games.find((x) => x.id === pk.game_id);
            return g ? isGameStarted(g, nowMs) : false;
          })
          .map((pk) => {
            const g = data.games.find((x) => x.id === pk.game_id)!;
            const res =
              pk.market === "spread"
                ? evalSpread(g, pk.selection as SpreadSide)
                : evalOU(g, pk.selection as OUSide);
            const pts = pointsFor(res, pk.is_best_bet);
            const pickLabel =
              pk.market === "spread"
                ? `${pk.selection === "away" ? g.away_team : g.home_team} ${formatSpread(
                    g,
                    pk.selection as SpreadSide
                  )}`
                : `${pk.selection === "O" ? "Over" : "Under"} ${g.total}`;
            return { pk, g, res, pts, pickLabel };
          });

        const hiddenRemaining = row?.submitted ? Math.max(0, 12 - pPicks.length) : 0;

        return (
          <div
            onClick={() => setInspectPlayerId(null)}
            className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3 sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl"
            >
              <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold">
                    {row?.player_name || "Player"} — Week {data.week.week_number} Picks
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Live Proj: <strong className="text-blue-400">{row?.live_pts ?? 0}</strong> · Final:{" "}
                    <strong>{row?.final_pts ?? 0}</strong> · Max:{" "}
                    <strong className="text-emerald-300">{row?.max_pts ?? 0}</strong> · Final W-L-P:{" "}
                    <strong className="font-mono">
                      {row?.final_wins ?? 0}-{row?.final_losses ?? 0}-{row?.final_pushes ?? 0}
                    </strong>{" "}
                    · Live:{" "}
                    <strong className="font-mono text-rose-300">
                      {row?.live_wins ?? 0}-{row?.live_losses ?? 0}-{row?.live_pushes ?? 0}
                    </strong>{" "}
                    · BB: <strong className="font-mono">{row?.best_bet_status ?? "None"}</strong>
                  </p>
                </div>
                <button
                  onClick={() => setInspectPlayerId(null)}
                  className="text-xs px-2.5 py-1 rounded-lg border border-slate-700 hover:border-slate-500 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-2 flex-1">
                {pPicks.length === 0 ? (
                  <div className="text-center py-6 text-xs text-slate-400">
                    {row?.submitted
                      ? "None of this player's picked games have kicked off yet."
                      : "This player hasn't submitted picks yet."}
                  </div>
                ) : (
                  pPicks.map(({ pk, g, res, pts, pickLabel }) => {
                    const badgeCls =
                      res === "win"
                        ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                        : res === "push"
                        ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                        : res === "loss"
                        ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                        : "bg-slate-800 text-slate-300 border-slate-700";

                    return (
                      <div
                        key={`${pk.game_id}:${pk.market}`}
                        className="p-2.5 rounded-lg border border-slate-800 bg-slate-950/70 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate">
                            {pk.is_best_bet && (
                              <span className="text-amber-400 mr-1">★ BB</span>
                            )}
                            {pickLabel}
                          </div>
                          <div className="text-slate-400 truncate mt-0.5">
                            {g.league} · {g.away_team} {g.away_score} @ {g.home_team} {g.home_score} ·{" "}
                            <span className={g.status === "live" ? "text-rose-400 font-semibold" : ""}>
                              {g.status === "live" ? `LIVE ${g.clock}` : g.status.toUpperCase()}
                            </span>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 font-mono font-bold px-2 py-1 rounded-md border ${badgeCls}`}
                        >
                          {pts > 0 ? `+${pts}` : pts}
                        </span>
                      </div>
                    );
                  })
                )}

                {hiddenRemaining > 0 && (
                  <div className="mt-2 p-2.5 rounded-lg border border-dashed border-slate-800 bg-slate-950/40 text-xs text-slate-400 text-center">
                    🔒 {hiddenRemaining} more pick{hiddenRemaining === 1 ? "" : "s"} hidden until kickoff
                  </div>
                )}
              </div>

              <div className="p-3 border-t border-slate-800 flex items-center justify-between gap-2 bg-slate-950/60">
                <button
                  onClick={() => {
                    setHighlightPlayerId(inspectPlayerId);
                    setInspectPlayerId(null);
                  }}
                  className="text-xs px-3 py-1.5 rounded-lg border border-blue-500/50 text-blue-400 hover:bg-blue-600 hover:text-white transition cursor-pointer"
                >
                  Highlight on Game Cards
                </button>
                <button
                  onClick={() => setInspectPlayerId(null)}
                  className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 hover:border-slate-500 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ==================== ADD TO HOME SCREEN MODAL ==================== */}
      {showInstallModal && (
        <div
          onClick={() => setShowInstallModal(false)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/apple-touch-icon.png"
                  alt="Pick'em 26 App Icon"
                  className="w-12 h-12 rounded-xl border border-slate-700 shadow"
                />
                <div>
                  <h2 className="text-base font-bold">Add Pick&apos;em 26 to Your Phone</h2>
                  <p className="text-xs text-slate-400">
                    Opens full-screen like a native app with this icon
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowInstallModal(false)}
                className="text-xs px-2.5 py-1 rounded-lg border border-slate-700 hover:border-slate-500 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {deferredPrompt && (
              <button
                onClick={async () => {
                  await deferredPrompt.prompt();
                  setDeferredPrompt(null);
                  setShowInstallModal(false);
                }}
                className="w-full text-xs font-semibold py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white cursor-pointer"
              >
                ⬇ Install App Now (1-Tap)
              </button>
            )}

            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                <div className="font-bold text-slate-100">iPhone / iPad (Safari)</div>
                <ol className="list-decimal list-inside space-y-1 text-slate-300">
                  <li>
                    Open this site in <strong>Safari</strong> (not inside a text/email preview).
                  </li>
                  <li>
                    Tap the <strong>Share</strong> button (<span className="font-mono">⬆️</span>) at the bottom of Safari.
                  </li>
                  <li>
                    Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
                  </li>
                </ol>
              </div>

              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                <div className="font-bold text-slate-100">Android (Chrome)</div>
                <ol className="list-decimal list-inside space-y-1 text-slate-300">
                  <li>
                    Open this site in <strong>Chrome</strong>.
                  </li>
                  <li>
                    Tap the <strong>⋮</strong> menu in the top-right corner.
                  </li>
                  <li>
                    Tap <strong>Add to Home screen</strong> (or <strong>Install app</strong>) and confirm.
                  </li>
                </ol>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                onClick={() => setShowInstallModal(false)}
                className="text-xs px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
