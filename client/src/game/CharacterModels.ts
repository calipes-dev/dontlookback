import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SurvivorRole } from '@shared/types';
import { SURVIVOR_ROLES } from '@shared/roles';
import { createSurvivorFaceTexture } from './ProceduralTextures';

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
  isChanneling: boolean; // cleansing shrine / reviving / unlocking gate
  isCastingSkill?: boolean; // energetic prayer/cast pose on [Q]
  turnBank?: number; // -1..1 lean into turns while running
  flashlightOn: boolean;
  speedBoosted: boolean;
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
  const pts = [
    new THREE.Vector2(0.01, 0.0),
    new THREE.Vector2(0.22, 0.02),
    new THREE.Vector2(0.18, 0.16),
    new THREE.Vector2(0.17, 0.3),
    new THREE.Vector2(0.21, 0.48),
    new THREE.Vector2(0.185, 0.56),
    new THREE.Vector2(0.08, 0.58),
  ];
  return new THREE.LatheGeometry(pts, 18);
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
export function buildRoleSurvivorRig(role: SurvivorRole): THREE.Group {
  const root = new THREE.Group();
  root.userData.role = role;
  root.userData.animPhase = Math.random() * Math.PI * 2;

  const pal = ROLE_PALETTES[role];
  const isGirl = pal.variant === 'girl';

  const coatMat = new THREE.MeshStandardMaterial({ color: pal.coat, roughness: 0.78 });
  const accentMat = new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.65 });
  // Non-emissive role trim material (no glowing lights on the character — only the handheld flashlight shines!)
  const glowAccentMat = new THREE.MeshStandardMaterial({
    color: pal.accent,
    roughness: 0.55,
  });
  const shirtMat = new THREE.MeshStandardMaterial({ color: pal.shirt, roughness: 0.86 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pal.pants, roughness: 0.85 });
  const packMat = new THREE.MeshStandardMaterial({ color: pal.pack, roughness: 0.84 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x202126, roughness: 0.85 });
  const soleMat = new THREE.MeshStandardMaterial({ color: 0xd9d4ca, roughness: 0.82 });
  const skinMat = new THREE.MeshStandardMaterial({
    color: isGirl ? 0xdcb08e : 0xd1a27e,
    roughness: 0.68,
  });
  const faceMat = new THREE.MeshStandardMaterial({
    map: createSurvivorFaceTexture(pal.variant),
    roughness: 0.62,
  });
  const hairMat = new THREE.MeshStandardMaterial({ color: pal.hair, roughness: 0.82 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x2a2d33, metalness: 0.78, roughness: 0.28 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xd4a345, metalness: 0.85, roughness: 0.25 });

  // Ground FX rings (outside bodyPivot so they stay flat on floor)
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

  const torso = new THREE.Mesh(createSculptedCoatGeometry(), coatMat);
  torso.scale.set(1.04, 1.0, 0.76);
  torso.position.y = -0.02;
  torso.castShadow = true;
  torsoGroup.add(torso);

  const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.28, 6, 10), shirtMat);
  chest.position.set(0, 0.3, -0.09);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.044, 8, 16), accentMat);
  collar.rotation.x = Math.PI / 2 + 0.12;
  collar.position.set(0, 0.57, 0.01);
  torsoGroup.add(chest, collar);

  // Rounded pelvis/hips
  const hips = new THREE.Mesh(new THREE.SphereGeometry(0.175, 14, 10), pantsMat);
  hips.scale.set(1.06, 0.68, 0.82);
  torsoGroup.add(hips);

  // Sculpted backpack with glowing role emblem
  const pack = new THREE.Mesh(new THREE.CapsuleGeometry(0.132, 0.22, 8, 12), packMat);
  pack.scale.set(1.14, 1.0, 0.66);
  pack.position.set(0, 0.28, 0.19);
  pack.castShadow = true;
  const badge = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 10), glowAccentMat);
  badge.scale.set(1.5, 0.85, 0.4);
  badge.position.set(0, 0.38, 0.28);
  torsoGroup.add(pack, badge);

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

  // Head Group (with role headgear: Nurse Cap, Scholar Spectacles, Exorcist Collar, Herald Winged Band)
  const headGroup = new THREE.Group();
  headGroup.name = 'headGroup';
  headGroup.position.set(0, 0.62, 0);
  torsoGroup.add(headGroup);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.068, 0.12, 10), skinMat);
  neck.position.y = 0.02;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.185, 20, 16), faceMat);
  head.scale.set(0.94, 1.06, 0.96);
  head.position.y = 0.18;
  head.rotation.y = Math.PI / 2;
  headGroup.add(neck, head);

  const hairCrown = new THREE.Mesh(new THREE.SphereGeometry(0.194, 16, 12), hairMat);
  hairCrown.scale.set(0.98, 0.96, 1.04);
  hairCrown.position.set(0, 0.23, 0.03);
  headGroup.add(hairCrown);

  [-0.09, -0.02, 0.06, 0.12].forEach((bx, idx) => {
    const bang = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.14, 6), hairMat);
    bang.position.set(bx, 0.26 - (idx % 2) * 0.02, -0.155);
    bang.rotation.set(0.35, 0, Math.PI + (bx > 0 ? -0.25 : 0.25));
    headGroup.add(bang);
  });

  if (isGirl) {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), hairMat);
    bun.position.set(0, 0.16, 0.2);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.28, 8), hairMat);
    tail.position.set(0, 0.03, 0.24);
    tail.rotation.set(-0.35, 0, Math.PI);
    headGroup.add(bun, tail);
  }

  // Role-distinct Headgear
  if (role === 'healer') {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 0.06), coatMat);
    cap.position.set(0, 0.4, -0.04);
    cap.rotation.x = -0.18;
    const capCrossV = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.065, 0.018), glowAccentMat);
    capCrossV.position.set(0, 0.4, -0.072);
    const capCrossH = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.024, 0.018), glowAccentMat);
    capCrossH.position.set(0, 0.4, -0.072);
    headGroup.add(cap, capCrossV, capCrossH);
  } else if (role === 'decoder') {
    // Brass round scholar spectacles
    const rimL = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.007, 6, 14), brassMat);
    rimL.position.set(-0.058, 0.19, -0.18);
    const rimR = rimL.clone();
    rimR.position.x = 0.058;
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.008, 0.008), brassMat);
    bridge.position.set(0, 0.19, -0.18);
    headGroup.add(rimL, rimR, bridge);
  } else if (role === 'support') {
    // Golden winged herald headband
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.186, 0.016, 6, 18), glowAccentMat);
    band.rotation.x = Math.PI / 2 - 0.15;
    band.position.set(0, 0.28, 0);
    const wingL = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.16, 5), glowAccentMat);
    wingL.position.set(-0.2, 0.31, 0.02);
    wingL.rotation.z = 0.65;
    const wingR = wingL.clone();
    wingR.position.x = 0.2;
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
  const handL = new THREE.Mesh(new THREE.SphereGeometry(0.044, 10, 8), skinMat);
  handL.position.y = -0.24;
  forearmL.add(lowerArmL, handL);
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
  const handR = new THREE.Mesh(new THREE.SphereGeometry(0.044, 10, 8), skinMat);
  handR.position.y = -0.24;

  // Metallic handheld flashlight + Volumetric Light Beam Cone (100% coaxially aligned straight forward!)
  const torchGroup = new THREE.Group();
  torchGroup.name = 'torchGroup';
  torchGroup.position.set(0, -0.24, 0);

  const torch = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.021, 0.22, 10), metalMat);
  torch.position.set(0, -0.09, 0);
  const lens = new THREE.Mesh(
    new THREE.CircleGeometry(0.025, 10),
    new THREE.MeshBasicMaterial({ color: 0xfff8dc, fog: false })
  );
  lens.name = 'flashlightLens';
  lens.position.set(0, -0.205, 0);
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
  beam.position.set(0, -0.21, 0);

  torchGroup.add(torch, lens, beam);
  forearmR.add(lowerArmR, handR, torchGroup);
  armR.add(shoulderR, upperArmR, forearmR);
  torsoGroup.add(armR);

  // ---- MULTI-JOINT LEGS (Hip Thigh + Knee Shin) ----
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

    const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.26, 6, 10), pantsMat);
    calf.position.y = -0.16;
    const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.11, 6, 10), shoeMat);
    shoe.rotation.x = Math.PI / 2;
    shoe.position.set(0, -0.34, -0.045);
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.025, 0.21), soleMat);
    sole.position.set(0, -0.385, -0.045);

    shin.add(calf, shoe, sole);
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

const damp = (cur: number, target: number, lambda: number, dt: number): number =>
  cur + (target - cur) * Math.min(1, 1 - Math.exp(-lambda * dt));

/**
 * Silky-smooth multi-joint procedural animation controller for BOTH the local survivor
 * and all remote / AI Bot survivors!
 */
export function animateSurvivorRig(rig: THREE.Group, p: SurvivorAnimParams, dt: number): void {
  const body = rig.getObjectByName('bodyPivot');
  const torso = rig.getObjectByName('torsoGroup');
  const head = rig.getObjectByName('headGroup');
  const armL = rig.getObjectByName('armL');
  const forearmL = rig.getObjectByName('forearmL');
  const armR = rig.getObjectByName('armR');
  const forearmR = rig.getObjectByName('forearmR');
  const legL = rig.getObjectByName('legL');
  const shinL = rig.getObjectByName('shinL');
  const legR = rig.getObjectByName('legR');
  const shinR = rig.getObjectByName('shinR');
  const cape = rig.getObjectByName('cape');
  const beam = rig.getObjectByName('flashlightBeam');
  const lens = rig.getObjectByName('flashlightLens');
  const downedRing = rig.getObjectByName('downedRing');
  const speedAura = rig.getObjectByName('speedAura');
  const starCrown = rig.getObjectByName('starCrown');

  if (!body || !torso) return;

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
  if (speedAura) {
    speedAura.visible = p.speedBoosted && !p.isDowned && !p.isChaired;
    if (p.speedBoosted) {
      speedAura.rotation.z += dt * 4.5;
      const s = 0.95 + Math.sin(p.time * 9) * 0.12;
      speedAura.scale.set(s, s, 1);
    }
  }

  const moving = p.speed > 0.15;
  const freq = p.isDowned ? 4.8 : p.isCrouching ? 6.0 : p.isRunning ? 12.8 : 8.4;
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
  let forearmLPitch = -0.15;
  let armRPitch = 0.85; // holding flashlight forward
  let forearmRPitch = 0.2;
  let legLPitch = 0;
  let shinLPitch = 0;
  let legRPitch = 0;
  let shinRPitch = 0;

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
    // Seated struggling on the Blood Chair
    bodyY = 0.12;
    torsoPitch = -0.08 + Math.sin(p.time * 4.5) * 0.05;
    torsoRoll = Math.sin(p.time * 3.8) * 0.06;
    armLPitch = 0.45;
    forearmLPitch = 0.8;
    armRPitch = 0.45;
    forearmRPitch = 0.8;
    legLPitch = 1.35;
    shinLPitch = -1.35;
    legRPitch = 1.35;
    shinRPitch = -1.35;
  } else if (p.isCastingSkill) {
    // Dramatic raised-arm prayer / role skill cast pose!
    const pulse = Math.sin(p.time * 16) * 0.08;
    bodyY = 0.03 + Math.abs(pulse) * 0.4;
    torsoPitch = -0.14;
    armLPitch = 2.45 + pulse;
    forearmLPitch = 0.35;
    armRPitch = 2.35 - pulse;
    forearmRPitch = 0.25;
    legLPitch = 0.14;
    shinLPitch = -0.18;
    legRPitch = -0.14;
    shinRPitch = -0.12;
  } else if (p.isChanneling) {
    // Cleansing Shrine / Unlocking Gate / Reviving Teammate rhythmic two-hand motion!
    const work = Math.sin(p.time * 6.8);
    bodyY = -0.06;
    torsoPitch = 0.22;
    armLPitch = 1.05 + work * 0.22;
    forearmLPitch = 0.55 + Math.cos(p.time * 6.8) * 0.15;
    armRPitch = 1.05 - work * 0.22;
    forearmRPitch = 0.55;
    legLPitch = 0.12;
    shinLPitch = -0.2;
    legRPitch = -0.08;
    shinRPitch = -0.12;
  } else {
    // Standing / Walking / Sprinting / Crouching / Injured Limp
    const strideAmp = !moving ? 0 : p.isCrouching ? 0.42 : p.isRunning ? 0.78 : 0.48;
    const bounce = moving ? Math.abs(sinP) * (p.isRunning ? 0.055 : 0.025) : Math.sin(p.time * 2.4) * 0.016;

    bodyY = (p.isCrouching ? -0.26 : 0) + bounce;
    torsoPitch = p.isCrouching ? 0.28 : p.isRunning ? 0.18 : moving ? 0.06 : 0.015;
    // Smooth athletic turn-banking lean when turning while running!
    const bank = Math.max(-1, Math.min(1, p.turnBank ?? 0));
    torsoRoll = moving ? bank * (p.isRunning ? 0.16 : 0.08) : 0;
    if (p.isInjured) {
      // Injured 1/2 Heart limp: tilted torso + left arm clutching ribs
      torsoPitch += 0.14;
      torsoRoll += 0.12 + (moving ? Math.max(0, sinP) * 0.08 : 0);
    }

    legLPitch = sinP * strideAmp;
    legRPitch = -sinP * strideAmp;
    // Realistic knee bend when leg swings backward/upward!
    shinLPitch = p.isCrouching
      ? -0.78 - Math.max(0, -cosP) * 0.35
      : moving
      ? -Math.max(0, -cosP) * (p.isRunning ? 0.92 : 0.48)
      : 0;
    shinRPitch = p.isCrouching
      ? -0.78 - Math.max(0, cosP) * 0.35
      : moving
      ? -Math.max(0, cosP) * (p.isRunning ? 0.92 : 0.48)
      : 0;

    if (p.isInjured) {
      // Left arm clutches side while injured
      armLPitch = 0.55;
      forearmLPitch = 1.15;
    } else {
      armLPitch = -sinP * strideAmp * 0.85;
      forearmLPitch = moving ? 0.35 + Math.max(0, -sinP) * 0.4 : 0.12;
    }

    // Right arm holds flashlight smoothly forward horizontally (torch & beam align straight ahead along -Z!)
    armRPitch = p.flashlightOn ? 1.48 + (moving ? sinP * 0.1 : 0) : sinP * strideAmp * 0.85;
    forearmRPitch = p.flashlightOn ? 0.06 : moving ? 0.35 : 0.12;
  }

  const k = 12;
  body.position.y = damp(body.position.y, bodyY, k, dt);
  body.rotation.x = damp(body.rotation.x, bodyPitch, k, dt);
  body.rotation.z = damp(body.rotation.z, bodyRoll, k, dt);
  torso.rotation.x = damp(torso.rotation.x, torsoPitch, k, dt);
  torso.rotation.z = damp(torso.rotation.z, torsoRoll, k, dt);

  if (head) {
    head.rotation.x = damp(head.rotation.x, p.isDowned ? 0.95 : -torsoPitch * 0.45, k, dt);
    head.rotation.y = damp(head.rotation.y, moving ? 0 : Math.sin(p.time * 1.1) * 0.12, 6, dt);
  }
  if (armL) armL.rotation.x = damp(armL.rotation.x, armLPitch, k, dt);
  if (forearmL) forearmL.rotation.x = damp(forearmL.rotation.x, forearmLPitch, k, dt);
  if (armR) armR.rotation.x = damp(armR.rotation.x, armRPitch, k, dt);
  if (forearmR) forearmR.rotation.x = damp(forearmR.rotation.x, forearmRPitch, k, dt);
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
