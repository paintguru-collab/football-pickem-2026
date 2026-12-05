-- 2026 Football Pick'em League — Supabase Postgres Schema
-- Run this first in your Supabase SQL Editor, then run seed_weeks_1_to_13.sql

CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  email TEXT DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS weeks (
  week_number INT PRIMARY KEY CHECK (week_number BETWEEN 1 AND 18),
  label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'completed')),
  max_best_bets INT NOT NULL DEFAULT 1,
  weekly_pot NUMERIC NOT NULL DEFAULT 54,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  week_number INT NOT NULL REFERENCES weeks(week_number) ON DELETE CASCADE,
  league TEXT NOT NULL CHECK (league IN ('NFL', 'NCAA')),
  away_team TEXT NOT NULL,
  home_team TEXT NOT NULL,
  favorite TEXT NOT NULL CHECK (favorite IN ('away', 'home')),
  spread NUMERIC NOT NULL,
  total NUMERIC NOT NULL,
  commence_time TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'live', 'final')),
  away_score INT NOT NULL DEFAULT 0,
  home_score INT NOT NULL DEFAULT 0,
  clock TEXT NOT NULL DEFAULT '',
  espn_event_id TEXT,
  manual_spread_result TEXT CHECK (manual_spread_result IN ('away', 'home', 'push')),
  manual_ou_result TEXT CHECK (manual_ou_result IN ('O', 'U', 'push')),
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_games_week ON games(week_number, sort_order);

CREATE TABLE IF NOT EXISTS submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  week_number INT NOT NULL REFERENCES weeks(week_number) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked BOOLEAN NOT NULL DEFAULT true,
  commish_edited BOOLEAN NOT NULL DEFAULT false,
  UNIQUE (week_number, player_id)
);

CREATE TABLE IF NOT EXISTS picks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  week_number INT NOT NULL REFERENCES weeks(week_number) ON DELETE CASCADE,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  market TEXT NOT NULL CHECK (market IN ('spread', 'ou')),
  selection TEXT NOT NULL CHECK (selection IN ('away', 'home', 'O', 'U')),
  is_best_bet BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (game_id, player_id, market),
  CHECK (NOT (market = 'ou' AND is_best_bet = true))
);

CREATE INDEX IF NOT EXISTS idx_picks_week_player ON picks(week_number, player_id);

CREATE TABLE IF NOT EXISTS commish_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  week_number INT NOT NULL REFERENCES weeks(week_number) ON DELETE CASCADE,
  player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  player_name TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('PICKS_EDITED', 'UNLOCKED', 'GAME_OVERRIDE')),
  reason TEXT NOT NULL,
  changes JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_week ON commish_audit_log(week_number, created_at DESC);

CREATE TABLE IF NOT EXISTS reminder_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  week_number INT NOT NULL REFERENCES weeks(week_number) ON DELETE CASCADE,
  recipients JSONB NOT NULL DEFAULT '[]'::jsonb,
  sent_by TEXT NOT NULL DEFAULT 'manual' CHECK (sent_by IN ('manual', 'cron')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS historical_weekly_scores (
  week_number INT NOT NULL REFERENCES weeks(week_number) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  points INT NOT NULL,
  PRIMARY KEY (week_number, player_id)
);

-- Enable Row Level Security (all reads/writes go through Next.js server routes using the service role key,
-- so unstarted picks are never exposed to the browser before kickoff!)
ALTER TABLE players ENABLE ROW LEVEL SECURITY;
ALTER TABLE weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE games ENABLE ROW LEVEL SECURITY;
ALTER TABLE submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE picks ENABLE ROW LEVEL SECURITY;
ALTER TABLE commish_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE reminder_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE historical_weekly_scores ENABLE ROW LEVEL SECURITY;
