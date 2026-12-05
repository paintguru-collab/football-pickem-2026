import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";

interface SlateGameInput {
  league: "NFL" | "NCAA";
  away_team: string;
  home_team: string;
  favorite: "away" | "home";
  spread: number;
  total: number;
  commence_time: string;
}

export async function POST(req: NextRequest) {
  if (!verifyAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const weekNumber = Number(body.week_number);
    const games = (body.games || []) as SlateGameInput[];
    const publish = body.publish !== false;

    if (!weekNumber || !Array.isArray(games) || !games.length) {
      return NextResponse.json(
        { error: "Provide week_number and at least one game." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();

    // Ensure week exists
    await supabase.from("weeks").upsert(
      {
        week_number: weekNumber,
        label: `Week ${weekNumber}`,
        status: publish ? "open" : "draft",
        max_best_bets: weekNumber === 15 ? 2 : 1,
        weekly_pot: 54,
      },
      { onConflict: "week_number" }
    );

    // Replace draft games for that week (only safe if no picks submitted yet, or append new ones)
    const { count: existingPickCount } = await supabase
      .from("picks")
      .select("*", { count: "exact", head: true })
      .eq("week_number", weekNumber);

    if ((existingPickCount || 0) === 0) {
      await supabase.from("games").delete().eq("week_number", weekNumber);
    }

    const rows = games.map((g, idx) => ({
      id: `w${String(weekNumber).padStart(2, "0")}_g${String(idx + 1).padStart(2, "0")}_${Date.now().toString(36).slice(-3)}`,
      week_number: weekNumber,
      league: g.league,
      away_team: g.away_team.trim(),
      home_team: g.home_team.trim(),
      favorite: g.favorite,
      spread: -Math.abs(Number(g.spread)),
      total: Number(g.total),
      commence_time: g.commence_time,
      status: "upcoming",
      sort_order: idx + 1,
    }));

    const { error } = await supabase.from("games").insert(rows);
    if (error) throw error;

    return NextResponse.json({ ok: true, count: rows.length, week_number: weekNumber });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to publish slate";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
