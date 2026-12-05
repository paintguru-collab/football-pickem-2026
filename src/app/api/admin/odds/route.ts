import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/auth";

export const dynamic = "force-dynamic";

interface OddsEvent {
  id: string;
  commence_time: string;
  home_team: string;
  away_team: string;
  bookmakers?: Array<{
    key: string;
    title: string;
    markets?: Array<{
      key: string;
      outcomes?: Array<{ name: string; point?: number }>;
    }>;
  }>;
}

async function fetchSportOdds(sportKey: string, league: "NFL" | "NCAA", apiKey: string, bookmaker: string) {
  const url = `https://api.the-odds-api.com/v4/sports/${sportKey}/odds/?apiKey=${encodeURIComponent(
    apiKey
  )}&regions=us&markets=spreads,totals&oddsFormat=american`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) return [];
  const events = (await res.json()) as OddsEvent[];

  return events.map((ev) => {
    const books = ev.bookmakers || [];
    const chosen =
      books.find((b) => b.key === bookmaker) ||
      books.find((b) => b.key === "draftkings") ||
      books.find((b) => b.key === "fanduel") ||
      books[0];

    const spMarket = chosen?.markets?.find((m) => m.key === "spreads");
    const totMarket = chosen?.markets?.find((m) => m.key === "totals");

    let favorite: "away" | "home" = "home";
    let spread = -3.0;
    if (spMarket?.outcomes?.length) {
      const favOut = spMarket.outcomes.find((o) => (o.point ?? 0) < 0) || spMarket.outcomes[0];
      if (favOut) {
        favorite = favOut.name === ev.away_team ? "away" : "home";
        spread = -Math.abs(Number(favOut.point ?? 3));
      }
    }

    const total = Number(totMarket?.outcomes?.[0]?.point ?? 45.5);

    return {
      odds_id: ev.id,
      league,
      away_team: ev.away_team,
      home_team: ev.home_team,
      favorite,
      spread,
      total,
      commence_time: ev.commence_time,
      bookmaker: chosen?.title || "Consensus",
    };
  });
}

export async function GET(req: NextRequest) {
  if (!verifyAdmin(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const apiKey = process.env.ODDS_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "ODDS_API_KEY is not configured in Vercel environment variables." },
      { status: 400 }
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const bookmaker = searchParams.get("bookmaker") || "draftkings";

    const [nfl, ncaa] = await Promise.all([
      fetchSportOdds("americanfootball_nfl", "NFL", apiKey, bookmaker),
      fetchSportOdds("americanfootball_ncaaf", "NCAA", apiKey, bookmaker),
    ]);

    const combined = [...nfl, ...ncaa].sort(
      (a, b) => Date.parse(a.commence_time) - Date.parse(b.commence_time)
    );

    return NextResponse.json({ games: combined });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to fetch odds";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
