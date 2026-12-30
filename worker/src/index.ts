import { buildCorsHeaders, Env, getEdgeColo, jsonResponse } from './env.js';
import { GameRoomDO } from './GameRoomDO.js';
import { LobbyDirectoryDO } from './LobbyDirectoryDO.js';

export { GameRoomDO, LobbyDirectoryDO };

function getDirectoryStub(env: Env): DurableObjectStub {
  const id = env.LOBBY_DIRECTORY.idFromName('global');
  return env.LOBBY_DIRECTORY.get(id);
}

function getRoomStub(env: Env, code: string): DurableObjectStub {
  const clean = code.trim().toUpperCase();
  const id = env.GAME_ROOMS.idFromName(clean);
  return env.GAME_ROOMS.get(id);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cors = buildCorsHeaders(request, env);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const colo = getEdgeColo(request);

    // Health check & edge region probe (used by GameClient to auto-detect Cloudflare Worker mode!)
    if (request.method === 'GET' && (url.pathname === '/api/health' || url.pathname === '/')) {
      const dirRes = await getDirectoryStub(env).fetch('https://directory.internal/stats');
      const stats = (await dirRes.json().catch(() => ({}))) as {
        rooms?: number;
        online?: number;
        publicOpen?: number;
      };
      return jsonResponse(
        {
          ok: true,
          engine: 'cloudflare-do',
          colo,
          rooms: stats.rooms ?? 0,
          publicOpen: stats.publicOpen ?? 0,
          online: stats.online ?? 1,
        },
        200,
        cors
      );
    }

    // Online presence heartbeat (lightweight HTTP, zero extra WebSocket needed on Main Menu!)
    if (request.method === 'POST' && url.pathname === '/api/heartbeat') {
      const body = await request.text();
      const res = await getDirectoryStub(env).fetch('https://directory.internal/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      const data = (await res.json().catch(() => ({ ok: true, onlineCount: 1 }))) as Record<string, unknown>;
      return jsonResponse({ ...data, colo }, res.status, cors);
    }

    // Reserve a unique private room code
    if (request.method === 'POST' && url.pathname === '/api/create_room') {
      const res = await getDirectoryStub(env).fetch('https://directory.internal/create_room', {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({ ok: false, error: 'Failed to create room' }))) as Record<
        string,
        unknown
      >;
      return jsonResponse({ ...data, colo }, res.status, cors);
    }

    // Find an open public matchmaking room or reserve a new one
    if (request.method === 'POST' && url.pathname === '/api/find_match') {
      const body = await request.text();
      const res = await getDirectoryStub(env).fetch('https://directory.internal/find_match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      const data = (await res.json().catch(() => ({ ok: false, error: 'Matchmaking error' }))) as Record<
        string,
        unknown
      >;
      return jsonResponse({ ...data, colo }, res.status, cors);
    }

    // Check if player has an active session in a room after page refresh
    if (request.method === 'POST' && url.pathname === '/api/check_session') {
      const body = (await request.json().catch(() => ({}))) as {
        roomCode?: string;
        playerToken?: string;
      };
      const code = String(body.roomCode || '').trim().toUpperCase();
      const token = String(body.playerToken || '').trim();
      if (!code || !token || code === 'SOLO') {
        return jsonResponse({ active: false }, 200, cors);
      }
      const res = await getRoomStub(env, code).fetch(
        `https://room.internal/session?token=${encodeURIComponent(token)}`
      );
      const data = await res.json().catch(() => ({ active: false }));
      return jsonResponse(data, 200, cors);
    }

    // Abandon active session when clicking Quit on reconnect dialog
    if (request.method === 'POST' && url.pathname === '/api/abandon_session') {
      const body = (await request.json().catch(() => ({}))) as {
        roomCode?: string;
        playerToken?: string;
      };
      const code = String(body.roomCode || '').trim().toUpperCase();
      const token = String(body.playerToken || '').trim();
      if (code && token && code !== 'SOLO') {
        await getRoomStub(env, code).fetch('https://room.internal/abandon', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerToken: token }),
        });
      }
      return jsonResponse({ ok: true }, 200, cors);
    }

    // Direct WebSocket upgrade into the authoritative GameRoomDO
    const wsMatch = url.pathname.match(/^\/ws\/room\/([A-Za-z0-9]{4,8})$/);
    if (wsMatch) {
      const code = wsMatch[1].toUpperCase();
      const forwardUrl = new URL(request.url);
      forwardUrl.searchParams.set('code', code);
      const forwardReq = new Request(forwardUrl.toString(), request);
      return getRoomStub(env, code).fetch(forwardReq);
    }

    return jsonResponse({ ok: false, error: 'Not found' }, 404, cors);
  },
};
