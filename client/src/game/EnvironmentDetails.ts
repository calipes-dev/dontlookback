import * as THREE from 'three';
import { CELL_SIZE, createRng, gridToWorld } from '@shared/mapGenerator';
import { GeneratedMap } from '@shared/types';
import { AmusementParkAnimHandles, buildOutdoorAmusementPark } from './AmusementParkBuilder';
import { enhanceHardSurfaceMaterial, enhanceWetSurfaceMaterial } from './HorrorShaders';
import {
  createBloodPoolTexture,
  createBloodWallStreakTexture,
  createChalkboardTexture,
  createMudPuddleTexture,
  createPersianRugTexture,
  createSpiderWebTexture,
  createWaterPuddleTexture,
} from './ProceduralTextures';

function makeMaterials() {
  const bloodPoolTex = createBloodPoolTexture();
  const bloodWallTex = createBloodWallStreakTexture();
  const webTex = createSpiderWebTexture();
  const rugTex = createPersianRugTexture();
  const chalkTex = createChalkboardTexture();
  const mudTex = createMudPuddleTexture();
  const waterTex = createWaterPuddleTexture();

  // Soft vertical-fade alpha gradient for pendant light cones (no harsh edges)
  const coneCanvas = document.createElement('canvas');
  coneCanvas.width = 64;
  coneCanvas.height = 128;
  const cctx = coneCanvas.getContext('2d')!;
  const cg = cctx.createLinearGradient(0, 0, 0, 128);
  cg.addColorStop(0, 'rgba(255,255,255,0.65)');
  cg.addColorStop(0.45, 'rgba(255,255,255,0.22)');
  cg.addColorStop(1, 'rgba(255,255,255,0)');
  cctx.fillStyle = cg;
  cctx.fillRect(0, 0, 64, 128);
  const coneAlphaTex = new THREE.CanvasTexture(coneCanvas);

  // Hard-surface PBR metals + Wet-surface PBR shaders for realistic reflections under dynamic lights
  return {
    darkMetal: enhanceHardSurfaceMaterial(
      new THREE.MeshStandardMaterial({ color: 0x2a2f36, metalness: 0.78, roughness: 0.36 })
    ),
    rustMetal: enhanceHardSurfaceMaterial(
      new THREE.MeshStandardMaterial({ color: 0x57301e, metalness: 0.56, roughness: 0.56 })
    ),
    copperPipe: enhanceHardSurfaceMaterial(
      new THREE.MeshStandardMaterial({ color: 0x7c462b, metalness: 0.74, roughness: 0.32 })
    ),
    archTrim: new THREE.MeshStandardMaterial({ color: 0x222022, metalness: 0.18, roughness: 0.78 }),
    woodDark: new THREE.MeshLambertMaterial({ color: 0x2a1d14 }),
    woodMid: new THREE.MeshLambertMaterial({ color: 0x4a3424 }),
    cork: new THREE.MeshLambertMaterial({ color: 0x6b4f34 }),
    paper: new THREE.MeshLambertMaterial({ color: 0xcbc4b8 }),
    cardboard: new THREE.MeshLambertMaterial({ color: 0x5d4732 }),
    redString: new THREE.MeshBasicMaterial({ color: 0xb91c1c }),
    redBox: new THREE.MeshLambertMaterial({ color: 0x6e1b1b }),
    jarGlass: new THREE.MeshStandardMaterial({
      color: 0x9ca996,
      roughness: 0.12,
      metalness: 0.25,
      transparent: true,
      opacity: 0.48,
    }),
    rubber: new THREE.MeshLambertMaterial({ color: 0x18181b }),
    wax: new THREE.MeshLambertMaterial({ color: 0xd8cdb9 }),
    bone: new THREE.MeshLambertMaterial({ color: 0xc9beab }),
    dollSkin: new THREE.MeshLambertMaterial({ color: 0x9b8b7f }),
    bulbWarm: new THREE.MeshBasicMaterial({ color: 0xffd28a }),
    furnaceGlow: new THREE.MeshBasicMaterial({ color: 0xff6b1a }),
    flame: new THREE.MeshBasicMaterial({ color: 0xffb347 }),
    crtScreen: new THREE.MeshBasicMaterial({ color: 0x183d28 }),
    crtGlow: new THREE.MeshBasicMaterial({ color: 0x4ade80 }),
    clockFace: new THREE.MeshLambertMaterial({ color: 0xcac6be }),
    beamWarm: new THREE.MeshBasicMaterial({
      color: 0xffd28a,
      alphaMap: coneAlphaTex,
      transparent: true,
      opacity: 0.09,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
    cable: new THREE.MeshLambertMaterial({ color: 0x141416 }),
    rope: new THREE.MeshLambertMaterial({ color: 0x4f3e2c }),
    bloodPool: enhanceWetSurfaceMaterial(
      new THREE.MeshStandardMaterial({
        map: bloodPoolTex,
        transparent: true,
        roughness: 0.12,
        metalness: 0.22,
        depthWrite: false,
      }),
      'blood'
    ),
    bloodWall: enhanceWetSurfaceMaterial(
      new THREE.MeshStandardMaterial({
        map: bloodWallTex,
        transparent: true,
        roughness: 0.18,
        metalness: 0.16,
        depthWrite: false,
      }),
      'blood'
    ),
    spiderWeb: new THREE.MeshBasicMaterial({
      map: webTex,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    persianRug: new THREE.MeshLambertMaterial({
      map: rugTex,
    }),
    chalkboard: new THREE.MeshLambertMaterial({
      map: chalkTex,
    }),
    mudPuddle: enhanceWetSurfaceMaterial(
      new THREE.MeshStandardMaterial({
        map: mudTex,
        transparent: true,
        roughness: 0.26,
        metalness: 0.14,
        depthWrite: false,
      }),
      'mud'
    ),
    waterPuddle: enhanceWetSurfaceMaterial(
      new THREE.MeshStandardMaterial({
        map: waterTex,
        transparent: true,
        roughness: 0.06,
        metalness: 0.68,
        depthWrite: false,
      }),
      'water'
    ),
  };
}

export type DetailMats = ReturnType<typeof makeMaterials>;

export interface ArticulatedCritter {
  mesh: THREE.Group;
  kind: 'spider' | 'roach' | 'worm';
  cx: number;
  cz: number;
  phase: number;
  speed: number;
  legs?: THREE.Group[];
  antennae?: THREE.Object3D[];
  segments?: THREE.Mesh[];
}

/** Realistic 8-legged articulated spider with glossy abdomen & red hourglass marking */
export function buildRealisticSpider(): { group: THREE.Group; legs: THREE.Group[] } {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x141213, roughness: 0.35, metalness: 0.2 });
  const redMarkMat = new THREE.MeshBasicMaterial({ color: 0x991b1b });

  // Abdomen + Cephalothorax
  const abdomen = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), bodyMat);
  abdomen.scale.set(0.95, 0.85, 1.28);
  abdomen.position.set(0, 0.046, -0.045);
  g.add(abdomen);

  const mark = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.005, 0.028), redMarkMat);
  mark.position.set(0, 0.088, -0.045);
  g.add(mark);

  const thorax = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), bodyMat);
  thorax.scale.set(0.95, 0.8, 1.1);
  thorax.position.set(0, 0.038, 0.028);
  g.add(thorax);

  // Tiny glossy eyes
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xdc2626 });
  [-0.011, 0.011, -0.004, 0.004].forEach((ex, idx) => {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(idx < 2 ? 0.004 : 0.0055, 5, 5), eyeMat);
    eye.position.set(ex, 0.044, 0.058);
    g.add(eye);
  });

  // 8 jointed legs (4 left, 4 right)
  const legs: THREE.Group[] = [];
  const zOffsets = [0.04, 0.018, -0.006, -0.03];
  const spreadAngles = [0.65, 0.22, -0.22, -0.68];

  for (const side of [-1, 1]) {
    zOffsets.forEach((zo, idx) => {
      const legRoot = new THREE.Group();
      legRoot.position.set(side * 0.022, 0.038, zo);
      legRoot.rotation.y = side * spreadAngles[idx];

      // Femur (angled up & out)
      const femur = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0038, 0.085, 5), bodyMat);
      femur.position.set(side * 0.034, 0.024, 0);
      femur.rotation.z = -side * 1.05;
      legRoot.add(femur);

      // Tibia/tarsus (angled down to floor)
      const tibia = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0018, 0.11, 5), bodyMat);
      tibia.position.set(side * 0.086, -0.005, 0);
      tibia.rotation.z = side * 0.36;
      legRoot.add(tibia);

      g.add(legRoot);
      legs.push(legRoot);
    });
  }

  return { group: g, legs };
}

/** Realistic glossy chitinous cockroach with pronotum, 6 scuttling legs & 2 twitching antennae */
export function buildRealisticCockroach(): {
  group: THREE.Group;
  legs: THREE.Group[];
  antennae: THREE.Object3D[];
} {
  const g = new THREE.Group();
  const shellMat = new THREE.MeshStandardMaterial({
    color: 0x3b1f10,
    roughness: 0.24,
    metalness: 0.22,
  });
  const legMat = new THREE.MeshStandardMaterial({ color: 0x261309, roughness: 0.45 });

  // Segmented flattened wing carapace
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), shellMat);
  body.scale.set(0.76, 0.32, 1.85);
  body.position.set(0, 0.022, -0.01);
  g.add(body);

  // Pronotum shield
  const pronotum = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 6), legMat);
  pronotum.scale.set(0.9, 0.36, 0.85);
  pronotum.position.set(0, 0.024, 0.052);
  g.add(pronotum);

  // 2 long curved twitching antennae
  const antennae: THREE.Object3D[] = [];
  for (const side of [-1, 1]) {
    const antPivot = new THREE.Group();
    antPivot.position.set(side * 0.01, 0.024, 0.072);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.0014, 0.0006, 0.095, 4), legMat);
    ant.rotation.x = Math.PI / 2 - 0.18;
    ant.rotation.z = -side * 0.32;
    ant.position.set(side * 0.016, 0.008, 0.045);
    antPivot.add(ant);
    g.add(antPivot);
    antennae.push(antPivot);
  }

  // 6 spiny scuttling legs
  const legs: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    [0.032, 0.0, -0.034].forEach((zo, idx) => {
      const legRoot = new THREE.Group();
      legRoot.position.set(side * 0.02, 0.018, zo);
      legRoot.rotation.y = side * (0.4 - idx * 0.4);
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0014, 0.055, 4), legMat);
      seg.rotation.z = side * 1.15;
      seg.position.set(side * 0.024, -0.005, 0);
      legRoot.add(seg);
      g.add(legRoot);
      legs.push(legRoot);
    });
  }

  return { group: g, legs, antennae };
}

/** Realistic 7-segment glistening earthworm with clitellum ring for peristaltic wave animation */
export function buildRealisticWorm(): { group: THREE.Group; segments: THREE.Mesh[] } {
  const g = new THREE.Group();
  const wormMat = new THREE.MeshStandardMaterial({
    color: 0x8d524c,
    roughness: 0.22,
    metalness: 0.08,
  });
  const clitellumMat = new THREE.MeshStandardMaterial({
    color: 0xa86b60,
    roughness: 0.28,
  });

  const segments: THREE.Mesh[] = [];
  for (let i = 0; i < 7; i++) {
    const taper = i === 0 || i === 6 ? 0.72 : 1.0;
    const seg = new THREE.Mesh(
      new THREE.SphereGeometry(0.015 * taper, 7, 6),
      i === 2 ? clitellumMat : wormMat
    );
    seg.scale.set(0.95, 0.82, 1.55);
    seg.position.set(0, 0.012, (i - 3) * 0.032);
    g.add(seg);
    segments.push(seg);
  }

  return { group: g, segments };
}

/** Cork pinboard with polaroid photos and red connecting strings */
export function buildPinboard(mats: DetailMats): THREE.Group {
  const g = new THREE.Group();
  const board = new THREE.Mesh(new THREE.BoxGeometry(2.05, 1.32, 0.06), mats.cork);
  g.add(board);

  const top = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.08, 0.09), mats.woodDark);
  top.position.y = 0.68;
  const bot = top.clone();
  bot.position.y = -0.68;
  const left = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.44, 0.09), mats.woodDark);
  left.position.x = -1.04;
  const right = left.clone();
  right.position.x = 1.04;
  g.add(top, bot, left, right);

  const pins: [number, number][] = [
    [-0.72, 0.34], [-0.28, 0.42], [0.18, 0.36], [0.64, 0.25],
    [-0.58, -0.05], [-0.08, 0.04], [0.42, -0.08], [-0.36, -0.38], [0.22, -0.4],
  ];

  pins.forEach(([px, py], i) => {
    const card = new THREE.Mesh(
      new THREE.BoxGeometry(0.2 + (i % 3) * 0.03, 0.24, 0.015),
      mats.paper
    );
    card.position.set(px, py, 0.04);
    card.rotation.z = (((i * 7) % 5) - 2) * 0.045;
    g.add(card);

    const photo = new THREE.Mesh(
      new THREE.BoxGeometry(0.15, 0.14, 0.018),
      new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0x262120 : 0x3b2c2a })
    );
    photo.position.set(px, py + 0.025, 0.042);
    photo.rotation.z = card.rotation.z;
    g.add(photo);

    const tack = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), mats.redString);
    tack.position.set(px, py + 0.09, 0.055);
    g.add(tack);
  });

  const edges: [number, number][] = [
    [0, 1], [1, 2], [2, 3], [0, 4], [4, 5], [5, 6], [6, 3],
    [1, 5], [4, 7], [7, 8], [8, 6], [5, 8],
  ];
  edges.forEach(([a, b]) => {
    const [ax, ay] = pins[a];
    const [bx, by] = pins[b];
    const len = Math.hypot(bx - ax, by - ay);
    const stringMesh = new THREE.Mesh(new THREE.BoxGeometry(len, 0.008, 0.008), mats.redString);
    stringMesh.position.set((ax + bx) / 2, (ay + by) / 2, 0.056);
    stringMesh.rotation.z = Math.atan2(by - ay, bx - ax);
    g.add(stringMesh);
  });

  return g;
}

/** Workshop chalkboard with white chalk schematics (ref images 2 & 4) */
export function buildChalkboard(mats: DetailMats): THREE.Group {
  const g = new THREE.Group();
  const panel = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.2, 0.05), mats.chalkboard);
  const frameTop = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.07, 0.08), mats.woodDark);
  frameTop.position.y = 0.62;
  const frameBot = frameTop.clone();
  frameBot.position.y = -0.62;
  g.add(panel, frameTop, frameBot);
  return g;
}

/** Glowing iron basement furnace / boiler with copper pipes (ref image 6) */
export function buildFurnaceBoiler(mats: DetailMats): THREE.Group {
  const g = new THREE.Group();
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.56, 1.85, 14), mats.rustMetal);
  drum.position.y = 0.925;
  g.add(drum);

  const grate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.08), mats.furnaceGlow);
  grate.position.set(0, 0.72, 0.54);
  g.add(grate);

  // Grate bars over orange glow
  for (let b = -3; b <= 3; b++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.25, 0.1), mats.darkMetal);
    bar.position.set(b * 0.055, 0.72, 0.55);
    g.add(bar);
  }

  // Top exhaust pipes
  const pipeL = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.4, 8), mats.copperPipe);
  pipeL.position.set(-0.22, 2.45, 0);
  const pipeR = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.4, 8), mats.copperPipe);
  pipeR.position.set(0.24, 2.45, 0.08);
  g.add(pipeL, pipeR);

  return g;
}

/** Angled 6-bulb surgical/operating lamp (ref image 1) */
export function buildSurgicalLamp(mats: DetailMats): THREE.Group {
  const g = new THREE.Group();
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.95, 6), mats.darkMetal);
  arm.position.y = -0.45;
  arm.rotation.z = 0.35;
  g.add(arm);

  const head = new THREE.Group();
  head.position.set(0.24, -0.88, 0);
  head.rotation.z = -0.55;

  const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.22, 0.12, 14), mats.darkMetal);
  head.add(dish);

  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const bulb = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.02, 8), mats.bulbWarm);
    bulb.position.set(Math.cos(a) * 0.15, -0.06, Math.sin(a) * 0.15);
    head.add(bulb);
  }
  const cone = new THREE.Mesh(new THREE.ConeGeometry(1.45, 2.4, 14, 1, true), mats.beamWarm);
  cone.position.y = -1.25;
  head.add(cone);

  g.add(head);
  return g;
}

/** Spinning industrial ceiling fan (ref image 3) */
export function buildCeilingFan(mats: DetailMats): THREE.Group {
  const g = new THREE.Group();
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.35, 6), mats.darkMetal);
  rod.position.y = -0.175;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.08, 10), mats.rustMetal);
  hub.position.y = -0.36;
  g.add(rod, hub);

  const blades = new THREE.Group();
  blades.position.y = -0.36;
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.02, 0.12), mats.woodDark);
    const a = (i / 4) * Math.PI * 2;
    blade.position.set(Math.cos(a) * 0.44, 0, Math.sin(a) * 0.44);
    blade.rotation.y = -a;
    blades.add(blade);
  }
  g.add(blades);
  g.userData.blades = blades;
  return g;
}

/** Pendant lamp with warm additive volumetric cone */
export function buildPendantLamp(
  mats: DetailMats,
  dropLen = 0.72,
  coneHeight = 2.6,
  coneRadius = 1.65,
  withPointLight = false
): THREE.Group {
  const g = new THREE.Group();
  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, dropLen, 6), mats.cable);
  cord.position.y = -dropLen / 2;
  g.add(cord);

  const shadeMat = mats.darkMetal.clone();
  shadeMat.side = THREE.DoubleSide;
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.18, 12, 1, true), shadeMat);
  shade.position.y = -dropLen - 0.05;
  g.add(shade);

  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), mats.bulbWarm);
  bulb.position.y = -dropLen - 0.12;
  g.add(bulb);

  const cone = new THREE.Mesh(
    new THREE.ConeGeometry(coneRadius, coneHeight, 16, 1, true),
    mats.beamWarm
  );
  cone.position.y = -dropLen - 0.12 - coneHeight / 2;
  g.add(cone);

  if (withPointLight) {
    const pt = new THREE.PointLight(0xffbe6b, 3.4, 11, 1.45);
    pt.position.y = -dropLen - 0.25;
    g.add(pt);
  }
  return g;
}

/** Cluttered desk / workbench with CRT computer, jars, red toolbox */
export function buildWorkbenchClutter(mats: DetailMats, withCRT: boolean): THREE.Group {
  const g = new THREE.Group();
  const top = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 0.78), mats.woodMid);
  top.position.y = 0.84;
  g.add(top);

  [
    [-1.0, -0.32], [1.0, -0.32], [-1.0, 0.32], [1.0, 0.32],
  ].forEach(([lx, lz]) => {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.84, 0.07), mats.woodDark);
    leg.position.set(lx, 0.42, lz);
    g.add(leg);
  });

  if (withCRT) {
    const monitor = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.4, 0.42), mats.paper);
    monitor.position.set(0.45, 1.08, -0.05);
    const screen = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.28, 0.02), mats.crtScreen);
    screen.position.set(0.45, 1.1, 0.165);
    const line1 = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.022, 0.025), mats.crtGlow);
    line1.position.set(0.41, 1.16, 0.17);
    const line2 = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.018, 0.025), mats.crtGlow);
    line2.position.set(0.38, 1.1, 0.17);
    const kb = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.03, 0.15), mats.paper);
    kb.position.set(0.45, 0.895, 0.24);
    g.add(monitor, screen, line1, line2, kb);
  } else {
    const tb = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.24, 0.24), mats.redBox);
    tb.position.set(-0.55, 1.0, 0.06);
    tb.rotation.y = 0.18;
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 0.04), mats.darkMetal);
    handle.position.set(-0.55, 1.14, 0.06);
    g.add(tb, handle);
  }

  for (let i = 0; i < 4; i++) {
    const jar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05 + (i % 2) * 0.018, 0.055, 0.16 + (i % 3) * 0.05, 8),
      mats.jarGlass
    );
    jar.position.set(-0.1 + i * 0.16, 0.96, -0.2);
    g.add(jar);
  }

  for (let p = 0; p < 3; p++) {
    const sheet = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.01, 0.32), mats.paper);
    sheet.position.set(-0.2 + p * 0.03, 0.89 + p * 0.012, 0.18);
    sheet.rotation.y = (p - 1) * 0.22;
    g.add(sheet);
  }

  return g;
}

/** Shelf unit stacked with jars and cardboard boxes */
export function buildClutterShelf(mats: DetailMats): THREE.Group {
  const g = new THREE.Group();
  for (const [lx, lz] of [[-0.78, -0.22], [0.78, -0.22], [-0.78, 0.22], [0.78, 0.22]]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.25, 0.05), mats.darkMetal);
    post.position.set(lx, 1.125, lz);
    g.add(post);
  }
  [0.2, 0.78, 1.38, 1.95].forEach((y, lvl) => {
    const plank = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.04, 0.48), mats.woodMid);
    plank.position.y = y;
    g.add(plank);

    if (lvl % 2 === 0) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.32, 0.34), mats.cardboard);
      box.position.set(-0.42, y + 0.18, 0);
      box.rotation.y = 0.08;
      g.add(box);
      const box2 = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.26, 0.3), mats.cardboard);
      box2.position.set(0.38, y + 0.15, 0.02);
      g.add(box2);
    } else {
      for (let j = 0; j < 4; j++) {
        const jar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.22, 8), mats.jarGlass);
        jar.position.set(-0.55 + j * 0.34, y + 0.13, 0);
        g.add(jar);
      }
    }
  });
  return g;
}

/** Hanging creepy doll head cluster on ropes */
export function buildHangingDolls(mats: DetailMats): THREE.Group {
  const g = new THREE.Group();
  const offsets: [number, number, number][] = [
    [-0.24, 0.85, 0.08],
    [0.05, 1.15, -0.06],
    [0.28, 0.74, 0.12],
  ];
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x090808 });
  offsets.forEach(([ox, drop, oz]) => {
    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, drop, 5), mats.rope);
    rope.position.set(ox, -drop / 2, oz);
    g.add(rope);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), mats.dollSkin);
    head.scale.set(0.92, 1.08, 0.92);
    head.position.set(ox, -drop - 0.07, oz);
    g.add(head);

    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), eyeMat);
    eyeL.position.set(ox - 0.036, -drop - 0.06, oz + 0.095);
    const eyeR = eyeL.clone();
    eyeR.position.x = ox + 0.036;
    g.add(eyeL, eyeR);
  });
  return g;
}

/** Flickering candle cluster + optional bone skull */
export function buildCandleCluster(mats: DetailMats, withSkull = true): THREE.Group {
  const g = new THREE.Group();
  [[-0.08, 0.22, 0.02], [0.04, 0.3, -0.04], [0.14, 0.17, 0.05]].forEach(([cx, h, cz]) => {
    const wax = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, h, 8), mats.wax);
    wax.position.set(cx, h / 2, cz);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.055, 6), mats.flame);
    flame.position.set(cx, h + 0.03, cz);
    g.add(wax, flame);
  });

  if (withSkull) {
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.105, 10, 8), mats.bone);
    skull.scale.set(0.9, 1.0, 1.06);
    skull.position.set(-0.26, 0.1, 0.04);
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.09), mats.bone);
    jaw.position.set(-0.26, 0.045, 0.1);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x050507 });
    const sL = new THREE.Mesh(new THREE.SphereGeometry(0.024, 6, 6), eyeMat);
    sL.position.set(-0.295, 0.105, 0.135);
    const sR = sL.clone();
    sR.position.x = -0.225;
    g.add(skull, jaw, sL, sR);
  }
  return g;
}

/** Stacked rubber tires */
export function buildTireStack(mats: DetailMats): THREE.Group {
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const tire = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.11, 8, 16), mats.rubber);
    tire.rotation.x = Math.PI / 2;
    tire.position.set(i === 2 ? 0.08 : 0, 0.11 + i * 0.2, i === 2 ? -0.05 : 0);
    g.add(tire);
  }
  return g;
}

/** Wall clock */
export function buildWallClock(mats: DetailMats): THREE.Group {
  const g = new THREE.Group();
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.06, 18), mats.darkMetal);
  rim.rotation.x = Math.PI / 2;
  const face = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.065, 18), mats.clockFace);
  face.rotation.x = Math.PI / 2;
  const hHand = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.13, 0.072), mats.darkMetal);
  hHand.position.set(-0.04, 0.03, 0.005);
  hHand.rotation.z = 0.7;
  const mHand = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.18, 0.074), mats.darkMetal);
  mHand.position.set(0.05, 0.06, 0.008);
  mHand.rotation.z = -0.65;
  g.add(rim, face, hHand, mHand);
  return g;
}

/** Populate the procedural match map with realistic rooms, instanced blood/mud/water & outdoor Amusement Park */
export function populateEnvironmentDetails(
  worldGroup: THREE.Group,
  map: GeneratedMap,
  isMobile = false
): { fans: THREE.Group[]; parkAnims: AmusementParkAnimHandles | null } {
  const mats = makeMaterials();
  const rng = createRng(map.seed + 777);
  const fans: THREE.Group[] = [];
  let parkAnims: AmusementParkAnimHandles | null = null;
  const theme = map.theme;

  const hasDividingRiver = theme === 'hospital' || theme === 'school';

  // Dedicated True Outdoor Moonlit Amusement Park (ZERO indoor walls/clutter!)
  if (theme === 'amusement_park') {
    parkAnims = buildOutdoorAmusementPark(worldGroup, map, isMobile);
  } else {
    // Theme-specific overhead fixtures (thinned on mobile to keep draw calls ultra-low!)
    const lightStride = isMobile ? 4 : 2;
    map.lights.forEach((l, idx) => {
      // Never float indoor ceiling lamps over the open-sky dividing river valley!
      if (hasDividingRiver && Math.abs(l.z) < 10.2) return;
      if (theme === 'underground' && idx % lightStride === 0) {
        const fan = buildCeilingFan(mats);
        fan.position.set(l.x + 1.1, 3.5, l.z - 0.8);
        worldGroup.add(fan);
        fans.push(fan);
      }
      if (l.broken) return;
      if (theme === 'hospital' && idx % lightStride === 0) {
        const surg = buildSurgicalLamp(mats);
        surg.position.set(l.x, 3.5, l.z);
        surg.rotation.y = idx * 1.1;
        worldGroup.add(surg);
      } else if (theme === 'school' && idx % lightStride === 0) {
        const lamp = buildPendantLamp(mats, 0.55, 2.7, 1.8, false);
        lamp.position.set(l.x, 3.5, l.z);
        worldGroup.add(lamp);
      }
    });
  }

  // Batch ALL repeated decals & indoor clutter via InstancedMesh (~900 draw calls -> ~10 draw calls!)
  const mudMatrices: THREE.Matrix4[] = [];
  const waterMatrices: THREE.Matrix4[] = [];
  const bloodMatrices: THREE.Matrix4[] = [];
  const beamMatrices: THREE.Matrix4[] = [];
  const grateMatrices: THREE.Matrix4[] = [];
  const rugMatrices: THREE.Matrix4[] = [];
  const cableMatrices: THREE.Matrix4[] = [];
  const webMatrices: THREE.Matrix4[] = [];
  const pipeMatrices: THREE.Matrix4[] = [];
  const paperMatrices: THREE.Matrix4[] = [];
  const bloodWallMatrices: THREE.Matrix4[] = [];
  const railMatrices: THREE.Matrix4[] = [];
  // Procedural architecture InstancedMesh batches (pilasters, ceiling crown cornices, wall junction conduits)
  const pilasterMatrices: THREE.Matrix4[] = [];
  const pilasterCapMatrices: THREE.Matrix4[] = [];
  const corniceMatrices: THREE.Matrix4[] = [];
  const conduitMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  const webGeo = new THREE.PlaneGeometry(1.35, 1.35);
  const rugGeo = new THREE.PlaneGeometry(2.6, 1.85);
  const beamGeo = new THREE.BoxGeometry(CELL_SIZE, 0.18, 0.22);

  let furnacesPlaced = 0;

  for (let gz = 1; gz < map.gridHeight - 1; gz++) {
    const inOpenRiverValley = hasDividingRiver && gz >= 15 && gz <= 19;
    for (let gx = 1; gx < map.gridWidth - 1; gx++) {
      if (map.grid[gz][gx] !== 'floor') continue;
      const c = gridToWorld(gx, gz);
      const r = rng();

      // Collect glossy Mud & reflective Water puddles for InstancedMesh batching!
      const surf = map.surfaces[gz]?.[gx];
      if (surf === 'mud') {
        dummy.position.set(c.x, 0.014, c.z);
        dummy.rotation.set(-Math.PI / 2, 0, rng() * Math.PI * 2);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mudMatrices.push(dummy.matrix.clone());
      } else if (surf === 'water' && !(theme === 'amusement_park' && gz >= 16 && gz <= 18)) {
        dummy.position.set(c.x, 0.016, c.z);
        dummy.rotation.set(-Math.PI / 2, 0, rng() * Math.PI * 2);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        waterMatrices.push(dummy.matrix.clone());
      }

      // Blood spoils & glossy splatter puddles (batched, never floating on flowing river!)
      const bloodChance = theme === 'hospital' ? 0.24 : theme === 'underground' ? 0.16 : 0.06;
      if (r < bloodChance && surf !== 'river') {
        const scale = 0.65 + rng() * 1.05;
        dummy.position.set(c.x + (rng() - 0.5) * 1.9, 0.013, c.z + (rng() - 0.5) * 1.9);
        dummy.rotation.set(-Math.PI / 2, 0, rng() * Math.PI * 2);
        dummy.scale.set(scale, scale, 1);
        dummy.updateMatrix();
        bloodMatrices.push(dummy.matrix.clone());
      }

      // Skip all indoor ceiling beams, indoor spider webs & room clutter on Outdoor Park or Open-Sky River Valley!
      if (theme === 'amusement_park' || inOpenRiverValley) continue;

      // Procedural overhead structural ceiling ribs / I-beams across all indoor themes
      if (gz % 2 === 0 && gx % 2 === 0) {
        dummy.position.set(c.x, 3.41, c.z);
        dummy.rotation.set(0, theme === 'hospital' ? Math.PI / 2 : 0, 0);
        dummy.scale.set(1, theme === 'underground' ? 1.25 : 1, 1);
        dummy.updateMatrix();
        beamMatrices.push(dummy.matrix.clone());
      }

      if (theme === 'underground' && r > 0.2 && r < 0.28) {
        dummy.position.set(c.x, 0.012, c.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        grateMatrices.push(dummy.matrix.clone());
      }

      if (theme === 'school' && r > 0.28 && r < 0.34) {
        dummy.position.set(c.x, 0.015, c.z);
        dummy.rotation.set(-Math.PI / 2, 0, (rng() - 0.5) * 0.25);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        rugMatrices.push(dummy.matrix.clone());
      }

      if (theme === 'underground' && r > 0.34 && r < 0.43) {
        dummy.position.set(c.x, 0.016, c.z);
        dummy.rotation.set(0, rng() * Math.PI, Math.PI / 2);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        cableMatrices.push(dummy.matrix.clone());
      }

      const wallNorth = map.grid[gz - 1][gx] === 'wall';
      const wallSouth = map.grid[gz + 1][gx] === 'wall';
      const wallWest = map.grid[gz][gx - 1] === 'wall';
      const wallEast = map.grid[gz][gx + 1] === 'wall';

      // Procedural architectural wall pilasters & crown cornice trim along corridor edges
      const pilasterStep = isMobile ? 3 : 2;
      if ((gx + gz) % pilasterStep === 0) {
        const pushPilaster = (px: number, pz: number, rotY: number) => {
          dummy.position.set(px, 1.75, pz);
          dummy.rotation.set(0, rotY, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          pilasterMatrices.push(dummy.matrix.clone());

          // Chamfered architectural capital & base plinth
          dummy.position.set(px, 3.32, pz);
          dummy.scale.set(1.38, 1, 1.38);
          dummy.updateMatrix();
          pilasterCapMatrices.push(dummy.matrix.clone());

          dummy.position.set(px, 0.18, pz);
          dummy.scale.set(1.32, 1.25, 1.32);
          dummy.updateMatrix();
          pilasterCapMatrices.push(dummy.matrix.clone());
        };

        if (wallNorth) {
          pushPilaster(c.x - CELL_SIZE * 0.45, c.z - CELL_SIZE * 0.47, 0);
        } else if (wallSouth) {
          pushPilaster(c.x + CELL_SIZE * 0.45, c.z + CELL_SIZE * 0.47, Math.PI);
        }
        if (wallWest) {
          pushPilaster(c.x - CELL_SIZE * 0.47, c.z + CELL_SIZE * 0.45, Math.PI / 2);
        } else if (wallEast) {
          pushPilaster(c.x + CELL_SIZE * 0.47, c.z - CELL_SIZE * 0.45, -Math.PI / 2);
        }
      }

      // Ceiling crown molding cornice along exposed north/west walls
      if (!isMobile || (gx + gz) % 2 === 0) {
        if (wallNorth) {
          dummy.position.set(c.x, 3.41, c.z - CELL_SIZE * 0.47);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          corniceMatrices.push(dummy.matrix.clone());
        }
        if (wallWest) {
          dummy.position.set(c.x - CELL_SIZE * 0.47, 3.41, c.z);
          dummy.rotation.set(0, Math.PI / 2, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          corniceMatrices.push(dummy.matrix.clone());
        }
      }

      const webChance = isMobile ? 0.16 : 0.36;
      if (wallNorth && wallWest && rng() < webChance) {
        dummy.position.set(c.x - CELL_SIZE * 0.36, 2.9, c.z - CELL_SIZE * 0.36);
        dummy.rotation.set(0, Math.PI / 4, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        webMatrices.push(dummy.matrix.clone());
      } else if (wallNorth && wallEast && rng() < webChance) {
        dummy.position.set(c.x + CELL_SIZE * 0.36, 2.9, c.z - CELL_SIZE * 0.36);
        dummy.rotation.set(0, -Math.PI / 4, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        webMatrices.push(dummy.matrix.clone());
      }

      // Check if cell is near any furniture/hiding spot/shrine/chair/pallet/exit before placing floor clutter
      const isOccupied =
        Math.hypot(c.x - map.exitPosition.x, c.z - map.exitPosition.z) < 2.5 ||
        map.exitGates.some((g) => Math.hypot(g.x - c.x, g.z - c.z) < 2.6) ||
        map.shrines.some((s) => Math.hypot(s.x - c.x, s.z - c.z) < 2.2) ||
        map.chairs.some((ch) => Math.hypot(ch.x - c.x, ch.z - c.z) < 2.0) ||
        map.pallets.some((pl) => Math.hypot(pl.x - c.x, pl.z - c.z) < 2.0) ||
        map.props.some((p) => Math.hypot(p.x - c.x, p.z - c.z) < 1.8) ||
        map.hidingSpots.some((h) => Math.hypot(h.x - c.x, h.z - c.z) < 1.8);

      // Organized corner props tailored to each location theme (lean count for high FPS!)
      const clutterChance = isMobile ? 0.1 : 0.22;
      if (!isOccupied && wallNorth && wallWest && rng() < clutterChance) {
        if (theme === 'underground') {
          const crtDesk = buildWorkbenchClutter(mats, true);
          crtDesk.scale.set(0.72, 0.9, 0.72);
          crtDesk.position.set(c.x - CELL_SIZE * 0.22, 0, c.z - CELL_SIZE * 0.26);
          worldGroup.add(crtDesk);
        } else if (theme === 'hospital') {
          const ivStand = new THREE.Group();
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.85, 6), mats.darkMetal);
          pole.position.y = 0.925;
          const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.04, 8), mats.darkMetal);
          base.position.y = 0.02;
          const bag = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.05), mats.jarGlass);
          bag.position.set(0.12, 1.68, 0);
          ivStand.add(pole, base, bag);
          ivStand.position.set(c.x - CELL_SIZE * 0.32, 0, c.z - CELL_SIZE * 0.32);
          worldGroup.add(ivStand);
        } else {
          const candles = buildCandleCluster(mats, rng() < 0.65);
          candles.position.set(c.x - CELL_SIZE * 0.34, 0, c.z - CELL_SIZE * 0.34);
          candles.rotation.y = Math.PI / 4;
          worldGroup.add(candles);
        }
      } else if (!isOccupied && wallSouth && wallEast && theme === 'underground' && rng() < 0.22) {
        const tires = buildTireStack(mats);
        tires.position.set(c.x + CELL_SIZE * 0.3, 0, c.z + CELL_SIZE * 0.3);
        worldGroup.add(tires);
      } else if (furnacesPlaced < 2 && !isOccupied && wallNorth && theme === 'underground' && rng() < 0.16) {
        const furnace = buildFurnaceBoiler(mats);
        furnace.position.set(c.x, 0, c.z - CELL_SIZE * 0.34);
        worldGroup.add(furnace);
        furnacesPlaced++;
      }

      // Batched ceiling pipes & scattered papers (zero draw-call bloat!)
      if (!isMobile && gx % 3 === 0 && gz % 3 === 0) {
        const r2 = rng();
        if (r2 < 0.3) {
          dummy.position.set(c.x, 3.3, c.z);
          dummy.rotation.set(0, 0, Math.PI / 2);
          dummy.scale.set(1, 1.4, 1);
          dummy.updateMatrix();
          pipeMatrices.push(dummy.matrix.clone());
        } else if (r2 < 0.4 && (wallNorth || wallSouth)) {
          const dolls = buildHangingDolls(mats);
          dolls.position.set(c.x, 3.48, c.z + (wallNorth ? -1.1 : 1.1));
          dolls.rotation.y = rng() * Math.PI * 2;
          worldGroup.add(dolls);
        } else if (r2 < 0.65 && !isOccupied) {
          for (let p = 0; p < 3; p++) {
            dummy.position.set(c.x + (p - 1) * 0.38, 0.014, c.z + (rng() - 0.5) * 0.6);
            dummy.rotation.set(0, rng() * Math.PI, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            paperMatrices.push(dummy.matrix.clone());
          }
        }
      }
    }
  }

  // Wall details (Indoor maps only — batched into InstancedMeshes!)
  if (theme !== 'amusement_park') {
    let pinboardsPlaced = 0;
    let chalkboardsPlaced = 0;
    let clocksPlaced = 0;

    for (let gz = 1; gz < map.gridHeight - 1; gz++) {
      for (let gx = 1; gx < map.gridWidth - 1; gx++) {
        if (map.grid[gz][gx] !== 'wall') continue;
        if (map.grid[gz + 1][gx] !== 'floor') continue;
        const c = gridToWorld(gx, gz);
        const r = rng();

        if (r < (isMobile ? 0.06 : 0.12)) {
          dummy.position.set(c.x + (rng() - 0.5) * 1.2, 1.35 + rng() * 0.5, c.z + CELL_SIZE / 2 + 0.025);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          bloodWallMatrices.push(dummy.matrix.clone());
        } else if (!isMobile && r < 0.25) {
          if (theme === 'hospital') {
            dummy.position.set(c.x, 1.05, c.z + CELL_SIZE / 2 + 0.05);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            railMatrices.push(dummy.matrix.clone());
          } else {
            dummy.position.set(c.x, theme === 'underground' ? 1.45 : 2.65, c.z + CELL_SIZE / 2 + 0.08);
            dummy.rotation.set(0, 0, Math.PI / 2);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            pipeMatrices.push(dummy.matrix.clone());
          }
        } else if (r > 0.56 && r < 0.68) {
          // Hard-surface steel electrical conduit / junction box mounted on wall
          dummy.position.set(c.x + (rng() - 0.5) * 0.9, 1.68, c.z + CELL_SIZE / 2 + 0.065);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          conduitMatrices.push(dummy.matrix.clone());
        } else if (pinboardsPlaced < 3 && r < 0.34) {
          const pb = buildPinboard(mats);
          pb.position.set(c.x, 1.85, c.z + CELL_SIZE / 2 + 0.04);
          worldGroup.add(pb);
          pinboardsPlaced++;
        } else if (chalkboardsPlaced < 3 && r < 0.42) {
          const cb = buildChalkboard(mats);
          cb.position.set(c.x, 1.88, c.z + CELL_SIZE / 2 + 0.04);
          worldGroup.add(cb);
          chalkboardsPlaced++;
        } else if (clocksPlaced < 4 && r > 0.88) {
          const clock = buildWallClock(mats);
          clock.position.set(c.x, 2.35, c.z + CELL_SIZE / 2 + 0.04);
          worldGroup.add(clock);
          clocksPlaced++;
        }
      }
    }
  }

  // Commit ALL InstancedMesh batches (~1,300 architectural & clutter objects -> ~15 draw calls total!)
  const addBatch = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[]) => {
    if (list.length === 0) return;
    const inst = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.matrixAutoUpdate = false;
    inst.updateMatrix();
    worldGroup.add(inst);
  };
  addBatch(new THREE.PlaneGeometry(3.4, 3.4), mats.mudPuddle, mudMatrices);
  addBatch(new THREE.PlaneGeometry(3.5, 3.5), mats.waterPuddle, waterMatrices);
  addBatch(new THREE.PlaneGeometry(1.5, 1.5), mats.bloodPool, bloodMatrices);
  addBatch(beamGeo, theme === 'underground' ? mats.darkMetal : mats.woodDark, beamMatrices);
  addBatch(new THREE.BoxGeometry(0.95, 0.02, 0.65), mats.darkMetal, grateMatrices);
  addBatch(rugGeo, mats.persianRug, rugMatrices);
  addBatch(new THREE.CylinderGeometry(0.014, 0.014, 2.8, 5), mats.cable, cableMatrices);
  addBatch(webGeo, mats.spiderWeb, webMatrices);
  addBatch(new THREE.CylinderGeometry(0.052, 0.052, CELL_SIZE, 6), mats.copperPipe, pipeMatrices);
  addBatch(new THREE.BoxGeometry(0.22, 0.008, 0.3), mats.paper, paperMatrices);
  addBatch(new THREE.PlaneGeometry(1.4, 1.55), mats.bloodWall, bloodWallMatrices);
  addBatch(new THREE.BoxGeometry(CELL_SIZE, 0.11, 0.08), mats.woodMid, railMatrices);
  // Procedural architecture batches
  addBatch(new THREE.BoxGeometry(0.22, 3.46, 0.18), mats.archTrim, pilasterMatrices);
  addBatch(new THREE.BoxGeometry(0.24, 0.18, 0.2), mats.darkMetal, pilasterCapMatrices);
  addBatch(new THREE.BoxGeometry(CELL_SIZE, 0.14, 0.16), mats.archTrim, corniceMatrices);
  addBatch(new THREE.BoxGeometry(0.28, 0.38, 0.12), mats.rustMetal, conduitMatrices);

  return { fans, parkAnims };
}

/** Rich dark investigation room backdrop for the Main Menu */
export function buildMenuBackdropRoom(
  worldGroup: THREE.Group,
  floorMat: THREE.Material,
  wallMat: THREE.Material
): {
  lamp: THREE.Group;
  dolls: THREE.Group;
} {
  const mats = makeMaterials();

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), floorMat);
  floor.rotation.x = -Math.PI / 2;
  worldGroup.add(floor);

  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), wallMat);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = 3.6;
  worldGroup.add(ceil);

  const backWall = new THREE.Mesh(new THREE.BoxGeometry(14, 3.6, 0.35), wallMat);
  backWall.position.set(0, 1.8, -4.4);
  worldGroup.add(backWall);

  const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.6, 14), wallMat);
  leftWall.position.set(-5.2, 1.8, 0);
  worldGroup.add(leftWall);

  const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.6, 14), wallMat);
  rightWall.position.set(5.2, 1.8, 0);
  worldGroup.add(rightWall);

  // Worn Persian rug + subtle blood pool on floor
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.1), mats.persianRug);
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(0.3, 0.012, -1.6);
  worldGroup.add(rug);

  const blood = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), mats.bloodPool);
  blood.rotation.x = -Math.PI / 2;
  blood.position.set(-1.35, 0.014, -1.55);
  worldGroup.add(blood);

  // Corner spider webs
  const webL = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), mats.spiderWeb);
  webL.position.set(-4.1, 2.9, -3.5);
  webL.rotation.y = Math.PI / 4;
  const webR = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), mats.spiderWeb);
  webR.position.set(4.1, 2.95, -3.5);
  webR.rotation.y = -Math.PI / 4;
  worldGroup.add(webL, webR);

  // Centerpiece cork pinboard with red string & photos on back wall
  const pinboard = buildPinboard(mats);
  pinboard.position.set(0.75, 1.92, -4.18);
  worldGroup.add(pinboard);

  // Blood drips beside pinboard
  const wallBlood = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.5), mats.bloodWall);
  wallBlood.position.set(-1.3, 1.65, -4.19);
  worldGroup.add(wallBlood);

  // Wall clock & filing cabinet
  const clock = buildWallClock(mats);
  clock.position.set(2.95, 2.55, -4.18);
  worldGroup.add(clock);

  const cab = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.52, 0.62), mats.darkMetal);
  cab.position.set(2.95, 0.76, -3.75);
  worldGroup.add(cab);
  for (let d = 0; d < 4; d++) {
    const draw = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.28, 0.04), mats.rustMetal);
    draw.position.set(2.95, 0.32 + d * 0.34, -3.43);
    worldGroup.add(draw);
  }

  // Left workbench + Right CRT desk
  const benchL = buildWorkbenchClutter(mats, false);
  benchL.position.set(-2.3, 0, -3.6);
  worldGroup.add(benchL);

  const benchR = buildWorkbenchClutter(mats, true);
  benchR.position.set(1.25, 0, -3.45);
  worldGroup.add(benchR);

  const shelf = buildClutterShelf(mats);
  shelf.position.set(-4.65, 0, -2.1);
  shelf.rotation.y = Math.PI / 2;
  worldGroup.add(shelf);

  const tires = buildTireStack(mats);
  tires.position.set(-3.6, 0, -1.6);
  worldGroup.add(tires);

  const candles = buildCandleCluster(mats, true);
  candles.position.set(0.1, 0.88, -3.28);
  worldGroup.add(candles);

  const lamp = buildPendantLamp(mats, 0.65, 3.2, 2.25, true);
  lamp.position.set(0.85, 3.6, -2.95);
  worldGroup.add(lamp);

  const dolls = buildHangingDolls(mats);
  dolls.position.set(3.5, 3.58, -1.6);
  dolls.rotation.y = -0.45;
  worldGroup.add(dolls);

  for (let i = 0; i < 8; i++) {
    const sheet = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.008, 0.32), mats.paper);
    sheet.position.set(-2.4 + i * 0.72, 0.014, -1.4 + (i % 3) * 0.65);
    sheet.rotation.y = i * 0.8;
    worldGroup.add(sheet);
  }

  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 10.5, 8), mats.copperPipe);
  pipe.rotation.z = Math.PI / 2;
  pipe.position.set(0, 3.28, -2.4);
  worldGroup.add(pipe);

  return { lamp, dolls };
}
