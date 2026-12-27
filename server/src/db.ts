import { neon } from '@neondatabase/serverless';
import type { PlayerState } from '../../shared/types.js';

const DATABASE_URL = process.env.DATABASE_URL?.trim() || '';
const sql = DATABASE_URL ? neon(DATABASE_URL) : null;
let schemaReady = false;

export interface LeaderboardRow {
  id: number;
  player_name: string;
  score: number;
  finished_seconds: number;
}

export function isDbConfigured(): boolean {
  return sql !== null;
}

async function ensureSchema(): Promise<void> {
  if (!sql || schemaReady) return;
  await sql`
    CREATE TABLE IF NOT EXISTS leaderboard_entries (
      id SERIAL PRIMARY KEY,
      player_name VARCHAR(32) NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      finished_seconds INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  // Deduplicate any legacy rows, keeping ONLY each username's highest score & best time
  await sql`
    DELETE FROM leaderboard_entries a
    USING (
      SELECT id,
             ROW_NUMBER() OVER (
               PARTITION BY LOWER(player_name)
               ORDER BY score DESC, finished_seconds ASC, created_at DESC, id DESC
             ) AS rn
      FROM leaderboard_entries
    ) ranked
    WHERE a.id = ranked.id AND ranked.rn > 1
  `;
  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_leaderboard_unique_username
    ON leaderboard_entries (LOWER(player_name))
  `;
  schemaReady = true;
}

export async function recordLeaderboardResults(
  players: PlayerState[],
  finishedSeconds: number
): Promise<void> {
  const humanPlayers = players.filter((p) => !p.isBot);
  if (!sql || humanPlayers.length === 0) return;

  try {
    await ensureSchema();
    const safeSeconds = Math.max(0, Math.round(finishedSeconds));
    for (const p of humanPlayers) {
      const cleanName = (p.name || 'Survivor').trim().slice(0, 32) || 'Survivor';
      const safeScore = Math.max(0, Math.round(p.score));

      // Atomic UPSERT: strictly records ONLY the highest achieved score & time per username!
      await sql`
        INSERT INTO leaderboard_entries (player_name, score, finished_seconds)
        VALUES (${cleanName}, ${safeScore}, ${safeSeconds})
        ON CONFLICT (LOWER(player_name)) DO UPDATE
        SET player_name = EXCLUDED.player_name,
            score = EXCLUDED.score,
            finished_seconds = EXCLUDED.finished_seconds,
            created_at = NOW()
        WHERE EXCLUDED.score > leaderboard_entries.score
           OR (
             EXCLUDED.score = leaderboard_entries.score
             AND EXCLUDED.finished_seconds < leaderboard_entries.finished_seconds
           )
      `;
    }
  } catch (err) {
    console.error('[db] Failed to record leaderboard results:', err);
  }
}

export async function getLeaderboard(limit = 20): Promise<LeaderboardRow[]> {
  if (!sql) return [];
  await ensureSchema();
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));
  const rows = await sql`
    SELECT id, player_name, score, finished_seconds
    FROM leaderboard_entries
    ORDER BY score DESC, finished_seconds ASC, created_at DESC
    LIMIT ${safeLimit}
  `;
  return rows as LeaderboardRow[];
}
