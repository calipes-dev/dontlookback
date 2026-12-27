import {
  ChairData,
  CreatureState,
  DoorData,
  ExitGateData,
  GeneratedMap,
  PalletData,
  PlayerState,
  ShrineData,
} from './types.js';
import { gridToWorld, hasLineOfSight, isWalkable } from './mapGenerator.js';
import { findGridPath, GridPoint } from './pathfinding.js';
import { SURVIVOR_ROLES } from './roles.js';

export interface BotContext {
  map: GeneratedMap;
  players: Map<string, PlayerState>;
  creature: CreatureState;
  shrines: ShrineData[];
  pallets: PalletData[];
  chairs: ChairData[];
  exitGates: ExitGateData[];
  doors: DoorData[];
  gatesPowered: boolean;
  isChanneling: (botId: string) => boolean;
  onInteract: (botId: string) => void;
  onUseSkill: (botId: string) => void;
  onEscape: (bot: PlayerState) => void;
  onToggleDoor: (bot: PlayerState, door: DoorData) => void;
}

interface BotMemory {
  path: GridPoint[];
  repathTimer: number;
  goalX: number;
  goalZ: number;
  interactCooldown: number;
  targetShrineId: string | null;
}

export class BotAIController {
  private memory = new Map<string, BotMemory>();

  public clear(): void {
    this.memory.clear();
  }

  public remove(botId: string): void {
    this.memory.delete(botId);
  }

  private getMem(botId: string): BotMemory {
    let m = this.memory.get(botId);
    if (!m) {
      m = { path: [], repathTimer: 0, goalX: 0, goalZ: 0, interactCooldown: 0, targetShrineId: null };
      this.memory.set(botId, m);
    }
    return m;
  }

  public update(bot: PlayerState, dt: number, ctx: BotContext): void {
    const mem = this.getMem(bot.id);
    mem.repathTimer = Math.max(0, mem.repathTimer - dt);
    mem.interactCooldown = Math.max(0, mem.interactCooldown - dt);

    // 1. Knocked Down: slowly crawl toward nearest alive ally, but stay still if an ally is right next to us reviving!
    if (bot.status === 'downed') {
      bot.isRunning = false;
      bot.isCrouching = true;
      const ally = this.findNearestAliveAlly(bot, ctx.players);
      if (ally && Math.hypot(ally.x - bot.x, ally.z - bot.z) < 2.4) {
        return; // Hold still so teammate can cleanly complete the revive!
      }
      const crawlTarget = ally
        ? { x: ally.x, z: ally.z }
        : this.pickEscapePointAwayFromEntity(bot, ctx);
      this.moveAlongPath(bot, mem, crawlTarget.x, crawlTarget.z, 0.95, dt, ctx, false);
      return;
    }

    if (bot.status !== 'alive') return;

    // Exit hiding if somehow hiding and coast is clear
    const entityDist = Math.hypot(ctx.creature.x - bot.x, ctx.creature.z - bot.z);
    if (bot.isHiding) {
      if (entityDist > 12 && mem.interactCooldown <= 0) {
        ctx.onInteract(bot.id);
        mem.interactCooldown = 1.0;
      }
      return;
    }

    // 2. Smart Role Skill Usage ([Q])
    this.considerRoleSkill(bot, entityDist, ctx);

    // 3. Smarter Threat Evasion: Immediately flee when Entity is near (<15.5m, or <20m in direct line-of-sight)!
    const entityDangerous =
      ctx.creature.behavior !== 'retreat' &&
      ctx.creature.stunTimer <= 0 &&
      ctx.creature.behavior !== 'stunned';

    const entitySeesBot =
      entityDist < 20 &&
      hasLineOfSight(ctx.map, bot.x, bot.z, ctx.creature.x, ctx.creature.z, ctx.doors);

    if (entityDangerous && (entityDist < 15.5 || entitySeesBot)) {
      mem.targetShrineId = null;
      // Slam an upright pallet if right beside one and Entity is chasing close!
      if (mem.interactCooldown <= 0 && entityDist < 5.5) {
        const pallet = ctx.pallets.find(
          (pl) => pl.state === 'upright' && Math.hypot(pl.x - bot.x, pl.z - bot.z) < 2.6
        );
        if (pallet) {
          ctx.onInteract(bot.id);
          mem.interactCooldown = 1.2;
          return;
        }
      }

      const flee = this.pickEscapePointAwayFromEntity(bot, ctx);
      const speed = this.computeBotSpeed(bot, true, ctx);
      bot.isRunning = true;
      bot.isCrouching = false;
      this.moveAlongPath(bot, mem, flee.x, flee.z, speed, dt, ctx, true);
      return;
    }

    // If currently channeling (shrine / gate / rescue / revive), stay put while coast is clear!
    if (ctx.isChanneling(bot.id)) {
      bot.isRunning = false;
      bot.isCrouching = false;
      return;
    }

    // 4. Priority: Rescue Chaired OR Revive Knocked-Down Teammates!
    const rescueTarget = this.findRescueOrReviveTarget(bot, ctx);
    if (rescueTarget) {
      const dist = Math.hypot(rescueTarget.x - bot.x, rescueTarget.z - bot.z);
      if (dist < 2.5) {
        if (mem.interactCooldown <= 0) {
          ctx.onInteract(bot.id);
          mem.interactCooldown = 0.8;
        }
        bot.isRunning = false;
        return;
      }
      const speed = this.computeBotSpeed(bot, true, ctx);
      bot.isRunning = true;
      bot.isCrouching = false;
      this.moveAlongPath(bot, mem, rescueTarget.x, rescueTarget.z, speed, dt, ctx, true);
      return;
    }

    // 5. Endgame: If Gates are Powered, unlock or escape through nearest Gate!
    if (ctx.gatesPowered) {
      const openGate = ctx.exitGates.find((g) => g.isOpen);
      const targetGate = openGate ?? this.findNearestGate(bot, ctx.exitGates);
      if (targetGate) {
        const dist = Math.hypot(targetGate.x - bot.x, targetGate.z - bot.z);
        if (targetGate.isOpen && dist < 2.3) {
          ctx.onEscape(bot);
          return;
        }
        if (!targetGate.isOpen && dist < 2.8) {
          if (mem.interactCooldown <= 0) {
            ctx.onInteract(bot.id);
            mem.interactCooldown = 0.8;
          }
          bot.isRunning = false;
          return;
        }
        const speed = this.computeBotSpeed(bot, true, ctx);
        bot.isRunning = true;
        bot.isCrouching = false;
        this.moveAlongPath(bot, mem, targetGate.x, targetGate.z, speed, dt, ctx, true);
        return;
      }
    }

    // 6. Core Objective: Cleanse nearest incomplete Cursed Shrine!
    const shrine = this.findBestShrine(bot, ctx);
    if (shrine) {
      const dist = Math.hypot(shrine.x - bot.x, shrine.z - bot.z);
      if (dist < 2.6) {
        if (mem.interactCooldown <= 0) {
          ctx.onInteract(bot.id);
          mem.interactCooldown = 0.8;
        }
        bot.isRunning = false;
        return;
      }
      const run = dist > 5.5;
      const speed = this.computeBotSpeed(bot, run, ctx);
      bot.isRunning = run;
      bot.isCrouching = false;
      this.moveAlongPath(bot, mem, shrine.x, shrine.z, speed, dt, ctx, true);
    }
  }

  private considerRoleSkill(bot: PlayerState, entityDist: number, ctx: BotContext): void {
    if (bot.skillCooldown > 0) return;

    if (bot.role === 'healer') {
      let needsHeal = bot.hearts < bot.maxHearts;
      if (!needsHeal) {
        for (const p of ctx.players.values()) {
          if (p.status === 'alive' && p.hearts < p.maxHearts && Math.hypot(p.x - bot.x, p.z - bot.z) <= 13.5) {
            needsHeal = true;
            break;
          }
        }
      }
      if (needsHeal) {
        ctx.onUseSkill(bot.id);
      }
    } else if (bot.role === 'support') {
      const allyInDanger = Array.from(ctx.players.values()).some(
        (p) =>
          p.status === 'alive' &&
          Math.hypot(p.x - bot.x, p.z - bot.z) <= 15.5 &&
          Math.hypot(p.x - ctx.creature.x, p.z - ctx.creature.z) < 14
      );
      if (entityDist < 13.5 || allyInDanger || ctx.gatesPowered) {
        ctx.onUseSkill(bot.id);
      }
    } else if (bot.role === 'rescuer') {
      if (entityDist <= 10.5 && ctx.creature.stunTimer <= 0) {
        ctx.onUseSkill(bot.id);
      }
    } else if (bot.role === 'decoder') {
      const nearShrine = ctx.shrines.some(
        (s) => !s.completed && Math.hypot(s.x - bot.x, s.z - bot.z) < 3.5
      );
      if (nearShrine) {
        ctx.onUseSkill(bot.id);
      }
    }
  }

  private computeBotSpeed(bot: PlayerState, running: boolean, ctx: BotContext): number {
    const roleMult = SURVIVOR_ROLES[bot.role]?.sprintSpeedMult ?? 1.0;
    const hitBoost = bot.hitBoostTimer > 0 ? 1.28 : 1.0;
    const supportBoost = bot.speedBoostTimer > 0 ? 1.32 : 1.0;
    // Support passive +6% aura if a Support is within 14m
    let aura = 1.0;
    for (const other of ctx.players.values()) {
      if (other.id !== bot.id && other.role === 'support' && other.status === 'alive') {
        if (Math.hypot(other.x - bot.x, other.z - bot.z) < 14) {
          aura = 1.06;
          break;
        }
      }
    }
    // Slower, tenser 5-minute horror movement pace
    const base = running ? 4.15 * roleMult : 2.85;
    return base * hitBoost * supportBoost * aura;
  }

  private findNearestAliveAlly(bot: PlayerState, players: Map<string, PlayerState>): PlayerState | null {
    let best: PlayerState | null = null;
    let bestD = Infinity;
    for (const p of players.values()) {
      if (p.id === bot.id || p.status !== 'alive') continue;
      const d = Math.hypot(p.x - bot.x, p.z - bot.z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  private findRescueOrReviveTarget(
    bot: PlayerState,
    ctx: BotContext
  ): { x: number; z: number } | null {
    // Chaired or knocked-down teammates
    let best: { x: number; z: number } | null = null;
    let bestScore = Infinity;

    for (const p of ctx.players.values()) {
      if (p.id === bot.id) continue;
      if (p.status !== 'chaired' && p.status !== 'downed') continue;

      const distToEntity = Math.hypot(ctx.creature.x - p.x, ctx.creature.z - p.z);
      // Non-rescuers wait if Entity is camping right on top of the victim
      if (bot.role !== 'rescuer' && distToEntity < 6.5 && ctx.creature.stunTimer <= 0) continue;

      const dist = Math.hypot(p.x - bot.x, p.z - bot.z);
      const priority = p.status === 'chaired' ? dist * 0.75 : dist;
      if (priority < bestScore) {
        bestScore = priority;
        best = { x: p.x, z: p.z };
      }
    }
    return best;
  }

  private findNearestGate(bot: PlayerState, gates: ExitGateData[]): ExitGateData | null {
    let best: ExitGateData | null = null;
    let bestD = Infinity;
    for (const g of gates) {
      const d = Math.hypot(g.x - bot.x, g.z - bot.z);
      if (d < bestD) {
        bestD = d;
        best = g;
      }
    }
    return best;
  }

  /**
   * Smart Shrine Selection:
   * - Strongly prioritizes incomplete Shrines FARTHEST from the Entity!
   * - Spreads bots across different safe shrines so they don't clump together and get bonked at once.
   */
  private findBestShrine(bot: PlayerState, ctx: BotContext): ShrineData | null {
    const claimedCounts = new Map<string, number>();
    for (const [otherId, m] of this.memory.entries()) {
      if (otherId !== bot.id && m.targetShrineId) {
        claimedCounts.set(m.targetShrineId, (claimedCounts.get(m.targetShrineId) ?? 0) + 1);
      }
    }

    let best: ShrineData | null = null;
    let bestScore = -Infinity;
    for (const sh of ctx.shrines) {
      if (sh.completed) continue;
      const distBot = Math.hypot(sh.x - bot.x, sh.z - bot.z);
      const distEntity = Math.hypot(sh.x - ctx.creature.x, sh.z - ctx.creature.z);
      const crowdPenalty = (claimedCounts.get(sh.id) ?? 0) * 16;
      // Higher score = better: FAR from Entity (+1.85x), reasonably reachable (-0.35x), slight bonus for partial progress
      const dangerPenalty = distEntity < 18 ? 45 : 0;
      const score = distEntity * 1.85 - distBot * 0.35 + sh.progress * 0.18 - crowdPenalty - dangerPenalty;
      if (score > bestScore) {
        bestScore = score;
        best = sh;
      }
    }
    const mem = this.getMem(bot.id);
    mem.targetShrineId = best?.id ?? null;
    return best;
  }

  private pickEscapePointAwayFromEntity(bot: PlayerState, ctx: BotContext): { x: number; z: number } {
    let best = { x: bot.x, z: bot.z };
    let bestScore = -Infinity;
    for (let i = 0; i < 22; i++) {
      const gx = 1 + Math.floor(Math.random() * (ctx.map.gridWidth - 2));
      const gz = 1 + Math.floor(Math.random() * (ctx.map.gridHeight - 2));
      if (ctx.map.grid[gz][gx] === 'wall') continue;
      const c = gridToWorld(gx, gz);
      const dBot = Math.hypot(c.x - bot.x, c.z - bot.z);
      if (dBot < 8 || dBot > 34) continue;
      const dEntity = Math.hypot(c.x - ctx.creature.x, c.z - ctx.creature.z);
      const score = dEntity * 1.4 - dBot * 0.2;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  private moveAlongPath(
    bot: PlayerState,
    mem: BotMemory,
    goalX: number,
    goalZ: number,
    speed: number,
    dt: number,
    ctx: BotContext,
    openDoors: boolean
  ): void {
    const goalShifted = Math.hypot(goalX - mem.goalX, goalZ - mem.goalZ) > 2.4;
    if (mem.repathTimer <= 0 || mem.path.length === 0 || goalShifted) {
      mem.goalX = goalX;
      mem.goalZ = goalZ;
      mem.path = findGridPath(ctx.map, bot.x, bot.z, goalX, goalZ, ctx.pallets, true, 700);
      mem.repathTimer = 0.55;
    }

    while (mem.path.length > 0 && Math.hypot(mem.path[0].x - bot.x, mem.path[0].z - bot.z) < 0.65) {
      mem.path.shift();
    }

    const wp = mem.path[0] ?? { x: goalX, z: goalZ };
    const dx = wp.x - bot.x;
    const dz = wp.z - bot.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) return;

    const nx = dx / dist;
    const nz = dz / dist;
    const step = Math.min(dist, speed * dt);

    // Auto-open closed door right in front of the bot
    if (openDoors) {
      for (const door of ctx.doors) {
        if (door.isOpen) continue;
        const dc = gridToWorld(door.gx, door.gz);
        if (Math.hypot(dc.x - (bot.x + nx * 1.1), dc.z - (bot.z + nz * 1.1)) < 1.55) {
          ctx.onToggleDoor(bot, door);
          break;
        }
      }
    }

    const tryX = bot.x + nx * step;
    const tryZ = bot.z + nz * step;
    if (isWalkable(ctx.map, tryX, bot.z, 0.28, ctx.doors)) bot.x = tryX;
    if (isWalkable(ctx.map, bot.x, tryZ, 0.28, ctx.doors)) bot.z = tryZ;

    // Smooth yaw facing travel direction
    const targetYaw = Math.atan2(-nx, -nz);
    let diff = targetYaw - bot.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    bot.yaw += diff * Math.min(1, dt * 10);
  }
}
