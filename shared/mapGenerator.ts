import {
  CellType,
  ChairData,
  ChestData,
  DoorData,
  ExitGateData,
  GeneratedMap,
  HatchData,
  HidingSpotData,
  LightFixtureData,
  LocationTheme,
  PalletData,
  PropData,
  RoomKind,
  ShrineData,
  SurfaceType,
  TrapData,
} from './types.js';

export const CELL_SIZE = 4; // 4 meters per grid cell
export const GRID_WIDTH = 35;
export const GRID_HEIGHT = 35;
export const SHRINES_REQUIRED = 5;

// Deterministic Mulberry32 PRNG
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface RoomRect {
  x: number;
  z: number;
  w: number;
  h: number;
  cx: number;
  cz: number;
}

export function generateMap(seed: number, theme: LocationTheme): GeneratedMap {
  if (theme === 'amusement_park') {
    return generateAmusementParkMap(seed);
  }
  const rng = createRng(seed);
  const grid: CellType[][] = Array.from({ length: GRID_HEIGHT }, () =>
    Array.from({ length: GRID_WIDTH }, () => 'wall')
  );

  const themeSurfaces: Record<LocationTheme, SurfaceType[]> = {
    school: ['wood', 'tile', 'concrete'],
    hospital: ['tile', 'concrete', 'metal'],
    underground: ['metal', 'concrete', 'water'],
    amusement_park: ['grass', 'mud', 'water'],
  };

  const surfaces: SurfaceType[][] = Array.from({ length: GRID_HEIGHT }, () =>
    Array.from({ length: GRID_WIDTH }, () => themeSurfaces[theme][0])
  );

  // Paint shallow water patches in flooded Underground tunnels
  if (theme === 'underground') {
    for (let gz = 1; gz < GRID_HEIGHT - 1; gz++) {
      for (let gx = 1; gx < GRID_WIDTH - 1; gx++) {
        if (rng() < 0.22) {
          surfaces[gz][gx] = 'water';
        }
      }
    }
  }

  const rooms: RoomRect[] = [];
  const hasDividingRiver = theme === 'hospital' || theme === 'school';

  if (hasDividingRiver) {
    // ---- TWO-BUILDING COMPLEX DIVIDED BY AN OPEN-AIR FLOWING RIVER (gz = 16..18) ----
    // North Building (Wing A): gz = 1..14 | South Building (Wing B): gz = 20..33
    // Riverbanks: gz = 15 (north bank) & gz = 19 (south bank) | Flowing River: gz = 16, 17, 18
    const carveWingRooms = (zMin: number, zMax: number, targetCount: number) => {
      const wingRooms: RoomRect[] = [];
      for (let attempt = 0; attempt < 220 && wingRooms.length < targetCount; attempt++) {
        const rw = 4 + Math.floor(rng() * 3); // 4..6
        const rh = 4 + Math.floor(rng() * 2); // 4..5
        const rx = 1 + Math.floor(rng() * (GRID_WIDTH - rw - 2));
        const rz = zMin + Math.floor(rng() * Math.max(1, zMax - zMin - rh + 1));

        let overlaps = false;
        for (const r of wingRooms) {
          if (
            rx <= r.x + r.w + 1 &&
            rx + rw + 1 >= r.x &&
            rz <= r.z + r.h + 1 &&
            rz + rh + 1 >= r.z
          ) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;

        const surface = themeSurfaces[theme][Math.floor(rng() * themeSurfaces[theme].length)];
        for (let z = rz; z < rz + rh; z++) {
          for (let x = rx; x < rx + rw; x++) {
            grid[z][x] = 'floor';
            surfaces[z][x] = surface;
          }
        }
        const rect: RoomRect = {
          x: rx,
          z: rz,
          w: rw,
          h: rh,
          cx: Math.floor(rx + rw / 2),
          cz: Math.floor(rz + rh / 2),
        };
        wingRooms.push(rect);
        rooms.push(rect);
      }
      // Guarantee at least 3 rooms per building wing
      if (wingRooms.length < 3) {
        const xs = [3, 15, 27];
        for (const x of xs) {
          const z = zMin + 3;
          for (let dz = 0; dz < 4; dz++) {
            for (let dx = 0; dx < 4; dx++) {
              grid[z + dz][x + dx] = 'floor';
            }
          }
          const rect = { x, z, w: 4, h: 4, cx: x + 2, cz: z + 2 };
          wingRooms.push(rect);
          rooms.push(rect);
        }
      }
      return wingRooms;
    };

    const northWing = carveWingRooms(1, 13, 8);
    const southWing = carveWingRooms(21, 33, 8);

    // Paint the open outdoor riverbanks (gz = 15, 19) & wide flowing swimmable River (gz = 16..18)!
    for (let gx = 1; gx < GRID_WIDTH - 1; gx++) {
      grid[15][gx] = 'floor';
      surfaces[15][gx] = 'concrete';
      grid[19][gx] = 'floor';
      surfaces[19][gx] = 'concrete';
      for (let gz = 16; gz <= 18; gz++) {
        grid[gz][gx] = 'floor';
        surfaces[gz][gx] = 'river';
      }
    }

    const carveWingCorridor = (x1: number, z1: number, x2: number, z2: number) => {
      let x = x1;
      let z = z1;
      while (x !== x2) {
        if (z < 15 || z > 19) grid[z][x] = 'floor';
        x += x < x2 ? 1 : -1;
      }
      while (z !== z2) {
        if (z < 15 || z > 19) grid[z][x] = 'floor';
        z += z < z2 ? 1 : -1;
      }
      grid[z2][x2] = 'floor';
    };

    // Connect rooms inside North Building & inside South Building independently
    for (let i = 1; i < northWing.length; i++) {
      carveWingCorridor(northWing[i - 1].cx, northWing[i - 1].cz, northWing[i].cx, northWing[i].cz);
    }
    if (northWing.length >= 4) {
      carveWingCorridor(northWing[0].cx, northWing[0].cz, northWing[northWing.length - 1].cx, northWing[northWing.length - 1].cz);
    }
    for (let i = 1; i < southWing.length; i++) {
      carveWingCorridor(southWing[i - 1].cx, southWing[i - 1].cz, southWing[i].cx, southWing[i].cz);
    }
    if (southWing.length >= 4) {
      carveWingCorridor(southWing[0].cx, southWing[0].cz, southWing[southWing.length - 1].cx, southWing[southWing.length - 1].cz);
    }

    // Carve 3 riverside building exits on EACH building so players exit Building A, swim the river, and enter Building B!
    const connectBuildingToBank = (wing: RoomRect[], bankZ: number) => {
      const targetCols = [7, 17, 27];
      for (const tx of targetCols) {
        let nearest = wing[0];
        let bestD = Infinity;
        for (const r of wing) {
          const d = Math.abs(r.cx - tx) + Math.abs(r.cz - bankZ);
          if (d < bestD) {
            bestD = d;
            nearest = r;
          }
        }
        let x = nearest.cx;
        let z = nearest.cz;
        while (x !== tx) {
          grid[z][x] = 'floor';
          x += x < tx ? 1 : -1;
        }
        while (z !== bankZ) {
          grid[z][x] = 'floor';
          z += z < bankZ ? 1 : -1;
        }
        grid[bankZ][tx] = 'floor';
      }
    };
    connectBuildingToBank(northWing, 15);
    connectBuildingToBank(southWing, 19);
  } else {
    // Carve 14-18 non-overlapping rooms (35x35 map for 1v4 chases & kiting!)
    for (let attempt = 0; attempt < 260 && rooms.length < 18; attempt++) {
      const rw = 4 + Math.floor(rng() * 3); // 4..6
      const rh = 4 + Math.floor(rng() * 3); // 4..6
      const rx = 1 + Math.floor(rng() * (GRID_WIDTH - rw - 2));
      const rz = 1 + Math.floor(rng() * (GRID_HEIGHT - rh - 2));

      let overlaps = false;
      for (const r of rooms) {
        if (
          rx <= r.x + r.w + 1 &&
          rx + rw + 1 >= r.x &&
          rz <= r.z + r.h + 1 &&
          rz + rh + 1 >= r.z
        ) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;

      const surface = themeSurfaces[theme][Math.floor(rng() * themeSurfaces[theme].length)];
      for (let z = rz; z < rz + rh; z++) {
        for (let x = rx; x < rx + rw; x++) {
          grid[z][x] = 'floor';
          surfaces[z][x] = surface;
        }
      }

      rooms.push({
        x: rx,
        z: rz,
        w: rw,
        h: rh,
        cx: Math.floor(rx + rw / 2),
        cz: Math.floor(rz + rh / 2),
      });
    }

    // Fallback if too few rooms
    if (rooms.length < 6) {
      for (let z = 2; z < GRID_HEIGHT - 4; z += 6) {
        for (let x = 2; x < GRID_WIDTH - 4; x += 6) {
          for (let dz = 0; dz < 4; dz++) {
            for (let dx = 0; dx < 4; dx++) {
              grid[z + dz][x + dx] = 'floor';
            }
          }
          rooms.push({ x, z, w: 4, h: 4, cx: x + 2, cz: z + 2 });
        }
      }
    }

    const carveCorridor = (x1: number, z1: number, x2: number, z2: number) => {
      let x = x1;
      let z = z1;
      const horizFirst = rng() > 0.5;
      if (horizFirst) {
        while (x !== x2) {
          grid[z][x] = 'floor';
          x += x < x2 ? 1 : -1;
        }
        while (z !== z2) {
          grid[z][x] = 'floor';
          z += z < z2 ? 1 : -1;
        }
      } else {
        while (z !== z2) {
          grid[z][x] = 'floor';
          z += z < z2 ? 1 : -1;
        }
        while (x !== x2) {
          grid[z][x] = 'floor';
          x += x < x2 ? 1 : -1;
        }
      }
      grid[z2][x2] = 'floor';
    };

    // Connect all rooms + extra kiting loops
    for (let i = 1; i < rooms.length; i++) {
      carveCorridor(rooms[i - 1].cx, rooms[i - 1].cz, rooms[i].cx, rooms[i].cz);
    }
    if (rooms.length >= 6) {
      carveCorridor(rooms[0].cx, rooms[0].cz, rooms[rooms.length - 1].cx, rooms[rooms.length - 1].cz);
      carveCorridor(rooms[1].cx, rooms[1].cz, rooms[Math.floor(rooms.length / 2)].cx, rooms[Math.floor(rooms.length / 2)].cz);
      carveCorridor(rooms[2].cx, rooms[2].cz, rooms[rooms.length - 2].cx, rooms[rooms.length - 2].cz);
    }
  }

  const cellCenter = (gx: number, gz: number) => ({
    x: (gx - GRID_WIDTH / 2 + 0.5) * CELL_SIZE,
    z: (gz - GRID_HEIGHT / 2 + 0.5) * CELL_SIZE,
  });

  // Pick Start Room, 2 Opposite Exit Gates, and Far Hunter Spawn Room (in opposite building when river divides!)
  const startRoom = rooms[0];
  let gate1Room = rooms[rooms.length - 1];
  let bestDist1 = -1;
  for (const r of rooms) {
    const d = Math.hypot(r.cx - startRoom.cx, r.cz - startRoom.cz);
    if (d > bestDist1) {
      bestDist1 = d;
      gate1Room = r;
    }
  }

  let gate2Room = rooms[Math.floor(rooms.length / 2)];
  let bestDist2 = -1;
  for (const r of rooms) {
    if (r === gate1Room || r === startRoom) continue;
    const d = Math.hypot(r.cx - gate1Room.cx, r.cz - gate1Room.cz);
    if (d > bestDist2) {
      bestDist2 = d;
      gate2Room = r;
    }
  }

  // Spawn Entity at the FARTHEST possible room away from the Survivors' startRoom (always across the river!)
  let creatureRoom = rooms[rooms.length - 1];
  let maxDistFromStart = -1;
  for (const r of rooms) {
    if (r === startRoom) continue;
    const d = Math.hypot(r.cx - startRoom.cx, r.cz - startRoom.cz);
    if (d > maxDistFromStart) {
      maxDistFromStart = d;
      creatureRoom = r;
    }
  }

  const exitGates: ExitGateData[] = [
    {
      id: 'gate_a',
      label: 'Gate A',
      ...cellCenter(gate1Room.cx, gate1Room.cz),
      gx: gate1Room.cx,
      gz: gate1Room.cz,
      unlockProgress: 0,
      isOpen: false,
    },
    {
      id: 'gate_b',
      label: 'Gate B',
      ...cellCenter(gate2Room.cx, gate2Room.cz),
      gx: gate2Room.cx,
      gz: gate2Room.cz,
      unlockProgress: 0,
      isOpen: false,
    },
  ];
  grid[gate1Room.cz][gate1Room.cx] = 'exit';
  grid[gate2Room.cz][gate2Room.cx] = 'exit';

  const exitPosition = {
    x: exitGates[0].x,
    z: exitGates[0].z,
    gx: exitGates[0].gx,
    gz: exitGates[0].gz,
  };

  // Cluster the 4 survivor spawns neatly around the center of startRoom so teammates see each other immediately!
  const startCenter = cellCenter(startRoom.cx, startRoom.cz);
  const playerSpawns: { x: number; z: number }[] = [
    { x: startCenter.x, z: startCenter.z + 1.4 },
    { x: startCenter.x - 1.5, z: startCenter.z - 0.8 },
    { x: startCenter.x + 1.5, z: startCenter.z - 0.8 },
    { x: startCenter.x, z: startCenter.z - 1.6 },
  ];
  for (let dz = 0; dz < startRoom.h; dz++) {
    for (let dx = 0; dx < startRoom.w; dx++) {
      playerSpawns.push(cellCenter(startRoom.x + dx, startRoom.z + dz));
    }
  }
  const creatureSpawn = cellCenter(creatureRoom.cx, creatureRoom.cz);

  // Guarantee entrance/exit doors on rooms & corridors
  const doors: DoorData[] = [];
  const doorOccupied = new Set<string>();
  const tryPlaceDoor = (gx: number, gz: number) => {
    if (gx < 1 || gx >= GRID_WIDTH - 1 || gz < 1 || gz >= GRID_HEIGHT - 1) return;
    if (grid[gz][gx] !== 'floor') return;
    if (hasDividingRiver && gz >= 15 && gz <= 19) return;
    if (gx === startRoom.cx && gz === startRoom.cz) return;
    const nearKey = [
      `${gx},${gz}`,
      `${gx - 1},${gz}`,
      `${gx + 1},${gz}`,
      `${gx},${gz - 1}`,
      `${gx},${gz + 1}`,
    ].some((k) => doorOccupied.has(k));
    if (nearKey) return;

    const n = grid[gz - 1][gx] !== 'wall';
    const s = grid[gz + 1][gx] !== 'wall';
    const w = grid[gz][gx - 1] !== 'wall';
    const e = grid[gz][gx + 1] !== 'wall';
    const isNsPassage = n && s && !w && !e;
    const isEwPassage = w && e && !n && !s;
    if (!isNsPassage && !isEwPassage) return;

    doorOccupied.add(`${gx},${gz}`);
    doors.push({
      id: `door_${gx}_${gz}`,
      gx,
      gz,
      orientation: isNsPassage ? 'ns' : 'ew',
      isOpen: false,
    });
  };

  for (const r of rooms) {
    for (let x = r.x; x < r.x + r.w; x++) {
      tryPlaceDoor(x, r.z - 1);
      tryPlaceDoor(x, r.z + r.h);
    }
    for (let z = r.z; z < r.z + r.h; z++) {
      tryPlaceDoor(r.x - 1, z);
      tryPlaceDoor(r.x + r.w, z);
    }
  }

  // Place Hiding Spots (Lockers, Tables, Cabinets) neatly along room side walls
  const hidingSpots: HidingSpotData[] = [];
  const hidingTypes: ('locker' | 'table' | 'cabinet')[] = ['locker', 'table', 'cabinet'];
  rooms.forEach((r, idx) => {
    const placeOnWest = idx % 2 === 0;
    const gx = placeOnWest ? r.x : r.x + r.w - 1;
    const gz = r.cz;
    if (grid[gz][gx] === 'exit') return;
    const c = cellCenter(gx, gz);
    hidingSpots.push({
      id: `hide_${hidingSpots.length}`,
      type: hidingTypes[idx % hidingTypes.length],
      x: c.x + (placeOnWest ? -1.35 : 1.35),
      z: c.z,
      rotation: placeOnWest ? Math.PI / 2 : -Math.PI / 2,
      occupantId: null,
      isOpen: false,
    });
  });

  // Theme-specific room furniture
  const props: PropData[] = [];
  const themeRoomKinds: Record<LocationTheme, RoomKind[]> = {
    school: ['office', 'music', 'office', 'comfort', 'dining', 'office', 'living'],
    hospital: ['bedroom', 'bedroom', 'comfort', 'office', 'bedroom', 'living', 'comfort'],
    underground: ['office', 'attic', 'bedroom', 'office', 'attic', 'comfort', 'office'],
    amusement_park: ['attic', 'living', 'music', 'dining', 'attic', 'comfort', 'living'],
  };
  const roomKinds = themeRoomKinds[theme];

  rooms.forEach((r, idx) => {
    if (r === gate1Room || r === gate2Room) return;
    const rKind = roomKinds[idx % roomKinds.length];
    const center = cellCenter(r.cx, r.cz);
    const northWallZ = (r.z - GRID_HEIGHT / 2 + 0.25) * CELL_SIZE;
    const cornerX = (r.x - GRID_WIDTH / 2 + 0.3) * CELL_SIZE;

    if (theme === 'school' && rKind === 'office') {
      props.push({ id: `prop_${props.length}`, kind: 'desk', x: center.x - 0.9, z: northWallZ + 0.9, rotation: 0, w: 1.15, d: 0.65, h: 0.78 });
      props.push({ id: `prop_${props.length}`, kind: 'chair', x: center.x - 0.9, z: northWallZ + 1.55, rotation: 0, w: 0.48, d: 0.48, h: 0.85 });
      props.push({ id: `prop_${props.length}`, kind: 'shelf', x: cornerX, z: northWallZ + 0.2, rotation: 0, w: 1.2, d: 0.45, h: 1.9 });
    } else if (theme === 'hospital' && rKind === 'bedroom') {
      props.push({ id: `prop_${props.length}`, kind: 'gurney', x: center.x - 0.85, z: northWallZ + 0.85, rotation: 0, w: 1.05, d: 2.05, h: 0.82 });
      props.push({ id: `prop_${props.length}`, kind: 'gurney', x: center.x + 0.95, z: northWallZ + 0.85, rotation: 0, w: 1.05, d: 2.05, h: 0.82 });
    } else if (rKind === 'living') {
      props.push({ id: `prop_${props.length}`, kind: 'sofa', x: center.x, z: northWallZ + 0.35, rotation: 0, w: 2.1, d: 0.9, h: 0.85 });
      props.push({ id: `prop_${props.length}`, kind: 'plant', x: center.x + 1.35, z: northWallZ + 0.4, rotation: 0, w: 0.5, d: 0.5, h: 1.1 });
    } else if (rKind === 'bedroom') {
      props.push({ id: `prop_${props.length}`, kind: 'bed', x: center.x - 0.7, z: northWallZ + 0.75, rotation: 0, w: 1.2, d: 2.0, h: 0.75 });
      props.push({ id: `prop_${props.length}`, kind: 'chair', x: center.x + 1.0, z: northWallZ + 0.5, rotation: -0.4, w: 0.55, d: 0.55, h: 0.9 });
    } else if (rKind === 'dining') {
      props.push({ id: `prop_${props.length}`, kind: 'dining_table', x: center.x, z: northWallZ + 1.1, rotation: 0, w: 2.0, d: 1.0, h: 0.82 });
      props.push({ id: `prop_${props.length}`, kind: 'plant', x: cornerX, z: northWallZ + 0.25, rotation: 0, w: 0.5, d: 0.5, h: 1.1 });
    } else if (rKind === 'comfort') {
      props.push({ id: `prop_${props.length}`, kind: 'toilet', x: center.x - 0.8, z: northWallZ + 0.25, rotation: 0, w: 0.55, d: 0.7, h: 0.8 });
      props.push({ id: `prop_${props.length}`, kind: 'sink', x: center.x + 0.7, z: northWallZ + 0.2, rotation: 0, w: 0.8, d: 0.55, h: 0.9 });
    } else if (rKind === 'attic') {
      props.push({ id: `prop_${props.length}`, kind: 'crate', x: cornerX, z: northWallZ + 0.3, rotation: 0, w: 0.9, d: 0.9, h: 0.9 });
      props.push({ id: `prop_${props.length}`, kind: 'barrel', x: center.x + 1.1, z: northWallZ + 0.35, rotation: 0, w: 0.76, d: 0.76, h: 0.95 });
    } else if (rKind === 'music') {
      props.push({ id: `prop_${props.length}`, kind: 'piano', x: center.x, z: northWallZ + 0.2, rotation: 0, w: 1.75, d: 0.7, h: 1.15 });
      props.push({ id: `prop_${props.length}`, kind: 'bench', x: center.x, z: northWallZ + 1.1, rotation: 0, w: 0.95, d: 0.42, h: 0.5 });
    } else {
      props.push({ id: `prop_${props.length}`, kind: 'desk', x: center.x, z: northWallZ + 0.9, rotation: 0, w: 1.5, d: 0.85, h: 0.8 });
      props.push({ id: `prop_${props.length}`, kind: 'shelf', x: cornerX, z: northWallZ + 0.2, rotation: 0, w: 1.2, d: 0.45, h: 1.9 });
    }
  });

  // ---- 7 CURSED SHRINES (Ciphers: Survivors must cleanse 5 of 7 to power both Exit Gates!) ----
  const shrines: ShrineData[] = [];
  const shrineRooms = rooms.filter((r) => r !== gate1Room && r !== gate2Room);
  const orderedShrineRooms = [
    ...shrineRooms.filter((_, idx) => idx % 2 === 0),
    ...shrineRooms.filter((_, idx) => idx % 2 === 1),
  ];
  for (const r of orderedShrineRooms) {
    if (shrines.length >= 7) break;
    const c = cellCenter(r.cx, r.cz);
    if (shrines.some((s) => Math.hypot(s.x - c.x, s.z - c.z) < 6)) continue;
    shrines.push({
      id: `shrine_${shrines.length}`,
      x: c.x,
      z: c.z + 1.1,
      progress: 0,
      completed: false,
    });
  }

  // ---- 8 BLOOD CHAIRS (Rocket Chairs for chairing downed Survivors!) ----
  const chairs: ChairData[] = [];
  const orderedChairRooms = [
    ...shrineRooms.filter((_, idx) => idx % 2 === 1),
    ...shrineRooms.filter((_, idx) => idx % 2 === 0),
  ];
  for (const r of orderedChairRooms) {
    if (chairs.length >= 8) break;
    const southZ = (r.z + r.h - 1 - GRID_HEIGHT / 2 + 0.5) * CELL_SIZE;
    const c = cellCenter(r.cx, r.cz);
    if (chairs.some((ch) => Math.hypot(ch.x - c.x, ch.z - southZ) < 6)) continue;
    chairs.push({
      id: `chair_${chairs.length}`,
      x: c.x,
      z: southZ + 0.6,
      rotation: Math.PI,
      occupantId: null,
    });
  }

  // ---- 10 WOODEN PALLETS (Kiting obstacles in corridors & doorways to stun the Entity!) ----
  const pallets: PalletData[] = [];
  const corridorCells: { gx: number; gz: number; isNs: boolean }[] = [];
  for (let gz = 2; gz < GRID_HEIGHT - 2; gz++) {
    if (hasDividingRiver && gz >= 15 && gz <= 19) continue;
    for (let gx = 2; gx < GRID_WIDTH - 2; gx++) {
      if (grid[gz][gx] !== 'floor' || doorOccupied.has(`${gx},${gz}`)) continue;
      const n = grid[gz - 1][gx] !== 'wall';
      const s = grid[gz + 1][gx] !== 'wall';
      const w = grid[gz][gx - 1] !== 'wall';
      const e = grid[gz][gx + 1] !== 'wall';
      if ((n && s && !w && !e) || (w && e && !n && !s)) {
        corridorCells.push({ gx, gz, isNs: n && s });
      }
    }
  }
  for (let i = corridorCells.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [corridorCells[i], corridorCells[j]] = [corridorCells[j], corridorCells[i]];
  }
  for (const cc of corridorCells) {
    if (pallets.length >= 10) break;
    const pos = cellCenter(cc.gx, cc.gz);
    if (pallets.some((p) => Math.hypot(p.x - pos.x, p.z - pos.z) < 9)) continue;
    pallets.push({
      id: `pallet_${pallets.length}`,
      x: pos.x,
      z: pos.z,
      rotation: cc.isNs ? 0 : Math.PI / 2,
      state: 'upright',
    });
  }

  // ---- 3 MYSTERY HORROR CHESTS ----
  const chests: ChestData[] = [];
  for (let i = 0; i < rooms.length && chests.length < 3; i++) {
    const r = rooms[(i * 3 + 2) % rooms.length];
    const cx = r.x + 1;
    const cz = r.z + r.h - 2;
    if (grid[cz]?.[cx] === 'wall') continue;
    const pos = cellCenter(cx, cz);
    if (shrines.some((s) => Math.hypot(s.x - pos.x, s.z - pos.z) < 3.5)) continue;
    if (chairs.some((c) => Math.hypot(c.x - pos.x, c.z - pos.z) < 3.0)) continue;
    chests.push({
      id: `chest_${chests.length}`,
      x: pos.x,
      z: pos.z,
      rotation: Math.floor(rng() * 4) * (Math.PI / 2),
      opened: false,
      openProgress: 0,
    });
  }

  // ---- 1 SECRET ESCAPE HATCH (hidden lifeline for last survivor!) ----
  let hatchPos = cellCenter(Math.floor(GRID_WIDTH / 2), Math.floor(GRID_HEIGHT / 2));
  for (let i = 0; i < corridorCells.length; i++) {
    const cc = corridorCells[Math.floor((i * 7 + 5) % corridorCells.length)];
    const pos = cellCenter(cc.gx, cc.gz);
    if (shrines.some((s) => Math.hypot(s.x - pos.x, s.z - pos.z) < 4.5)) continue;
    if (chairs.some((c) => Math.hypot(c.x - pos.x, c.z - pos.z) < 4.0)) continue;
    hatchPos = pos;
    break;
  }
  const hatch: HatchData = {
    x: hatchPos.x,
    z: hatchPos.z,
    revealed: false,
    isOpen: false,
  };

  // ---- 10 FLOOR TRAPS ----
  const traps: TrapData[] = [];
  for (let i = 0; i < corridorCells.length && traps.length < 10; i++) {
    const cc = corridorCells[corridorCells.length - 1 - i];
    const pos = cellCenter(cc.gx, cc.gz);
    if (pallets.some((p) => Math.hypot(p.x - pos.x, p.z - pos.z) < 4)) continue;
    if (traps.some((t) => Math.hypot(t.x - pos.x, t.z - pos.z) < 8)) continue;
    traps.push({
      id: `trap_${traps.length}`,
      x: pos.x,
      z: pos.z,
      triggered: false,
    });
  }

  // Ceiling lights
  const lights: LightFixtureData[] = [];
  rooms.forEach((r, idx) => {
    const c = cellCenter(r.cx, r.cz);
    lights.push({
      id: `light_room_${idx}`,
      x: c.x,
      z: c.z,
      flickering: rng() < 0.72,
      broken: rng() < 0.3,
    });
  });

  return {
    seed,
    theme,
    gridWidth: GRID_WIDTH,
    gridHeight: GRID_HEIGHT,
    cellSize: CELL_SIZE,
    grid,
    surfaces,
    playerSpawns,
    creatureSpawn,
    exitPosition,
    exitGates,
    doors,
    hidingSpots,
    shrines,
    pallets,
    chairs,
    chests,
    hatch,
    traps,
    props,
    lights,
    shrinesRequired: SHRINES_REQUIRED,
  };
}

/**
 * Dedicated TRUE OUTDOOR Moonlit Amusement Park generator:
 * - ZERO interior walls & ZERO doors!
 * - Wide-open outdoor grass, midway paths, mud, and Moonlit River with 3 Footbridges
 * - North & South Exit Gates, 7 Shrines near iconic attractions, 8 Blood Chairs, 10 Kiting Pallets
 */
function generateAmusementParkMap(seed: number): GeneratedMap {
  const rng = createRng(seed);
  const grid: CellType[][] = Array.from({ length: GRID_HEIGHT }, (_, gz) =>
    Array.from({ length: GRID_WIDTH }, (_, gx) =>
      gx === 0 || gx === GRID_WIDTH - 1 || gz === 0 || gz === GRID_HEIGHT - 1 ? 'wall' : 'floor'
    )
  );

  const surfaces: SurfaceType[][] = Array.from({ length: GRID_HEIGHT }, () =>
    Array.from({ length: GRID_WIDTH }, () => 'grass')
  );

  // Paint River across gz = 16..18 with 3 walkable Wooden Footbridges at gx = 6..8, 16..18, 26..28
  const isBridgeCol = (gx: number) =>
    (gx >= 6 && gx <= 8) || (gx >= 16 && gx <= 18) || (gx >= 26 && gx <= 28);

  for (let gz = 1; gz < GRID_HEIGHT - 1; gz++) {
    for (let gx = 1; gx < GRID_WIDTH - 1; gx++) {
      if (gz >= 16 && gz <= 18) {
        if (isBridgeCol(gx)) {
          surfaces[gz][gx] = 'wood';
        } else {
          // Swimmable deep flowing river water alongside the 3 wooden footbridges!
          surfaces[gz][gx] = 'river';
        }
      } else {
        // Midway stone paths along central avenues, natural mud & shallow puddles on grass
        const onMidway = Math.abs(gx - 17) <= 1 || Math.abs(gz - 12) <= 1 || Math.abs(gz - 22) <= 1;
        if (onMidway) {
          surfaces[gz][gx] = 'concrete';
        } else {
          const n = rng();
          if (n < 0.14) surfaces[gz][gx] = 'mud';
          else if (n < 0.22) surfaces[gz][gx] = 'water';
          else surfaces[gz][gx] = 'grass';
        }
      }
    }
  }

  // Only small natural collision footprints for solid ride centers (Carousel center, Ferris legs, Booth backs)
  const solidSpots: [number, number][] = [
    [9, 10], // Carousel center column
    [25, 6], // Ferris wheel center
    [13, 12],
    [21, 12],
    [13, 21],
    [21, 21],
  ];
  for (const [gx, gz] of solidSpots) {
    grid[gz][gx] = 'wall';
  }

  const cellCenter = (gx: number, gz: number) => ({
    x: (gx - GRID_WIDTH / 2 + 0.5) * CELL_SIZE,
    z: (gz - GRID_HEIGHT / 2 + 0.5) * CELL_SIZE,
  });

  // North Exit Gate & South Exit Gate
  const northGatePos = cellCenter(17, 1);
  const southGatePos = cellCenter(17, GRID_HEIGHT - 2);
  grid[1][17] = 'exit';
  grid[GRID_HEIGHT - 2][17] = 'exit';

  const exitGates: ExitGateData[] = [
    {
      id: 'gate_a',
      label: 'North Gate',
      x: northGatePos.x,
      z: northGatePos.z,
      gx: 17,
      gz: 1,
      unlockProgress: 0,
      isOpen: false,
    },
    {
      id: 'gate_b',
      label: 'South Gate',
      x: southGatePos.x,
      z: southGatePos.z,
      gx: 17,
      gz: GRID_HEIGHT - 2,
      unlockProgress: 0,
      isOpen: false,
    },
  ];
  const exitPosition = { ...northGatePos, gx: 17, gz: 1 };

  // Cluster 4 Survivor Spawns at the FAR South Plaza (farthest location away from the Entity!)
  const sp = cellCenter(17, 30);
  const playerSpawns = [
    { x: sp.x, z: sp.z + 1.4 },
    { x: sp.x - 1.6, z: sp.z - 0.8 },
    { x: sp.x + 1.6, z: sp.z - 0.8 },
    { x: sp.x, z: sp.z - 1.6 },
  ];

  // Entity spawns at the FAR North-East Ferris Wheel / North Edge (~105m away across the River!)
  const creatureSpawn = cellCenter(25, 4);

  // 7 Cursed Shrines placed beside iconic park attractions!
  const shrineCoords: [number, number][] = [
    [9, 25], // Big Top Circus Tent
    [25, 25], // Haunted Funhouse
    [9, 13], // South of Carousel
    [25, 11], // Near Ferris Wheel & River Pier
    [5, 8], // Coaster Station 1
    [29, 21], // Coaster Station 4
    [17, 8], // North Midway Plaza
  ];
  const shrines: ShrineData[] = shrineCoords.map(([gx, gz], i) => ({
    id: `shrine_${i}`,
    ...cellCenter(gx, gz),
    progress: 0,
    completed: false,
  }));

  // 8 Blood Chairs (including Basement / Dungeon cluster & Midway chairs!)
  const chairCoords: [number, number][] = [
    [11, 26],
    [23, 26],
    [17, 21],
    [7, 12],
    [27, 12],
    [14, 7],
    [20, 7],
    [17, 14], // Dungeon Hatch Chair
  ];
  const chairs: ChairData[] = chairCoords.map(([gx, gz], i) => ({
    id: `chair_${i}`,
    ...cellCenter(gx, gz),
    rotation: Math.PI,
    occupantId: null,
  }));

  // 10 Outdoor Kiting Pallets along midway chokepoints & bridge approaches
  const palletCoords: [number, number, number][] = [
    [7, 15, 0],
    [17, 15, 0],
    [27, 15, 0],
    [7, 19, 0],
    [27, 19, 0],
    [12, 24, Math.PI / 2],
    [22, 24, Math.PI / 2],
    [12, 10, Math.PI / 2],
    [22, 10, Math.PI / 2],
    [17, 27, 0],
  ];
  const pallets: PalletData[] = palletCoords.map(([gx, gz, rot], i) => ({
    id: `pallet_${i}`,
    ...cellCenter(gx, gz),
    rotation: rot,
    state: 'upright',
  }));

  // Lockers & Supply Chests tucked beside stalls/tents
  const hidingSpots: HidingSpotData[] = [
    [6, 24, 'locker'],
    [28, 24, 'cabinet'],
    [6, 11, 'locker'],
    [28, 11, 'cabinet'],
    [14, 19, 'table'],
    [20, 14, 'table'],
  ].map(([gx, gz, type], i) => ({
    id: `hide_${i}`,
    type: type as 'locker' | 'table' | 'cabinet',
    ...cellCenter(gx as number, gz as number),
    rotation: 0,
    occupantId: null,
    isOpen: false,
  }));

  // 8 Outdoor Floor Traps hidden in grass/midway
  const trapCoords: [number, number][] = [
    [11, 22],
    [23, 22],
    [14, 15],
    [20, 19],
    [11, 8],
    [23, 8],
    [8, 27],
    [26, 27],
  ];
  const traps: TrapData[] = trapCoords.map(([gx, gz], i) => ({
    id: `trap_${i}`,
    ...cellCenter(gx, gz),
    triggered: false,
  }));

  // 3 Mystery Horror Chests near park midway stalls & attractions
  const chestCoords: [number, number][] = [
    [6, 22],
    [28, 22],
    [17, 11],
  ];
  const chests: ChestData[] = chestCoords.map(([gx, gz], i) => ({
    id: `chest_${i}`,
    ...cellCenter(gx, gz),
    rotation: i === 2 ? Math.PI : 0,
    opened: false,
    openProgress: 0,
  }));

  // 1 Secret Escape Hatch near the Dungeon / River Pier clearing
  const hatch: HatchData = {
    ...cellCenter(19, 14),
    revealed: false,
    isOpen: false,
  };

  return {
    seed,
    theme: 'amusement_park',
    gridWidth: GRID_WIDTH,
    gridHeight: GRID_HEIGHT,
    cellSize: CELL_SIZE,
    grid,
    surfaces,
    playerSpawns,
    creatureSpawn,
    exitPosition,
    exitGates,
    doors: [], // ZERO doors in true outdoor Amusement Park!
    hidingSpots,
    shrines,
    pallets,
    chairs,
    chests,
    hatch,
    traps,
    props: [], // Outdoor rides & booths rendered by AmusementParkBuilder!
    lights: [],
    shrinesRequired: SHRINES_REQUIRED,
  };
}

export function worldToGrid(x: number, z: number): { gx: number; gz: number } {
  return {
    gx: Math.floor(x / CELL_SIZE + GRID_WIDTH / 2),
    gz: Math.floor(z / CELL_SIZE + GRID_HEIGHT / 2),
  };
}

export function gridToWorld(gx: number, gz: number): { x: number; z: number } {
  return {
    x: (gx - GRID_WIDTH / 2 + 0.5) * CELL_SIZE,
    z: (gz - GRID_HEIGHT / 2 + 0.5) * CELL_SIZE,
  };
}

export function isWalkable(
  map: GeneratedMap,
  x: number,
  z: number,
  radius = 0.35,
  doors?: DoorData[]
): boolean {
  const offsets = [
    [0, 0],
    [radius, 0],
    [-radius, 0],
    [0, radius],
    [0, -radius],
  ];

  for (const [ox, oz] of offsets) {
    const { gx, gz } = worldToGrid(x + ox, z + oz);
    if (gx < 0 || gx >= map.gridWidth || gz < 0 || gz >= map.gridHeight) return false;
    if (map.grid[gz][gx] === 'wall') return false;

    if (doors) {
      const door = doors.find((d) => d.gx === gx && d.gz === gz);
      if (door && !door.isOpen) {
        const dc = gridToWorld(gx, gz);
        if (door.orientation === 'ns' && Math.abs(z + oz - dc.z) < 0.25) return false;
        if (door.orientation === 'ew' && Math.abs(x + ox - dc.x) < 0.25) return false;
      }
    }
  }
  return true;
}

export function hasLineOfSight(
  map: GeneratedMap,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  doors?: DoorData[]
): boolean {
  const dist = Math.hypot(x2 - x1, z2 - z1);
  const steps = Math.max(2, Math.ceil(dist / 0.8));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = x1 + (x2 - x1) * t;
    const z = z1 + (z2 - z1) * t;
    if (!isWalkable(map, x, z, 0.08, doors)) return false;
  }
  return true;
}

/** Returns true when world position (x, z) is inside deep swimmable flowing river water */
export function isSwimmingAt(map: GeneratedMap, x: number, z: number): boolean {
  const { gx, gz } = worldToGrid(x, z);
  if (gx < 0 || gx >= map.gridWidth || gz < 0 || gz >= map.gridHeight) return false;
  return map.surfaces[gz]?.[gx] === 'river';
}
