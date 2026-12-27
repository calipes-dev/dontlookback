import { io, Socket } from 'socket.io-client';
import { GameEngine } from '@shared/GameEngine';
import {
  GameEventPayload,
  LocationTheme,
  PlayerInputPayload,
  PlayerState,
  RoomStatePayload,
  SurvivorRole,
} from '@shared/types';

export interface SessionCheckResult {
  active: boolean;
  roomCode?: string;
  theme?: LocationTheme;
  role?: SurvivorRole;
  timeRemaining?: number;
}

export interface RoomActionResult {
  ok: boolean;
  error?: string;
  code?: string;
  state?: RoomStatePayload;
}

interface GameClientCallbacks {
  onConnectedChange: (connected: boolean, localId: string | null) => void;
  onOnlineCount: (count: number) => void;
  onRoomState: (state: RoomStatePayload) => void;
  onGameEvent: (evt: GameEventPayload) => void;
}

type ServerlessRole = 'none' | 'solo' | 'host' | 'guest';

/**
 * Unified Game Client:
 * - On Vercel (production): runs 100% serverless using Vercel API Routes + Neon PostgreSQL
 *   (in-browser authoritative GameEngine for Solo & Host, Neon PostgreSQL relay for Co-op Guests,
 *   and Neon PostgreSQL for Leaderboard & Online Presence — ZERO Render server required!).
 * - On localhost (local dev): connects to local Socket.IO server if running, with automatic
 *   fallback to serverless/in-browser mode.
 */
export class GameClient {
  private callbacks: GameClientCallbacks;
  private playerToken: string;
  private socket: Socket | null = null;
  private useSocketMode = false;

  // Serverless / In-Browser Engine state
  private mode: ServerlessRole = 'none';
  private engine: GameEngine | null = null;
  private roomCode: string | null = null;
  private pendingHostEvents: GameEventPayload[] = [];
  private pendingGuestActions: Record<string, unknown>[] = [];
  private latestGuestInput: PlayerInputPayload | null = null;
  private lastEventSeq = 0;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private syncInFlight = false;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  constructor(playerToken: string, callbacks: GameClientCallbacks) {
    this.playerToken = playerToken;
    this.callbacks = callbacks;

    const explicitServerUrl = import.meta.env.VITE_SERVER_URL?.trim();
    const isLocalHost =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

    if (explicitServerUrl || isLocalHost) {
      this.initSocketWithFallback(explicitServerUrl || undefined);
    } else {
      // Production Vercel + Neon Serverless Mode (zero WebSocket errors!)
      this.activateServerlessMode();
    }
  }

  public getLocalId(): string {
    if (this.useSocketMode && this.socket?.id) return this.socket.id;
    return this.playerToken;
  }

  private initSocketWithFallback(serverUrl?: string): void {
    const socket = serverUrl
      ? io(serverUrl, { transports: ['websocket', 'polling'], reconnectionAttempts: 2, timeout: 2200 })
      : io({ transports: ['websocket', 'polling'], reconnectionAttempts: 2, timeout: 2200 });
    this.socket = socket;

    const fallbackTimer = window.setTimeout(() => {
      if (!this.useSocketMode && !this.disposed) {
        socket.disconnect();
        this.socket = null;
        this.activateServerlessMode();
      }
    }, 3500);

    socket.on('connect', () => {
      window.clearTimeout(fallbackTimer);
      this.useSocketMode = true;
      this.callbacks.onConnectedChange(true, socket.id ?? this.playerToken);
    });

    socket.on('disconnect', () => {
      if (this.useSocketMode) {
        this.callbacks.onConnectedChange(false, null);
      }
    });

    socket.on('online_count', (count: number) => {
      if (this.useSocketMode) this.callbacks.onOnlineCount(count);
    });

    socket.on('room_state', (state: RoomStatePayload) => {
      if (this.useSocketMode) this.callbacks.onRoomState(state);
    });

    socket.on('game_event', (evt: GameEventPayload) => {
      if (this.useSocketMode) this.callbacks.onGameEvent(evt);
    });
  }

  private activateServerlessMode(): void {
    this.useSocketMode = false;
    this.callbacks.onConnectedChange(true, this.playerToken);
    this.startHeartbeat();
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    const beat = async () => {
      if (this.disposed) return;
      try {
        const r = await fetch('/api/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'heartbeat', playerToken: this.playerToken }),
        });
        if (r.status === 404) {
          // Local dev without Vercel serverless runtime — stop polling heartbeat cleanly
          if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
          }
          return;
        }
        if (!r.ok) return;
        const data = await r.json();
        if (typeof data.onlineCount === 'number') {
          this.callbacks.onOnlineCount(Math.max(1, data.onlineCount));
        }
      } catch {
        // Offline / PWA mode — keep solo playable!
      }
    };
    void beat();
    this.heartbeatTimer = setInterval(() => void beat(), 15000);
  }

  private async postLeaderboard(players: PlayerState[], finishedSeconds: number): Promise<void> {
    const entries = players
      .filter((p) => !p.isBot)
      .map((p) => ({
        playerName: p.name,
        score: Math.round(p.score),
        finishedSeconds,
      }));
    if (entries.length === 0) return;
    try {
      await fetch('/api/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries }),
      });
    } catch {
      // Ignore if offline or DATABASE_URL not configured
    }
  }

  private stopServerlessRoom(notifyServer = false): void {
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    this.syncInFlight = false;
    if (this.engine) {
      this.engine.dispose();
      this.engine = null;
    }
    if (notifyServer && this.roomCode && (this.mode === 'host' || this.mode === 'guest')) {
      const code = this.roomCode;
      void fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'leave_room', code, playerToken: this.playerToken }),
      }).catch(() => {});
    }
    this.mode = 'none';
    this.roomCode = null;
    this.pendingHostEvents = [];
    this.pendingGuestActions = [];
    this.latestGuestInput = null;
    this.lastEventSeq = 0;
  }

  private spawnLocalEngine(code: string, isNetworkedHost: boolean): GameEngine {
    const eng = new GameEngine(code, {
      onBroadcastState: (state) => {
        this.callbacks.onRoomState(state);
      },
      onEmitEvent: (evt) => {
        if (isNetworkedHost) {
          this.pendingHostEvents.push(evt);
          if (this.pendingHostEvents.length > 32) {
            this.pendingHostEvents = this.pendingHostEvents.slice(-32);
          }
        }
        this.callbacks.onGameEvent(evt);
      },
      onMatchFinished: (players, finishedSeconds) => {
        void this.postLeaderboard(players, finishedSeconds);
      },
    });
    return eng;
  }

  private startHostSyncLoop(): void {
    if (this.syncTimer) clearInterval(this.syncTimer);
    const tickSync = async () => {
      if (this.disposed || this.mode !== 'host' || !this.engine || !this.roomCode) return;
      if (this.syncInFlight) return;
      this.syncInFlight = true;

      const eventsToSend = this.pendingHostEvents.splice(0, this.pendingHostEvents.length);
      const state = this.engine.getState();

      try {
        const res = await fetch('/api/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'host_sync',
            code: this.roomCode,
            playerToken: this.playerToken,
            phase: state.phase,
            humanCount: this.engine.getHumanCount(),
            state,
            events: eventsToSend,
          }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!data.ok || !this.engine) return;

        const actions = Array.isArray(data.guestActions) ? data.guestActions : [];
        for (const act of actions) {
          this.applyGuestActionOnHost(act);
        }
      } catch {
        // Retry next tick
      } finally {
        this.syncInFlight = false;
      }
    };

    void tickSync();
    this.syncTimer = setInterval(() => void tickSync(), 160);
  }

  private applyGuestActionOnHost(act: any): void {
    if (!this.engine || !act?.playerToken) return;
    const pid = String(act.playerToken);
    if (pid === this.playerToken) return;

    switch (act.type) {
      case 'join': {
        if (!this.engine.players.has(pid) && this.engine.getHumanCount() < 4) {
          this.engine.addPlayer(pid, String(act.playerName || 'Survivor'), pid);
        }
        break;
      }
      case 'reconnect': {
        this.engine.reconnectPlayer(pid, pid);
        break;
      }
      case 'leave': {
        this.engine.removePlayer(pid);
        break;
      }
      case 'select_role': {
        if (act.role) this.engine.selectRole(pid, act.role as SurvivorRole);
        break;
      }
      case 'client_ready': {
        this.engine.markClientReady(pid);
        break;
      }
      case 'input': {
        if (act.input) this.engine.handlePlayerInput(pid, act.input as PlayerInputPayload);
        break;
      }
      case 'interact': {
        this.engine.handleInteract(pid);
        break;
      }
      case 'use_skill': {
        this.engine.handleUseSkill(pid);
        break;
      }
      case 'repel_creature': {
        this.engine.handleRepelCreature(pid);
        break;
      }
      default:
        break;
    }
  }

  private startGuestSyncLoop(): void {
    if (this.syncTimer) clearInterval(this.syncTimer);
    const tickSync = async () => {
      if (this.disposed || this.mode !== 'guest' || !this.roomCode) return;
      if (this.syncInFlight) return;
      this.syncInFlight = true;

      const actions = this.pendingGuestActions.splice(0, this.pendingGuestActions.length);
      if (this.latestGuestInput) {
        actions.push({
          type: 'input',
          playerToken: this.playerToken,
          input: this.latestGuestInput,
        });
        this.latestGuestInput = null;
      }

      try {
        const res = await fetch('/api/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'guest_sync',
            code: this.roomCode,
            playerToken: this.playerToken,
            actions,
            lastEventSeq: this.lastEventSeq,
          }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!data.ok) return;

        if (typeof data.eventSeq === 'number') {
          this.lastEventSeq = Math.max(this.lastEventSeq, data.eventSeq);
        }
        if (data.state) {
          this.callbacks.onRoomState(data.state as RoomStatePayload);
        }
        if (Array.isArray(data.events)) {
          for (const evt of data.events) {
            if (evt) this.callbacks.onGameEvent(evt as GameEventPayload);
          }
        }
      } catch {
        // Retry next tick
      } finally {
        this.syncInFlight = false;
      }
    };

    void tickSync();
    this.syncTimer = setInterval(() => void tickSync(), 160);
  }

  // ==================== PUBLIC ROOM & GAMEPLAY API ====================

  public async checkSession(roomCode: string): Promise<SessionCheckResult> {
    if (this.useSocketMode && this.socket?.connected) {
      return new Promise((resolve) => {
        this.socket!.emit(
          'check_session',
          { roomCode, playerToken: this.playerToken },
          (res: SessionCheckResult) => resolve(res ?? { active: false })
        );
      });
    }
    if (roomCode === 'SOLO') return { active: false };
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'check_session',
          code: roomCode,
          playerToken: this.playerToken,
        }),
      });
      if (!res.ok) return { active: false };
      return (await res.json()) as SessionCheckResult;
    } catch {
      return { active: false };
    }
  }

  public async reconnectRoom(roomCode: string): Promise<RoomActionResult> {
    if (this.useSocketMode && this.socket?.connected) {
      return new Promise((resolve) => {
        this.socket!.emit(
          'reconnect_room',
          { roomCode, playerToken: this.playerToken },
          (res: RoomActionResult) => resolve(res ?? { ok: false, error: 'Reconnect failed.' })
        );
      });
    }

    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reconnect_room',
          code: roomCode,
          playerToken: this.playerToken,
        }),
      });
      const data = await res.json();
      if (!data.ok) return { ok: false, error: data.error || 'Match has already ended.' };

      this.stopServerlessRoom(false);
      this.mode = 'guest';
      this.roomCode = data.code;
      this.lastEventSeq = data.eventSeq ?? 0;
      if (data.state) this.callbacks.onRoomState(data.state);
      this.startGuestSyncLoop();
      return { ok: true, code: data.code, state: data.state };
    } catch {
      return { ok: false, error: 'Could not reconnect.' };
    }
  }

  public abandonSession(roomCode: string): void {
    if (this.useSocketMode && this.socket?.connected) {
      this.socket.emit('abandon_session', { roomCode, playerToken: this.playerToken });
      return;
    }
    if (roomCode && roomCode !== 'SOLO') {
      void fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'leave_room',
          code: roomCode,
          playerToken: this.playerToken,
        }),
      }).catch(() => {});
    }
  }

  public async playSolo(
    playerName: string,
    role: SurvivorRole,
    theme?: LocationTheme
  ): Promise<RoomActionResult> {
    if (this.useSocketMode && this.socket?.connected) {
      return new Promise((resolve) => {
        this.socket!.emit(
          'create_room',
          { playerName, playerToken: this.playerToken },
          (res: RoomActionResult) => {
            if (!res?.ok) {
              resolve(res ?? { ok: false, error: 'Could not start solo match.' });
              return;
            }
            this.socket!.emit('select_role', { role });
            this.socket!.emit('start_game', { theme });
            resolve(res);
          }
        );
      });
    }

    // Pure in-browser Solo + 3 AI Bots (0ms latency, works offline/PWA & on Vercel!)
    this.stopServerlessRoom(true);
    this.mode = 'solo';
    this.roomCode = 'SOLO';
    this.engine = this.spawnLocalEngine('SOLO', false);
    this.engine.addPlayer(this.playerToken, playerName, this.playerToken);
    this.engine.selectRole(this.playerToken, role);
    this.engine.startRound(this.playerToken, theme);
    return { ok: true, code: 'SOLO', state: this.engine.getState() };
  }

  public async createRoom(playerName: string): Promise<RoomActionResult> {
    if (this.useSocketMode && this.socket?.connected) {
      return new Promise((resolve) => {
        this.socket!.emit(
          'create_room',
          { playerName, playerToken: this.playerToken },
          (res: RoomActionResult) => resolve(res ?? { ok: false, error: 'Could not create room.' })
        );
      });
    }

    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_room',
          playerName,
          playerToken: this.playerToken,
          isPublic: false,
        }),
      });
      const rawText = await res.text();
      let data: any = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        return { ok: false, error: `Server error (${res.status}). Check Vercel Function logs.` };
      }
      if (!res.ok || !data?.ok) {
        return { ok: false, error: data?.error || `Could not create room (HTTP ${res.status}).` };
      }

      this.stopServerlessRoom(true);
      this.mode = 'host';
      this.roomCode = data.code;
      this.engine = this.spawnLocalEngine(data.code, true);
      this.engine.addPlayer(this.playerToken, playerName, this.playerToken);
      this.startHostSyncLoop();
      return { ok: true, code: data.code, state: this.engine.getState() };
    } catch {
      return { ok: false, error: 'Network error creating room. Check your connection.' };
    }
  }

  public async findMatch(playerName: string): Promise<RoomActionResult> {
    if (this.useSocketMode && this.socket?.connected) {
      return new Promise((resolve) => {
        this.socket!.emit(
          'find_match',
          { playerName, playerToken: this.playerToken },
          (res: RoomActionResult) => resolve(res ?? { ok: false, error: 'Could not find a match.' })
        );
      });
    }

    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'find_match',
          playerName,
          playerToken: this.playerToken,
        }),
      });
      const rawText = await res.text();
      let data: any = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        return { ok: false, error: `Server error (${res.status}). Check Vercel Function logs.` };
      }
      if (!res.ok || !data?.ok) {
        return { ok: false, error: data?.error || `Could not find a match (HTTP ${res.status}).` };
      }

      this.stopServerlessRoom(true);
      this.roomCode = data.code;

      if (data.isHost) {
        this.mode = 'host';
        this.engine = this.spawnLocalEngine(data.code, true);
        this.engine.addPlayer(this.playerToken, playerName, this.playerToken);
        this.startHostSyncLoop();
        return { ok: true, code: data.code, state: this.engine.getState() };
      } else {
        this.mode = 'guest';
        this.lastEventSeq = data.eventSeq ?? 0;
        if (data.state) this.callbacks.onRoomState(data.state);
        this.startGuestSyncLoop();
        return { ok: true, code: data.code, state: data.state };
      }
    } catch {
      return { ok: false, error: 'Network error finding a match.' };
    }
  }

  public async joinRoom(code: string, playerName: string): Promise<RoomActionResult> {
    if (this.useSocketMode && this.socket?.connected) {
      return new Promise((resolve) => {
        this.socket!.emit(
          'join_room',
          { code, playerName, playerToken: this.playerToken },
          (res: RoomActionResult) => resolve(res ?? { ok: false, error: 'Could not join room.' })
        );
      });
    }

    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'join_room',
          code,
          playerName,
          playerToken: this.playerToken,
        }),
      });
      const rawText = await res.text();
      let data: any = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        return { ok: false, error: `Server error (${res.status}). Check Vercel Function logs.` };
      }
      if (!res.ok || !data?.ok) {
        return { ok: false, error: data?.error || `Room not found (HTTP ${res.status}).` };
      }

      this.stopServerlessRoom(true);
      this.mode = 'guest';
      this.roomCode = data.code;
      this.lastEventSeq = data.eventSeq ?? 0;
      if (data.state) this.callbacks.onRoomState(data.state);
      this.startGuestSyncLoop();
      return { ok: true, code: data.code, state: data.state };
    } catch {
      return { ok: false, error: 'Network error joining room.' };
    }
  }

  public leaveRoom(): void {
    if (this.useSocketMode && this.socket?.connected) {
      this.socket.emit('leave_room');
      return;
    }
    this.stopServerlessRoom(true);
  }

  public selectRole(role: SurvivorRole): void {
    if (this.useSocketMode && this.socket?.connected) {
      this.socket.emit('select_role', { role });
      return;
    }
    if (this.engine) {
      this.engine.selectRole(this.playerToken, role);
    } else if (this.mode === 'guest') {
      this.pendingGuestActions.push({ type: 'select_role', playerToken: this.playerToken, role });
    }
  }

  public startGame(theme?: LocationTheme): void {
    if (this.useSocketMode && this.socket?.connected) {
      this.socket.emit('start_game', { theme });
      return;
    }
    if (this.engine) {
      this.engine.startRound(this.playerToken, theme);
    }
  }

  public clientReady(): void {
    if (this.useSocketMode && this.socket?.connected) {
      this.socket.emit('client_ready');
      return;
    }
    if (this.engine) {
      this.engine.markClientReady(this.playerToken);
    } else if (this.mode === 'guest') {
      this.pendingGuestActions.push({ type: 'client_ready', playerToken: this.playerToken });
    }
  }

  public returnLobby(): void {
    if (this.useSocketMode && this.socket?.connected) {
      this.socket.emit('return_lobby');
      return;
    }
    if (this.engine) {
      this.engine.returnToLobby(this.playerToken);
    }
  }

  public sendInput(input: PlayerInputPayload): void {
    if (this.useSocketMode && this.socket?.connected) {
      this.socket.emit('player_input', input);
      return;
    }
    if (this.engine) {
      this.engine.handlePlayerInput(this.playerToken, input);
    } else if (this.mode === 'guest') {
      this.latestGuestInput = input;
    }
  }

  public interact(): void {
    if (this.useSocketMode && this.socket?.connected) {
      this.socket.emit('interact');
      return;
    }
    if (this.engine) {
      this.engine.handleInteract(this.playerToken);
    } else if (this.mode === 'guest') {
      this.pendingGuestActions.push({ type: 'interact', playerToken: this.playerToken });
    }
  }

  public useSkill(): void {
    if (this.useSocketMode && this.socket?.connected) {
      this.socket.emit('use_skill');
      return;
    }
    if (this.engine) {
      this.engine.handleUseSkill(this.playerToken);
    } else if (this.mode === 'guest') {
      this.pendingGuestActions.push({ type: 'use_skill', playerToken: this.playerToken });
    }
  }

  public repelCreature(): void {
    if (this.useSocketMode && this.socket?.connected) {
      this.socket.emit('repel_creature');
      return;
    }
    if (this.engine) {
      this.engine.handleRepelCreature(this.playerToken);
    } else if (this.mode === 'guest') {
      this.pendingGuestActions.push({ type: 'repel_creature', playerToken: this.playerToken });
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.stopServerlessRoom(true);
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }
}
