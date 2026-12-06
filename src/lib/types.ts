export type LeagueType = "NFL" | "NCAA";
export type GameStatus = "upcoming" | "live" | "final";
export type SpreadSide = "away" | "home";
export type OUSide = "O" | "U";
export type PickOutcome = "pending" | "win" | "loss" | "push";

export interface Player {
  id: string;
  name: string;
  email: string;
  active: boolean;
}

export interface Week {
  week_number: number;
  label: string;
  status: "draft" | "open" | "completed";
  max_best_bets: number;
  weekly_pot: number;
}

export interface Game {
  id: string;
  week_number: number;
  league: LeagueType;
  away_team: string;
  home_team: string;
  favorite: SpreadSide;
  spread: number; // stored as negative number, e.g. -3.5
  total: number;
  commence_time: string; // ISO string
  status: GameStatus;
  away_score: number;
  home_score: number;
  clock: string;
  espn_event_id?: string | null;
  manual_spread_result?: "away" | "home" | "push" | null;
  manual_ou_result?: "O" | "U" | "push" | null;
  sort_order: number;
}

export interface Pick {
  id?: string;
  week_number: number;
  game_id: string;
  player_id: string;
  market: "spread" | "ou";
  selection: SpreadSide | OUSide;
  is_best_bet: boolean;
}

export interface Submission {
  week_number: number;
  player_id: string;
  submitted_at: string;
  locked: boolean;
  commish_edited: boolean;
}

export interface AuditChange {
  type: "added" | "removed" | "changed";
  text: string;
}

export interface AuditEntry {
  id: string;
  week_number: number;
  player_id: string | null;
  player_name: string;
  action: "PICKS_EDITED" | "UNLOCKED" | "GAME_OVERRIDE";
  reason: string;
  changes: AuditChange[];
  created_at: string;
}

export interface ReminderLog {
  id: string;
  week_number: number;
  recipients: string[];
  sent_by: "manual" | "cron";
  created_at: string;
}

export interface LeaderboardRow {
  player_id: string;
  player_name: string;
  submitted: boolean;
  commish_edited: boolean;
  live_pts: number;
  final_pts: number;
  max_pts: number;
  remaining_picks: number;
  wins: number;
  losses: number;
  pushes: number;
  final_wins: number;
  final_losses: number;
  final_pushes: number;
  live_wins: number;
  live_losses: number;
  live_pushes: number;
  best_bet_status: string;
}

export interface SeasonRow {
  player_id: string;
  player_name: string;
  weekly_scores: Record<number, number>;
  completed_total: number;
  current_week_live: number;
  projected_total: number;
}

export interface LeaguePayload {
  week: Week;
  weeks: Week[];
  players: Player[];
  games: Game[];
  submissions: Submission[];
  /** Only includes picks for games that have started/revealed (plus viewer's own picks if requested). */
  revealed_picks: Pick[];
  /** Counts of locked-in picks per game_id for upcoming hidden games. */
  hidden_pick_counts: Record<string, number>;
  leaderboard: LeaderboardRow[];
  season: SeasonRow[];
  audit_log: AuditEntry[];
  reminder_logs: ReminderLog[];
  server_time: string;
}
