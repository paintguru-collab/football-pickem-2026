"use client";

import React, { useState } from "react";
import { formatSpread } from "@/lib/scoring";
import type { Game, LeaguePayload, Pick, Player } from "@/lib/types";

interface OddsCandidate {
  odds_id: string;
  league: "NFL" | "NCAA";
  away_team: string;
  home_team: string;
  favorite: "away" | "home";
  spread: number;
  total: number;
  commence_time: string;
  bookmaker: string;
  selected: boolean;
}

interface Props {
  data: LeaguePayload;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export default function CommissionerPanel({ data, onRefresh, onToast }: Props) {
  const [adminPassword, setAdminPassword] = useState("");
  const [authed, setAuthed] = useState(false);
  const [adminPlayers, setAdminPlayers] = useState<Player[]>([]);
  const [adminReminderLogs, setAdminReminderLogs] = useState<LeaguePayload["reminder_logs"]>([]);
  const [subTab, setSubTab] = useState<"players" | "slate" | "games">("players");
  const [busy, setBusy] = useState(false);

  // Slate builder state
  const [targetWeek, setTargetWeek] = useState<number>(
    Math.min(15, data.week.week_number + 1)
  );
  const [bookmaker, setBookmaker] = useState("draftkings");
  const [oddsList, setOddsList] = useState<OddsCandidate[]>([]);
  const [slateFilter, setSlateFilter] = useState<"ALL" | "NFL" | "NCAA">("ALL");

  // Direct Pick Editor modal state
  const [editingPlayer, setEditingPlayer] = useState<Player | null>(null);
  const [editDraft, setEditDraft] = useState<
    Record<string, { spread?: { side: "away" | "home"; bb: boolean }; ou?: "O" | "U" }>
  >({});
  const [editReason, setEditReason] = useState("");

  const headers = {
    "Content-Type": "application/json",
    "x-admin-password": adminPassword,
  };

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/admin/verify", {
        method: "POST",
        headers,
      });
      const json = await res.json();
      if (!res.ok) {
        onToast(json.error || "Invalid password");
      } else {
        setAuthed(true);
        setAdminPlayers(json.players || []);
        setAdminReminderLogs(json.reminder_logs || []);
        onToast("Commissioner mode unlocked.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleEmailSave(playerId: string, email: string) {
    const res = await fetch("/api/admin/players", {
      method: "POST",
      headers,
      body: JSON.stringify({ player_id: playerId, email }),
    });
    if (res.ok) {
      setAdminPlayers((prev) =>
        prev.map((p) => (p.id === playerId ? { ...p, email } : p))
      );
      onToast("Saved player email.");
    } else {
      const j = await res.json();
      onToast(j.error || "Failed to save email");
    }
  }

  async function handleSendReminders() {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/reminders", {
        method: "POST",
        headers,
        body: JSON.stringify({ week_number: data.week.week_number }),
      });
      const j = await res.json();
      if (!res.ok) {
        onToast(j.error || "Failed to send reminders");
      } else {
        onToast(
          j.sent?.length
            ? `Sent reminder emails to ${j.sent.length} pending player(s)!`
            : j.message || "No emails sent (check player emails)."
        );
        await onRefresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSendTestEmail() {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/reminders", {
        method: "POST",
        headers,
        body: JSON.stringify({ week_number: data.week.week_number, test_only: true }),
      });
      const j = await res.json();
      if (!res.ok) {
        onToast(j.error || "Test email failed");
      } else {
        onToast(j.message || "Test email sent! Check your inbox.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlock(player: Player) {
    const reason =
      window.prompt(
        `Reason for unlocking ${player.name}'s Week ${data.week.week_number} submission (shown in Commish Edits):`,
        "Unlocked by commissioner for re-entry"
      ) || "";
    if (!reason.trim()) return;

    const res = await fetch("/api/admin/unlock", {
      method: "POST",
      headers,
      body: JSON.stringify({
        week_number: data.week.week_number,
        player_id: player.id,
        reason: reason.trim(),
      }),
    });
    if (res.ok) {
      onToast(`Unlocked ${player.name} and logged in Commish Edits.`);
      await onRefresh();
    } else {
      const j = await res.json();
      onToast(j.error || "Unlock failed");
    }
  }

  async function openPickEditor(player: Player) {
    setBusy(true);
    try {
      const res = await fetch(
        `/api/admin/edit-picks?week=${data.week.week_number}&playerId=${encodeURIComponent(
          player.id
        )}`,
        { headers: { "x-admin-password": adminPassword } }
      );
      const j = await res.json();
      if (!res.ok) {
        onToast(j.error || "Failed to load player picks");
        return;
      }
      const draft: Record<
        string,
        { spread?: { side: "away" | "home"; bb: boolean }; ou?: "O" | "U" }
      > = {};
      for (const pk of (j.picks || []) as Pick[]) {
        if (!draft[pk.game_id]) draft[pk.game_id] = {};
        if (pk.market === "spread") {
          draft[pk.game_id].spread = {
            side: pk.selection as "away" | "home",
            bb: pk.is_best_bet,
          };
        } else {
          draft[pk.game_id].ou = pk.selection as "O" | "U";
        }
      }
      setEditDraft(draft);
      setEditReason("");
      setEditingPlayer(player);
    } finally {
      setBusy(false);
    }
  }

  async function savePickEditor() {
    if (!editingPlayer) return;
    if (!editReason.trim()) {
      onToast("Please enter a short reason for the public Commish Edits log.");
      return;
    }

    const picksPayload: Array<{
      game_id: string;
      market: "spread" | "ou";
      selection: "away" | "home" | "O" | "U";
      is_best_bet: boolean;
    }> = [];

    for (const [gameId, entry] of Object.entries(editDraft)) {
      if (entry.spread) {
        picksPayload.push({
          game_id: gameId,
          market: "spread",
          selection: entry.spread.side,
          is_best_bet: entry.spread.bb,
        });
      }
      if (entry.ou) {
        picksPayload.push({
          game_id: gameId,
          market: "ou",
          selection: entry.ou,
          is_best_bet: false,
        });
      }
    }

    setBusy(true);
    try {
      const res = await fetch("/api/admin/edit-picks", {
        method: "POST",
        headers,
        body: JSON.stringify({
          week_number: data.week.week_number,
          player_id: editingPlayer.id,
          reason: editReason.trim(),
          picks: picksPayload,
        }),
      });
      const j = await res.json();
      if (!res.ok) {
        onToast(j.error || "Failed to save edits");
      } else {
        onToast(
          j.changes
            ? `Saved ${j.changes} edit(s) for ${editingPlayer.name} — logged publicly in Commish Edits.`
            : "No changes detected."
        );
        setEditingPlayer(null);
        await onRefresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function fetchWeeklyOdds() {
    setBusy(true);
    try {
      const res = await fetch(
        `/api/admin/odds?bookmaker=${encodeURIComponent(bookmaker)}`,
        { headers: { "x-admin-password": adminPassword } }
      );
      const j = await res.json();
      if (!res.ok) {
        onToast(j.error || "Failed to fetch odds");
        return;
      }
      const list = (j.games || []).map((g: Omit<OddsCandidate, "selected">) => ({
        ...g,
        selected: g.league === "NFL", // pre-check NFL games by default
      }));
      setOddsList(list);
      onToast(`Loaded ${list.length} upcoming NFL & NCAA games from The Odds API.`);
    } finally {
      setBusy(false);
    }
  }

  function addManualGameRow() {
    const nextSun = new Date(Date.now() + 3 * 86400_000);
    nextSun.setUTCHours(18, 0, 0, 0);
    setOddsList((prev) => [
      {
        odds_id: `manual_${Date.now()}`,
        league: "NCAA",
        away_team: "Away Team",
        home_team: "Home Team",
        favorite: "home",
        spread: -3.5,
        total: 48.5,
        commence_time: nextSun.toISOString(),
        bookmaker: "Manual",
        selected: true,
      },
      ...prev,
    ]);
  }

  async function publishSlate() {
    const chosen = oddsList.filter((g) => g.selected);
    if (!chosen.length) {
      onToast("Select at least one game to publish.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/slate", {
        method: "POST",
        headers,
        body: JSON.stringify({
          week_number: targetWeek,
          publish: true,
          games: chosen,
        }),
      });
      const j = await res.json();
      if (!res.ok) {
        onToast(j.error || "Failed to publish slate");
      } else {
        onToast(`Locked lines & published ${j.count} games for Week ${targetWeek}!`);
        await onRefresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleGameOverride(game: Game, patch: Partial<Game>) {
    const res = await fetch("/api/admin/game-override", {
      method: "POST",
      headers,
      body: JSON.stringify({ game_id: game.id, ...patch }),
    });
    if (res.ok) {
      onToast(`Updated ${game.away_team} @ ${game.home_team}.`);
      await onRefresh();
    } else {
      const j = await res.json();
      onToast(j.error || "Override failed");
    }
  }

  async function handleWeekStatusChange(newStatus: "draft" | "open" | "completed") {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/week-status", {
        method: "POST",
        headers,
        body: JSON.stringify({
          week_number: data.week.week_number,
          status: newStatus,
        }),
      });
      const j = await res.json();
      if (!res.ok) {
        onToast(j.error || "Failed to update week status");
      } else {
        onToast(`Week ${data.week.week_number} marked as ${newStatus.toUpperCase()}.`);
        await onRefresh();
      }
    } finally {
      setBusy(false);
    }
  }

  if (!authed) {
    return (
      <section className="max-w-md mx-auto bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="text-base font-bold">Commissioner Login</h2>
          <p className="text-xs text-slate-400 mt-1">
            Enter your commissioner password to build weekly slates, send reminder emails, edit picks, or override game scores.
          </p>
        </div>
        <form onSubmit={handleLogin} className="space-y-3">
          <input
            type="password"
            value={adminPassword}
            onChange={(e) => setAdminPassword(e.target.value)}
            placeholder="Commissioner password"
            className="w-full text-sm bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100"
            required
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full text-sm font-semibold py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition cursor-pointer disabled:opacity-50"
          >
            {busy ? "Checking..." : "Unlock Commissioner Tools"}
          </button>
        </form>
      </section>
    );
  }

  const subMap = new Map(data.submissions.map((s) => [s.player_id, s]));
  const pendingPlayers = adminPlayers.filter((p) => !subMap.get(p.id)?.locked);

  const editPickCount = Object.values(editDraft).reduce(
    (acc, e) => acc + (e.spread ? 1 : 0) + (e.ou ? 1 : 0),
    0
  );
  const editBBCount = Object.values(editDraft).reduce(
    (acc, e) => acc + (e.spread?.bb ? 1 : 0),
    0
  );

  const visibleOdds = oddsList.filter(
    (g) => slateFilter === "ALL" || g.league === slateFilter
  );

  return (
    <section className="space-y-4">
      {/* Sub-navigation + Week Status Control */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["players", "Players, Emails & Pick Edits"],
              ["slate", "Tuesday Slate Builder (Odds API)"],
              ["games", `Week ${data.week.week_number} Score Overrides`],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              onClick={() => setSubTab(k)}
              className={`text-xs font-medium px-3 py-1.5 rounded-lg border transition cursor-pointer ${
                subTab === k
                  ? "bg-blue-600 border-blue-500 text-white"
                  : "bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-2 text-xs bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5">
          <span className="text-slate-400">Week {data.week.week_number} Status:</span>
          <select
            value={data.week.status}
            disabled={busy}
            onChange={(e) =>
              handleWeekStatusChange(e.target.value as "draft" | "open" | "completed")
            }
            className="bg-slate-950 border border-slate-700 rounded px-2 py-0.5 text-slate-100 font-semibold cursor-pointer"
          >
            <option value="draft">Draft (Hidden)</option>
            <option value="open">Open (Active)</option>
            <option value="completed">Completed (Final)</option>
          </select>
        </label>
      </div>

      {/* SUB-TAB 1: PLAYERS, EMAILS & REMINDERS */}
      {subTab === "players" && (
        <div className="space-y-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold">Gmail Pick Reminders (Week {data.week.week_number})</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Sends from your Gmail account via App Password to pending players only. Automated cron also runs Sat 10 AM &amp; Sun 11 AM ET.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleSendTestEmail}
                  disabled={busy}
                  className="text-xs px-3 py-2 rounded-lg font-medium border border-slate-700 hover:border-blue-500 text-slate-200 cursor-pointer disabled:opacity-50 transition"
                >
                  🧪 Send Test Email to Me
                </button>
                <button
                  onClick={handleSendReminders}
                  disabled={busy || pendingPlayers.length === 0}
                  className="text-xs px-3.5 py-2 rounded-lg font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:bg-slate-800 disabled:text-slate-500 cursor-pointer transition"
                >
                  ✉ Send Reminder to Pending ({pendingPlayers.length})
                </button>
              </div>
            </div>

            <div className="text-xs bg-slate-950 border border-slate-800 rounded-lg p-3">
              <span className="text-slate-400">Pending Players: </span>
              {pendingPlayers.length ? (
                pendingPlayers.map((p) => (
                  <span
                    key={p.id}
                    className="inline-block ml-1.5 mb-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30"
                  >
                    {p.name} ({p.email || "no email"})
                  </span>
                ))
              ) : (
                <span className="text-emerald-400 font-medium ml-1">All 18 players submitted! ✓</span>
              )}
            </div>

            {adminReminderLogs.length > 0 && (
              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-400">Recent Reminders Sent</div>
                <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg text-xs">
                  {adminReminderLogs.slice(0, 5).map((r) => (
                    <div key={r.id} className="px-3 py-2 flex flex-wrap justify-between gap-2">
                      <span>
                        ✉ ({r.sent_by}) Sent to <strong>{r.recipients.join(", ")}</strong>
                      </span>
                      <span className="font-mono text-slate-400">
                        {new Date(r.created_at).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800">
              <h2 className="text-sm font-bold">Player Roster, Emails &amp; Pick Overrides</h2>
              <p className="text-xs text-slate-400">
                Any pick edit or unlock is automatically recorded in the public <strong>Commish Edits</strong> tab.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2">Player</th>
                    <th className="px-3 py-2">Email</th>
                    <th className="px-3 py-2">Week {data.week.week_number}</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {adminPlayers.map((p) => {
                    const sub = subMap.get(p.id);
                    return (
                      <tr key={p.id}>
                        <td className="px-3 py-2 font-semibold whitespace-nowrap">
                          {p.name}
                          {sub?.commish_edited && (
                            <span className="ml-1.5 text-[11px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">
                              Edited
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="email"
                            defaultValue={p.email}
                            onBlur={(e) => {
                              if (e.target.value.trim() !== p.email) {
                                handleEmailSave(p.id, e.target.value.trim());
                              }
                            }}
                            className="w-full min-w-[200px] max-w-xs bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs"
                          />
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {sub?.locked ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-medium">
                              Locked
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 font-medium">
                              Pending
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap space-x-2">
                          <button
                            onClick={() => openPickEditor(p)}
                            className="px-2.5 py-1 rounded border border-blue-500 text-blue-400 hover:bg-blue-600 hover:text-white transition cursor-pointer font-medium"
                          >
                            Edit Picks
                          </button>
                          {sub?.locked && (
                            <button
                              onClick={() => handleUnlock(p)}
                              className="px-2 py-1 rounded border border-slate-700 text-slate-300 hover:border-slate-500 cursor-pointer"
                            >
                              Unlock
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: TUESDAY SLATE BUILDER */}
      {subTab === "slate" && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold">Tuesday Slate Builder</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Fetch NFL &amp; NCAA lines from The Odds API, check the games you want, tweak any line inline, and lock &amp; publish the week.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-slate-400 flex items-center gap-1.5">
                Week
                <select
                  value={targetWeek}
                  onChange={(e) => setTargetWeek(Number(e.target.value))}
                  className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-slate-100"
                >
                  {Array.from({ length: 15 }, (_, i) => i + 1).map((w) => (
                    <option key={w} value={w}>
                      Week {w}{w === 15 ? " (2 BB)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <select
                value={bookmaker}
                onChange={(e) => setBookmaker(e.target.value)}
                className="text-xs bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-slate-100"
              >
                <option value="draftkings">DraftKings</option>
                <option value="fanduel">FanDuel</option>
                <option value="betmgm">BetMGM</option>
              </select>
              <button
                onClick={fetchWeeklyOdds}
                disabled={busy}
                className="text-xs px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? "Fetching..." : "⬇ Fetch NFL & NCAA Odds"}
              </button>
              <button
                onClick={addManualGameRow}
                className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 hover:border-slate-500 cursor-pointer"
              >
                + Manual Game
              </button>
            </div>
          </div>

          {oddsList.length > 0 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <div className="flex items-center gap-1.5">
                  {(["ALL", "NFL", "NCAA"] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => setSlateFilter(f)}
                      className={`text-xs px-2.5 py-1 rounded border cursor-pointer ${
                        slateFilter === f
                          ? "bg-blue-600 border-blue-500 text-white"
                          : "border-slate-700 text-slate-400"
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                  <span className="text-xs text-slate-400 ml-2">
                    Selected: <strong className="text-white">{oddsList.filter((g) => g.selected).length}</strong> games
                  </span>
                </div>
                <button
                  onClick={publishSlate}
                  disabled={busy}
                  className="text-xs px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
                >
                  🔒 Lock Lines &amp; Publish Week {targetWeek}
                </button>
              </div>

              <div className="overflow-x-auto border border-slate-800 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="px-2 py-2">Use</th>
                      <th className="px-2 py-2">League</th>
                      <th className="px-2 py-2">Away @ Home</th>
                      <th className="px-2 py-2">Fav</th>
                      <th className="px-2 py-2">Spread</th>
                      <th className="px-2 py-2">O/U</th>
                      <th className="px-2 py-2">Kickoff</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {visibleOdds.map((g) => (
                      <tr key={g.odds_id} className={g.selected ? "bg-blue-500/5" : "opacity-65"}>
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            checked={g.selected}
                            onChange={(e) =>
                              setOddsList((prev) =>
                                prev.map((x) =>
                                  x.odds_id === g.odds_id ? { ...x, selected: e.target.checked } : x
                                )
                              )
                            }
                            className="accent-blue-500 cursor-pointer"
                          />
                        </td>
                        <td className="px-2 py-2 font-bold">{g.league}</td>
                        <td className="px-2 py-2">
                          <div className="flex items-center gap-1">
                            <input
                              value={g.away_team}
                              onChange={(e) =>
                                setOddsList((prev) =>
                                  prev.map((x) =>
                                    x.odds_id === g.odds_id ? { ...x, away_team: e.target.value } : x
                                  )
                                )
                              }
                              className="w-32 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5"
                            />
                            <span className="text-slate-500">@</span>
                            <input
                              value={g.home_team}
                              onChange={(e) =>
                                setOddsList((prev) =>
                                  prev.map((x) =>
                                    x.odds_id === g.odds_id ? { ...x, home_team: e.target.value } : x
                                  )
                                )
                              }
                              className="w-32 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5"
                            />
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <select
                            value={g.favorite}
                            onChange={(e) =>
                              setOddsList((prev) =>
                                prev.map((x) =>
                                  x.odds_id === g.odds_id
                                    ? { ...x, favorite: e.target.value as "away" | "home" }
                                    : x
                                )
                              )
                            }
                            className="bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5"
                          >
                            <option value="away">Away</option>
                            <option value="home">Home</option>
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="0.5"
                            value={g.spread}
                            onChange={(e) =>
                              setOddsList((prev) =>
                                prev.map((x) =>
                                  x.odds_id === g.odds_id
                                    ? { ...x, spread: -Math.abs(Number(e.target.value)) }
                                    : x
                                )
                              )
                            }
                            className="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 font-mono"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="0.5"
                            value={g.total}
                            onChange={(e) =>
                              setOddsList((prev) =>
                                prev.map((x) =>
                                  x.odds_id === g.odds_id
                                    ? { ...x, total: Number(e.target.value) }
                                    : x
                                )
                              )
                            }
                            className="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 font-mono"
                          />
                        </td>
                        <td className="px-2 py-2 font-mono text-slate-400 whitespace-nowrap">
                          {new Date(g.commence_time).toLocaleString([], {
                            weekday: "short",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* SUB-TAB 3: GAME SCORE OVERRIDES */}
      {subTab === "games" && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800">
            <h2 className="text-sm font-bold">Game Status &amp; Score Overrides (Week {data.week.week_number})</h2>
            <p className="text-xs text-slate-400">
              ESPN auto-sync handles live scores, or override any game manually below.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-3 py-2">Game</th>
                  <th className="px-3 py-2">Line / O-U</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Away</th>
                  <th className="px-3 py-2">Home</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {data.games.map((g) => (
                  <tr key={g.id}>
                    <td className="px-3 py-2 font-medium">
                      {g.league} · {g.away_team} @ {g.home_team}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-400">
                      {g.favorite === "away" ? g.away_team : g.home_team} {g.spread} · O/U {g.total}
                    </td>
                    <td className="px-3 py-2">
                      <select
                        defaultValue={g.status}
                        onChange={(e) =>
                          handleGameOverride(g, {
                            status: e.target.value as Game["status"],
                            clock: e.target.value === "final" ? "Final" : g.clock,
                          })
                        }
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs"
                      >
                        <option value="upcoming">Upcoming</option>
                        <option value="live">Live</option>
                        <option value="final">Final</option>
                      </select>
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        defaultValue={g.away_score}
                        onBlur={(e) =>
                          handleGameOverride(g, { away_score: Number(e.target.value || 0) })
                        }
                        className="w-16 bg-slate-950 border border-slate-700 rounded px-2 py-1 font-mono"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        defaultValue={g.home_score}
                        onBlur={(e) =>
                          handleGameOverride(g, { home_score: Number(e.target.value || 0) })
                        }
                        className="w-16 bg-slate-950 border border-slate-700 rounded px-2 py-1 font-mono"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* COMMISSIONER PICK EDITOR MODAL */}
      {editingPlayer && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold">
                  Edit Picks — {editingPlayer.name} (Week {data.week.week_number})
                </h3>
                <p className="text-xs text-slate-400">
                  Changes will be logged publicly in the <strong>Commish Edits</strong> tab.
                </p>
              </div>
              <div className="text-xs font-mono px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800">
                {editPickCount}/12 · ★ {editBBCount}/{data.week.max_best_bets}
              </div>
            </div>

            <div className="p-4 overflow-y-auto space-y-2 flex-1">
              {data.games.map((g) => {
                const entry = editDraft[g.id] || {};
                const awaySel = entry.spread?.side === "away";
                const homeSel = entry.spread?.side === "home";
                const isBB = Boolean(entry.spread?.bb);
                const overSel = entry.ou === "O";
                const underSel = entry.ou === "U";

                return (
                  <div
                    key={g.id}
                    className="p-2.5 rounded-lg border border-slate-800 bg-slate-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">
                        {g.league} · {g.away_team} @ {g.home_team}
                      </div>
                      <div className="text-slate-400">
                        {g.status.toUpperCase()} · O/U {g.total}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        onClick={() =>
                          setEditDraft((prev) => {
                            const cur = { ...(prev[g.id] || {}) };
                            if (cur.spread?.side === "away") delete cur.spread;
                            else cur.spread = { side: "away", bb: cur.spread?.bb || false };
                            return { ...prev, [g.id]: cur };
                          })
                        }
                        className={`px-2 py-1 rounded border cursor-pointer ${
                          awaySel
                            ? "bg-blue-600 border-blue-500 text-white font-semibold"
                            : "border-slate-700 text-slate-300"
                        }`}
                      >
                        {g.away_team.split(" ")[0]} {formatSpread(g, "away")}
                      </button>
                      <button
                        onClick={() =>
                          setEditDraft((prev) => {
                            const cur = { ...(prev[g.id] || {}) };
                            if (cur.spread?.side === "home") delete cur.spread;
                            else cur.spread = { side: "home", bb: cur.spread?.bb || false };
                            return { ...prev, [g.id]: cur };
                          })
                        }
                        className={`px-2 py-1 rounded border cursor-pointer ${
                          homeSel
                            ? "bg-blue-600 border-blue-500 text-white font-semibold"
                            : "border-slate-700 text-slate-300"
                        }`}
                      >
                        {g.home_team.split(" ")[0]} {formatSpread(g, "home")}
                      </button>
                      <button
                        disabled={!awaySel && !homeSel}
                        onClick={() =>
                          setEditDraft((prev) => {
                            const cur = { ...(prev[g.id] || {}) };
                            if (!cur.spread) return prev;
                            cur.spread = { ...cur.spread, bb: !cur.spread.bb };
                            return { ...prev, [g.id]: cur };
                          })
                        }
                        title="Best Bet (Spreads only)"
                        className={`px-2 py-1 rounded border ${
                          isBB
                            ? "bg-amber-500/20 border-amber-400 text-amber-300 font-bold cursor-pointer"
                            : awaySel || homeSel
                            ? "border-slate-700 text-slate-300 cursor-pointer"
                            : "border-slate-800 text-slate-600 cursor-not-allowed"
                        }`}
                      >
                        ★
                      </button>
                      <span className="text-slate-700">|</span>
                      <button
                        onClick={() =>
                          setEditDraft((prev) => {
                            const cur = { ...(prev[g.id] || {}) };
                            if (cur.ou === "O") delete cur.ou;
                            else cur.ou = "O";
                            return { ...prev, [g.id]: cur };
                          })
                        }
                        className={`px-2 py-1 rounded border cursor-pointer ${
                          overSel
                            ? "bg-blue-600 border-blue-500 text-white font-semibold"
                            : "border-slate-700 text-slate-300"
                        }`}
                      >
                        O {g.total}
                      </button>
                      <button
                        onClick={() =>
                          setEditDraft((prev) => {
                            const cur = { ...(prev[g.id] || {}) };
                            if (cur.ou === "U") delete cur.ou;
                            else cur.ou = "U";
                            return { ...prev, [g.id]: cur };
                          })
                        }
                        className={`px-2 py-1 rounded border cursor-pointer ${
                          underSel
                            ? "bg-blue-600 border-blue-500 text-white font-semibold"
                            : "border-slate-700 text-slate-300"
                        }`}
                      >
                        U {g.total}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="p-4 border-t border-slate-800 bg-slate-950/60 space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">
                  Reason for edit <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="e.g., Player texted pick before kickoff / Fixed duplicate name"
                  className="w-full text-xs bg-slate-950 border border-slate-700 rounded-lg px-3 py-2"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={() => setEditingPlayer(null)}
                  className="text-xs px-3 py-2 rounded-lg border border-slate-700 hover:border-slate-500 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={savePickEditor}
                  disabled={busy}
                  className="text-xs px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {busy ? "Saving..." : "Save & Log Edit"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
