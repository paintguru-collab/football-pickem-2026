import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(req: NextRequest) {
  if (!verifyAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const playerId = String(body.player_id || "").trim();
    const email = String(body.email || "").trim();

    if (!playerId) {
      return NextResponse.json({ error: "Missing player_id" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from("players")
      .update({ email })
      .eq("id", playerId);

    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update player email";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
