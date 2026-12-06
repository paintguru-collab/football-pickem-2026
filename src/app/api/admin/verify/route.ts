import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function POST(req: NextRequest) {
  if (!verifyAdmin(req)) {
    return NextResponse.json({ error: "Invalid commissioner password" }, { status: 401 });
  }
  try {
    const supabase = getSupabaseAdmin();
    const [{ data: players }, { data: reminderLogs }] = await Promise.all([
      supabase.from("players").select("*").order("name", { ascending: true }),
      supabase
        .from("reminder_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(10),
    ]);
    return NextResponse.json({
      ok: true,
      players: players || [],
      reminder_logs: reminderLogs || [],
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load admin data";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
