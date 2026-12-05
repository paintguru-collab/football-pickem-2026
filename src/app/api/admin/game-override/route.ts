import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(req: NextRequest) {
  if (!verifyAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const gameId = String(body.game_id || "");
    if (!gameId) {
      return NextResponse.json({ error: "Missing game_id" }, { status: 400 });
    }

    const patch: Record<string, unknown> = {};
    if (body.status) patch.status = body.status;
    if (body.away_score !== undefined) patch.away_score = Number(body.away_score);
    if (body.home_score !== undefined) patch.home_score = Number(body.home_score);
    if (body.clock !== undefined) patch.clock = String(body.clock);
    if (body.manual_spread_result !== undefined) {
      patch.manual_spread_result = body.manual_spread_result || null;
    }
    if (body.manual_ou_result !== undefined) {
      patch.manual_ou_result = body.manual_ou_result || null;
    }

    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("games").update(patch).eq("id", gameId);
    if (error) throw error;

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update game";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
