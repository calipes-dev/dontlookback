/**
 * Off-Main-Thread Procedural Surface & Normal Map Painter Worker
 * (Inspired by Undercroak's js/client/painter.js!)
 *
 * Paints tileable 256x256 / 512x512 RGBA albedo + tangent-space normal maps
 * completely off the main thread and transfers ArrayBuffers with zero-copy Transferables!
 */

type Theme = 'hospital' | 'school' | 'underground' | 'amusement_park';
type SurfaceKind = 'floor' | 'wall' | 'ceiling';

interface PaintRequest {
  id: number;
  theme: Theme;
  size: number;
  withNormals: boolean;
}

// Fast deterministic integer hash -> [0, 1)
function hash2(x: number, y: number, seed: number): number {
  let n = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function tileNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const x0 = ((xi % period) + period) % period;
  const y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(u: number, v: number, freq: number, seed: number): number {
  let sum = 0;
  let amp = 0.52;
  let f = freq;
  for (let o = 0; o < 3; o++) {
    sum += tileNoise(u * f, v * f, f, seed + o * 31) * amp;
    f *= 2;
    amp *= 0.48;
  }
  return sum;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function paintLayer(
  theme: Theme,
  kind: SurfaceKind,
  size: number,
  withNormals: boolean
): { color: Uint8ClampedArray; normal: Uint8ClampedArray | null } {
  const color = new Uint8ClampedArray(size * size * 4);
  const height = withNormals ? new Float32Array(size * size) : null;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const n1 = fbm(u, v, 8, theme.length * 17 + kind.length * 7);
      const grime = fbm(u, v, 4, 193);
      let r = 64;
      let g = 64;
      let b = 64;
      let h = n1 * 0.4;

      if (theme === 'hospital') {
        if (kind === 'floor') {
          const tx = (u * 4) % 1;
          const ty = (v * 4) % 1;
          const grout = tx < 0.035 || ty < 0.035;
          const checker = (Math.floor(u * 4) + Math.floor(v * 4)) % 2 === 0;
          const base = checker ? 86 : 72;
          r = base - grime * 24 + (n1 - 0.5) * 14;
          g = base + 10 - grime * 22 + (n1 - 0.5) * 14;
          b = base + 8 - grime * 18 + (n1 - 0.5) * 14;
          if (grout) {
            r *= 0.45;
            g *= 0.48;
            b *= 0.48;
            h = 0.05;
          } else {
            h = 0.6 + n1 * 0.18;
          }
        } else if (kind === 'wall') {
          const dado = v < 0.44;
          const seam = (u * 6) % 1 < 0.025 || (dado && (v * 8) % 1 < 0.025);
          r = (dado ? 62 : 94) - grime * 26 + (n1 - 0.5) * 16;
          g = (dado ? 80 : 104) - grime * 24 + (n1 - 0.5) * 16;
          b = (dado ? 78 : 98) - grime * 22 + (n1 - 0.5) * 16;
          if (seam) {
            r *= 0.58;
            g *= 0.6;
            b *= 0.6;
            h = 0.12;
          } else {
            h = 0.55 + n1 * 0.28;
          }
        } else {
          const panel = (u * 4) % 1 < 0.03 || (v * 4) % 1 < 0.03;
          r = 68 - grime * 20;
          g = 74 - grime * 18;
          b = 72 - grime * 18;
          if (panel) {
            r *= 0.55;
            g *= 0.55;
            b *= 0.55;
          }
        }
      } else if (theme === 'school') {
        if (kind === 'floor') {
          // Aged wooden floorboards with plank seams & wood grain
          const plank = Math.floor(v * 8);
          const py = (v * 8) % 1;
          const px = (u * 2 + (plank % 2) * 0.5) % 1;
          const seam = py < 0.045 || px < 0.015;
          const grain = fbm(u * 0.5, v * 4, 8, 77 + plank * 3);
          const shade = 0.88 + hash2(plank, 1, 9) * 0.22;
          r = (92 * shade + (grain - 0.5) * 28 - grime * 24);
          g = (66 * shade + (grain - 0.5) * 20 - grime * 20);
          b = (44 * shade + (grain - 0.5) * 14 - grime * 14);
          if (seam) {
            r *= 0.35;
            g *= 0.35;
            b *= 0.35;
            h = 0.04;
          } else {
            h = 0.55 + grain * 0.3;
          }
        } else if (kind === 'wall') {
          // Peeling aged brick/plaster corridor wall
          const row = Math.floor(v * 10);
          const bx = (u * 5 + (row % 2) * 0.5) % 1;
          const by = (v * 10) % 1;
          const mortar = bx < 0.04 || by < 0.07;
          r = 96 - grime * 28 + (n1 - 0.5) * 22;
          g = 80 - grime * 24 + (n1 - 0.5) * 18;
          b = 64 - grime * 20 + (n1 - 0.5) * 16;
          if (mortar) {
            r *= 0.55;
            g *= 0.56;
            b *= 0.58;
            h = 0.14;
          } else {
            h = 0.65 + n1 * 0.25;
          }
        } else {
          r = 66 - grime * 18 + (n1 - 0.5) * 12;
          g = 58 - grime * 16 + (n1 - 0.5) * 12;
          b = 50 - grime * 14 + (n1 - 0.5) * 10;
        }
      } else if (theme === 'underground') {
        // Damp concrete tunnels & rusty riveted iron panels
        const seam = (u * 4) % 1 < 0.03 || (v * 4) % 1 < 0.03;
        const rust = grime > 0.62 ? (grime - 0.62) * 2.2 : 0;
        r = (kind === 'floor' ? 58 : 66) + (n1 - 0.5) * 24 + rust * 48;
        g = (kind === 'floor' ? 62 : 70) + (n1 - 0.5) * 24 + rust * 14;
        b = (kind === 'floor' ? 72 : 78) + (n1 - 0.5) * 24 - rust * 14;
        if (seam) {
          r *= 0.45;
          g *= 0.45;
          b *= 0.48;
          h = 0.08;
        } else {
          h = 0.5 + n1 * 0.42;
        }
      } else {
        // Moonlit Outdoor Amusement Park grass & mossy soil ground
        const blades = fbm(u, v, 16, 401);
        const dirtPatch = grime > 0.58 ? (grime - 0.58) * 2.0 : 0;
        r = 34 + blades * 20 + dirtPatch * 38;
        g = 58 + blades * 32 - dirtPatch * 12;
        b = 34 + blades * 16 - dirtPatch * 8;
        h = 0.45 + blades * 0.45;
      }

      const o = idx * 4;
      color[o] = clampByte(r);
      color[o + 1] = clampByte(g);
      color[o + 2] = clampByte(b);
      color[o + 3] = 255;
      if (height) height[idx] = h;
    }
  }

  let normal: Uint8ClampedArray | null = null;
  if (height) {
    normal = new Uint8ClampedArray(size * size * 4);
    const strength = 2.6;
    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
        const dy = (height[yp * size + x] - height[ym * size + x]) * strength;
        const inv = 1 / Math.hypot(-dx, -dy, 1);
        const o = (y * size + x) * 4;
        normal[o] = clampByte((-dx * inv * 0.5 + 0.5) * 255);
        normal[o + 1] = clampByte((-dy * inv * 0.5 + 0.5) * 255);
        normal[o + 2] = clampByte((inv * 0.5 + 0.5) * 255);
        normal[o + 3] = 255;
      }
    }
  }

  return { color, normal };
}

self.onmessage = (ev: MessageEvent<PaintRequest>) => {
  const { id, theme, size, withNormals } = ev.data;
  const floor = paintLayer(theme, 'floor', size, withNormals);
  const wall = paintLayer(theme, 'wall', size, withNormals);
  const ceiling = paintLayer(theme, 'ceiling', size, false);

  const transfers: Transferable[] = [
    floor.color.buffer,
    wall.color.buffer,
    ceiling.color.buffer,
  ];
  if (floor.normal) transfers.push(floor.normal.buffer);
  if (wall.normal) transfers.push(wall.normal.buffer);

  (self as unknown as Worker).postMessage(
    {
      id,
      size,
      floorColor: floor.color.buffer,
      floorNormal: floor.normal?.buffer ?? null,
      wallColor: wall.color.buffer,
      wallNormal: wall.normal?.buffer ?? null,
      ceilingColor: ceiling.color.buffer,
    },
    transfers
  );
};
