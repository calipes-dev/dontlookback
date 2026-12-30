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

  // Rich darker corpse-ash / sallow parchment aged skin (calibrated so flashlights NEVER wash it out white!)
  const grad = ctx.createRadialGradient(256, 226, 24, 256, 256, 276);
  grad.addColorStop(0, '#8f8474');
  grad.addColorStop(0.36, '#706556');
  grad.addColorStop(0.68, '#423933');
  grad.addColorStop(0.9, '#1b1515');
  grad.addColorStop(1, '#070506');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Mottled liver/age spots, leathery pores, pale bone ridges & decaying skin blotches
  for (let i = 0; i < 650; i++) {
    const r = i % 5;
    ctx.fillStyle =
      r === 0
        ? 'rgba(18, 12, 12, 0.28)'
        : r === 1
        ? 'rgba(68, 48, 34, 0.24)'
        : r === 2
        ? 'rgba(42, 26, 36, 0.16)'
        : r === 3
        ? 'rgba(162, 150, 130, 0.1)'
        : 'rgba(12, 8, 9, 0.22)';
    ctx.beginPath();
    ctx.arc(Math.random() * 512, Math.random() * 512, 1.2 + Math.random() * 7.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Gaunt sunken temples & skeletal cheek hollows (strong chiaroscuro bone structure)
  [
    [136, 306, 58, 78, 0.26],
    [376, 306, 58, 78, -0.26],
    [102, 174, 42, 62, 0.18],
    [410, 174, 42, 62, -0.18],
  ].forEach(([cx, cy, rx, ry, rot]) => {
    const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, ry);
    cg.addColorStop(0, 'rgba(10, 6, 8, 0.84)');
    cg.addColorStop(0.65, 'rgba(20, 13, 15, 0.42)');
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

  // Protruding gaunt bony cheekbones right above the hollow cheeks
  [
    [164, 268],
    [348, 268],
  ].forEach(([bx, by]) => {
    const bg = ctx.createRadialGradient(bx, by, 4, bx, by, 44);
    bg.addColorStop(0, 'rgba(176, 165, 146, 0.34)');
    bg.addColorStop(1, 'rgba(176, 165, 146, 0)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.ellipse(bx, by, 44, 22, bx < 256 ? -0.28 : 0.28, 0, Math.PI * 2);
    ctx.fill();
  });

  // Faint bruised necrotic blue-purple veins across thin aged temples & cheeks
  ctx.strokeStyle = 'rgba(44, 34, 62, 0.42)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(110, 138);
  ctx.bezierCurveTo(132, 156, 124, 178, 146, 196);
  ctx.moveTo(402, 138);
  ctx.bezierCurveTo(380, 156, 388, 178, 366, 196);
  ctx.moveTo(144, 256);
  ctx.quadraticCurveTo(126, 286, 134, 316);
  ctx.moveTo(368, 256);
  ctx.quadraticCurveTo(386, 286, 378, 316);
  ctx.stroke();

  // 7 deep carved leather-like old-woman forehead furrows + crisp shadow/ridge bevels!
  ctx.lineCap = 'round';
  for (let row = 0; row < 7; row++) {
    const fy = 66 + row * 15;
    const inset = row * 4;
    ctx.strokeStyle = 'rgba(12, 8, 8, 0.88)';
    ctx.lineWidth = 3.6 - row * 0.2;
    ctx.beginPath();
    ctx.moveTo(106 + inset, fy + 8);
    ctx.bezierCurveTo(182, fy - 11 + (row % 2) * 3, 330, fy - 11 - (row % 2) * 3, 406 - inset, fy + 8);
    ctx.stroke();

    // Subtle wrinkled skin fold highlight beneath each furrow
    ctx.strokeStyle = 'rgba(180, 168, 148, 0.26)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(110 + inset, fy + 11);
    ctx.bezierCurveTo(182, fy - 8 + (row % 2) * 3, 330, fy - 8 - (row % 2) * 3, 402 - inset, fy + 11);
    ctx.stroke();
  }

  // Deep vertical glabella scowl gashes between eyebrows + fine bridge wrinkles
  [236, 248, 256, 264, 276].forEach((gx, idx) => {
    ctx.strokeStyle = 'rgba(10, 6, 7, 0.9)';
    ctx.lineWidth = idx === 2 ? 2.6 : idx % 2 === 1 ? 3.8 : 2.2;
    ctx.beginPath();
    ctx.moveTo(gx, 152);
    ctx.quadraticCurveTo(gx + (idx - 2) * 2.5, 184, gx + (idx - 2) * 4, 214);
    ctx.stroke();
  });

  // Sagging gaunt knotted grey-black eyebrows drooping angrily over hollow eye sockets
  ctx.strokeStyle = '#1b1718';
  ctx.lineWidth = 6.5;
  ctx.beginPath();
  ctx.moveTo(112, 186);
  ctx.quadraticCurveTo(172, 154, 234, 194);
  ctx.moveTo(400, 186);
  ctx.quadraticCurveTo(340, 154, 278, 194);
  ctx.stroke();
  // Wiry silver eyebrow hairs
  ctx.strokeStyle = 'rgba(165, 162, 156, 0.5)';
  ctx.lineWidth = 1.3;
  for (let h = 0; h < 14; h++) {
    const t = h / 13;
    ctx.beginPath();
    ctx.moveTo(120 + t * 108, 174 + Math.sin(t * Math.PI) * -8);
    ctx.lineTo(116 + t * 108, 184 + Math.sin(t * Math.PI) * -6);
    ctx.moveTo(392 - t * 108, 174 + Math.sin(t * Math.PI) * -8);
    ctx.lineTo(396 - t * 108, 184 + Math.sin(t * Math.PI) * -6);
    ctx.stroke();
  }

  // Deep blackened sunken eye orbits (uncanny asymmetric height & tilt!) + weeping black-crimson ichor!
  [
    [174, 212, -1, 1.08],
    [338, 224, 1, 0.95],
  ].forEach(([ex, ey, dir, scale]) => {
    // Deep bruised hollow orbital socket
    const eg = ctx.createRadialGradient(ex, ey, 16, ex, ey, 72 * scale);
    eg.addColorStop(0, '#010001');
    eg.addColorStop(0.58, 'rgba(10, 2, 5, 0.98)');
    eg.addColorStop(0.84, 'rgba(28, 8, 12, 0.55)');
    eg.addColorStop(1, 'rgba(20, 10, 14, 0)');
    ctx.fillStyle = eg;
    ctx.beginPath();
    ctx.ellipse(ex, ey + 4, 70 * scale, 58 * scale, dir * 0.12, 0, Math.PI * 2);
    ctx.fill();

    // Heavy drooping wrinkled upper eyelid fold + raw crimson lid rim
    ctx.strokeStyle = 'rgba(10, 5, 6, 0.95)';
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.arc(ex, ey - 4, 43 * scale, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(104, 12, 16, 0.72)';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(ex, ey + 2, 36 * scale, Math.PI * 0.08, Math.PI * 0.92);
    ctx.stroke();

    // Deep radiating crow's feet wrinkles & dark necrotic fissures fanning across temples
    ctx.strokeStyle = 'rgba(10, 5, 6, 0.88)';
    ctx.lineWidth = 2.5;
    for (let cf = -3; cf <= 3; cf++) {
      ctx.beginPath();
      ctx.moveTo(ex + dir * 38, ey + cf * 4.5);
      ctx.quadraticCurveTo(ex + dir * 64, ey + cf * 9, ex + dir * 92, ey + cf * 16);
      ctx.stroke();
    }

    // Triple heavy sagging under-eye bags & papery lower lid creases
    [12, 23, 35].forEach((offset, bIdx) => {
      ctx.strokeStyle = `rgba(12, 6, 7, ${0.9 - bIdx * 0.14})`;
      ctx.lineWidth = 3.2 - bIdx * 0.5;
      ctx.beginPath();
      ctx.arc(ex, ey + offset - 2, 41 + bIdx * 6, Math.PI * 0.14, Math.PI * 0.86);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(175, 162, 142, 0.24)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(ex, ey + offset + 1, 41 + bIdx * 6, Math.PI * 0.16, Math.PI * 0.84);
      ctx.stroke();
    });

    // Bloodshot dark sclera with ruptured capillaries
    ctx.fillStyle = '#180204';
    ctx.beginPath();
    ctx.ellipse(ex, ey, 37 * scale, 26 * scale, dir * -0.08, 0, Math.PI * 2);
    ctx.fill();

    // Fiery blazing crimson-red glowing iris!
    const redGlow = ctx.createRadialGradient(ex, ey, 2, ex, ey, 34 * scale);
    redGlow.addColorStop(0, '#ffe8e8');
    redGlow.addColorStop(0.22, '#ff1220');
    redGlow.addColorStop(0.55, '#c80814');
    redGlow.addColorStop(0.84, 'rgba(128, 6, 12, 0.78)');
    redGlow.addColorStop(1, 'rgba(50, 0, 4, 0)');
    ctx.fillStyle = redGlow;
    ctx.beginPath();
    ctx.arc(ex, ey, 34 * scale, 0, Math.PI * 2);
    ctx.fill();

    // Sharp constricted manic pinpoint pupil + chilling cold specular pinprick
    ctx.fillStyle = '#020001';
    ctx.beginPath();
    ctx.arc(ex, ey, 4.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff1f2';
    ctx.beginPath();
    ctx.arc(ex - 4.5, ey - 4.5, 2.3, 0, Math.PI * 2);
    ctx.fill();

    // Heavy clotted dark black-crimson ichor tears weeping down through cheek wrinkles
    const tearGrad = ctx.createLinearGradient(ex, ey + 18, ex, ey + 150);
    tearGrad.addColorStop(0, 'rgba(96, 3, 7, 0.98)');
    tearGrad.addColorStop(0.55, 'rgba(62, 2, 5, 0.85)');
    tearGrad.addColorStop(1, 'rgba(32, 1, 3, 0.08)');
    ctx.fillStyle = tearGrad;
    ctx.fillRect(ex - 7, ey + 18, 5.6, 115);
    ctx.fillRect(ex + 3, ey + 20, 4.2, 86);
    ctx.fillRect(ex - 16, ey + 24, 3.0, 58);
  });

  // Crooked bony old-woman nose bridge, horizontal nose creases & dark skeletal flared nostrils
  ctx.strokeStyle = 'rgba(12, 7, 7, 0.92)';
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(245, 206);
  ctx.quadraticCurveTo(230, 256, 222, 286);
  ctx.moveTo(267, 206);
  ctx.quadraticCurveTo(281, 256, 288, 286);
  ctx.stroke();
  for (let nb = 0; nb < 3; nb++) {
    ctx.strokeStyle = 'rgba(12, 7, 7, 0.82)';
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(236, 224 + nb * 9);
    ctx.quadraticCurveTo(256, 219 + nb * 9, 276, 224 + nb * 9);
    ctx.stroke();
  }
  ctx.fillStyle = '#040102';
  ctx.beginPath();
  ctx.ellipse(239, 286, 10, 14, 0.35, 0, Math.PI * 2);
  ctx.ellipse(273, 286, 10, 14, -0.35, 0, Math.PI * 2);
  ctx.fill();

  // Deep carved nasolabial old-hag folds + sagging jowl & cheek wrinkles!
  ctx.strokeStyle = 'rgba(9, 5, 6, 0.94)';
  ctx.lineWidth = 5.2;
  ctx.beginPath();
  ctx.moveTo(216, 272);
  ctx.quadraticCurveTo(150, 316, 128, 422);
  ctx.moveTo(296, 272);
  ctx.quadraticCurveTo(362, 316, 384, 422);
  ctx.stroke();

  // Secondary sagging cheek & marionette wrinkles fanning down jaw & chin
  ctx.strokeStyle = 'rgba(12, 7, 8, 0.78)';
  ctx.lineWidth = 2.5;
  for (let cw = 0; cw < 4; cw++) {
    const off = cw * 14;
    ctx.beginPath();
    ctx.moveTo(116 + off * 0.5, 288 + off);
    ctx.quadraticCurveTo(104 + off * 0.4, 348 + off * 0.6, 126 + off * 0.5, 426);
    ctx.moveTo(396 - off * 0.5, 288 + off);
    ctx.quadraticCurveTo(408 - off * 0.4, 348 + off * 0.6, 386 - off * 0.5, 426);
    ctx.stroke();
  }

  // Terrifying wide torn rictus mouth cavity + cheek-splitting Glasgow scars extending back!
  ctx.fillStyle = '#030001';
  ctx.beginPath();
  ctx.moveTo(108, 326);
  ctx.quadraticCurveTo(256, 308, 404, 330);
  ctx.quadraticCurveTo(364, 454, 256, 458);
  ctx.quadraticCurveTo(148, 454, 108, 326);
  ctx.closePath();
  ctx.fill();

  // Raw lacerated torn cheek scars slashing outward from both mouth corners toward cheekbones!
  ctx.strokeStyle = 'rgba(92, 6, 10, 0.95)';
  ctx.lineWidth = 6.5;
  ctx.beginPath();
  ctx.moveTo(116, 334);
  ctx.quadraticCurveTo(86, 312, 64, 286);
  ctx.moveTo(396, 338);
  ctx.quadraticCurveTo(426, 314, 448, 290);
  ctx.stroke();
  ctx.strokeStyle = '#090102';
  ctx.lineWidth = 2.6;
  ctx.stroke();

  // Cracked bruised necrotic crimson-black gum border + dense vertical age wrinkles
  ctx.strokeStyle = 'rgba(84, 10, 14, 0.96)';
  ctx.lineWidth = 7.5;
  ctx.beginPath();
  ctx.moveTo(108, 326);
  ctx.quadraticCurveTo(256, 308, 404, 330);
  ctx.quadraticCurveTo(364, 454, 256, 458);
  ctx.quadraticCurveTo(148, 454, 108, 326);
  ctx.closePath();
  ctx.stroke();

  for (let m = 0; m < 24; m++) {
    const a = (m / 23) * Math.PI;
    const mx = 128 + (m / 23) * 256;
    ctx.strokeStyle = 'rgba(10, 5, 6, 0.82)';
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.moveTo(mx, 298 + Math.sin(a) * 6);
    ctx.lineTo(mx, 328 + Math.sin(a) * 6);
    ctx.moveTo(mx, 448 - Math.sin(a) * 4);
    ctx.lineTo(mx + ((m % 3) - 1) * 3, 480);
    ctx.stroke();
  }

  // Deep wrinkled chin clefts
  for (let ch = 0; ch < 3; ch++) {
    ctx.strokeStyle = 'rgba(10, 6, 7, 0.8)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(190 + ch * 12, 464 + ch * 12);
    ctx.quadraticCurveTo(256, 476 + ch * 12, 322 - ch * 12, 464 + ch * 12);
    ctx.stroke();
  }

  // Uneven decayed yellowed/blackened jagged needle fangs + bloody exposed gums
  const upperCount = 14;
  for (let i = 0; i < upperCount; i++) {
    if (i === 5 || i === 10) continue;
    const t = i / (upperCount - 1);
    const tx = 132 + t * 248;
    const curveY = 326 + Math.sin(t * Math.PI) * 14;
    const toothLen = 28 + (i % 2) * 13 + Math.sin(t * Math.PI) * 14;
    const halfW = 6.6;
    ctx.fillStyle = i % 3 === 0 ? '#74603f' : i % 3 === 1 ? '#b4a37d' : '#4a3824';
    ctx.beginPath();
    ctx.moveTo(tx - halfW, curveY);
    ctx.lineTo(tx + ((i % 3) - 1) * 2.8, curveY + toothLen);
    ctx.lineTo(tx + halfW, curveY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#120505';
    ctx.lineWidth = 1.9;
    ctx.stroke();
  }

  const lowerCount = 12;
  for (let i = 0; i < lowerCount; i++) {
    if (i === 2 || i === 8) continue;
    const t = i / (lowerCount - 1);
    const tx = 146 + t * 220;
    const curveY = 440 - Math.sin(t * Math.PI) * 6;
    const toothLen = 22 + (i % 2) * 11 + Math.sin(t * Math.PI) * 11;
    const halfW = 6.0;
    ctx.fillStyle = i % 2 === 0 ? '#695538' : '#a69470';
    ctx.beginPath();
    ctx.moveTo(tx - halfW, curveY);
    ctx.lineTo(tx + ((i % 2) - 0.5) * 3, curveY - toothLen);
    ctx.lineTo(tx + halfW, curveY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#100405';
    ctx.lineWidth = 1.7;
    ctx.stroke();
  }

  // Fresh glistening crimson blood smear around torn mouth & dripping down wrinkled chin
  const bloodSmear = ctx.createRadialGradient(256, 402, 12, 256, 416, 110);
  bloodSmear.addColorStop(0, 'rgba(116, 4, 8, 0.84)');
  bloodSmear.addColorStop(0.6, 'rgba(72, 2, 5, 0.52)');
  bloodSmear.addColorStop(1, 'rgba(48, 2, 5, 0)');
  ctx.fillStyle = bloodSmear;
  ctx.fillRect(126, 336, 260, 174);

  for (let d = 0; d < 32; d++) {
    const bx = 116 + Math.random() * 280;
    const by = 320 + Math.random() * 155;
    ctx.fillStyle = d % 2 === 0 ? 'rgba(114, 4, 8, 0.92)' : 'rgba(54, 1, 4, 0.92)';
    ctx.beginPath();
    ctx.arc(bx, by, 2 + Math.random() * 5.4, 0, Math.PI * 2);
    ctx.fill();
    if (d % 3 === 0) {
      ctx.fillRect(bx - 1.5, by, 3.2, 22 + Math.random() * 54);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** High-relief 3D wrinkle & scar bump map for the Entity's face (carves deep light-catching skin folds & cheek gashes!) */
export function createMonsterFaceBumpTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle leathery aged skin grain
  for (let i = 0; i < 1100; i++) {
    const v = 108 + Math.floor(Math.random() * 40);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 3, 3);
  }

  // Raised gaunt bony cheekbones, brow ridge & crooked nose bridge
  ctx.fillStyle = 'rgba(232, 232, 232, 0.65)';
  ctx.beginPath();
  ctx.ellipse(162, 266, 44, 19, -0.28, 0, Math.PI * 2);
  ctx.ellipse(350, 270, 44, 19, 0.28, 0, Math.PI * 2);
  ctx.ellipse(256, 250, 15, 44, 0, 0, Math.PI * 2);
  ctx.fill();

  // Deep recessed asymmetric eye sockets, hollow cheeks & gaping mouth
  ctx.fillStyle = '#0e0e0e';
  ctx.beginPath();
  ctx.ellipse(174, 212, 54, 44, -0.1, 0, Math.PI * 2);
  ctx.ellipse(338, 224, 50, 40, 0.1, 0, Math.PI * 2);
  ctx.ellipse(134, 306, 48, 66, 0.26, 0, Math.PI * 2);
  ctx.ellipse(378, 306, 48, 66, -0.26, 0, Math.PI * 2);
  ctx.ellipse(256, 386, 126, 62, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineCap = 'round';
  const carve = (draw: () => void, width: number) => {
    ctx.strokeStyle = '#0a0a0a';
    ctx.lineWidth = width;
    ctx.beginPath();
    draw();
    ctx.stroke();
  };

  for (let row = 0; row < 7; row++) {
    const fy = 66 + row * 15;
    const inset = row * 4;
    carve(() => {
      ctx.moveTo(106 + inset, fy + 8);
      ctx.bezierCurveTo(182, fy - 11, 330, fy - 11, 406 - inset, fy + 8);
    }, 5.2);
  }

  [236, 248, 256, 264, 276].forEach((gx, idx) => {
    carve(() => {
      ctx.moveTo(gx, 152);
      ctx.lineTo(gx + (idx - 2) * 4, 214);
    }, 4.2);
  });

  [
    [174, 212, -1],
    [338, 224, 1],
  ].forEach(([ex, ey, dir]) => {
    for (let cf = -3; cf <= 3; cf++) {
      carve(() => {
        ctx.moveTo(ex + dir * 38, ey + cf * 4.5);
        ctx.lineTo(ex + dir * 92, ey + cf * 16);
      }, 3.6);
    }
    [12, 23, 35].forEach((offset, bIdx) => {
      carve(() => {
        ctx.arc(ex, ey + offset - 2, 41 + bIdx * 6, Math.PI * 0.14, Math.PI * 0.86);
      }, 4.0);
    });
  });

  // Deep nasolabial folds + torn cheek rictus gashes
  carve(() => {
    ctx.moveTo(216, 272);
    ctx.quadraticCurveTo(150, 316, 128, 422);
    ctx.moveTo(296, 272);
    ctx.quadraticCurveTo(362, 316, 384, 422);
    ctx.moveTo(116, 334);
    ctx.quadraticCurveTo(86, 312, 64, 286);
    ctx.moveTo(396, 338);
    ctx.quadraticCurveTo(426, 314, 448, 290);
  }, 6.8);

  for (let m = 0; m < 22; m++) {
    const mx = 132 + (m / 21) * 248;
    carve(() => {
      ctx.moveTo(mx, 300);
      ctx.lineTo(mx, 330);
    }, 2.5);
  }

  const tex = new THREE.CanvasTexture(canvas);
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
