import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { fetchLiveScoreUpdates } from "@/lib/espn";
import type { Game } from "@/lib/types";

export const dynamic = "force-dynamic";

const lastSyncByWeek = new Map<number, number>();
const COOLDOWN_MS = 45_000;
const FORCE_COOLDOWN_MS = 10_000;

async function runSync(weekParam?: string | null, force = false) {
  const supabase = getSupabaseAdmin();

  let weekNumber = weekParam ? parseInt(weekParam, 10) : 0;
  if (!weekNumber) {
    const { data: openWeek } = await supabase
      .from("weeks")
      .select("week_number")
      .eq("status", "open")
      .order("week_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    weekNumber = openWeek?.week_number || 13;
  }

  const now = Date.now();
  const last = lastSyncByWeek.get(weekNumber) || 0;
  const minGap = force ? FORCE_COOLDOWN_MS : COOLDOWN_MS;
  if (now - last < minGap) {
    return { weekNumber, updated: 0, cached: true };
  }
  lastSyncByWeek.set(weekNumber, now);

  const { data: gamesData, error } = await supabase
    .from("games")
    .select("*")
    .eq("week_number", weekNumber);

  if (error) throw error;
  const games = (gamesData || []) as Game[];
  if (!games.length) {
    return { weekNumber, updated: 0 };
  }

  const updates = await fetchLiveScoreUpdates(games);
  for (const u of updates) {
    const patch: Record<string, unknown> = {
      status: u.status,
      away_score: u.away_score,
      home_score: u.home_score,
      clock: u.clock,
      espn_event_id: u.espn_event_id,
    };
    if (u.commence_time) patch.commence_time = u.commence_time;
    await supabase.from("games").update(patch).eq("id", u.id);
  }

  return { weekNumber, updated: updates.length };
}

export async function POST(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const force = searchParams.get("force") === "1";
    const result = await runSync(searchParams.get("week"), force);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Score sync failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  return POST(req);
}
