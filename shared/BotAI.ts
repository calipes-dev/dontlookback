import {
  ChairData,
  CreatureState,
  DoorData,
  ExitGateData,
  GeneratedMap,
  HatchData,
  PalletData,
  PlayerState,
  ShrineData,
} from './types.js';
import { gridToWorld, hasLineOfSight, isSwimmingAt, isWalkable, worldToGrid } from './mapGenerator.js';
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
  hatch: HatchData;
  doors: DoorData[];
  gatesPowered: boolean;
  isChanneling: (botId: string) => boolean;
  onCancelChannel: (botId: string) => void;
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
  fleeTarget: { x: number; z: number } | null;
  fleeLockTimer: number;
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
      m = {
        path: [],
        repathTimer: 0,
        goalX: 0,
        goalZ: 0,
        interactCooldown: 0,
        targetShrineId: null,
        fleeTarget: null,
        fleeLockTimer: 0,
      };
      this.memory.set(botId, m);
    }
    return m;
  }

  public update(bot: PlayerState, dt: number, ctx: BotContext): void {
    const mem = this.getMem(bot.id);
    mem.repathTimer = Math.max(0, mem.repathTimer - dt);
    mem.interactCooldown = Math.max(0, mem.interactCooldown - dt);
    mem.fleeLockTimer = Math.max(0, mem.fleeLockTimer - dt);

    // 0. Knocked Down: crawl toward nearest safe alive teammate (hold still once they are right beside us!)
    if (bot.status === 'downed') {
      bot.isRunning = false;
      bot.isCrouching = true;
      const ally = this.findNearestAliveAlly(bot, ctx.players);
      if (ally && Math.hypot(ally.x - bot.x, ally.z - bot.z) < 2.5) {
        return;
      }
      const crawlTarget =
        ally && Math.hypot(ally.x - ctx.creature.x, ally.z - ctx.creature.z) > 7.5
          ? { x: ally.x, z: ally.z }
          : this.pickEscapePointAwayFromEntity(bot, ctx);
      this.moveAlongPath(bot, mem, crawlTarget.x, crawlTarget.z, 0.98, dt, ctx, false);
      return;
    }

    if (bot.status !== 'alive') return;

    const entityDist = Math.hypot(ctx.creature.x - bot.x, ctx.creature.z - bot.z);

    // Exit hiding spot once coast is clear
    if (bot.isHiding) {
      if (entityDist > 12.5 && mem.interactCooldown <= 0) {
        ctx.onInteract(bot.id);
        mem.interactCooldown = 1.0;
      }
      return;
    }

    const entityDangerous =
      ctx.creature.behavior !== 'retreat' &&
      ctx.creature.stunTimer <= 0 &&
      ctx.creature.behavior !== 'stunned';

    const entitySeesBot =
      entityDist < 19.5 &&
      hasLineOfSight(ctx.map, bot.x, bot.z, ctx.creature.x, ctx.creature.z, ctx.doors);

    const beingChased =
      entityDangerous &&
      ctx.creature.behavior === 'chase' &&
      (ctx.creature.targetPlayerId === bot.id || entityDist < 13.5);

    // Smart context-aware Role Skill Usage ([Q]) — runs before movement so escape/rescue/heal skills fire instantly!
    this.considerRoleSkill(bot, entityDist, beingChased, entityDangerous, ctx);

    // =========================================================================
    // PRIORITY 1: ESCAPE FROM THE ENTITY FIRST!
    // =========================================================================
    const threatRadius = bot.hearts <= 0.5 ? 16.5 : 14.2;
    const mustFlee =
      entityDangerous &&
      (beingChased || entityDist < threatRadius || (entitySeesBot && entityDist < 18.0));

    if (mustFlee) {
      mem.targetShrineId = null;
      if (ctx.isChanneling(bot.id)) {
        ctx.onCancelChannel(bot.id);
      }

      // 1a. If an Exit Gate or Secret Hatch is ALREADY OPEN right nearby, sprint straight through it to escape!
      if (ctx.hatch.isOpen && Math.hypot(ctx.hatch.x - bot.x, ctx.hatch.z - bot.z) < 7.5) {
        if (Math.hypot(ctx.hatch.x - bot.x, ctx.hatch.z - bot.z) < 2.5) {
          ctx.onEscape(bot);
          return;
        }
        bot.isRunning = true;
        bot.isCrouching = false;
        this.moveAlongPath(bot, mem, ctx.hatch.x, ctx.hatch.z, this.computeBotSpeed(bot, true, ctx), dt, ctx, true);
        return;
      }
      if (ctx.gatesPowered) {
        for (const gate of ctx.exitGates) {
          if (!gate.isOpen) continue;
          const gd = Math.hypot(gate.x - bot.x, gate.z - bot.z);
          if (gd < 8.5) {
            if (gd < 2.5) {
              ctx.onEscape(bot);
              return;
            }
            bot.isRunning = true;
            bot.isCrouching = false;
            this.moveAlongPath(bot, mem, gate.x, gate.z, this.computeBotSpeed(bot, true, ctx), dt, ctx, true);
            return;
          }
        }
      }

      // 1b. Smart Pallet Slam: slam an upright pallet right as the Entity closes in (< 5.2m)!
      if (mem.interactCooldown <= 0 && entityDist < 5.2) {
        const pallet = ctx.pallets.find(
          (pl) => pl.state === 'upright' && Math.hypot(pl.x - bot.x, pl.z - bot.z) < 2.65
        );
        if (pallet) {
          ctx.onInteract(bot.id);
          mem.interactCooldown = 1.1;
          return;
        }
      }

      // 1c. Smart Pallet Looping: if fleeing closely (entity < 11m), route toward a nearby upright pallet!
      let fleeGoal: { x: number; z: number } | null = null;
      if (entityDist < 11.5) {
        const nearPallet = this.findTacticalEscapePallet(bot, ctx);
        if (nearPallet) {
          fleeGoal = { x: nearPallet.x, z: nearPallet.z };
        }
      }

      // 1d. Otherwise pick a smart LOS-breaking non-dead-end escape point away from the Entity!
      if (!fleeGoal) {
        const reachedPrev =
          !mem.fleeTarget || Math.hypot(mem.fleeTarget.x - bot.x, mem.fleeTarget.z - bot.z) < 2.4;
        const prevUnsafe =
          mem.fleeTarget &&
          Math.hypot(mem.fleeTarget.x - ctx.creature.x, mem.fleeTarget.z - ctx.creature.z) < 9.5;
        if (!mem.fleeTarget || reachedPrev || prevUnsafe || mem.fleeLockTimer <= 0) {
          mem.fleeTarget = this.pickEscapePointAwayFromEntity(bot, ctx);
          mem.fleeLockTimer = 1.6;
        }
        fleeGoal = mem.fleeTarget;
      }

      const speed = this.computeBotSpeed(bot, true, ctx);
      bot.isRunning = true;
      bot.isCrouching = false;
      this.moveAlongPath(bot, mem, fleeGoal.x, fleeGoal.z, speed, dt, ctx, true);
      return;
    }

    mem.fleeTarget = null;

    // If currently channeling (shrine / gate / rescue / revive) and coast is clear, finish cleanly!
    if (ctx.isChanneling(bot.id)) {
      bot.isRunning = false;
      bot.isCrouching = false;
      return;
    }

    // =========================================================================
    // PRIORITY 2: HELP TEAMMATES SECOND (Rescue Chaired -> Revive Downed -> Healer Heal)
    // =========================================================================
    const rescueTarget = this.findRescueOrReviveTarget(bot, ctx);
    if (rescueTarget) {
      mem.targetShrineId = null;
      const dist = Math.hypot(rescueTarget.x - bot.x, rescueTarget.z - bot.z);
      if (dist < 2.6) {
        if (mem.interactCooldown <= 0) {
          ctx.onInteract(bot.id);
          mem.interactCooldown = 0.7;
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

    // 2b. Healer proactively moves to heal injured teammates (1/2 heart) when Healing Sanctuary is ready!
    if (bot.role === 'healer' && bot.skillCooldown <= 0) {
      const injuredAlly = this.findInjuredAllyToHeal(bot, ctx);
      if (injuredAlly) {
        const dAlly = Math.hypot(injuredAlly.x - bot.x, injuredAlly.z - bot.z);
        if (dAlly <= 12.5) {
          ctx.onUseSkill(bot.id);
          return;
        }
        const speed = this.computeBotSpeed(bot, true, ctx);
        bot.isRunning = true;
        bot.isCrouching = false;
        this.moveAlongPath(bot, mem, injuredAlly.x, injuredAlly.z, speed, dt, ctx, true);
        return;
      }
    }

    // =========================================================================
    // PRIORITY 3: DECODE SHRINES & ENTER THE EXIT DOOR (OR OPEN HATCH) THIRD!
    // =========================================================================
    const isElectrocuted = (bot.shockTimer ?? 0) > 0;

    // 3a. Open Secret Hatch Escape
    if (ctx.hatch.isOpen && !ctx.gatesPowered) {
      const hd = Math.hypot(ctx.hatch.x - bot.x, ctx.hatch.z - bot.z);
      if (hd < 2.5) {
        ctx.onEscape(bot);
        return;
      }
      const speed = this.computeBotSpeed(bot, true, ctx);
      bot.isRunning = true;
      bot.isCrouching = false;
      this.moveAlongPath(bot, mem, ctx.hatch.x, ctx.hatch.z, speed, dt, ctx, true);
      return;
    }

    // 3b. Exit Gates Powered -> Unlock safest Exit Gate and ENTER THE EXIT DOOR immediately once open!
    if (ctx.gatesPowered) {
      const targetGate = this.findBestExitGate(bot, ctx);
      if (targetGate) {
        const dist = Math.hypot(targetGate.x - bot.x, targetGate.z - bot.z);
        if (targetGate.isOpen) {
          // Sprint straight into the open Exit Door to escape!
          if (dist < 2.6) {
            ctx.onEscape(bot);
            return;
          }
          const speed = this.computeBotSpeed(bot, true, ctx);
          bot.isRunning = true;
          bot.isCrouching = false;
          this.moveAlongPath(bot, mem, targetGate.x, targetGate.z, speed, dt, ctx, true);
          return;
        }

        // Gate is closed: unlock it (wait out 2s electrocution lockout if shocked!)
        if (dist < 2.9) {
          if (!isElectrocuted && mem.interactCooldown <= 0) {
            ctx.onInteract(bot.id);
            mem.interactCooldown = 0.75;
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

    // 3c. Cleanse safest incomplete Cursed Shrine (spread across map!)
    const shrine = this.findBestShrine(bot, ctx);
    if (shrine) {
      const dist = Math.hypot(shrine.x - bot.x, shrine.z - bot.z);
      if (dist < 2.75) {
        if (!isElectrocuted && mem.interactCooldown <= 0) {
          // Decoder smartly triggers Sacred Focus right as they begin cleansing a safe Shrine!
          if (
            bot.role === 'decoder' &&
            bot.skillCooldown <= 0 &&
            shrine.progress < 88 &&
            entityDist > 13.5
          ) {
            ctx.onUseSkill(bot.id);
          }
          ctx.onInteract(bot.id);
          mem.interactCooldown = 0.75;
        }
        bot.isRunning = false;
        return;
      }
      const run = dist > 5.0;
      const speed = this.computeBotSpeed(bot, run, ctx);
      bot.isRunning = run;
      bot.isCrouching = false;
      this.moveAlongPath(bot, mem, shrine.x, shrine.z, speed, dt, ctx, true);
    }
  }

  /** Context-aware tactical Role Skill activation ([Q]) */
  private considerRoleSkill(
    bot: PlayerState,
    entityDist: number,
    beingChased: boolean,
    entityDangerous: boolean,
    ctx: BotContext
  ): void {
    if (bot.skillCooldown > 0) return;

    if (bot.role === 'healer') {
      // Pop Healing Sanctuary if self or any nearby ally is injured (0.5 heart)
      let injuredNearby = bot.hearts < bot.maxHearts;
      if (!injuredNearby) {
        for (const p of ctx.players.values()) {
          if (
            p.status === 'alive' &&
            p.hearts < p.maxHearts &&
            Math.hypot(p.x - bot.x, p.z - bot.z) <= 13.0
          ) {
            injuredNearby = true;
            break;
          }
        }
      }
      if (injuredNearby) {
        ctx.onUseSkill(bot.id);
      }
    } else if (bot.role === 'support') {
      // Pop Wind of Grace when escaping, when a nearby teammate is being chased, or during Exit Gate push!
      let allyBeingChasedNear = false;
      for (const p of ctx.players.values()) {
        if (p.status !== 'alive') continue;
        const dBot = Math.hypot(p.x - bot.x, p.z - bot.z);
        if (dBot > 15.5) continue;
        const dEnt = Math.hypot(p.x - ctx.creature.x, p.z - ctx.creature.z);
        if (entityDangerous && (ctx.creature.targetPlayerId === p.id || dEnt < 13.5)) {
          allyBeingChasedNear = true;
          break;
        }
      }
      if (beingChased || (entityDangerous && entityDist < 13.0) || allyBeingChasedNear || ctx.gatesPowered) {
        ctx.onUseSkill(bot.id);
      }
    } else if (bot.role === 'rescuer') {
      // Pop Holy Stun when Entity is within stun radius (<= 9.2m) to save self OR stun a camping Entity during rescue!
      if (entityDangerous && entityDist <= 9.2 && ctx.creature.stunTimer <= 0) {
        ctx.onUseSkill(bot.id);
      }
    } else if (bot.role === 'decoder') {
      // Pop Sacred Focus only while actively near an incomplete Shrine (< 88% progress) and NOT fleeing/electrocuted!
      if (!beingChased && entityDist > 13.5 && (bot.shockTimer ?? 0) <= 0) {
        const nearActiveShrine = ctx.shrines.some(
          (s) => !s.completed && s.progress < 88 && Math.hypot(s.x - bot.x, s.z - bot.z) < 3.4
        );
        if (nearActiveShrine) {
          ctx.onUseSkill(bot.id);
        }
      }
    }
  }

  private computeBotSpeed(bot: PlayerState, running: boolean, ctx: BotContext): number {
    const roleMult = SURVIVOR_ROLES[bot.role]?.sprintSpeedMult ?? 1.0;
    const hitBoost = bot.hitBoostTimer > 0 ? 1.48 : 1.0;
    const supportBoost = bot.speedBoostTimer > 0 ? 1.26 : 1.0;
    let aura = 1.0;
    for (const other of ctx.players.values()) {
      if (other.id !== bot.id && other.role === 'support' && other.status === 'alive') {
        if (Math.hypot(other.x - bot.x, other.z - bot.z) < 13) {
          aura = 1.05;
          break;
        }
      }
    }
    const base = running ? 4.15 * roleMult : 2.9;
    const swimMult = isSwimmingAt(ctx.map, bot.x, bot.z) ? 0.56 : 1.0;
    return base * hitBoost * supportBoost * aura * swimMult;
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

  private findInjuredAllyToHeal(bot: PlayerState, ctx: BotContext): PlayerState | null {
    let best: PlayerState | null = null;
    let bestD = Infinity;
    for (const p of ctx.players.values()) {
      if (p.id === bot.id || p.status !== 'alive' || p.hearts >= p.maxHearts) continue;
      const distEntity = Math.hypot(ctx.creature.x - p.x, ctx.creature.z - p.z);
      if (distEntity < 10.5 && ctx.creature.stunTimer <= 0) continue;
      const d = Math.hypot(p.x - bot.x, p.z - bot.z);
      if (d < 28 && d < bestD) {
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
    let best: { x: number; z: number } | null = null;
    let bestScore = Infinity;

    for (const p of ctx.players.values()) {
      if (p.id === bot.id) continue;
      if (p.status !== 'chaired' && p.status !== 'downed') continue;

      const distToEntity = Math.hypot(ctx.creature.x - p.x, ctx.creature.z - p.z);
      // Non-rescuers avoid suiciding into a camping Entity; Rescuers with Holy Stun ready can make the save!
      const canBraveCamp = bot.role === 'rescuer' && (bot.skillCooldown <= 2.0 || bot.hearts >= 1.0);
      if (!canBraveCamp && distToEntity < 6.8 && ctx.creature.stunTimer <= 0) continue;

      // Avoid 3 bots dogpiling one victim if another healthy ally is already right next to them (< 4.2m)
      const myDist = Math.hypot(p.x - bot.x, p.z - bot.z);
      let anotherCloserAlready = false;
      for (const other of ctx.players.values()) {
        if (other.id === bot.id || other.id === p.id || other.status !== 'alive') continue;
        const od = Math.hypot(p.x - other.x, p.z - other.z);
        if (od < 4.2 && od + 3.5 < myDist) {
          anotherCloserAlready = true;
          break;
        }
      }
      if (anotherCloserAlready && bot.role !== 'rescuer') continue;

      // Urgency weighting: chaired teammates low on chairTimer get top priority!
      const urgency =
        p.status === 'chaired'
          ? myDist * 0.65 - Math.max(0, 35 - p.chairTimer) * 0.9
          : myDist * 0.85 - Math.max(0, 35 - p.downedTimer) * 0.45;
      if (urgency < bestScore) {
        bestScore = urgency;
        best = { x: p.x, z: p.z };
      }
    }
    return best;
  }

  /** Picks the safest / most progressed Exit Gate (strongly prefers already-open safe Exit Doors!) */
  private findBestExitGate(bot: PlayerState, ctx: BotContext): ExitGateData | null {
    let best: ExitGateData | null = null;
    let bestScore = -Infinity;
    for (const g of ctx.exitGates) {
      const dBot = Math.hypot(g.x - bot.x, g.z - bot.z);
      const dEntity = Math.hypot(g.x - ctx.creature.x, g.z - ctx.creature.z);
      const openBonus = g.isOpen ? 75 : 0;
      const dangerPenalty = dEntity < 10.5 && ctx.creature.stunTimer <= 0 ? 48 : 0;
      const score = openBonus + g.unlockProgress * 0.45 + dEntity * 1.15 - dBot * 0.55 - dangerPenalty;
      if (score > bestScore) {
        bestScore = score;
        best = g;
      }
    }
    return best;
  }

  /** Finds an upright pallet along the escape direction so bots loop & stun the Entity cleanly! */
  private findTacticalEscapePallet(bot: PlayerState, ctx: BotContext): PalletData | null {
    const awayX = bot.x - ctx.creature.x;
    const awayZ = bot.z - ctx.creature.z;
    const awayLen = Math.hypot(awayX, awayZ) || 1;
    const ax = awayX / awayLen;
    const az = awayZ / awayLen;

    let best: PalletData | null = null;
    let bestD = Infinity;
    for (const pl of ctx.pallets) {
      if (pl.state !== 'upright') continue;
      const dBot = Math.hypot(pl.x - bot.x, pl.z - bot.z);
      if (dBot < 2.2 || dBot > 8.5) continue;
      const dEnt = Math.hypot(pl.x - ctx.creature.x, pl.z - ctx.creature.z);
      if (dEnt < awayLen * 0.78) continue; // Never run directly INTO the Entity to reach a pallet
      const dot = ((pl.x - bot.x) * ax + (pl.z - bot.z) * az) / dBot;
      if (dot > -0.15 && dBot < bestD) {
        bestD = dBot;
        best = pl;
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
      const crowdPenalty = (claimedCounts.get(sh.id) ?? 0) * 18;
      const dangerPenalty = distEntity < 18 ? 48 : 0;
      const score =
        distEntity * 1.9 - distBot * 0.38 + sh.progress * 0.24 - crowdPenalty - dangerPenalty;
      if (score > bestScore) {
        bestScore = score;
        best = sh;
      }
    }
    const mem = this.getMem(bot.id);
    mem.targetShrineId = best?.id ?? null;
    return best;
  }

  /** Counts walkable orthogonal neighbors so fleeing bots avoid dead-end corners! */
  private countOpenExits(map: GeneratedMap, gx: number, gz: number): number {
    let open = 0;
    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [dx, dz] of dirs) {
      const nx = gx + dx;
      const nz = gz + dz;
      if (
        nx >= 1 &&
        nx < map.gridWidth - 1 &&
        nz >= 1 &&
        nz < map.gridHeight - 1 &&
        map.grid[nz][nx] !== 'wall'
      ) {
        open++;
      }
    }
    return open;
  }

  private pickEscapePointAwayFromEntity(bot: PlayerState, ctx: BotContext): { x: number; z: number } {
    const awayX = bot.x - ctx.creature.x;
    const awayZ = bot.z - ctx.creature.z;
    const awayLen = Math.hypot(awayX, awayZ) || 1;
    const ax = awayX / awayLen;
    const az = awayZ / awayLen;

    let best = { x: bot.x, z: bot.z };
    let bestScore = -Infinity;
    for (let i = 0; i < 28; i++) {
      const gx = 1 + Math.floor(Math.random() * (ctx.map.gridWidth - 2));
      const gz = 1 + Math.floor(Math.random() * (ctx.map.gridHeight - 2));
      if (ctx.map.grid[gz][gx] === 'wall') continue;
      const c = gridToWorld(gx, gz);
      const dBot = Math.hypot(c.x - bot.x, c.z - bot.z);
      if (dBot < 8 || dBot > 34) continue;
      const dEntity = Math.hypot(c.x - ctx.creature.x, c.z - ctx.creature.z);
      const breaksLos = !hasLineOfSight(ctx.map, ctx.creature.x, ctx.creature.z, c.x, c.z, ctx.doors);
      const exits = this.countOpenExits(ctx.map, gx, gz);
      const deadEndPenalty = exits <= 1 ? 16 : exits === 2 ? 0 : -5;
      const dirBonus = (((c.x - bot.x) * ax + (c.z - bot.z) * az) / dBot) * 8;
      const score = dEntity * 1.55 - dBot * 0.22 + (breaksLos ? 16 : 0) + dirBonus - deadEndPenalty;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }

    // Fallback: if bot is in a dead-end tile right now, step out toward the nearest open hallway
    if (bestScore === -Infinity) {
      const g = worldToGrid(bot.x, bot.z);
      return gridToWorld(
        Math.max(1, Math.min(ctx.map.gridWidth - 2, g.gx)),
        Math.max(1, Math.min(ctx.map.gridHeight - 2, g.gz))
      );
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
    const goalShifted = Math.hypot(goalX - mem.goalX, goalZ - mem.goalZ) > 2.2;
    if (mem.repathTimer <= 0 || mem.path.length === 0 || goalShifted) {
      mem.goalX = goalX;
      mem.goalZ = goalZ;
      mem.path = findGridPath(ctx.map, bot.x, bot.z, goalX, goalZ, ctx.pallets, true, 750);
      mem.repathTimer = 0.48;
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
