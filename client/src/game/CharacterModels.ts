import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SurvivorRole } from '@shared/types';
import { SURVIVOR_ROLES } from '@shared/roles';
import { createCoatFabricTexture, createSurvivorFaceTexture } from './ProceduralTextures';
import { getSculptedSurvivorHeadGeo, getSculptedSurvivorTorsoGeo } from './SdfSculpt';
import { computeGroundedFootTarget, solveSagittalArmIK, solveSagittalLegIK } from './TwoBoneIK';
import { enhanceHardSurfaceMaterial, enhanceSurvivorClothMaterial } from './HorrorShaders';

const gltfLoader = new GLTFLoader();

export interface AnimatedGLBHandle {
  mixer: THREE.AnimationMixer;
  actions: Record<string, THREE.AnimationAction>;
  currentAction: string;
}

export interface SurvivorAnimParams {
  speed: number; // current world movement speed (m/s)
  isRunning: boolean;
  isCrouching: boolean;
  isInjured: boolean; // hearts <= 0.5
  isDazed?: boolean; // bonked -> spinning golden crown of stars above head!
  isDowned: boolean; // status === 'downed' (knockdown crawl)
  isChaired: boolean; // status === 'chaired'
  isChanneling: boolean; // reviving / rescuing / opening chest
  isTypingNumpad?: boolean; // pressing numpad keys on a Shrine, Door, or Exit Gate!
  isCastingSkill?: boolean; // energetic prayer/cast pose on [Q]
  turnBank?: number; // -1..1 lean into turns while running
  flashlightOn: boolean;
  speedBoosted: boolean;
  hitBoosted?: boolean; // post-1st-bonk adrenaline escape burst!
  chaseIntensity?: number; // 0..1 Entity chase proximity -> glowing beating pink-red chest heart!
  isElectrocuted?: boolean; // failed Shrine skill check -> 2s electric shock convulsion!
  isSwimming?: boolean; // deep flowing river -> realistic freestyle / treading water swimming animation!
  time: number;
}

export function tryAttachGLBModel(
  url: string,
  container: THREE.Group,
  targetHeight: number,
  onReady?: (handle: AnimatedGLBHandle) => void
): void {
  gltfLoader.load(
    url,
    (gltf) => {
      const model = gltf.scene;
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      box.getSize(size);
      if (size.y > 0.01) {
        model.scale.setScalar(targetHeight / size.y);
      }
      model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });

      for (const ch of container.children) ch.visible = false;
      container.add(model);

      if (gltf.animations.length > 0 && onReady) {
        const mixer = new THREE.AnimationMixer(model);
        const actions: Record<string, THREE.AnimationAction> = {};
        for (const clip of gltf.animations) {
          actions[clip.name.toLowerCase()] = mixer.clipAction(clip);
        }
        const firstKey = Object.keys(actions)[0];
        actions[firstKey]?.play();
        onReady({ mixer, actions, currentAction: firstKey });
      }
    },
    undefined,
    () => {
      // Gracefully keep our sculpted Identity V-style role rig
    }
  );
}

/** Smooth LatheGeometry flared jacket/coat torso (zero blocky boxes!) */
function createSculptedCoatGeometry(): THREE.LatheGeometry {
  // Tailored gothic/Victorian survivor coat silhouette: flared coat hem -> cinched waist -> broad chest -> collar
  const pts = [
    new THREE.Vector2(0.01, -0.18),
    new THREE.Vector2(0.255, -0.17),
    new THREE.Vector2(0.23, -0.02),
    new THREE.Vector2(0.168, 0.16),
    new THREE.Vector2(0.165, 0.28),
    new THREE.Vector2(0.215, 0.48),
    new THREE.Vector2(0.188, 0.56),
    new THREE.Vector2(0.085, 0.59),
  ];
  return new THREE.LatheGeometry(pts, 20);
}

interface RolePalette {
  variant: 'boy' | 'girl';
  coat: number;
  accent: number;
  shirt: number;
  pants: number;
  pack: number;
  hair: number;
  emissive: number;
}

const ROLE_PALETTES: Record<SurvivorRole, RolePalette> = {
  healer: {
    variant: 'girl',
    coat: 0xe6ebe8, // Crisp ivory/white nurse coat
    accent: 0x10b981, // Glowing emerald cross & trim
    shirt: 0x1d4d3e,
    pants: 0x263834,
    pack: 0xdbe5e0,
    hair: 0x2d1d18,
    emissive: 0x10b981,
  },
  decoder: {
    variant: 'boy',
    coat: 0x1f3654, // Deep navy scholar coat
    accent: 0x38bdf8, // Bright cyan scarf & glowing tome
    shirt: 0x141d2b,
    pants: 0x252c3b,
    pack: 0x453528,
    hair: 0x17161d,
    emissive: 0x38bdf8,
  },
  rescuer: {
    variant: 'boy',
    coat: 0x2a2426, // Rugged charcoal exorcist trench
    accent: 0xdc2626, // Bold crimson shoulder mantle
    shirt: 0x4a191c,
    pants: 0x1e1d20,
    pack: 0x3a261c,
    hair: 0x211917,
    emissive: 0xf59e0b,
  },
  support: {
    variant: 'girl',
    coat: 0x4b2668, // Royal violet windrunner tunic
    accent: 0xf59e0b, // Flowing amber-gold cape & trim
    shirt: 0x291a3d,
    pants: 0x2a2338,
    pack: 0x6b4b22,
    hair: 0x3d2817,
    emissive: 0xfbbf24,
  },
};

/**
 * Identity V-inspired multi-joint sculpted survivor rig with unmistakable role appearance,
 * volumetric flashlight cone, and smooth articulated elbows/knees/torso/cape.
 */
export function buildRoleSurvivorRig(role: SurvivorRole, isMobile = false): THREE.Group {
  const root = new THREE.Group();
  root.userData.role = role;
  root.userData.animPhase = Math.random() * Math.PI * 2;

  const pal = ROLE_PALETTES[role];
  const isGirl = pal.variant === 'girl';

  const coatMat = enhanceSurvivorClothMaterial(
    new THREE.MeshStandardMaterial({
      map: createCoatFabricTexture(pal.coat, pal.accent),
      roughness: 0.8,
    })
  );
  const accentMat = new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.62 });
  // Non-emissive role trim material (no glowing lights on the character — only the handheld flashlight shines!)
  const glowAccentMat = new THREE.MeshStandardMaterial({
    color: pal.accent,
    roughness: 0.48,
    metalness: 0.18,
  });
  const shirtMat = new THREE.MeshStandardMaterial({ color: pal.shirt, roughness: 0.84 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pal.pants, roughness: 0.85 });
  const packMat = new THREE.MeshStandardMaterial({ color: pal.pack, roughness: 0.8 });
  const leatherMat = new THREE.MeshStandardMaterial({ color: 0x261a14, roughness: 0.65, metalness: 0.12 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x1d191a, roughness: 0.72, metalness: 0.15 });
  const soleMat = new THREE.MeshStandardMaterial({ color: 0xd9d4ca, roughness: 0.82 });
  const skinColor =
    role === 'healer'
      ? 0xe8c5ac
      : role === 'decoder'
      ? 0xdcb89d
      : role === 'rescuer'
      ? 0xcda07e
      : 0xe3be9f;
  const skinMat = new THREE.MeshStandardMaterial({
    color: skinColor,
    roughness: 0.62,
  });
  const faceMat = new THREE.MeshStandardMaterial({
    map: createSurvivorFaceTexture(role),
    roughness: 0.58,
  });
  const hairMat = new THREE.MeshStandardMaterial({ color: pal.hair, roughness: 0.76 });
  const metalMat = enhanceHardSurfaceMaterial(
    new THREE.MeshStandardMaterial({ color: 0x2c3038, metalness: 0.84, roughness: 0.28 })
  );
  const brassMat = enhanceHardSurfaceMaterial(
    new THREE.MeshStandardMaterial({ color: 0xd9ab4e, metalness: 0.88, roughness: 0.22 })
  );
  const tacticalArmorMat = enhanceHardSurfaceMaterial(
    new THREE.MeshStandardMaterial({ color: 0x1c2026, metalness: 0.62, roughness: 0.36 })
  );

  // Ground FX rings + AAA soft radial contact shadow (anchors boots visually to floors on all quality tiers!)
  const contactShadowTex = (() => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    g.addColorStop(0, 'rgba(0,0,0,0.68)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.28)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.needsUpdate = true;
    return t;
  })();
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 0.95),
    new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
    })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.016;
  root.add(contactShadow);

  const downedRing = new THREE.Mesh(
    new THREE.RingGeometry(0.45, 0.68, 24),
    new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  downedRing.name = 'downedRing';
  downedRing.rotation.x = -Math.PI / 2;
  downedRing.position.y = 0.04;
  downedRing.visible = false;
  root.add(downedRing);

  const speedAura = new THREE.Mesh(
    new THREE.RingGeometry(0.38, 0.56, 20),
    new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  speedAura.name = 'speedAura';
  speedAura.rotation.x = -Math.PI / 2;
  speedAura.position.y = 0.05;
  speedAura.visible = false;
  root.add(speedAura);

  // Main articulated body pivot (allows smooth crouch, sprint lean, injured limp & prone crawl!)
  const bodyPivot = new THREE.Group();
  bodyPivot.name = 'bodyPivot';
  root.add(bodyPivot);

  // Upper body group (torso + arms + head + accessories)
  const torsoGroup = new THREE.Group();
  torsoGroup.name = 'torsoGroup';
  torsoGroup.position.y = 0.78;
  bodyPivot.add(torsoGroup);

  // Organic SDF-sculpted Coat Torso (Surface Nets sculpted shoulders, chest taper & waist!)
  const torso = new THREE.Mesh(getSculptedSurvivorTorsoGeo(isMobile), coatMat);
  torso.position.y = 0.02;
  torso.castShadow = true;
  torsoGroup.add(torso);

  const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.28, 6, 10), shirtMat);
  chest.position.set(0, 0.32, -0.095);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.042, 8, 16), accentMat);
  collar.rotation.x = Math.PI / 2 + 0.12;
  collar.position.set(0, 0.57, 0.01);

  // Tailored double-breasted lapels, brass coat buttons & cinched leather waist belt with chamfered buckle
  const lapelL = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.22, 0.03), coatMat);
  lapelL.position.set(-0.075, 0.42, -0.145);
  lapelL.rotation.set(0.08, 0.18, -0.22);
  const lapelR = lapelL.clone();
  lapelR.position.x = 0.075;
  lapelR.rotation.set(0.08, -0.18, 0.22);

  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.168, 0.024, 8, 20), leatherMat);
  belt.rotation.x = Math.PI / 2;
  belt.scale.set(1.06, 0.78, 1);
  belt.position.set(0, 0.14, 0);
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.046, 0.028), brassMat);
  buckle.position.set(0, 0.14, -0.142);
  const bucklePin = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.024, 0.032), metalMat);
  bucklePin.position.set(0, 0.14, -0.144);

  // Hard-surface tactical chest harness straps, hip utility pouches & shoulder comms radio!
  [-0.095, 0.095].forEach((sx) => {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.38, 0.018), leatherMat);
    strap.position.set(sx, 0.35, -0.142);
    const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.032, 0.026), metalMat);
    clasp.position.set(sx, 0.24, -0.146);
    torsoGroup.add(strap, clasp);
  });
  // Shoulder-mounted survival radio transceiver + whip antenna + green power LED
  const radioBody = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.092, 0.034), tacticalArmorMat);
  radioBody.position.set(-0.115, 0.44, -0.148);
  const radioAnt = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.005, 0.14, 5), metalMat);
  radioAnt.position.set(-0.132, 0.54, -0.148);
  const radioLed = new THREE.Mesh(
    new THREE.SphereGeometry(0.006, 5, 5),
    new THREE.MeshBasicMaterial({ color: 0x34d399, fog: false })
  );
  radioLed.position.set(-0.096, 0.474, -0.166);
  // Hard-surface metallic belt utility pouch on right hip
  const hipPouch = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.1, 0.055), leatherMat);
  hipPouch.position.set(0.168, 0.13, -0.05);
  const pouchClasp = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.024, 0.062), brassMat);
  pouchClasp.position.set(0.168, 0.15, -0.05);
  torsoGroup.add(radioBody, radioAnt, radioLed, hipPouch, pouchClasp);

  [0.24, 0.34, 0.44].forEach((by) => {
    const btnL = new THREE.Mesh(new THREE.SphereGeometry(0.013, 6, 6), brassMat);
    btnL.position.set(-0.042, by, -0.155);
    const btnR = btnL.clone();
    btnR.position.x = 0.042;
    torsoGroup.add(btnL, btnR);
  });

  torsoGroup.add(chest, collar, lapelL, lapelR, belt, buckle, bucklePin);

  // ---- COMPACT STITCHED PINK-RED BEATING CHEST HEART (Identity V doll-style stitched heart!) ----
  const chestHeart = new THREE.Group();
  chestHeart.name = 'chestHeart';
  chestHeart.position.set(0, 0.35, -0.02);
  chestHeart.visible = false;

  const heartShape = new THREE.Shape();
  heartShape.moveTo(0, -0.056);
  heartShape.bezierCurveTo(-0.044, -0.026, -0.072, 0.018, -0.052, 0.050);
  heartShape.bezierCurveTo(-0.033, 0.074, -0.004, 0.058, 0, 0.035);
  heartShape.bezierCurveTo(0.004, 0.058, 0.033, 0.074, 0.052, 0.050);
  heartShape.bezierCurveTo(0.072, 0.018, 0.044, -0.026, 0, -0.056);

  const heartGeo = new THREE.ExtrudeGeometry(heartShape, {
    depth: 0.022,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.009,
    bevelThickness: 0.009,
  });
  heartGeo.center();

  const heartCoreMat = new THREE.MeshBasicMaterial({
    color: 0xe61e5c, // Deep horror pink-red stitched heart core
    transparent: true,
    opacity: 0.88,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  const heartCore = new THREE.Mesh(heartGeo, heartCoreMat);
  heartCore.name = 'chestHeartCore';
  heartCore.renderOrder = 15;

  const heartHaloMat = new THREE.MeshBasicMaterial({
    color: 0xff548a, // Compact soft rosy-pink glow halo
    transparent: true,
    opacity: 0.34,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  const heartHalo = new THREE.Mesh(heartGeo, heartHaloMat);
  heartHalo.name = 'chestHeartHalo';
  heartHalo.scale.setScalar(1.22);
  heartHalo.renderOrder = 14;

  // Dark diagonal suture seam + stitched cross-threads on BOTH front & back faces of the heart!
  const seamMat = new THREE.MeshBasicMaterial({
    color: 0x24040e,
    transparent: true,
    opacity: 0.92,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  const stitchThreadMat = new THREE.MeshBasicMaterial({
    color: 0xffd1e0,
    transparent: true,
    opacity: 0.9,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  const stitchGroup = new THREE.Group();
  const seamGeo = new THREE.BoxGeometry(0.0055, 0.092, 0.044);
  const seam = new THREE.Mesh(seamGeo, seamMat);
  seam.rotation.z = -0.34;
  seam.position.set(0.002, -0.002, 0);
  seam.renderOrder = 16;
  stitchGroup.add(seam);

  // 5 crisp cross-stitches spanning the seam (visible from both 3rd-person back AND front!)
  [-0.032, -0.016, 0.0, 0.016, 0.032].forEach((offset, idx) => {
    const sx = Math.sin(0.34) * offset + 0.002;
    const sy = Math.cos(0.34) * offset - 0.002;
    const stitch = new THREE.Mesh(
      new THREE.BoxGeometry(0.024, 0.0045, 0.047),
      idx % 2 === 0 ? stitchThreadMat : seamMat
    );
    stitch.position.set(sx, sy, 0);
    stitch.rotation.z = -0.34 + (idx % 2 === 0 ? 0.14 : -0.14);
    stitch.renderOrder = 17;
    stitchGroup.add(stitch);
  });

  chestHeart.add(heartHalo, heartCore, stitchGroup);
  chestHeart.userData.coreMat = heartCoreMat;
  chestHeart.userData.haloMat = heartHaloMat;
  chestHeart.userData.halo = heartHalo;
  torsoGroup.add(chestHeart);

  // Rounded pelvis/hips
  const hips = new THREE.Mesh(new THREE.SphereGeometry(0.175, 14, 10), pantsMat);
  hips.scale.set(1.06, 0.68, 0.82);
  torsoGroup.add(hips);

  // Sculpted backpack with hard-surface metal frame, top carry rail & glowing role emblem
  const pack = new THREE.Mesh(new THREE.CapsuleGeometry(0.132, 0.22, 8, 12), packMat);
  pack.scale.set(1.14, 1.0, 0.66);
  pack.position.set(0, 0.28, 0.19);
  pack.castShadow = true;
  const packRail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.022, 0.022), metalMat);
  packRail.position.set(0, 0.49, 0.2);
  const packPlate = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.045, 0.032), tacticalArmorMat);
  packPlate.position.set(0, 0.18, 0.265);
  const badge = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 10), glowAccentMat);
  badge.scale.set(1.5, 0.85, 0.4);
  badge.position.set(0, 0.38, 0.28);
  torsoGroup.add(pack, packRail, packPlate, badge);

  // ---- ROLE-DISTINCT SILHOUETTE ACCESSORIES ----
  if (role === 'healer') {
    // Glowing emerald medical cross on back & chest + white/emerald medical hip satchel
    const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.16, 0.025), glowAccentMat);
    crossV.position.set(0, 0.28, 0.285);
    const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.045, 0.025), glowAccentMat);
    crossH.position.set(0, 0.28, 0.285);
    const medBag = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.16, 0.22), coatMat);
    medBag.position.set(-0.22, 0.06, 0.04);
    const bagCross = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.08, 0.08), glowAccentMat);
    bagCross.position.set(-0.272, 0.06, 0.04);
    torsoGroup.add(crossV, crossH, medBag, bagCross);
  } else if (role === 'decoder') {
    // Cyan flowing scholar scarf tails + glowing cyan scripture tome strapped to left hip
    const scarfTail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.36, 0.03), accentMat);
    scarfTail.name = 'cape';
    scarfTail.position.set(0.08, 0.38, 0.16);
    scarfTail.rotation.x = 0.18;
    const tome = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.2, 0.16), glowAccentMat);
    tome.position.set(-0.22, 0.08, -0.02);
    tome.rotation.z = 0.15;
    torsoGroup.add(scarfTail, tome);
  } else if (role === 'rescuer') {
    // Crimson exorcist shoulder mantle/capelet + diagonal leather bandolier + brass lantern & iron cross
    const mantle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.32, 0.24, 14, 1, true),
      accentMat
    );
    mantle.position.set(0, 0.46, 0.02);
    const bandolier = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.56, 0.24), packMat);
    bandolier.position.set(0, 0.28, -0.01);
    bandolier.rotation.z = 0.52;
    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.14, 8), brassMat);
    lantern.position.set(-0.22, 0.06, 0.02);
    const lanternGlow = new THREE.Mesh(new THREE.SphereGeometry(0.038, 8, 8), glowAccentMat);
    lanternGlow.position.set(-0.22, 0.06, 0.02);
    const ironCrossV = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.34, 0.032), brassMat);
    ironCrossV.position.set(0, 0.38, 0.29);
    const ironCrossH = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.032, 0.032), brassMat);
    ironCrossH.position.set(0, 0.45, 0.29);
    torsoGroup.add(mantle, bandolier, lantern, lanternGlow, ironCrossV, ironCrossH);
  } else if (role === 'support') {
    // Flowing amber-gold windrunner cape (billows dynamically!) + golden wind-bell charm
    const cape = new THREE.Group();
    cape.name = 'cape';
    cape.position.set(0, 0.54, 0.14);
    const capeCloth = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.66, 0.03),
      new THREE.MeshStandardMaterial({
        color: pal.accent,
        roughness: 0.72,
        side: THREE.DoubleSide,
      })
    );
    capeCloth.position.set(0, -0.33, 0.08);
    capeCloth.rotation.x = 0.16;
    cape.add(capeCloth);
    const bell = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.09, 10), brassMat);
    bell.position.set(-0.21, 0.08, -0.02);
    torsoGroup.add(cape, bell);
  }

  // Head Group (sculpted face with 3D ears/nose/jawline, layered role hair & distinctive headgear!)
  const headGroup = new THREE.Group();
  headGroup.name = 'headGroup';
  headGroup.position.set(0, 0.62, 0);
  torsoGroup.add(headGroup);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.066, 0.13, 10), skinMat);
  neck.position.y = 0.02;
  // Organic SDF-sculpted Head (single smooth Surface Nets mesh with jawline, chin, cheekbones, nose, brow & ears!)
  const head = new THREE.Mesh(getSculptedSurvivorHeadGeo(isMobile), faceMat);
  head.position.y = 0.19;

  headGroup.add(neck, head);

  // Layered Sculpted Hair Crown + Side Locks Framing Face + Role-Distinct Hairstyles
  const hairCrown = new THREE.Mesh(new THREE.SphereGeometry(0.196, 18, 14), hairMat);
  hairCrown.scale.set(0.98, 0.94, 1.05);
  hairCrown.position.set(0, 0.245, 0.035);
  const hairBack = new THREE.Mesh(new THREE.SphereGeometry(0.184, 14, 10), hairMat);
  hairBack.scale.set(0.95, 1.08, 0.82);
  hairBack.position.set(0, 0.155, 0.075);
  headGroup.add(hairCrown, hairBack);

  // Sweeping side-parted bangs that frame the forehead WITHOUT covering the expressive eyes!
  [
    { x: -0.115, y: 0.305, z: -0.125, rz: 0.48, len: 0.13 },
    { x: -0.055, y: 0.325, z: -0.15, rz: 0.26, len: 0.115 },
    { x: 0.015, y: 0.33, z: -0.155, rz: -0.18, len: 0.105 },
    { x: 0.075, y: 0.32, z: -0.145, rz: -0.35, len: 0.12 },
    { x: 0.125, y: 0.295, z: -0.115, rz: -0.52, len: 0.135 },
  ].forEach((b) => {
    const bang = new THREE.Mesh(new THREE.ConeGeometry(0.044, b.len, 7), hairMat);
    bang.position.set(b.x, b.y, b.z);
    bang.rotation.set(0.32, 0, Math.PI + b.rz);
    headGroup.add(bang);
  });

  // Side cheek locks
  const lockLen = isGirl ? 0.24 : 0.13;
  [-1, 1].forEach((side) => {
    const lock = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, lockLen, 5, 8), hairMat);
    lock.position.set(side * 0.158, isGirl ? 0.13 : 0.19, -0.045);
    lock.rotation.z = side * 0.12;
    headGroup.add(lock);
  });

  if (role === 'healer') {
    // Neat nurse bun with emerald hair ribbon
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.072, 10, 8), hairMat);
    bun.position.set(0, 0.16, 0.21);
    const ribbon = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.014, 6, 14), accentMat);
    ribbon.position.set(0, 0.16, 0.195);
    headGroup.add(bun, ribbon);
  } else if (role === 'support') {
    // Flowing twin-wave ponytail with amber tie
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 8), hairMat);
    bun.position.set(0, 0.18, 0.205);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.34, 8), hairMat);
    tail.position.set(0, 0.02, 0.255);
    tail.rotation.set(-0.34, 0, Math.PI);
    const hairTie = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.015, 6, 14), brassMat);
    hairTie.position.set(0, 0.165, 0.21);
    headGroup.add(bun, tail, hairTie);
  }

  // Role-distinct Headgear
  if (role === 'healer') {
    // Classic pleated Victorian Nurse Cap with crisp emerald cross
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.11, 0.055), new THREE.MeshStandardMaterial({ color: 0xf4f7f5, roughness: 0.7 }));
    cap.position.set(0, 0.415, -0.035);
    cap.rotation.x = -0.18;
    const capTrim = new THREE.Mesh(new THREE.BoxGeometry(0.268, 0.022, 0.062), accentMat);
    capTrim.position.set(0, 0.368, -0.042);
    capTrim.rotation.x = -0.18;
    const capCrossV = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.066, 0.018), glowAccentMat);
    capCrossV.position.set(0, 0.42, -0.066);
    const capCrossH = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.024, 0.018), glowAccentMat);
    capCrossH.position.set(0, 0.42, -0.066);
    headGroup.add(cap, capTrim, capCrossV, capCrossH);
  } else if (role === 'decoder') {
    // Brass round scholar spectacles with translucent blue-tinted lenses!
    const lensGlassMat = new THREE.MeshStandardMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.32,
      roughness: 0.12,
      metalness: 0.4,
    });
    const rimL = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.0065, 6, 16), brassMat);
    rimL.position.set(-0.058, 0.195, -0.182);
    const glassL = new THREE.Mesh(new THREE.CircleGeometry(0.035, 14), lensGlassMat);
    glassL.position.set(-0.058, 0.195, -0.182);
    glassL.rotation.y = Math.PI;
    const rimR = rimL.clone();
    rimR.position.x = 0.058;
    const glassR = glassL.clone();
    glassR.position.x = 0.058;
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.008, 0.008), brassMat);
    bridge.position.set(0, 0.195, -0.182);
    headGroup.add(rimL, glassL, rimR, glassR, bridge);
  } else if (role === 'rescuer') {
    // High stitched crimson-lined Exorcist collar framing the neck
    const highCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.12, 0.11, 14, 1, true, -Math.PI * 0.72, Math.PI * 1.44),
      new THREE.MeshStandardMaterial({ color: 0x261d20, roughness: 0.8, side: THREE.DoubleSide })
    );
    highCollar.rotation.y = Math.PI;
    highCollar.position.set(0, 0.035, 0.02);
    headGroup.add(highCollar);
  } else if (role === 'support') {
    // Ornate golden winged herald headband with gem crest
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.188, 0.015, 6, 18), brassMat);
    band.rotation.x = Math.PI / 2 - 0.15;
    band.position.set(0, 0.295, 0);
    const wingL = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.17, 5), brassMat);
    wingL.position.set(-0.205, 0.325, 0.02);
    wingL.rotation.z = 0.65;
    const wingR = wingL.clone();
    wingR.position.x = 0.205;
    wingR.rotation.z = -0.65;
    headGroup.add(band, wingL, wingR);
  }

  // ---- ROTATING CROWN OF GOLDEN DAZE STARS (visible when bonked / knocked down!) ----
  const starCrown = new THREE.Group();
  starCrown.name = 'starCrown';
  starCrown.position.set(0, 0.45, 0);
  starCrown.visible = false;
  const starMat = new THREE.MeshBasicMaterial({ color: 0xfde047, fog: false });
  const starGlowRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.24, 0.012, 6, 20),
    new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.65,
      fog: false,
    })
  );
  starGlowRing.rotation.x = Math.PI / 2;
  starCrown.add(starGlowRing);
  for (let s = 0; s < 5; s++) {
    const a = (s / 5) * Math.PI * 2;
    const star = new THREE.Group();
    const spikeA = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 0), starMat);
    spikeA.scale.set(1.3, 0.45, 0.45);
    const spikeB = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 0), starMat);
    spikeB.scale.set(0.45, 1.3, 0.45);
    star.add(spikeA, spikeB);
    star.position.set(Math.cos(a) * 0.24, Math.sin(a * 2) * 0.025, Math.sin(a) * 0.24);
    starCrown.add(star);
  }
  headGroup.add(starCrown);

  // ---- MULTI-JOINT ARMS (Shoulder + Elbow Forearm) ----
  const armL = new THREE.Group();
  armL.name = 'armL';
  armL.position.set(-0.22, 0.51, 0);
  const shoulderL = new THREE.Mesh(new THREE.SphereGeometry(0.066, 10, 8), coatMat);
  const upperArmL = new THREE.Mesh(new THREE.CapsuleGeometry(0.046, 0.18, 6, 10), coatMat);
  upperArmL.position.y = -0.12;
  const forearmL = new THREE.Group();
  forearmL.name = 'forearmL';
  forearmL.position.y = -0.24;
  const lowerArmL = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.18, 6, 10), coatMat);
  lowerArmL.position.y = -0.11;
  const cuffL = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.044, 0.045, 10), accentMat);
  cuffL.position.y = -0.195;
  const handL = new THREE.Mesh(new THREE.SphereGeometry(0.043, 10, 8), skinMat);
  handL.scale.set(0.88, 1.15, 0.72);
  handL.position.y = -0.245;
  forearmL.add(lowerArmL, cuffL, handL);
  armL.add(shoulderL, upperArmL, forearmL);
  torsoGroup.add(armL);

  const armR = new THREE.Group();
  armR.name = 'armR';
  armR.position.set(0.22, 0.51, 0);
  const shoulderR = new THREE.Mesh(new THREE.SphereGeometry(0.066, 10, 8), coatMat);
  const upperArmR = new THREE.Mesh(new THREE.CapsuleGeometry(0.046, 0.18, 6, 10), coatMat);
  upperArmR.position.y = -0.12;
  const forearmR = new THREE.Group();
  forearmR.name = 'forearmR';
  forearmR.position.y = -0.24;
  const lowerArmR = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.18, 6, 10), coatMat);
  lowerArmR.position.y = -0.11;
  const cuffR = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.044, 0.045, 10), accentMat);
  cuffR.position.y = -0.195;
  const handR = new THREE.Mesh(new THREE.SphereGeometry(0.043, 10, 8), skinMat);
  handR.scale.set(0.88, 1.15, 0.72);
  handR.position.y = -0.245;

  // Hard-surface Tactical Handheld Flashlight + Volumetric Light Beam Cone (100% coaxially aligned straight forward!)
  const torchGroup = new THREE.Group();
  torchGroup.name = 'torchGroup';
  torchGroup.position.set(0, -0.24, 0);

  const torchBody = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.02, 0.19, 10), metalMat);
  torchBody.position.set(0, -0.075, 0);
  // Flanged chamfered tactical head bezel + cooling collar ring + tail cap + red side toggle
  const torchBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.024, 0.055, 8), tacticalArmorMat);
  torchBezel.position.set(0, -0.185, 0);
  const torchRing = new THREE.Mesh(new THREE.TorusGeometry(0.027, 0.0045, 6, 12), brassMat);
  torchRing.rotation.x = Math.PI / 2;
  torchRing.position.set(0, -0.16, 0);
  const torchSwitch = new THREE.Mesh(
    new THREE.BoxGeometry(0.01, 0.022, 0.01),
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4, metalness: 0.2 })
  );
  torchSwitch.position.set(0.021, -0.125, 0);
  const lens = new THREE.Mesh(
    new THREE.CircleGeometry(0.029, 10),
    new THREE.MeshBasicMaterial({ color: 0xfff8dc, fog: false })
  );
  lens.name = 'flashlightLens';
  lens.position.set(0, -0.214, 0);
  lens.rotation.x = Math.PI / 2;

  // ConeGeometry apex is at +Y (+height/2) and wide base at -Y (-height/2).
  // Translating by -height/2 puts the narrow tip right at the flashlight lens and opens cleanly along -Y (straight out of the torch)!
  const beamGeo = new THREE.ConeGeometry(0.95, 5.4, 20, 1, true);
  beamGeo.translate(0, -2.7, 0);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff6dd,
    transparent: true,
    opacity: 0.085,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.name = 'flashlightBeam';
  beam.position.set(0, -0.215, 0);

  torchGroup.add(torchBody, torchBezel, torchRing, torchSwitch, lens, beam);
  forearmR.add(lowerArmR, cuffR, handR, torchGroup);
  armR.add(shoulderR, upperArmR, forearmR);
  torsoGroup.add(armR);

  // ---- MULTI-JOINT LEGS (Hip Thigh + Knee Shin + Hard-Surface Knee Pads & Reinforced Combat Boots) ----
  const buildLeg = (side: -1 | 1) => {
    const leg = new THREE.Group();
    leg.name = side === -1 ? 'legL' : 'legR';
    leg.position.set(side * 0.1, 0.76, 0);

    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.064, 0.26, 6, 10), pantsMat);
    thigh.position.y = -0.18;
    thigh.castShadow = true;

    const shin = new THREE.Group();
    shin.name = side === -1 ? 'shinL' : 'shinR';
    shin.position.y = -0.36;

    // Hard-surface contoured knee guard shell
    const kneePad = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.088, 0.042), tacticalArmorMat);
    kneePad.position.set(0, -0.015, -0.045);

    const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.18, 6, 10), pantsMat);
    calf.position.y = -0.11;
    const bootShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.052, 0.16, 10), shoeMat);
    bootShaft.position.y = -0.255;
    const bootStrap = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.008, 6, 12), brassMat);
    bootStrap.rotation.x = Math.PI / 2;
    bootStrap.position.y = -0.205;
    const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.11, 6, 10), shoeMat);
    shoe.rotation.x = Math.PI / 2;
    shoe.position.set(0, -0.34, -0.048);
    // Steel-reinforced hard-surface boot toe-cap
    const toeCap = new THREE.Mesh(new THREE.SphereGeometry(0.052, 8, 6), metalMat);
    toeCap.scale.set(1.02, 0.76, 0.88);
    toeCap.position.set(0, -0.345, -0.118);
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.112, 0.026, 0.22), soleMat);
    sole.position.set(0, -0.385, -0.048);

    shin.add(kneePad, calf, bootShaft, bootStrap, shoe, toeCap, sole);
    leg.add(thigh, shin);
    return leg;
  };
  bodyPivot.add(buildLeg(-1), buildLeg(1));

  return root;
}

/**
 * Pure color-only through-wall X-Ray silhouette rig!
 * - Used for far teammates (role-colored: Emerald/Cyan/Crimson/Gold, or pulsing urgent red when Downed/Chaired)
 * - Used for the Entity when spotted by any survivor (glowing RED silhouette!)
 */
export function buildSilhouetteOverlay(
  colorHex: number | string,
  scaleY = 1.0,
  isMonster = false
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'silhouetteOverlay';
  g.frustumCulled = false;

  // CRITICAL: fog: false + NormalBlending + depthTest: false + frustumCulled: false
  // so teammates (pure role color) and spotted Entity (bright red) NEVER fade into fog or vanish at distance!
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(colorHex),
    transparent: true,
    opacity: isMonster ? 0.8 : 0.76,
    depthTest: false,
    depthWrite: false,
    fog: false,
    blending: THREE.NormalBlending,
  });

  if (isMonster) {
    // Tall hunched monster silhouette matching the Entity's stature
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.46, 1.76, 10), mat);
    body.position.y = 0.92;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.25, 12, 10), mat);
    head.scale.set(0.88, 1.18, 0.94);
    head.position.set(0, 2.22, 0.22);
    const armL = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.88, 5, 8), mat);
    armL.position.set(-0.36, 1.38, 0.16);
    armL.rotation.x = -0.35;
    const armR = armL.clone();
    armR.position.x = 0.36;
    [body, head, armL, armR].forEach((m) => {
      m.renderOrder = 999;
      m.frustumCulled = false;
      g.add(m);
    });
  } else {
    // Clean stylized humanoid silhouette for far teammates (pure role color!)
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.44, 6, 10), mat);
    torso.position.y = 1.06;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.195, 12, 10), mat);
    head.position.y = 1.58;
    const legs = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.54, 6, 10), mat);
    legs.position.y = 0.42;
    [torso, head, legs].forEach((m) => {
      m.renderOrder = 998;
      m.frustumCulled = false;
      g.add(m);
    });
  }

  g.scale.y = scaleY;
  g.visible = false;
  g.userData.mat = mat;
  return g;
}

/** Clean text-only floating nameplate sprite anchored above each Survivor character (NO card/border/colors, NEVER on Entity!) */
export function buildNameplateSprite(rawName: string, _role?: SurvivorRole): THREE.Sprite {
  const displayName = (rawName || 'Survivor').replace(/\s*\[AI\]$/i, ' [AI]').trim().slice(0, 18);
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = '700 44px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Subtle dark text shadow only (no card, no border, no colors) so white text stays readable in light & dark
    ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(displayName, canvas.width / 2, canvas.height / 2, canvas.width - 24);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    fog: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.name = 'nameplate';
  sprite.scale.set(1.5, 0.28, 1);
  sprite.position.set(0, 2.08, 0);
  sprite.renderOrder = 20;
  sprite.userData.labelKey = displayName;
  return sprite;
}

const damp = (cur: number, target: number, lambda: number, dt: number): number =>
  cur + (target - cur) * Math.min(1, 1 - Math.exp(-lambda * dt));

/**
 * Silky-smooth multi-joint procedural animation controller for BOTH the local survivor
 * and all remote / AI Bot survivors!
 */
export function animateSurvivorRig(rig: THREE.Group, p: SurvivorAnimParams, dt: number): void {
  // O(1) cached joint lookup — eliminates ~3,840 recursive getObjectByName tree walks per second!
  let j = rig.userData.joints as
    | {
        body?: THREE.Object3D;
        torso?: THREE.Object3D;
        head?: THREE.Object3D;
        armL?: THREE.Object3D;
        forearmL?: THREE.Object3D;
        armR?: THREE.Object3D;
        forearmR?: THREE.Object3D;
        legL?: THREE.Object3D;
        shinL?: THREE.Object3D;
        legR?: THREE.Object3D;
        shinR?: THREE.Object3D;
        cape?: THREE.Object3D;
        beam?: THREE.Object3D;
        lens?: THREE.Object3D;
        downedRing?: THREE.Object3D;
        speedAura?: THREE.Object3D;
        starCrown?: THREE.Object3D;
        chestHeart?: THREE.Object3D;
      }
    | undefined;
  if (!j) {
    j = {
      body: rig.getObjectByName('bodyPivot'),
      torso: rig.getObjectByName('torsoGroup'),
      head: rig.getObjectByName('headGroup'),
      armL: rig.getObjectByName('armL'),
      forearmL: rig.getObjectByName('forearmL'),
      armR: rig.getObjectByName('armR'),
      forearmR: rig.getObjectByName('forearmR'),
      legL: rig.getObjectByName('legL'),
      shinL: rig.getObjectByName('shinL'),
      legR: rig.getObjectByName('legR'),
      shinR: rig.getObjectByName('shinR'),
      cape: rig.getObjectByName('cape'),
      beam: rig.getObjectByName('flashlightBeam'),
      lens: rig.getObjectByName('flashlightLens'),
      downedRing: rig.getObjectByName('downedRing'),
      speedAura: rig.getObjectByName('speedAura'),
      starCrown: rig.getObjectByName('starCrown'),
      chestHeart: rig.getObjectByName('chestHeart'),
    };
    rig.userData.joints = j;
  }

  const {
    body,
    torso,
    head,
    armL,
    forearmL,
    armR,
    forearmR,
    legL,
    shinL,
    legR,
    shinR,
    cape,
    beam,
    lens,
    downedRing,
    speedAura,
    starCrown,
    chestHeart,
  } = j;

  if (!body || !torso) return;

  // ---- COMPACT STITCHED PINK-RED BEATING CHEST HEART WHEN CHASED BY ENTITY ----
  if (chestHeart) {
    const chase = Math.max(0, Math.min(1, p.chaseIntensity ?? 0));
    const showHeart = chase > 0.05 && !p.isDowned && !p.isChaired;
    chestHeart.visible = showHeart;
    if (showHeart) {
      // Compact realistic lub-dub heartbeat: swells slightly bigger then contracts back smoothly!
      const beatRate = 1.45 + chase * 1.45;
      const cycle = (p.time * beatRate) % 1;
      const lub = Math.exp(-Math.pow((cycle - 0.14) / 0.07, 2));
      const dub = 0.65 * Math.exp(-Math.pow((cycle - 0.33) / 0.08, 2));
      const beat = Math.min(1, lub + dub);
      const restScale = 0.84 + chase * 0.1;
      const s = restScale + beat * (0.22 + chase * 0.12);
      chestHeart.scale.set(s, s, s * 0.94);

      const coreMat = chestHeart.userData.coreMat as THREE.MeshBasicMaterial | undefined;
      const haloMat = chestHeart.userData.haloMat as THREE.MeshBasicMaterial | undefined;
      const halo = chestHeart.userData.halo as THREE.Mesh | undefined;
      if (coreMat) {
        coreMat.opacity = 0.72 + chase * 0.16 + beat * 0.12;
      }
      if (haloMat && halo) {
        haloMat.opacity = 0.16 + chase * 0.14 + beat * 0.24;
        const hs = 1.16 + beat * 0.24;
        halo.scale.setScalar(hs);
      }
    }
  }

  if (starCrown) {
    const showStars = Boolean(p.isDazed || p.isDowned);
    starCrown.visible = showStars;
    if (showStars) {
      starCrown.rotation.y += dt * 5.2;
      starCrown.rotation.z = Math.sin(p.time * 5.5) * 0.16;
      starCrown.position.y = 0.45 + Math.sin(p.time * 7) * 0.025;
    }
  }

  const torchLit = p.flashlightOn && !p.isDowned && !p.isChaired;
  if (beam) beam.visible = torchLit;
  if (lens) lens.visible = torchLit;
  if (downedRing) {
    downedRing.visible = p.isDowned;
    if (p.isDowned) {
      const s = 0.92 + Math.sin(p.time * 6.5) * 0.16;
      downedRing.scale.set(s, s, 1);
    }
  }
  const showSpeedAura = Boolean((p.speedBoosted || p.hitBoosted) && !p.isDowned && !p.isChaired);
  if (speedAura) {
    speedAura.visible = showSpeedAura;
    if (showSpeedAura) {
      speedAura.rotation.z += dt * (p.hitBoosted ? 8.5 : 4.8);
      const s = (p.hitBoosted ? 1.08 : 0.95) + Math.sin(p.time * (p.hitBoosted ? 14 : 9)) * 0.14;
      speedAura.scale.set(s, s, 1);
    }
  }

  const moving = p.speed > 0.15;
  const freq = p.isDowned
    ? 4.8
    : p.isCrouching
    ? 6.0
    : p.hitBoosted
    ? 16.2
    : p.isRunning
    ? 12.8
    : 8.4;
  if (moving) {
    rig.userData.animPhase = ((rig.userData.animPhase as number) || 0) + dt * freq;
  }
  const ph = (rig.userData.animPhase as number) || 0;
  const sinP = Math.sin(ph);
  const cosP = Math.cos(ph);

  // Target transforms
  let bodyY = 0;
  let bodyPitch = 0;
  let bodyRoll = 0;
  let torsoPitch = 0;
  let torsoRoll = 0;
  let armLPitch = 0;
  let armLYaw = 0;
  let armLRoll = 0;
  let forearmLPitch = -0.15;
  let armRPitch = 0.85; // holding flashlight forward
  let armRYaw = 0;
  let armRRoll = 0;
  let forearmRPitch = 0.2;
  let legLPitch = 0;
  let shinLPitch = 0;
  let legRPitch = 0;
  let shinRPitch = 0;
  let headPitchOverride: number | null = null;
  let headYawOverride: number | null = null;
  let torsoYaw = 0;
  let bodyYaw = 0;
  // Subtle chest breathing (faster and heavier when injured or after sprinting)
  const breathRate = p.isRunning ? 7.5 : p.isInjured ? 4.2 : 1.9;
  const breath = Math.sin(p.time * breathRate) * (p.isRunning ? 0.022 : 0.012);

  if (p.isDowned) {
    // Full horizontal prone Knockdown Crawl!
    bodyY = 0.24;
    bodyPitch = -Math.PI * 0.46;
    const crawl = moving ? sinP : Math.sin(p.time * 2.2) * 0.15;
    armLPitch = 1.65 + crawl * 0.55;
    forearmLPitch = 0.45;
    armRPitch = 1.65 - crawl * 0.55;
    forearmRPitch = 0.45;
    legLPitch = -0.15 - crawl * 0.28;
    shinLPitch = -0.35;
    legRPitch = -0.15 + crawl * 0.28;
    shinRPitch = -0.35;
  } else if (p.isChaired) {
    // Seated squarely ON the Blood Chair seat facing straight forward, arms bound on armrests, knees bent!
    bodyY = -0.12;
    // Desperate struggle against the ropes: bursts of thrashing, then exhausted slump
    const burst = Math.pow(Math.max(0, Math.sin(p.time * 0.9)), 3);
    torsoPitch = 0.04 + Math.sin(p.time * 9) * 0.07 * burst + (1 - burst) * 0.09;
    torsoRoll = Math.sin(p.time * 7.5) * 0.1 * burst;
    torsoYaw = Math.sin(p.time * 5.5) * 0.12 * burst;
    headPitchOverride = 0.22 * (1 - burst) - 0.14 * burst;
    headYawOverride = Math.sin(p.time * 3.8) * 0.32 * burst;
    armLPitch = 0.55;
    armLRoll = -0.18;
    forearmLPitch = 0.85;
    armRPitch = 0.55;
    armRRoll = 0.18;
    forearmRPitch = 0.85;
    legLPitch = 1.42;
    shinLPitch = -1.42;
    legRPitch = 1.42;
    shinRPitch = -1.42;
  } else if (p.isSwimming) {
    // ---- SILKY-SMOOTH CONTINUOUS-PHASE BIOMECHANICAL SWIMMING (Seamless Tread <-> Freestyle Glide!) ----
    const prevMoveBlend = (rig.userData.swimMoveBlend as number) ?? 0;
    const targetMoveBlend = Math.min(1, Math.max(0, (p.speed - 0.08) / 1.25));
    const moveBlend = damp(prevMoveBlend, targetMoveBlend, 4.8, dt);
    rig.userData.swimMoveBlend = moveBlend;

    // Continuous accumulated swim phase -> ZERO phase jumps when starting, stopping, or changing swim speed!
    const swimFreq = 2.55 + moveBlend * (p.isRunning ? 3.05 : 2.35);
    const swPh = ((rig.userData.swimPhase as number) ?? 0) + dt * swimFreq;
    rig.userData.swimPhase = swPh;
    const kickPh = swPh * 2.15;

    const buoyBob = Math.sin(swPh * 0.55) * (0.048 - moveBlend * 0.014);
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

    // Treading Water pose (moveBlend = 0)
    const treadBodyY = -0.43 + buoyBob;
    const treadBodyPitch = -0.16;
    const treadTorsoPitch = 0.08;
    const treadArmLP = 0.56 + Math.sin(swPh) * 0.16;
    const treadArmLR = -0.44 + Math.cos(swPh) * 0.22;
    const treadForeLP = 0.72 + Math.sin(swPh) * 0.14;
    const treadArmRP = 0.56 - Math.sin(swPh) * 0.16;
    const treadArmRR = 0.44 - Math.cos(swPh) * 0.22;
    const treadForeRP = 0.72 - Math.sin(swPh) * 0.14;
    const treadLegLP = 0.28 + Math.sin(swPh * 1.1) * 0.24;
    const treadShinLP = -0.56 - Math.cos(swPh * 1.1) * 0.22;
    const treadLegRP = 0.28 - Math.sin(swPh * 1.1) * 0.24;
    const treadShinRP = -0.56 + Math.cos(swPh * 1.1) * 0.22;

    // Streamlined Freestyle Glide pose (moveBlend = 1)
    const glideBodyY = -0.32 + buoyBob;
    const glideBodyPitch = -0.88;
    const glideArmLP = 1.58 + Math.sin(swPh) * 1.12;
    const glideForeLP = Math.max(0.2, 0.72 + Math.cos(swPh) * 0.52);
    const glideArmLR = -0.18 - Math.max(0, Math.cos(swPh)) * 0.24;
    const glideArmRP = 1.58 + Math.sin(swPh + Math.PI) * 1.12;
    const glideForeRP = Math.max(0.2, 0.72 + Math.cos(swPh + Math.PI) * 0.52);
    const glideArmRR = 0.18 + Math.max(0, Math.cos(swPh + Math.PI)) * 0.24;
    const glideLegLP = -0.12 + Math.sin(kickPh) * 0.34;
    const glideShinLP = -0.24 - Math.sin(kickPh - 0.68) * 0.28;
    const glideLegRP = -0.12 - Math.sin(kickPh) * 0.34;
    const glideShinRP = -0.24 + Math.sin(kickPh - 0.68) * 0.28;

    bodyY = lerp(treadBodyY, glideBodyY, moveBlend);
    bodyPitch = lerp(treadBodyPitch, glideBodyPitch, moveBlend);
    torsoPitch = lerp(treadTorsoPitch, 0, moveBlend);
    torsoRoll = Math.sin(swPh) * 0.22 * moveBlend;
    torsoYaw = Math.cos(swPh) * 0.12 * moveBlend;
    bodyRoll = Math.sin(swPh) * 0.075 * moveBlend;

    armLPitch = lerp(treadArmLP, glideArmLP, moveBlend);
    forearmLPitch = lerp(treadForeLP, glideForeLP, moveBlend);
    armLRoll = lerp(treadArmLR, glideArmLR, moveBlend);

    armRPitch = lerp(treadArmRP, glideArmRP, moveBlend);
    forearmRPitch = lerp(treadForeRP, glideForeRP, moveBlend);
    armRRoll = lerp(treadArmRR, glideArmRR, moveBlend);

    legLPitch = lerp(treadLegLP, glideLegLP, moveBlend);
    shinLPitch = lerp(treadShinLP, glideShinLP, moveBlend);
    legRPitch = lerp(treadLegRP, glideLegRP, moveBlend);
    shinRPitch = lerp(treadShinRP, glideShinRP, moveBlend);

    headPitchOverride = lerp(0.12, 0.8 + Math.sin(swPh * 0.5) * 0.06, moveBlend);
    headYawOverride = lerp(Math.sin(p.time * 0.9) * 0.14, Math.sin(swPh) * 0.14, moveBlend);
  } else if (p.isCastingSkill) {
    // Dramatic raised-arm prayer / role skill cast flourish!
    const pulse = Math.sin(p.time * 14) * 0.12;
    bodyY = 0.04 + Math.abs(pulse) * 0.35;
    torsoPitch = -0.18;
    headPitchOverride = -0.22;
    armLPitch = 2.48 + pulse;
    armLRoll = -0.28;
    forearmLPitch = 0.38;
    armRPitch = 2.38 - pulse;
    armRRoll = 0.28;
    forearmRPitch = 0.28;
    legLPitch = 0.16;
    shinLPitch = -0.2;
    legRPitch = -0.14;
    shinRPitch = -0.12;
  } else if (p.isTypingNumpad) {
    // Realistic two-hand numpad-pressing animation (for decoding Shrines, unlocking Doors & Exit Gates!)
    // Sharp alternating key-jab pulses across the 3x4 keypad grid
    const t = p.time;
    const tapL = Math.pow(Math.max(0, Math.sin(t * 10.5)), 4);
    const tapR = Math.pow(Math.max(0, Math.sin(t * 10.5 + Math.PI * 0.92)), 4);
    const colL = Math.sin(t * 3.7) * 0.13;
    const colR = Math.cos(t * 4.3) * 0.13;

    bodyY = -0.02 + Math.sin(t * 5.2) * 0.008;
    torsoPitch = 0.14;
    torsoRoll = Math.sin(t * 2.6) * 0.025;
    headPitchOverride = 0.26;
    headYawOverride = Math.sin(t * 4.1) * 0.09;

    // Analytical Two-Bone Arm IK reaching dynamically toward the 3x4 keypad buttons!
    const armUpperLen = 0.24;
    const armForeLen = 0.24;
    const padIkL = solveSagittalArmIK(0.34 + tapL * 0.08, 0.08 - tapL * 0.05, armUpperLen, armForeLen, -1);
    const padIkR = solveSagittalArmIK(0.34 + tapR * 0.08, 0.08 - tapR * 0.05, armUpperLen, armForeLen, -1);
    armLPitch = padIkL.shoulderPitch;
    armLYaw = -0.22 + colL;
    armLRoll = -0.14;
    forearmLPitch = padIkL.elbowPitch;

    armRPitch = padIkR.shoulderPitch;
    armRYaw = 0.22 + colR;
    armRRoll = 0.14;
    forearmRPitch = padIkR.elbowPitch;

    legLPitch = 0.08;
    shinLPitch = -0.12;
    legRPitch = -0.06;
    shinRPitch = -0.08;
  } else if (p.isChanneling) {
    // Rescuing / Untying Blood Chair Ropes / Reviving Teammate / Opening Chest brisk two-hand IK motion!
    const t = p.time;
    const tug = Math.sin(t * 7.8);
    const pull = Math.cos(t * 7.8);
    bodyY = -0.09 + Math.abs(tug) * 0.015;
    torsoPitch = 0.26 + tug * 0.04;
    torsoYaw = tug * 0.08;
    headPitchOverride = 0.24;
    const chIkL = solveSagittalArmIK(0.31 + tug * 0.08, 0.15 - pull * 0.06, 0.24, 0.24, -1);
    const chIkR = solveSagittalArmIK(0.31 - tug * 0.08, 0.15 + pull * 0.06, 0.24, 0.24, -1);
    armLPitch = chIkL.shoulderPitch;
    armLYaw = -0.18 + pull * 0.08;
    forearmLPitch = chIkL.elbowPitch;
    armRPitch = chIkR.shoulderPitch;
    armRYaw = 0.18 - pull * 0.08;
    forearmRPitch = chIkR.elbowPitch;
    legLPitch = 0.16;
    shinLPitch = -0.26;
    legRPitch = -0.1;
    shinRPitch = -0.14;
  } else {
    // Standing / Walking / Sprinting / Post-Bonk Adrenaline Sprint / Crouching / Injured Limp
    const adrenalineRun = Boolean(p.hitBoosted && moving && !p.isCrouching);
    const strideAmp = !moving
      ? 0
      : p.isCrouching
      ? 0.42
      : adrenalineRun
      ? 0.94
      : p.isRunning
      ? 0.78
      : 0.48;
    const bounce = moving
      ? Math.abs(sinP) * (adrenalineRun ? 0.072 : p.isRunning ? 0.055 : 0.025)
      : Math.sin(p.time * 2.4) * 0.016;

    bodyY = (p.isCrouching ? -0.26 : 0) + bounce;
    torsoPitch = p.isCrouching
      ? 0.28
      : adrenalineRun
      ? 0.26
      : p.isRunning
      ? 0.18
      : moving
      ? 0.06
      : 0.015;
    // Smooth athletic turn-banking lean when turning while running!
    const bank = Math.max(-1, Math.min(1, p.turnBank ?? 0));
    torsoRoll = moving ? bank * (p.isRunning ? 0.16 : 0.08) : 0;
    if (p.isInjured) {
      // Injured 1/2 Heart limp: tilted torso + left arm clutching ribs
      torsoPitch += 0.14;
      torsoRoll += 0.12 + (moving ? Math.max(0, sinP) * 0.08 : 0);
    }

    // Hip sway + shoulder counter-twist (natural contralateral gait)
    if (moving) {
      bodyYaw = sinP * (p.isRunning ? 0.1 : 0.07);
      torsoYaw = -sinP * (p.isRunning ? 0.2 : 0.12);
      bodyRoll = cosP * (p.isCrouching ? 0.03 : 0.045);
      if (p.isRunning) torsoPitch += Math.abs(cosP) * 0.04;
    } else {
      // Idle weight shift from foot to foot + nervous glance
      bodyRoll = Math.sin(p.time * 0.8) * 0.025;
      torsoYaw = Math.sin(p.time * 0.55) * 0.06;
    }
    if (p.isDazed) {
      bodyRoll += Math.sin(p.time * 6) * 0.09;
      torsoPitch += 0.1;
    }
    if (p.isCrouching) {
      // Cautious sneak: hands held low and forward, head lowered
      headPitchOverride = 0.12;
    }

    // Analytical Two-Bone Inverse Kinematics (grounded foot planting + natural knee flexion across all gaits!)
    const thighLen = 0.36;
    const shinLen = 0.39;
    const hipHeight = Math.max(0.42, 0.76 + bodyY);
    if (moving) {
      const strideHalf = p.isCrouching ? 0.21 : adrenalineRun ? 0.42 : p.isRunning ? 0.35 : 0.24;
      const stepLift = p.isCrouching ? 0.09 : adrenalineRun ? 0.22 : p.isRunning ? 0.18 : 0.11;
      const footL = computeGroundedFootTarget(ph, strideHalf, stepLift);
      const footR = computeGroundedFootTarget(ph + Math.PI, strideHalf, stepLift);
      const ikL = solveSagittalLegIK(footL.forward, Math.max(0.28, hipHeight - footL.lift), thighLen, shinLen, -1);
      const ikR = solveSagittalLegIK(footR.forward, Math.max(0.28, hipHeight - footR.lift), thighLen, shinLen, -1);
      legLPitch = ikL.hipPitch;
      shinLPitch = ikL.kneePitch;
      legRPitch = ikR.hipPitch;
      shinRPitch = ikR.kneePitch;
    } else {
      // Planted idle / crouched stance solved via IK so boots sit flat on the floor!
      const idleShift = Math.sin(p.time * 0.8) * 0.025;
      const ikL = solveSagittalLegIK(0.03 + idleShift, hipHeight, thighLen, shinLen, -1);
      const ikR = solveSagittalLegIK(-0.03 - idleShift, hipHeight, thighLen, shinLen, -1);
      legLPitch = ikL.hipPitch;
      shinLPitch = ikL.kneePitch;
      legRPitch = ikR.hipPitch;
      shinRPitch = ikR.kneePitch;
    }

    if (p.isInjured) {
      // Analytical 2-bone arm IK: left hand clutches injured ribs tightly
      const ribIk = solveSagittalArmIK(0.18, 0.28, 0.24, 0.24, -1);
      armLPitch = ribIk.shoulderPitch;
      armLYaw = -0.35;
      forearmLPitch = ribIk.elbowPitch;
    } else {
      armLPitch = p.isCrouching ? 0.55 - sinP * 0.15 : -sinP * strideAmp * (p.isRunning ? 1.1 : 0.85);
      forearmLPitch = p.isCrouching
        ? 0.9
        : moving
        ? (p.isRunning ? 1.15 : 0.35) + Math.max(0, -sinP) * 0.4
        : 0.12;
    }

    // Analytical 2-bone Arm IK for tactical flashlight stance (natural bent elbow while keeping beam dead-level forward!)
    if (p.flashlightOn) {
      const aimBob = moving ? sinP * (p.isRunning ? 0.04 : 0.02) : Math.sin(p.time * 1.8) * 0.008;
      const torchIk = solveSagittalArmIK(0.32 + aimBob, 0.27 - aimBob * 0.5, 0.24, 0.24, -1);
      armRPitch = torchIk.shoulderPitch;
      // Compensate torsoPitch slightly so the flashlight beam stays level horizontally down the corridor!
      forearmRPitch = Math.max(0.25, 1.56 - torsoPitch * 0.72 - armRPitch);
    } else {
      armRPitch = sinP * strideAmp * 0.85;
      forearmRPitch = moving ? 0.35 : 0.12;
    }
  }

  // Electric shock convulsion tremor while electrocuted by a failed Shrine trigger wheel!
  if (p.isElectrocuted && !p.isDowned && !p.isChaired) {
    const buzzA = Math.sin(p.time * 54);
    const buzzB = Math.cos(p.time * 67);
    torsoPitch += -0.14 + buzzA * 0.14;
    torsoRoll += buzzB * 0.18;
    torsoYaw += buzzA * 0.16;
    headPitchOverride = -0.22 + buzzB * 0.16;
    headYawOverride = buzzA * 0.24;
    armLPitch = 1.45 + buzzA * 0.35;
    armLRoll = -0.45 + buzzB * 0.22;
    forearmLPitch = 0.85;
    armRPitch = 1.45 - buzzA * 0.35;
    armRRoll = 0.45 - buzzB * 0.22;
    forearmRPitch = 0.85;
  }

  const k = p.isElectrocuted ? 26 : p.isSwimming ? 7.2 : 12;
  body.position.y = damp(body.position.y, bodyY, k, dt);
  body.rotation.x = damp(body.rotation.x, bodyPitch, k, dt);
  body.rotation.z = damp(body.rotation.z, bodyRoll, k, dt);
  torso.rotation.x = damp(torso.rotation.x, torsoPitch, k, dt);
  torso.rotation.z = damp(torso.rotation.z, torsoRoll, k, dt);
  torso.rotation.y = damp(torso.rotation.y, torsoYaw, p.isSwimming ? 7.5 : 10, dt);
  body.rotation.y = damp(body.rotation.y, bodyYaw, p.isSwimming ? 7.5 : 10, dt);
  const chest = 1 + breath;
  torso.scale.set(chest, 1, chest);

  if (head) {
    const targetHeadPitch =
      headPitchOverride !== null
        ? headPitchOverride
        : p.isDowned
        ? 0.95
        : -torsoPitch * 0.45;
    const targetHeadYaw =
      headYawOverride !== null
        ? headYawOverride
        : moving
        ? 0
        : Math.sin(p.time * 1.1) * 0.12;
    head.rotation.x = damp(head.rotation.x, targetHeadPitch, k, dt);
    head.rotation.y = damp(head.rotation.y, targetHeadYaw, p.isSwimming ? 6.5 : 8, dt);
  }
  const armK = p.isTypingNumpad ? 22 : p.isSwimming ? 8.2 : k;
  if (armL) {
    armL.rotation.x = damp(armL.rotation.x, armLPitch, armK, dt);
    armL.rotation.y = damp(armL.rotation.y, armLYaw, armK, dt);
    armL.rotation.z = damp(armL.rotation.z, armLRoll, armK, dt);
  }
  if (forearmL) forearmL.rotation.x = damp(forearmL.rotation.x, forearmLPitch, armK, dt);
  if (armR) {
    armR.rotation.x = damp(armR.rotation.x, armRPitch, armK, dt);
    armR.rotation.y = damp(armR.rotation.y, armRYaw, armK, dt);
    armR.rotation.z = damp(armR.rotation.z, armRRoll, armK, dt);
  }
  if (forearmR) forearmR.rotation.x = damp(forearmR.rotation.x, forearmRPitch, armK, dt);
  if (legL) legL.rotation.x = damp(legL.rotation.x, legLPitch, k, dt);
  if (shinL) shinL.rotation.x = damp(shinL.rotation.x, shinLPitch, k, dt);
  if (legR) legR.rotation.x = damp(legR.rotation.x, legRPitch, k, dt);
  if (shinR) shinR.rotation.x = damp(shinR.rotation.x, shinRPitch, k, dt);

  // Flowing Support cape / Decoder scarf billows when moving!
  if (cape) {
    const billow = moving ? (p.isRunning ? 0.52 : 0.25) + Math.sin(p.time * 11) * 0.1 : 0.04;
    cape.rotation.x = damp(cape.rotation.x, billow, 8, dt);
  }
}

export function getRoleHexColor(role: SurvivorRole): string {
  return SURVIVOR_ROLES[role]?.color ?? '#38bdf8';
}
