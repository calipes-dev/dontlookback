import { io, Socket } from 'socket.io-client';
import { GameEngine } from '@shared/GameEngine';
import {
  applyCompactTick,
  applyWorldDelta,
  CompactTickPayload,
  needsFullKeyframe,
  packCompactTick,
  WorldObjectsDelta,
} from '@shared/netSync';
import {
  GameEventPayload,
  LocationTheme,
  PlayerInputPayload,
  PlayerState,
  RoomStatePayload,
  SkillCheckOutcome,
  SurvivorRole,
} from '@shared/types';
import { buildRtcConfig } from './iceConfig';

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
  onPingChange: (pingMs: number | null) => void;
  onServerRegion?: (region: string | null) => void;
  onServerStatus?: (status: 'ready' | 'waking' | 'connecting') => void;
  onRoomState: (state: RoomStatePayload) => void;
  onGameEvent: (evt: GameEventPayload) => void;
  onVoiceSignal?: (fromPeerId: string, payload: Record<string, unknown>) => void;
  onRoomClosed?: (reason: string) => void;
}

type ServerlessRole = 'none' | 'solo' | 'host' | 'guest';

interface HostPeer {
  pc: RTCPeerConnection;
  gameCh: RTCDataChannel | null;
  ctrlCh: RTCDataChannel | null;
  pendingIce: RTCIceCandidateInit[];
}

const RTC_CONFIG: RTCConfiguration = buildRtcConfig();

/**
 * Real-Time Unified Game Client:
 * 1. Dedicated Authoritative Game Server (Render Free Singapore Socket.IO or Cloudflare Workers/DO):
 *    Every player — including the room creator — connects directly over persistent WebSockets,
 *    so each player's ping depends solely on their own WiFi / 4G / 5G speed!
 * 2. Silent auto-wake & patient cold-start reconnect for Render Free instances.
 * 3. Instant 0ms in-browser Solo + 3 AI Bots (zero waiting even if free server is asleep!).
 * 4. Emergency Vercel + Neon + WebRTC P2P fallback when no dedicated `VITE_SERVER_URL` is set.
 */
export class GameClient {
  private callbacks: GameClientCallbacks;
  private playerToken: string;
  private socket: Socket | null = null;
  private useSocketMode = false;
  private dedicatedSocketUrl: string | null = null;
  private wakeTimer: ReturnType<typeof setInterval> | null = null;
  private activeSocketRoomCode: string | null = null;
  private activeSocketPhase: RoomStatePayload['phase'] | null = null;
  private socketSavedScoreKey = '';

  // Dedicated Cloudflare Workers + Durable Objects native WebSocket mode
  private useWorkerMode = false;
  private workerBaseUrl: string | null = null;
  private workerWs: WebSocket | null = null;
  private workerRoomCode: string | null = null;
  private workerIntentionalClose = false;
  private workerReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private workerReconnectAttempts = 0;
  private workerProbePromise: Promise<void> | null = null;
  private workerSavedScoreKey = '';
  private lastWorkerPhase: RoomStatePayload['phase'] | null = null;

  // Serverless / In-Browser Engine + WebRTC P2P state
  private mode: ServerlessRole = 'none';
  private engine: GameEngine | null = null;
  private roomCode: string | null = null;
  private pendingHostEvents: GameEventPayload[] = [];
  private pendingHostSignals: Record<string, unknown>[] = [];
  private pendingGuestActions: Record<string, unknown>[] = [];
  private pendingGuestRoles = new Map<string, SurvivorRole>();
  private lastJoinedPlayerName = 'Survivor';
  private lastSelectedRole: SurvivorRole | null = null;
  private latestGuestInput: PlayerInputPayload | null = null;
  private lastEventSeq = 0;
  private lastSignalSeq = 0;
  private syncTimeout: ReturnType<typeof setTimeout> | null = null;
  private iceFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private syncInFlight = false;
  private syncUrgent = false;
  private syncGen = 0;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private smoothedPing: number | null = null;
  private pingSamples: number[] = [];
  private disposed = false;

  // Compact single-MTU delta state (host sender + guest/socket/worker receiver)
  private lastHostBroadcastState: RoomStatePayload | null = null;
  private hostTickSeq = 0;
  private hostTicksSinceKeyframe = 0;
  private lastReceivedState: RoomStatePayload | null = null;
  private lastReceivedTickSeq = 0;

  // WebRTC Peer-to-Peer Real-Time Channels
  private hostPeers = new Map<string, HostPeer>();
  private earlyHostIce = new Map<string, RTCIceCandidateInit[]>();
  private guestPc: RTCPeerConnection | null = null;
  private guestGameCh: RTCDataChannel | null = null;
  private guestCtrlCh: RTCDataChannel | null = null;
  private guestPendingIce: RTCIceCandidateInit[] = [];
  private guestRtcOpen = false;
  private guestRtcRetries = 0;
  private guestRtcWatchdog: ReturnType<typeof setTimeout> | null = null;
  private guestRtcRetryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(playerToken: string, callbacks: GameClientCallbacks) {
    this.playerToken = playerToken;
    this.callbacks = callbacks;

    const explicitServerUrl = import.meta.env.VITE_SERVER_URL?.trim().replace(/\/+$/, '');
    const explicitTransport = import.meta.env.VITE_SERVER_TRANSPORT?.trim().toLowerCase();
    const isLocalHost =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

    if (explicitServerUrl) {
      const looksLikeRender =
        explicitTransport === 'socketio' || /\.onrender\.com($|\/|:)/i.test(explicitServerUrl);
      const looksLikeWorker =
        explicitTransport === 'worker' || /\.workers\.dev($|\/|:)/i.test(explicitServerUrl);
      if (looksLikeRender) {
        this.initSocketWithFallback(explicitServerUrl, true);
      } else if (looksLikeWorker) {
        queueMicrotask(() => {
          if (!this.disposed) this.activateWorkerMode(explicitServerUrl);
        });
      } else {
        // Probe /api/health to detect custom-domain Cloudflare Worker vs dedicated Node Socket.IO server
        this.workerProbePromise = this.probeAndInitServer(explicitServerUrl);
      }
    } else if (isLocalHost) {
      this.initSocketWithFallback(undefined, false);
    } else {
      // Defer activation to next microtask so `const client = new GameClient(...)` ALWAYS finishes initializing
      // before callbacks like onConnectedChange run (prevents TDZ ReferenceError on Vercel!)
      queueMicrotask(() => {
        if (!this.disposed) this.activateServerlessMode();
      });
    }
  }

  public getLocalId(): string {
    if (this.mode === 'solo' || this.useWorkerMode) return this.playerToken;
    if (this.useSocketMode && this.socket?.id) return this.socket.id;
    return this.playerToken;
  }

  private reportPingSample(rawMs: number, resetBaseline = false): void {
    const sample = Math.max(1, Math.min(2500, Math.round(rawMs)));
    if (resetBaseline || this.smoothedPing === null) {
      this.pingSamples = [sample];
      this.smoothedPing = sample;
    } else {
      // Sliding 6-sample window: average of 2 lowest samples filters out browser render-frame
      // pauses (+16-35ms main-thread stalls) so ping reflects true network RTT like AAA games!
      this.pingSamples.push(sample);
      if (this.pingSamples.length > 6) this.pingSamples.shift();
      const sorted = [...this.pingSamples].sort((a, b) => a - b);
      const filtered =
        sorted.length >= 2 ? Math.round((sorted[0] + sorted[1]) * 0.5) : sorted[0];
      const delta = filtered - this.smoothedPing;
      const alpha = delta < 0 ? 0.55 : 0.3;
      this.smoothedPing = Math.max(1, Math.round(this.smoothedPing + delta * alpha));
    }
    this.callbacks.onPingChange(this.smoothedPing);
  }

  private handleIncomingFullState(state: RoomStatePayload, seq?: number): void {
    this.lastReceivedState = state;
    if (typeof seq === 'number' && seq > this.lastReceivedTickSeq) {
      this.lastReceivedTickSeq = seq;
    } else if (state.phase !== 'playing') {
      this.lastReceivedTickSeq = 0;
    }
    this.callbacks.onRoomState(state);
  }

  private handleIncomingCompactTick(tick: CompactTickPayload): void {
    if (!tick || typeof tick.seq !== 'number') return;
    // Discard out-of-order UDP packets so jitter NEVER snaps players backward!
    if (tick.seq <= this.lastReceivedTickSeq) return;
    const merged = applyCompactTick(this.lastReceivedState, tick);
    if (!merged) return;
    this.lastReceivedTickSeq = tick.seq;
    this.lastReceivedState = merged;
    this.callbacks.onRoomState(merged);
  }

  private handleIncomingWorldDelta(delta: WorldObjectsDelta): void {
    if (!this.lastReceivedState || !delta) return;
    this.lastReceivedState = applyWorldDelta(this.lastReceivedState, delta);
    this.callbacks.onRoomState(this.lastReceivedState);
  }

  private stopWakePings(): void {
    if (this.wakeTimer) {
      clearInterval(this.wakeTimer);
      this.wakeTimer = null;
    }
  }

  /**
   * Silently pings Render's /api/health endpoint the instant the Main Menu opens
   * so a sleeping Render Free Singapore container wakes up in the background!
   */
  private startWakePings(serverUrl: string): void {
    this.stopWakePings();
    const wakeOnce = async () => {
      if (this.disposed || this.socket?.connected) {
        this.stopWakePings();
        return;
      }
      try {
        const res = await fetch(`${serverUrl}/api/health`, { method: 'GET', cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json().catch(() => null)) as {
            region?: string;
            online?: number;
          } | null;
          if (data?.region) this.callbacks.onServerRegion?.(data.region);
          if (typeof data?.online === 'number') {
            this.callbacks.onOnlineCount(Math.max(1, data.online));
          }
          // Server is awake — nudge Socket.IO immediately!
          if (this.socket && !this.socket.connected) {
            this.socket.connect();
          }
        }
      } catch {
        // Still booting (Render Free cold start takes ~20-45s); retry shortly
      }
    };
    void wakeOnce();
    this.wakeTimer = setInterval(() => void wakeOnce(), 4500);
  }

  private initSocketWithFallback(serverUrl?: string, isDedicated = false): void {
    if (isDedicated && serverUrl) {
      this.dedicatedSocketUrl = serverUrl;
      this.useSocketMode = true;
      queueMicrotask(() => {
        if (!this.disposed && !this.socket?.connected) {
          this.callbacks.onServerStatus?.('waking');
        }
      });
      this.startWakePings(serverUrl);
    }

    // Use pure WebSocket transport immediately on dedicated servers to eliminate HTTP long-polling overhead!
    // Automatically add polling fallback ONLY if WebSocket handshake fails repeatedly (strict corporate firewall).
    const opts = {
      transports: (isDedicated ? ['websocket'] : ['websocket', 'polling']) as ('websocket' | 'polling')[],
      upgrade: true,
      reconnection: true,
      reconnectionAttempts: isDedicated ? Infinity : 4,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 3000,
      timeout: isDedicated ? 20000 : 4000,
    };
    const socket = serverUrl ? io(serverUrl, opts) : io(opts);
    this.socket = socket;

    let wsConnectErrors = 0;
    socket.on('connect_error', () => {
      if (!isDedicated || socket.connected) return;
      wsConnectErrors++;
      // After 4 failed pure-WS attempts, allow polling upgrade fallback just in case a firewall blocks raw WS
      if (wsConnectErrors === 4 && socket.io?.opts) {
        socket.io.opts.transports = ['websocket', 'polling'];
      }
    });

    const fallbackTimer = isDedicated
      ? null
      : window.setTimeout(() => {
          if (!this.useSocketMode && !this.disposed) {
            socket.disconnect();
            this.socket = null;
            this.activateServerlessMode();
          }
        }, 5000);

    socket.on('connect', () => {
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
      wsConnectErrors = 0;
      this.stopWakePings();
      this.useSocketMode = true;
      this.smoothedPing = null;
      this.callbacks.onServerStatus?.('ready');
      this.callbacks.onConnectedChange(true, socket.id ?? this.playerToken);
      this.startSocketPingLoop();

      // Seamless auto-reconnect if mobile player switched WiFi -> 5G mid-match!
      if (
        this.activeSocketRoomCode &&
        (this.activeSocketPhase === 'playing' || this.activeSocketPhase === 'loading')
      ) {
        const codeToRestore = this.activeSocketRoomCode;
        socket.emit(
          'reconnect_room',
          { roomCode: codeToRestore, playerToken: this.playerToken },
          (res: RoomActionResult) => {
            if (res?.ok && res.state) {
              this.handleIncomingFullState(res.state);
            }
          }
        );
      }
    });

    socket.on('disconnect', () => {
      if (this.useSocketMode) {
        this.smoothedPing = null;
        this.callbacks.onServerStatus?.('connecting');
        this.callbacks.onConnectedChange(false, null);
        this.callbacks.onPingChange(null);
      }
    });

    socket.on('q', (ts: number) => {
      if (this.useSocketMode && typeof ts === 'number') {
        this.reportPingSample(performance.now() - ts);
      }
    });

    socket.on('server_info', (info: { region?: string }) => {
      if (this.useSocketMode && info?.region) {
        this.callbacks.onServerRegion?.(info.region);
      }
    });

    socket.on('online_count', (count: number) => {
      if (this.useSocketMode) this.callbacks.onOnlineCount(count);
    });

    socket.on('room_state', (state: RoomStatePayload) => {
      if (!this.useSocketMode) return;
      const prevPhase = this.activeSocketPhase;
      this.activeSocketRoomCode = state.code;
      this.activeSocketPhase = state.phase;
      this.handleIncomingFullState(state);

      // Host client idempotently mirrors finished match scores to Vercel /api/leaderboard
      // so high scores always save even if DATABASE_URL isn't duplicated on Render!
      if (prevPhase === 'playing' && state.phase === 'ended') {
        const myId = this.getLocalId();
        const me = state.players.find((p) => p.id === myId);
        const scoreKey = `${state.code}:${state.mapSeed}:${Math.round(state.timeRemaining)}`;
        if (me?.isHost && scoreKey !== this.socketSavedScoreKey) {
          this.socketSavedScoreKey = scoreKey;
          const finishedSeconds = Math.max(0, Math.round(state.roundDuration - state.timeRemaining));
          void this.postLeaderboard(state.players, finishedSeconds);
        }
      }
    });

    socket.on('room_tick', (tick: CompactTickPayload) => {
      if (this.useSocketMode) this.handleIncomingCompactTick(tick);
    });

    socket.on('world_delta', (delta: WorldObjectsDelta) => {
      if (this.useSocketMode) this.handleIncomingWorldDelta(delta);
    });

    socket.on('game_event', (evt: GameEventPayload) => {
      if (this.useSocketMode) this.callbacks.onGameEvent(evt);
    });

    socket.on('room_closed', (data: { reason?: string }) => {
      if (!this.useSocketMode) return;
      this.activeSocketRoomCode = null;
      this.activeSocketPhase = null;
      this.callbacks.onRoomClosed?.(data?.reason || 'Room closed.');
    });

    socket.on('voice_signal', (data: { from: string; payload: Record<string, unknown> }) => {
      if (this.useSocketMode && data?.from) {
        this.callbacks.onVoiceSignal?.(data.from, data.payload);
      }
    });
  }

  private startSocketPingLoop(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    const measure = () => {
      if (this.disposed || !this.useSocketMode || !this.socket?.connected) return;
      // Ultra-light raw WebSocket echo ('p' -> 'q'), zero ack serialization overhead!
      this.socket.volatile.emit('p', performance.now());
    };
    measure();
    // 2 quick warmup pings lock onto the real network RTT floor within 0.8s instead of waiting on a handshake spike
    window.setTimeout(measure, 350);
    window.setTimeout(measure, 750);
    this.pingTimer = setInterval(measure, 1500);
  }

  // ==================== CLOUDFLARE WORKER + DURABLE OBJECTS MODE ====================

  private async probeAndInitServer(serverUrl: string): Promise<void> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2500);
    try {
      const res = await fetch(`${serverUrl}/api/health`, {
        method: 'GET',
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      if (this.disposed) return;
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          engine?: string;
          colo?: string;
          region?: string;
          online?: number;
        } | null;
        if (data?.engine === 'cloudflare-do') {
          this.activateWorkerMode(serverUrl, data.colo ?? null, data.online);
          return;
        }
        if (data?.region) this.callbacks.onServerRegion?.(data.region);
      }
    } catch {
      window.clearTimeout(timer);
    }
    if (!this.disposed) {
      this.initSocketWithFallback(serverUrl, true);
    }
  }

  private activateWorkerMode(baseUrl: string, initialColo?: string | null, initialOnline?: number): void {
    this.useWorkerMode = true;
    this.useSocketMode = false;
    this.workerBaseUrl = baseUrl;
    this.smoothedPing = null;
    this.callbacks.onConnectedChange(true, this.playerToken);
    if (initialColo) this.callbacks.onServerRegion?.(initialColo);
    if (typeof initialOnline === 'number') {
      this.callbacks.onOnlineCount(Math.max(1, initialOnline));
    }
    this.startWorkerHeartbeat();
  }

  private startWorkerHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    const beat = async () => {
      if (this.disposed || !this.useWorkerMode || !this.workerBaseUrl) return;
      try {
        const res = await fetch(`${this.workerBaseUrl}/api/heartbeat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerToken: this.playerToken }),
        });
        if (!res.ok) return;
        const data = (await res.json().catch(() => null)) as {
          onlineCount?: number;
          colo?: string;
        } | null;
        if (typeof data?.onlineCount === 'number') {
          this.callbacks.onOnlineCount(Math.max(1, data.onlineCount));
        }
        if (data?.colo) {
          this.callbacks.onServerRegion?.(data.colo);
        }
      } catch {
        // Temporary network blip; retry next interval
      }
    };
    void beat();
    this.heartbeatTimer = setInterval(() => void beat(), 20000);
  }

  private toWorkerWsUrl(pathWithQuery: string): string {
    const base = (this.workerBaseUrl || '').replace(/\/+$/, '');
    const wsBase = base.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
    return `${wsBase}${pathWithQuery}`;
  }

  private startWorkerPingLoop(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    const sendPing = () => {
      if (this.disposed || !this.useWorkerMode || this.workerWs?.readyState !== WebSocket.OPEN) return;
      try {
        this.workerWs.send(JSON.stringify({ t: 'ping', ts: performance.now() }));
      } catch {
        // ignore
      }
    };
    sendPing();
    // 2.5s interval keeps ping live while using almost zero Workers Free Tier incoming WS quota
    this.pingTimer = setInterval(sendPing, 2500);
  }

  private sendWorker(payload: Record<string, unknown>, volatile = false): boolean {
    const ws = this.workerWs;
    if (!this.useWorkerMode || !ws || ws.readyState !== WebSocket.OPEN) return false;
    // Drop volatile input ticks when mobile upload link is congested so movement never lags behind
    if (volatile && ws.bufferedAmount > 8192) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  private clearWorkerReconnectTimer(): void {
    if (this.workerReconnectTimer) {
      clearTimeout(this.workerReconnectTimer);
      this.workerReconnectTimer = null;
    }
  }

  private stopWorkerRoom(sendLeave = false): void {
    this.clearWorkerReconnectTimer();
    this.workerReconnectAttempts = 0;
    if (this.pingTimer && this.useWorkerMode) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    const ws = this.workerWs;
    this.workerWs = null;
    this.workerRoomCode = null;
    this.lastWorkerPhase = null;
    this.lastReceivedState = null;
    this.lastReceivedTickSeq = 0;
    this.smoothedPing = null;
    if (ws) {
      this.workerIntentionalClose = true;
      try {
        if (sendLeave && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ t: 'leave_room' }));
        }
        ws.close(1000, 'Left room');
      } catch {
        // ignore
      }
    }
  }

  private scheduleWorkerAutoReconnect(): void {
    if (this.disposed || !this.useWorkerMode || !this.workerRoomCode) return;
    if (this.workerReconnectTimer) return;
    if (this.workerReconnectAttempts >= 6) {
      this.stopWorkerRoom(false);
      this.callbacks.onRoomClosed?.('Connection to game server lost. Check your WiFi/data and try again.');
      return;
    }

    const code = this.workerRoomCode;
    const reconnectMode: 'reconnect' | 'join' =
      this.lastWorkerPhase === 'playing' || this.lastWorkerPhase === 'loading'
        ? 'reconnect'
        : 'join';
    const delayMs = Math.min(5000, 650 + this.workerReconnectAttempts * 750);
    this.workerReconnectAttempts++;

    this.workerReconnectTimer = setTimeout(() => {
      this.workerReconnectTimer = null;
      if (this.disposed || !this.useWorkerMode || this.workerRoomCode !== code) return;
      void this.connectWorkerRoom(code, reconnectMode, this.lastJoinedPlayerName, true).then((res) => {
        if (!res.ok) {
          if (res.error === 'Match has already ended.' || res.error === 'Room not found.') {
            this.stopWorkerRoom(false);
            this.callbacks.onRoomClosed?.(res.error);
          } else {
            this.scheduleWorkerAutoReconnect();
          }
        }
      });
    }, delayMs);
  }

  private connectWorkerRoom(
    code: string,
    mode: 'create' | 'matchmaking' | 'join' | 'reconnect',
    playerName: string,
    isAutoReconnect = false
  ): Promise<RoomActionResult> {
    const cleanCode = code.trim().toUpperCase();
    if (!this.workerBaseUrl || !cleanCode) {
      return Promise.resolve({ ok: false, error: 'Game server URL is not configured.' });
    }

    // Stop any local solo room or prior worker socket before connecting
    if (!isAutoReconnect) {
      this.stopServerlessRoom(false);
      this.stopWorkerRoom(true);
    } else if (this.workerWs) {
      this.workerIntentionalClose = true;
      try {
        this.workerWs.close(1000, 'Reconnecting');
      } catch {
        // ignore
      }
      this.workerWs = null;
    }

    const params = new URLSearchParams({
      mode,
      token: this.playerToken,
      name: playerName.trim().slice(0, 20) || 'Survivor',
    });
    const wsUrl = this.toWorkerWsUrl(`/ws/room/${encodeURIComponent(cleanCode)}?${params.toString()}`);

    return new Promise((resolve) => {
      let settled = false;
      const finish = (res: RoomActionResult) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        resolve(res);
      };

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        finish({ ok: false, error: 'Could not open WebSocket connection to game server.' });
        return;
      }

      this.workerWs = ws;
      this.workerRoomCode = cleanCode;
      this.workerIntentionalClose = false;

      const timeoutId = window.setTimeout(() => {
        if (this.workerWs === ws) {
          this.workerIntentionalClose = true;
          try {
            ws.close();
          } catch {
            // ignore
          }
          this.workerWs = null;
        }
        finish({ ok: false, error: 'Connection to game server timed out. Please try again.' });
      }, 9000);

      ws.onmessage = (ev) => {
        if (this.workerWs !== ws) return;
        let msg: any;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }

        if (msg.t === 'joined' && msg.state) {
          this.workerReconnectAttempts = 0;
          this.clearWorkerReconnectTimer();
          this.smoothedPing = null;
          if (msg.colo) this.callbacks.onServerRegion?.(String(msg.colo));
          this.startWorkerPingLoop();
          const st = msg.state as RoomStatePayload;
          this.lastWorkerPhase = st.phase;
          this.handleIncomingFullState(st, typeof msg.seq === 'number' ? msg.seq : undefined);
          finish({ ok: true, code: msg.code || cleanCode, state: st });
          return;
        }

        if (msg.t === 'err') {
          this.workerIntentionalClose = true;
          if (!isAutoReconnect) {
            this.workerRoomCode = null;
          }
          finish({ ok: false, error: String(msg.error || 'Could not join room.') });
          return;
        }

        if (msg.t === 'u' && msg.d) {
          this.handleIncomingCompactTick(msg.d as CompactTickPayload);
        } else if (msg.t === 'w' && msg.d) {
          this.handleIncomingWorldDelta(msg.d as WorldObjectsDelta);
        } else if (msg.t === 's' && msg.d) {
          const st = msg.d as RoomStatePayload;
          const prevPhase = this.lastWorkerPhase;
          this.lastWorkerPhase = st.phase;
          this.handleIncomingFullState(st, typeof msg.seq === 'number' ? msg.seq : undefined);

          // Host client mirrors finished match scores to Vercel /api/leaderboard (idempotent Neon upsert)
          if (prevPhase === 'playing' && st.phase === 'ended') {
            const me = st.players.find((p) => p.id === this.playerToken);
            const scoreKey = `${st.code}:${st.mapSeed}:${Math.round(st.timeRemaining)}`;
            if (me?.isHost && scoreKey !== this.workerSavedScoreKey) {
              this.workerSavedScoreKey = scoreKey;
              const finishedSeconds = Math.max(0, Math.round(st.roundDuration - st.timeRemaining));
              void this.postLeaderboard(st.players, finishedSeconds);
            }
          }
        } else if (msg.t === 'e' && msg.d) {
          this.callbacks.onGameEvent(msg.d as GameEventPayload);
        } else if (msg.t === 'v' && msg.from && msg.payload) {
          this.callbacks.onVoiceSignal?.(String(msg.from), msg.payload);
        } else if (msg.t === 'pong' && typeof msg.ts === 'number') {
          this.reportPingSample(performance.now() - msg.ts);
        }
      };

      ws.onerror = () => {
        if (this.workerWs !== ws) return;
        if (!settled) {
          finish({ ok: false, error: 'Could not reach dedicated game server.' });
        }
      };

      ws.onclose = (ev) => {
        if (this.workerWs !== ws) return;
        this.workerWs = null;
        if (this.pingTimer && this.useWorkerMode) {
          clearInterval(this.pingTimer);
          this.pingTimer = null;
        }
        if (!settled) {
          finish({ ok: false, error: ev.reason || 'Disconnected from game server.' });
          return;
        }
        if (this.workerIntentionalClose || ev.code === 1000 || ev.code === 4000 || ev.code === 4001) {
          return;
        }
        // Unexpected drop (e.g., WiFi -> 5G switch mid-match): auto-reconnect seamlessly!
        this.scheduleWorkerAutoReconnect();
      };
    });
  }

  private async waitForServerReady(): Promise<'worker' | 'socket' | 'serverless'> {
    if (this.workerProbePromise) {
      await this.workerProbePromise;
      this.workerProbePromise = null;
    }
    if (this.useWorkerMode) return 'worker';
    if (await this.waitForSocketIfConnecting()) return 'socket';
    return 'serverless';
  }

  private activateServerlessMode(): void {
    this.useSocketMode = false;
    this.smoothedPing = null;
    this.callbacks.onConnectedChange(true, this.playerToken);
    this.callbacks.onPingChange(1);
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
        // Offline / PWA mode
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
      // Ignore if offline
    }
  }

  // ==================== WEBRTC REAL-TIME P2P LAYER ====================

  private clearGuestRtcTimers(): void {
    if (this.guestRtcWatchdog) {
      clearTimeout(this.guestRtcWatchdog);
      this.guestRtcWatchdog = null;
    }
    if (this.guestRtcRetryTimer) {
      clearTimeout(this.guestRtcRetryTimer);
      this.guestRtcRetryTimer = null;
    }
  }

  private scheduleIceFlush(): void {
    if (this.disposed || this.useSocketMode) return;
    if (this.iceFlushTimer) return;
    this.iceFlushTimer = setTimeout(() => {
      this.iceFlushTimer = null;
      this.flushSyncSoon();
    }, 28);
  }

  private closeAllWebRTC(): void {
    this.clearGuestRtcTimers();
    if (this.iceFlushTimer) {
      clearTimeout(this.iceFlushTimer);
      this.iceFlushTimer = null;
    }
    for (const peer of this.hostPeers.values()) {
      try {
        peer.gameCh?.close();
        peer.ctrlCh?.close();
        peer.pc.close();
      } catch {
        // ignore
      }
    }
    this.hostPeers.clear();
    this.earlyHostIce.clear();

    if (this.guestPc) {
      try {
        this.guestGameCh?.close();
        this.guestCtrlCh?.close();
        this.guestPc.close();
      } catch {
        // ignore
      }
      this.guestPc = null;
      this.guestGameCh = null;
      this.guestCtrlCh = null;
      this.guestPendingIce = [];
      this.guestRtcOpen = false;
    }

    if (this.pingTimer && !this.useSocketMode) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleGuestRtcRetry(delayMs?: number): void {
    if (this.disposed || this.mode !== 'guest' || !this.roomCode) return;
    if (this.guestRtcOpen || this.guestRtcRetries >= 6) return;
    if (this.guestRtcRetryTimer) return;
    const wait = delayMs ?? Math.min(10000, 2200 + this.guestRtcRetries * 1800);
    this.guestRtcRetries++;
    this.guestRtcRetryTimer = setTimeout(() => {
      this.guestRtcRetryTimer = null;
      if (!this.disposed && this.mode === 'guest' && this.roomCode && !this.guestRtcOpen) {
        this.initGuestWebRTC(true);
      }
    }, wait);
  }

  /** Guest initiates direct/TURN-relayed UDP WebRTC connection to the Host right after joining! */
  private initGuestWebRTC(isRetry = false): void {
    if (typeof RTCPeerConnection === 'undefined') return;
    if (!isRetry) this.guestRtcRetries = 0;
    this.closeAllWebRTC();

    try {
      const pc = new RTCPeerConnection(RTC_CONFIG);
      this.guestPc = pc;
      this.guestPendingIce = [];
      this.guestRtcOpen = false;

      // Unordered 0-retransmit UDP channel for ultra-low-latency single-MTU positions & delta ticks
      const gameCh = pc.createDataChannel('game', { ordered: false, maxRetransmits: 0 });
      // Reliable ordered channel for keyframes, world deltas, role picks, interact/skill/events/ping
      const ctrlCh = pc.createDataChannel('ctrl', { ordered: true });
      this.guestGameCh = gameCh;
      this.guestCtrlCh = ctrlCh;

      const updateOpen = () => {
        if (this.guestPc !== pc) return;
        const wasOpen = this.guestRtcOpen;
        const open = gameCh.readyState === 'open' || ctrlCh.readyState === 'open';
        this.guestRtcOpen = open;
        if (open) {
          this.clearGuestRtcTimers();
          this.guestRtcRetries = 0;
          if (!wasOpen) {
            // Reset ping baseline immediately when switching from slow HTTP to fast WebRTC!
            this.smoothedPing = null;
            this.startGuestRtcPingLoop();
          }
          // Ensure host has our join & latest role immediately over reliable ctrlCh!
          if (ctrlCh.readyState === 'open') {
            try {
              ctrlCh.send(
                JSON.stringify({
                  t: 'a',
                  d: {
                    type: 'join',
                    playerToken: this.playerToken,
                    playerName: this.lastJoinedPlayerName,
                  },
                })
              );
              if (this.lastSelectedRole) {
                ctrlCh.send(
                  JSON.stringify({
                    t: 'a',
                    d: {
                      type: 'select_role',
                      playerToken: this.playerToken,
                      role: this.lastSelectedRole,
                    },
                  })
                );
              }
            } catch {
              // ignore
            }
          }
        } else if (wasOpen) {
          // Lost WebRTC channel — kick HTTP fallback immediately & attempt seamless recovery!
          this.flushSyncSoon();
          this.scheduleGuestRtcRetry(2000);
        }
      };

      const handleMsg = (ev: MessageEvent) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.t === 'u' && msg.d) {
            this.handleIncomingCompactTick(msg.d as CompactTickPayload);
          } else if (msg.t === 'w' && msg.d) {
            this.handleIncomingWorldDelta(msg.d as WorldObjectsDelta);
          } else if (msg.t === 's' && msg.d) {
            this.handleIncomingFullState(msg.d as RoomStatePayload, msg.seq);
          } else if (msg.t === 'e' && msg.d) {
            this.callbacks.onGameEvent(msg.d as GameEventPayload);
          } else if (msg.t === 'v' && msg.from && msg.payload) {
            this.callbacks.onVoiceSignal?.(String(msg.from), msg.payload);
          } else if (msg.t === 'pong' && typeof msg.ts === 'number') {
            this.reportPingSample(performance.now() - msg.ts);
          }
        } catch {
          // ignore malformed packet
        }
      };

      gameCh.onopen = updateOpen;
      gameCh.onclose = updateOpen;
      gameCh.onmessage = handleMsg;
      ctrlCh.onopen = updateOpen;
      ctrlCh.onclose = updateOpen;
      ctrlCh.onmessage = handleMsg;

      pc.onicecandidate = (e) => {
        if (this.guestPc !== pc) return;
        if (e.candidate) {
          this.pendingGuestActions.push({
            type: 'rtc_ice',
            playerToken: this.playerToken,
            candidate: e.candidate.toJSON(),
          });
          this.scheduleIceFlush();
        }
      };

      pc.onconnectionstatechange = () => {
        if (this.guestPc !== pc) return;
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          this.guestRtcOpen = false;
          this.flushSyncSoon();
          this.scheduleGuestRtcRetry(1800);
        } else if (pc.connectionState === 'disconnected') {
          // Give ICE 2.5s to self-heal before re-offering
          if (!this.guestRtcRetryTimer) {
            this.scheduleGuestRtcRetry(2500);
          }
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (this.guestPc !== pc) return;
        if (pc.iceConnectionState === 'failed') {
          this.guestRtcOpen = false;
          this.flushSyncSoon();
          this.scheduleGuestRtcRetry(1600);
        }
      };

      // Watchdog: if initial NAT punch/TURN takes too long (>6.5s), automatically retry offer!
      this.guestRtcWatchdog = setTimeout(() => {
        this.guestRtcWatchdog = null;
        if (!this.disposed && this.mode === 'guest' && this.guestPc === pc && !this.guestRtcOpen) {
          this.scheduleGuestRtcRetry(1000);
        }
      }, 6500);

      void (async () => {
        const offer = await pc.createOffer();
        if (this.guestPc !== pc) return;
        await pc.setLocalDescription(offer);
        this.pendingGuestActions.push({
          type: 'rtc_offer',
          playerToken: this.playerToken,
          sdp: offer,
        });
        this.flushSyncSoon();
      })().catch(() => {
        this.scheduleGuestRtcRetry(2500);
      });
    } catch {
      this.scheduleGuestRtcRetry(3000);
    }
  }

  private startGuestRtcPingLoop(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    const sendPing = () => {
      if (this.disposed || this.mode !== 'guest') return;
      const ch =
        this.guestGameCh?.readyState === 'open'
          ? this.guestGameCh
          : this.guestCtrlCh?.readyState === 'open'
          ? this.guestCtrlCh
          : null;
      if (ch) {
        try {
          ch.send(JSON.stringify({ t: 'ping', ts: performance.now() }));
        } catch {
          // ignore
        }
      }
    };
    sendPing();
    this.pingTimer = setInterval(sendPing, 1500);
  }

  private async handleGuestHostSignal(sig: any): Promise<void> {
    if (!sig) return;
    if (sig.type === 'voice_sig' && sig.from && sig.payload) {
      this.callbacks.onVoiceSignal?.(String(sig.from), sig.payload);
      return;
    }
    if (!this.guestPc) return;
    try {
      if (sig.type === 'rtc_answer' && sig.sdp && !this.guestPc.currentRemoteDescription) {
        await this.guestPc.setRemoteDescription(new RTCSessionDescription(sig.sdp));
        for (const cand of this.guestPendingIce) {
          await this.guestPc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        this.guestPendingIce = [];
      } else if (sig.type === 'rtc_ice' && sig.candidate) {
        if (this.guestPc.remoteDescription) {
          await this.guestPc.addIceCandidate(new RTCIceCandidate(sig.candidate)).catch(() => {});
        } else {
          this.guestPendingIce.push(sig.candidate);
        }
      }
    } catch {
      // Ignore signaling race; watchdog/HTTP fallback remains active
    }
  }

  /** Host accepts a Guest's WebRTC offer and opens direct/TURN-relayed real-time channels! */
  private async handleHostRtcOffer(guestId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined') return;
    const prev = this.hostPeers.get(guestId);
    if (prev) {
      try {
        prev.pc.close();
      } catch {
        // ignore
      }
      this.hostPeers.delete(guestId);
    }

    try {
      const pc = new RTCPeerConnection(RTC_CONFIG);
      const earlyIce = this.earlyHostIce.get(guestId) ?? [];
      this.earlyHostIce.delete(guestId);
      const peer: HostPeer = { pc, gameCh: null, ctrlCh: null, pendingIce: earlyIce };
      this.hostPeers.set(guestId, peer);

      pc.onicecandidate = (e) => {
        if (this.hostPeers.get(guestId)?.pc !== pc) return;
        if (e.candidate) {
          this.pendingHostSignals.push({
            to: guestId,
            type: 'rtc_ice',
            candidate: e.candidate.toJSON(),
          });
          this.scheduleIceFlush();
        }
      };

      pc.onconnectionstatechange = () => {
        if (this.hostPeers.get(guestId)?.pc !== pc) return;
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          this.hostPeers.delete(guestId);
        }
      };

      pc.ondatachannel = (ev) => {
        const ch = ev.channel;
        if (ch.label === 'game') peer.gameCh = ch;
        else peer.ctrlCh = ch;

        ch.onopen = () => {
          // Immediately push fresh full keyframe over reliable channel (or opened channel)
          if (this.engine) {
            const target = peer.ctrlCh?.readyState === 'open' ? peer.ctrlCh : ch;
            try {
              target.send(
                JSON.stringify({ t: 's', seq: this.hostTickSeq, d: this.engine.getState() })
              );
            } catch {
              // ignore
            }
          }
        };

        ch.onmessage = (msgEv) => {
          try {
            const msg = JSON.parse(String(msgEv.data));
            if (msg.t === 'ping') {
              if (ch.readyState === 'open') {
                ch.send(JSON.stringify({ t: 'pong', ts: msg.ts }));
              }
            } else if (msg.t === 'a' && msg.d) {
              this.applyGuestActionOnHost({ ...msg.d, playerToken: guestId });
            }
          } catch {
            // ignore
          }
        };
      };

      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      for (const cand of peer.pendingIce) {
        await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }
      peer.pendingIce = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.pendingHostSignals.push({
        to: guestId,
        type: 'rtc_answer',
        sdp: answer,
      });
      this.flushSyncSoon();
    } catch {
      // Fallback remains active
    }
  }

  private async handleHostRtcIce(guestId: string, candidate: RTCIceCandidateInit): Promise<void> {
    const peer = this.hostPeers.get(guestId);
    if (!peer) {
      // Buffer early ICE candidates that arrive slightly before rtc_offer!
      const list = this.earlyHostIce.get(guestId) ?? [];
      if (list.length < 32) {
        list.push(candidate);
        this.earlyHostIce.set(guestId, list);
      }
      return;
    }
    try {
      if (peer.pc.remoteDescription) {
        await peer.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      } else {
        peer.pendingIce.push(candidate);
      }
    } catch {
      // ignore
    }
  }

  private broadcastToRtcPeers(payload: string, reliable: boolean): void {
    for (const peer of this.hostPeers.values()) {
      const ch = reliable ? peer.ctrlCh ?? peer.gameCh : peer.gameCh ?? peer.ctrlCh;
      // Tight backpressure threshold on UDP channel so slow WiFi links NEVER queue stale frames!
      const maxBuf = reliable ? 131072 : 16384;
      if (ch && ch.readyState === 'open' && ch.bufferedAmount < maxBuf) {
        try {
          ch.send(payload);
        } catch {
          // ignore
        }
      }
    }
  }

  private allHumanGuestsHaveRtc(): boolean {
    if (!this.engine) return false;
    let otherHumans = 0;
    let connected = 0;
    for (const p of this.engine.players.values()) {
      if (p.isBot || p.id === this.playerToken) continue;
      otherHumans++;
      const peer = this.hostPeers.get(p.id);
      if (peer && (peer.gameCh?.readyState === 'open' || peer.ctrlCh?.readyState === 'open')) {
        connected++;
      }
    }
    return otherHumans > 0 && connected === otherHumans;
  }

  private sendGuestRtc(action: Record<string, unknown>, reliable: boolean): boolean {
    if (!this.guestRtcOpen) return false;
    const ch = reliable ? this.guestCtrlCh ?? this.guestGameCh : this.guestGameCh ?? this.guestCtrlCh;
    const maxBuf = reliable ? 131072 : 16384;
    if (ch && ch.readyState === 'open' && ch.bufferedAmount < maxBuf) {
      try {
        ch.send(JSON.stringify({ t: 'a', d: action }));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  // ==================== ROOM LIFECYCLE & ADAPTIVE SYNC ====================

  private stopServerlessRoom(notifyServer = false): void {
    if (this.syncTimeout) {
      clearTimeout(this.syncTimeout);
      this.syncTimeout = null;
    }
    this.closeAllWebRTC();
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
    this.syncGen++;
    this.syncInFlight = false;
    this.syncUrgent = false;
    this.pendingHostEvents = [];
    this.pendingHostSignals = [];
    this.pendingGuestActions = [];
    this.pendingGuestRoles.clear();
    this.lastSelectedRole = null;
    this.latestGuestInput = null;
    this.lastEventSeq = 0;
    this.lastSignalSeq = 0;
    this.lastHostBroadcastState = null;
    this.hostTickSeq = 0;
    this.hostTicksSinceKeyframe = 0;
    this.lastReceivedState = null;
    this.lastReceivedTickSeq = 0;
    this.smoothedPing = null;
  }

  private spawnLocalEngine(
    code: string,
    isNetworkedHost: boolean,
    isMatchmaking = false
  ): GameEngine {
    this.lastHostBroadcastState = null;
    this.hostTickSeq = 0;
    this.hostTicksSinceKeyframe = 0;

    const eng = new GameEngine(
      code,
      {
        onBroadcastState: (state) => {
          if (isNetworkedHost && this.hostPeers.size > 0) {
            this.hostTickSeq++;
            const forceFull =
              needsFullKeyframe(this.lastHostBroadcastState, state) ||
              this.hostTicksSinceKeyframe >= 40;

            if (forceFull) {
              this.hostTicksSinceKeyframe = 0;
              this.lastHostBroadcastState = structuredClone(state);
              // Send full keyframes reliably over ctrlCh so they NEVER get dropped by UDP fragmentation!
              this.broadcastToRtcPeers(
                JSON.stringify({ t: 's', seq: this.hostTickSeq, d: state }),
                true
              );
            } else {
              this.hostTicksSinceKeyframe++;
              const { tick, worldChanged } = packCompactTick(
                state,
                this.hostTickSeq,
                this.lastHostBroadcastState
              );
              this.lastHostBroadcastState = structuredClone(state);

              if (worldChanged) {
                this.broadcastToRtcPeers(JSON.stringify({ t: 'w', d: worldChanged }), true);
              }
              // Single-MTU (~500B) UDP tick — zero fragmentation, smooth across different WiFi networks!
              this.broadcastToRtcPeers(JSON.stringify({ t: 'u', d: tick }), false);
            }
          }
          this.callbacks.onRoomState(state);
        },
        onEmitEvent: (evt) => {
          if (isNetworkedHost) {
            if (this.hostPeers.size > 0) {
              this.broadcastToRtcPeers(JSON.stringify({ t: 'e', d: evt }), true);
            }
            if (!this.allHumanGuestsHaveRtc()) {
              this.pendingHostEvents.push(evt);
              if (this.pendingHostEvents.length > 32) {
                this.pendingHostEvents = this.pendingHostEvents.slice(-32);
              }
            }
          }
          this.callbacks.onGameEvent(evt);
        },
        onMatchFinished: (players, finishedSeconds) => {
          void this.postLeaderboard(players, finishedSeconds);
        },
      },
      isMatchmaking
    );
    return eng;
  }

  private flushSyncSoon(): void {
    if (this.disposed || this.useSocketMode) return;
    if (this.mode !== 'host' && this.mode !== 'guest') return;
    this.syncUrgent = true;
    if (!this.syncInFlight && this.syncTimeout) {
      clearTimeout(this.syncTimeout);
      this.syncTimeout = null;
      if (this.mode === 'host') {
        this.startHostSyncLoop();
      } else {
        this.startGuestSyncLoop();
      }
    }
  }

  private startHostSyncLoop(): void {
    if (this.syncTimeout) {
      clearTimeout(this.syncTimeout);
      this.syncTimeout = null;
    }
    const gen = ++this.syncGen;
    const loop = async () => {
      if (this.disposed || gen !== this.syncGen || this.mode !== 'host' || !this.engine || !this.roomCode) return;
      if (this.syncInFlight) return;
      this.syncInFlight = true;
      this.syncUrgent = false;

      const eventsToSend = this.pendingHostEvents.splice(0, this.pendingHostEvents.length);
      const signalsToSend = this.pendingHostSignals.splice(0, this.pendingHostSignals.length);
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
            hostSignals: signalsToSend,
          }),
        });
        if (res.ok && gen === this.syncGen) {
          const data = await res.json();
          if (data.ok && this.engine) {
            const actions = Array.isArray(data.guestActions) ? data.guestActions : [];
            for (const act of actions) {
              this.applyGuestActionOnHost(act);
            }
          }
        }
      } catch {
        // Retry next tick
      } finally {
        if (gen === this.syncGen) this.syncInFlight = false;
      }

      if (this.disposed || gen !== this.syncGen || this.mode !== 'host') return;
      // Immediately flush if new voice/WebRTC signals or lobby changes arrived while in-flight!
      const hasPending =
        this.syncUrgent ||
        this.pendingHostSignals.length > 0 ||
        this.pendingHostEvents.length > 0;
      const inGameAllRtc = state.phase === 'playing' && this.allHumanGuestsHaveRtc();
      const nextDelay = hasPending ? 25 : inGameAllRtc ? 3500 : state.phase === 'lobby' ? 120 : 40;
      this.syncTimeout = setTimeout(() => void loop(), nextDelay);
    };

    void loop();
  }

  private applyGuestActionOnHost(act: any): void {
    if (!this.engine || !act?.playerToken) return;
    const pid = String(act.playerToken);
    if (pid === this.playerToken) return;

    switch (act.type) {
      case 'rtc_offer':
        if (act.sdp) void this.handleHostRtcOffer(pid, act.sdp);
        break;
      case 'rtc_ice':
        if (act.candidate) void this.handleHostRtcIce(pid, act.candidate);
        break;
      case 'join':
        if (!this.engine.players.has(pid) && this.engine.getHumanCount() < 4) {
          this.engine.addPlayer(pid, String(act.playerName || 'Survivor'), pid);
          const queuedRole = this.pendingGuestRoles.get(pid);
          if (queuedRole) {
            this.pendingGuestRoles.delete(pid);
            this.engine.selectRole(pid, queuedRole);
          }
          this.flushSyncSoon();
        }
        break;
      case 'reconnect':
        this.engine.reconnectPlayer(pid, pid);
        break;
      case 'leave':
        this.pendingGuestRoles.delete(pid);
        this.earlyHostIce.delete(pid);
        this.engine.removePlayer(pid);
        this.hostPeers.get(pid)?.pc.close();
        this.hostPeers.delete(pid);
        break;
      case 'select_role':
        if (act.role) {
          if (this.engine.players.has(pid)) {
            this.engine.selectRole(pid, act.role as SurvivorRole);
          } else {
            // Buffer role pick if guest tapped a role before join finished syncing!
            this.pendingGuestRoles.set(pid, act.role as SurvivorRole);
          }
        }
        break;
      case 'client_ready':
        this.engine.markClientReady(pid);
        break;
      case 'input':
        if (act.input) this.engine.handlePlayerInput(pid, act.input as PlayerInputPayload);
        break;
      case 'interact':
        this.engine.handleInteract(pid);
        break;
      case 'stop_interact':
        this.engine.handleStopInteract(pid);
        break;
      case 'use_skill':
        this.engine.handleUseSkill(pid);
        break;
      case 'call_help':
        this.engine.handleCallForHelp(pid);
        break;
      case 'repel_creature':
        this.engine.handleRepelCreature(pid);
        break;
      case 'skill_check':
        if (act.outcome) this.engine.handleSkillCheck(pid, act.outcome as SkillCheckOutcome);
        break;
      case 'flashlight_blind':
        this.engine.handleFlashlightBlind(pid);
        break;
      case 'voice_sig': {
        const targetId = String(act.to || '');
        if (!targetId) break;
        if (targetId === this.playerToken) {
          this.callbacks.onVoiceSignal?.(pid, act.payload);
        } else {
          // Relay voice WebRTC signal between two guests!
          const peer = this.hostPeers.get(targetId);
          const ch = peer?.ctrlCh ?? peer?.gameCh;
          if (ch && ch.readyState === 'open') {
            try {
              ch.send(JSON.stringify({ t: 'v', from: pid, payload: act.payload }));
              break;
            } catch {
              // fall through to HTTP signal queue
            }
          }
          this.pendingHostSignals.push({
            to: targetId,
            type: 'voice_sig',
            from: pid,
            payload: act.payload,
          });
          this.flushSyncSoon();
        }
        break;
      }
      default:
        break;
    }
  }

  private startGuestSyncLoop(): void {
    if (this.syncTimeout) {
      clearTimeout(this.syncTimeout);
      this.syncTimeout = null;
    }
    const gen = ++this.syncGen;
    const loop = async () => {
      if (this.disposed || gen !== this.syncGen || this.mode !== 'guest' || !this.roomCode) return;
      if (this.syncInFlight) return;
      this.syncInFlight = true;
      this.syncUrgent = false;

      const actions = this.pendingGuestActions.splice(0, this.pendingGuestActions.length);
      if (!this.guestRtcOpen && this.latestGuestInput) {
        actions.push({
          type: 'input',
          playerToken: this.playerToken,
          input: this.latestGuestInput,
        });
        this.latestGuestInput = null;
      }

      const t0 = performance.now();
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
            lastSignalSeq: this.lastSignalSeq,
            skipState: this.guestRtcOpen,
          }),
        });
        if (res.ok && gen === this.syncGen) {
          const data = await res.json();
          if (data.ok) {
            if (!this.guestRtcOpen) {
              this.reportPingSample(performance.now() - t0);
            }
            if (typeof data.eventSeq === 'number') {
              this.lastEventSeq = Math.max(this.lastEventSeq, data.eventSeq);
            }
            if (typeof data.signalSeq === 'number') {
              this.lastSignalSeq = Math.max(this.lastSignalSeq, data.signalSeq);
            }
            if (Array.isArray(data.signals)) {
              for (const sig of data.signals) {
                void this.handleGuestHostSignal(sig);
              }
            }
            if (!this.guestRtcOpen) {
              if (data.state) {
                this.handleIncomingFullState(data.state as RoomStatePayload);
              }
              if (Array.isArray(data.events)) {
                for (const evt of data.events) {
                  if (evt) this.callbacks.onGameEvent(evt as GameEventPayload);
                }
              }
            }
            if (data.hostAlive === false) {
              this.stopServerlessRoom(false);
              this.callbacks.onRoomClosed?.('Host disconnected. Try Find a Match again.');
              return;
            }
          } else {
            this.stopServerlessRoom(false);
            this.callbacks.onRoomClosed?.(data.error || 'Host closed the room.');
            return;
          }
        }
      } catch {
        // Retry next tick
      } finally {
        if (gen === this.syncGen) this.syncInFlight = false;
      }

      if (this.disposed || gen !== this.syncGen || this.mode !== 'guest') return;
      const hasPending =
        this.syncUrgent ||
        this.pendingGuestActions.length > 0 ||
        (!this.guestRtcOpen && this.latestGuestInput !== null);
      const nextDelay = hasPending ? 25 : this.guestRtcOpen ? 4000 : 40;
      this.syncTimeout = setTimeout(() => void loop(), nextDelay);
    };

    void loop();
  }

  // ==================== PUBLIC ROOM & GAMEPLAY API ====================

  public async checkSession(roomCode: string): Promise<SessionCheckResult> {
    if (roomCode === 'SOLO') return { active: false };
    const backend = await this.waitForServerReady();
    if (backend === 'worker' && this.workerBaseUrl) {
      try {
        const res = await fetch(`${this.workerBaseUrl}/api/check_session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomCode, playerToken: this.playerToken }),
        });
        if (!res.ok) return { active: false };
        return (await res.json()) as SessionCheckResult;
      } catch {
        return { active: false };
      }
    }
    if (backend === 'socket' && this.socket?.connected) {
      return new Promise((resolve) => {
        this.socket!.emit(
          'check_session',
          { roomCode, playerToken: this.playerToken },
          (res: SessionCheckResult) => resolve(res ?? { active: false })
        );
      });
    }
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
    const backend = await this.waitForServerReady();
    if (backend === 'worker') {
      return this.connectWorkerRoom(roomCode, 'reconnect', this.lastJoinedPlayerName);
    }
    if (backend === 'socket' && this.socket?.connected) {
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
      this.lastSignalSeq = data.signalSeq ?? 0;
      this.initGuestWebRTC();
      this.startGuestSyncLoop();
      if (data.state) this.handleIncomingFullState(data.state);
      return { ok: true, code: data.code, state: data.state };
    } catch {
      return { ok: false, error: 'Could not reconnect.' };
    }
  }

  public abandonSession(roomCode: string): void {
    if (this.useWorkerMode && this.workerBaseUrl) {
      if (roomCode && roomCode !== 'SOLO') {
        void fetch(`${this.workerBaseUrl}/api/abandon_session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomCode, playerToken: this.playerToken }),
        }).catch(() => {});
      }
      return;
    }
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

  private async waitForSocketIfConnecting(): Promise<boolean> {
    if (this.useSocketMode && this.socket?.connected) return true;
    if (!this.socket) return false;
    const waitMs = this.dedicatedSocketUrl ? 45_000 : 2200;
    return new Promise((resolve) => {
      const sock = this.socket;
      if (!sock) {
        resolve(false);
        return;
      }
      if (sock.connected) {
        this.useSocketMode = true;
        resolve(true);
        return;
      }
      const timer = window.setTimeout(() => {
        sock.off('connect', onConnect);
        resolve(Boolean(this.useSocketMode && sock.connected));
      }, waitMs);
      const onConnect = () => {
        window.clearTimeout(timer);
        this.useSocketMode = true;
        resolve(true);
      };
      sock.once('connect', onConnect);
    });
  }

  public async playSolo(
    playerName: string,
    role: SurvivorRole,
    theme?: LocationTheme
  ): Promise<RoomActionResult> {
    this.lastJoinedPlayerName = playerName.trim().slice(0, 20) || 'Survivor';
    // Always run Solo locally at 0ms when using a dedicated remote server (Render/Cloudflare)
    // so Solo starts instantaneously even while Render Free is waking up and uses zero server CPU!
    if (!this.dedicatedSocketUrl && !this.useWorkerMode) {
      const backend = await this.waitForServerReady();
      if (backend === 'socket' && this.socket?.connected) {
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
    }

    if (this.useSocketMode && this.socket?.connected && this.activeSocketRoomCode) {
      this.socket.emit('leave_room');
      this.activeSocketRoomCode = null;
      this.activeSocketPhase = null;
    }
    this.stopWorkerRoom(true);
    this.stopServerlessRoom(true);
    this.mode = 'solo';
    this.roomCode = 'SOLO';
    this.callbacks.onPingChange(1);
    this.engine = this.spawnLocalEngine('SOLO', false);
    this.engine.addPlayer(this.playerToken, playerName, this.playerToken);
    this.engine.selectRole(this.playerToken, role);
    this.engine.startRound(this.playerToken, theme);
    return { ok: true, code: 'SOLO', state: this.engine.getState() };
  }

  public async createRoom(playerName: string): Promise<RoomActionResult> {
    this.lastJoinedPlayerName = playerName.trim().slice(0, 20) || 'Survivor';
    this.stopServerlessRoom(false);
    const backend = await this.waitForServerReady();

    if (backend === 'worker' && this.workerBaseUrl) {
      try {
        const res = await fetch(`${this.workerBaseUrl}/api/create_room`, { method: 'POST' });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          code?: string;
          colo?: string;
          error?: string;
        } | null;
        if (!res.ok || !data?.ok || !data.code) {
          return { ok: false, error: data?.error || `Could not create room (HTTP ${res.status}).` };
        }
        if (data.colo) this.callbacks.onServerRegion?.(data.colo);
        return this.connectWorkerRoom(data.code, 'create', playerName);
      } catch {
        return { ok: false, error: 'Could not reach dedicated game server. Check your connection.' };
      }
    }

    if (backend === 'socket' && this.socket?.connected) {
      return new Promise((resolve) => {
        this.socket!.emit(
          'create_room',
          { playerName, playerToken: this.playerToken },
          (res: RoomActionResult) => {
            if (res?.ok && res.code) {
              this.activeSocketRoomCode = res.code;
              this.activeSocketPhase = res.state?.phase ?? 'lobby';
            }
            resolve(res ?? { ok: false, error: 'Could not create room.' });
          }
        );
      });
    }

    if (this.dedicatedSocketUrl) {
      return {
        ok: false,
        error: 'Free game server is still waking up. Wait a few seconds and tap Create Room again.',
      };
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
      this.callbacks.onPingChange(1);
      this.engine = this.spawnLocalEngine(data.code, true);
      this.engine.addPlayer(this.playerToken, playerName, this.playerToken);
      this.startHostSyncLoop();
      return { ok: true, code: data.code, state: this.engine.getState() };
    } catch {
      return { ok: false, error: 'Network error creating room. Check your connection.' };
    }
  }

  public async findMatch(playerName: string): Promise<RoomActionResult> {
    this.lastJoinedPlayerName = playerName.trim().slice(0, 20) || 'Survivor';
    this.stopServerlessRoom(false);
    const backend = await this.waitForServerReady();

    if (backend === 'worker' && this.workerBaseUrl) {
      let excludeCode = '';
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(`${this.workerBaseUrl}/api/find_match`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(excludeCode ? { excludeCode } : {}),
          });
          const data = (await res.json().catch(() => null)) as {
            ok?: boolean;
            code?: string;
            colo?: string;
            error?: string;
          } | null;
          if (!res.ok || !data?.ok || !data.code) {
            return { ok: false, error: data?.error || `Could not find a match (HTTP ${res.status}).` };
          }
          if (data.colo) this.callbacks.onServerRegion?.(data.colo);
          const joined = await this.connectWorkerRoom(data.code, 'matchmaking', playerName);
          if (joined.ok || joined.error !== 'ROOM_UNAVAILABLE') {
            return joined;
          }
          // Public room filled in the exact millisecond before WS connect — retry once excluding it!
          excludeCode = data.code;
        } catch {
          return { ok: false, error: 'Could not reach dedicated game server. Check your connection.' };
        }
      }
      return { ok: false, error: 'Could not find an open lobby. Please try again.' };
    }

    if (backend === 'socket' && this.socket?.connected) {
      return new Promise((resolve) => {
        this.socket!.emit(
          'find_match',
          { playerName, playerToken: this.playerToken },
          (res: RoomActionResult) => {
            if (res?.ok && res.code) {
              this.activeSocketRoomCode = res.code;
              this.activeSocketPhase = res.state?.phase ?? 'lobby';
            }
            resolve(res ?? { ok: false, error: 'Could not find a match.' });
          }
        );
      });
    }

    if (this.dedicatedSocketUrl) {
      return {
        ok: false,
        error: 'Free game server is still waking up. Wait a few seconds and tap Find a Match again.',
      };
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
        this.callbacks.onPingChange(1);
        this.engine = this.spawnLocalEngine(data.code, true, true); // isMatchmaking = true (NO AI!)
        this.engine.addPlayer(this.playerToken, playerName, this.playerToken);
        this.startHostSyncLoop();
        return { ok: true, code: data.code, state: this.engine.getState() };
      } else {
        this.mode = 'guest';
        this.lastEventSeq = data.eventSeq ?? 0;
        this.lastSignalSeq = data.signalSeq ?? 0;
        const initialState: RoomStatePayload = data.state ?? {
          code: data.code,
          phase: 'lobby',
          outcome: null,
          theme: 'hospital',
          mapSeed: 1,
          isMatchmaking: true,
          matchmakingCountdown: 0,
          roundDuration: 1200,
          timeRemaining: 1200,
          powerOutage: false,
          shrinesCompleted: 0,
          shrinesRequired: 5,
          gatesPowered: false,
          players: [
            {
              id: this.playerToken,
              name: playerName.trim().slice(0, 20) || 'Survivor',
              isBot: false,
              role: 'decoder',
              x: 0,
              y: 1.65,
              z: 0,
              yaw: 0,
              pitch: 0,
              hearts: 1,
              maxHearts: 1,
              downedTimer: 0,
              chairId: null,
              chairTimer: 0,
              chairCount: 0,
              skillCooldown: 0,
              hitBoostTimer: 0,
              dazedTimer: 0,
              speedBoostTimer: 0,
              decodeBoostTimer: 0,
              actionLabel: null,
              actionProgress: 0,
              isRunning: false,
              isCrouching: false,
              flashlightOn: true,
              isHiding: false,
              hidingSpotId: null,
              status: 'alive',
              score: 0,
              isHost: false,
              color: '#38bdf8',
            },
          ],
          creature: {
            x: 0,
            z: 0,
            yaw: 0,
            behavior: 'patrol',
            mimicMode: 'none',
            targetPlayerId: null,
            speed: 3.7,
            alertLevel: 0,
            stunTimer: 0,
            attackCooldown: 0,
            revealTimer: 0,
          },
          doors: [],
          hidingSpots: [],
          shrines: [],
          pallets: [],
          chairs: [],
          chests: [],
          hatch: { x: 0, z: 0, revealed: false, isOpen: false },
          exitGates: [],
          traps: [],
        };
        this.initGuestWebRTC();
        this.startGuestSyncLoop();
        this.handleIncomingFullState(initialState);
        return { ok: true, code: data.code, state: initialState };
      }
    } catch {
      return { ok: false, error: 'Network error finding a match.' };
    }
  }

  public async joinRoom(code: string, playerName: string): Promise<RoomActionResult> {
    this.lastJoinedPlayerName = playerName.trim().slice(0, 20) || 'Survivor';
    this.stopServerlessRoom(false);
    const backend = await this.waitForServerReady();

    if (backend === 'worker') {
      return this.connectWorkerRoom(code, 'join', playerName);
    }

    if (backend === 'socket' && this.socket?.connected) {
      return new Promise((resolve) => {
        this.socket!.emit(
          'join_room',
          { code, playerName, playerToken: this.playerToken },
          (res: RoomActionResult) => {
            if (res?.ok && res.code) {
              this.activeSocketRoomCode = res.code;
              this.activeSocketPhase = res.state?.phase ?? 'lobby';
            }
            resolve(res ?? { ok: false, error: 'Could not join room.' });
          }
        );
      });
    }

    if (this.dedicatedSocketUrl) {
      return {
        ok: false,
        error: 'Free game server is still waking up. Wait a few seconds and tap Join again.',
      };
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
      this.lastSignalSeq = data.signalSeq ?? 0;
      this.initGuestWebRTC();
      this.startGuestSyncLoop();
      if (data.state) this.handleIncomingFullState(data.state);
      return { ok: true, code: data.code, state: data.state };
    } catch {
      return { ok: false, error: 'Network error joining room.' };
    }
  }

  public leaveRoom(): void {
    if (this.useWorkerMode && (this.workerWs || this.workerRoomCode)) {
      this.stopWorkerRoom(true);
    }
    this.activeSocketRoomCode = null;
    this.activeSocketPhase = null;
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      this.socket.emit('leave_room');
      return;
    }
    this.stopServerlessRoom(true);
  }

  private queueGuestReliable(act: Record<string, unknown>): void {
    if (!this.sendGuestRtc(act, true)) {
      this.pendingGuestActions.push(act);
      this.flushSyncSoon();
    }
  }

  public selectRole(role: SurvivorRole): void {
    this.lastSelectedRole = role;
    if (this.useWorkerMode && this.mode !== 'solo' && this.workerWs) {
      this.sendWorker({ t: 'select_role', role });
      return;
    }
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      this.socket.emit('select_role', { role });
      return;
    }
    if (this.engine) {
      this.engine.selectRole(this.playerToken, role);
      if (this.mode === 'host') this.flushSyncSoon();
    } else if (this.mode === 'guest') {
      this.queueGuestReliable({ type: 'select_role', playerToken: this.playerToken, role });
    }
  }

  public startGame(theme?: LocationTheme): void {
    if (this.useWorkerMode && this.mode !== 'solo' && this.workerWs) {
      this.sendWorker({ t: 'start_game', theme });
      return;
    }
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      this.socket.emit('start_game', { theme });
      return;
    }
    if (this.engine) {
      this.engine.startRound(this.playerToken, theme);
      if (this.mode === 'host') this.flushSyncSoon();
    }
  }

  public clientReady(): void {
    if (this.useWorkerMode && this.mode !== 'solo' && this.workerWs) {
      this.sendWorker({ t: 'client_ready' });
      return;
    }
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      this.socket.emit('client_ready');
      return;
    }
    if (this.engine) {
      this.engine.markClientReady(this.playerToken);
    } else if (this.mode === 'guest') {
      this.queueGuestReliable({ type: 'client_ready', playerToken: this.playerToken });
    }
  }

  public returnLobby(): void {
    if (this.useWorkerMode && this.mode !== 'solo' && this.workerWs) {
      this.sendWorker({ t: 'return_lobby' });
      return;
    }
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      this.socket.emit('return_lobby');
      return;
    }
    if (this.engine) {
      this.engine.returnToLobby(this.playerToken);
      if (this.mode === 'host') this.flushSyncSoon();
    }
  }

  public sendInput(input: PlayerInputPayload): void {
    if (this.useWorkerMode && this.mode !== 'solo' && this.workerWs) {
      this.sendWorker({ t: 'input', d: input }, true);
      return;
    }
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      // Prevent mobile WiFi/4G upload bufferbloat by skipping volatile movement frames if socket write buffer is backed up
      const rawWs = (this.socket.io?.engine?.transport as unknown as { ws?: WebSocket } | undefined)?.ws;
      if (rawWs && rawWs.bufferedAmount > 4096) return;
      const flags =
        (input.isRunning ? 1 : 0) |
        (input.isCrouching ? 2 : 0) |
        (input.flashlightOn ? 4 : 0) |
        (input.isHoldingInteract ? 8 : 0);
      this.socket.volatile.emit('i', [input.x, input.y, input.z, input.yaw, input.pitch, flags]);
      return;
    }
    if (this.engine) {
      this.engine.handlePlayerInput(this.playerToken, input);
    } else if (this.mode === 'guest') {
      const act = { type: 'input', playerToken: this.playerToken, input };
      if (!this.sendGuestRtc(act, false)) {
        this.latestGuestInput = input;
      }
    }
  }

  public interact(): void {
    if (this.useWorkerMode && this.mode !== 'solo' && this.workerWs) {
      this.sendWorker({ t: 'interact' });
      return;
    }
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      this.socket.emit('interact');
      return;
    }
    if (this.engine) {
      this.engine.handleInteract(this.playerToken);
    } else if (this.mode === 'guest') {
      this.queueGuestReliable({ type: 'interact', playerToken: this.playerToken });
    }
  }

  public stopInteract(): void {
    if (this.useWorkerMode && this.mode !== 'solo' && this.workerWs) {
      this.sendWorker({ t: 'stop_interact' });
      return;
    }
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      this.socket.emit('stop_interact');
      return;
    }
    if (this.engine) {
      this.engine.handleStopInteract(this.playerToken);
    } else if (this.mode === 'guest') {
      this.queueGuestReliable({ type: 'stop_interact', playerToken: this.playerToken });
    }
  }

  public useSkill(): void {
    if (this.useWorkerMode && this.mode !== 'solo' && this.workerWs) {
      this.sendWorker({ t: 'use_skill' });
      return;
    }
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      this.socket.emit('use_skill');
      return;
    }
    if (this.engine) {
      this.engine.handleUseSkill(this.playerToken);
    } else if (this.mode === 'guest') {
      this.queueGuestReliable({ type: 'use_skill', playerToken: this.playerToken });
    }
  }

  public callForHelp(): void {
    if (this.useWorkerMode && this.mode !== 'solo' && this.workerWs) {
      this.sendWorker({ t: 'call_help' });
      return;
    }
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      this.socket.emit('call_help');
      return;
    }
    if (this.engine) {
      this.engine.handleCallForHelp(this.playerToken);
    } else if (this.mode === 'guest') {
      this.queueGuestReliable({ type: 'call_help', playerToken: this.playerToken });
    }
  }

  public repelCreature(): void {
    if (this.useWorkerMode && this.mode !== 'solo' && this.workerWs) {
      this.sendWorker({ t: 'repel_creature' });
      return;
    }
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      this.socket.emit('repel_creature');
      return;
    }
    if (this.engine) {
      this.engine.handleRepelCreature(this.playerToken);
    } else if (this.mode === 'guest') {
      this.queueGuestReliable({ type: 'repel_creature', playerToken: this.playerToken });
    }
  }

  public submitSkillCheck(outcome: SkillCheckOutcome): void {
    if (this.useWorkerMode && this.mode !== 'solo' && this.workerWs) {
      this.sendWorker({ t: 'skill_check', outcome });
      return;
    }
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      this.socket.emit('skill_check', { outcome });
      return;
    }
    if (this.engine) {
      this.engine.handleSkillCheck(this.playerToken, outcome);
    } else if (this.mode === 'guest') {
      this.queueGuestReliable({ type: 'skill_check', playerToken: this.playerToken, outcome });
    }
  }

  public triggerFlashlightBlind(): void {
    if (this.useWorkerMode && this.mode !== 'solo' && this.workerWs) {
      this.sendWorker({ t: 'flashlight_blind' });
      return;
    }
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      this.socket.emit('flashlight_blind');
      return;
    }
    if (this.engine) {
      this.engine.handleFlashlightBlind(this.playerToken);
    } else if (this.mode === 'guest') {
      this.queueGuestReliable({ type: 'flashlight_blind', playerToken: this.playerToken });
    }
  }

  public sendVoiceSignal(toPeerId: string, payload: Record<string, unknown>): void {
    if (this.useWorkerMode && this.mode !== 'solo' && this.workerWs) {
      this.sendWorker({ t: 'voice_signal', to: toPeerId, payload });
      return;
    }
    if (this.useSocketMode && this.mode !== 'solo' && this.socket?.connected) {
      this.socket.emit('voice_signal', { to: toPeerId, payload });
      return;
    }
    if (this.mode === 'host') {
      const peer = this.hostPeers.get(toPeerId);
      const ch = peer?.ctrlCh ?? peer?.gameCh;
      if (ch && ch.readyState === 'open') {
        try {
          ch.send(JSON.stringify({ t: 'v', from: this.playerToken, payload }));
          return;
        } catch {
          // fallback below
        }
      }
      this.pendingHostSignals.push({
        to: toPeerId,
        type: 'voice_sig',
        from: this.playerToken,
        payload,
      });
      this.flushSyncSoon();
    } else if (this.mode === 'guest') {
      const act = {
        type: 'voice_sig',
        playerToken: this.playerToken,
        to: toPeerId,
        payload,
      };
      if (!this.sendGuestRtc(act, true)) {
        this.pendingGuestActions.push(act);
        this.flushSyncSoon();
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.stopWakePings();
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    this.stopWorkerRoom(true);
    this.stopServerlessRoom(true);
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }
}
