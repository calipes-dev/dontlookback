import * as THREE from 'three';
import { ScoutBehavior, ScoutFamiliarKind } from '@shared/types';
import { enhanceScoutPlumageMaterial } from './HorrorShaders';

/** Procedural realistic brown owl scalloped plumage texture (chestnut/umber back OR mottled tawny breast!) */
function createOwlFeatherTexture(variant: 'back' | 'breast' | 'wing'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  if (variant === 'breast') {
    // Warm tawny-cream owl chest with realistic dark brown arrowhead/chevron feather bars
    const bg = ctx.createLinearGradient(0, 0, 0, 512);
    bg.addColorStop(0, '#a88460');
    bg.addColorStop(0.5, '#c4a47e');
    bg.addColorStop(1, '#8c6947');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 512);

    const rows = 20;
    const cols = 12;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const fx = (c + (r % 2) * 0.5) * (512 / cols);
        const fy = r * (512 / rows);
        const fw = 512 / cols;
        const fh = (512 / rows) * 1.45;

        // Soft cream feather vane
        ctx.fillStyle = r % 2 === 0 ? '#cfb28d' : '#bea07b';
        ctx.beginPath();
        ctx.ellipse(fx, fy, fw * 0.52, fh * 0.58, 0, 0, Math.PI * 2);
        ctx.fill();

        // Dark espresso central shaft & horizontal mottling bar (signature Great Horned / Barn Owl breast!)
        ctx.strokeStyle = 'rgba(54, 31, 16, 0.78)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(fx, fy - fh * 0.36);
        ctx.lineTo(fx, fy + fh * 0.42);
        ctx.stroke();

        ctx.fillStyle = 'rgba(66, 38, 20, 0.65)';
        ctx.beginPath();
        ctx.ellipse(fx, fy + fh * 0.14, fw * 0.32, fh * 0.12, 0, 0, Math.PI * 2);
        ctx.fill();

        // Delicate barb highlights
        ctx.strokeStyle = 'rgba(232, 212, 184, 0.32)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(fx, fy, fw * 0.46, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
      }
    }
  } else if (variant === 'wing') {
    // Realistic barred brown flight primaries with alternating dark espresso & warm chestnut bands
    ctx.fillStyle = '#4a2d18';
    ctx.fillRect(0, 0, 512, 512);

    // Horizontal flight-feather barring
    for (let y = 0; y < 512; y += 36) {
      ctx.fillStyle = y % 72 === 0 ? 'rgba(132, 88, 50, 0.72)' : 'rgba(32, 18, 10, 0.78)';
      ctx.fillRect(0, y, 512, 20);
    }
    // Fine diagonal feather barb lines
    ctx.strokeStyle = 'rgba(196, 152, 106, 0.24)';
    ctx.lineWidth = 1.4;
    for (let i = -512; i < 1024; i += 9) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 180, 512);
      ctx.stroke();
    }
    // Darker feather tips for dramatic shadow shading
    const tipGrad = ctx.createLinearGradient(0, 0, 0, 512);
    tipGrad.addColorStop(0, 'rgba(24, 14, 8, 0.35)');
    tipGrad.addColorStop(0.7, 'rgba(0, 0, 0, 0)');
    tipGrad.addColorStop(1, 'rgba(18, 10, 6, 0.85)');
    ctx.fillStyle = tipGrad;
    ctx.fillRect(0, 0, 512, 512);
  } else {
    // Rich dark chestnut & umber brown dorsal feathers with tawny speckled tips
    ctx.fillStyle = '#3d2413';
    ctx.fillRect(0, 0, 512, 512);

    const rows = 22;
    const cols = 14;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const fx = (c + (r % 2) * 0.5) * (512 / cols);
        const fy = r * (512 / rows);
        const fw = (512 / cols) * 0.62;
        const fh = (512 / rows) * 0.92;
        const shade = ((r * 7 + c * 13) % 5) / 5;
        const rr = Math.round(74 + shade * 42);
        const gg = Math.round(45 + shade * 28);
        const bb = Math.round(24 + shade * 16);

        ctx.fillStyle = `rgb(${rr},${gg},${bb})`;
        ctx.beginPath();
        ctx.ellipse(fx, fy, fw, fh, 0, 0, Math.PI * 2);
        ctx.fill();

        // Dark overlap shadow around lower edge of each feather
        ctx.strokeStyle = 'rgba(20, 11, 6, 0.72)';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.arc(fx, fy, fw * 0.94, 0.1 * Math.PI, 0.9 * Math.PI);
        ctx.stroke();

        // Subtle warm ochre/tawny fleck near feather tip
        if ((r + c) % 2 === 0) {
          ctx.fillStyle = 'rgba(188, 146, 98, 0.58)';
          ctx.beginPath();
          ctx.ellipse(fx, fy + fh * 0.32, fw * 0.28, fh * 0.16, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Procedural nocturnal vampire bat fur & veined leathery wing membrane texture */
function createBatMembraneTexture(isFur: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  if (isFur) {
    ctx.fillStyle = '#1b161b';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 650; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 256;
      const len = 8 + Math.random() * 14;
      ctx.strokeStyle = i % 3 === 0 ? 'rgba(66, 52, 58, 0.55)' : 'rgba(14, 10, 14, 0.7)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (Math.random() - 0.5) * 4, y + len);
      ctx.stroke();
    }
  } else {
    // Dark leathery bat patagium membrane with eerie faint crimson veins
    const g = ctx.createRadialGradient(128, 128, 20, 128, 128, 160);
    g.addColorStop(0, '#2a1c21');
    g.addColorStop(1, '#140e12');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);

    ctx.strokeStyle = 'rgba(115, 28, 36, 0.34)';
    ctx.lineWidth = 1.5;
    for (let v = 0; v < 14; v++) {
      ctx.beginPath();
      let vx = (v / 14) * 256;
      let vy = 0;
      ctx.moveTo(vx, vy);
      for (let s = 0; s < 6; s++) {
        vx += (Math.random() - 0.5) * 32;
        vy += 46;
        ctx.lineTo(vx, vy);
      }
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Shared soft radial ground shadow disc for grounded shadow shading at any altitude */
function createGroundShadowDisc(): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(0,0,0,0.72)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.32)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1.15, 1.15),
    new THREE.MeshBasicMaterial({
      map: t,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
    })
  );
  mesh.name = 'scoutGroundShadow';
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

/**
 * Builds a realistic, articulated 3D Brown Owl for outdoor maps (Amusement Park):
 * - Layered brown plumage & mottled tawny chest with custom GLSL color grading & shadow shading
 * - Heart-shaped facial disc, curved hooked beak, feathered ear tufts (plumicorns)
 * - Recessed creepy glowing crimson-red eyes with additive aura & dark pupils
 * - Multi-joint Inner + Outer Wings with individually sculpted fanned primary flight feathers
 * - Articulated barred fan tail + feathered legs with 3 curved talons for realistic hopping!
 */
export function buildScoutOwlRig(): THREE.Group {
  const root = new THREE.Group();
  root.userData.kind = 'owl';
  root.userData.wingPhase = 0;
  root.userData.hopPhase = 0;

  const backMat = enhanceScoutPlumageMaterial(
    new THREE.MeshStandardMaterial({
      map: createOwlFeatherTexture('back'),
      roughness: 0.86,
      metalness: 0.04,
    }),
    'owl'
  );
  const breastMat = enhanceScoutPlumageMaterial(
    new THREE.MeshStandardMaterial({
      map: createOwlFeatherTexture('breast'),
      roughness: 0.88,
      metalness: 0.03,
    }),
    'owl'
  );
  const wingMat = enhanceScoutPlumageMaterial(
    new THREE.MeshStandardMaterial({
      map: createOwlFeatherTexture('wing'),
      roughness: 0.84,
      metalness: 0.05,
      side: THREE.DoubleSide,
    }),
    'owl'
  );
  const darkFeatherMat = enhanceScoutPlumageMaterial(
    new THREE.MeshStandardMaterial({
      color: 0x2b190d,
      roughness: 0.88,
    }),
    'owl'
  );
  const discMat = enhanceScoutPlumageMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xb08e68,
      roughness: 0.88,
    }),
    'owl'
  );
  const beakMat = new THREE.MeshStandardMaterial({
    color: 0x1e1814,
    roughness: 0.32,
    metalness: 0.25,
  });
  const eyeCoreMat = new THREE.MeshBasicMaterial({
    color: 0xff1626,
    fog: false,
  });
  const eyeHaloMat = new THREE.MeshBasicMaterial({
    color: 0xff2a38,
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const pupilMat = new THREE.MeshBasicMaterial({ color: 0x160003, fog: false });

  // Main body pivot (pitches smoothly between upright hop posture and horizontal flight!)
  const bodyPivot = new THREE.Group();
  bodyPivot.name = 'bodyPivot';
  bodyPivot.position.y = 0.36;
  root.add(bodyPivot);

  // Sculpted plump avian torso (LatheGeometry teardrop profile)
  const bodyPts = [
    new THREE.Vector2(0.01, -0.24),
    new THREE.Vector2(0.11, -0.21),
    new THREE.Vector2(0.19, -0.09),
    new THREE.Vector2(0.22, 0.08),
    new THREE.Vector2(0.19, 0.22),
    new THREE.Vector2(0.13, 0.30),
    new THREE.Vector2(0.02, 0.33),
  ];
  const torso = new THREE.Mesh(new THREE.LatheGeometry(bodyPts, 18), backMat);
  torso.scale.set(0.95, 1.0, 1.08);
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyPivot.add(torso);

  // Mottled lighter tawny-cream breast shield along the front (+Z)
  const breast = new THREE.Mesh(new THREE.SphereGeometry(0.195, 14, 12), breastMat);
  breast.scale.set(0.84, 1.18, 0.62);
  breast.position.set(0, 0.03, 0.125);
  breast.castShadow = true;
  bodyPivot.add(breast);

  // ---- ARTICULATED OWL HEAD (capable of eerie 120° owl swivel & head-tilt!) ----
  const headGroup = new THREE.Group();
  headGroup.name = 'headGroup';
  headGroup.position.set(0, 0.32, 0.04);
  bodyPivot.add(headGroup);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.165, 16, 14), backMat);
  cranium.scale.set(1.06, 0.96, 0.98);
  cranium.position.y = 0.06;
  cranium.castShadow = true;
  headGroup.add(cranium);

  // Heart-shaped concave Owl Facial Discs framing the eyes
  [-1, 1].forEach((side) => {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.084, 0.084, 0.028, 14), discMat);
    disc.rotation.x = Math.PI / 2;
    disc.rotation.z = side * 0.14;
    disc.position.set(side * 0.062, 0.062, 0.132);
    headGroup.add(disc);

    // Dark recessed feather rim around each facial disc for horror depth
    const discRim = new THREE.Mesh(new THREE.TorusGeometry(0.082, 0.012, 6, 16), darkFeatherMat);
    discRim.position.set(side * 0.062, 0.062, 0.142);
    headGroup.add(discRim);

    // Iconic Horned Owl Ear Tufts (plumicorns) swept fiercely back!
    const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.14, 7), darkFeatherMat);
    tuft.position.set(side * 0.105, 0.195, 0.01);
    tuft.rotation.set(-0.28, 0, -side * 0.42);
    headGroup.add(tuft);

    // CREEPY GLOWING CRIMSON-RED OWL EYES!
    const eyeSocket = new THREE.Mesh(new THREE.SphereGeometry(0.044, 10, 8), darkFeatherMat);
    eyeSocket.position.set(side * 0.06, 0.068, 0.138);
    const eyeBall = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 10), eyeCoreMat);
    eyeBall.position.set(side * 0.06, 0.068, 0.148);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), pupilMat);
    pupil.scale.set(0.65, 1.35, 0.5);
    pupil.position.set(side * 0.06, 0.068, 0.178);
    const eyeHalo = new THREE.Mesh(new THREE.SphereGeometry(0.064, 10, 8), eyeHaloMat);
    eyeHalo.name = side === -1 ? 'eyeHaloL' : 'eyeHaloR';
    eyeHalo.position.set(side * 0.06, 0.068, 0.155);
    headGroup.add(eyeSocket, eyeBall, pupil, eyeHalo);
  });

  // Sharp curved dark hooked owl beak
  const beakUpper = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.095, 7), beakMat);
  beakUpper.position.set(0, 0.022, 0.175);
  beakUpper.rotation.x = Math.PI * 0.62;
  const beakLower = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.05, 6), beakMat);
  beakLower.position.set(0, 0.004, 0.16);
  beakLower.rotation.x = Math.PI * 0.72;
  headGroup.add(beakUpper, beakLower);

  // ---- MULTI-JOINT ARTICULATED WINGS (Inner Wing + Outer Primary Wing + Fanned Flight Feathers!) ----
  const buildOwlWing = (side: -1 | 1) => {
    const inner = new THREE.Group();
    inner.name = side === -1 ? 'wingL' : 'wingR';
    inner.position.set(side * 0.18, 0.17, -0.02);

    // Sculpted upper covert airfoil
    const innerBlade = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.042, 0.28), wingMat);
    innerBlade.position.set(side * 0.22, 0, -0.04);
    innerBlade.castShadow = true;
    inner.add(innerBlade);

    // Secondary scalloped feathers along trailing edge
    for (let s = 0; s < 4; s++) {
      const sec = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.24, 5), wingMat);
      sec.scale.set(1.0, 1.0, 0.24);
      sec.rotation.x = -Math.PI / 2;
      sec.position.set(side * (0.1 + s * 0.095), -0.008, -0.18);
      inner.add(sec);
    }

    // Outer Hand / Primary Wing (hinged at elbow so wings bend & flex gracefully mid-flap!)
    const outer = new THREE.Group();
    outer.name = side === -1 ? 'outerWingL' : 'outerWingR';
    outer.position.set(side * 0.44, 0, 0.01);

    const outerBlade = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.032, 0.24), wingMat);
    outerBlade.position.set(side * 0.18, 0, -0.05);
    outerBlade.castShadow = true;
    outer.add(outerBlade);

    // 5 Individually Fanned Primary Flight Feathers (classic spreading owl wingtips!)
    for (let p = 0; p < 5; p++) {
      const frac = p / 4;
      const featherLen = 0.28 + (1 - Math.abs(frac - 0.35)) * 0.14;
      const prim = new THREE.Mesh(new THREE.ConeGeometry(0.038, featherLen, 5), wingMat);
      prim.scale.set(1.0, 1.0, 0.2);
      prim.rotation.z = -side * (Math.PI / 2 - 0.12 - frac * 0.38);
      prim.rotation.y = side * (-0.08 + frac * 0.22);
      prim.position.set(side * (0.34 + (1 - frac) * 0.12), 0, 0.03 - frac * 0.16);
      prim.castShadow = true;
      outer.add(prim);
    }

    inner.add(outer);
    return inner;
  };
  bodyPivot.add(buildOwlWing(-1), buildOwlWing(1));

  // ---- ARTICULATED BARRED FAN TAIL ----
  const tailGroup = new THREE.Group();
  tailGroup.name = 'tailGroup';
  tailGroup.position.set(0, -0.19, -0.14);
  for (let t = -2; t <= 2; t++) {
    const tf = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.018, 0.28), wingMat);
    tf.position.set(t * 0.044, 0, -0.13);
    tf.rotation.y = -t * 0.14;
    tf.castShadow = true;
    tailGroup.add(tf);
  }
  bodyPivot.add(tailGroup);

  // ---- FEATHERED OWL LEGS + SHARP CURVED TALONS (animated for ground hopping!) ----
  const buildTalonLeg = (side: -1 | 1) => {
    const leg = new THREE.Group();
    leg.name = side === -1 ? 'legL' : 'legR';
    leg.position.set(side * 0.085, -0.18, 0.02);

    const drumstick = new THREE.Mesh(new THREE.CapsuleGeometry(0.046, 0.09, 5, 8), breastMat);
    drumstick.position.y = -0.06;
    const tarsus = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.015, 0.11, 6), darkFeatherMat);
    tarsus.position.y = -0.14;
    leg.add(drumstick, tarsus);

    // 3 curved black talons gripping forward + 1 rear hallux
    [-0.28, 0, 0.28].forEach((ang) => {
      const toe = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.075, 5), beakMat);
      toe.rotation.x = Math.PI * 0.58;
      toe.rotation.z = ang;
      toe.position.set(Math.sin(ang) * 0.024, -0.195, 0.036);
      leg.add(toe);
    });
    const backToe = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.055, 5), beakMat);
    backToe.rotation.x = -Math.PI * 0.55;
    backToe.position.set(0, -0.195, -0.028);
    leg.add(backToe);
    return leg;
  };
  bodyPivot.add(buildTalonLeg(-1), buildTalonLeg(1));

  // Subtle eerie crimson spotting ring (appears only when locking onto a survivor!)
  const spotRing = new THREE.Mesh(
    new THREE.RingGeometry(0.28, 0.42, 20),
    new THREE.MeshBasicMaterial({
      color: 0xff1e2d,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
  );
  spotRing.name = 'spotRing';
  spotRing.rotation.x = -Math.PI / 2;
  spotRing.position.y = 0.08;
  spotRing.visible = false;
  root.add(spotRing);

  // Dynamic altitude-responsive ground shadow disc (kept positioned at world y=0.025 in HorrorScene)
  const groundShadow = createGroundShadowDisc();
  root.userData.groundShadow = groundShadow;
  root.userData.eyeHaloMat = eyeHaloMat;

  return root;
}

/**
 * Builds a realistic, articulated 3D Creepy Vampire Bat for indoor maps (Hospital, School, Underground):
 * - Dark furry hunched body with color grading & shadow shading
 * - Large twitching pointed ears, snarling fanged snout, and glowing creepy red eyes
 * - Multi-joint leathery dark-veined patagium wings with bone finger struts & thumb claws!
 */
export function buildScoutBatRig(): THREE.Group {
  const root = new THREE.Group();
  root.userData.kind = 'bat';
  root.userData.wingPhase = 0;
  root.userData.hopPhase = 0;

  const furMat = enhanceScoutPlumageMaterial(
    new THREE.MeshStandardMaterial({
      map: createBatMembraneTexture(true),
      roughness: 0.88,
      metalness: 0.05,
    }),
    'bat'
  );
  const memMat = enhanceScoutPlumageMaterial(
    new THREE.MeshStandardMaterial({
      map: createBatMembraneTexture(false),
      roughness: 0.56,
      metalness: 0.08,
      side: THREE.DoubleSide,
    }),
    'bat'
  );
  const boneMat = new THREE.MeshStandardMaterial({ color: 0x261d22, roughness: 0.6 });
  const fangMat = new THREE.MeshBasicMaterial({ color: 0xf4eee6 });
  const eyeCoreMat = new THREE.MeshBasicMaterial({ color: 0xff1122, fog: false });
  const eyeHaloMat = new THREE.MeshBasicMaterial({
    color: 0xff2434,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });

  const bodyPivot = new THREE.Group();
  bodyPivot.name = 'bodyPivot';
  bodyPivot.position.y = 0.24;
  root.add(bodyPivot);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.22, 6, 10), furMat);
  torso.scale.set(0.95, 1.0, 0.85);
  torso.castShadow = true;
  bodyPivot.add(torso);

  // Head + Large Pointed Ears + Fanged Vampire Snout + Glowing Red Eyes
  const headGroup = new THREE.Group();
  headGroup.name = 'headGroup';
  headGroup.position.set(0, 0.19, 0.05);
  bodyPivot.add(headGroup);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 12, 10), furMat);
  head.scale.set(1.02, 0.9, 1.12);
  head.castShadow = true;
  headGroup.add(head);

  const snout = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.095, 6), boneMat);
  snout.rotation.x = Math.PI * 0.45;
  snout.position.set(0, -0.015, 0.11);
  headGroup.add(snout);

  [-1, 1].forEach((side) => {
    // Tall swept bat ears
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.044, 0.175, 6), memMat);
    ear.scale.set(0.65, 1.0, 0.42);
    ear.position.set(side * 0.068, 0.125, -0.01);
    ear.rotation.set(-0.18, side * 0.22, -side * 0.34);
    headGroup.add(ear);

    // Tiny white fangs
    const fang = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.032, 4), fangMat);
    fang.rotation.x = Math.PI;
    fang.position.set(side * 0.022, -0.045, 0.125);
    headGroup.add(fang);

    // Creepy glowing red bat eyes!
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 8), eyeCoreMat);
    eye.position.set(side * 0.046, 0.026, 0.098);
    const halo = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), eyeHaloMat);
    halo.position.set(side * 0.046, 0.026, 0.104);
    headGroup.add(eye, halo);
  });

  // Multi-joint Scalloped Leathery Bat Wings
  const buildBatWing = (side: -1 | 1) => {
    const inner = new THREE.Group();
    inner.name = side === -1 ? 'wingL' : 'wingR';
    inner.position.set(side * 0.095, 0.08, -0.01);

    // Leading arm bone strut + thumb hook
    const armBone = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.34, 6), boneMat);
    armBone.rotation.z = side * Math.PI * 0.48;
    armBone.position.set(side * 0.16, 0.02, 0.03);
    inner.add(armBone);

    const innerMemShape = new THREE.Shape();
    innerMemShape.moveTo(0, 0.04);
    innerMemShape.lineTo(side * 0.32, 0.04);
    innerMemShape.quadraticCurveTo(side * 0.24, -0.14, side * 0.14, -0.22);
    innerMemShape.quadraticCurveTo(side * 0.06, -0.14, 0, -0.20);
    innerMemShape.closePath();
    const innerMem = new THREE.Mesh(new THREE.ShapeGeometry(innerMemShape), memMat);
    innerMem.rotation.x = -Math.PI / 2;
    innerMem.castShadow = true;
    inner.add(innerMem);

    const outer = new THREE.Group();
    outer.name = side === -1 ? 'outerWingL' : 'outerWingR';
    outer.position.set(side * 0.32, 0.02, 0.03);

    // Scalloped bat wingtip membrane with 3 elongated finger struts!
    const outerMemShape = new THREE.Shape();
    outerMemShape.moveTo(0, 0.02);
    outerMemShape.lineTo(side * 0.44, 0.04);
    outerMemShape.quadraticCurveTo(side * 0.30, -0.09, side * 0.26, -0.24);
    outerMemShape.quadraticCurveTo(side * 0.14, -0.12, side * 0.08, -0.26);
    outerMemShape.quadraticCurveTo(side * 0.02, -0.14, 0, -0.20);
    outerMemShape.closePath();
    const outerMem = new THREE.Mesh(new THREE.ShapeGeometry(outerMemShape), memMat);
    outerMem.rotation.x = -Math.PI / 2;
    outerMem.castShadow = true;
    outer.add(outerMem);

    [
      { ex: 0.44, ez: 0.02 },
      { ex: 0.26, ez: -0.22 },
      { ex: 0.09, ez: -0.24 },
    ].forEach((f) => {
      const len = Math.hypot(f.ex, f.ez);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.009, len, 5), boneMat);
      strut.rotation.z = Math.PI / 2;
      strut.rotation.y = Math.atan2(-f.ez, side * f.ex);
      strut.position.set(side * f.ex * 0.5, 0.005, f.ez * 0.5);
      outer.add(strut);
    });

    inner.add(outer);
    return inner;
  };
  bodyPivot.add(buildBatWing(-1), buildBatWing(1));

  // Small tail membrane + hind feet
  const tailGroup = new THREE.Group();
  tailGroup.name = 'tailGroup';
  tailGroup.position.set(0, -0.14, -0.05);
  const tailMem = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.16, 4), memMat);
  tailMem.rotation.x = -Math.PI / 2;
  tailMem.scale.set(1.0, 1.0, 0.18);
  tailMem.position.z = -0.06;
  tailGroup.add(tailMem);
  bodyPivot.add(tailGroup);

  const legL = new THREE.Group();
  legL.name = 'legL';
  legL.position.set(-0.05, -0.14, 0);
  const footL = new THREE.Mesh(new THREE.ConeGeometry(0.015, 0.08, 4), boneMat);
  footL.position.y = -0.04;
  legL.add(footL);
  const legR = legL.clone();
  legR.name = 'legR';
  legR.position.x = 0.05;
  bodyPivot.add(legL, legR);

  const spotRing = new THREE.Mesh(
    new THREE.RingGeometry(0.24, 0.36, 18),
    new THREE.MeshBasicMaterial({
      color: 0xff1e2d,
      transparent: true,
      opacity: 0.58,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
  );
  spotRing.name = 'spotRing';
  spotRing.rotation.x = -Math.PI / 2;
  spotRing.position.y = 0.06;
  spotRing.visible = false;
  root.add(spotRing);

  root.userData.groundShadow = createGroundShadowDisc();
  root.userData.eyeHaloMat = eyeHaloMat;
  return root;
}

const damp = (cur: number, target: number, lambda: number, dt: number): number =>
  cur + (target - cur) * Math.min(1, 1 - Math.exp(-lambda * dt));

export interface ScoutAnimParams {
  behavior: ScoutBehavior;
  altitude: number;
  speed: number;
  turnBank: number;
  time: number;
}

/**
 * Realistic Procedural Flight & Hop Animation Controller for the Entity's Owl & Bat:
 * - Flying: multi-joint curved avian wingbeats with outer-wing flex lag + periodic soaring glides!
 * - Spotting: fierce predatory hover with flaring glowing crimson eyes & pulsing spot ring!
 * - Hopping: folded wings + spring-loaded parabolic ground hops + uncanny owl head-swivel scans!
 */
export function animateScoutRig(rig: THREE.Group, p: ScoutAnimParams, dt: number): void {
  let j = rig.userData.joints as
    | {
        body?: THREE.Object3D;
        head?: THREE.Object3D;
        wingL?: THREE.Object3D;
        outerWingL?: THREE.Object3D;
        wingR?: THREE.Object3D;
        outerWingR?: THREE.Object3D;
        tail?: THREE.Object3D;
        legL?: THREE.Object3D;
        legR?: THREE.Object3D;
        spotRing?: THREE.Object3D;
      }
    | undefined;
  if (!j) {
    j = {
      body: rig.getObjectByName('bodyPivot'),
      head: rig.getObjectByName('headGroup'),
      wingL: rig.getObjectByName('wingL'),
      outerWingL: rig.getObjectByName('outerWingL'),
      wingR: rig.getObjectByName('wingR'),
      outerWingR: rig.getObjectByName('outerWingR'),
      tail: rig.getObjectByName('tailGroup'),
      legL: rig.getObjectByName('legL'),
      legR: rig.getObjectByName('legR'),
      spotRing: rig.getObjectByName('spotRing'),
    };
    rig.userData.joints = j;
  }

  const { body, head, wingL, outerWingL, wingR, outerWingR, tail, legL, legR, spotRing } = j;
  if (!body) return;

  const isOwl = (rig.userData.kind as ScoutFamiliarKind) === 'owl';
  const isHopping = p.behavior === 'hopping' && p.altitude < 0.45;
  const isSpotting = p.behavior === 'spotting';

  // Eye glow flares intensely crimson when spotting a survivor!
  const eyeHaloMat = rig.userData.eyeHaloMat as THREE.MeshBasicMaterial | undefined;
  if (eyeHaloMat) {
    const pulse = isSpotting ? 0.72 + Math.sin(p.time * 16) * 0.24 : 0.42 + Math.sin(p.time * 4.5) * 0.1;
    eyeHaloMat.opacity = pulse;
  }

  if (spotRing) {
    spotRing.visible = isSpotting;
    if (isSpotting) {
      const s = 1.0 + Math.sin(p.time * 10) * 0.2;
      spotRing.scale.set(s, s, 1);
      spotRing.rotation.z += dt * 4.5;
    }
  }

  let bodyY = isOwl ? 0.36 : 0.24;
  let bodyPitch = 0;
  let bodyRoll = 0;
  let wingFlapZ = 0;
  let wingFoldY = 0;
  let wingPitchX = 0;
  let outerFlapZ = 0;
  let outerFoldY = 0;
  let headYaw = 0;
  let headPitch = 0;
  let headRoll = 0;
  let tailPitch = 0;
  let legPitch = 0;

  if (isHopping) {
    // ---- REALISTIC GROUND HOPPING GAIT ----
    // 1.05s rhythm matching GameEngine's hop-burst cadence:
    // 0.00..0.12 crouch anticipation -> 0.12..0.46 spring parabolic hop -> 0.46..1.05 landed head-swivel scan!
    rig.userData.hopPhase = ((rig.userData.hopPhase as number) || 0) + dt;
    const cycle = ((rig.userData.hopPhase as number) % 1.05) / 1.05;

    if (cycle < 0.12) {
      // Crouch anticipation before jumping
      const t = cycle / 0.12;
      bodyY = (isOwl ? 0.34 : 0.22) - Math.sin(t * Math.PI) * 0.055;
      bodyPitch = 0.22 * t;
      legPitch = 0.32 * t;
      wingFlapZ = isOwl ? -1.18 : -1.05;
      wingFoldY = isOwl ? 0.95 : 0.88;
      outerFoldY = isOwl ? -0.9 : -0.82;
    } else if (cycle < 0.46) {
      // Crisp airborne parabolic bird hop!
      const u = (cycle - 0.12) / 0.34;
      const arc = Math.sin(u * Math.PI);
      bodyY = (isOwl ? 0.35 : 0.23) + arc * (isOwl ? 0.26 : 0.18);
      bodyPitch = 0.12 - arc * 0.18;
      // Subtle quick balance flutter of folded wings at apex of the hop
      wingFlapZ = (isOwl ? -1.02 : -0.78) + arc * 0.48;
      wingFoldY = (isOwl ? 0.86 : 0.72) - arc * 0.32;
      outerFoldY = isOwl ? -0.72 : -0.62;
      outerFlapZ = arc * 0.22;
      legPitch = -0.35 * arc;
      tailPitch = 0.25 * arc;
    } else {
      // Landed & eerie owl head-swivel / head-tilt scan!
      const scanU = (cycle - 0.46) / 0.59;
      bodyY = isOwl ? 0.34 : 0.22;
      bodyPitch = 0.04;
      wingFlapZ = isOwl ? -1.22 : -1.1;
      wingFoldY = isOwl ? 1.02 : 0.92;
      outerFoldY = isOwl ? -0.96 : -0.88;
      tailPitch = -0.14;
      // Uncanny predator owl curiosity head-tilt + sharp 65° swivel!
      headYaw = Math.sin(p.time * 2.4) * (isOwl ? 0.95 : 0.45);
      headRoll = Math.sin(scanU * Math.PI) * (isOwl ? 0.34 : 0.16);
      headPitch = -0.06;
    }
  } else {
    // ---- REALISTIC AERODYNAMIC FLIGHT / PREDATORY HOVER ----
    const flapSpeed = isOwl
      ? isSpotting
        ? 11.5
        : 7.4
      : isSpotting
      ? 16.5
      : 12.8;
    rig.userData.wingPhase = ((rig.userData.wingPhase as number) || 0) + dt * flapSpeed;
    const wp = (rig.userData.wingPhase as number) || 0;

    // Owl mixes 3 strong wingbeats with brief eerie silent soaring glides (bats beat continuously!)
    const glideBlend =
      isOwl && !isSpotting && p.speed > 2.0
        ? Math.max(0, Math.sin(p.time * 0.85) - 0.35) / 0.65
        : 0;

    const beat = Math.sin(wp);
    const laggedBeat = Math.sin(wp - 0.58); // Outer primary wing flex lags realistically behind inner wing!

    const amp = isOwl ? 0.72 : 0.84;
    wingFlapZ = (beat * amp + 0.06) * (1 - glideBlend) + 0.12 * glideBlend;
    outerFlapZ = (laggedBeat * (isOwl ? 0.52 : 0.66) - 0.08) * (1 - glideBlend) - 0.1 * glideBlend;
    wingPitchX = Math.cos(wp) * 0.24 * (1 - glideBlend);
    wingFoldY = 0.08 * (1 - glideBlend);
    outerFoldY = 0;

    // Vertical lift bob opposite the downstroke (real wing downstroke lifts the torso!)
    bodyY = (isOwl ? 0.36 : 0.24) - beat * (isOwl ? 0.075 : 0.055) * (1 - glideBlend);
    // Horizontal flight body pitch (+X pitches forward along +Z) vs upright spotting hover
    bodyPitch = isSpotting ? 0.38 : isOwl ? 0.82 : 0.62;
    bodyRoll = Math.max(-0.55, Math.min(0.55, p.turnBank * 0.45));

    // Head stays level scanning ahead while body pitches forward in flight!
    headPitch = isSpotting ? -0.15 : -bodyPitch * 0.72;
    headYaw = isSpotting ? 0 : Math.sin(p.time * 2.1) * 0.24;
    tailPitch = 0.24 + beat * 0.12;
    // Tuck legs backward cleanly during flight
    legPitch = -1.15;
  }

  const k = isHopping ? 16 : 13;
  body.position.y = damp(body.position.y, bodyY, k, dt);
  body.rotation.x = damp(body.rotation.x, bodyPitch, k, dt);
  body.rotation.z = damp(body.rotation.z, bodyRoll, k, dt);

  if (head) {
    head.rotation.x = damp(head.rotation.x, headPitch, 14, dt);
    head.rotation.y = damp(head.rotation.y, headYaw, 12, dt);
    head.rotation.z = damp(head.rotation.z, headRoll, 12, dt);
  }

  if (wingL) {
    wingL.rotation.z = damp(wingL.rotation.z, -wingFlapZ, 18, dt);
    wingL.rotation.y = damp(wingL.rotation.y, wingFoldY, 14, dt);
    wingL.rotation.x = damp(wingL.rotation.x, wingPitchX, 16, dt);
  }
  if (outerWingL) {
    outerWingL.rotation.z = damp(outerWingL.rotation.z, -outerFlapZ, 18, dt);
    outerWingL.rotation.y = damp(outerWingL.rotation.y, outerFoldY, 14, dt);
  }
  if (wingR) {
    wingR.rotation.z = damp(wingR.rotation.z, wingFlapZ, 18, dt);
    wingR.rotation.y = damp(wingR.rotation.y, -wingFoldY, 14, dt);
    wingR.rotation.x = damp(wingR.rotation.x, wingPitchX, 16, dt);
  }
  if (outerWingR) {
    outerWingR.rotation.z = damp(outerWingR.rotation.z, outerFlapZ, 18, dt);
    outerWingR.rotation.y = damp(outerWingR.rotation.y, -outerFoldY, 14, dt);
  }

  if (tail) tail.rotation.x = damp(tail.rotation.x, tailPitch, 12, dt);
  if (legL) legL.rotation.x = damp(legL.rotation.x, legPitch, 14, dt);
  if (legR) legR.rotation.x = damp(legR.rotation.x, legPitch, 14, dt);
}
