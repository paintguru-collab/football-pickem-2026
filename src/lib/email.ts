import nodemailer from "nodemailer";

export async function sendPickReminderEmails(opts: {
  weekNumber: number;
  recipients: Array<{ name: string; email: string }>;
}): Promise<{ sent: string[]; skipped: string[] }> {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://your-league.vercel.app";

  if (!user || !pass) {
    throw new Error("Missing GMAIL_USER or GMAIL_APP_PASSWORD environment variables.");
  }

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user, pass },
  });

  const sent: string[] = [];
  const skipped: string[] = [];

  for (const r of opts.recipients) {
    if (!r.email || !r.email.includes("@")) {
      skipped.push(r.name);
      continue;
    }

    await transporter.sendMail({
      from: `"2026 Football Pick'em" <${user}>`,
      to: r.email,
      subject: `🏈 Reminder: Week ${opts.weekNumber} Football Picks Not In Yet!`,
      text: [
        `Hey ${r.name},`,
        ``,
        `Just a friendly reminder that your Week ${opts.weekNumber} picks aren't submitted yet!`,
        `Games lock individually when they kick off, and once you submit your 12 picks they're locked in.`,
        ``,
        `Make your picks here: ${siteUrl}`,
        ``,
        `Good luck this week!`,
      ].join("\n"),
      html: `
        <div style="font-family: system-ui, -apple-system, sans-serif; max-width: 520px; line-height: 1.5; color: #111;">
          <h2 style="margin: 0 0 12px;">🏈 Week ${opts.weekNumber} Pick'em Reminder</h2>
          <p>Hey <strong>${r.name}</strong>,</p>
          <p>Your <strong>Week ${opts.weekNumber}</strong> picks aren't in yet! Remember that each game locks at kickoff, and once you submit your 12 picks they are locked for the week.</p>
          <p style="margin: 20px 0;">
            <a href="${siteUrl}" style="display: inline-block; background: #2563eb; color: #fff; text-decoration: none; font-weight: 600; padding: 10px 18px; border-radius: 8px;">Submit Week ${opts.weekNumber} Picks →</a>
          </p>
          <p style="color: #666; font-size: 13px;">Good luck this week!</p>
        </div>
      `,
    });

    sent.push(`${r.name} (${r.email})`);
  }

  return { sent, skipped };
}
