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
    const status = String(body.status || "");

    if (!weekNumber || !["draft", "open", "completed"].includes(status)) {
      return NextResponse.json(
        { error: "Provide valid week_number and status ('draft' | 'open' | 'completed')." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from("weeks")
      .update({ status })
      .eq("week_number", weekNumber);

    if (error) throw error;
    return NextResponse.json({ ok: true, week_number: weekNumber, status });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update week status";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
