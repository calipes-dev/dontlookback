import { neon } from '@neondatabase/serverless';

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const dbUrl = process.env.DATABASE_URL?.trim();
  if (!dbUrl) {
    return res.status(200).json({ ok: true, configured: false, entries: [] });
  }

  try {
    const sql = neon(dbUrl);
    await sql`
      CREATE TABLE IF NOT EXISTS leaderboard_entries (
        id SERIAL PRIMARY KEY,
        player_name VARCHAR(32) NOT NULL,
        score INTEGER NOT NULL DEFAULT 0,
        finished_seconds INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      const list = Array.isArray(body.entries) ? body.entries.slice(0, 4) : [];
      let saved = 0;

      for (const item of list) {
        const cleanName = String(item?.playerName || 'Survivor').trim().slice(0, 32) || 'Survivor';
        const safeScore = Math.max(0, Math.min(100000, Math.round(Number(item?.score) || 0)));
        const safeTime = Math.max(0, Math.min(3600, Math.round(Number(item?.finishedSeconds) || 0)));
        await sql`
          INSERT INTO leaderboard_entries (player_name, score, finished_seconds)
          VALUES (${cleanName}, ${safeScore}, ${safeTime})
        `;
        saved++;
      }

      return res.status(200).json({ ok: true, configured: true, saved });
    }

    const limit = Math.min(50, Math.max(1, Number(req.query?.limit ?? 20) || 20));
    const entries = await sql`
      SELECT id, player_name, score, finished_seconds
      FROM leaderboard_entries
      ORDER BY score DESC, finished_seconds ASC, created_at DESC
      LIMIT ${limit}
    `;
    return res.status(200).json({ ok: true, configured: true, entries });
  } catch (err) {
    console.error('[api/leaderboard]', err);
    return res.status(500).json({ ok: false, error: 'Database error' });
  }
}
