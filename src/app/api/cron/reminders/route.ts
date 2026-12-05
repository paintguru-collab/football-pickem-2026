import { NextRequest, NextResponse } from "next/server";
import { verifyCronOrAdmin } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { sendPickReminderEmails } from "@/lib/email";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!verifyCronOrAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: openWeek } = await supabase
      .from("weeks")
      .select("week_number")
      .eq("status", "open")
      .order("week_number", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!openWeek) {
      return NextResponse.json({ ok: true, message: "No open week to remind." });
    }

    const weekNumber = openWeek.week_number as number;
    const [{ data: players }, { data: subs }] = await Promise.all([
      supabase.from("players").select("*").eq("active", true),
      supabase
        .from("submissions")
        .select("player_id, locked")
        .eq("week_number", weekNumber),
    ]);

    const submittedIds = new Set(
      (subs || []).filter((s) => s.locked).map((s) => s.player_id as string)
    );
    const pending = (players || []).filter((p) => !submittedIds.has(p.id as string));

    if (!pending.length) {
      return NextResponse.json({ ok: true, sent: [], message: "All players submitted." });
    }

    const result = await sendPickReminderEmails({
      weekNumber,
      recipients: pending.map((p) => ({ name: p.name as string, email: (p.email as string) || "" })),
    });

    if (result.sent.length) {
      await supabase.from("reminder_logs").insert({
        week_number: weekNumber,
        recipients: result.sent,
        sent_by: "cron",
      });
    }

    return NextResponse.json({ ok: true, weekNumber, ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Cron reminder failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
