import * as THREE from 'three';

export type SdfFn = (x: number, y: number, z: number) => number;

// ==================== FAST ZERO-ALLOCATION SDF PRIMITIVES ====================

/** Polynomial smooth minimum (organic flesh/bone union blend) */
export function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Polynomial smooth maximum (smooth carving / subtraction via smax(a, -b, k)) */
export function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

export function sdSphere(
  px: number,
  py: number,
  pz: number,
  cx: number,
  cy: number,
  cz: number,
  r: number
): number {
  const dx = px - cx;
  const dy = py - cy;
  const dz = pz - cz;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
}

export function sdEllipsoid(
  px: number,
  py: number,
  pz: number,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number
): number {
  const dx = px - cx;
  const dy = py - cy;
  const dz = pz - cz;
  const k0x = dx / rx;
  const k0y = dy / ry;
  const k0z = dz / rz;
  const k0 = Math.sqrt(k0x * k0x + k0y * k0y + k0z * k0z);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1x = dx / (rx * rx);
  const k1y = dy / (ry * ry);
  const k1z = dz / (rz * rz);
  const k1 = Math.sqrt(k1x * k1x + k1y * k1y + k1z * k1z);
  return (k0 * (k0 - 1.0)) / k1;
}

/** Organic tapered capsule between A and B with radius rA -> rB */
export function sdTaperCapsule(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  rA: number,
  rB: number
): number {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const denom = bax * bax + bay * bay + baz * baz;
  const h = denom > 1e-8 ? Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / denom)) : 0;
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - (rA + (rB - rA) * h);
}

// ==================== FAST SURFACE NETS POLYGONIZER ====================
// Inspired by Undercroak's sculpt.js: 4x4x4 coarse block skipping + smooth analytical gradient normals!

const EDGE_TABLE: [number, number][] = [
  [0, 1], [1, 3], [3, 2], [2, 0],
  [4, 5], [5, 7], [7, 6], [6, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

const CORNER_OFF: [number, number, number][] = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
  [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
];

export type UvMode = 'spherical_front_z' | 'cylindrical' | 'planar_front_z';

export interface PolygonizeOptions {
  min: [number, number, number];
  max: [number, number, number];
  step: number;
  uvMode?: UvMode;
  /** Optional custom UV mapper for exact face texture alignment */
  uvMapper?: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => [number, number];
}

/**
 * Converts a 3D Signed Distance Field into a smooth organic THREE.BufferGeometry
 * using Surface Nets with 4x4x4 coarse empty-space skipping and exact gradient normals.
 */
export function polygonizeSdf(sdf: SdfFn, opts: PolygonizeOptions): THREE.BufferGeometry {
  const { min, max, step: h, uvMode = 'cylindrical', uvMapper } = opts;
  const nx = Math.max(2, Math.ceil((max[0] - min[0]) / h));
  const ny = Math.max(2, Math.ceil((max[1] - min[1]) / h));
  const nz = Math.max(2, Math.ceil((max[2] - min[2]) / h));

  const gx = nx + 1;
  const gy = ny + 1;
  const gz = nz + 1;
  const totalGrid = gx * gy * gz;
  const field = new Float32Array(totalGrid);
  field.fill(999);

  const gIdx = (i: number, j: number, k: number) => (k * gy + j) * gx + i;

  // 4x4x4 coarse block skipping (skips empty/deep-interior space in O(1))
  const blockHalfDiag = 2.0 * h * 1.7320508 + h * 1.15;
  for (let bk = 0; bk < gz; bk += 4) {
    const kEnd = Math.min(gz, bk + 5);
    const cz = min[2] + (bk + 2) * h;
    for (let bj = 0; bj < gy; bj += 4) {
      const jEnd = Math.min(gy, bj + 5);
      const cy = min[1] + (bj + 2) * h;
      for (let bi = 0; bi < gx; bi += 4) {
        const iEnd = Math.min(gx, bi + 5);
        const cx = min[0] + (bi + 2) * h;
        const cd = sdf(cx, cy, cz);
        if (Math.abs(cd) > blockHalfDiag) {
          const fillVal = cd > 0 ? 999 : -999;
          for (let k = bk; k < kEnd; k++) {
            for (let j = bj; j < jEnd; j++) {
              const row = (k * gy + j) * gx;
              for (let i = bi; i < iEnd; i++) {
                if (field[row + i] === 999) field[row + i] = fillVal;
              }
            }
          }
          continue;
        }
        for (let k = bk; k < kEnd; k++) {
          const z = min[2] + k * h;
          for (let j = bj; j < jEnd; j++) {
            const y = min[1] + j * h;
            const row = (k * gy + j) * gx;
            for (let i = bi; i < iEnd; i++) {
              field[row + i] = sdf(min[0] + i * h, y, z);
            }
          }
        }
      }
    }
  }

  // Pass 1: Place one smooth Surface Nets vertex in every sign-changing voxel cell
  const cellVert = new Int32Array(nx * ny * nz);
  cellVert.fill(-1);
  const cIdx = (i: number, j: number, k: number) => (k * ny + j) * nx + i;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const vals = new Float32Array(8);
  const eps = h * 0.45;
  const centerX = (min[0] + max[0]) * 0.5;
  const centerY = (min[1] + max[1]) * 0.5;
  const centerZ = (min[2] + max[2]) * 0.5;
  const spanY = Math.max(1e-4, max[1] - min[1]);

  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const co = CORNER_OFF[c];
          const v = field[gIdx(i + co[0], j + co[1], k + co[2])];
          vals[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;

        let sx = 0;
        let sy = 0;
        let sz = 0;
        let count = 0;
        for (let e = 0; e < 12; e++) {
          const [a, b] = EDGE_TABLE[e];
          const va = vals[a];
          const vb = vals[b];
          if ((va < 0) === (vb < 0)) continue;
          const t = va / (va - vb);
          const ca = CORNER_OFF[a];
          const cb = CORNER_OFF[b];
          sx += ca[0] + (cb[0] - ca[0]) * t;
          sy += ca[1] + (cb[1] - ca[1]) * t;
          sz += ca[2] + (cb[2] - ca[2]) * t;
          count++;
        }
        if (count === 0) continue;

        const inv = 1 / count;
        const vx = min[0] + (i + sx * inv) * h;
        const vy = min[1] + (j + sy * inv) * h;
        const vz = min[2] + (k + sz * inv) * h;

        // Exact smooth SDF gradient normal
        const gnx = sdf(vx + eps, vy, vz) - sdf(vx - eps, vy, vz);
        const gny = sdf(vx, vy + eps, vz) - sdf(vx, vy - eps, vz);
        const gnz = sdf(vx, vy, vz + eps) - sdf(vx, vy, vz - eps);
        const glen = Math.hypot(gnx, gny, gnz) || 1;
        const nrmX = gnx / glen;
        const nrmY = gny / glen;
        const nrmZ = gnz / glen;

        cellVert[cIdx(i, j, k)] = positions.length / 3;
        positions.push(vx, vy, vz);
        normals.push(nrmX, nrmY, nrmZ);

        if (uvMapper) {
          const [u, v] = uvMapper(vx, vy, vz, nrmX, nrmY, nrmZ);
          uvs.push(u, v);
        } else if (uvMode === 'spherical_front_z') {
          const dx = vx - centerX;
          const dy = vy - centerY;
          const dz = vz - centerZ;
          const r = Math.hypot(dx, dy, dz) || 1;
          const theta = Math.atan2(dx, dz); // 0 directly at +Z front
          const u = 0.5 + theta / (Math.PI * 2);
          const v = 0.5 + Math.asin(Math.max(-1, Math.min(1, dy / r))) / Math.PI;
          uvs.push(u, v);
        } else if (uvMode === 'planar_front_z') {
          const u = (vx - min[0]) / Math.max(1e-4, max[0] - min[0]);
          const v = (vy - min[1]) / spanY;
          uvs.push(u, v);
        } else {
          const u = 0.5 + Math.atan2(vx - centerX, vz - centerZ) / (Math.PI * 2);
          const v = (vy - min[1]) / spanY;
          uvs.push(u, v);
        }
      }
    }
  }

  // Pass 2: Emit quads across every interior sign-changing grid edge
  const indices: number[] = [];
  const pushQuad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) {
      indices.push(a, c, b, a, d, c);
    } else {
      indices.push(a, b, c, a, c, d);
    }
  };

  for (let k = 1; k < nz; k++) {
    for (let j = 1; j < ny; j++) {
      for (let i = 1; i < nx; i++) {
        const v0 = field[gIdx(i, j, k)] < 0;

        // X-edge: (i, j, k) -> (i+1, j, k) shared by 4 cells around (j-1..j, k-1..k)
        if (i < nx) {
          const vx = field[gIdx(i + 1, j, k)] < 0;
          if (v0 !== vx) {
            pushQuad(
              cellVert[cIdx(i, j - 1, k - 1)],
              cellVert[cIdx(i, j, k - 1)],
              cellVert[cIdx(i, j, k)],
              cellVert[cIdx(i, j - 1, k)],
              !v0
            );
          }
        }

        // Y-edge: (i, j, k) -> (i, j+1, k)
        if (j < ny) {
          const vy = field[gIdx(i, j + 1, k)] < 0;
          if (v0 !== vy) {
            pushQuad(
              cellVert[cIdx(i - 1, j, k - 1)],
              cellVert[cIdx(i - 1, j, k)],
              cellVert[cIdx(i, j, k)],
              cellVert[cIdx(i, j, k - 1)],
              !v0
            );
          }
        }

        // Z-edge: (i, j, k) -> (i, j, k+1)
        if (k < nz) {
          const vz = field[gIdx(i, j, k + 1)] < 0;
          if (v0 !== vz) {
            pushQuad(
              cellVert[cIdx(i - 1, j - 1, k)],
              cellVert[cIdx(i, j - 1, k)],
              cellVert[cIdx(i, j, k)],
              cellVert[cIdx(i - 1, j, k)],
              !v0
            );
          }
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

// ==================== CACHED ORGANIC SCULPTED CHARACTER GEOMETRIES ====================

const sdfGeoCache = new Map<string, THREE.BufferGeometry>();

export function getCachedSdfGeometry(
  key: string,
  builder: () => THREE.BufferGeometry
): THREE.BufferGeometry {
  let g = sdfGeoCache.get(key);
  if (!g) {
    g = builder();
    g.userData.cachedGeo = true;
    sdfGeoCache.set(key, g);
  }
  return g;
}

/**
 * Smooth SDF-sculpted Survivor Head (organic jawline, chin, cheekbones, nose bridge & brow —
 * zero blocky/ball primitives! Matches createSurvivorFaceTexture UV mapping facing -Z).
 */
export function getSculptedSurvivorHeadGeo(isMobile: boolean): THREE.BufferGeometry {
  const key = isMobile ? 'surv_head_lo' : 'surv_head_hi';
  return getCachedSdfGeometry(key, () => {
    const sdf: SdfFn = (x, y, z) => {
      // Main cranium
      let d = sdEllipsoid(x, y, z, 0, 0.025, 0.008, 0.162, 0.172, 0.172);
      // Tapered jawline & rounded chin (facing -Z)
      const jaw = sdEllipsoid(x, y, z, 0, -0.075, -0.028, 0.118, 0.112, 0.132);
      d = smin(d, jaw, 0.065);
      // Soft cheekbones
      const cheekL = sdSphere(x, y, z, -0.078, -0.025, -0.105, 0.056);
      const cheekR = sdSphere(x, y, z, 0.078, -0.025, -0.105, 0.056);
      d = smin(d, cheekL, 0.045);
      d = smin(d, cheekR, 0.045);
      // Subtle sculpted nose bridge & tip
      const nose = sdTaperCapsule(x, y, z, 0, 0.015, -0.148, 0, -0.036, -0.176, 0.018, 0.022);
      d = smin(d, nose, 0.024);
      // Subtle brow ridge
      const brow = sdTaperCapsule(x, y, z, -0.075, 0.055, -0.135, 0.075, 0.055, -0.135, 0.022, 0.022);
      d = smin(d, brow, 0.028);
      // Soft sculpted ears
      const earL = sdEllipsoid(x, y, z, -0.158, -0.008, 0.006, 0.026, 0.046, 0.03);
      const earR = sdEllipsoid(x, y, z, 0.158, -0.008, 0.006, 0.026, 0.046, 0.03);
      d = smin(d, earL, 0.018);
      d = smin(d, earR, 0.018);
      return d;
    };

    return polygonizeSdf(sdf, {
      min: [-0.21, -0.22, -0.22],
      max: [0.21, 0.23, 0.21],
      step: isMobile ? 0.028 : 0.021,
      // Exact UV wrap matching createSurvivorFaceTexture (center of face at u=0.5 along -Z!)
      uvMapper: (x, y, z) => {
        const len = Math.hypot(x, y, z) || 1;
        // Face center is -Z: atan2(-x, -z) = 0 straight ahead (-Z), + right (-x), - left (+x)
        const phi = Math.atan2(-x, -z);
        const u = 0.5 + phi / (Math.PI * 2);
        const v = 0.5 + Math.asin(Math.max(-1, Math.min(1, y / len))) / Math.PI;
        return [u, v];
      },
    });
  });
}

/**
 * Smooth SDF-sculpted Survivor Coat Torso (tailored shoulders, chest taper, cinched waist & coat flare).
 */
export function getSculptedSurvivorTorsoGeo(isMobile: boolean): THREE.BufferGeometry {
  const key = isMobile ? 'surv_torso_lo' : 'surv_torso_hi';
  return getCachedSdfGeometry(key, () => {
    const sdf: SdfFn = (x, y, z) => {
      // Upper chest & shoulder line
      let d = sdEllipsoid(x, y, z, 0, 0.37, 0, 0.21, 0.17, 0.145);
      // Sculpted shoulder deltoid caps
      const shL = sdSphere(x, y, z, -0.175, 0.43, 0, 0.095);
      const shR = sdSphere(x, y, z, 0.175, 0.43, 0, 0.095);
      d = smin(d, shL, 0.055);
      d = smin(d, shR, 0.055);
      // Cinched waist core
      const waist = sdTaperCapsule(x, y, z, 0, 0.16, 0, 0, 0.42, 0, 0.148, 0.165);
      d = smin(d, waist, 0.05);
      // Tailored coat skirt flare down past hips
      const skirt = sdEllipsoid(x, y, z, 0, 0.05, 0.008, 0.195, 0.21, 0.165);
      d = smin(d, skirt, 0.06);
      // Flatten coat bottom cleanly at y = -0.11
      d = smax(d, -0.11 - y, 0.02);
      return d;
    };

    return polygonizeSdf(sdf, {
      min: [-0.3, -0.15, -0.22],
      max: [0.3, 0.58, 0.22],
      step: isMobile ? 0.042 : 0.032,
      uvMode: 'cylindrical',
    });
  });
}

/**
 * Terrifying SDF-sculpted Old-Woman Entity Head (facing +Z):
 * Single seamless organic mesh incorporating uncanny-valley horror asymmetry:
 * deeper asymmetric sunken eye orbits, razor-sharp gaunt zygomatic cheekbones,
 * hollowed starved temples, jagged overhanging brow ridge, crooked hooked nose,
 * and a wide deeply-carved gaping mouth cavity with torn cheek scar furrows!
 */
export function getSculptedEntityHeadGeo(isMobile: boolean): THREE.BufferGeometry {
  const key = isMobile ? 'entity_head_v2_lo' : 'entity_head_v2_hi';
  return getCachedSdfGeometry(key, () => {
    const sdf: SdfFn = (x, y, z) => {
      // Elongated gaunt corpse cranium (slightly narrower & taller for eerie uncanny proportions)
      let d = sdEllipsoid(x, y, z, 0, 0.048, -0.012, 0.188, 0.252, 0.214);
      // Gaunt narrow lower maxilla & twisted protruding witch chin
      const lower = sdEllipsoid(x, y, z, 0.004, -0.115, 0.048, 0.122, 0.142, 0.158);
      d = smin(d, lower, 0.052);
      const chinTip = sdSphere(x, y, z, 0.006, -0.218, 0.145, 0.048);
      d = smin(d, chinTip, 0.042);

      // Sharp protruding gaunt bony cheekbones (slight uncanny asymmetry!)
      const cheekL = sdEllipsoid(x, y, z, -0.116, -0.014, 0.142, 0.064, 0.036, 0.062);
      const cheekR = sdEllipsoid(x, y, z, 0.112, -0.024, 0.140, 0.062, 0.038, 0.060);
      d = smin(d, cheekL, 0.028);
      d = smin(d, cheekR, 0.028);

      // Heavy jagged overhanging brow ridge (left brow arched higher in manic dread!)
      const browL = sdTaperCapsule(x, y, z, -0.132, 0.102, 0.158, -0.016, 0.074, 0.198, 0.026, 0.032);
      const browR = sdTaperCapsule(x, y, z, 0.130, 0.088, 0.158, 0.018, 0.068, 0.196, 0.027, 0.031);
      d = smin(d, browL, 0.022);
      d = smin(d, browR, 0.022);

      // Crooked bony witch-like hooked nose sculpted right out of the skull
      const noseBridge = sdTaperCapsule(x, y, z, 0, 0.056, 0.196, 0.011, -0.034, 0.264, 0.020, 0.027);
      const noseHook = sdTaperCapsule(x, y, z, 0.011, -0.034, 0.264, 0.005, -0.066, 0.238, 0.023, 0.015);
      d = smin(d, noseBridge, 0.019);
      d = smin(d, noseHook, 0.016);

      // CARVE DEEP ASYMMETRIC SUNKEN EYE ORBITS into the skull (deeper hollow sockets!)
      const orbitL = sdEllipsoid(x, y, z, -0.074, 0.038, 0.198, 0.058, 0.047, 0.082);
      const orbitR = sdEllipsoid(x, y, z, 0.071, 0.029, 0.198, 0.055, 0.042, 0.080);
      d = smax(d, -orbitL, 0.020);
      d = smax(d, -orbitR, 0.020);

      // CARVE STARVED HOLLOW TEMPLES & SUNKEN CHEEK CAVITIES!
      const hollowL = sdEllipsoid(x, y, z, -0.146, -0.098, 0.118, 0.060, 0.080, 0.072);
      const hollowR = sdEllipsoid(x, y, z, 0.146, -0.098, 0.118, 0.060, 0.080, 0.072);
      const templeL = sdEllipsoid(x, y, z, -0.168, 0.085, 0.075, 0.042, 0.062, 0.058);
      const templeR = sdEllipsoid(x, y, z, 0.168, 0.085, 0.075, 0.042, 0.062, 0.058);
      d = smax(d, -hollowL, 0.028);
      d = smax(d, -hollowR, 0.028);
      d = smax(d, -templeL, 0.025);
      d = smax(d, -templeR, 0.025);

      // CARVE WIDE UNHINGED GAPING MOUTH CAVITY + TORN CHEEK RICTUS SLITS!
      const mouth = sdEllipsoid(x, y, z, 0.003, -0.134, 0.178, 0.102, 0.056, 0.085);
      const tearSlitL = sdTaperCapsule(x, y, z, -0.072, -0.125, 0.168, -0.132, -0.072, 0.132, 0.014, 0.008);
      const tearSlitR = sdTaperCapsule(x, y, z, 0.076, -0.128, 0.168, 0.136, -0.078, 0.132, 0.014, 0.008);
      d = smax(d, -mouth, 0.016);
      d = smax(d, -tearSlitL, 0.012);
      d = smax(d, -tearSlitR, 0.012);

      return d;
    };

    return polygonizeSdf(sdf, {
      min: [-0.24, -0.30, -0.25],
      max: [0.24, 0.32, 0.30],
      step: isMobile ? 0.028 : 0.020,
      // Front-projected spherical UV matching createMonsterFaceTexture (512x512, eyes at y=218, mouth at y=380)!
      uvMapper: (x, y, z) => {
        const phi = Math.atan2(x, Math.max(0.02, z)); // 0 dead center (+Z)
        const u = Math.max(0.01, Math.min(0.99, 0.5 + phi / (Math.PI * 0.92)));
        const v = Math.max(0.01, Math.min(0.99, 0.52 + y / 0.54));
        return [u, v];
      },
    });
  });
}

/**
 * Sculpted hunched bony shoulders & spine mantle for the Entity (blends cleanly into the mourning gown).
 */
export function getSculptedEntityHunchGeo(isMobile: boolean): THREE.BufferGeometry {
  const key = isMobile ? 'entity_hunch_lo' : 'entity_hunch_hi';
  return getCachedSdfGeometry(key, () => {
    const sdf: SdfFn = (x, y, z) => {
      // Hunched upper torso / spine curvature
      let d = sdTaperCapsule(x, y, z, 0, -0.22, -0.02, 0, 0.18, 0.09, 0.19, 0.22);
      // Bony hunched back lump
      const hump = sdEllipsoid(x, y, z, 0, 0.14, -0.08, 0.24, 0.16, 0.19);
      d = smin(d, hump, 0.075);
      // Angular slumped shoulders
      const shL = sdEllipsoid(x, y, z, -0.27, 0.05, 0.04, 0.12, 0.11, 0.12);
      const shR = sdEllipsoid(x, y, z, 0.27, 0.05, 0.04, 0.12, 0.11, 0.12);
      d = smin(d, shL, 0.06);
      d = smin(d, shR, 0.06);
      return d;
    };

    return polygonizeSdf(sdf, {
      min: [-0.42, -0.34, -0.3],
      max: [0.42, 0.34, 0.32],
      step: isMobile ? 0.055 : 0.04,
      uvMode: 'cylindrical',
    });
  });
}
