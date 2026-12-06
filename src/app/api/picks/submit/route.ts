import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { formatSpread, isGameStarted } from "@/lib/scoring";
import { sendPickConfirmationEmail } from "@/lib/email";
import type { Game, Player, Week } from "@/lib/types";

interface IncomingPick {
  game_id: string;
  market: "spread" | "ou";
  selection: "away" | "home" | "O" | "U";
  is_best_bet?: boolean;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const weekNumber = Number(body.week_number);
    const playerId = String(body.player_id || "").trim();
    const picks = (body.picks || []) as IncomingPick[];

    if (!weekNumber || !playerId) {
      return NextResponse.json({ error: "Missing week_number or player_id" }, { status: 400 });
    }
    if (!Array.isArray(picks) || picks.length !== 12) {
      return NextResponse.json(
        { error: `You must submit exactly 12 picks (received ${picks.length}).` },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();

    const [{ data: weekData }, { data: existingSub }, { data: gamesData }, { data: playerData }] =
      await Promise.all([
        supabase.from("weeks").select("*").eq("week_number", weekNumber).single(),
        supabase
          .from("submissions")
          .select("*")
          .eq("week_number", weekNumber)
          .eq("player_id", playerId)
          .maybeSingle(),
        supabase.from("games").select("*").eq("week_number", weekNumber),
        supabase.from("players").select("*").eq("id", playerId).maybeSingle(),
      ]);

    const week = weekData as Week | null;
    const player = playerData as Player | null;
    if (!week || week.status !== "open") {
      return NextResponse.json(
        { error: `Week ${weekNumber} is not currently open for picks.` },
        { status: 400 }
      );
    }
    if (existingSub?.locked) {
      return NextResponse.json(
        { error: "Your picks for this week are already submitted and locked. Ask the commissioner if you need a change." },
        { status: 409 }
      );
    }

    const games = (gamesData || []) as Game[];
    const gameMap = new Map(games.map((g) => [g.id, g]));
    const nowMs = Date.now();

    const seenKeys = new Set<string>();
    let bestBetCount = 0;

    for (const pk of picks) {
      const g = gameMap.get(pk.game_id);
      if (!g) {
        return NextResponse.json({ error: `Invalid game_id: ${pk.game_id}` }, { status: 400 });
      }
      if (isGameStarted(g, nowMs)) {
        return NextResponse.json(
          { error: `${g.away_team} @ ${g.home_team} has already kicked off and is locked.` },
          { status: 400 }
        );
      }
      if (pk.market !== "spread" && pk.market !== "ou") {
        return NextResponse.json({ error: "Invalid market" }, { status: 400 });
      }
      if (pk.market === "spread" && pk.selection !== "away" && pk.selection !== "home") {
        return NextResponse.json({ error: "Invalid spread selection" }, { status: 400 });
      }
      if (pk.market === "ou" && pk.selection !== "O" && pk.selection !== "U") {
        return NextResponse.json({ error: "Invalid O/U selection" }, { status: 400 });
      }
      if (pk.market === "ou" && pk.is_best_bet) {
        return NextResponse.json(
          { error: "Best Bet is only allowed on spread picks, not Over/Under." },
          { status: 400 }
        );
      }

      const key = `${pk.game_id}:${pk.market}`;
      if (seenKeys.has(key)) {
        return NextResponse.json(
          { error: `Duplicate pick on ${g.away_team} @ ${g.home_team} (${pk.market}).` },
          { status: 400 }
        );
      }
      seenKeys.add(key);
      if (pk.is_best_bet) bestBetCount++;
    }

    if (bestBetCount > week.max_best_bets) {
      return NextResponse.json(
        { error: `Maximum ${week.max_best_bets} Best Bet(s) allowed for Week ${weekNumber}.` },
        { status: 400 }
      );
    }

    // Clear any leftover unlocked picks for this player/week, then insert fresh picks & lock
    await supabase
      .from("picks")
      .delete()
      .eq("week_number", weekNumber)
      .eq("player_id", playerId);

    const rows = picks.map((pk) => ({
      week_number: weekNumber,
      game_id: pk.game_id,
      player_id: playerId,
      market: pk.market,
      selection: pk.selection,
      is_best_bet: Boolean(pk.is_best_bet),
    }));

    const { error: insErr } = await supabase.from("picks").insert(rows);
    if (insErr) throw insErr;

    const { error: subErr } = await supabase.from("submissions").upsert(
      {
        week_number: weekNumber,
        player_id: playerId,
        submitted_at: new Date().toISOString(),
        locked: true,
      },
      { onConflict: "week_number,player_id" }
    );
    if (subErr) throw subErr;

    // Send confirmation receipt email (best-effort — never fails the pick submission)
    let emailed = false;
    if (player?.email) {
      try {
        const emailPicks = picks
          .map((pk) => {
            const g = gameMap.get(pk.game_id)!;
            const pickLabel =
              pk.market === "spread"
                ? `${pk.selection === "away" ? g.away_team : g.home_team} ${formatSpread(
                    g,
                    pk.selection as "away" | "home"
                  )}`
                : `${pk.selection === "O" ? "Over" : "Under"} ${g.total}`;
            return {
              league: g.league,
              matchup: `${g.away_team} @ ${g.home_team}`,
              pickLabel,
              isBestBet: Boolean(pk.is_best_bet),
              kickoff: g.commence_time,
              sortOrder: g.sort_order,
            };
          })
          .sort((a, b) => a.sortOrder - b.sortOrder);

        emailed = await sendPickConfirmationEmail({
          weekNumber,
          playerName: player.name,
          playerEmail: player.email,
          picks: emailPicks,
        });
      } catch (emailErr) {
        console.error("Failed to send pick confirmation email:", emailErr);
      }
    }

    return NextResponse.json({ ok: true, count: rows.length, emailed });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to submit picks";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
