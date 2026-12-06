import type {
  Game,
  LeaderboardRow,
  OUSide,
  Pick,
  PickOutcome,
  Player,
  SpreadSide,
  Submission,
} from "./types";

export function formatSpread(
  game: { favorite: SpreadSide; spread: number },
  side: SpreadSide
): string {
  const abs = Math.abs(Number(game.spread));
  return game.favorite === side ? `-${abs}` : `+${abs}`;
}

/** A game is locked & revealed once its kickoff time has passed OR its status is live/final. */
export function isGameStarted(game: Game, nowMs: number = Date.now()): boolean {
  if (game.status === "live" || game.status === "final") return true;
  const kickoffMs = Date.parse(game.commence_time);
  return !Number.isNaN(kickoffMs) && nowMs >= kickoffMs;
}

export function evalSpread(game: Game, side: SpreadSide): PickOutcome {
  if (game.manual_spread_result) {
    if (game.manual_spread_result === "push") return "push";
    return game.manual_spread_result === side ? "win" : "loss";
  }
  if (game.status === "upcoming") return "pending";

  const spreadNum = -Math.abs(Number(game.spread));
  const diff =
    game.favorite === "away"
      ? game.away_score - game.home_score + spreadNum
      : game.home_score - game.away_score + spreadNum;

  if (diff === 0) return "push";
  const favCovered = diff > 0;
  return (side === game.favorite ? favCovered : !favCovered) ? "win" : "loss";
}

export function evalOU(game: Game, side: OUSide): PickOutcome {
  if (game.manual_ou_result) {
    if (game.manual_ou_result === "push") return "push";
    return game.manual_ou_result === side ? "win" : "loss";
  }
  if (game.status === "upcoming") return "pending";

  const sum = game.away_score + game.home_score;
  const totalNum = Number(game.total);
  if (sum === totalNum) return "push";
  return (side === "O" ? sum > totalNum : sum < totalNum) ? "win" : "loss";
}

/**
 * League scoring rules (from 2026 Football Totals Macro.xlsm):
 * - Regular pick: +2 win, +1 push/tie, 0 loss
 * - Best Bet (spreads only): +3 win, -1 loss or push/tie
 */
export function pointsFor(outcome: PickOutcome, isBestBet: boolean): number {
  if (outcome === "pending") return 0;
  if (isBestBet) return outcome === "win" ? 3 : -1;
  if (outcome === "win") return 2;
  if (outcome === "push") return 1;
  return 0;
}

export function computeLeaderboard(
  players: Player[],
  games: Game[],
  picks: Pick[],
  submissions: Submission[],
  nowMs: number = Date.now()
): LeaderboardRow[] {
  const gameMap = new Map(games.map((g) => [g.id, g]));
  const subMap = new Map(submissions.map((s) => [s.player_id, s]));

  const rows: LeaderboardRow[] = players.map((player) => {
    const sub = subMap.get(player.id);
    const pPicks = picks.filter((pk) => pk.player_id === player.id);

    let livePts = 0;
    let finalPts = 0;
    let remainingMaxPts = 0;
    let remainingPicks = 0;
    let finalWins = 0;
    let finalLosses = 0;
    let finalPushes = 0;
    let liveWins = 0;
    let liveLosses = 0;
    let livePushes = 0;
    const bbStatuses: string[] = [];

    for (const pk of pPicks) {
      const g = gameMap.get(pk.game_id);
      if (!g) continue;

      const outcome: PickOutcome =
        pk.market === "spread"
          ? evalSpread(g, pk.selection as SpreadSide)
          : evalOU(g, pk.selection as OUSide);

      const pts = pointsFor(outcome, pk.is_best_bet);

      if (g.status === "final") {
        finalPts += pts;
        livePts += pts;
        if (outcome === "win") finalWins++;
        else if (outcome === "loss") finalLosses++;
        else if (outcome === "push") finalPushes++;
      } else {
        remainingPicks++;
        remainingMaxPts += pk.is_best_bet ? 3 : 2;
        if (g.status === "live") {
          livePts += pts;
          if (outcome === "win") liveWins++;
          else if (outcome === "loss") liveLosses++;
          else if (outcome === "push") livePushes++;
        }
      }

      if (pk.is_best_bet) {
        if (!isGameStarted(g, nowMs)) bbStatuses.push("Hidden");
        else if (g.status === "live") bbStatuses.push(outcome === "win" ? "Live +3" : "Live -1");
        else if (g.status === "final") bbStatuses.push(outcome === "win" ? "+3" : "-1");
        else bbStatuses.push("Pending");
      }
    }

    return {
      player_id: player.id,
      player_name: player.name,
      submitted: Boolean(sub?.locked),
      commish_edited: Boolean(sub?.commish_edited),
      live_pts: livePts,
      final_pts: finalPts,
      max_pts: finalPts + remainingMaxPts,
      remaining_picks: remainingPicks,
      wins: finalWins + liveWins,
      losses: finalLosses + liveLosses,
      pushes: finalPushes + livePushes,
      final_wins: finalWins,
      final_losses: finalLosses,
      final_pushes: finalPushes,
      live_wins: liveWins,
      live_losses: liveLosses,
      live_pushes: livePushes,
      best_bet_status: bbStatuses.length ? bbStatuses.join(" / ") : "None",
    };
  });

  return rows.sort(
    (a, b) =>
      b.live_pts - a.live_pts ||
      b.final_pts - a.final_pts ||
      a.player_name.localeCompare(b.player_name)
  );
}
