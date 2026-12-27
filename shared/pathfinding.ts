import { GeneratedMap, PalletData } from './types.js';
import { gridToWorld, worldToGrid } from './mapGenerator.js';

export interface GridPoint {
  x: number;
  z: number;
  gx: number;
  gz: number;
}

const DIRS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/**
 * Fast A* grid pathfinder over the 35x35 map grid.
 * Used by BOTH the AI Entity and AI Teammate Bots so characters navigate
 * rooms, doorways, and corridors cleanly without getting stuck on walls.
 */
export function findGridPath(
  map: GeneratedMap,
  startX: number,
  startZ: number,
  goalX: number,
  goalZ: number,
  droppedPallets: PalletData[] = [],
  avoidDroppedPallets = false,
  maxExpanded = 900
): GridPoint[] {
  const start = worldToGrid(startX, startZ);
  const goal = worldToGrid(goalX, goalZ);
  const w = map.gridWidth;
  const h = map.gridHeight;

  const clamp = (v: number, hi: number) => Math.max(0, Math.min(hi - 1, v));
  const sgx = clamp(start.gx, w);
  const sgz = clamp(start.gz, h);
  const ggx = clamp(goal.gx, w);
  const ggz = clamp(goal.gz, h);

  if (sgx === ggx && sgz === ggz) {
    return [{ x: goalX, z: goalZ, gx: ggx, gz: ggz }];
  }

  // Optional pallet cell lookup
  const palletCells = new Set<number>();
  if (avoidDroppedPallets && droppedPallets.length > 0) {
    for (const pl of droppedPallets) {
      if (pl.state === 'dropped') {
        const pg = worldToGrid(pl.x, pl.z);
        palletCells.add(pg.gz * w + pg.gx);
      }
    }
  }

  const total = w * h;
  const gScore = new Float32Array(total);
  const fScore = new Float32Array(total);
  const cameFrom = new Int32Array(total);
  const closed = new Uint8Array(total);
  const inOpen = new Uint8Array(total);

  gScore.fill(1e9);
  fScore.fill(1e9);
  cameFrom.fill(-1);

  const startIdx = sgz * w + sgx;
  const goalIdx = ggz * w + ggx;
  gScore[startIdx] = 0;
  fScore[startIdx] = Math.abs(ggx - sgx) + Math.abs(ggz - sgz);

  const openList: number[] = [startIdx];
  inOpen[startIdx] = 1;

  let bestClosestIdx = startIdx;
  let bestClosestDist = Math.abs(ggx - sgx) + Math.abs(ggz - sgz);
  let expanded = 0;

  while (openList.length > 0 && expanded < maxExpanded) {
    // Pick lowest fScore in openList
    let bestPos = 0;
    let bestF = fScore[openList[0]];
    for (let i = 1; i < openList.length; i++) {
      const f = fScore[openList[i]];
      if (f < bestF) {
        bestF = f;
        bestPos = i;
      }
    }

    const current = openList[bestPos];
    openList[bestPos] = openList[openList.length - 1];
    openList.pop();
    inOpen[current] = 0;

    if (current === goalIdx) {
      bestClosestIdx = current;
      break;
    }

    closed[current] = 1;
    expanded++;

    const cx = current % w;
    const cz = (current - cx) / w;

    const hDist = Math.abs(ggx - cx) + Math.abs(ggz - cz);
    if (hDist < bestClosestDist) {
      bestClosestDist = hDist;
      bestClosestIdx = current;
    }

    for (const [dx, dz] of DIRS) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nx >= w || nz < 0 || nz >= h) continue;
      if (map.grid[nz][nx] === 'wall') continue;

      const nIdx = nz * w + nx;
      if (closed[nIdx]) continue;

      const stepCost = palletCells.has(nIdx) ? 6.0 : 1.0;
      const tentativeG = gScore[current] + stepCost;
      if (tentativeG < gScore[nIdx]) {
        cameFrom[nIdx] = current;
        gScore[nIdx] = tentativeG;
        fScore[nIdx] = tentativeG + Math.abs(ggx - nx) + Math.abs(ggz - nz);
        if (!inOpen[nIdx]) {
          openList.push(nIdx);
          inOpen[nIdx] = 1;
        }
      }
    }
  }

  // Reconstruct path from bestClosestIdx
  const rev: GridPoint[] = [];
  let cur = bestClosestIdx;
  while (cur !== -1 && cur !== startIdx) {
    const gx = cur % w;
    const gz = (cur - gx) / w;
    const wc = gridToWorld(gx, gz);
    rev.push({ x: wc.x, z: wc.z, gx, gz });
    cur = cameFrom[cur];
  }
  rev.reverse();

  // Snap final point smoothly to exact goal if we reached goal cell
  if (bestClosestIdx === goalIdx && rev.length > 0) {
    rev[rev.length - 1] = { x: goalX, z: goalZ, gx: ggx, gz: ggz };
  }
  return rev;
}
