import {
  CreatureBehavior,
  MimicMode,
  PlayerStatus,
  RoomStatePayload,
  ScoutBehavior,
} from './types.js';

const r1 = (n: number): number => Math.round(n * 10) / 10;
const r2 = (n: number): number => Math.round(n * 100) / 100;

const STATUS_TO_CODE: Record<PlayerStatus, number> = {
  alive: 0,
  downed: 1,
  chaired: 2,
  eliminated: 3,
  escaped: 4,
};

const CODE_TO_STATUS: PlayerStatus[] = [
  'alive',
  'downed',
  'chaired',
  'eliminated',
  'escaped',
];

export type CompactPlayerTuple = [
  string, // 0: id
  number, // 1: x
  number, // 2: y
  number, // 3: z
  number, // 4: yaw
  number, // 5: pitch
  number, // 6: hearts
  number, // 7: downedTimer
  string | null, // 8: chairId
  number, // 9: chairTimer
  number, // 10: chairCount
  number, // 11: skillCooldown
  number, // 12: hitBoostTimer
  number, // 13: dazedTimer
  number, // 14: speedBoostTimer
  number, // 15: decodeBoostTimer
  string | null, // 16: actionLabel
  number, // 17: actionProgress
  number, // 18: flags (run=1, crouch=2, flash=4, hiding=8, disc=16)
  string | null, // 19: hidingSpotId
  number, // 20: statusCode
  number, // 21: score
  number // 22: shockTimer
];

export type CompactCreatureTuple = [
  number, // 0: x
  number, // 1: z
  number, // 2: yaw
  CreatureBehavior, // 3: behavior
  MimicMode, // 4: mimicMode
  string | null, // 5: targetPlayerId
  number, // 6: speed
  number, // 7: alertLevel
  number, // 8: stunTimer
  number, // 9: attackCooldown
  number // 10: revealTimer
];

export type CompactScoutTuple = [
  number, // 0: active (0|1)
  number, // 1: kind (0=owl, 1=bat)
  number, // 2: x
  number, // 3: y
  number, // 4: z
  number, // 5: yaw
  ScoutBehavior, // 6: behavior
  string | null, // 7: spottedPlayerId
  number // 8: spotTimer
];

export interface WorldObjectsDelta {
  dr?: [number, number][]; // [idx, isOpen]
  hs?: [number, string | null, number][]; // [idx, occupantId, isOpen]
  pl?: [number, string][]; // [idx, state]
  ch?: [number, string | null][]; // [idx, occupantId]
  cs?: [number, number, number][]; // [idx, opened, openProgress]
  tp?: [number, number][]; // [idx, triggered]
  htc?: [number, number]; // [revealed, isOpen]
}

export interface CompactTickPayload {
  seq: number;
  tr: number; // timeRemaining
  sc?: number; // startCountdown
  po: number; // powerOutage
  shc: number; // shrinesCompleted
  gp: number; // gatesPowered
  p: CompactPlayerTuple[];
  c: CompactCreatureTuple;
  scu?: CompactScoutTuple;
  sh: [number, number][]; // [progress, completed] per shrine index
  eg: [number, number][]; // [unlockProgress, isOpen] per exitGate index
  htc: [number, number]; // [revealed, isOpen]
  w?: WorldObjectsDelta;
}

/**
 * Packs high-frequency gameplay state into a single-MTU (~450-700 byte) JSON payload
 * so WebRTC UDP DataChannels and Socket.IO never fragment across WiFi networks.
 */
export function packCompactTick(
  state: RoomStatePayload,
  seq: number,
  prevWorld: RoomStatePayload | null
): { tick: CompactTickPayload; worldChanged: WorldObjectsDelta | null } {
  const players: CompactPlayerTuple[] = state.players.map((p) => {
    const flags =
      (p.isRunning ? 1 : 0) |
      (p.isCrouching ? 2 : 0) |
      (p.flashlightOn ? 4 : 0) |
      (p.isHiding ? 8 : 0) |
      (p.disconnected ? 16 : 0);
    return [
      p.id,
      r2(p.x),
      r2(p.y),
      r2(p.z),
      r2(p.yaw),
      r2(p.pitch),
      p.hearts,
      r1(p.downedTimer),
      p.chairId,
      r1(p.chairTimer),
      p.chairCount,
      r1(p.skillCooldown),
      r1(p.hitBoostTimer),
      r1(p.dazedTimer),
      r1(p.speedBoostTimer),
      r1(p.decodeBoostTimer),
      p.actionLabel,
      r1(p.actionProgress),
      flags,
      p.hidingSpotId,
      STATUS_TO_CODE[p.status] ?? 0,
      Math.round(p.score),
      r1(p.shockTimer ?? 0),
    ];
  });

  const c = state.creature;
  const creature: CompactCreatureTuple = [
    r2(c.x),
    r2(c.z),
    r2(c.yaw),
    c.behavior,
    c.mimicMode,
    c.targetPlayerId,
    r2(c.speed),
    r2(c.alertLevel),
    r1(c.stunTimer),
    r1(c.attackCooldown),
    r1(c.revealTimer),
  ];

  const sh: [number, number][] = state.shrines.map((s) => [r1(s.progress), s.completed ? 1 : 0]);
  const eg: [number, number][] = state.exitGates.map((g) => [r1(g.unlockProgress), g.isOpen ? 1 : 0]);
  const htc: [number, number] = [state.hatch.revealed ? 1 : 0, state.hatch.isOpen ? 1 : 0];

  const w: WorldObjectsDelta = {};
  let hasWorldDelta = false;

  if (prevWorld) {
    const dr: [number, number][] = [];
    for (let i = 0; i < state.doors.length; i++) {
      if (prevWorld.doors[i]?.isOpen !== state.doors[i].isOpen) {
        dr.push([i, state.doors[i].isOpen ? 1 : 0]);
      }
    }
    if (dr.length > 0) {
      w.dr = dr;
      hasWorldDelta = true;
    }

    const hs: [number, string | null, number][] = [];
    for (let i = 0; i < state.hidingSpots.length; i++) {
      const a = prevWorld.hidingSpots[i];
      const b = state.hidingSpots[i];
      if (!a || a.occupantId !== b.occupantId || Boolean(a.isOpen) !== Boolean(b.isOpen)) {
        hs.push([i, b.occupantId, b.isOpen ? 1 : 0]);
      }
    }
    if (hs.length > 0) {
      w.hs = hs;
      hasWorldDelta = true;
    }

    const pl: [number, string][] = [];
    for (let i = 0; i < state.pallets.length; i++) {
      if (prevWorld.pallets[i]?.state !== state.pallets[i].state) {
        pl.push([i, state.pallets[i].state]);
      }
    }
    if (pl.length > 0) {
      w.pl = pl;
      hasWorldDelta = true;
    }

    const ch: [number, string | null][] = [];
    for (let i = 0; i < state.chairs.length; i++) {
      if (prevWorld.chairs[i]?.occupantId !== state.chairs[i].occupantId) {
        ch.push([i, state.chairs[i].occupantId]);
      }
    }
    if (ch.length > 0) {
      w.ch = ch;
      hasWorldDelta = true;
    }

    const cs: [number, number, number][] = [];
    for (let i = 0; i < state.chests.length; i++) {
      const a = prevWorld.chests[i];
      const b = state.chests[i];
      if (!a || a.opened !== b.opened || Math.abs(a.openProgress - b.openProgress) >= 0.1) {
        cs.push([i, b.opened ? 1 : 0, r1(b.openProgress)]);
      }
    }
    if (cs.length > 0) {
      w.cs = cs;
      hasWorldDelta = true;
    }

    const tp: [number, number][] = [];
    for (let i = 0; i < state.traps.length; i++) {
      if (prevWorld.traps[i]?.triggered !== state.traps[i].triggered) {
        tp.push([i, state.traps[i].triggered ? 1 : 0]);
      }
    }
    if (tp.length > 0) {
      w.tp = tp;
      hasWorldDelta = true;
    }

    if (
      prevWorld.hatch.revealed !== state.hatch.revealed ||
      prevWorld.hatch.isOpen !== state.hatch.isOpen
    ) {
      w.htc = htc;
      hasWorldDelta = true;
    }
  }

  const sc = state.scout;
  const scu: CompactScoutTuple | undefined = sc
    ? [
        sc.active ? 1 : 0,
        sc.kind === 'owl' ? 0 : 1,
        r2(sc.x),
        r2(sc.y),
        r2(sc.z),
        r2(sc.yaw),
        sc.behavior,
        sc.spottedPlayerId,
        r1(sc.spotTimer),
      ]
    : undefined;

  const tick: CompactTickPayload = {
    seq,
    tr: r1(state.timeRemaining),
    po: state.powerOutage ? 1 : 0,
    shc: state.shrinesCompleted,
    gp: state.gatesPowered ? 1 : 0,
    p: players,
    c: creature,
    scu,
    sh,
    eg,
    htc,
  };
  if (state.startCountdown && state.startCountdown > 0) {
    tick.sc = r1(state.startCountdown);
  }
  if (hasWorldDelta) {
    tick.w = w;
  }

  return { tick, worldChanged: hasWorldDelta ? w : null };
}

/**
 * Applies a world-object delta onto a cloned RoomStatePayload.
 */
export function applyWorldDelta(
  base: RoomStatePayload,
  w: WorldObjectsDelta
): RoomStatePayload {
  const doors = w.dr
    ? base.doors.map((d, i) => {
        const hit = w.dr!.find((x) => x[0] === i);
        return hit ? { ...d, isOpen: hit[1] === 1 } : d;
      })
    : base.doors;

  const hidingSpots = w.hs
    ? base.hidingSpots.map((h, i) => {
        const hit = w.hs!.find((x) => x[0] === i);
        return hit ? { ...h, occupantId: hit[1], isOpen: hit[2] === 1 } : h;
      })
    : base.hidingSpots;

  const pallets = w.pl
    ? base.pallets.map((pl, i) => {
        const hit = w.pl!.find((x) => x[0] === i);
        return hit ? { ...pl, state: hit[1] as 'upright' | 'dropped' | 'broken' } : pl;
      })
    : base.pallets;

  const chairs = w.ch
    ? base.chairs.map((ch, i) => {
        const hit = w.ch!.find((x) => x[0] === i);
        return hit ? { ...ch, occupantId: hit[1] } : ch;
      })
    : base.chairs;

  const chests = w.cs
    ? base.chests.map((cs, i) => {
        const hit = w.cs!.find((x) => x[0] === i);
        return hit ? { ...cs, opened: hit[1] === 1, openProgress: hit[2] } : cs;
      })
    : base.chests;

  const traps = w.tp
    ? base.traps.map((tp, i) => {
        const hit = w.tp!.find((x) => x[0] === i);
        return hit ? { ...tp, triggered: hit[1] === 1 } : tp;
      })
    : base.traps;

  const hatch = w.htc
    ? { ...base.hatch, revealed: w.htc[0] === 1, isOpen: w.htc[1] === 1 }
    : base.hatch;

  return {
    ...base,
    doors,
    hidingSpots,
    pallets,
    chairs,
    chests,
    traps,
    hatch,
  };
}

/**
 * Reconstructs a full RoomStatePayload from the previous baseline state + a compact tick packet.
 * Returns null if the player roster changed (caller will wait for the next keyframe).
 */
export function applyCompactTick(
  base: RoomStatePayload | null,
  tick: CompactTickPayload
): RoomStatePayload | null {
  if (!base || base.phase !== 'playing') return null;
  if (tick.p.length !== base.players.length) return null;

  const byId = new Map(base.players.map((p) => [p.id, p]));
  const nextPlayers = [];
  for (const tup of tick.p) {
    const prev = byId.get(tup[0]);
    if (!prev) return null;
    const flags = tup[18];
    nextPlayers.push({
      ...prev,
      x: tup[1],
      y: tup[2],
      z: tup[3],
      yaw: tup[4],
      pitch: tup[5],
      hearts: tup[6],
      downedTimer: tup[7],
      chairId: tup[8],
      chairTimer: tup[9],
      chairCount: tup[10],
      skillCooldown: tup[11],
      hitBoostTimer: tup[12],
      dazedTimer: tup[13],
      speedBoostTimer: tup[14],
      decodeBoostTimer: tup[15],
      actionLabel: tup[16],
      actionProgress: tup[17],
      isRunning: (flags & 1) !== 0,
      isCrouching: (flags & 2) !== 0,
      flashlightOn: (flags & 4) !== 0,
      isHiding: (flags & 8) !== 0,
      disconnected: (flags & 16) !== 0,
      hidingSpotId: tup[19],
      status: CODE_TO_STATUS[tup[20]] ?? prev.status,
      score: tup[21],
      shockTimer: tup[22] ?? 0,
    });
  }

  const c = tick.c;
  const nextShrines =
    tick.sh.length === base.shrines.length
      ? base.shrines.map((s, i) => ({
          ...s,
          progress: tick.sh[i][0],
          completed: tick.sh[i][1] === 1,
        }))
      : base.shrines;

  const nextGates =
    tick.eg.length === base.exitGates.length
      ? base.exitGates.map((g, i) => ({
          ...g,
          unlockProgress: tick.eg[i][0],
          isOpen: tick.eg[i][1] === 1,
        }))
      : base.exitGates;

  let merged: RoomStatePayload = {
    ...base,
    timeRemaining: tick.tr,
    startCountdown: tick.sc ?? 0,
    powerOutage: tick.po === 1,
    shrinesCompleted: tick.shc,
    gatesPowered: tick.gp === 1,
    players: nextPlayers,
    creature: {
      x: c[0],
      z: c[1],
      yaw: c[2],
      behavior: c[3],
      mimicMode: c[4],
      targetPlayerId: c[5],
      speed: c[6],
      alertLevel: c[7],
      stunTimer: c[8],
      attackCooldown: c[9],
      revealTimer: c[10],
    },
    scout: tick.scu
      ? {
          active: tick.scu[0] === 1,
          kind: tick.scu[1] === 0 ? 'owl' : 'bat',
          x: tick.scu[2],
          y: tick.scu[3],
          z: tick.scu[4],
          yaw: tick.scu[5],
          behavior: tick.scu[6],
          spottedPlayerId: tick.scu[7],
          spotTimer: tick.scu[8],
        }
      : base.scout,
    shrines: nextShrines,
    exitGates: nextGates,
    hatch: {
      ...base.hatch,
      revealed: tick.htc[0] === 1,
      isOpen: tick.htc[1] === 1,
    },
  };

  if (tick.w) {
    merged = applyWorldDelta(merged, tick.w);
  }

  return merged;
}

/**
 * Checks whether a state change requires sending a full keyframe instead of a compact delta.
 */
export function needsFullKeyframe(
  prev: RoomStatePayload | null,
  next: RoomStatePayload
): boolean {
  if (!prev) return true;
  if (prev.phase !== next.phase) return true;
  if (next.phase !== 'playing') return true;
  if (prev.mapSeed !== next.mapSeed) return true;
  if (prev.players.length !== next.players.length) return true;
  for (let i = 0; i < next.players.length; i++) {
    const a = prev.players[i];
    const b = next.players[i];
    if (a.id !== b.id || a.role !== b.role || a.name !== b.name || a.isHost !== b.isHost) {
      return true;
    }
  }
  return false;
}

/**
 * Lightweight flat primitive snapshot of world state for ultra-fast diffing
 * (eliminates expensive structuredClone() calls 20x/sec on Render 0.1 vCPU!).
 */
export interface WorldSnapshot {
  phase: RoomStatePayload['phase'];
  mapSeed: number;
  playerSig: string;
  doorOpen: boolean[];
  spotOcc: (string | null)[];
  spotOpen: boolean[];
  palletState: string[];
  chairOcc: (string | null)[];
  chestOpen: boolean[];
  chestProg: number[];
  trapTrig: boolean[];
  hatchRev: boolean;
  hatchOpen: boolean;
}

function buildPlayerSig(state: RoomStatePayload): string {
  let sig = '';
  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i];
    sig += `${p.id}:${p.role}:${p.name}:${p.isHost ? 1 : 0}|`;
  }
  return sig;
}

export function captureWorldSnapshot(state: RoomStatePayload): WorldSnapshot {
  return {
    phase: state.phase,
    mapSeed: state.mapSeed,
    playerSig: buildPlayerSig(state),
    doorOpen: state.doors.map((d) => d.isOpen),
    spotOcc: state.hidingSpots.map((h) => h.occupantId),
    spotOpen: state.hidingSpots.map((h) => Boolean(h.isOpen)),
    palletState: state.pallets.map((p) => p.state),
    chairOcc: state.chairs.map((c) => c.occupantId),
    chestOpen: state.chests.map((c) => c.opened),
    chestProg: state.chests.map((c) => c.openProgress),
    trapTrig: state.traps.map((t) => t.triggered),
    hatchRev: state.hatch.revealed,
    hatchOpen: state.hatch.isOpen,
  };
}

export function needsFullKeyframeFast(
  prev: WorldSnapshot | null,
  next: RoomStatePayload
): boolean {
  if (!prev) return true;
  if (prev.phase !== next.phase) return true;
  if (next.phase !== 'playing') return true;
  if (prev.mapSeed !== next.mapSeed) return true;
  if (prev.playerSig !== buildPlayerSig(next)) return true;
  return false;
}

export function packCompactTickFast(
  state: RoomStatePayload,
  seq: number,
  prev: WorldSnapshot | null
): { tick: CompactTickPayload; worldChanged: WorldObjectsDelta | null; nextSnap: WorldSnapshot } {
  const players: CompactPlayerTuple[] = state.players.map((p) => {
    const flags =
      (p.isRunning ? 1 : 0) |
      (p.isCrouching ? 2 : 0) |
      (p.flashlightOn ? 4 : 0) |
      (p.isHiding ? 8 : 0) |
      (p.disconnected ? 16 : 0);
    return [
      p.id,
      r2(p.x),
      r2(p.y),
      r2(p.z),
      r2(p.yaw),
      r2(p.pitch),
      p.hearts,
      r1(p.downedTimer),
      p.chairId,
      r1(p.chairTimer),
      p.chairCount,
      r1(p.skillCooldown),
      r1(p.hitBoostTimer),
      r1(p.dazedTimer),
      r1(p.speedBoostTimer),
      r1(p.decodeBoostTimer),
      p.actionLabel,
      r1(p.actionProgress),
      flags,
      p.hidingSpotId,
      STATUS_TO_CODE[p.status] ?? 0,
      Math.round(p.score),
      r1(p.shockTimer ?? 0),
    ];
  });

  const c = state.creature;
  const creature: CompactCreatureTuple = [
    r2(c.x),
    r2(c.z),
    r2(c.yaw),
    c.behavior,
    c.mimicMode,
    c.targetPlayerId,
    r2(c.speed),
    r2(c.alertLevel),
    r1(c.stunTimer),
    r1(c.attackCooldown),
    r1(c.revealTimer),
  ];

  const sh: [number, number][] = state.shrines.map((s) => [r1(s.progress), s.completed ? 1 : 0]);
  const eg: [number, number][] = state.exitGates.map((g) => [r1(g.unlockProgress), g.isOpen ? 1 : 0]);
  const htc: [number, number] = [state.hatch.revealed ? 1 : 0, state.hatch.isOpen ? 1 : 0];

  const w: WorldObjectsDelta = {};
  let hasWorldDelta = false;

  if (prev) {
    const dr: [number, number][] = [];
    for (let i = 0; i < state.doors.length; i++) {
      if (prev.doorOpen[i] !== state.doors[i].isOpen) {
        dr.push([i, state.doors[i].isOpen ? 1 : 0]);
      }
    }
    if (dr.length > 0) {
      w.dr = dr;
      hasWorldDelta = true;
    }

    const hs: [number, string | null, number][] = [];
    for (let i = 0; i < state.hidingSpots.length; i++) {
      const b = state.hidingSpots[i];
      if (prev.spotOcc[i] !== b.occupantId || prev.spotOpen[i] !== Boolean(b.isOpen)) {
        hs.push([i, b.occupantId, b.isOpen ? 1 : 0]);
      }
    }
    if (hs.length > 0) {
      w.hs = hs;
      hasWorldDelta = true;
    }

    const pl: [number, string][] = [];
    for (let i = 0; i < state.pallets.length; i++) {
      if (prev.palletState[i] !== state.pallets[i].state) {
        pl.push([i, state.pallets[i].state]);
      }
    }
    if (pl.length > 0) {
      w.pl = pl;
      hasWorldDelta = true;
    }

    const ch: [number, string | null][] = [];
    for (let i = 0; i < state.chairs.length; i++) {
      if (prev.chairOcc[i] !== state.chairs[i].occupantId) {
        ch.push([i, state.chairs[i].occupantId]);
      }
    }
    if (ch.length > 0) {
      w.ch = ch;
      hasWorldDelta = true;
    }

    const cs: [number, number, number][] = [];
    for (let i = 0; i < state.chests.length; i++) {
      const b = state.chests[i];
      if (prev.chestOpen[i] !== b.opened || Math.abs((prev.chestProg[i] ?? 0) - b.openProgress) >= 0.1) {
        cs.push([i, b.opened ? 1 : 0, r1(b.openProgress)]);
      }
    }
    if (cs.length > 0) {
      w.cs = cs;
      hasWorldDelta = true;
    }

    const tp: [number, number][] = [];
    for (let i = 0; i < state.traps.length; i++) {
      if (prev.trapTrig[i] !== state.traps[i].triggered) {
        tp.push([i, state.traps[i].triggered ? 1 : 0]);
      }
    }
    if (tp.length > 0) {
      w.tp = tp;
      hasWorldDelta = true;
    }

    if (prev.hatchRev !== state.hatch.revealed || prev.hatchOpen !== state.hatch.isOpen) {
      w.htc = htc;
      hasWorldDelta = true;
    }
  }

  const sc = state.scout;
  const scu: CompactScoutTuple | undefined = sc
    ? [
        sc.active ? 1 : 0,
        sc.kind === 'owl' ? 0 : 1,
        r2(sc.x),
        r2(sc.y),
        r2(sc.z),
        r2(sc.yaw),
        sc.behavior,
        sc.spottedPlayerId,
        r1(sc.spotTimer),
      ]
    : undefined;

  const tick: CompactTickPayload = {
    seq,
    tr: r1(state.timeRemaining),
    po: state.powerOutage ? 1 : 0,
    shc: state.shrinesCompleted,
    gp: state.gatesPowered ? 1 : 0,
    p: players,
    c: creature,
    scu,
    sh,
    eg,
    htc,
  };
  if (state.startCountdown && state.startCountdown > 0) {
    tick.sc = r1(state.startCountdown);
  }
  if (hasWorldDelta) {
    tick.w = w;
  }

  return {
    tick,
    worldChanged: hasWorldDelta ? w : null,
    nextSnap: captureWorldSnapshot(state),
  };
}

