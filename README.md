# 2026 Football Pick'em League

Web app for your NFL & NCAA football pick'em league (against the spread + Over/Under), built with **Next.js 15**, **Tailwind CSS**, **Supabase**, **ESPN Live Scoreboards**, **The Odds API**, and **Gmail SMTP** reminders.

## League Rules Built In
- **12 picks per week** (any mix of NFL & NCAA spreads and O/Us; cannot pick both sides of the same game).
- **Best Bet (★):** Optional, **spreads only** (not allowed on O/U). Max **1** Best Bet for Weeks 1–14, up to **2** on Week 15.
- **Scoring:** Regular pick `+2` win / `+1` push / `0` loss. Best Bet `+3` win / `-1` loss or push.
- **Per-Game Kickoff Lock & Automatic Reveal:** Games lock individually at kickoff (`commence_time`). Late submitters can still pick unstarted games. Once a player submits, their picks are locked. Picks remain hidden server-side until each game kicks off, then automatically reveal on the Live Board.
- **Commissioner Transparency (`Commish Edits` tab):** Any direct pick edit or unlock requires a reason, logs the exact before/after diff publicly, and flags the player with a `Commish Edited` badge.
- **Gmail Pick Reminders:** Store each player's email in the Commissioner tab to send one-click or automated Saturday/Sunday reminders to pending players only.
- **Tuesday Slate Builder:** Pulls upcoming NFL & NCAA spreads/totals from The Odds API, lets you check which games to include, tweak any line inline, and lock lines for the week.

---

## 5-Minute Free Deployment Guide (Supabase + Vercel)

### 1. Create Free Supabase Database
1. Go to [supabase.com](https://supabase.com) and create a new free project.
2. Open **SQL Editor** → paste and run [`supabase/schema.sql`](supabase/schema.sql).
3. Open a new SQL Editor tab → paste and run [`supabase/seed_weeks_1_to_13.sql`](supabase/seed_weeks_1_to_13.sql).
   - This pre-loads all **18 players**, **382 games** (Weeks 1–13), **2,808 picks**, and your verified **Season Totals** through Week 12 from `2026 Football Totals Macro.xlsm`.
4. Go to **Project Settings → API** and copy:
   - `Project URL` → `NEXT_PUBLIC_SUPABASE_URL`
   - `service_role` key (secret) → `SUPABASE_SERVICE_ROLE_KEY`

### 2. Get Free Odds API Key & Gmail App Password
- **The Odds API (Tuesday Slate Builder):** Sign up free at [the-odds-api.com](https://the-odds-api.com) (500 requests/mo free) → copy your `ODDS_API_KEY`.
- **Gmail Reminders:** In your Google Account → **Security → 2-Step Verification → App passwords**, create an App Password named `Pickem League` → copy the 16-character password into `GMAIL_APP_PASSWORD` (and your Gmail address into `GMAIL_USER`).

### 3. Deploy Free on Vercel
1. Go to [vercel.com/new](https://vercel.com/new) and import `paintguru-collab/football-pickem-2026`.
2. Add these **Environment Variables** in Vercel:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `ADMIN_PASSWORD` *(any password you want for the Commissioner tab)*
   - `ODDS_API_KEY`
   - `GMAIL_USER`
   - `GMAIL_APP_PASSWORD`
   - `NEXT_PUBLIC_SITE_URL` *(e.g. `https://football-pickem-2026.vercel.app`)*
   - `CRON_SECRET` *(any random string for Vercel's automated Sat/Sun reminder cron)*
3. Click **Deploy**!

### 4. Weekly Tuesday Routine (Rolling Out Week 14+)
1. Open the **Commissioner** tab and sign in with your `ADMIN_PASSWORD`.
2. Fill in everyone's real email addresses under **Players, Emails & Pick Edits** (one-time setup).
3. Go to **Tuesday Slate Builder** → select **Week 14** → click **Fetch NFL & NCAA Odds** → check the ~24–30 games you want → click **Lock Lines & Publish Week 14**.
4. Share the website link with the league!
