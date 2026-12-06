import type { Game, GameStatus } from "./types";

interface EspnEvent {
  id: string;
  date: string;
  status?: {
    type?: { state?: string; shortDetail?: string; completed?: boolean };
  };
  competitions?: Array<{
    competitors?: Array<{
      homeAway: "home" | "away";
      score?: string;
      team?: { displayName?: string; shortDisplayName?: string; name?: string; location?: string };
    }>;
  }>;
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\b(the|state|university|st)\b/g, (m) => (m === "st" ? "state" : m))
    .replace(/\s+/g, " ")
    .trim();
}

function teamMatches(ourName: string, compTeam?: { displayName?: string; shortDisplayName?: string; name?: string; location?: string }): boolean {
  if (!compTeam) return false;
  const target = norm(ourName);
  const candidates = [
    compTeam.displayName,
    compTeam.shortDisplayName,
    compTeam.name,
    compTeam.location,
  ]
    .filter(Boolean)
    .map((c) => norm(c!));

  if (candidates.some((c) => c === target || c.includes(target) || target.includes(c))) {
    return true;
  }
  // Common NFL nicknames
  if (target === "bucs" && candidates.some((c) => c.includes("buccaneers"))) return true;
  if (target === "niners" && candidates.some((c) => c.includes("49ers"))) return true;
  return false;
}

async function fetchEspnBoard(url: string): Promise<EspnEvent[]> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.events || []) as EspnEvent[];
}

export interface ScoreUpdate {
  id: string;
  status: GameStatus;
  away_score: number;
  home_score: number;
  clock: string;
  espn_event_id: string;
  commence_time?: string;
}

export async function fetchLiveScoreUpdates(games: Game[]): Promise<ScoreUpdate[]> {
  const hasNFL = games.some((g) => g.league === "NFL");
  const hasNCAA = games.some((g) => g.league === "NCAA");

  const [nflEvents, ncaaEvents] = await Promise.all([
    hasNFL
      ? fetchEspnBoard("https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard")
      : Promise.resolve([]),
    hasNCAA
      ? fetchEspnBoard(
          "https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?groups=80&limit=100"
        )
      : Promise.resolve([]),
  ]);

  const updates: ScoreUpdate[] = [];

  for (const g of games) {
    const pool = g.league === "NFL" ? nflEvents : ncaaEvents;
    const match = pool.find((ev) => {
      if (g.espn_event_id && ev.id === g.espn_event_id) return true;
      const comp = ev.competitions?.[0];
      const away = comp?.competitors?.find((c) => c.homeAway === "away");
      const home = comp?.competitors?.find((c) => c.homeAway === "home");
      return teamMatches(g.away_team, away?.team) && teamMatches(g.home_team, home?.team);
    });

    if (!match) continue;
    const comp = match.competitions?.[0];
    const away = comp?.competitors?.find((c) => c.homeAway === "away");
    const home = comp?.competitors?.find((c) => c.homeAway === "home");
    const state = match.status?.type?.state; // "pre" | "in" | "post"
    const status: GameStatus =
      state === "post" || match.status?.type?.completed
        ? "final"
        : state === "in"
        ? "live"
        : "upcoming";

    updates.push({
      id: g.id,
      status,
      away_score: parseInt(away?.score || "0", 10) || 0,
      home_score: parseInt(home?.score || "0", 10) || 0,
      clock: match.status?.type?.shortDetail || (status === "final" ? "Final" : ""),
      espn_event_id: match.id,
      commence_time: match.date || undefined,
    });
  }

  return updates;
}
