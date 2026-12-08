import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { computeLeaderboard, isGameStarted } from "@/lib/scoring";
import type {
  AuditEntry,
  Game,
  LeaguePayload,
  Pick,
  Player,
  ReminderLog,
  SeasonRow,
  Submission,
  Week,
} from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const supabase = getSupabaseAdmin();
    const { searchParams } = new URL(req.url);
    const requestedWeek = searchParams.get("week");

    const [{ data: weeksData, error: wErr }, { data: playersData, error: pErr }] =
      await Promise.all([
        supabase.from("weeks").select("*").order("week_number", { ascending: true }),
        supabase.from("players").select("*").eq("active", true).order("name", { ascending: true }),
      ]);

    if (wErr) throw wErr;
    if (pErr) throw pErr;

    const weeks = (weeksData || []) as Week[];
    const players = (playersData || []) as Player[];

    // Default to latest open week, or latest week with games
    const defaultWeek =
      weeks.find((w) => w.status === "open")?.week_number ??
      weeks[weeks.length - 1]?.week_number ??
      13;
    const weekNumber = requestedWeek ? parseInt(requestedWeek, 10) : defaultWeek;
    const currentWeek =
      weeks.find((w) => w.week_number === weekNumber) || {
        week_number: weekNumber,
        label: `Week ${weekNumber}`,
        status: "open" as const,
        max_best_bets: weekNumber === 15 ? 2 : 1,
        weekly_pot: 54,
      };

    const [
      { data: gamesData },
      { data: subsData },
      { data: picksData },
      { data: auditData },
      { data: histData },
      { data: modernGamesData },
      { data: modernPicksData },
    ] = await Promise.all([
      supabase
        .from("games")
        .select("*")
        .eq("week_number", weekNumber)
        .order("sort_order", { ascending: true }),
      supabase.from("submissions").select("*").eq("week_number", weekNumber),
      supabase.from("picks").select("*").eq("week_number", weekNumber),
      supabase
        .from("commish_audit_log")
        .select("*")
        .eq("week_number", weekNumber)
        .order("created_at", { ascending: false }),
      supabase.from("historical_weekly_scores").select("*"),
      supabase.from("games").select("*").gte("week_number", 13),
      supabase.from("picks").select("*").gte("week_number", 13),
    ]);

    const games = (gamesData || []) as Game[];
    const submissions = (subsData || []) as Submission[];
    const allPicks = (picksData || []) as Pick[];
    const auditLog = (auditData || []) as AuditEntry[];
    const nowMs = Date.now();

    const gameMap = new Map(games.map((g) => [g.id, g]));

    // Strictly filter unstarted picks on the server so nobody can peek before kickoff
    // (even by switching the name dropdown or inspecting network requests).
    const revealedPicks: Pick[] = [];
    const hiddenPickCounts: Record<string, number> = {};

    for (const pk of allPicks) {
      const g = gameMap.get(pk.game_id);
      if (!g) continue;
      const started = isGameStarted(g, nowMs);
      if (started) {
        revealedPicks.push(pk);
      } else {
        hiddenPickCounts[g.id] = (hiddenPickCounts[g.id] || 0) + 1;
      }
    }

    let leaderboard = computeLeaderboard(players, games, allPicks, submissions, nowMs);

    // Build Season Standings (historical verified scores for Wk 1-12 + live/computed scores for Wk 13+)
    const histByPlayer = new Map<string, Record<number, number>>();
    for (const row of histData || []) {
      const pid = row.player_id as string;
      const wn = row.week_number as number;
      const pts = Number(row.points) || 0;
      if (!histByPlayer.has(pid)) histByPlayer.set(pid, {});
      histByPlayer.get(pid)![wn] = pts;
    }

    // Auto-compute weekly points for Weeks 13+ directly from games & picks
    const modernGames = (modernGamesData || []) as Game[];
    const modernPicks = (modernPicksData || []) as Pick[];
    const modernWeeks = Array.from(new Set(modernGames.map((g) => g.week_number)));
    for (const mw of modernWeeks) {
      const wg = modernGames.filter((g) => g.week_number === mw);
      const wp = modernPicks.filter((p) => p.week_number === mw);
      const wBoard = computeLeaderboard(players, wg, wp, [], nowMs);
      for (const r of wBoard) {
        if (!histByPlayer.has(r.player_id)) histByPlayer.set(r.player_id, {});
        if (histByPlayer.get(r.player_id)![mw] === undefined) {
          histByPlayer.get(r.player_id)![mw] = r.live_pts;
        }
      }
    }

    // For completed historical weeks (like Week 5 or Week 12 where the game-level
    // scoring tab wasn't present in the workbook), use the verified Season Totals
    // weekly score on the weekly leaderboard so standings & winners match 100%.
    if (currentWeek.status === "completed") {
      leaderboard = leaderboard
        .map((row) => {
          const verified = histByPlayer.get(row.player_id)?.[weekNumber];
          if (verified !== undefined) {
            return {
              ...row,
              live_pts: verified,
              final_pts: verified,
              max_pts: verified,
              remaining_picks: 0,
            };
          }
          return row;
        })
        .sort(
          (a, b) =>
            b.live_pts - a.live_pts ||
            b.final_pts - a.final_pts ||
            a.player_name.localeCompare(b.player_name)
        );
    }

    const liveByPlayer = new Map(leaderboard.map((l) => [l.player_id, l.live_pts]));
    const season: SeasonRow[] = players
      .map((pl) => {
        const weekly = { ...(histByPlayer.get(pl.id) || {}) };
        const completedTotal = Object.entries(weekly)
          .filter(([wk]) => Number(wk) !== weekNumber)
          .reduce((sum, [, pts]) => sum + pts, 0);
        const currentWkLive =
          weekly[weekNumber] !== undefined
            ? weekly[weekNumber]
            : liveByPlayer.get(pl.id) || 0;

        return {
          player_id: pl.id,
          player_name: pl.name,
          weekly_scores: weekly,
          completed_total: completedTotal,
          current_week_live: currentWkLive,
          projected_total: completedTotal + currentWkLive,
        };
      })
      .sort(
        (a, b) =>
          b.projected_total - a.projected_total ||
          a.player_name.localeCompare(b.player_name)
      );

    // Hide player email addresses from public GET response (emails only exposed in admin)
    const publicPlayers = players.map((p) => ({
      ...p,
      email: "",
    }));

    const payload: LeaguePayload = {
      week: currentWeek,
      weeks,
      players: publicPlayers,
      games,
      submissions,
      revealed_picks: revealedPicks,
      hidden_pick_counts: hiddenPickCounts,
      leaderboard,
      season,
      audit_log: auditLog,
      // Keep reminder logs (which contain email addresses) restricted to authenticated Commissioner endpoints
      reminder_logs: [],
      server_time: new Date(nowMs).toISOString(),
    };

    return NextResponse.json(payload);
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : typeof err === "object" && err !== null && "message" in err
        ? String((err as { message: unknown }).message)
        : "Failed to load league data";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
