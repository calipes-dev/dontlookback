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
    await Promise.all(
      humanPlayers.map((p) => {
        const cleanName = (p.name || 'Survivor').trim().slice(0, 32);
        const safeScore = Math.max(0, Math.round(p.score));
        return sql`
          INSERT INTO leaderboard_entries (player_name, score, finished_seconds)
          VALUES (${cleanName}, ${safeScore}, ${safeSeconds})
        `;
      })
    );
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
