-- DON'T LOOK BACK — Neon PostgreSQL Schema (Vercel + Neon Serverless Only)
-- 1. Lean Global Leaderboard (Player Name, Score, Time Finished only)
CREATE TABLE IF NOT EXISTS leaderboard_entries (
  id SERIAL PRIMARY KEY,
  player_name VARCHAR(32) NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  finished_seconds INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leaderboard_score_time
  ON leaderboard_entries (score DESC, finished_seconds ASC, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_leaderboard_unique_username
  ON leaderboard_entries (LOWER(player_name));

-- 2. Ephemeral Online Presence (auto-pruned after 45s)
CREATE TABLE IF NOT EXISTS online_presence (
  player_token VARCHAR(64) PRIMARY KEY,
  last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Ephemeral Co-op Multiplayer Rooms (auto-pruned after 3 minutes of inactivity)
CREATE TABLE IF NOT EXISTS game_rooms (
  code VARCHAR(8) PRIMARY KEY,
  host_token VARCHAR(64) NOT NULL,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  phase VARCHAR(16) NOT NULL DEFAULT 'lobby',
  human_count INTEGER NOT NULL DEFAULT 1,
  state_json JSONB,
  events_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  event_seq INTEGER NOT NULL DEFAULT 0,
  guest_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
  host_signals JSONB NOT NULL DEFAULT '[]'::jsonb,
  signal_seq INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_game_rooms_public_lobby
  ON game_rooms (is_public, phase, updated_at DESC);
