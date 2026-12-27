import { neon } from '@neondatabase/serverless';

export default async function handler(_req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  const dbUrl = process.env.DATABASE_URL?.trim();
  let dbConnected = false;

  if (dbUrl) {
    try {
      const sql = neon(dbUrl);
      await sql`SELECT 1`;
      dbConnected = true;
    } catch {
      dbConnected = false;
    }
  }

  return res.status(200).json({
    ok: true,
    runtime: 'vercel-serverless',
    database: dbUrl ? (dbConnected ? 'connected' : 'error') : 'not_configured',
    timestamp: new Date().toISOString(),
  });
}
