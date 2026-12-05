import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(req: NextRequest) {
  if (!verifyAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await req.json();
    const weekNumber = Number(body.week_number);
    const playerId = String(body.player_id || "");
    const reason = String(body.reason || "Commissioner unlocked submission for re-entry").trim();

    if (!weekNumber || !playerId) {
      return NextResponse.json({ error: "Missing week_number or player_id" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data: playerData } = await supabase
      .from("players")
      .select("name")
      .eq("id", playerId)
      .single();

    await supabase
      .from("submissions")
      .update({ locked: false, commish_edited: true })
      .eq("week_number", weekNumber)
      .eq("player_id", playerId);

    await supabase.from("commish_audit_log").insert({
      week_number: weekNumber,
      player_id: playerId,
      player_name: playerData?.name || playerId,
      action: "UNLOCKED",
      reason,
      changes: [{ type: "changed", text: "Submission unlocked — player can re-submit open games" }],
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to unlock submission";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
