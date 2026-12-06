import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { sendPickReminderEmails } from "@/lib/email";

export async function POST(req: NextRequest) {
  if (!verifyAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const weekNumber = Number(body.week_number) || 13;

    if (body.test_only) {
      const target = process.env.GMAIL_FROM || process.env.GMAIL_USER || "";
      if (!target) {
        return NextResponse.json(
          { error: "GMAIL_USER is not configured in Vercel environment variables." },
          { status: 400 }
        );
      }
      const result = await sendPickReminderEmails({
        weekNumber,
        recipients: [{ name: "Commissioner (Test)", email: target }],
      });
      return NextResponse.json({
        ok: true,
        ...result,
        message: `Test email sent from ${target} to ${target}!`,
      });
    }

    if (!weekNumber) {
      return NextResponse.json({ error: "Missing week_number" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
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
      return NextResponse.json({ ok: true, sent: [], skipped: [], message: "Everyone has already submitted!" });
    }

    const result = await sendPickReminderEmails({
      weekNumber,
      recipients: pending.map((p) => ({ name: p.name as string, email: (p.email as string) || "" })),
    });

    if (result.sent.length) {
      await supabase.from("reminder_logs").insert({
        week_number: weekNumber,
        recipients: result.sent,
        sent_by: "manual",
      });
    }

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to send reminders";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
