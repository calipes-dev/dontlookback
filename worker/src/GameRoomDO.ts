import { GameEngine } from '../../shared/GameEngine.js';
import { needsFullKeyframe, packCompactTick } from '../../shared/netSync.js';
import {
  LocationTheme,
  PlayerInputPayload,
  PlayerState,
  RoomPhase,
  RoomStatePayload,
  SkillCheckOutcome,
  SurvivorRole,
} from '../../shared/types.js';
import { Env, getEdgeColo, jsonResponse } from './env.js';

interface SocketAttachment {
  playerId: string;
  playerName: string;
  roomCode: string;
  isMatchmaking: boolean;
}

interface LobbySnapshot {
  code: string;
  isMatchmaking: boolean;
  players: Array<{
    id: string;
    name: string;
    role: SurvivorRole;
    isHost: boolean;
  }>;
  updatedAt: number;
}

const IDLE_ROOM_TIMEOUT_MS = 10 * 60 * 1000;
const MIN_INPUT_INTERVAL_MS = 35; // ~28Hz hard cap per player

/**
 * Authoritative Dedicated Room Durable Object (1 DO = 1 multiplayer room).
 * Runs the exact shared GameEngine on Cloudflare's edge (Manila/Singapore PoPs)
 * with WebSocket Hibernation support for idle lobbies and 20Hz compact single-MTU
 * delta ticks during active matches.
 */
export class GameRoomDO implements DurableObject {
  private engine: GameEngine | null = null;
  private roomCode = '';
  private isMatchmaking = false;
  private lastBroadcastState: RoomStatePayload | null = null;
  private tickSeq = 0;
  private ticksSinceKeyframe = 0;
  private socketToPlayerId = new Map<WebSocket, string>();
  private playerIdToSocket = new Map<string, WebSocket>();
  private intentionalLeave = new Set<WebSocket>();
  private lastInputAt = new Map<string, number>();
  private lastReportedDirKey = '';
  private lastActivityAt = Date.now();
  private hydrated = false;

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env
  ) {}

  private touchActivity(): void {
    this.lastActivityAt = Date.now();
    this.ctx.waitUntil(
      this.ctx.storage.setAlarm(Date.now() + IDLE_ROOM_TIMEOUT_MS).catch(() => {})
    );
  }

  private getAttachment(ws: WebSocket): SocketAttachment | null {
    try {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      return att && typeof att.playerId === 'string' ? att : null;
    } catch {
      return null;
    }
  }

  private rebuildSocketMaps(): void {
    this.socketToPlayerId.clear();
    this.playerIdToSocket.clear();
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (att) {
        this.socketToPlayerId.set(ws, att.playerId);
        this.playerIdToSocket.set(att.playerId, ws);
      }
    }
  }

  private async ensureHydrated(): Promise<void> {
    if (this.hydrated && this.engine) return;
    this.hydrated = true;
    this.rebuildSocketMaps();

    if (this.engine) return;

    const liveSockets = this.ctx.getWebSockets();
    if (liveSockets.length === 0) return;

    // Restore lobby state transparently if the DO hibernated while waiting for friends
    const snap = await this.ctx.storage.get<LobbySnapshot>('lobbySnapshot');
    if (!snap || !snap.code) return;

    const livePlayerIds = new Set<string>();
    for (const ws of liveSockets) {
      const att = this.getAttachment(ws);
      if (att) livePlayerIds.add(att.playerId);
    }

    const alivePlayers = snap.players.filter((p) => livePlayerIds.has(p.id));
    if (alivePlayers.length === 0) {
      await this.ctx.storage.delete('lobbySnapshot');
      return;
    }

    this.roomCode = snap.code;
    this.isMatchmaking = snap.isMatchmaking;
    this.engine = this.createEngine(snap.code, snap.isMatchmaking);

    for (const saved of alivePlayers) {
      this.engine.addPlayer(saved.id, saved.name, saved.id);
      this.engine.selectRole(saved.id, saved.role);
    }

    // Preserve original host if still connected
    const savedHost = alivePlayers.find((p) => p.isHost);
    if (savedHost) {
      for (const p of this.engine.players.values()) {
        p.isHost = p.id === savedHost.id;
      }
    }
  }

  private persistLobbySnapshot(): void {
    if (!this.engine || this.engine.phase !== 'lobby') {
      this.ctx.waitUntil(this.ctx.storage.delete('lobbySnapshot').catch(() => {}));
      return;
    }
    const players = Array.from(this.engine.players.values())
      .filter((p) => !p.isBot)
      .map((p) => ({
        id: p.id,
        name: p.name,
        role: p.role,
        isHost: p.isHost,
      }));
    if (players.length === 0) {
      this.ctx.waitUntil(this.ctx.storage.delete('lobbySnapshot').catch(() => {}));
      return;
    }
    const snap: LobbySnapshot = {
      code: this.roomCode,
      isMatchmaking: this.isMatchmaking,
      players,
      updatedAt: Date.now(),
    };
    this.ctx.waitUntil(this.ctx.storage.put('lobbySnapshot', snap).catch(() => {}));
  }

  private reportDirectory(forceRemove = false): void {
    const code = this.roomCode;
    if (!code) return;

    const humanCount = forceRemove || !this.engine ? 0 : this.engine.getHumanCount();
    const phase: RoomPhase = this.engine?.phase ?? 'lobby';
    const key = forceRemove ? `rm:${code}` : `${code}:${this.isMatchmaking ? 1 : 0}:${phase}:${humanCount}`;
    if (key === this.lastReportedDirKey) return;
    this.lastReportedDirKey = key;

    const id = this.env.LOBBY_DIRECTORY.idFromName('global');
    const stub = this.env.LOBBY_DIRECTORY.get(id);
    this.ctx.waitUntil(
      stub
        .fetch('https://directory.internal/report_room', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code,
            isPublic: this.isMatchmaking,
            phase,
            humanCount,
            remove: forceRemove || humanCount <= 0,
          }),
        })
        .catch(() => {})
    );
  }

  private safeSend(ws: WebSocket, payload: string): void {
    try {
      ws.send(payload);
    } catch {
      // Closed or broken socket; handled by webSocketClose/Error
    }
  }

  private broadcastRaw(payload: string): void {
    for (const ws of this.ctx.getWebSockets()) {
      this.safeSend(ws, payload);
    }
  }

  private createEngine(code: string, isMatchmaking: boolean): GameEngine {
    this.lastBroadcastState = null;
    this.tickSeq = 0;
    this.ticksSinceKeyframe = 0;

    return new GameEngine(
      code,
      {
        onBroadcastState: (state) => {
          this.tickSeq++;
          const forceFull =
            needsFullKeyframe(this.lastBroadcastState, state) ||
            this.ticksSinceKeyframe >= 40;

          if (forceFull) {
            this.ticksSinceKeyframe = 0;
            this.lastBroadcastState = structuredClone(state);
            this.broadcastRaw(JSON.stringify({ t: 's', seq: this.tickSeq, d: state }));
            this.persistLobbySnapshot();
            this.reportDirectory(false);
            return;
          }

          this.ticksSinceKeyframe++;
          const { tick, worldChanged } = packCompactTick(
            state,
            this.tickSeq,
            this.lastBroadcastState
          );
          this.lastBroadcastState = structuredClone(state);

          if (worldChanged) {
            this.broadcastRaw(JSON.stringify({ t: 'w', d: worldChanged }));
          }
          // Outbound WebSocket sends are free on Cloudflare Workers & ~511B single-MTU!
          this.broadcastRaw(JSON.stringify({ t: 'u', d: tick }));
        },
        onEmitEvent: (evt) => {
          this.broadcastRaw(JSON.stringify({ t: 'e', d: evt }));
        },
        onMatchFinished: (players, finishedSeconds) => {
          this.reportDirectory(false);
          this.postLeaderboardIfConfigured(players, finishedSeconds);
        },
      },
      isMatchmaking
    );
  }

  private postLeaderboardIfConfigured(players: PlayerState[], finishedSeconds: number): void {
    const base = (this.env.LEADERBOARD_API_URL || '').trim().replace(/\/+$/, '');
    if (!base) return;
    const entries = players
      .filter((p) => !p.isBot)
      .map((p) => ({
        playerName: p.name,
        score: Math.round(p.score),
        finishedSeconds,
      }));
    if (entries.length === 0) return;

    this.ctx.waitUntil(
      fetch(`${base}/api/leaderboard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries }),
      }).catch(() => {})
    );
  }

  private teardownIfEmpty(): void {
    if (!this.engine) return;
    const hasHumans = this.engine.getHumanCount() > 0;
    const hasSockets = this.ctx.getWebSockets().length > 0;
    if (!hasHumans || (!hasSockets && this.engine.phase !== 'playing' && this.engine.phase !== 'loading')) {
      this.engine.dispose();
      this.engine = null;
      this.lastBroadcastState = null;
      this.lastInputAt.clear();
      this.reportDirectory(true);
      this.ctx.waitUntil(this.ctx.storage.delete('lobbySnapshot').catch(() => {}));
      this.ctx.waitUntil(this.ctx.storage.deleteAlarm().catch(() => {}));
    }
  }

  private rejectWebSocket(message: string, closeCode = 4000): Response {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    try {
      server.send(JSON.stringify({ t: 'err', error: message }));
      server.close(closeCode, message.slice(0, 120));
    } catch {
      // ignore
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async fetch(request: Request): Promise<Response> {
    await this.ensureHydrated();
    const url = new URL(request.url);

    // Internal HTTP: check if a refreshed player has an active session in this room
    if (url.pathname === '/session') {
      const token = url.searchParams.get('token') || '';
      const info = this.engine?.getSessionInfo(token) ?? null;
      return jsonResponse(info ?? { active: false });
    }

    // Internal HTTP: abandon session when clicking Quit on reconnect dialog
    if (url.pathname === '/abandon' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { playerToken?: string };
      const token = String(body.playerToken || '');
      if (this.engine && token) {
        const empty = this.engine.abandonByToken(token);
        if (empty) {
          this.teardownIfEmpty();
        } else {
          this.persistLobbySnapshot();
          this.reportDirectory(false);
        }
      }
      return jsonResponse({ ok: true });
    }

    // WebSocket upgrade for live room gameplay
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return jsonResponse({ ok: false, error: 'Expected WebSocket upgrade' }, 426);
    }

    const code = (url.searchParams.get('code') || '').trim().toUpperCase();
    const mode = (url.searchParams.get('mode') || 'join').trim();
    const playerToken = (url.searchParams.get('token') || '').trim().slice(0, 64);
    const playerName = (url.searchParams.get('name') || 'Survivor').trim().slice(0, 20) || 'Survivor';
    const colo = getEdgeColo(request);

    if (!code || !playerToken) {
      return this.rejectWebSocket('Missing room code or player token.');
    }

    if (mode === 'create') {
      if (this.engine && this.engine.getHumanCount() > 0 && !this.engine.players.has(playerToken)) {
        return this.rejectWebSocket('Room code already in use. Please try again.');
      }
      if (!this.engine) {
        this.roomCode = code;
        this.isMatchmaking = false;
        this.engine = this.createEngine(code, false);
      }
    } else if (mode === 'matchmaking') {
      if (!this.engine) {
        this.roomCode = code;
        this.isMatchmaking = true;
        this.engine = this.createEngine(code, true);
      } else if (!this.engine.players.has(playerToken)) {
        if (this.engine.phase !== 'lobby' || this.engine.getHumanCount() >= 4) {
          return this.rejectWebSocket('ROOM_UNAVAILABLE', 4002);
        }
      }
    } else if (mode === 'join') {
      if (!this.engine || this.engine.getHumanCount() === 0) {
        return this.rejectWebSocket('Room not found.');
      }
      if (!this.engine.players.has(playerToken)) {
        if (this.engine.phase !== 'lobby') {
          return this.rejectWebSocket('Match is already in progress.');
        }
        if (this.engine.getHumanCount() >= 4) {
          return this.rejectWebSocket('Room is full (max 4 survivors).');
        }
      }
    } else if (mode === 'reconnect') {
      if (!this.engine) {
        return this.rejectWebSocket('Match has already ended.');
      }
      const restored = this.engine.reconnectPlayer(playerToken, playerToken);
      if (!restored) {
        return this.rejectWebSocket('Session expired or match ended.');
      }
    } else {
      return this.rejectWebSocket('Invalid room connection mode.');
    }

    // Replace any stale socket from the same playerToken cleanly before accepting the new one
    const prevSock = this.playerIdToSocket.get(playerToken);
    if (prevSock) {
      this.socketToPlayerId.delete(prevSock);
      this.intentionalLeave.add(prevSock);
      try {
        prevSock.close(4001, 'Replaced by new connection');
      } catch {
        // ignore
      }
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const attachment: SocketAttachment = {
      playerId: playerToken,
      playerName,
      roomCode: this.roomCode,
      isMatchmaking: this.isMatchmaking,
    };
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(attachment);
    this.socketToPlayerId.set(server, playerToken);
    this.playerIdToSocket.set(playerToken, server);

    if (mode !== 'reconnect') {
      if (!this.engine.players.has(playerToken)) {
        this.engine.addPlayer(playerToken, playerName, playerToken);
      } else {
        // Already in lobby (e.g. fast reconnect) — ensure name is fresh and mark connected
        const existing = this.engine.players.get(playerToken);
        if (existing) {
          existing.disconnected = false;
          existing.name = playerName;
        }
      }
    }

    const state = this.engine.getState();
    this.safeSend(
      server,
      JSON.stringify({
        t: 'joined',
        code: this.roomCode,
        localId: playerToken,
        colo,
        seq: this.tickSeq,
        state,
      })
    );

    this.persistLobbySnapshot();
    this.reportDirectory(false);
    this.touchActivity();

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.ensureHydrated();
    const playerId = this.socketToPlayerId.get(ws) ?? this.getAttachment(ws)?.playerId;
    if (!playerId) return;

    if (typeof message !== 'string') return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(message) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = msg.t;
    if (type === 'ping') {
      this.safeSend(ws, JSON.stringify({ t: 'pong', ts: msg.ts }));
      return;
    }

    if (!this.engine) return;
    this.lastActivityAt = Date.now();

    switch (type) {
      case 'input': {
        const now = Date.now();
        const prevAt = this.lastInputAt.get(playerId) ?? 0;
        if (now - prevAt < MIN_INPUT_INTERVAL_MS) return;
        this.lastInputAt.set(playerId, now);
        if (msg.d && typeof msg.d === 'object') {
          this.engine.handlePlayerInput(playerId, msg.d as PlayerInputPayload);
        }
        break;
      }
      case 'select_role': {
        if (typeof msg.role === 'string') {
          this.engine.selectRole(playerId, msg.role as SurvivorRole);
          this.persistLobbySnapshot();
        }
        break;
      }
      case 'start_game': {
        const theme = typeof msg.theme === 'string' ? (msg.theme as LocationTheme) : undefined;
        this.engine.startRound(playerId, theme);
        this.persistLobbySnapshot();
        this.reportDirectory(false);
        this.touchActivity();
        break;
      }
      case 'client_ready': {
        this.engine.markClientReady(playerId);
        break;
      }
      case 'return_lobby': {
        this.engine.returnToLobby(playerId);
        this.persistLobbySnapshot();
        this.reportDirectory(false);
        this.touchActivity();
        break;
      }
      case 'interact': {
        this.engine.handleInteract(playerId);
        break;
      }
      case 'stop_interact': {
        this.engine.handleStopInteract(playerId);
        break;
      }
      case 'use_skill': {
        this.engine.handleUseSkill(playerId);
        break;
      }
      case 'repel_creature': {
        this.engine.handleRepelCreature(playerId);
        break;
      }
      case 'skill_check': {
        if (typeof msg.outcome === 'string') {
          this.engine.handleSkillCheck(playerId, msg.outcome as SkillCheckOutcome);
        }
        break;
      }
      case 'flashlight_blind': {
        this.engine.handleFlashlightBlind(playerId);
        break;
      }
      case 'call_help': {
        this.engine.handleCallForHelp(playerId);
        break;
      }
      case 'voice_signal': {
        const to = typeof msg.to === 'string' ? msg.to : '';
        if (!to || !msg.payload) break;
        const targetWs = this.playerIdToSocket.get(to);
        if (targetWs) {
          this.safeSend(targetWs, JSON.stringify({ t: 'v', from: playerId, payload: msg.payload }));
        }
        break;
      }
      case 'leave_room': {
        this.intentionalLeave.add(ws);
        this.socketToPlayerId.delete(ws);
        if (this.playerIdToSocket.get(playerId) === ws) {
          this.playerIdToSocket.delete(playerId);
        }
        const empty = this.engine.removePlayer(playerId);
        try {
          ws.close(1000, 'Left room');
        } catch {
          // ignore
        }
        if (empty) {
          this.teardownIfEmpty();
        } else {
          this.persistLobbySnapshot();
          this.reportDirectory(false);
        }
        break;
      }
      default:
        break;
    }
  }

  private handleSocketDisconnect(ws: WebSocket): void {
    const wasIntentional = this.intentionalLeave.delete(ws);
    const playerId = this.socketToPlayerId.get(ws) ?? this.getAttachment(ws)?.playerId;
    this.socketToPlayerId.delete(ws);

    if (!playerId) return;
    // Ignore close events from a socket already superseded by a newer connection
    if (this.playerIdToSocket.get(playerId) === ws) {
      this.playerIdToSocket.delete(playerId);
    } else if (this.playerIdToSocket.has(playerId)) {
      return;
    }

    if (wasIntentional || !this.engine) return;

    // During active matches, hold the player for 90s reconnect grace (WiFi-to-5G switch / refresh)!
    const empty = this.engine.markDisconnected(playerId);
    if (empty) {
      this.teardownIfEmpty();
    } else {
      this.persistLobbySnapshot();
      this.reportDirectory(false);
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.ensureHydrated();
    this.handleSocketDisconnect(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.ensureHydrated();
    this.handleSocketDisconnect(ws);
  }

  async alarm(): Promise<void> {
    await this.ensureHydrated();
    const idleMs = Date.now() - this.lastActivityAt;
    const liveSockets = this.ctx.getWebSockets();

    if (liveSockets.length === 0 || idleMs >= IDLE_ROOM_TIMEOUT_MS - 5000) {
      for (const ws of liveSockets) {
        this.intentionalLeave.add(ws);
        try {
          ws.close(1000, 'Room closed due to inactivity');
        } catch {
          // ignore
        }
      }
      if (this.engine) {
        this.engine.dispose();
        this.engine = null;
      }
      this.lastBroadcastState = null;
      this.lastInputAt.clear();
      this.reportDirectory(true);
      await this.ctx.storage.delete('lobbySnapshot');
      return;
    }

    // Room is still active — re-arm idle check
    await this.ctx.storage.setAlarm(Date.now() + IDLE_ROOM_TIMEOUT_MS);
  }
}
