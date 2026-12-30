import { BotAIController } from './BotAI.js';
import {
  CELL_SIZE,
  generateMap,
  gridToWorld,
  hasLineOfSight,
  isSwimmingAt,
  isWalkable,
} from './mapGenerator.js';
import { findGridPath, GridPoint } from './pathfinding.js';
import { ROLE_ORDER, SURVIVOR_ROLES } from './roles.js';
import {
  ChairData,
  ChestData,
  CreatureState,
  DoorData,
  ExitGateData,
  GameEventPayload,
  GeneratedMap,
  HatchData,
  HidingSpotData,
  LocationTheme,
  MatchOutcome,
  PalletData,
  PlayerInputPayload,
  PlayerState,
  RoomPhase,
  RoomStatePayload,
  ScoutFamiliarKind,
  ScoutFamiliarState,
  ShrineData,
  SkillCheckOutcome,
  SurvivorRole,
  TrapData,
} from './types.js';

export interface GameEngineCallbacks {
  onBroadcastState: (state: RoomStatePayload) => void;
  onEmitEvent: (event: GameEventPayload) => void;
  onMatchFinished?: (players: PlayerState[], finishedSeconds: number) => void;
}

const THEMES: LocationTheme[] = ['hospital', 'school', 'underground', 'amusement_park'];
const BOT_NAMES: Record<SurvivorRole, string> = {
  healer: 'Clara [AI]',
  decoder: 'Marcus [AI]',
  rescuer: 'Vance [AI]',
  support: 'Elena [AI]',
};

export class GameEngine {
  public code: string;
  public isMatchmaking = false;
  public matchmakingCountdown = 0;
  public phase: RoomPhase = 'lobby';
  public outcome: MatchOutcome = null;
  public theme: LocationTheme = 'hospital';
  public mapSeed: number = Math.floor(Math.random() * 1_000_000);
  public map: GeneratedMap;
  public roundDuration = 1200; // 20 minutes
  public timeRemaining = 1200;
  public startCountdown = 0; // 5-second pre-match countdown once all players enter
  public endedByTimeout = false;
  public powerOutage = false;
  public shrinesCompleted = 0;
  public gatesPowered = false;

  public players = new Map<string, PlayerState>();
  public creature: CreatureState;
  public doors: DoorData[] = [];
  public hidingSpots: HidingSpotData[] = [];
  public shrines: ShrineData[] = [];
  public pallets: PalletData[] = [];
  public chairs: ChairData[] = [];
  public chests: ChestData[] = [];
  public hatch: HatchData = { x: 0, z: 0, revealed: false, isOpen: false };
  public exitGates: ExitGateData[] = [];
  public traps: TrapData[] = [];

  private callbacks: GameEngineCallbacks;
  private tickInterval: ReturnType<typeof setInterval> | null = null;
  private lastTickTime = Date.now();

  // Synchronized Loading Gate (wait until ALL humans finish loading before starting!)
  private loadedHumans = new Set<string>();
  private loadingFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private matchmakingTimer: ReturnType<typeof setInterval> | null = null;

  // Smarter Enemy AI tracking (intercept prediction & shrine progress memory)
  private lastShrineProgress = new Map<string, number>();
  private lastTargetPos = new Map<string, { x: number; z: number }>();

  // Reconnect session persistence (90s grace period on browser refresh during active matches!)
  private tokenToPlayerId = new Map<string, string>();
  private playerIdToToken = new Map<string, string>();
  private disconnectGrace = new Map<string, number>();

  // Channeling actions (shrine, gate, rescue, revive, chest, door) — human players MUST hold E / Hand!
  private activeChannels = new Map<
    string,
    { kind: 'shrine' | 'gate' | 'rescue' | 'revive' | 'chest' | 'door'; targetId: string; startX: number; startZ: number }
  >();
  private holdingInteract = new Set<string>();
  private botAI = new BotAIController();

  // AI Entity internal state + A* pathfinding
  private entityPath: GridPoint[] = [];
  private entityRepathTimer = 0;
  private targetPos: { x: number; z: number } | null = null;
  private breakingPalletId: string | null = null;
  private breakingPalletTimer = 0;
  private behaviorTimer = 0;
  private chaseDuration = 0;
  private timeSinceLastSeen = 0;
  private lastSeenPos: { x: number; z: number } | null = null;
  private checkedSpots = new Set<string>();
  private eventCooldown = 18;
  private powerOutageTimer = 0;
  private footstepSoundTimer = 0;
  private vocalSoundTimer = 5;
  private mimicCooldown = 16;
  private mimicLureTimer = 3.5;
  private witnessedHidingSpotId: string | null = null;
  private lockerAmbushTimer = 0;
  private sightCheckTimer = 0;
  private matchElapsed = 0;
  private entityIdleHuntTimer = 0;
  private shrineLastScouted = new Map<string, number>();
  private guardingShrineTimer = 0;
  private guardedShrineId: string | null = null;
  private bonkChasePauseTimer = 0;
  private helpPingCooldowns = new Map<string, number>();
  private lastCalibTarget = new Map<string, { kind: 'shrine' | 'gate'; targetId: string; at: number }>();

  // Entity Familiar Skill: Outdoor Owl / Indoor Bat scout ("Entity's Eyes")
  private scout: ScoutFamiliarState;
  private scoutSkillCooldown = 8.5;
  private scoutActiveTimer = 0;
  private scoutTargetPos: { x: number; z: number } | null = null;
  private scoutPath: GridPoint[] = [];
  private scoutRepathTimer = 0;
  private scoutHopTimer = 0;
  private scoutHopCooldown = 9.0;
  private scoutSqueakTimer = 4.5;
  private scoutLastAlertAt = 0;
  private scoutHopPhase = 0;

  constructor(code: string, callbacks: GameEngineCallbacks, isMatchmaking = false) {
    this.code = code;
    this.isMatchmaking = isMatchmaking;
    this.callbacks = callbacks;
    this.map = generateMap(this.mapSeed, this.theme);
    this.syncMapData();
    this.creature = this.createInitialCreature();
    this.scout = this.createInitialScout();
  }

  public dispose(): void {
    this.stopLoop();
    this.clearMatchmakingCountdown();
  }

  private clearMatchmakingCountdown(): void {
    if (this.matchmakingTimer) {
      clearInterval(this.matchmakingTimer);
      this.matchmakingTimer = null;
    }
    this.matchmakingCountdown = 0;
  }

  private updateMatchmakingCountdown(): void {
    if (!this.isMatchmaking || this.phase !== 'lobby') {
      this.clearMatchmakingCountdown();
      return;
    }
    const humans = this.getHumanCount();
    if (humans >= 4) {
      if (!this.matchmakingTimer) {
        this.matchmakingCountdown = 5;
        this.matchmakingTimer = setInterval(() => {
          if (!this.isMatchmaking || this.phase !== 'lobby' || this.getHumanCount() < 4) {
            this.clearMatchmakingCountdown();
            this.broadcastState();
            return;
          }
          this.matchmakingCountdown -= 1;
          if (this.matchmakingCountdown <= 0) {
            this.clearMatchmakingCountdown();
            const host = Array.from(this.players.values()).find((p) => !p.isBot && p.isHost);
            if (host) {
              this.startRound(host.id);
            }
          } else {
            this.broadcastState();
          }
        }, 1000);
      }
    } else if (this.matchmakingTimer) {
      this.clearMatchmakingCountdown();
    }
  }

  public getHumanCount(): number {
    let count = 0;
    for (const p of this.players.values()) {
      if (!p.isBot) count++;
    }
    return count;
  }

  private syncMapData(): void {
    this.doors = structuredClone(this.map.doors);
    this.hidingSpots = structuredClone(this.map.hidingSpots);
    this.shrines = structuredClone(this.map.shrines);
    this.pallets = structuredClone(this.map.pallets);
    this.chairs = structuredClone(this.map.chairs);
    this.chests = structuredClone(this.map.chests);
    this.hatch = structuredClone(this.map.hatch);
    this.exitGates = structuredClone(this.map.exitGates);
    this.traps = structuredClone(this.map.traps);
  }

  private createInitialCreature(): CreatureState {
    return {
      x: this.map.creatureSpawn.x,
      z: this.map.creatureSpawn.z,
      yaw: 0,
      behavior: 'patrol',
      mimicMode: 'none',
      targetPlayerId: null,
      speed: 3.7,
      alertLevel: 0,
      stunTimer: 0,
      attackCooldown: 0,
      revealTimer: 0,
    };
  }

  private getScoutKindForTheme(theme: LocationTheme): ScoutFamiliarKind {
    // Outdoor locations use the realistic Brown Owl; indoor buildings use the Creepy Bat!
    return theme === 'amusement_park' ? 'owl' : 'bat';
  }

  private createInitialScout(): ScoutFamiliarState {
    const kind = this.getScoutKindForTheme(this.theme);
    return {
      active: false,
      kind,
      x: this.map.creatureSpawn.x,
      y: kind === 'owl' ? 3.4 : 2.35,
      z: this.map.creatureSpawn.z,
      yaw: 0,
      behavior: 'perched',
      spottedPlayerId: null,
      spotTimer: 0,
    };
  }

  private pickUnclaimedRole(): SurvivorRole {
    const used = new Set<SurvivorRole>();
    for (const p of this.players.values()) {
      used.add(p.role);
    }
    for (const r of ROLE_ORDER) {
      if (!used.has(r)) return r;
    }
    return ROLE_ORDER[this.players.size % ROLE_ORDER.length];
  }

  public addPlayer(id: string, name: string, playerToken?: string): PlayerState {
    const isHost = this.getHumanCount() === 0;
    const idx = this.players.size;
    const spawn = this.map.playerSpawns[idx % this.map.playerSpawns.length];
    const role = this.pickUnclaimedRole();
    const roleDef = SURVIVOR_ROLES[role];

    const player: PlayerState = {
      id,
      name: name.trim().slice(0, 20) || 'Survivor',
      isBot: false,
      role,
      x: spawn.x,
      y: 1.65,
      z: spawn.z,
      yaw: 0,
      pitch: 0,
      hearts: 1.0,
      maxHearts: 1.0,
      downedTimer: 0,
      chairId: null,
      chairTimer: 0,
      chairCount: 0,
      skillCooldown: 0,
      hitBoostTimer: 0,
      dazedTimer: 0,
      speedBoostTimer: 0,
      decodeBoostTimer: 0,
      shockTimer: 0,
      disconnected: false,
      actionLabel: null,
      actionProgress: 0,
      isRunning: false,
      isCrouching: false,
      flashlightOn: true,
      isHiding: false,
      hidingSpotId: null,
      status: this.phase === 'playing' ? 'eliminated' : 'alive',
      score: 0,
      isHost,
      color: roleDef.color,
    };

    this.players.set(id, player);
    if (playerToken) {
      this.tokenToPlayerId.set(playerToken, id);
      this.playerIdToToken.set(id, playerToken);
    }
    this.updateMatchmakingCountdown();
    this.broadcastState();
    return player;
  }

  /** Marks a human player as temporarily disconnected during an active match (90s reconnect grace!) */
  public markDisconnected(id: string): boolean {
    const p = this.players.get(id);
    if (!p || p.isBot) return this.getHumanCount() === 0;

    if (this.phase !== 'playing' && this.phase !== 'loading') {
      return this.removePlayer(id);
    }

    p.disconnected = true;
    p.isRunning = false;
    this.disconnectGrace.set(id, 90);
    if (this.phase === 'loading') {
      this.checkAllClientsReady();
    }
    this.broadcastState();
    return false; // Keep room alive during 90s reconnect window!
  }

  public getSessionInfo(playerToken: string): {
    active: boolean;
    roomCode: string;
    theme: LocationTheme;
    role: SurvivorRole;
    timeRemaining: number;
  } | null {
    if (this.phase !== 'playing' && this.phase !== 'loading') return null;
    const pid = this.tokenToPlayerId.get(playerToken);
    if (!pid) return null;
    const p = this.players.get(pid);
    if (!p) return null;
    return {
      active: true,
      roomCode: this.code,
      theme: this.theme,
      role: p.role,
      timeRemaining: Math.round(this.timeRemaining),
    };
  }

  /** Rebinds a refreshed client's new socket.id onto their exact ongoing PlayerState! */
  public reconnectPlayer(playerToken: string, newSocketId: string): PlayerState | null {
    if (this.phase !== 'playing' && this.phase !== 'loading') return null;
    const oldId = this.tokenToPlayerId.get(playerToken);
    if (!oldId) return null;
    const p = this.players.get(oldId);
    if (!p) return null;

    if (oldId !== newSocketId) {
      this.players.delete(oldId);
      p.id = newSocketId;
      this.players.set(newSocketId, p);
      this.tokenToPlayerId.set(playerToken, newSocketId);
      this.playerIdToToken.delete(oldId);
      this.playerIdToToken.set(newSocketId, playerToken);

      // Update any references to oldId in chairs, hidingSpots, activeChannels, creature target
      for (const ch of this.chairs) {
        if (ch.occupantId === oldId) ch.occupantId = newSocketId;
      }
      for (const spot of this.hidingSpots) {
        if (spot.occupantId === oldId) spot.occupantId = newSocketId;
      }
      if (this.creature.targetPlayerId === oldId) {
        this.creature.targetPlayerId = newSocketId;
      }
      const chan = this.activeChannels.get(oldId);
      if (chan) {
        this.activeChannels.delete(oldId);
        this.activeChannels.set(newSocketId, chan);
      }
      this.disconnectGrace.delete(oldId);
    }

    p.disconnected = false;
    this.disconnectGrace.delete(newSocketId);
    this.broadcastState();
    return p;
  }

  public abandonByToken(playerToken: string): boolean {
    const pid = this.tokenToPlayerId.get(playerToken);
    if (!pid) return this.getHumanCount() === 0;
    this.tokenToPlayerId.delete(playerToken);
    this.playerIdToToken.delete(pid);
    this.disconnectGrace.delete(pid);
    return this.removePlayer(pid);
  }

  public selectRole(id: string, role: SurvivorRole): void {
    if (this.phase !== 'lobby') return;
    const p = this.players.get(id);
    if (!p || p.isBot || !SURVIVOR_ROLES[role]) return;
    p.role = role;
    p.color = SURVIVOR_ROLES[role].color;
    this.broadcastState();
  }

  public removePlayer(id: string): boolean {
    const p = this.players.get(id);
    if (!p) return this.getHumanCount() === 0;

    if (p.hidingSpotId) {
      const spot = this.hidingSpots.find((s) => s.id === p.hidingSpotId);
      if (spot && spot.occupantId === id) spot.occupantId = null;
    }
    if (p.chairId) {
      const ch = this.chairs.find((c) => c.id === p.chairId);
      if (ch && ch.occupantId === id) ch.occupantId = null;
    }

    const wasHost = p.isHost;
    const tok = this.playerIdToToken.get(id);
    if (tok) {
      this.tokenToPlayerId.delete(tok);
      this.playerIdToToken.delete(id);
    }
    this.disconnectGrace.delete(id);
    this.players.delete(id);
    this.activeChannels.delete(id);
    this.holdingInteract.delete(id);

    const remainingHumans = Array.from(this.players.values()).filter((x) => !x.isBot);
    if (remainingHumans.length === 0) {
      this.stopLoop();
      this.clearMatchmakingCountdown();
      this.players.clear();
      return true;
    }

    if (wasHost) {
      remainingHumans[0].isHost = true;
    }

    this.updateMatchmakingCountdown();
    this.checkRoundEnd();
    this.broadcastState();
    return false;
  }

  private removeAllBots(): void {
    for (const [id, p] of Array.from(this.players.entries())) {
      if (p.isBot) {
        this.players.delete(id);
        this.activeChannels.delete(id);
        this.botAI.remove(id);
      }
    }
  }

  /** Automatically fills the room to 4 Survivors using AI Bots assigned to the missing roles! */
  private fillAiBotsToFour(): void {
    this.removeAllBots();
    const humans = Array.from(this.players.values()).filter((p) => !p.isBot);
    const takenRoles = new Set<SurvivorRole>(humans.map((p) => p.role));
    const missingRoles = ROLE_ORDER.filter((r) => !takenRoles.has(r));

    let botIndex = 0;
    while (this.players.size < 4) {
      const role = missingRoles.shift() ?? ROLE_ORDER[botIndex % ROLE_ORDER.length];
      const roleDef = SURVIVOR_ROLES[role];
      const spawn = this.map.playerSpawns[this.players.size % this.map.playerSpawns.length];
      const botId = `bot_${role}_${botIndex + 1}`;
      const bot: PlayerState = {
        id: botId,
        name: BOT_NAMES[role],
        isBot: true,
        role,
        x: spawn.x,
        y: 1.65,
        z: spawn.z,
        yaw: 0,
        pitch: 0,
        hearts: 1.0,
        maxHearts: 1.0,
        downedTimer: 0,
        chairId: null,
        chairTimer: 0,
        chairCount: 0,
        skillCooldown: 0,
        hitBoostTimer: 0,
        dazedTimer: 0,
        speedBoostTimer: 0,
        decodeBoostTimer: 0,
        shockTimer: 0,
        disconnected: false,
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
        color: roleDef.color,
      };
      this.players.set(botId, bot);
      botIndex++;
    }
  }

  public startRound(requesterId: string, chosenTheme?: LocationTheme): void {
    const requester = this.players.get(requesterId);
    if (!requester || !requester.isHost) return;

    // Find a Match strictly waits for real human players (minimum 2) — NEVER fills with AI bots!
    if (this.isMatchmaking && this.getHumanCount() < 2) {
      return;
    }

    this.clearMatchmakingCountdown();
    this.theme = chosenTheme || THEMES[Math.floor(Math.random() * THEMES.length)];
    this.mapSeed = Math.floor(Math.random() * 1_000_000_000);
    this.map = generateMap(this.mapSeed, this.theme);
    this.syncMapData();

    // Enter synchronized 'loading' phase — wait until ALL human players are inside!
    this.stopLoop();
    if (this.loadingFallbackTimer) {
      clearTimeout(this.loadingFallbackTimer);
      this.loadingFallbackTimer = null;
    }
    this.phase = 'loading';
    this.loadedHumans.clear();
    this.disconnectGrace.clear();
    this.outcome = null;
    this.endedByTimeout = false;
    this.startCountdown = 5.0;
    this.timeRemaining = this.roundDuration; // 1200s = 20 minutes
    this.powerOutage = false;
    this.powerOutageTimer = 0;
    this.shrinesCompleted = 0;
    this.gatesPowered = false;
    this.eventCooldown = 12 + Math.random() * 8;
    this.checkedSpots.clear();
    this.activeChannels.clear();
    this.holdingInteract.clear();
    this.botAI.clear();
    this.entityPath = [];
    this.entityRepathTimer = 0;
    this.targetPos = null;
    this.breakingPalletId = null;
    this.breakingPalletTimer = 0;
    this.lastSeenPos = null;
    this.chaseDuration = 0;
    this.timeSinceLastSeen = 0;
    this.witnessedHidingSpotId = null;
    this.lockerAmbushTimer = 0;
    this.sightCheckTimer = 0;
    this.matchElapsed = 0;
    this.entityIdleHuntTimer = 0;
    this.shrineLastScouted.clear();
    this.lastShrineProgress.clear();
    this.lastTargetPos.clear();
    this.guardingShrineTimer = 0;
    this.guardedShrineId = null;
    this.bonkChasePauseTimer = 0;
    this.helpPingCooldowns.clear();
    this.lastCalibTarget.clear();

    // In Find a Match: strictly real human players only (NO AI bots!).
    // In Solo / Private Rooms: auto-fill empty slots with AI Bots to reach 4 Survivors.
    if (this.isMatchmaking) {
      this.removeAllBots();
    } else {
      this.fillAiBotsToFour();
    }

    let idx = 0;
    for (const p of this.players.values()) {
      const spawn = this.map.playerSpawns[idx++ % this.map.playerSpawns.length];
      p.x = spawn.x;
      p.y = 1.65;
      p.z = spawn.z;
      p.yaw = 0;
      p.pitch = 0;
      p.hearts = 1.0;
      p.maxHearts = 1.0;
      p.downedTimer = 0;
      p.chairId = null;
      p.chairTimer = 0;
      p.chairCount = 0;
      p.skillCooldown = 0;
      p.hitBoostTimer = 0;
      p.dazedTimer = 0;
      p.speedBoostTimer = 0;
      p.decodeBoostTimer = 0;
      p.shockTimer = 0;
      p.disconnected = false;
      p.actionLabel = null;
      p.actionProgress = 0;
      p.isRunning = false;
      p.isCrouching = false;
      p.flashlightOn = true;
      p.isHiding = false;
      p.hidingSpotId = null;
      p.status = 'alive';
      p.score = 0;
      p.color = SURVIVOR_ROLES[p.role].color;
    }

    this.creature = this.createInitialCreature();
    this.scout = this.createInitialScout();
    this.scoutSkillCooldown = 8.0;
    this.scoutActiveTimer = 0;
    this.scoutTargetPos = null;
    this.scoutPath = [];
    this.scoutRepathTimer = 0;
    this.scoutHopTimer = 0;
    this.scoutHopCooldown = 8.5;
    this.scoutSqueakTimer = 4.5;
    this.scoutLastAlertAt = 0;
    this.scoutHopPhase = 0;
    this.mimicCooldown = 18;
    this.mimicLureTimer = 4.0;

    // Safety timeout: if a player's browser stalls, start anyway after 15s
    this.loadingFallbackTimer = setTimeout(() => {
      if (this.phase === 'loading') {
        this.beginActivePlay();
      }
    }, 15000);

    this.broadcastState();
  }

  public markClientReady(id: string): void {
    if (this.phase !== 'loading') return;
    const p = this.players.get(id);
    if (!p || p.isBot) return;
    this.loadedHumans.add(id);
    this.checkAllClientsReady();
    this.broadcastState();
  }

  private checkAllClientsReady(): void {
    if (this.phase !== 'loading') return;
    const connectedHumans = Array.from(this.players.values()).filter(
      (p) => !p.isBot && !p.disconnected
    );
    if (connectedHumans.length === 0) return;
    const allReady = connectedHumans.every((p) => this.loadedHumans.has(p.id));
    if (allReady) {
      this.beginActivePlay();
    }
  }

  private beginActivePlay(): void {
    if (this.phase !== 'loading') return;
    if (this.loadingFallbackTimer) {
      clearTimeout(this.loadingFallbackTimer);
      this.loadingFallbackTimer = null;
    }
    this.phase = 'playing';
    this.startCountdown = 5.0; // 5-second synchronized start countdown!
    this.startLoop();
    this.broadcastState();
  }

  public returnToLobby(requesterId: string): void {
    const requester = this.players.get(requesterId);
    if (!requester || !requester.isHost) return;
    this.stopLoop();
    this.removeAllBots();
    this.activeChannels.clear();
    this.holdingInteract.clear();
    this.disconnectGrace.clear();
    this.phase = 'lobby';
    this.outcome = null;
    this.endedByTimeout = false;
    this.startCountdown = 0;
    for (const p of this.players.values()) {
      p.status = 'alive';
      p.hearts = 1.0;
      p.downedTimer = 0;
      p.chairId = null;
      p.chairTimer = 0;
      p.chairCount = 0;
      p.isHiding = false;
      p.hidingSpotId = null;
      p.actionLabel = null;
      p.actionProgress = 0;
      p.score = 0;
    }
    this.broadcastState();
  }

  public handlePlayerInput(id: string, input: PlayerInputPayload): void {
    if (this.phase !== 'playing') return;
    const p = this.players.get(id);
    if (!p || p.isBot || (p.status !== 'alive' && p.status !== 'downed')) return;

    p.yaw = input.yaw;
    p.pitch = input.pitch;
    p.flashlightOn = p.status === 'alive' ? input.flashlightOn : false;

    // Hold players in place during the 5-second start countdown (looking around is still allowed!)
    if (this.startCountdown > 0) {
      p.isRunning = false;
      p.isCrouching = false;
      return;
    }

    if (p.isHiding) {
      p.isRunning = false;
      p.isCrouching = false;
      return;
    }

    const dist = Math.hypot(input.x - p.x, input.z - p.z);
    // Generous step budget prevents mobile/network jitter from rejecting valid movement (eliminates rubber-banding!)
    const maxStep = p.status === 'downed' ? 3.5 : 10.0;
    if (dist < maxStep) {
      if (isWalkable(this.map, input.x, input.z, 0.28, this.doors)) {
        p.x = input.x;
        p.y = p.status === 'downed' ? 0.45 : input.y;
        p.z = input.z;
      } else {
        // Independent axis slide if corner-clipping a wall or newly toggled door
        if (isWalkable(this.map, input.x, p.z, 0.28, this.doors)) p.x = input.x;
        if (isWalkable(this.map, p.x, input.z, 0.28, this.doors)) p.z = input.z;
        p.y = p.status === 'downed' ? 0.45 : input.y;
      }
    }

    // Only cancel an active channel if the player releases E / Hand OR deliberately walks away (>0.85m)
    if (input.isHoldingInteract === false) {
      this.holdingInteract.delete(id);
      if (this.activeChannels.has(id)) {
        this.activeChannels.delete(id);
        p.actionLabel = null;
        p.actionProgress = 0;
      }
    }
    const chan = this.activeChannels.get(id);
    if (chan && Math.hypot(p.x - chan.startX, p.z - chan.startZ) > 0.85) {
      this.activeChannels.delete(id);
      p.actionLabel = null;
      p.actionProgress = 0;
    }
    p.isCrouching = p.status === 'downed' ? true : Boolean(input.isCrouching);
    p.isRunning = p.status === 'alive' && !p.isCrouching && input.isRunning && dist > 0.01;

    if (p.status === 'alive' && dist > 0.02) {
      // Smarter Entity hearing: crouching is nearly silent (1.5m), walking is audible (9.5m), running is LOUD (22m)!
      const noiseRadius = p.isCrouching ? 1.5 : p.isRunning ? 22 : 9.5;
      this.registerNoise(p.x, p.z, noiseRadius);

      for (const tr of this.traps) {
        if (!tr.triggered && Math.hypot(tr.x - p.x, tr.z - p.z) < 0.72) {
          tr.triggered = true;
          this.registerNoise(tr.x, tr.z, 26);
          this.emitEvent({
            id: `evt_${Date.now()}_${Math.random()}`,
            type: 'trap_triggered',
            x: tr.x,
            z: tr.z,
            message: `${p.name} stepped on a floor trap!`,
            sound: 'locker_rattle',
            playerId: p.id,
            timestamp: Date.now(),
          });
        }
      }
    }

    // Check if Survivor walks through an OPEN Exit Gate or OPEN Secret Escape Hatch!
    if (p.status === 'alive') {
      if (this.gatesPowered) {
        for (const gate of this.exitGates) {
          if (gate.isOpen && Math.hypot(gate.x - p.x, gate.z - p.z) < 2.2) {
            this.escapePlayer(p);
            return;
          }
        }
      }
      if (this.hatch.isOpen && Math.hypot(this.hatch.x - p.x, this.hatch.z - p.z) < 2.1) {
        this.escapePlayer(p);
        return;
      }
    }
  }

  public handleStopInteract(id: string): void {
    this.holdingInteract.delete(id);
    const p = this.players.get(id);
    const chan = this.activeChannels.get(id);
    if (chan) {
      if (chan.kind === 'shrine' || chan.kind === 'gate') {
        this.lastCalibTarget.set(id, { kind: chan.kind, targetId: chan.targetId, at: Date.now() });
      }
      this.activeChannels.delete(id);
      if (p) {
        p.actionLabel = null;
        p.actionProgress = 0;
      }
      this.broadcastState();
    }
  }

  public handleInteract(id: string): void {
    if (this.phase !== 'playing' || this.startCountdown > 0) return;
    const p = this.players.get(id);
    if (!p || p.status !== 'alive') return;
    if (!p.isBot) {
      this.holdingInteract.add(id);
    }

    // Exit hiding spot
    if (p.isHiding) {
      const spot = this.hidingSpots.find((s) => s.id === p.hidingSpotId);
      if (spot) {
        spot.occupantId = null;
        spot.isOpen = true;
      }
      p.isHiding = false;
      p.hidingSpotId = null;
      this.broadcastState();
      return;
    }

    const existingChan = this.activeChannels.get(id);

    // 1. Rescue a chaired teammate!
    for (const ch of this.chairs) {
      if (ch.occupantId && Math.hypot(ch.x - p.x, ch.z - p.z) < 3.4) {
        // Do NOT reset progress if already rescuing this chair (e.g. holding or double-tapping E / USE)
        if (existingChan?.kind === 'rescue' && existingChan.targetId === ch.id) {
          return;
        }
        this.activeChannels.set(id, { kind: 'rescue', targetId: ch.id, startX: p.x, startZ: p.z });
        p.actionLabel = 'Rescuing Teammate';
        p.actionProgress = 1;
        this.broadcastState();
        return;
      }
    }

    // 2. Revive a knocked-down (0 heart) teammate!
    for (const other of this.players.values()) {
      if (other.id !== p.id && other.status === 'downed' && Math.hypot(other.x - p.x, other.z - p.z) < 3.3) {
        if (existingChan?.kind === 'revive' && existingChan.targetId === other.id) {
          return;
        }
        this.activeChannels.set(id, { kind: 'revive', targetId: other.id, startX: p.x, startZ: p.z });
        p.actionLabel = `Reviving ${other.name}`;
        p.actionProgress = 1;
        this.broadcastState();
        return;
      }
    }

    // 3. Slam an upright Wooden Pallet to block & stun the Entity!
    for (const pl of this.pallets) {
      if (pl.state === 'upright' && Math.hypot(pl.x - p.x, pl.z - p.z) < 2.65) {
        pl.state = 'dropped';
        this.registerNoise(pl.x, pl.z, 18);
        const cDist = Math.hypot(this.creature.x - pl.x, this.creature.z - pl.z);
        if (cDist < 3.4) {
          this.stunCreature(2.6, `${p.name} slammed a pallet and STUNNED the Entity!`);
          p.score += 200;
        } else {
          this.emitEvent({
            id: `evt_${Date.now()}`,
            type: 'pallet_dropped',
            x: pl.x,
            z: pl.z,
            sound: 'door_slam',
            timestamp: Date.now(),
          });
        }
        this.broadcastState();
        return;
      }
    }

    // 4. Cleanse a nearby Cursed Shrine! (Blocked while electrocuted for 2s!)
    for (const sh of this.shrines) {
      if (!sh.completed && Math.hypot(sh.x - p.x, sh.z - p.z) < 3.3) {
        if ((p.shockTimer ?? 0) > 0) {
          return;
        }
        if (existingChan?.kind === 'shrine' && existingChan.targetId === sh.id) {
          return;
        }
        this.activeChannels.set(id, { kind: 'shrine', targetId: sh.id, startX: p.x, startZ: p.z });
        p.actionLabel = 'Cleansing Shrine';
        p.actionProgress = Math.round(sh.progress * 10) / 10;
        this.broadcastState();
        return;
      }
    }

    // 5. Unlock a powered Exit Gate! (Blocked while electrocuted for 2s!)
    if (this.gatesPowered) {
      for (const gate of this.exitGates) {
        if (!gate.isOpen && Math.hypot(gate.x - p.x, gate.z - p.z) < 3.6) {
          if ((p.shockTimer ?? 0) > 0) {
            return;
          }
          if (existingChan?.kind === 'gate' && existingChan.targetId === gate.id) {
            return;
          }
          this.activeChannels.set(id, { kind: 'gate', targetId: gate.id, startX: p.x, startZ: p.z });
          p.actionLabel = `Unlocking ${gate.label}`;
          p.actionProgress = Math.round(gate.unlockProgress * 10) / 10;
          this.broadcastState();
          return;
        }
      }
    }

    // 5b. Jump into OPEN Secret Escape Hatch!
    if (this.hatch.isOpen && Math.hypot(this.hatch.x - p.x, this.hatch.z - p.z) < 2.8) {
      this.escapePlayer(p);
      return;
    }

    // 5c. Open a Mystery Horror Chest!
    for (const chest of this.chests) {
      if (!chest.opened && Math.hypot(chest.x - p.x, chest.z - p.z) < 2.9) {
        if (existingChan?.kind === 'chest' && existingChan.targetId === chest.id) {
          return;
        }
        this.activeChannels.set(id, { kind: 'chest', targetId: chest.id, startX: p.x, startZ: p.z });
        p.actionLabel = 'Opening Chest';
        p.actionProgress = Math.max(0.1, Math.round(chest.openProgress * 10) / 10);
        this.broadcastState();
        return;
      }
    }

    // 6. Open / Close Normal Doors (instant single press E / tap Hand!)
    let closestDoor: DoorData | null = null;
    let bestDoorD = 2.6;
    for (const d of this.doors) {
      const dc = gridToWorld(d.gx, d.gz);
      const dist = Math.hypot(dc.x - p.x, dc.z - p.z);
      if (dist < bestDoorD) {
        bestDoorD = dist;
        closestDoor = d;
      }
    }
    if (closestDoor) {
      this.toggleSpecificDoor(p, closestDoor);
      return;
    }

    // 7. Open / Hide in Locker, Cabinet, or Table
    let closestSpot: HidingSpotData | null = null;
    let closestSpotDist = 2.5;
    for (const spot of this.hidingSpots) {
      if (spot.occupantId) continue;
      const d = Math.hypot(spot.x - p.x, spot.z - p.z);
      if (d < closestSpotDist) {
        closestSpotDist = d;
        closestSpot = spot;
      }
    }
    if (closestSpot) {
      if ((closestSpot.type === 'locker' || closestSpot.type === 'cabinet') && !closestSpot.isOpen) {
        closestSpot.isOpen = true;
        this.emitEvent({
          id: `evt_${Date.now()}`,
          type: 'door_toggle',
          x: closestSpot.x,
          z: closestSpot.z,
          sound: closestSpot.type === 'locker' ? 'locker_close' : 'door_open',
          timestamp: Date.now(),
        });
        this.broadcastState();
        return;
      }

      closestSpot.occupantId = p.id;
      closestSpot.isOpen = false;
      p.isHiding = true;
      p.hidingSpotId = closestSpot.id;
      p.isRunning = false;
      p.flashlightOn = false;

      const cDist = Math.hypot(closestSpot.x - this.creature.x, closestSpot.z - this.creature.z);
      const saw =
        this.creature.behavior !== 'retreat' &&
        this.creature.stunTimer <= 0 &&
        ((cDist < 19 &&
          hasLineOfSight(this.map, this.creature.x, this.creature.z, closestSpot.x, closestSpot.z, this.doors)) ||
          cDist < 7.5);
      if (saw) {
        this.witnessedHidingSpotId = closestSpot.id;
        this.lockerAmbushTimer = 0;
        this.creature.mimicMode = 'none';
        this.creature.behavior = 'investigate';
        this.targetPos = { x: closestSpot.x, z: closestSpot.z };
      }

      this.emitEvent({
        id: `evt_${Date.now()}`,
        type: 'door_toggle',
        x: closestSpot.x,
        z: closestSpot.z,
        sound: closestSpot.type === 'locker' ? 'locker_close' : 'hiding_enter',
        timestamp: Date.now(),
      });
      this.broadcastState();
    }
  }

  private toggleSpecificDoor(p: PlayerState, door: DoorData): void {
    door.isOpen = !door.isOpen;
    const dc = gridToWorld(door.gx, door.gz);
    this.registerNoise(dc.x, dc.z, p.isCrouching ? 3 : 11);
    this.emitEvent({
      id: `evt_${Date.now()}`,
      type: 'door_toggle',
      x: dc.x,
      z: dc.z,
      sound: door.isOpen ? 'door_open' : 'door_close',
      timestamp: Date.now(),
    });
    this.broadcastState();
  }

  /** Calibration Skill Check result (stopping decoding inside the RED zone succeeds silently without alerting Entity!) */
  public handleSkillCheck(id: string, outcome: SkillCheckOutcome): void {
    if (this.phase !== 'playing' || this.startCountdown > 0) return;
    const p = this.players.get(id);
    if (!p || p.status !== 'alive') return;

    const now = Date.now();
    const activeChan = this.activeChannels.get(id);
    const recent = this.lastCalibTarget.get(id);
    const target: { kind: 'shrine' | 'gate'; targetId: string } | null =
      activeChan && (activeChan.kind === 'shrine' || activeChan.kind === 'gate')
        ? { kind: activeChan.kind, targetId: activeChan.targetId }
        : recent && now - recent.at <= 1800
        ? { kind: recent.kind, targetId: recent.targetId }
        : null;
    this.lastCalibTarget.delete(id);
    if (!target) return;

    if (target.kind === 'shrine') {
      const sh = this.shrines.find((s) => s.id === target.targetId);
      if (!sh || sh.completed) return;
      if (outcome === 'great') {
        p.score += 75;
        this.advanceShrine(sh, 6, p);
        this.emitEvent({
          id: `evt_sc_${now}`,
          type: 'skill_check_great',
          x: sh.x,
          z: sh.z,
          message: 'GREAT STOP! (+6% Shrine)',
          sound: 'skill_check_great',
          playerId: p.id,
          timestamp: now,
        });
      } else if (outcome === 'good') {
        p.score += 25;
        this.advanceShrine(sh, 2.5, p);
      } else {
        sh.progress = Math.max(0, sh.progress - 8);
        p.shockTimer = 2.0;
        this.activeChannels.delete(p.id);
        this.holdingInteract.delete(p.id);
        p.actionLabel = null;
        p.actionProgress = 0;
        this.registerNoise(sh.x, sh.z, 42);
        this.emitEvent({
          id: `evt_sc_${now}`,
          type: 'skill_check_miss',
          x: sh.x,
          z: sh.z,
          message: '⚡ ELECTROCUTED! Shrine shock — cannot decode for 2s!',
          sound: 'electric_shock',
          playerId: p.id,
          timestamp: now,
        });
      }
      this.broadcastState();
    } else if (target.kind === 'gate') {
      const gate = this.exitGates.find((g) => g.id === target.targetId);
      if (!gate || gate.isOpen) return;
      if (outcome === 'great') {
        p.score += 75;
        gate.unlockProgress = Math.min(100, gate.unlockProgress + 6);
        p.actionProgress = Math.round(gate.unlockProgress * 10) / 10;
        this.emitEvent({
          id: `evt_sc_${now}`,
          type: 'skill_check_great',
          x: gate.x,
          z: gate.z,
          message: 'GREAT STOP! (+6% Gate)',
          sound: 'skill_check_great',
          playerId: p.id,
          timestamp: now,
        });
      } else if (outcome === 'good') {
        p.score += 25;
        gate.unlockProgress = Math.min(100, gate.unlockProgress + 2.5);
        p.actionProgress = Math.round(gate.unlockProgress * 10) / 10;
      } else {
        gate.unlockProgress = Math.max(0, gate.unlockProgress - 8);
        p.shockTimer = 2.0;
        this.activeChannels.delete(p.id);
        this.holdingInteract.delete(p.id);
        p.actionLabel = null;
        p.actionProgress = 0;
        this.registerNoise(gate.x, gate.z, 42);
        this.emitEvent({
          id: `evt_sc_${now}`,
          type: 'skill_check_miss',
          x: gate.x,
          z: gate.z,
          message: '⚡ ELECTROCUTED! Gate shock — cannot decode for 2s!',
          sound: 'electric_shock',
          playerId: p.id,
          timestamp: now,
        });
      }
      if (gate.unlockProgress >= 100 && !gate.isOpen) {
        gate.isOpen = true;
        this.activeChannels.delete(p.id);
        p.actionLabel = null;
        p.actionProgress = 0;
        this.emitEvent({
          id: `evt_${now}`,
          type: 'gate_opened',
          x: gate.x,
          z: gate.z,
          message: `${gate.label} IS OPEN! ESCAPE NOW!`,
          sound: 'exit_unlocked',
          timestamp: now,
        });
      }
      this.broadcastState();
    }
  }

  /** Flashlight Face-Blind counterplay: shining beam into Entity's face stuns it for 2.2s! */
  public handleFlashlightBlind(id: string): void {
    if (this.phase !== 'playing' || this.startCountdown > 0) return;
    const p = this.players.get(id);
    if (!p || p.status !== 'alive' || !p.flashlightOn || p.isHiding) return;
    if (this.creature.stunTimer > 0 || this.creature.behavior === 'retreat') return;
    const d = Math.hypot(this.creature.x - p.x, this.creature.z - p.z);
    if (d > 9.5) return;
    if (!hasLineOfSight(this.map, p.x, p.z, this.creature.x, this.creature.z, this.doors)) return;

    p.score += 150;
    this.stunCreature(1.9, `${p.name} BLINDED the Entity with their flashlight!`, p.id);
    this.emitEvent({
      id: `evt_blind_${Date.now()}`,
      type: 'entity_blinded',
      x: this.creature.x,
      z: this.creature.z,
      vfx: 'stun',
      sound: 'flashlight_blind',
      playerId: p.id,
      timestamp: Date.now(),
    });
    this.broadcastState();
  }

  private checkHatchState(): void {
    const aliveOrDowned = Array.from(this.players.values()).filter(
      (p) => p.status === 'alive' || p.status === 'downed' || p.status === 'chaired'
    );
    const shouldReveal = this.shrinesCompleted >= 2 || aliveOrDowned.length <= 1;
    if (shouldReveal && !this.hatch.revealed) {
      this.hatch.revealed = true;
      this.emitEvent({
        id: `evt_hatch_rev_${Date.now()}`,
        type: 'hatch_revealed',
        x: this.hatch.x,
        z: this.hatch.z,
        message: 'A Secret Escape Hatch has appeared somewhere on the map...',
        sound: 'pickup_key',
        timestamp: Date.now(),
      });
    }
    if (aliveOrDowned.length === 1 && !this.hatch.isOpen) {
      this.hatch.revealed = true;
      this.hatch.isOpen = true;
      this.emitEvent({
        id: `evt_hatch_open_${Date.now()}`,
        type: 'hatch_opened',
        x: this.hatch.x,
        z: this.hatch.z,
        message: 'LAST SURVIVOR! The Secret Escape Hatch is OPEN — listen for its hum!',
        sound: 'exit_unlocked',
        timestamp: Date.now(),
      });
    }
  }

  /** Active Role Skill ([Q]) for the 4 focused roles */
  public handleUseSkill(id: string): void {
    if (this.phase !== 'playing' || this.startCountdown > 0) return;
    const p = this.players.get(id);
    if (!p || p.status !== 'alive' || p.isHiding || p.skillCooldown > 0) return;

    const roleDef = SURVIVOR_ROLES[p.role];
    p.skillCooldown = roleDef.skillCooldown;

    if (p.role === 'healer') {
      // Sanctuary Mend: heals +0.5 Heart (half heart) to self AND nearby teammates within 14m!
      let healedNames: string[] = [];
      for (const ally of this.players.values()) {
        if (ally.status !== 'alive') continue;
        const d = Math.hypot(ally.x - p.x, ally.z - p.z);
        if (d <= 14.0 && ally.hearts < ally.maxHearts) {
          ally.hearts = Math.min(ally.maxHearts, Math.round((ally.hearts + 0.5) * 10) / 10);
          healedNames.push(ally.name);
        }
      }
      p.score += healedNames.length > 0 ? 150 * healedNames.length : 50;
      this.emitEvent({
        id: `evt_${Date.now()}`,
        type: 'skill_used',
        x: p.x,
        z: p.z,
        vfx: 'heal',
        playerId: p.id,
        message:
          healedNames.length > 0
            ? `${p.name} used Sanctuary Mend (+½ Heart to ${healedNames.join(', ')})!`
            : `${p.name} cast Sanctuary Mend (Everyone is full heart)!`,
        sound: 'skill_heal',
        timestamp: Date.now(),
      });
    } else if (p.role === 'decoder') {
      // Sacred Focus: +12% surge to nearest Shrine & +35% decode speed for 8s!
      p.decodeBoostTimer = 8.0;
      let bestShrine: ShrineData | null = null;
      let bestD = Infinity;
      for (const sh of this.shrines) {
        if (sh.completed) continue;
        const d = Math.hypot(sh.x - p.x, sh.z - p.z);
        if (d < bestD) {
          bestD = d;
          bestShrine = sh;
        }
      }
      if (bestShrine) {
        this.advanceShrine(bestShrine, 12, p);
      }
      this.emitEvent({
        id: `evt_${Date.now()}`,
        type: 'skill_used',
        x: bestShrine?.x ?? p.x,
        z: bestShrine?.z ?? p.z,
        vfx: 'decode',
        playerId: p.id,
        message: `${p.name} activated Sacred Focus (+12% Shrine & +35% decode)!`,
        sound: 'skill_decode',
        timestamp: Date.now(),
      });
    } else if (p.role === 'rescuer') {
      // Holy Intervention: blinding prayer shockwave (11m) stuns Entity for 2.4s!
      const dist = Math.hypot(this.creature.x - p.x, this.creature.z - p.z);
      if (dist <= 11.0) {
        this.stunCreature(2.4, `${p.name} unleashed Holy Intervention — Entity stunned!`, p.id);
        p.score += 180;
      } else {
        this.emitEvent({
          id: `evt_${Date.now()}`,
          type: 'skill_used',
          x: p.x,
          z: p.z,
          vfx: 'stun',
          playerId: p.id,
          message: `${p.name} fired Holy Intervention (Entity out of range!)`,
          sound: 'skill_stun',
          timestamp: Date.now(),
        });
      }
    } else if (p.role === 'support') {
      // Wind of Grace: grants +26% movement speed for 6s to self AND teammates within 15m!
      let boosted = 0;
      for (const ally of this.players.values()) {
        if (ally.status !== 'alive') continue;
        if (Math.hypot(ally.x - p.x, ally.z - p.z) <= 15.0) {
          ally.speedBoostTimer = Math.max(ally.speedBoostTimer, 6.0);
          boosted++;
        }
      }
      p.score += 120;
      this.emitEvent({
        id: `evt_${Date.now()}`,
        type: 'skill_used',
        x: p.x,
        z: p.z,
        vfx: 'speed',
        playerId: p.id,
        message: `${p.name} cast Wind of Grace (+26% Speed to ${boosted} survivor${boosted === 1 ? '' : 's'})!`,
        sound: 'skill_speed',
        timestamp: Date.now(),
      });
    }

    this.broadcastState();
  }

  /** Reciting a Bible verse aloud: surges Shrine progress (+14%) AND repels approaching Entity! */
  public handleRepelCreature(id: string): void {
    if (this.phase !== 'playing') return;
    const p = this.players.get(id);
    if (!p || p.status !== 'alive') return;

    const nearShrine = this.shrines.find(
      (sh) => !sh.completed && Math.hypot(sh.x - p.x, sh.z - p.z) < 3.5
    );
    if (nearShrine) {
      this.advanceShrine(nearShrine, 14, p);
    }

    const dist = Math.hypot(p.x - this.creature.x, p.z - this.creature.z);
    if (dist <= 20) {
      this.creature.behavior = 'retreat';
      this.creature.mimicMode = 'none';
      this.creature.targetPlayerId = null;
      this.creature.speed = 5.6;
      this.behaviorTimer = 6.0;
      this.witnessedHidingSpotId = null;
      this.targetPos = this.pickFarthestWalkablePoint(p.x, p.z);
      this.entityPath = [];
      this.entityRepathTimer = 0;
      p.score += 150;
      this.emitEvent({
        id: `evt_${Date.now()}`,
        type: 'creature_repelled',
        x: this.creature.x,
        z: this.creature.z,
        vfx: 'stun',
        message: `${p.name} spoke the Scripture! The Entity recoils!`,
        sound: 'holy_repel',
        playerId: p.id,
        timestamp: Date.now(),
      });
    }
    this.broadcastState();
  }

  private stunCreature(seconds: number, message: string, casterId?: string): void {
    this.creature.behavior = 'stunned';
    this.creature.mimicMode = 'none';
    this.creature.stunTimer = Math.max(this.creature.stunTimer, seconds);
    this.creature.targetPlayerId = null;
    this.witnessedHidingSpotId = null;
    this.breakingPalletId = null;
    if (this.scout.active) {
      this.scout.behavior = 'returning';
      this.scout.spottedPlayerId = null;
      this.scout.spotTimer = 0;
    }
    this.emitEvent({
      id: `evt_${Date.now()}`,
      type: 'pallet_stun',
      x: this.creature.x,
      z: this.creature.z,
      vfx: 'stun',
      playerId: casterId,
      message,
      sound: 'skill_stun',
      timestamp: Date.now(),
    });
  }

  private advanceShrine(sh: ShrineData, amount: number, p: PlayerState): void {
    if (sh.completed) return;
    sh.progress = Math.min(100, sh.progress + amount);
    p.actionProgress = Math.round(sh.progress * 10) / 10;
    if (sh.progress >= 100) {
      sh.completed = true;
      this.shrinesCompleted += 1;
      p.score += 300;
      this.activeChannels.delete(p.id);
      p.actionLabel = null;
      p.actionProgress = 0;

      if (this.shrinesCompleted >= this.map.shrinesRequired && !this.gatesPowered) {
        this.gatesPowered = true;
        this.emitEvent({
          id: `evt_${Date.now()}`,
          type: 'gates_powered',
          x: sh.x,
          z: sh.z,
          message: 'ALL 5 SHRINES CLEANSED! UNLOCK EXIT GATE A OR B!',
          sound: 'exit_unlocked',
          timestamp: Date.now(),
        });
      } else {
        this.emitEvent({
          id: `evt_${Date.now()}`,
          type: 'shrine_completed',
          x: sh.x,
          z: sh.z,
          vfx: 'decode',
          message: `Shrine Cleansed! (${this.shrinesCompleted}/${this.map.shrinesRequired})`,
          sound: 'pickup_key',
          timestamp: Date.now(),
        });
      }
      this.checkHatchState();
    }
  }

  /** Returns dynamic Entity escalation stats scaling with BOTH Shrines Cleansed and match time! */
  private getEntityPhaseStats(): { patrol: number; chase: number; cooldown: number } {
    if (this.gatesPowered || this.shrinesCompleted >= 4 || this.matchElapsed >= 480) {
      // Endgame Bloodlust (4+ Shrines, Gates Powered, or 8:00+) — relentless hunter!
      return { patrol: 3.75, chase: 5.15, cooldown: 1.45 };
    }
    if (this.shrinesCompleted >= 2 || this.matchElapsed >= 240) {
      // Mid Game Escalation (2-3 Shrines or 4:00+)
      return { patrol: 3.45, chase: 4.9, cooldown: 1.65 };
    }
    // Early Stalker Phase — faster than straight-line sprinting (4.65 vs 4.30) so pallets, corners & skills matter!
    return { patrol: 3.2, chase: 4.65, cooldown: 1.85 };
  }

  /** 1-Heart Bonk System: 1.0 -> 0.5 (Half Heart), 0.5 -> 0 (Knockdown!) + Reveals Entity for 3s ONLY on bonk! */
  private bonkSurvivor(p: PlayerState): void {
    if (p.status !== 'alive') return;
    this.creature.attackCooldown = this.getEntityPhaseStats().cooldown;
    this.creature.revealTimer = 3.0; // Show Entity location ONLY for 3s when someone gets bonked!
    this.activeChannels.delete(p.id);
    this.holdingInteract.delete(p.id);
    p.actionLabel = null;
    p.actionProgress = 0;

    // Release from hiding if caught inside a locker/cabinet
    if (p.hidingSpotId) {
      const spot = this.hidingSpots.find((s) => s.id === p.hidingSpotId);
      if (spot) {
        spot.occupantId = null;
        spot.isOpen = true;
      }
      p.hidingSpotId = null;
      p.isHiding = false;
    }

    p.hearts = Math.max(0, Math.round((p.hearts - 0.5) * 10) / 10);
    if (p.hearts > 0) {
      // 1st bonk: Half Heart (1/2) + daze stars (2.4s) + tense 2.9s escape burst!
      // Brief 1.35s blade-wipe pause so you must break LOS around corners instead of running straight!
      this.creature.attackCooldown = Math.max(this.getEntityPhaseStats().cooldown, 1.75);
      this.bonkChasePauseTimer = 1.35;
      this.chaseDuration = 0;
      this.creature.behavior = 'patrol';
      this.creature.targetPlayerId = null;
      this.creature.speed = 0;
      this.entityPath = [];
      this.lastSeenPos = null;
      p.hitBoostTimer = 2.9;
      p.dazedTimer = 2.4;
      this.emitEvent({
        id: `evt_${Date.now()}`,
        type: 'player_hit',
        x: p.x,
        z: p.z,
        vfx: 'bonk',
        message: `${p.name} was bonked! ADRENALINE SPEED BURST! (½ Heart left!)`,
        sound: 'creature_roar',
        playerId: p.id,
        timestamp: Date.now(),
      });
    } else {
      // 2nd bonk: 0 Hearts -> KNOCKDOWN + spinning daze stars! (42s bleedout creates urgent rescues!)
      p.status = 'downed';
      p.downedTimer = 42;
      p.dazedTimer = 5.0;
      p.isRunning = false;
      p.isCrouching = true;
      p.flashlightOn = false;
      this.emitEvent({
        id: `evt_${Date.now()}`,
        type: 'player_downed',
        x: p.x,
        z: p.z,
        vfx: 'bonk',
        message: `${p.name} is KNOCKED DOWN! Revive them before the Entity grabs them!`,
        sound: 'creature_roar',
        playerId: p.id,
        timestamp: Date.now(),
      });
      this.checkRoundEnd();
    }
    this.broadcastState();
  }

  private chairSurvivor(p: PlayerState): void {
    this.creature.mimicMode = 'none';
    this.creature.attackCooldown = 1.4;
    p.hearts = 0;
    p.downedTimer = 0;
    p.chairCount += 1;

    if (p.chairCount >= 3) {
      p.status = 'eliminated';
      p.chairId = null;
      p.chairTimer = 0;
      this.emitEvent({
        id: `evt_${Date.now()}`,
        type: 'player_eliminated',
        x: p.x,
        z: p.z,
        message: `${p.name} was eliminated!`,
        sound: 'creature_growl', // Do NOT play scream on elimination (only when caught!)
        playerId: p.id,
        timestamp: Date.now(),
      });
      this.checkRoundEnd();
      return;
    }

    let bestChair: ChairData | null = null;
    let bestD = Infinity;
    for (const ch of this.chairs) {
      if (ch.occupantId) continue;
      const d = Math.hypot(ch.x - p.x, ch.z - p.z);
      if (d < bestD) {
        bestD = d;
        bestChair = ch;
      }
    }
    if (bestChair) {
      bestChair.occupantId = p.id;
      p.chairId = bestChair.id;
      p.x = bestChair.x;
      p.z = bestChair.z;
      p.yaw = bestChair.rotation + Math.PI;
    }
    p.status = 'chaired';
    p.chairTimer = p.chairCount === 1 ? 75 : 48; // Urgent 1:15 on 1st capture, 48s on 2nd capture!
    this.emitEvent({
      id: `evt_${Date.now()}`,
      type: 'player_chaired',
      x: p.x,
      z: p.z,
      message: `${p.name} was tied to a Blood Chair! Rescue them!`,
      sound: 'jumpscare',
      playerId: p.id,
      timestamp: Date.now(),
    });
    this.checkRoundEnd();
  }

  /** Tied survivor calls for help from a Blood Chair — notifies all active players! */
  public handleCallForHelp(id: string): void {
    if (this.phase !== 'playing') return;
    const p = this.players.get(id);
    if (!p || p.status !== 'chaired') return;
    const now = Date.now();
    const last = this.helpPingCooldowns.get(id) ?? 0;
    if (now - last < 3800) return;
    this.helpPingCooldowns.set(id, now);
    const cleanName = p.name.replace(' [AI]', '');
    this.emitEvent({
      id: `evt_${now}`,
      type: 'help_ping',
      x: p.x,
      z: p.z,
      vfx: 'stun',
      message: `${cleanName} needs help!`,
      sound: 'help_ping',
      playerId: p.id,
      timestamp: now,
    });
  }

  private escapePlayer(p: PlayerState): void {
    if (p.status !== 'alive') return;
    p.status = 'escaped';
    p.score += 600;
    this.activeChannels.delete(p.id);
    this.holdingInteract.delete(p.id);
    p.actionLabel = null;
    p.actionProgress = 0;
    this.emitEvent({
      id: `evt_${Date.now()}`,
      type: 'player_escaped',
      x: p.x,
      z: p.z,
      message: `${p.name} escaped!`,
      sound: 'escaped',
      playerId: p.id,
      timestamp: Date.now(),
    });
    this.checkRoundEnd();
    this.broadcastState();
  }

  private registerNoise(x: number, z: number, radius: number): void {
    if (this.creature.behavior === 'retreat' || this.creature.stunTimer > 0) return;
    const dist = Math.hypot(x - this.creature.x, z - this.creature.z);
    if (dist <= radius && this.creature.behavior !== 'chase') {
      this.targetPos = { x: x + (Math.random() - 0.5) * 1.1, z: z + (Math.random() - 0.5) * 1.1 };
      this.entityPath = [];
      this.entityRepathTimer = 0;
      this.creature.behavior = 'investigate';
      this.guardingShrineTimer = 0; // Interrupt passive shrine scan immediately to investigate loud steps!
      this.creature.speed = this.getEntityPhaseStats().patrol + 0.35;
      this.creature.alertLevel = Math.min(1, this.creature.alertLevel + 0.45);
      this.behaviorTimer = 11;
    }
  }

  private startLoop(): void {
    this.stopLoop();
    this.lastTickTime = Date.now();
    // 50ms (20Hz) lean sync tick — pairs with compact single-MTU delta packets & 60 FPS client interpolation!
    this.tickInterval = setInterval(() => this.tick(), 50);
  }

  private stopLoop(): void {
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
    if (this.loadingFallbackTimer) {
      clearTimeout(this.loadingFallbackTimer);
      this.loadingFallbackTimer = null;
    }
  }

  private tick(): void {
    if (this.phase !== 'playing') return;
    const now = Date.now();
    const dt = Math.min(0.1, (now - this.lastTickTime) / 1000);
    this.lastTickTime = now;

    // 5-second pre-match countdown: hold timer, Entity AI, and AI Bots until countdown hits 0!
    if (this.startCountdown > 0) {
      this.startCountdown = Math.max(0, this.startCountdown - dt);
      this.broadcastState();
      return;
    }

    // Round timer & elapsed (20:00 match — if time runs out, ALL remaining survivors are killed with global jumpscare!)
    this.matchElapsed += dt;
    this.timeRemaining = Math.max(0, this.timeRemaining - dt);
    if (this.timeRemaining <= 0) {
      this.endedByTimeout = true;
      for (const p of this.players.values()) {
        if (p.status === 'alive' || p.status === 'downed' || p.status === 'chaired') {
          p.status = 'eliminated';
        }
      }
      this.emitEvent({
        id: `evt_timeout_${now}`,
        type: 'time_up',
        x: this.creature.x,
        z: this.creature.z,
        message: "TIME'S UP — YOU ALL GET KILLED!",
        sound: 'jumpscare',
        timestamp: now,
      });
      this.finishRound();
      this.broadcastState();
      return;
    }

    // Creature cooldowns (Entity location is ONLY revealed for 3s when someone gets bonked!)
    if (this.creature.attackCooldown > 0)
      this.creature.attackCooldown = Math.max(0, this.creature.attackCooldown - dt);
    if (this.creature.revealTimer > 0)
      this.creature.revealTimer = Math.max(0, this.creature.revealTimer - dt);
    if (this.creature.stunTimer > 0) {
      this.creature.stunTimer = Math.max(0, this.creature.stunTimer - dt);
      if (this.creature.stunTimer <= 0 && this.creature.behavior === 'stunned') {
        this.creature.behavior = 'patrol';
      }
    }

    // Expire disconnected human players whose 90s reconnect grace window ran out
    for (const [pid, secsLeft] of Array.from(this.disconnectGrace.entries())) {
      const next = secsLeft - dt;
      if (next <= 0) {
        this.disconnectGrace.delete(pid);
        const empty = this.removePlayer(pid);
        if (empty) return;
      } else {
        this.disconnectGrace.set(pid, next);
      }
    }

    // Per-player timers, Knockdown timers, Blood Chair timers, AI Bots, and Channeling
    for (const p of this.players.values()) {
      if (p.skillCooldown > 0) p.skillCooldown = Math.max(0, p.skillCooldown - dt);
      if (p.hitBoostTimer > 0) p.hitBoostTimer = Math.max(0, p.hitBoostTimer - dt);
      if (p.dazedTimer > 0) p.dazedTimer = Math.max(0, p.dazedTimer - dt);
      if (p.speedBoostTimer > 0) p.speedBoostTimer = Math.max(0, p.speedBoostTimer - dt);
      if (p.decodeBoostTimer > 0) p.decodeBoostTimer = Math.max(0, p.decodeBoostTimer - dt);
      if (p.shockTimer > 0) p.shockTimer = Math.max(0, p.shockTimer - dt);

      // Knocked down countdown
      if (p.status === 'downed') {
        p.downedTimer = Math.max(0, p.downedTimer - dt);
        if (p.downedTimer <= 0) {
          this.chairSurvivor(p);
          continue;
        }
      }

      // Chaired countdown
      if (p.status === 'chaired') {
        p.chairTimer = Math.max(0, p.chairTimer - dt);
        if (p.chairTimer <= 0) {
          p.status = 'eliminated';
          if (p.chairId) {
            const ch = this.chairs.find((c) => c.id === p.chairId);
            if (ch) ch.occupantId = null;
            p.chairId = null;
          }
          this.emitEvent({
            id: `evt_${now}_${Math.random()}`,
            type: 'player_eliminated',
            x: p.x,
            z: p.z,
            message: `${p.name} was eliminated on the Blood Chair!`,
            sound: 'creature_growl', // Do NOT play scream on elimination!
            playerId: p.id,
            timestamp: now,
          });
          this.checkRoundEnd();
        }
        continue;
      }

      // Run AI Teammate Brain for Bot Survivors (brief 1.4s match-start beat so you see your squad first!)
      if (p.isBot && this.matchElapsed >= 1.4 && (p.status === 'alive' || p.status === 'downed')) {
        this.botAI.update(p, dt, {
          map: this.map,
          players: this.players,
          creature: this.creature,
          shrines: this.shrines,
          pallets: this.pallets,
          chairs: this.chairs,
          exitGates: this.exitGates,
          hatch: this.hatch,
          doors: this.doors,
          gatesPowered: this.gatesPowered,
          isChanneling: (botId) => this.activeChannels.has(botId),
          onCancelChannel: (botId) => {
            this.activeChannels.delete(botId);
            const bp = this.players.get(botId);
            if (bp) {
              bp.actionLabel = null;
              bp.actionProgress = 0;
            }
          },
          onInteract: (botId) => this.handleInteract(botId),
          onUseSkill: (botId) => this.handleUseSkill(botId),
          onEscape: (bot) => this.escapePlayer(bot),
          onToggleDoor: (bot, door) => this.toggleSpecificDoor(bot, door),
        });
        // Running AI Bots also produce loud footsteps the Entity can hear!
        if (p.status === 'alive' && p.isRunning) {
          this.registerNoise(p.x, p.z, 20);
        }
      }

      // Channeling progress (humans MUST keep holding E / mobile Hand button!)
      const chan = this.activeChannels.get(p.id);
      if (chan && p.status === 'alive') {
        if (!p.isBot && !this.holdingInteract.has(p.id)) {
          this.activeChannels.delete(p.id);
          p.actionLabel = null;
          p.actionProgress = 0;
          continue;
        }
        const roleDef = SURVIVOR_ROLES[p.role];
        const decodeBoost = p.decodeBoostTimer > 0 ? 1.35 : 1.0;
        const botPace = p.isBot ? 0.8 : 1.0;

        if (chan.kind === 'shrine') {
          const sh = this.shrines.find((s) => s.id === chan.targetId);
          if (!sh || sh.completed || p.shockTimer > 0 || Math.hypot(sh.x - p.x, sh.z - p.z) > 3.8) {
            this.activeChannels.delete(p.id);
            p.actionLabel = null;
            p.actionProgress = 0;
          } else {
            // Tense survival-horror decode pacing (~75s base, ~60s Decoder; AI bots assist without solo-carrying!)
            this.advanceShrine(sh, 1.32 * roleDef.decodeSpeedMult * decodeBoost * botPace * dt, p);
          }
        } else if (chan.kind === 'gate') {
          const gate = this.exitGates.find((g) => g.id === chan.targetId);
          if (!gate || gate.isOpen || p.shockTimer > 0 || Math.hypot(gate.x - p.x, gate.z - p.z) > 4.0) {
            this.activeChannels.delete(p.id);
            p.actionLabel = null;
            p.actionProgress = 0;
          } else {
            gate.unlockProgress = Math.min(
              100,
              gate.unlockProgress + 3.0 * roleDef.decodeSpeedMult * botPace * dt
            );
            p.actionProgress = Math.round(gate.unlockProgress * 10) / 10;
            if (gate.unlockProgress >= 100) {
              gate.isOpen = true;
              this.activeChannels.delete(p.id);
              p.actionLabel = null;
              p.actionProgress = 0;
              this.emitEvent({
                id: `evt_${now}`,
                type: 'gate_opened',
                x: gate.x,
                z: gate.z,
                message: `${gate.label} IS OPEN! ESCAPE NOW!`,
                sound: 'exit_unlocked',
                timestamp: now,
              });
            }
          }
        } else if (chan.kind === 'rescue') {
          const ch = this.chairs.find((c) => c.id === chan.targetId);
          const victim = ch?.occupantId ? this.players.get(ch.occupantId) : null;
          if (
            !ch ||
            !victim ||
            victim.status !== 'chaired' ||
            Math.hypot(ch.x - p.x, ch.z - p.z) > 3.9
          ) {
            this.activeChannels.delete(p.id);
            p.actionLabel = null;
            p.actionProgress = 0;
          } else {
            p.actionProgress =
              Math.round(Math.min(100, p.actionProgress + 36 * roleDef.rescueSpeedMult * dt) * 10) / 10;
            if (p.actionProgress >= 100) {
              ch.occupantId = null;
              victim.chairId = null;
              victim.status = 'alive';
              victim.hearts = 0.5;
              victim.y = 1.65;
              victim.isCrouching = false;
              victim.isRunning = false;
              victim.flashlightOn = true;
              victim.hitBoostTimer = p.role === 'rescuer' ? 2.8 : 2.3;
              // Ensure rescued survivor lands on guaranteed walkable ground (never wedged in a wall-side chair!)
              if (this.map && !isWalkable(this.map, victim.x, victim.z, 0.36, this.doors)) {
                victim.x = p.x;
                victim.z = p.z;
              }
              p.score += 250;
              this.activeChannels.delete(p.id);
              p.actionLabel = null;
              p.actionProgress = 0;
              this.emitEvent({
                id: `evt_${now}`,
                type: 'player_rescued',
                x: ch.x,
                z: ch.z,
                vfx: 'heal',
                message: `${p.name} rescued ${victim.name} (½ Heart)!`,
                sound: 'holy_repel',
                timestamp: now,
              });
            }
          }
        } else if (chan.kind === 'revive') {
          const victim = this.players.get(chan.targetId);
          if (
            !victim ||
            victim.status !== 'downed' ||
            Math.hypot(victim.x - p.x, victim.z - p.z) > 3.9
          ) {
            this.activeChannels.delete(p.id);
            p.actionLabel = null;
            p.actionProgress = 0;
          } else {
            p.actionProgress =
              Math.round(Math.min(100, p.actionProgress + 22 * roleDef.reviveSpeedMult * dt) * 10) / 10;
            if (p.actionProgress >= 100) {
              victim.status = 'alive';
              victim.hearts = 0.5;
              victim.y = 1.65;
              victim.isCrouching = false;
              victim.isRunning = false;
              victim.flashlightOn = true;
              victim.downedTimer = 0;
              victim.hitBoostTimer = 2.2;
              p.score += 200;
              this.activeChannels.delete(p.id);
              p.actionLabel = null;
              p.actionProgress = 0;
              this.emitEvent({
                id: `evt_${now}`,
                type: 'player_revived',
                x: victim.x,
                z: victim.z,
                vfx: 'heal',
                message: `${p.name} revived ${victim.name} (½ Heart)!`,
                sound: 'holy_repel',
                timestamp: now,
              });
            }
          }
        } else if (chan.kind === 'chest') {
          const chest = this.chests.find((c) => c.id === chan.targetId);
          if (!chest || chest.opened || Math.hypot(chest.x - p.x, chest.z - p.z) > 3.5) {
            this.activeChannels.delete(p.id);
            p.actionLabel = null;
            p.actionProgress = 0;
          } else {
            chest.openProgress = Math.min(100, chest.openProgress + 46 * dt);
            p.actionProgress = Math.round(chest.openProgress * 10) / 10;
            if (chest.openProgress >= 100) {
              chest.opened = true;
              this.activeChannels.delete(p.id);
              p.actionLabel = null;
              p.actionProgress = 0;
              const roll = Math.random();
              if (roll < 0.2) {
                // Creepy Jack-in-the-Box trap!
                this.registerNoise(chest.x, chest.z, 34);
                this.emitEvent({
                  id: `evt_chest_${now}`,
                  type: 'chest_trap',
                  x: chest.x,
                  z: chest.z,
                  message: 'JACK-IN-THE-BOX TRAP! The Entity heard it!',
                  sound: 'baby_laugh',
                  playerId: p.id,
                  timestamp: now,
                });
              } else if (p.hearts < p.maxHearts) {
                p.hearts = Math.min(p.maxHearts, Math.round((p.hearts + 0.5) * 10) / 10);
                p.score += 120;
                this.emitEvent({
                  id: `evt_chest_${now}`,
                  type: 'chest_opened',
                  x: chest.x,
                  z: chest.z,
                  vfx: 'heal',
                  message: `${p.name} found a Medical Kit (+½ Heart)!`,
                  sound: 'skill_heal',
                  playerId: p.id,
                  timestamp: now,
                });
              } else if (roll < 0.62) {
                p.speedBoostTimer = Math.max(p.speedBoostTimer, 8.0);
                p.score += 100;
                this.emitEvent({
                  id: `evt_chest_${now}`,
                  type: 'chest_opened',
                  x: chest.x,
                  z: chest.z,
                  vfx: 'speed',
                  message: `${p.name} found Adrenaline (+34% Speed for 8s)!`,
                  sound: 'skill_speed',
                  playerId: p.id,
                  timestamp: now,
                });
              } else {
                p.score += 100;
                this.emitEvent({
                  id: `evt_chest_${now}`,
                  type: 'chest_opened',
                  x: chest.x,
                  z: chest.z,
                  vfx: 'decode',
                  message: `${p.name} found a Holy Battery Surge (100% Light & Stamina)!`,
                  sound: 'pickup_key',
                  playerId: p.id,
                  timestamp: now,
                });
              }
            }
          }
        }
      }
    }

    // Power outage & ambient horror events
    if (this.powerOutage) {
      this.powerOutageTimer -= dt;
      if (this.powerOutageTimer <= 0) {
        this.powerOutage = false;
        this.emitEvent({
          id: `evt_${now}`,
          type: 'power_restored',
          message: 'Power restored...',
          sound: 'power_on',
          timestamp: now,
        });
      }
    }
    this.eventCooldown -= dt;
    if (this.eventCooldown <= 0) {
      // Richer creepy horror ambiance & power outages every 9-15 seconds
      this.eventCooldown = 9 + Math.random() * 6;
      if (Math.random() < 0.38 && !this.powerOutage) {
        this.powerOutage = true;
        this.powerOutageTimer = 12 + Math.random() * 6;
        this.emitEvent({
          id: `evt_${now}`,
          type: 'power_outage',
          message: 'POWER OUTAGE — STAY IN THE LIGHT!',
          sound: 'power_out',
          timestamp: now,
        });
      } else {
        const scarySounds = [
          'distant_knock',
          'whisper',
          'creak',
          'phantom_step',
          'baby_laugh',
          'baby_cry',
          'baby_cry',
          'thunder',
        ];
        this.emitEvent({
          id: `evt_${now}`,
          type: 'scary_sound',
          x: this.creature.x + (Math.random() - 0.5) * 26,
          z: this.creature.z + (Math.random() - 0.5) * 26,
          sound: scarySounds[Math.floor(Math.random() * scarySounds.length)],
          timestamp: now,
        });
      }
    }

    // Always run autonomous AI Entity + its Scout Familiar Skill (Owl outdoors / Bat indoors!)
    this.updateScoutAI(dt, now);
    this.updateCreatureAI(dt, now);
    this.broadcastState();
  }

  /**
   * Entity Familiar Skill: "Eye of the Familiar"
   * - Outdoor locations (Amusement Park): Realistic Brown Owl with creepy glowing red eyes
   * - Indoor locations (Hospital, School, Underground): Creepy Vampire Bat with glowing red eyes
   * - Scouts Shrines/corridors by flying & periodically landing to hop/scan on the floor
   * - Shared Vision: Whenever the Owl/Bat sees a survivor, the Entity ALSO immediately sees them!
   */
  private updateScoutAI(dt: number, now: number): void {
    const kind = this.getScoutKindForTheme(this.theme);
    this.scout.kind = kind;
    const cruiseY = kind === 'owl' ? 3.5 : 2.35;
    const spotY = kind === 'owl' ? 3.1 : 2.15;

    // 1. Summon cooldown when inactive
    if (!this.scout.active) {
      if (this.creature.stunTimer > 0 || this.creature.behavior === 'retreat') return;
      this.scoutSkillCooldown -= dt;
      if (this.scoutSkillCooldown <= 0) {
        this.scout.active = true;
        this.scout.x = this.creature.x;
        this.scout.y = 2.2;
        this.scout.z = this.creature.z;
        this.scout.yaw = this.creature.yaw;
        this.scout.behavior = 'flying';
        this.scout.spottedPlayerId = null;
        this.scout.spotTimer = 0;
        this.scoutActiveTimer = 40 + Math.random() * 12;
        this.scoutHopCooldown = 7 + Math.random() * 5;
        this.scoutHopTimer = 0;
        this.scoutSqueakTimer = 2.2;
        this.scoutTargetPos = this.pickScoutWaypoint();
        this.scoutPath = [];
        this.scoutRepathTimer = 0;
        // Audio-only eerie summon squeak (no screen-blocking text banner!)
        this.emitEvent({
          id: `evt_scout_${now}`,
          type: 'scout_summoned',
          x: this.creature.x,
          z: this.creature.z,
          sound: kind === 'owl' ? 'owl_squeak' : 'bat_squeak',
          timestamp: now,
        });
      }
      return;
    }

    // 2. Returning to Entity when sortie expires or disrupted
    this.scoutActiveTimer -= dt;
    if (this.scoutActiveTimer <= 0 && this.scout.behavior !== 'spotting') {
      this.scout.behavior = 'returning';
      this.scout.spottedPlayerId = null;
      this.scout.spotTimer = 0;
    }

    if (this.scout.behavior === 'returning') {
      const dx = this.creature.x - this.scout.x;
      const dz = this.creature.z - this.scout.z;
      const d = Math.hypot(dx, dz);
      this.scout.y += (cruiseY - this.scout.y) * Math.min(1, dt * 4);
      if (d < 1.8) {
        this.scout.active = false;
        this.scout.behavior = 'perched';
        this.scout.spottedPlayerId = null;
        this.scout.spotTimer = 0;
        this.scoutSkillCooldown = 9 + Math.random() * 4;
        return;
      }
      this.moveScoutToward(this.creature.x, this.creature.z, 6.8, dt, false);
      return;
    }

    // 3. Vision Scan: look for any non-hiding alive/downed survivor in range + LOS!
    const sightRange = kind === 'owl' ? 19.5 : 16.0;
    let seenSurvivor: PlayerState | null = null;
    let seenDist = Infinity;
    for (const p of this.players.values()) {
      if (p.status !== 'alive' && p.status !== 'downed') continue;
      if (p.isHiding) continue;
      const d = Math.hypot(p.x - this.scout.x, p.z - this.scout.z);
      const effectiveRange = p.flashlightOn ? sightRange + 2.5 : sightRange;
      const canSee =
        d < effectiveRange &&
        hasLineOfSight(this.map, this.scout.x, this.scout.z, p.x, p.z, this.doors);
      if (canSee && d < seenDist) {
        seenDist = d;
        seenSurvivor = p;
      }
    }

    if (seenSurvivor) {
      const prevSpotted = this.scout.spottedPlayerId;
      this.scout.spottedPlayerId = seenSurvivor.id;
      this.scout.spotTimer = 2.0;
      this.scout.behavior = 'spotting';
      this.scoutHopTimer = 0;

      // Pure creepy screech-squeak SFX (zero text banner hindering player's vision!)
      if (prevSpotted !== seenSurvivor.id || now - this.scoutLastAlertAt > 5500) {
        this.scoutLastAlertAt = now;
        this.emitEvent({
          id: `evt_spot_${now}`,
          type: 'scout_spotted',
          x: this.scout.x,
          z: this.scout.z,
          playerId: seenSurvivor.id,
          sound: kind === 'owl' ? 'owl_screech' : 'bat_screech',
          timestamp: now,
        });
      }

      // Circle ominously above the spotted survivor keeping glowing red eyes locked on them!
      const orbitAng = now * 0.0022;
      const orbitR = kind === 'owl' ? 2.6 : 2.1;
      const ox = seenSurvivor.x + Math.cos(orbitAng) * orbitR;
      const oz = seenSurvivor.z + Math.sin(orbitAng) * orbitR;
      this.scout.y += (spotY - this.scout.y) * Math.min(1, dt * 4.5);
      this.moveScoutToward(ox, oz, 5.8, dt, false);
      // Face the spotted survivor directly!
      this.scout.yaw = Math.atan2(seenSurvivor.x - this.scout.x, seenSurvivor.z - this.scout.z);
      return;
    }

    // Quickly drop spot lock once the survivor breaks line-of-sight or hides!
    if (this.scout.spotTimer > 0) {
      this.scout.spotTimer = Math.max(0, this.scout.spotTimer - dt * 3.0);
      if (this.scout.spotTimer <= 0) {
        this.scout.spottedPlayerId = null;
        this.scout.behavior = 'flying';
      }
    } else {
      this.scout.spottedPlayerId = null;
    }

    // Periodic creepy ambient squeak while scouting
    this.scoutSqueakTimer -= dt;
    if (this.scoutSqueakTimer <= 0) {
      this.scoutSqueakTimer = 5.5 + Math.random() * 5.0;
      this.emitEvent({
        id: `evt_sq_${now}`,
        type: 'scary_sound',
        x: this.scout.x,
        z: this.scout.z,
        sound: kind === 'owl' ? 'owl_squeak' : 'bat_squeak',
        timestamp: now,
      });
    }

    // 4. Realistic Ground Hopping phase (especially iconic for the Brown Owl landing near shrines/paths!)
    if (this.scout.behavior === 'hopping') {
      this.scoutHopTimer -= dt;
      // Smoothly descend to ground level (y = 0.03)
      this.scout.y += (0.03 - this.scout.y) * Math.min(1, dt * 6.5);
      if (this.scoutHopTimer <= 0) {
        this.scout.behavior = 'flying';
        this.scoutHopCooldown = (kind === 'owl' ? 8.5 : 13.5) + Math.random() * 5.0;
        this.scoutTargetPos = this.pickScoutWaypoint();
        this.scoutPath = [];
        return;
      }

      // Discrete rhythmic hop bursts: hop forward for 0.45s, pause & swivel-scan for 0.55s!
      this.scoutHopPhase = (this.scoutHopPhase + dt) % 1.05;
      if (this.scout.y < 0.28 && this.scoutTargetPos) {
        if (this.scoutHopPhase < 0.45) {
          this.moveScoutToward(this.scoutTargetPos.x, this.scoutTargetPos.z, 1.85, dt, true);
        } else {
          // Slight scanning look-around between hops
          this.scout.yaw += Math.sin(now * 0.004) * dt * 1.4;
        }
      }
      return;
    }

    // 5. Flying Scout Patrol across Shrines, Exit Gates, and corridors!
    this.scout.behavior = 'flying';
    this.scout.y += (cruiseY - this.scout.y) * Math.min(1, dt * 3.5);

    this.scoutHopCooldown -= dt;
    if (
      this.scoutHopCooldown <= 0 &&
      isWalkable(this.map, this.scout.x, this.scout.z, 0.35, this.doors)
    ) {
      // Swoop down to hop & scan on the floor!
      this.scout.behavior = 'hopping';
      this.scoutHopTimer = (kind === 'owl' ? 4.4 : 2.8) + Math.random() * 1.8;
      this.scoutHopPhase = 0;
      this.scoutTargetPos = this.pickNearbyHopPoint(this.scout.x, this.scout.z);
      this.scoutPath = [];
      return;
    }

    const arrived =
      !this.scoutTargetPos ||
      Math.hypot(this.scoutTargetPos.x - this.scout.x, this.scoutTargetPos.z - this.scout.z) < 2.2;
    if (arrived) {
      this.scoutTargetPos = this.pickScoutWaypoint();
      this.scoutPath = [];
      this.scoutRepathTimer = 0;
    }
    if (this.scoutTargetPos) {
      this.moveScoutToward(this.scoutTargetPos.x, this.scoutTargetPos.z, kind === 'owl' ? 5.8 : 5.4, dt, true);
    }
  }

  private moveScoutToward(
    goalX: number,
    goalZ: number,
    speed: number,
    dt: number,
    useGridPath: boolean
  ): void {
    let targetX = goalX;
    let targetZ = goalZ;
    if (useGridPath) {
      this.scoutRepathTimer -= dt;
      if (this.scoutRepathTimer <= 0 || this.scoutPath.length === 0) {
        this.scoutPath = findGridPath(
          this.map,
          this.scout.x,
          this.scout.z,
          goalX,
          goalZ,
          this.pallets,
          true,
          700
        );
        this.scoutRepathTimer = 0.65;
      }
      while (
        this.scoutPath.length > 0 &&
        Math.hypot(this.scoutPath[0].x - this.scout.x, this.scoutPath[0].z - this.scout.z) < 0.85
      ) {
        this.scoutPath.shift();
      }
      if (this.scoutPath.length > 0) {
        targetX = this.scoutPath[0].x;
        targetZ = this.scoutPath[0].z;
      }
    }

    const dx = targetX - this.scout.x;
    const dz = targetZ - this.scout.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) return;

    const nx = dx / dist;
    const nz = dz / dist;
    const step = Math.min(dist, speed * dt);
    const tryX = this.scout.x + nx * step;
    const tryZ = this.scout.z + nz * step;

    // Outdoors (Owl flying high) can glide freely; indoors or hopping respects walls!
    const highOutdoorFlight = this.scout.kind === 'owl' && this.scout.y > 2.2;
    if (highOutdoorFlight || isWalkable(this.map, tryX, this.scout.z, 0.25, this.doors)) {
      this.scout.x = tryX;
    }
    if (highOutdoorFlight || isWalkable(this.map, this.scout.x, tryZ, 0.25, this.doors)) {
      this.scout.z = tryZ;
    }

    const desiredYaw = Math.atan2(nx, nz);
    let diff = desiredYaw - this.scout.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.scout.yaw += diff * Math.min(1, dt * 8);
  }

  private pickScoutWaypoint(): { x: number; z: number } {
    if (this.gatesPowered && this.exitGates.length > 0 && Math.random() < 0.6) {
      const g = this.exitGates[Math.floor(Math.random() * this.exitGates.length)];
      return { x: g.x, z: g.z };
    }
    const activeShrines = this.shrines.filter((s) => !s.completed);
    if (activeShrines.length > 0 && Math.random() < 0.72) {
      const sh = activeShrines[Math.floor(Math.random() * activeShrines.length)];
      return { x: sh.x, z: sh.z };
    }
    return this.pickPatrolPoint();
  }

  private pickNearbyHopPoint(fromX: number, fromZ: number): { x: number; z: number } {
    for (let i = 0; i < 12; i++) {
      const ang = Math.random() * Math.PI * 2;
      const r = 2.5 + Math.random() * 4.0;
      const rx = fromX + Math.cos(ang) * r;
      const rz = fromZ + Math.sin(ang) * r;
      if (isWalkable(this.map, rx, rz, 0.3, this.doors)) {
        return { x: rx, z: rz };
      }
    }
    return { x: fromX, z: fromZ };
  }

  private updateCreatureAI(dt: number, now: number): void {
    if (this.creature.stunTimer > 0) return;

    // Post-1st-bonk 2.2s chase pause: Entity wipes her blade & stands still so the bonked survivor can escape!
    if (this.bonkChasePauseTimer > 0) {
      this.bonkChasePauseTimer = Math.max(0, this.bonkChasePauseTimer - dt);
      this.creature.speed = 0;
      this.creature.behavior = 'patrol';
      this.creature.targetPlayerId = null;
      return;
    }

    // Handle active pallet breaking animation
    if (this.breakingPalletId) {
      this.breakingPalletTimer -= dt;
      if (this.breakingPalletTimer <= 0) {
        const pl = this.pallets.find((x) => x.id === this.breakingPalletId);
        if (pl && pl.state === 'dropped') {
          pl.state = 'broken';
          this.emitEvent({
            id: `evt_${now}`,
            type: 'pallet_dropped',
            x: pl.x,
            z: pl.z,
            sound: 'door_slam',
            timestamp: now,
          });
        }
        this.breakingPalletId = null;
        this.creature.behavior = 'patrol';
      }
      return;
    }

    // 1. Retreat when repelled by Scripture
    if (this.creature.behavior === 'retreat') {
      this.behaviorTimer -= dt;
      if (this.targetPos) {
        this.moveCreaturePath(this.targetPos.x, this.targetPos.z, 5.6, dt, now, false);
      }
      if (this.behaviorTimer <= 0) {
        this.creature.behavior = 'patrol';
        this.creature.speed = this.getEntityPhaseStats().patrol;
        this.targetPos = this.pickPatrolPoint();
      }
      return;
    }

    // 2. Grab any Knocked-Down (0 Heart) survivor within range and tie to Blood Chair!
    if (this.creature.attackCooldown <= 0) {
      for (const p of this.players.values()) {
        if (p.status !== 'downed') continue;
        const d = Math.hypot(p.x - this.creature.x, p.z - this.creature.z);
        if (d < 1.85) {
          this.chairSurvivor(p);
          this.targetPos = this.pickPatrolPoint();
          this.creature.behavior = 'patrol';
          return;
        }
      }
    }

    // 3. Witnessed locker/cabinet ambush
    if (this.witnessedHidingSpotId) {
      const spot = this.hidingSpots.find((s) => s.id === this.witnessedHidingSpotId);
      if (!spot || !spot.occupantId) {
        this.witnessedHidingSpotId = null;
      } else {
        const d = Math.hypot(spot.x - this.creature.x, spot.z - this.creature.z);
        if (d > 1.75) {
          this.moveCreaturePath(spot.x, spot.z, 4.2, dt, now, true);
          return;
        }
        this.lockerAmbushTimer += dt;
        if (!spot.isOpen) {
          spot.isOpen = true;
          this.emitEvent({
            id: `evt_${now}`,
            type: 'hiding_checked',
            x: spot.x,
            z: spot.z,
            message: 'IT FOUND YOU INSIDE!',
            sound: 'locker_rattle',
            timestamp: now,
          });
        }
        if (this.lockerAmbushTimer >= 0.45 && this.creature.attackCooldown <= 0) {
          const victim = this.players.get(spot.occupantId);
          this.witnessedHidingSpotId = null;
          if (victim) this.bonkSurvivor(victim);
        }
        return;
      }
    }

    // 4. Smart Target Selection: prioritize electrocuted, injured (1/2 heart), downed, and closest visible survivors!
    let bestTarget: PlayerState | null = null;
    let bestDist = Infinity;
    let bestTargetScore = Infinity;
    let anySurvivorSeesEntity = false;
    for (const p of this.players.values()) {
      if (p.status !== 'alive' && p.status !== 'downed') continue;
      if (p.isHiding) continue;
      const d = Math.hypot(p.x - this.creature.x, p.z - this.creature.z);
      const sightRange = p.status === 'downed' ? 15 : p.flashlightOn ? 21 : 15;
      const hasLos =
        d < sightRange &&
        hasLineOfSight(this.map, this.creature.x, this.creature.z, p.x, p.z, this.doors);
      const scoutSees =
        this.scout.active &&
        this.scout.spottedPlayerId === p.id &&
        this.scout.spotTimer > 0;
      if (hasLos && d < 14.5) {
        anySurvivorSeesEntity = true;
      }
      // Strict vision-only chasing: Entity NEVER chases through walls or without direct Entity/Scout sight!
      if (hasLos || scoutSees) {
        let score = d;
        // Scout shared-vision link ("Entity's Eyes"): strongly prioritizes the scout-spotted survivor!
        if (scoutSees) score -= 5.0;
        // Opportunistic switch: electrocuted survivors (blown Shrine!) & half-heart survivors are high-value prey!
        if ((p.shockTimer ?? 0) > 0 && d < 12.5) score -= 4.2;
        if (p.status === 'alive' && p.hearts <= 0.5) score -= 2.6;
        if (p.status === 'downed' && d < 9.0) score -= 3.5;
        // Slight hysteresis so Entity doesn't ping-pong rapidly between two equally distant healthy players
        if (this.creature.targetPlayerId === p.id) score -= 1.8;
        if (score < bestTargetScore) {
          bestTargetScore = score;
          bestDist = d;
          bestTarget = p;
        }
      }
    }

    // Mimic ambush trigger when disguised and survivor gets close
    if (this.creature.behavior === 'mimic') {
      this.behaviorTimer -= dt;
      this.mimicLureTimer -= dt;
      if (this.mimicLureTimer <= 0) {
        this.mimicLureTimer = 3.8;
        const sound =
          this.creature.mimicMode === 'cat'
            ? 'mimic_cat'
            : this.creature.mimicMode === 'dog'
            ? 'mimic_dog'
            : 'mimic_human';
        this.emitEvent({
          id: `evt_${now}`,
          type: 'scary_sound',
          x: this.creature.x,
          z: this.creature.z,
          sound,
          timestamp: now,
        });
      }
      if ((bestTarget && bestDist < 6.8) || this.behaviorTimer <= 0) {
        this.creature.mimicMode = 'none';
        if (bestTarget && bestDist < 7.5) {
          this.creature.behavior = 'chase';
          this.creature.targetPlayerId = bestTarget.id;
          this.emitEvent({
            id: `evt_${now}`,
            type: 'mimic_reveal',
            x: this.creature.x,
            z: this.creature.z,
            message: 'IT WAS A MIMIC!',
            sound: 'mimic_reveal',
            timestamp: now,
          });
        } else {
          this.creature.behavior = 'patrol';
          this.targetPos = this.pickPatrolPoint();
        }
      }
      return;
    }

    // Chase sighted survivor with smart velocity lead intercept!
    if (bestTarget) {
      this.entityIdleHuntTimer = 0;
      if (this.creature.behavior !== 'chase') {
        this.creature.behavior = 'chase';
        this.creature.mimicMode = 'none';
        this.entityPath = [];
        this.entityRepathTimer = 0;
        this.emitEvent({
          id: `evt_${now}`,
          type: 'scary_sound',
          x: this.creature.x,
          z: this.creature.z,
          sound: 'creature_roar',
          timestamp: now,
        });
      }
      this.creature.targetPlayerId = bestTarget.id;
      this.lastSeenPos = { x: bestTarget.x, z: bestTarget.z };
      this.timeSinceLastSeen = 0;
      this.chaseDuration += dt;

      // Predict survivor movement 0.38s ahead (with 0.20s corridor fallback) to cut off turns smartly!
      const prev = this.lastTargetPos.get(bestTarget.id);
      let aimX = bestTarget.x;
      let aimZ = bestTarget.z;
      if (prev && bestDist > 2.2 && dt > 0.001) {
        const vx = Math.max(-5.5, Math.min(5.5, (bestTarget.x - prev.x) / dt));
        const vz = Math.max(-5.5, Math.min(5.5, (bestTarget.z - prev.z) / dt));
        const predLongX = bestTarget.x + vx * 0.38;
        const predLongZ = bestTarget.z + vz * 0.38;
        const predShortX = bestTarget.x + vx * 0.2;
        const predShortZ = bestTarget.z + vz * 0.2;
        if (isWalkable(this.map, predLongX, predLongZ, 0.35, this.doors)) {
          aimX = predLongX;
          aimZ = predLongZ;
        } else if (isWalkable(this.map, predShortX, predShortZ, 0.35, this.doors)) {
          aimX = predShortX;
          aimZ = predShortZ;
        }
      }
      this.lastTargetPos.set(bestTarget.id, { x: bestTarget.x, z: bestTarget.z });

      // Dynamic chase speed with Chase Bloodlust (+0.35 m/s ramp after 8.5s unbroken pursuit!)
      const phaseStats = this.getEntityPhaseStats();
      const bloodlust = this.chaseDuration > 8.5 ? Math.min(0.35, (this.chaseDuration - 8.5) * 0.05) : 0;
      const chaseSpeed = this.creature.attackCooldown > 0.7 ? 2.2 : phaseStats.chase + bloodlust;
      this.creature.speed = chaseSpeed;
      this.moveCreaturePath(aimX, aimZ, chaseSpeed, dt, now, true);

      // Require clear line-of-sight & no dropped pallet between Entity and Survivor before landing a bonk!
      const blockedByPallet = this.pallets.some(
        (pl) =>
          pl.state === 'dropped' &&
          Math.hypot(pl.x - (this.creature.x + bestTarget.x) * 0.5, pl.z - (this.creature.z + bestTarget.z) * 0.5) < 1.35
      );
      const canReachBonk =
        !blockedByPallet &&
        (bestDist < 1.05 ||
          hasLineOfSight(this.map, this.creature.x, this.creature.z, bestTarget.x, bestTarget.z, this.doors));
      if (bestDist < 1.55 && canReachBonk && this.creature.attackCooldown <= 0) {
        if (bestTarget.status === 'downed') {
          this.chairSurvivor(bestTarget);
        } else {
          this.bonkSurvivor(bestTarget);
        }
      }
      return;
    }

    // Lost visual contact -> immediately drop 'chase' into 'search' (NEVER chases without character vision!)
    if (this.creature.behavior === 'chase') {
      this.chaseDuration = 0;
      this.creature.targetPlayerId = null;
      this.creature.behavior = 'search';
      this.timeSinceLastSeen = 0;
    }

    if (this.creature.behavior === 'search' && this.lastSeenPos && this.guardingShrineTimer <= 0) {
      this.timeSinceLastSeen += dt;
      if (this.timeSinceLastSeen < 3.6) {
        const distLast = Math.hypot(this.lastSeenPos.x - this.creature.x, this.lastSeenPos.z - this.creature.z);
        if (distLast < 2.2) {
          const nearbyHidden = this.hidingSpots.find(
            (s) =>
              s.occupantId !== null &&
              Math.hypot(s.x - this.lastSeenPos!.x, s.z - this.lastSeenPos!.z) < 5.5
          );
          if (nearbyHidden) {
            this.witnessedHidingSpotId = nearbyHidden.id;
            this.lockerAmbushTimer = 0;
            this.creature.behavior = 'investigate';
            return;
          }
          this.lastSeenPos = null;
          this.creature.behavior = 'patrol';
          this.targetPos = this.pickShrineToGuard(now);
        } else {
          const searchSpeed = this.getEntityPhaseStats().patrol + 0.25;
          this.creature.speed = searchSpeed;
          this.moveCreaturePath(this.lastSeenPos.x, this.lastSeenPos.z, searchSpeed, dt, now, true);
          return;
        }
      } else {
        this.lastSeenPos = null;
        this.creature.behavior = 'patrol';
        this.targetPos = this.pickShrineToGuard(now);
      }
    }

    // Smarter Enemy AI: Continuously detect anyone actively decoding a Shrine OR unlocking a powered Exit Gate!
    let activeObjectivePos: { x: number; z: number; id: string | null } | null = null;
    let activeObjectiveDist = Infinity;
    for (const [pid, chan] of this.activeChannels.entries()) {
      const decoder = this.players.get(pid);
      if (!decoder || decoder.status !== 'alive') continue;
      if (chan.kind === 'shrine') {
        const sh = this.shrines.find((s) => s.id === chan.targetId && !s.completed);
        if (!sh) continue;
        const d = Math.hypot(sh.x - this.creature.x, sh.z - this.creature.z);
        if ((d < 42 || sh.progress >= 18) && d < activeObjectiveDist) {
          activeObjectiveDist = d;
          activeObjectivePos = { x: sh.x, z: sh.z, id: sh.id };
        }
      } else if (chan.kind === 'gate' && this.gatesPowered) {
        const gate = this.exitGates.find((g) => g.id === chan.targetId && !g.isOpen);
        if (!gate) continue;
        const d = Math.hypot(gate.x - this.creature.x, gate.z - this.creature.z);
        if (d < activeObjectiveDist) {
          activeObjectiveDist = d;
          activeObjectivePos = { x: gate.x, z: gate.z, id: null };
        }
      }
    }

    if (activeObjectivePos && this.creature.behavior !== 'investigate') {
      this.creature.behavior = 'investigate';
      this.targetPos = { x: activeObjectivePos.x, z: activeObjectivePos.z };
      this.guardedShrineId = activeObjectivePos.id;
      this.guardingShrineTimer = 0;
      this.behaviorTimer = 14;
    }

    // Investigate noise or actively-decoded Shrine / Exit Gate
    if (this.creature.behavior === 'investigate') {
      this.behaviorTimer -= dt;
      if (this.targetPos) {
        const d = Math.hypot(this.targetPos.x - this.creature.x, this.targetPos.z - this.creature.z);
        if (d < 1.8 || this.behaviorTimer <= 0) {
          this.creature.behavior = 'patrol';
          this.targetPos = this.pickShrineToGuard(now);
        } else {
          const invSpeed = this.getEntityPhaseStats().patrol + 0.4;
          this.creature.speed = invSpeed;
          this.moveCreaturePath(this.targetPos.x, this.targetPos.z, invSpeed, dt, now, true);
        }
      } else {
        this.creature.behavior = 'patrol';
      }
      return;
    }

    // Smarter Enemy AI: Out-of-LOS Mimic ambush only when nobody is directly watching!
    this.entityIdleHuntTimer += dt;
    this.mimicCooldown -= dt;
    if (this.mimicCooldown <= 0 && !anySurvivorSeesEntity && Math.random() < 0.04) {
      this.mimicCooldown = 26 + Math.random() * 14;
      const modes: ('human' | 'cat' | 'dog')[] = ['human', 'cat', 'dog'];
      this.creature.mimicMode = modes[Math.floor(Math.random() * modes.length)];
      this.creature.behavior = 'mimic';
      this.behaviorTimer = 11;
      return;
    }

    // Guard / scan around an arrived Shrine for 2.8s looking for hiding or sneaking survivors!
    if (this.guardingShrineTimer > 0) {
      this.guardingShrineTimer -= dt;
      this.creature.behavior = 'search';
      this.creature.yaw += dt * 1.35;
      return;
    }

    const arrived =
      !this.targetPos ||
      Math.hypot(this.targetPos.x - this.creature.x, this.targetPos.z - this.creature.z) < 2.2;

    if (arrived) {
      if (this.guardedShrineId) {
        this.shrineLastScouted.set(this.guardedShrineId, now);
        this.guardingShrineTimer = 2.8;
        this.guardedShrineId = null;
        return;
      }
      this.targetPos = this.pickShrineToGuard(now);
    } else if (this.entityIdleHuntTimer > 11) {
      this.entityIdleHuntTimer = 0;
      this.targetPos = this.pickShrineToGuard(now);
    }

    const patrolSpeed = this.getEntityPhaseStats().patrol;
    this.creature.speed = patrolSpeed;
    if (this.targetPos) {
      this.moveCreaturePath(this.targetPos.x, this.targetPos.z, patrolSpeed, dt, now, true);
    }
  }

  /**
   * Smart Roaming Target Picker:
   * 1. Roams around occupied Blood Chairs (where players are tied) to pressure & intercept rescuers!
   * 2. Detects actively-decoded Shrines and systematically roams Shrine-to-Shrine!
   * 3. Patrols powered Exit Gates during endgame!
   */
  private pickShrineToGuard(now: number): { x: number; z: number } {
    // 1. Check for occupied Blood Chairs (where a survivor is tied!) — roam around the chair & nearby area!
    const occupiedChairs = this.chairs.filter((c) => c.occupantId !== null);
    if (occupiedChairs.length > 0 && Math.random() < 0.52) {
      const ch = occupiedChairs[Math.floor(Math.random() * occupiedChairs.length)];
      this.guardedShrineId = ch.id;
      const distChair = Math.hypot(ch.x - this.creature.x, ch.z - this.creature.z);
      // If already near the tied player's chair, sweep an arc ~6-10m around it hunting approaching rescuers!
      if (distChair < 7.5) {
        for (let attempt = 0; attempt < 8; attempt++) {
          const ang = Math.random() * Math.PI * 2;
          const r = 6.0 + Math.random() * 4.5;
          const rx = ch.x + Math.cos(ang) * r;
          const rz = ch.z + Math.sin(ang) * r;
          if (isWalkable(this.map, rx, rz, 0.35, this.doors)) {
            return { x: rx, z: rz };
          }
        }
      }
      return { x: ch.x, z: ch.z };
    }

    if (this.gatesPowered) {
      this.guardedShrineId = null;
      const g = this.exitGates[Math.floor(Math.random() * this.exitGates.length)];
      return { x: g.x, z: g.z };
    }

    // 2. Roam Shrine-to-Shrine, heavily prioritizing Shrines currently being decoded or least recently checked!
    const activeShrines = this.shrines.filter((s) => !s.completed);
    if (activeShrines.length > 0) {
      const activeShrineIds = new Set<string>();
      for (const chan of this.activeChannels.values()) {
        if (chan.kind === 'shrine') activeShrineIds.add(chan.targetId);
      }

      let best = activeShrines[0];
      let bestScore = -Infinity;
      for (const sh of activeShrines) {
        const prevProg = this.lastShrineProgress.get(sh.id) ?? 0;
        const activelyBeingDecoded = activeShrineIds.has(sh.id) || sh.progress - prevProg > 1.2;
        this.lastShrineProgress.set(sh.id, sh.progress);

        const lastChecked = this.shrineLastScouted.get(sh.id) ?? 0;
        const staleSec = Math.min(60, (now - lastChecked) / 1000);
        const progressUrgency =
          (activelyBeingDecoded ? 65 : 0) + (sh.progress > 0 ? 22 + sh.progress * 0.6 : 0);
        const distPenalty = Math.hypot(sh.x - this.creature.x, sh.z - this.creature.z) * 0.14;
        const score = staleSec * 1.6 + progressUrgency - distPenalty + Math.random() * 5;
        if (score > bestScore) {
          bestScore = score;
          best = sh;
        }
      }
      this.guardedShrineId = best.id;
      return { x: best.x, z: best.z };
    }
    this.guardedShrineId = null;
    return this.pickPatrolPoint();
  }

  private moveCreaturePath(
    goalX: number,
    goalZ: number,
    speed: number,
    dt: number,
    now: number,
    canBreakPallets: boolean
  ): void {
    // Check if a dropped pallet is directly blocking us!
    if (canBreakPallets) {
      const blockingPallet = this.pallets.find(
        (pl) => pl.state === 'dropped' && Math.hypot(pl.x - this.creature.x, pl.z - this.creature.z) < 2.0
      );
      if (blockingPallet) {
        this.breakingPalletId = blockingPallet.id;
        this.breakingPalletTimer = 1.35;
        this.creature.behavior = 'break_pallet';
        return;
      }
    }

    this.entityRepathTimer -= dt;
    if (this.entityRepathTimer <= 0 || this.entityPath.length === 0) {
      this.entityPath = findGridPath(
        this.map,
        this.creature.x,
        this.creature.z,
        goalX,
        goalZ,
        this.pallets,
        false,
        850
      );
      this.entityRepathTimer = 0.45;
    }

    while (
      this.entityPath.length > 0 &&
      Math.hypot(this.entityPath[0].x - this.creature.x, this.entityPath[0].z - this.creature.z) < 0.7
    ) {
      this.entityPath.shift();
    }

    const wp = this.entityPath[0] ?? { x: goalX, z: goalZ };
    const dx = wp.x - this.creature.x;
    const dz = wp.z - this.creature.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) return;

    const nx = dx / dist;
    const nz = dz / dist;
    const entitySwimming = isSwimmingAt(this.map, this.creature.x, this.creature.z);
    const effectiveSpeed = entitySwimming ? speed * 0.78 : speed;
    const step = Math.min(dist, effectiveSpeed * dt);

    // Entity slams open closed doors in its path
    for (const d of this.doors) {
      if (d.isOpen) continue;
      const dc = gridToWorld(d.gx, d.gz);
      if (Math.hypot(dc.x - (this.creature.x + nx * 1.2), dc.z - (this.creature.z + nz * 1.2)) < 1.6) {
        d.isOpen = true;
        this.emitEvent({
          id: `evt_${now}`,
          type: 'door_toggle',
          x: dc.x,
          z: dc.z,
          sound: 'door_slam',
          timestamp: now,
        });
      }
    }

    const tryX = this.creature.x + nx * step;
    const tryZ = this.creature.z + nz * step;
    if (isWalkable(this.map, tryX, this.creature.z, 0.34, this.doors)) this.creature.x = tryX;
    if (isWalkable(this.map, this.creature.x, tryZ, 0.34, this.doors)) this.creature.z = tryZ;

    // Smooth monster yaw facing travel direction
    const desiredYaw = Math.atan2(nx, nz);
    let diff = desiredYaw - this.creature.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.creature.yaw += diff * Math.min(1, dt * 9);

    // Spatial footsteps / river swimming strokes & vocals
    this.footstepSoundTimer -= dt;
    if (this.footstepSoundTimer <= 0) {
      this.footstepSoundTimer = entitySwimming ? 0.52 : effectiveSpeed > 4.6 ? 0.36 : 0.56;
      this.emitEvent({
        id: `step_${now}`,
        type: 'scary_sound',
        x: this.creature.x,
        z: this.creature.z,
        sound: entitySwimming ? 'entity_swim' : 'creature_step',
        timestamp: now,
      });
    }
    this.vocalSoundTimer -= dt;
    if (this.vocalSoundTimer <= 0) {
      this.vocalSoundTimer = 6 + Math.random() * 6;
      this.emitEvent({
        id: `voc_${now}`,
        type: 'scary_sound',
        x: this.creature.x,
        z: this.creature.z,
        sound: this.creature.behavior === 'chase' ? 'creature_growl' : 'creature_breath',
        timestamp: now,
      });
    }
  }

  private pickPatrolPoint(): { x: number; z: number } {
    const activeShrines = this.shrines.filter((s) => !s.completed);
    if (activeShrines.length > 0 && Math.random() < 0.72) {
      const sh = activeShrines[Math.floor(Math.random() * activeShrines.length)];
      return { x: sh.x, z: sh.z };
    }
    if (this.gatesPowered) {
      const g = this.exitGates[Math.floor(Math.random() * this.exitGates.length)];
      return { x: g.x, z: g.z };
    }
    for (let i = 0; i < 20; i++) {
      const gx = 1 + Math.floor(Math.random() * (this.map.gridWidth - 2));
      const gz = 1 + Math.floor(Math.random() * (this.map.gridHeight - 2));
      if (this.map.grid[gz][gx] !== 'wall') return gridToWorld(gx, gz);
    }
    return { x: 0, z: 0 };
  }

  private pickFarthestWalkablePoint(fromX: number, fromZ: number): { x: number; z: number } {
    let best = { x: 0, z: 0 };
    let bestD = -1;
    for (let i = 0; i < 25; i++) {
      const gx = 1 + Math.floor(Math.random() * (this.map.gridWidth - 2));
      const gz = 1 + Math.floor(Math.random() * (this.map.gridHeight - 2));
      if (this.map.grid[gz][gx] === 'wall') continue;
      const c = gridToWorld(gx, gz);
      const d = Math.hypot(c.x - fromX, c.z - fromZ);
      if (d > bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  private checkRoundEnd(): void {
    if (this.phase !== 'playing') return;
    this.checkHatchState();

    const all = Array.from(this.players.values());
    const anyFreeSurvivor = all.some((p) => p.status === 'alive' || p.status === 'downed');
    const anyChaired = all.some((p) => p.status === 'chaired');

    // If ZERO survivors are free (alive/downed) — meaning everyone still in play is tied to Blood Chairs
    // with nobody left to rescue — immediately claim all chaired survivors so the Entity wins right away!
    if (!anyFreeSurvivor) {
      if (anyChaired) {
        for (const p of all) {
          if (p.status === 'chaired') {
            p.status = 'eliminated';
            p.chairTimer = 0;
            if (p.chairId) {
              const ch = this.chairs.find((c) => c.id === p.chairId);
              if (ch) ch.occupantId = null;
              p.chairId = null;
            }
          }
        }
      }
      this.finishRound();
    }
  }

  private finishRound(): void {
    this.phase = 'ended';
    this.stopLoop();

    const all = Array.from(this.players.values());
    const escaped = all.filter((p) => p.status === 'escaped').length;
    const eliminated = all.filter((p) => p.status !== 'escaped').length;

    if (escaped > eliminated) this.outcome = 'survivor_victory';
    else if (escaped === eliminated) this.outcome = 'draw';
    else this.outcome = 'entity_victory';

    // Save only Score & Time Finished to Neon PostgreSQL via callback, then purge all heavy match data!
    const finishedSeconds = Math.max(0, Math.round(this.roundDuration - this.timeRemaining));
    this.callbacks.onMatchFinished?.(all, finishedSeconds);

    // Keep visual map objects (doors/chairs/pallets/chests) intact during 'ended' so the final jumpscare
    // or catch cinematic never snaps props shut/missing; purge heavy AI pathing & session memory immediately!
    this.entityPath = [];
    this.activeChannels.clear();
    this.holdingInteract.clear();
    this.botAI.clear();
    this.checkedSpots.clear();
    this.shrineLastScouted.clear();
    this.lastShrineProgress.clear();
    this.lastTargetPos.clear();
    this.disconnectGrace.clear();
    this.loadedHumans.clear();
  }

  private emitEvent(evt: GameEventPayload): void {
    this.callbacks.onEmitEvent(evt);
  }

  public getState(): RoomStatePayload {
    const connectedHumans = Array.from(this.players.values()).filter(
      (p) => !p.isBot && !p.disconnected
    ).length;
    return {
      code: this.code,
      phase: this.phase,
      outcome: this.outcome,
      theme: this.theme,
      mapSeed: this.mapSeed,
      isMatchmaking: this.isMatchmaking,
      matchmakingCountdown: this.matchmakingCountdown,
      roundDuration: this.roundDuration,
      timeRemaining: this.timeRemaining,
      startCountdown: Math.max(0, Math.round(this.startCountdown * 10) / 10),
      endedByTimeout: this.endedByTimeout,
      readyCount: this.loadedHumans.size,
      humanTotal: Math.max(1, connectedHumans),
      powerOutage: this.powerOutage,
      shrinesCompleted: this.shrinesCompleted,
      shrinesRequired: this.map.shrinesRequired,
      gatesPowered: this.gatesPowered,
      players: Array.from(this.players.values()),
      creature: this.creature,
      scout: this.scout,
      doors: this.doors,
      hidingSpots: this.hidingSpots,
      shrines: this.shrines,
      pallets: this.pallets,
      chairs: this.chairs,
      chests: this.chests,
      hatch: this.hatch,
      exitGates: this.exitGates,
      traps: this.traps,
    };
  }

  public broadcastState(): void {
    this.callbacks.onBroadcastState(this.getState());
  }
}
