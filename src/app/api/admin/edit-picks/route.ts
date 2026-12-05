import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { formatSpread } from "@/lib/scoring";
import type { AuditChange, Game, Pick } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!verifyAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { searchParams } = new URL(req.url);
  const weekNumber = Number(searchParams.get("week"));
  const playerId = searchParams.get("playerId") || "";
  if (!weekNumber || !playerId) {
    return NextResponse.json({ error: "Missing week or playerId" }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("picks")
    .select("*")
    .eq("week_number", weekNumber)
    .eq("player_id", playerId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ picks: data || [] });
}

interface EditPickInput {
  game_id: string;
  market: "spread" | "ou";
  selection: "away" | "home" | "O" | "U";
  is_best_bet?: boolean;
}

export async function POST(req: NextRequest) {
  if (!verifyAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const weekNumber = Number(body.week_number);
    const playerId = String(body.player_id || "");
    const reason = String(body.reason || "").trim();
    const newPicks = (body.picks || []) as EditPickInput[];

    if (!weekNumber || !playerId || !reason) {
      return NextResponse.json(
        { error: "week_number, player_id, and reason are required." },
        { status: 400 }
      );
    }

    for (const pk of newPicks) {
      if (pk.market === "ou" && pk.is_best_bet) {
        return NextResponse.json(
          { error: "Best Bet cannot be placed on Over/Under picks." },
          { status: 400 }
        );
      }
    }

    const supabase = getSupabaseAdmin();

    const [{ data: playerData }, { data: gamesData }, { data: oldPicksData }] =
      await Promise.all([
        supabase.from("players").select("*").eq("id", playerId).single(),
        supabase.from("games").select("*").eq("week_number", weekNumber),
        supabase
          .from("picks")
          .select("*")
          .eq("week_number", weekNumber)
          .eq("player_id", playerId),
      ]);

    const playerName = playerData?.name || playerId;
    const games = (gamesData || []) as Game[];
    const oldPicks = (oldPicksData || []) as Pick[];
    const gameMap = new Map(games.map((g) => [g.id, g]));

    const describe = (pk: { game_id: string; market: string; selection: string; is_best_bet?: boolean }) => {
      const g = gameMap.get(pk.game_id);
      if (!g) return `${pk.game_id} ${pk.selection}`;
      if (pk.market === "spread") {
        const team = pk.selection === "away" ? g.away_team : g.home_team;
        const sp = formatSpread(g, pk.selection as "away" | "home");
        return `${team} ${sp}${pk.is_best_bet ? " ★" : ""}`;
      }
      return `${pk.selection === "O" ? "Over" : "Under"} ${g.total} (${g.away_team} @ ${g.home_team})`;
    };

    const oldMap = new Map(oldPicks.map((p) => [`${p.game_id}:${p.market}`, p]));
    const newMap = new Map(newPicks.map((p) => [`${p.game_id}:${p.market}`, p]));
    const allKeys = new Set([...oldMap.keys(), ...newMap.keys()]);
    const changes: AuditChange[] = [];

    for (const key of allKeys) {
      const o = oldMap.get(key);
      const n = newMap.get(key);
      if (!o && n) {
        changes.push({ type: "added", text: `+ Added ${describe(n)}` });
      } else if (o && !n) {
        changes.push({ type: "removed", text: `- Removed ${describe(o)}` });
      } else if (o && n && (o.selection !== n.selection || Boolean(o.is_best_bet) !== Boolean(n.is_best_bet))) {
        changes.push({ type: "changed", text: `~ ${describe(o)} → ${describe(n)}` });
      }
    }

    if (!changes.length) {
      return NextResponse.json({ ok: true, changes: 0 });
    }

    // Replace player's picks for this week
    await supabase
      .from("picks")
      .delete()
      .eq("week_number", weekNumber)
      .eq("player_id", playerId);

    if (newPicks.length) {
      const rows = newPicks.map((pk) => ({
        week_number: weekNumber,
        game_id: pk.game_id,
        player_id: playerId,
        market: pk.market,
        selection: pk.selection,
        is_best_bet: Boolean(pk.is_best_bet),
      }));
      const { error: insErr } = await supabase.from("picks").insert(rows);
      if (insErr) throw insErr;
    }

    await supabase.from("submissions").upsert(
      {
        week_number: weekNumber,
        player_id: playerId,
        submitted_at: new Date().toISOString(),
        locked: true,
        commish_edited: true,
      },
      { onConflict: "week_number,player_id" }
    );

    await supabase.from("commish_audit_log").insert({
      week_number: weekNumber,
      player_id: playerId,
      player_name: playerName,
      action: "PICKS_EDITED",
      reason,
      changes,
    });

    return NextResponse.json({ ok: true, changes: changes.length });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to save commissioner edit";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
