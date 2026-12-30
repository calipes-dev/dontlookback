export interface Env {
  GAME_ROOMS: DurableObjectNamespace;
  LOBBY_DIRECTORY: DurableObjectNamespace;
  CLIENT_ORIGIN?: string;
  LEADERBOARD_API_URL?: string;
}

export function buildCorsHeaders(request: Request, env: Env): Record<string, string> {
  const allowed = (env.CLIENT_ORIGIN || '*')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const reqOrigin = request.headers.get('Origin') || '';

  let allowOrigin = '*';
  if (allowed.length > 0 && !allowed.includes('*')) {
    allowOrigin = allowed.includes(reqOrigin) ? reqOrigin : allowed[0];
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  };
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

export function getEdgeColo(request: Request): string {
  const cf = (request as Request & { cf?: { colo?: string } }).cf;
  return cf?.colo || 'EDGE';
}
