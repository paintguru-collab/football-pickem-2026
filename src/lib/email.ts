import nodemailer from "nodemailer";

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function sendPickReminderEmails(opts: {
  weekNumber: number;
  recipients: Array<{ name: string; email: string }>;
}): Promise<{ sent: string[]; skipped: string[] }> {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  const fromEmail = process.env.GMAIL_FROM || user;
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
      from: `"2026 Football Pick'em" <${fromEmail}>`,
      replyTo: fromEmail,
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
          <p>Hey <strong>${escHtml(r.name)}</strong>,</p>
          <p>Your <strong>Week ${opts.weekNumber}</strong> picks aren't in yet! Remember that each game locks at kickoff, and once you submit your 12 picks they are locked for the week.</p>
          <p style="margin: 20px 0;">
            <a href="${escHtml(siteUrl)}" style="display: inline-block; background: #2563eb; color: #fff; text-decoration: none; font-weight: 600; padding: 10px 18px; border-radius: 8px;">Submit Week ${opts.weekNumber} Picks →</a>
          </p>
          <p style="color: #666; font-size: 13px;">Good luck this week!</p>
        </div>
      `,
    });

    sent.push(`${r.name} (${r.email})`);
  }

  return { sent, skipped };
}

export interface ConfirmationPickItem {
  league: string;
  matchup: string;
  pickLabel: string;
  isBestBet: boolean;
  kickoff: string;
}

export async function sendPickConfirmationEmail(opts: {
  weekNumber: number;
  playerName: string;
  playerEmail: string;
  picks: ConfirmationPickItem[];
}): Promise<boolean> {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  const fromEmail = process.env.GMAIL_FROM || user;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://football-pickem-2026.vercel.app";

  if (!user || !pass) return false;
  const email = opts.playerEmail.trim();
  if (!email || !email.includes("@") || email.toLowerCase().endsWith("@example.com")) {
    return false;
  }

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user, pass },
  });

  const textLines = opts.picks.map(
    (p, i) =>
      `${i + 1}. ${p.isBestBet ? "★ BEST BET: " : ""}${p.pickLabel} (${p.league} · ${p.matchup})`
  );

  const htmlRows = opts.picks
    .map(
      (p, i) => `
      <tr style="border-bottom: 1px solid #e5e7eb;">
        <td style="padding: 8px 10px; color: #6b7280; font-family: monospace;">${i + 1}</td>
        <td style="padding: 8px 10px; font-weight: 600;">
          ${p.isBestBet ? '<span style="color: #d97706;">★ BB </span>' : ""}${escHtml(p.pickLabel)}
        </td>
        <td style="padding: 8px 10px; color: #4b5563; font-size: 13px;">${escHtml(p.league)} · ${escHtml(p.matchup)}</td>
      </tr>`
    )
    .join("");

  await transporter.sendMail({
    from: `"2026 Football Pick'em" <${fromEmail}>`,
    replyTo: fromEmail,
    to: email,
    subject: `🏈 Week ${opts.weekNumber} Picks Confirmed (${opts.playerName})`,
    text: [
      `Hey ${opts.playerName},`,
      ``,
      `Your ${opts.picks.length} picks for Week ${opts.weekNumber} are locked in!`,
      ``,
      ...textLines,
      ``,
      `Picks stay hidden from everyone else until each game kicks off.`,
      `Follow live scoring here: ${siteUrl}`,
      ``,
      `If you didn't submit these picks, reply to this email right away so the commissioner can fix it!`,
    ].join("\n"),
    html: `
      <div style="font-family: system-ui, -apple-system, sans-serif; max-width: 560px; line-height: 1.5; color: #111;">
        <h2 style="margin: 0 0 8px;">🏈 Week ${opts.weekNumber} Picks Locked In</h2>
        <p style="margin: 0 0 16px;">Hey <strong>${escHtml(opts.playerName)}</strong>, here's a copy of your ${opts.picks.length} submitted picks for Week ${opts.weekNumber}:</p>
        <table style="width: 100%; border-collapse: collapse; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden; font-size: 14px;">
          <thead>
            <tr style="background: #f3f4f6; text-align: left; font-size: 12px; color: #4b5563;">
              <th style="padding: 8px 10px;">#</th>
              <th style="padding: 8px 10px;">Your Pick</th>
              <th style="padding: 8px 10px;">Game</th>
            </tr>
          </thead>
          <tbody>${htmlRows}</tbody>
        </table>
        <p style="margin: 18px 0;">
          <a href="${escHtml(siteUrl)}" style="display: inline-block; background: #2563eb; color: #fff; text-decoration: none; font-weight: 600; padding: 10px 18px; border-radius: 8px;">Open Live Board →</a>
        </p>
        <p style="color: #6b7280; font-size: 12px;">
          Your picks stay hidden from the rest of the league until each game kicks off. Didn't submit these? Just reply to this email so the commissioner can reset them.
        </p>
      </div>
    `,
  });

  return true;
}
