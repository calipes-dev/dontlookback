import * as THREE from 'three';
import { LocationTheme } from '@shared/types';

function createGrimeCanvas(
  baseColor: string,
  accentColor: string,
  pattern: 'bricks' | 'tiles' | 'wood' | 'metal' | 'grass'
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 512, 512);

  if (pattern === 'tiles') {
    for (let y = 0; y < 512; y += 64) {
      for (let x = 0; x < 512; x += 64) {
        const shade = (Math.random() - 0.5) * 14;
        ctx.fillStyle = shade > 0 ? `rgba(255,255,255,${shade / 380})` : `rgba(0,0,0,${-shade / 240})`;
        ctx.fillRect(x + 2, y + 2, 60, 60);
      }
    }
    ctx.strokeStyle = '#0d0e11';
    ctx.lineWidth = 3;
    for (let i = 0; i <= 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
  } else if (pattern === 'wood') {
    for (let y = 0; y < 512; y += 42) {
      ctx.fillStyle = y % 84 === 0 ? 'rgba(0,0,0,0.09)' : 'rgba(255,220,180,0.03)';
      ctx.fillRect(0, y, 512, 42);
      ctx.strokeStyle = 'rgba(10, 6, 4, 0.25)';
      ctx.lineWidth = 1;
      for (let g = 0; g < 6; g++) {
        const gy = y + 5 + g * 6;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.bezierCurveTo(170, gy + (Math.random() - 0.5) * 6, 340, gy + (Math.random() - 0.5) * 6, 512, gy);
        ctx.stroke();
      }
      ctx.strokeStyle = '#0f0a07';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
      ctx.fillStyle = '#0a0909';
      const seamX = ((y * 7) % 380) + 60;
      ctx.beginPath();
      ctx.arc(seamX - 6, y + 10, 2.2, 0, Math.PI * 2);
      ctx.arc(seamX - 6, y + 32, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (pattern === 'bricks') {
    ctx.strokeStyle = '#0e0f12';
    ctx.lineWidth = 3;
    for (let y = 0; y < 512; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
      const offset = (y / 32) % 2 === 0 ? 0 : 42;
      for (let x = offset; x < 512; x += 84) {
        ctx.fillStyle = Math.random() > 0.5 ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.03)';
        ctx.fillRect(x + 2, y + 2, 80, 28);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 32);
        ctx.stroke();
      }
    }
  } else if (pattern === 'grass') {
    // Dark damp outdoor grass blades & dirt patches
    for (let i = 0; i < 1600; i++) {
      const gx = Math.random() * 512;
      const gy = Math.random() * 512;
      ctx.strokeStyle = i % 3 === 0 ? '#1c2b17' : i % 3 === 1 ? '#293b1f' : '#152012';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx + (Math.random() - 0.5) * 6, gy - 5 - Math.random() * 9);
      ctx.stroke();
    }
  } else if (pattern === 'metal') {
    ctx.strokeStyle = '#121519';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 504, 504);
    ctx.beginPath();
    ctx.moveTo(256, 0);
    ctx.lineTo(256, 512);
    ctx.moveTo(0, 256);
    ctx.lineTo(512, 256);
    ctx.stroke();
    ctx.fillStyle = '#2b2f36';
    [16, 240, 272, 496].forEach((x) =>
      [16, 240, 272, 496].forEach((y) => {
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
      })
    );
  }

  for (let s = 0; s < 14; s++) {
    const sx = Math.random() * 512;
    const sw = 12 + Math.random() * 44;
    const sh = 90 + Math.random() * 260;
    const g = ctx.createLinearGradient(sx, 0, sx, sh);
    g.addColorStop(0, 'rgba(8, 6, 5, 0.42)');
    g.addColorStop(1, 'rgba(8, 6, 5, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx, 0, sw, sh);
  }

  ctx.strokeStyle = 'rgba(8, 6, 6, 0.55)';
  ctx.lineWidth = 1.4;
  for (let c = 0; c < 6; c++) {
    let cx = Math.random() * 512;
    let cy = Math.random() * 512;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let k = 0; k < 6; k++) {
      cx += (Math.random() - 0.5) * 44;
      cy += Math.random() * 34;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  for (let i = 0; i < 900; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = 1 + Math.random() * 11;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(0,0,0,0.26)' : accentColor;
    ctx.globalAlpha = 0.05 + Math.random() * 0.14;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  return canvas;
}

const themeTexCache = new Map<
  LocationTheme,
  { wall: THREE.CanvasTexture; floor: THREE.CanvasTexture; ceiling: THREE.CanvasTexture }
>();

export function createThemeTextures(theme: LocationTheme): {
  wall: THREE.CanvasTexture;
  floor: THREE.CanvasTexture;
  ceiling: THREE.CanvasTexture;
} {
  const cached = themeTexCache.get(theme);
  if (cached) return cached;
  const configs: Record<
    LocationTheme,
    {
      wallBase: string;
      wallAcc: string;
      wallPat: 'bricks' | 'tiles' | 'wood' | 'metal' | 'grass';
      floorBase: string;
      floorPat: 'bricks' | 'tiles' | 'wood' | 'metal' | 'grass';
    }
  > = {
    school: { wallBase: '#4a3f30', wallAcc: '#2f271b', wallPat: 'bricks', floorBase: '#3b2718', floorPat: 'wood' },
    hospital: { wallBase: '#1e3a38', wallAcc: '#132826', wallPat: 'tiles', floorBase: '#2b3334', floorPat: 'tiles' },
    underground: { wallBase: '#1b232e', wallAcc: '#2a1d17', wallPat: 'metal', floorBase: '#141920', floorPat: 'metal' },
    amusement_park: { wallBase: '#3c1e1d', wallAcc: '#524432', wallPat: 'wood', floorBase: '#172214', floorPat: 'grass' },
  };

  const cfg = configs[theme];
  const wallTex = new THREE.CanvasTexture(createGrimeCanvas(cfg.wallBase, cfg.wallAcc, cfg.wallPat));
  wallTex.wrapS = THREE.RepeatWrapping;
  wallTex.wrapT = THREE.RepeatWrapping;

  const floorTex = new THREE.CanvasTexture(createGrimeCanvas(cfg.floorBase, '#0d0d0f', cfg.floorPat));
  floorTex.wrapS = THREE.RepeatWrapping;
  floorTex.wrapT = THREE.RepeatWrapping;
  floorTex.repeat.set(22, 22);

  const ceilColors: Record<LocationTheme, [string, 'tiles' | 'wood' | 'metal']> = {
    school: ['#2d2a24', 'tiles'],
    hospital: ['#1c2627', 'tiles'],
    underground: ['#0f141b', 'metal'],
    amusement_park: ['#080c12', 'wood'],
  };
  const [ceilBase, ceilPat] = ceilColors[theme];
  const ceilingTex = new THREE.CanvasTexture(createGrimeCanvas(ceilBase, '#08080a', ceilPat));
  ceilingTex.wrapS = THREE.RepeatWrapping;
  ceilingTex.wrapT = THREE.RepeatWrapping;
  ceilingTex.repeat.set(22, 22);

  const bundle = { wall: wallTex, floor: floorTex, ceiling: ceilingTex };
  themeTexCache.set(theme, bundle);
  return bundle;
}

export function createBloodPoolTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  for (let i = 0; i < 16; i++) {
    const ang = (i / 16) * Math.PI * 2;
    const dist = 12 + Math.random() * 44;
    const cx = 128 + Math.cos(ang) * dist;
    const cy = 128 + Math.sin(ang) * dist;
    const r = 24 + Math.random() * 34;
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    g.addColorStop(0, 'rgba(72, 4, 6, 0.94)');
    g.addColorStop(0.68, 'rgba(115, 10, 12, 0.85)');
    g.addColorStop(1, 'rgba(65, 4, 6, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const core = ctx.createRadialGradient(128, 128, 6, 128, 128, 56);
  core.addColorStop(0, 'rgba(52, 2, 4, 0.98)');
  core.addColorStop(0.55, 'rgba(105, 8, 10, 0.92)');
  core.addColorStop(1, 'rgba(90, 6, 8, 0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(128, 128, 56, 0, Math.PI * 2);
  ctx.fill();

  for (let d = 0; d < 42; d++) {
    const ang = Math.random() * Math.PI * 2;
    const dist = 54 + Math.random() * 64;
    const dx = 128 + Math.cos(ang) * dist;
    const dy = 128 + Math.sin(ang) * dist;
    const dr = 1.5 + Math.random() * 6.5;
    ctx.fillStyle = Math.random() > 0.4 ? 'rgba(98, 8, 10, 0.86)' : 'rgba(54, 4, 6, 0.92)';
    ctx.beginPath();
    ctx.ellipse(dx, dy, dr * 1.4, dr * 0.8, ang, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function createBloodWallStreakTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  const smear = ctx.createRadialGradient(128, 82, 8, 128, 82, 74);
  smear.addColorStop(0, 'rgba(85, 6, 8, 0.88)');
  smear.addColorStop(0.65, 'rgba(110, 12, 14, 0.55)');
  smear.addColorStop(1, 'rgba(70, 5, 7, 0)');
  ctx.fillStyle = smear;
  ctx.fillRect(30, 10, 196, 150);

  for (let i = 0; i < 14; i++) {
    const x = 64 + i * 9 + (Math.random() - 0.5) * 5;
    const topY = 48 + Math.random() * 44;
    const len = 70 + Math.random() * 125;
    const w = 1.8 + Math.random() * 4.2;
    const dg = ctx.createLinearGradient(x, topY, x, topY + len);
    dg.addColorStop(0, 'rgba(90, 6, 8, 0.92)');
    dg.addColorStop(0.85, 'rgba(65, 4, 6, 0.85)');
    dg.addColorStop(1, 'rgba(48, 2, 4, 0.15)');
    ctx.fillStyle = dg;
    ctx.beginPath();
    ctx.roundRect(x, topY, w, len, 3);
    ctx.fill();

    ctx.fillStyle = 'rgba(70, 4, 6, 0.95)';
    ctx.beginPath();
    ctx.arc(x + w / 2, topY + len, w * 0.85, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function createSpiderWebTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  const cx = 128;
  const cy = 128;
  const spokes = 13;
  const angles: number[] = [];

  ctx.strokeStyle = 'rgba(218, 214, 206, 0.58)';
  ctx.lineWidth = 1.15;

  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2 + (Math.random() - 0.5) * 0.14;
    angles.push(a);
    const len = 112 + Math.random() * 16;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
    ctx.stroke();
  }

  for (let ring = 1; ring <= 9; ring++) {
    const r = ring * 12.2;
    ctx.strokeStyle = `rgba(214, 210, 202, ${0.52 - ring * 0.032})`;
    ctx.lineWidth = ring % 3 === 0 ? 1.15 : 0.78;
    for (let i = 0; i < spokes; i++) {
      if (ring > 5 && Math.random() < 0.16) continue;
      const a1 = angles[i];
      const a2 = angles[(i + 1) % spokes];
      const x1 = cx + Math.cos(a1) * r;
      const y1 = cy + Math.sin(a1) * r;
      const x2 = cx + Math.cos(a2) * r;
      const y2 = cy + Math.sin(a2) * r;
      const mx = (x1 + x2) / 2 + (cx - (x1 + x2) / 2) * 0.14;
      const my = (y1 + y2) / 2 + (cy - (y1 + y2) / 2) * 0.14;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(mx, my, x2, y2);
      ctx.stroke();
    }
  }

  ctx.fillStyle = 'rgba(205, 198, 186, 0.35)';
  for (let d = 0; d < 28; d++) {
    const a = Math.random() * Math.PI * 2;
    const rr = 14 + Math.random() * 95;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 0.8 + Math.random() * 1.4, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function createPersianRugTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#3b1514';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#755436';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 228, 228);

  ctx.strokeStyle = '#1d1414';
  ctx.lineWidth = 4;
  ctx.strokeRect(26, 26, 204, 204);

  ctx.fillStyle = '#241514';
  ctx.beginPath();
  ctx.moveTo(128, 48);
  ctx.lineTo(192, 128);
  ctx.lineTo(128, 208);
  ctx.lineTo(64, 128);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#8b6540';
  ctx.lineWidth = 3;
  ctx.stroke();

  for (let i = 0; i < 360; i++) {
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.globalAlpha = 0.08 + Math.random() * 0.14;
    ctx.beginPath();
    ctx.arc(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 9, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function createChalkboardTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#181c1a';
  ctx.fillRect(0, 0, 256, 160);

  for (let i = 0; i < 45; i++) {
    ctx.fillStyle = 'rgba(220,225,220,0.035)';
    ctx.beginPath();
    ctx.arc(Math.random() * 256, Math.random() * 160, 8 + Math.random() * 22, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = 'rgba(226, 232, 228, 0.52)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(24, 24, 92, 68);
  ctx.strokeRect(116, 42, 68, 50);
  ctx.beginPath();
  ctx.arc(204, 66, 24, 0, Math.PI * 2);
  ctx.moveTo(24, 118);
  ctx.lineTo(220, 118);
  ctx.moveTo(46, 54);
  ctx.lineTo(148, 68);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(200, 45, 45, 0.72)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(142, 58);
  ctx.lineTo(160, 76);
  ctx.moveTo(160, 58);
  ctx.lineTo(142, 76);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function createMonsterFaceTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // Sallow corpse-pale aged skin base with sunken hollow temples & cheekbones
  const grad = ctx.createRadialGradient(256, 228, 28, 256, 258, 280);
  grad.addColorStop(0, '#c4bdb0');
  grad.addColorStop(0.42, '#968d80');
  grad.addColorStop(0.74, '#4e4641');
  grad.addColorStop(0.92, '#1d1818');
  grad.addColorStop(1, '#080607');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Mottled age spots, pale corpse texture & dark bruised hollows
  for (let i = 0; i < 420; i++) {
    ctx.fillStyle =
      i % 3 === 0
        ? 'rgba(20, 14, 16, 0.2)'
        : i % 3 === 1
        ? 'rgba(92, 74, 58, 0.16)'
        : 'rgba(218, 212, 198, 0.08)';
    ctx.beginPath();
    ctx.arc(Math.random() * 512, Math.random() * 512, 1.5 + Math.random() * 8.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Gaunt sunken cheek hollows
  [
    [142, 304, 54, 72, 0.24],
    [370, 304, 54, 72, -0.24],
  ].forEach(([cx, cy, rx, ry, rot]) => {
    const cg = ctx.createRadialGradient(cx, cy, 6, cx, cy, ry);
    cg.addColorStop(0, 'rgba(18, 12, 14, 0.72)');
    cg.addColorStop(1, 'rgba(18, 12, 14, 0)');
    ctx.fillStyle = cg;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  // Deep carved old-woman forehead furrows & vertical angry brow creases
  ctx.lineCap = 'round';
  for (let row = 0; row < 5; row++) {
    const fy = 88 + row * 19;
    ctx.strokeStyle = 'rgba(22, 16, 16, 0.78)';
    ctx.lineWidth = 3.2 - row * 0.25;
    ctx.beginPath();
    ctx.moveTo(118 + row * 6, fy + 6);
    ctx.bezierCurveTo(190, fy - 9, 322, fy - 9, 394 - row * 6, fy + 6);
    ctx.stroke();

    // Pale ridge highlight right under each wrinkle for crisp 3D depth
    ctx.strokeStyle = 'rgba(222, 214, 198, 0.26)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(122 + row * 6, fy + 9);
    ctx.bezierCurveTo(190, fy - 6, 322, fy - 6, 390 - row * 6, fy + 9);
    ctx.stroke();
  }

  // Deep vertical glabella frown lines between sagging eyebrows
  [241, 256, 271].forEach((gx, idx) => {
    ctx.strokeStyle = 'rgba(16, 10, 10, 0.84)';
    ctx.lineWidth = idx === 1 ? 2.4 : 3.4;
    ctx.beginPath();
    ctx.moveTo(gx, 162);
    ctx.lineTo(gx + (idx - 1) * 4, 212);
    ctx.stroke();
  });

  // Thin gnarled wispy grey-black eyebrows drooping over sunken sockets
  ctx.strokeStyle = '#252122';
  ctx.lineWidth = 5.5;
  ctx.beginPath();
  ctx.moveTo(118, 184);
  ctx.quadraticCurveTo(175, 160, 232, 192);
  ctx.moveTo(394, 184);
  ctx.quadraticCurveTo(337, 160, 280, 192);
  ctx.stroke();

  // Deep sunken blackened eye sockets + BLAZING BRIGHT RED EYES + crow's feet + blood tears!
  [
    [176, 218, -1],
    [336, 218, 1],
  ].forEach(([ex, ey, dir]) => {
    // Bruised hollow socket
    const eg = ctx.createRadialGradient(ex, ey, 14, ex, ey, 64);
    eg.addColorStop(0, '#040203');
    eg.addColorStop(0.62, 'rgba(18, 6, 10, 0.94)');
    eg.addColorStop(1, 'rgba(26, 12, 16, 0)');
    ctx.fillStyle = eg;
    ctx.beginPath();
    ctx.ellipse(ex, ey + 2, 62, 50, dir * 0.08, 0, Math.PI * 2);
    ctx.fill();

    // Crow's feet wrinkles fanning outward from eye corners
    ctx.strokeStyle = 'rgba(20, 12, 14, 0.72)';
    ctx.lineWidth = 2.0;
    for (let cf = -2; cf <= 2; cf++) {
      ctx.beginPath();
      ctx.moveTo(ex + dir * 40, ey + cf * 5);
      ctx.lineTo(ex + dir * 78, ey + cf * 14);
      ctx.stroke();
    }

    // Heavy drooping under-eye bags
    ctx.strokeStyle = 'rgba(22, 12, 14, 0.76)';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(ex, ey + 10, 42, Math.PI * 0.14, Math.PI * 0.86);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ex, ey + 20, 46, Math.PI * 0.18, Math.PI * 0.82);
    ctx.stroke();

    // Bloodshot dark sclera
    ctx.fillStyle = '#240507';
    ctx.beginPath();
    ctx.ellipse(ex, ey, 35, 24, dir * -0.06, 0, Math.PI * 2);
    ctx.fill();

    // Fiery glowing bright crimson-red halo & iris!
    const redGlow = ctx.createRadialGradient(ex, ey, 2, ex, ey, 34);
    redGlow.addColorStop(0, '#fff0f0');
    redGlow.addColorStop(0.22, '#ff1a24');
    redGlow.addColorStop(0.55, '#dc0a18');
    redGlow.addColorStop(0.85, 'rgba(153, 8, 16, 0.65)');
    redGlow.addColorStop(1, 'rgba(80, 0, 6, 0)');
    ctx.fillStyle = redGlow;
    ctx.beginPath();
    ctx.arc(ex, ey, 34, 0, Math.PI * 2);
    ctx.fill();

    // Sharp pinpoint terrified/manic black pupil + razor catchlight
    ctx.fillStyle = '#050102';
    ctx.beginPath();
    ctx.arc(ex, ey, 5.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ex - 5, ey - 5, 3.0, 0, Math.PI * 2);
    ctx.fill();

    // Dark crimson blood tears dripping down aged cheeks
    const tearGrad = ctx.createLinearGradient(ex, ey + 20, ex, ey + 112);
    tearGrad.addColorStop(0, 'rgba(135, 6, 12, 0.94)');
    tearGrad.addColorStop(1, 'rgba(72, 2, 6, 0.12)');
    ctx.fillStyle = tearGrad;
    ctx.fillRect(ex - 5, ey + 20, 4.5, 76);
    ctx.fillRect(ex + 5, ey + 22, 3.2, 56);
  });

  // Crooked bony old-woman nose bridge, wrinkles & dark nostrils
  ctx.strokeStyle = 'rgba(20, 14, 14, 0.8)';
  ctx.lineWidth = 3.0;
  ctx.beginPath();
  ctx.moveTo(246, 212);
  ctx.quadraticCurveTo(234, 258, 228, 282);
  ctx.moveTo(266, 212);
  ctx.quadraticCurveTo(278, 258, 284, 282);
  ctx.stroke();
  ctx.fillStyle = '#080506';
  ctx.beginPath();
  ctx.ellipse(242, 286, 8, 11, 0.35, 0, Math.PI * 2);
  ctx.ellipse(270, 286, 8, 11, -0.35, 0, Math.PI * 2);
  ctx.fill();

  // Deep nasolabial old-hag folds carving from nose wings around the snarl
  ctx.strokeStyle = 'rgba(16, 10, 12, 0.86)';
  ctx.lineWidth = 4.2;
  ctx.beginPath();
  ctx.moveTo(222, 276);
  ctx.quadraticCurveTo(164, 316, 146, 404);
  ctx.moveTo(290, 276);
  ctx.quadraticCurveTo(348, 316, 366, 404);
  ctx.stroke();

  // Creepy wide sunken old-woman snarl with cracked blood-stained lips & rotten jagged teeth
  ctx.fillStyle = '#060203';
  ctx.beginPath();
  ctx.moveTo(132, 336);
  ctx.quadraticCurveTo(256, 318, 380, 336);
  ctx.quadraticCurveTo(346, 434, 256, 438);
  ctx.quadraticCurveTo(166, 434, 132, 336);
  ctx.closePath();
  ctx.fill();

  // Cracked purplish-blood lip border + vertical age lines around mouth
  ctx.strokeStyle = 'rgba(92, 20, 24, 0.88)';
  ctx.lineWidth = 6;
  ctx.stroke();

  for (let m = 0; m < 16; m++) {
    const a = (m / 15) * Math.PI;
    const mx = 148 + (m / 15) * 216;
    ctx.strokeStyle = 'rgba(20, 12, 12, 0.62)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(mx, 310 + Math.sin(a) * 6);
    ctx.lineTo(mx, 332 + Math.sin(a) * 6);
    ctx.stroke();
  }

  // Uneven yellowed & decayed jagged teeth
  const upperCount = 11;
  for (let i = 0; i < upperCount; i++) {
    if (i === 4 || i === 8) continue; // Missing teeth for terrifying old-hag look!
    const t = i / (upperCount - 1);
    const tx = 152 + t * 208;
    const curveY = 334 + Math.sin(t * Math.PI) * 14;
    const toothLen = 24 + (i % 2) * 10 + Math.sin(t * Math.PI) * 14;
    const halfW = 7.5;
    ctx.fillStyle = i % 3 === 0 ? '#9c8c6c' : '#cfc4a8';
    ctx.beginPath();
    ctx.moveTo(tx - halfW, curveY);
    ctx.lineTo(tx + ((i % 3) - 1) * 2, curveY + toothLen);
    ctx.lineTo(tx + halfW, curveY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#180d0b';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }

  const lowerCount = 10;
  for (let i = 0; i < lowerCount; i++) {
    if (i === 2 || i === 6) continue;
    const t = i / (lowerCount - 1);
    const tx = 166 + t * 180;
    const curveY = 424 - Math.sin(t * Math.PI) * 6;
    const toothLen = 18 + (i % 2) * 8 + Math.sin(t * Math.PI) * 10;
    const halfW = 6.5;
    ctx.fillStyle = i % 2 === 0 ? '#8c7a5c' : '#bfb396';
    ctx.beginPath();
    ctx.moveTo(tx - halfW, curveY);
    ctx.lineTo(tx, curveY - toothLen);
    ctx.lineTo(tx + halfW, curveY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#140a09';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Fresh crimson blood smear around mouth & dripping down chin
  const bloodSmear = ctx.createRadialGradient(256, 398, 12, 256, 412, 96);
  bloodSmear.addColorStop(0, 'rgba(130, 8, 12, 0.72)');
  bloodSmear.addColorStop(0.6, 'rgba(85, 4, 8, 0.42)');
  bloodSmear.addColorStop(1, 'rgba(60, 2, 6, 0)');
  ctx.fillStyle = bloodSmear;
  ctx.fillRect(150, 340, 212, 165);

  for (let d = 0; d < 22; d++) {
    const bx = 140 + Math.random() * 232;
    const by = 325 + Math.random() * 140;
    ctx.fillStyle = d % 2 === 0 ? 'rgba(128, 6, 10, 0.85)' : 'rgba(68, 3, 6, 0.88)';
    ctx.beginPath();
    ctx.arc(bx, by, 2 + Math.random() * 5.5, 0, Math.PI * 2);
    ctx.fill();
    if (d % 3 === 0) {
      ctx.fillRect(bx - 1.5, by, 3, 18 + Math.random() * 44);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * High-detail 512x512 stylized horror survivor face texture accurately mapped to SphereGeometry front UVs
 * (center u=0.5 -> x=256, eyes at ±22° -> x=222 & x=290 so faces are crisp, expressive & undistorted!).
 */
export function createSurvivorFaceTexture(
  variant: 'boy' | 'girl' | 'healer' | 'decoder' | 'rescuer' | 'support'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const isFem = variant === 'girl' || variant === 'healer' || variant === 'support';
  const skinBase =
    variant === 'healer'
      ? '#f0d4be'
      : variant === 'decoder'
      ? '#e6c8b0'
      : variant === 'rescuer'
      ? '#d8ad8a'
      : variant === 'support'
      ? '#eccbb2'
      : isFem
      ? '#ecd0b9'
      : '#deb492';
  const skinMid =
    variant === 'healer'
      ? '#dbb69b'
      : variant === 'decoder'
      ? '#cca68a'
      : variant === 'rescuer'
      ? '#ba8c69'
      : variant === 'support'
      ? '#d4ab8c'
      : isFem
      ? '#d3aa8c'
      : '#c29270';
  const skinShadow = '#7d543e';

  const eyeColor =
    variant === 'healer'
      ? '#1e7a5c'
      : variant === 'decoder'
      ? '#256fa8'
      : variant === 'rescuer'
      ? '#8a4c1d'
      : variant === 'support'
      ? '#6e3ba6'
      : '#3b2c26';

  const browColor =
    variant === 'healer'
      ? '#2b1b15'
      : variant === 'decoder'
      ? '#171720'
      : variant === 'rescuer'
      ? '#1d1412'
      : variant === 'support'
      ? '#3d2515'
      : '#211815';

  // Full base fill + soft warm front-face lighting gradient
  ctx.fillStyle = skinMid;
  ctx.fillRect(0, 0, 512, 512);

  const grad = ctx.createRadialGradient(256, 250, 18, 256, 260, 165);
  grad.addColorStop(0, skinBase);
  grad.addColorStop(0.65, skinMid);
  grad.addColorStop(1, skinShadow);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle ambient occlusion under chin & temples
  const chinShade = ctx.createRadialGradient(256, 360, 8, 256, 355, 76);
  chinShade.addColorStop(0, 'rgba(92, 56, 40, 0.34)');
  chinShade.addColorStop(1, 'rgba(92, 56, 40, 0)');
  ctx.fillStyle = chinShade;
  ctx.fillRect(160, 290, 192, 130);

  // Soft horror cheek blush / contour
  ctx.fillStyle = isFem ? 'rgba(198, 92, 84, 0.22)' : 'rgba(165, 82, 70, 0.14)';
  ctx.beginPath();
  ctx.ellipse(210, 276, 22, 11, -0.1, 0, Math.PI * 2);
  ctx.ellipse(302, 276, 22, 11, 0.1, 0, Math.PI * 2);
  ctx.fill();

  // Subtle horror under-eye fatigue shading (stronger on Decoder & Rescuer!)
  ctx.fillStyle =
    variant === 'decoder' || variant === 'rescuer'
      ? 'rgba(72, 48, 62, 0.26)'
      : 'rgba(95, 62, 68, 0.14)';
  ctx.beginPath();
  ctx.ellipse(222, 258, 17, 6.5, 0, 0, Math.PI * 2);
  ctx.ellipse(290, 258, 17, 6.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Expressive Eyes (properly placed at x=222 & x=290, y=244 on 512x512!)
  [222, 290].forEach((ex, idx) => {
    const dir = idx === 0 ? -1 : 1;

    // Upper eyelid crease
    ctx.strokeStyle = 'rgba(96, 62, 46, 0.55)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(ex, 245, 17.5, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();

    // Sclera (soft warm white)
    ctx.fillStyle = '#f4f1eb';
    ctx.beginPath();
    ctx.ellipse(ex, 246, 15.5, isFem ? 11.2 : 9.6, dir * -0.05, 0, Math.PI * 2);
    ctx.fill();

    // Subtle upper sclera shadow for 3D depth
    ctx.fillStyle = 'rgba(65, 58, 72, 0.18)';
    ctx.beginPath();
    ctx.ellipse(ex, 240, 14.5, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Outer dark limbal ring + vivid role-colored iris gradient
    const irisR = isFem ? 9.2 : 8.2;
    const irisGrad = ctx.createRadialGradient(ex, 247, 2, ex, 246, irisR);
    irisGrad.addColorStop(0, '#120e0e');
    irisGrad.addColorStop(0.45, eyeColor);
    irisGrad.addColorStop(0.85, eyeColor);
    irisGrad.addColorStop(1, '#141114');
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.arc(ex, 246, irisR, 0, Math.PI * 2);
    ctx.fill();

    // Pupil
    ctx.fillStyle = '#0c0a0d';
    ctx.beginPath();
    ctx.arc(ex, 246, irisR * 0.48, 0, Math.PI * 2);
    ctx.fill();

    // Crisp dual specular catchlights (gives eyes life!)
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ex - 3.2, 242.5, 2.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.beginPath();
    ctx.arc(ex + 3.2, 249.2, 1.35, 0, Math.PI * 2);
    ctx.fill();

    // Thick expressive upper eyelash line + outer wing flick
    ctx.strokeStyle = '#140e0d';
    ctx.lineWidth = isFem ? 3.8 : 3.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - 15.5, 246);
    ctx.quadraticCurveTo(ex, 232.5, ex + 15.5, 245.5);
    ctx.stroke();

    if (isFem) {
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(ex + dir * 14.5, 244.5);
      ctx.lineTo(ex + dir * 19.5, 240.5);
      ctx.stroke();
    }

    // Soft lower lash line
    ctx.strokeStyle = 'rgba(38, 24, 22, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(ex - 11, 254.5);
    ctx.quadraticCurveTo(ex, 257.5, ex + 11, 254.5);
    ctx.stroke();
  });

  // Expressive Eyebrows tailored to each character's personality!
  ctx.strokeStyle = browColor;
  ctx.lineWidth = isFem ? 3.2 : 4.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (variant === 'rescuer') {
    // Fierce, protective knitted brows
    ctx.moveTo(203, 223);
    ctx.quadraticCurveTo(222, 220, 238, 227);
    ctx.moveTo(309, 223);
    ctx.quadraticCurveTo(290, 220, 274, 227);
  } else if (variant === 'healer') {
    // Gentle, compassionate arched brows
    ctx.moveTo(204, 227);
    ctx.quadraticCurveTo(222, 217, 238, 224);
    ctx.moveTo(308, 227);
    ctx.quadraticCurveTo(290, 217, 274, 224);
  } else {
    // Focused, determined survivor brows
    ctx.moveTo(204, 226);
    ctx.quadraticCurveTo(222, 218, 238, 224);
    ctx.moveTo(308, 226);
    ctx.quadraticCurveTo(290, 218, 274, 224);
  }
  ctx.stroke();

  // Contoured Nose Bridge + Soft Nostrils + Tip Highlight
  ctx.strokeStyle = 'rgba(108, 68, 48, 0.48)';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(254, 248);
  ctx.lineTo(251, 276);
  ctx.quadraticCurveTo(256, 282, 261, 276);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255, 238, 224, 0.32)';
  ctx.beginPath();
  ctx.ellipse(256, 274, 3.5, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Role-specific facial details (freckles on Support, cheek scar + stubble on Rescuer!)
  if (variant === 'support') {
    ctx.fillStyle = 'rgba(130, 74, 48, 0.38)';
    [
      [212, 272],
      [220, 276],
      [226, 271],
      [286, 271],
      [292, 276],
      [300, 272],
    ].forEach(([fx, fy]) => {
      ctx.beginPath();
      ctx.arc(fx, fy, 1.4, 0, Math.PI * 2);
      ctx.fill();
    });
  } else if (variant === 'rescuer') {
    // Weathered cheek scar
    ctx.strokeStyle = 'rgba(138, 56, 52, 0.65)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(292, 266);
    ctx.lineTo(308, 288);
    ctx.stroke();
    // Subtle jawline stubble
    ctx.fillStyle = 'rgba(42, 30, 24, 0.14)';
    ctx.beginPath();
    ctx.ellipse(256, 326, 44, 22, 0, 0, Math.PI);
    ctx.fill();
  }

  // Sculpted Lips (upper bow, parting line, soft lower lip highlight)
  const lipColor = isFem ? '#bc6a66' : '#a8695e';
  ctx.fillStyle = lipColor;
  ctx.beginPath();
  ctx.moveTo(239, 302);
  ctx.quadraticCurveTo(248, 297, 256, 300);
  ctx.quadraticCurveTo(264, 297, 273, 302);
  ctx.quadraticCurveTo(256, 314, 239, 302);
  ctx.fill();

  ctx.strokeStyle = 'rgba(78, 36, 34, 0.65)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(240, 302.5);
  ctx.quadraticCurveTo(256, 305.5, 272, 302.5);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 225, 220, 0.3)';
  ctx.beginPath();
  ctx.ellipse(256, 307, 7, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Tailored Victorian/Gothic coat cloth texture (fabric weave, double seams, brass buttons & hem weathering) */
export function createCoatFabricTexture(baseHex: number, accentHex: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const baseColor = '#' + baseHex.toString(16).padStart(6, '0');
  const accentColor = '#' + accentHex.toString(16).padStart(6, '0');

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle woven tweed / wool fabric grain
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.1)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 256; i += 4) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }

  // Vertical tailored panel seams
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.24)';
  ctx.lineWidth = 2;
  [64, 128, 192].forEach((sx) => {
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, 256);
    ctx.stroke();
  });

  // Accent hem trim stripe near bottom of coat
  ctx.fillStyle = accentColor;
  ctx.fillRect(0, 232, 256, 10);

  // Subtle horror hem dirt & shadow gradient
  const hemGrad = ctx.createLinearGradient(0, 190, 0, 256);
  hemGrad.addColorStop(0, 'rgba(0,0,0,0)');
  hemGrad.addColorStop(1, 'rgba(14,10,8,0.42)');
  ctx.fillStyle = hemGrad;
  ctx.fillRect(0, 190, 256, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Dirty, stained tattered burlap / coarse linen dress texture for the monster */
export function createTatteredRobeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#4c3e31';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = 'rgba(22, 16, 12, 0.32)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 256; i += 4) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }

  for (let f = 0; f < 16; f++) {
    const fx = f * 16;
    const g = ctx.createLinearGradient(fx, 0, fx + 16, 0);
    g.addColorStop(0, 'rgba(0,0,0,0.38)');
    g.addColorStop(0.5, 'rgba(130,110,88,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0.38)');
    ctx.fillStyle = g;
    ctx.fillRect(fx, 0, 16, 256);
  }

  for (let s = 0; s < 35; s++) {
    const sx = Math.random() * 256;
    const sy = 120 + Math.random() * 136;
    const sr = 6 + Math.random() * 22;
    ctx.fillStyle = s % 3 === 0 ? 'rgba(65, 12, 10, 0.35)' : 'rgba(20, 14, 10, 0.45)';
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Realistic wet dark mud patch decal texture */
export function createMudPuddleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const cx = 128 + Math.cos(a) * (16 + Math.random() * 34);
    const cy = 128 + Math.sin(a) * (16 + Math.random() * 34);
    const r = 34 + Math.random() * 38;
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    g.addColorStop(0, 'rgba(46, 30, 18, 0.94)');
    g.addColorStop(0.7, 'rgba(58, 39, 23, 0.78)');
    g.addColorStop(1, 'rgba(38, 25, 14, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Realistic shallow reflective rainwater puddle decal texture */
export function createWaterPuddleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const cx = 128 + Math.cos(a) * (14 + Math.random() * 30);
    const cy = 128 + Math.sin(a) * (14 + Math.random() * 30);
    const r = 36 + Math.random() * 38;
    const g = ctx.createRadialGradient(cx, cy, 5, cx, cy, r);
    g.addColorStop(0, 'rgba(38, 62, 82, 0.78)');
    g.addColorStop(0.65, 'rgba(26, 46, 64, 0.56)');
    g.addColorStop(1, 'rgba(18, 32, 46, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle raindrop ripple rings
  ctx.strokeStyle = 'rgba(165, 205, 235, 0.28)';
  ctx.lineWidth = 1.4;
  [18, 34, 52].forEach((rr) => {
    ctx.beginPath();
    ctx.arc(128, 128, rr, 0, Math.PI * 2);
    ctx.stroke();
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}
