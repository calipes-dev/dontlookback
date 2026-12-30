import express from 'express';
import http from 'http';
import path from 'path';
import { Server } from 'socket.io';
import { GameRoom } from './GameRoom.js';
import { getLeaderboard, isDbConfigured, recordLeaderboardResults } from './db.js';
import { LocationTheme, PlayerInputPayload, SkillCheckOutcome, SurvivorRole } from '../../shared/types.js';

const allowedOrigins = (process.env.CLIENT_ORIGIN || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const corsOrigin = allowedOrigins.length > 0 ? allowedOrigins : '*';

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (corsOrigin === '*') {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

const server = http.createServer(app);
// Disable Nagle's algorithm on every TCP connection so small ~500B game packets never wait 40ms!
server.on('connection', (tcpSocket) => {
  tcpSocket.setNoDelay(true);
  tcpSocket.setKeepAlive(true, 15_000);
});

const io = new Server(server, {
  cors: {
    origin: corsOrigin,
    methods: ['GET', 'POST'],
  },
  perMessageDeflate: false,
  httpCompression: false,
  pingInterval: 12000,
  pingTimeout: 10000,
  maxHttpBufferSize: 1e5,
});

const SERVER_REGION =
  (process.env.SERVER_REGION || '').trim().toUpperCase() ||
  (process.env.RENDER_REGION === 'singapore'
    ? 'SG'
    : (process.env.RENDER_REGION || '').trim().toUpperCase().slice(0, 3)) ||
  'SG';

const IDLE_LOBBY_TTL_MS = 10 * 60 * 1000; // 10 min idle lobby GC (protects Render 512MB RAM)
const IDLE_MATCH_TTL_MS = 30 * 60 * 1000; // 30 min hard cap for stuck rooms
const MIN_INPUT_INTERVAL_MS = 35; // ~28Hz per-socket input cap (protects Render 0.1 vCPU)

const rooms = new Map<string, GameRoom>();
const publicRooms = new Set<string>();
const socketRoomMap = new Map<string, string>();
const socketLastInputAt = new Map<string, number>();

function broadcastOnlineCount(): void {
  io.emit('online_count', io.engine.clientsCount);
}

function destroyRoom(code: string, reason?: string): void {
  const room = rooms.get(code);
  if (!room) return;
  if (reason) {
    io.to(code).emit('room_closed', { reason });
  }
  room.dispose();
  rooms.delete(code);
  publicRooms.delete(code);
  for (const [sid, rCode] of socketRoomMap.entries()) {
    if (rCode === code) socketRoomMap.delete(sid);
  }
}

// Periodic idle room garbage collector to keep memory lean on Render Free (512MB RAM)
const gcTimer = setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    const empty = room.getHumanCount() === 0;
    const idleMs = now - room.lastActivityAt;
    const expired =
      empty ||
      (room.phase !== 'playing' && idleMs > IDLE_LOBBY_TTL_MS) ||
      idleMs > IDLE_MATCH_TTL_MS;
    if (expired) {
      destroyRoom(code, empty ? undefined : 'Room closed due to inactivity.');
    }
  }
}, 60_000);
gcTimer.unref?.();

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

const healthHandler = (_req: express.Request, res: express.Response) => {
  res.json({
    ok: true,
    engine: 'socketio',
    region: SERVER_REGION,
    rooms: rooms.size,
    online: io.engine.clientsCount,
    uptimeSec: Math.round(process.uptime()),
    database: isDbConfigured() ? 'configured' : 'not_configured',
  });
};

app.get('/api/health', healthHandler);
app.get('/healthz', healthHandler);

app.get('/api/leaderboard', async (req, res) => {
  try {
    if (!isDbConfigured()) {
      res.json({ ok: true, configured: false, entries: [] });
      return;
    }
    const limit = Number(req.query.limit ?? 20) || 20;
    const entries = await getLeaderboard(limit);
    res.json({ ok: true, configured: true, entries });
  } catch (err) {
    console.error('[api/leaderboard]', err);
    res.status(500).json({ ok: false, error: 'Database error' });
  }
});

app.post('/api/leaderboard', async (req, res) => {
  try {
    if (!isDbConfigured()) {
      res.json({ ok: true, configured: false, saved: 0 });
      return;
    }
    const list = Array.isArray(req.body?.entries) ? req.body.entries.slice(0, 4) : [];
    const fakePlayers = list.map((item: any) => ({
      name: String(item?.playerName || 'Survivor').trim().slice(0, 32) || 'Survivor',
      score: Math.max(0, Math.round(Number(item?.score) || 0)),
      isBot: false,
    }));
    const finishedSeconds = Math.max(0, Math.round(Number(list[0]?.finishedSeconds) || 0));
    await recordLeaderboardResults(fakePlayers, finishedSeconds);
    res.json({ ok: true, configured: true, saved: fakePlayers.length });
  } catch (err) {
    console.error('[api/leaderboard POST]', err);
    res.status(500).json({ ok: false, error: 'Database error' });
  }
});

// Serve built client in production
const distClientPath = path.resolve(process.cwd(), 'dist-client');
app.use(express.static(distClientPath));

io.on('connection', (socket) => {
  broadcastOnlineCount();
  socket.emit('server_info', { region: SERVER_REGION, engine: 'socketio' });

  socket.on('ping_check', (cb) => {
    if (typeof cb === 'function') cb();
  });

  // Ultra-light raw ping echo (volatile = zero queue buffering, immediate TCP flush!)
  socket.on('p', (ts: number) => {
    socket.volatile.emit('q', ts);
  });

  socket.on('find_match', ({ playerName, playerToken }: { playerName: string; playerToken?: string }, cb) => {
    // Prefer the most-populated open public matchmaking room (< 4 real players) so players group together fast!
    let targetRoom: GameRoom | null = null;
    let bestCount = -1;
    for (const code of publicRooms) {
      const r = rooms.get(code);
      if (r && r.phase === 'lobby' && r.getHumanCount() < 4) {
        const count = r.getHumanCount();
        if (count > bestCount) {
          bestCount = count;
          targetRoom = r;
        }
      }
    }

    if (!targetRoom) {
      const code = generateRoomCode();
      targetRoom = new GameRoom(code, io, true); // isMatchmaking = true (wait for real players, NO AI!)
      rooms.set(code, targetRoom);
      publicRooms.add(code);
    }

    socket.join(targetRoom.code);
    socketRoomMap.set(socket.id, targetRoom.code);
    targetRoom.touchActivity();
    targetRoom.addPlayer(socket.id, playerName, playerToken);

    if (typeof cb === 'function') {
      cb({ ok: true, code: targetRoom.code, state: targetRoom.getState() });
    }
  });

  socket.on('create_room', ({ playerName, playerToken }: { playerName: string; playerToken?: string }, cb) => {
    const code = generateRoomCode();
    const room = new GameRoom(code, io);
    rooms.set(code, room);

    socket.join(code);
    socketRoomMap.set(socket.id, code);
    room.touchActivity();
    room.addPlayer(socket.id, playerName, playerToken);

    if (typeof cb === 'function') {
      cb({ ok: true, code, state: room.getState() });
    }
  });

  socket.on(
    'join_room',
    ({ code, playerName, playerToken }: { code: string; playerName: string; playerToken?: string }, cb) => {
      const cleanCode = (code || '').trim().toUpperCase();
      const room = rooms.get(cleanCode);
      if (!room) {
        if (typeof cb === 'function') cb({ ok: false, error: 'Room not found.' });
        return;
      }
      if (room.phase !== 'lobby') {
        if (typeof cb === 'function') cb({ ok: false, error: 'Match is already in progress.' });
        return;
      }
      if (room.getHumanCount() >= 4) {
        if (typeof cb === 'function') cb({ ok: false, error: 'Room is full (max 4 survivors).' });
        return;
      }

      socket.join(cleanCode);
      socketRoomMap.set(socket.id, cleanCode);
      room.touchActivity();
      room.addPlayer(socket.id, playerName, playerToken);

      if (typeof cb === 'function') {
        cb({ ok: true, code: cleanCode, state: room.getState() });
      }
    }
  );

  // Check if a refreshed browser still has an ongoing match to reconnect into!
  socket.on(
    'check_session',
    ({ roomCode, playerToken }: { roomCode: string; playerToken: string }, cb) => {
      const cleanCode = (roomCode || '').trim().toUpperCase();
      const room = rooms.get(cleanCode);
      const info = room?.getSessionInfo(playerToken) ?? null;
      if (typeof cb === 'function') {
        cb(info ?? { active: false });
      }
    }
  );

  // Reconnect into an ongoing match after browser refresh!
  socket.on(
    'reconnect_room',
    ({ roomCode, playerToken }: { roomCode: string; playerToken: string }, cb) => {
      const cleanCode = (roomCode || '').trim().toUpperCase();
      const room = rooms.get(cleanCode);
      if (!room) {
        if (typeof cb === 'function') cb({ ok: false, error: 'Match has already ended.' });
        return;
      }
      const restored = room.reconnectPlayer(playerToken, socket.id);
      if (!restored) {
        if (typeof cb === 'function') cb({ ok: false, error: 'Session expired or match ended.' });
        return;
      }
      socket.join(cleanCode);
      socketRoomMap.set(socket.id, cleanCode);
      room.touchActivity();
      if (typeof cb === 'function') {
        cb({ ok: true, code: cleanCode, state: room.getState() });
      }
    }
  );

  // Permanently quit an ongoing session when clicking Quit on the Reconnect prompt
  socket.on(
    'abandon_session',
    ({ roomCode, playerToken }: { roomCode: string; playerToken: string }, cb) => {
      const cleanCode = (roomCode || '').trim().toUpperCase();
      const room = rooms.get(cleanCode);
      if (room) {
        const empty = room.abandonByToken(playerToken);
        if (empty) destroyRoom(cleanCode);
      }
      if (typeof cb === 'function') cb({ ok: true });
    }
  );

  socket.on('leave_room', () => {
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    socket.leave(code);
    socketRoomMap.delete(socket.id);
    if (room) {
      const empty = room.removePlayer(socket.id);
      if (empty) destroyRoom(code);
    }
  });

  socket.on('start_game', ({ theme }: { theme?: LocationTheme } = {}) => {
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    room.touchActivity();
    room.startRound(socket.id, theme);
  });

  // Synchronized Loading Gate: clients emit client_ready once their 3D map & shaders finish loading!
  socket.on('client_ready', () => {
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    room.touchActivity();
    room.markClientReady(socket.id);
  });

  socket.on('return_lobby', () => {
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    room.touchActivity();
    room.returnToLobby(socket.id);
  });

  const applyPlayerInput = (input: PlayerInputPayload) => {
    const now = Date.now();
    const prev = socketLastInputAt.get(socket.id) ?? 0;
    if (now - prev < MIN_INPUT_INTERVAL_MS) return;
    socketLastInputAt.set(socket.id, now);
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    room.touchActivity();
    room.handlePlayerInput(socket.id, input);
  };

  // Ultra-compact tuple input [x, y, z, yaw, pitch, flags] (~55B vs ~210B JSON object -> 65% less WiFi/4G upload latency!)
  socket.on('i', (tuple: [number, number, number, number, number, number]) => {
    if (!Array.isArray(tuple) || tuple.length < 6) return;
    const flags = tuple[5] | 0;
    applyPlayerInput({
      x: tuple[0],
      y: tuple[1],
      z: tuple[2],
      yaw: tuple[3],
      pitch: tuple[4],
      isRunning: (flags & 1) !== 0,
      isCrouching: (flags & 2) !== 0,
      flashlightOn: (flags & 4) !== 0,
      isHoldingInteract: (flags & 8) !== 0,
    });
  });

  socket.on('player_input', (input: PlayerInputPayload) => {
    applyPlayerInput(input);
  });

  socket.on('interact', () => {
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    room.touchActivity();
    room.handleInteract(socket.id);
  });

  socket.on('stop_interact', () => {
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    room.touchActivity();
    room.handleStopInteract(socket.id);
  });

  socket.on('select_role', ({ role }: { role: SurvivorRole }) => {
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    room.touchActivity();
    room.selectRole(socket.id, role);
  });

  socket.on('use_skill', () => {
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    room.touchActivity();
    room.handleUseSkill(socket.id);
  });

  socket.on('repel_creature', () => {
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    room.touchActivity();
    room.handleRepelCreature(socket.id);
  });

  socket.on('skill_check', ({ outcome }: { outcome: SkillCheckOutcome }) => {
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    room.touchActivity();
    room.handleSkillCheck(socket.id, outcome);
  });

  socket.on('flashlight_blind', () => {
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    room.touchActivity();
    room.handleFlashlightBlind(socket.id);
  });

  socket.on('call_help', () => {
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    room.touchActivity();
    room.handleCallForHelp(socket.id);
  });

  socket.on('voice_signal', ({ to, payload }: { to: string; payload: Record<string, unknown> }) => {
    if (!to) return;
    io.to(to).emit('voice_signal', { from: socket.id, payload });
  });

  socket.on('disconnect', () => {
    broadcastOnlineCount();
    socketLastInputAt.delete(socket.id);
    const code = socketRoomMap.get(socket.id);
    if (!code) return;
    const room = rooms.get(code);
    socketRoomMap.delete(socket.id);
    if (room) {
      // Do NOT kick player on refresh during an active match — hold for 90s reconnect grace!
      const empty = room.markDisconnected(socket.id);
      if (empty) destroyRoom(code);
    }
  });
});

// Graceful shutdown for cloud deployments (Render / Railway / Docker)
const shutdown = () => {
  io.close();
  server.close(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

// Fallback for SPA routing in production
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
  res.sendFile(path.join(distClientPath, 'index.html'), (err) => {
    if (err) res.status(404).end();
  });
});

const PORT = Number(process.env.PORT) || 3001;
server.listen(PORT, () => {
  console.log(`DON'T LOOK BACK server listening on http://localhost:${PORT}`);
});
