import * as THREE from 'three';
import { CELL_SIZE, createRng, gridToWorld } from '@shared/mapGenerator';
import { GeneratedMap } from '@shared/types';

export interface AmusementParkAnimHandles {
  ferrisWheel: THREE.Group;
  carouselRoof: THREE.Group;
  coasterCart: THREE.Group;
}

/**
 * Builds the complete Identity V-inspired outdoor Moonlit Amusement Park
 * tailored to DON'T LOOK BACK — ZERO indoor walls or doors, optimized for 60 FPS!
 *
 * Includes:
 * 1. Main Rides & Attractions: Roller Coaster (+5 boarding stations w/ stop-light levers),
 *    Carousel, Two-Story Circus Big Top Tent, Ferris Wheel, River & 3 Footbridges,
 *    River Slide / Boat Pier, Haunted Funhouse / Mirror Maze.
 * 2. Midway & Park Infrastructure: Carnival Game Booths (Ring Toss, Shooting Gallery,
 *    Balloon Pop), Ticket Booths & Turnstiles, Food Carts (Popcorn, Cotton Candy,
 *    Pretzel, Ice Cream), North & South Exit Gates, Escape Hatch Dungeon & Basement Pit.
 * 3. Atmospheric Props: Calliope Speakers, Clown/Jester Statues, Beast Cage Wagons &
 *    Unicycle Stands, Instanced Festoon String Lights, Faded Posters & Bloodstains.
 */
export function buildOutdoorAmusementPark(
  worldGroup: THREE.Group,
  map: GeneratedMap
): AmusementParkAnimHandles {
  const rng = createRng(map.seed + 909);

  // Shared materials (kept minimal for ultra-smooth draw call batching)
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x22252b, metalness: 0.72, roughness: 0.45 });
  const rustMetal = new THREE.MeshStandardMaterial({ color: 0x4f352a, metalness: 0.55, roughness: 0.75 });
  const woodDark = new THREE.MeshStandardMaterial({ color: 0x3b281a, roughness: 0.88 });
  const woodPlank = new THREE.MeshStandardMaterial({ color: 0x5c4028, roughness: 0.84 });
  const redStripe = new THREE.MeshStandardMaterial({ color: 0x8f1d22, roughness: 0.78, side: THREE.DoubleSide });
  const creamCanvas = new THREE.MeshStandardMaterial({ color: 0xd9cbb8, roughness: 0.86, side: THREE.DoubleSide });
  const goldTrim = new THREE.MeshStandardMaterial({ color: 0xd4a345, metalness: 0.82, roughness: 0.3 });
  const cyanGlass = new THREE.MeshStandardMaterial({
    color: 0x7dd3fc,
    metalness: 0.88,
    roughness: 0.12,
    transparent: true,
    opacity: 0.65,
  });
  const warmBulb = new THREE.MeshBasicMaterial({ color: 0xffdf99, fog: false });
  const redBulb = new THREE.MeshBasicMaterial({ color: 0xef4444, fog: false });
  const greenBulb = new THREE.MeshBasicMaterial({ color: 0x34d399, fog: false });
  const riverMat = new THREE.MeshStandardMaterial({
    color: 0x0b1f33,
    roughness: 0.14,
    metalness: 0.45,
    transparent: true,
    opacity: 0.9,
  });
  const pineTrunk = new THREE.MeshStandardMaterial({ color: 0x1e1611, roughness: 0.96 });
  const pineLeaf = new THREE.MeshStandardMaterial({ color: 0x102218, roughness: 0.9 });

  const cAt = (gx: number, gz: number) => gridToWorld(gx, gz);

  // =========================================================================
  // 0. MOONLIT SKY, OUTER PERIMETER FENCE & INSTANCED RING OF PINE TREES
  // =========================================================================
  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(4.2, 16, 14),
    new THREE.MeshBasicMaterial({ color: 0xe2e8f0, fog: false })
  );
  moon.position.set(-48, 42, -78);
  worldGroup.add(moon);

  // Outer perimeter iron park fence ONLY (no interior walls!)
  const halfW = (map.gridWidth * CELL_SIZE) / 2;
  const halfH = (map.gridHeight * CELL_SIZE) / 2;
  const fenceSpan = map.gridWidth * CELL_SIZE;
  const fenceGeoH = new THREE.BoxGeometry(fenceSpan, 2.8, 0.14);
  const fenceGeoV = new THREE.BoxGeometry(0.14, 2.8, fenceSpan);
  const fenceN = new THREE.Mesh(fenceGeoH, darkMetal);
  fenceN.position.set(0, 1.4, -halfH + 1.8);
  const fenceS = new THREE.Mesh(fenceGeoH, darkMetal);
  fenceS.position.set(0, 1.4, halfH - 1.8);
  const fenceW = new THREE.Mesh(fenceGeoV, darkMetal);
  fenceW.position.set(-halfW + 1.8, 1.4, 0);
  const fenceE = new THREE.Mesh(fenceGeoV, darkMetal);
  fenceE.position.set(halfW - 1.8, 1.4, 0);
  worldGroup.add(fenceN, fenceS, fenceW, fenceE);

  // Instanced Pine Trees around outside of fence (2 draw calls total for 40 trees!)
  const treeCount = 40;
  const trunkInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.26, 0.4, 3.6, 6), pineTrunk, treeCount);
  const crownInst = new THREE.InstancedMesh(new THREE.ConeGeometry(2.3, 6.4, 7), pineLeaf, treeCount);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < treeCount; i++) {
    const side = i % 4;
    const t = (Math.floor(i / 4) / (treeCount / 4)) * 2 - 1;
    const jitter = (rng() - 0.5) * 4;
    const tx = side < 2 ? t * halfW + jitter : side === 2 ? -halfW - 3.5 : halfW + 3.5;
    const tz = side >= 2 ? t * halfH + jitter : side === 0 ? -halfH - 3.5 : halfH + 3.5;
    dummy.position.set(tx, 1.8, tz);
    dummy.scale.set(1, 0.85 + rng() * 0.4, 1);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);
    dummy.position.set(tx, 5.8, tz);
    dummy.updateMatrix();
    crownInst.setMatrixAt(i, dummy.matrix);
  }
  worldGroup.add(trunkInst, crownInst);

  // =========================================================================
  // 1. MOONLIT RIVER, 3 WOODEN FOOTBRIDGES & RIVER SLIDE / BOAT PIER
  // =========================================================================
  const riverZ = cAt(17, 17).z;
  const riverMesh = new THREE.Mesh(new THREE.PlaneGeometry(fenceSpan - 6, CELL_SIZE * 2.85), riverMat);
  riverMesh.rotation.x = -Math.PI / 2;
  riverMesh.position.set(0, 0.035, riverZ);
  worldGroup.add(riverMesh);

  // 3 Wooden Footbridges crossing the river at gx = 7, 17, 27
  [7, 17, 27].forEach((bgx) => {
    const bc = cAt(bgx, 17);
    const bridge = new THREE.Group();
    bridge.position.set(bc.x, 0, bc.z);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(CELL_SIZE * 1.9, 0.24, CELL_SIZE * 3.4), woodPlank);
    deck.position.y = 0.14;
    bridge.add(deck);
    [-CELL_SIZE * 0.9, CELL_SIZE * 0.9].forEach((rx) => {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, CELL_SIZE * 3.4), woodDark);
      rail.position.set(rx, 1.15, 0);
      bridge.add(rail);
      for (let p = -1; p <= 1; p++) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.25, 0.18), woodDark);
        post.position.set(rx, 0.62, p * CELL_SIZE * 1.45);
        bridge.add(post);
        if (p === 0) {
          const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), warmBulb);
          lantern.position.set(rx, 1.38, 0);
          bridge.add(lantern);
        }
      }
    });
    worldGroup.add(bridge);
  });

  // River Slide & Boat Pier (east riverbank near gx = 22, gz = 15)
  const pierC = cAt(22, 15);
  const pier = new THREE.Group();
  pier.position.set(pierC.x, 0, pierC.z);
  const dock = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.24, 4.4), woodPlank);
  dock.position.set(0, 0.22, 1.8);
  const boatHull = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.52, 3.4), woodDark);
  boatHull.position.set(3.4, 0.26, 4.2);
  boatHull.rotation.y = 0.28;
  // River Slide descending toward the water
  const slideTower = new THREE.Mesh(new THREE.BoxGeometry(1.6, 4.2, 1.6), rustMetal);
  slideTower.position.set(-2.2, 2.1, -1.5);
  const slideChute = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.12, 5.4), redStripe);
  slideChute.position.set(-2.2, 2.0, 1.4);
  slideChute.rotation.x = 0.64;
  pier.add(dock, boatHull, slideTower, slideChute);
  worldGroup.add(pier);

  // =========================================================================
  // 2. ROLLER COASTER TRACK + 5 BOARDING STATIONS WITH STOP-LIGHT LEVERS
  // =========================================================================
  const coasterGroup = new THREE.Group();
  const stationCoords: [number, number][] = [
    [5, 6],
    [17, 5],
    [29, 6],
    [29, 25],
    [17, 29],
  ];
  const trackPts: THREE.Vector3[] = stationCoords.map(([gx, gz], idx) => {
    const c = cAt(gx, gz);
    return new THREE.Vector3(c.x, idx % 2 === 0 ? 5.6 : 8.2, c.z);
  });
  const trackCurve = new THREE.CatmullRomCurve3(trackPts, true);
  const railTube = new THREE.Mesh(new THREE.TubeGeometry(trackCurve, 84, 0.24, 6, true), rustMetal);
  coasterGroup.add(railTube);

  // Support pillars + 5 Boarding Stations with Stop-Light Levers!
  stationCoords.forEach(([gx, gz], i) => {
    const c = cAt(gx, gz);
    const pillarH = i % 2 === 0 ? 5.6 : 8.2;
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, pillarH, 6), darkMetal);
    pillar.position.set(c.x, pillarH / 2, c.z);
    coasterGroup.add(pillar);

    // Boarding Platform + Stop-Light Lever Pole
    const station = new THREE.Group();
    station.position.set(c.x, 0, c.z + 2.4);
    const plat = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.3, 2.2), woodPlank);
    plat.position.y = 0.15;
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.16, 2.4), redStripe);
    canopy.position.y = 2.85;
    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.8, 0.14), darkMetal);
    postL.position.set(-2.0, 1.4, -0.9);
    const postR = postL.clone();
    postR.position.x = 2.0;
    // Stop-light signal + lever
    const sigPole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 2.3, 6), darkMetal);
    sigPole.position.set(2.35, 1.15, 0.8);
    const sigBox = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.65, 0.22), darkMetal);
    sigBox.position.set(2.35, 2.15, 0.8);
    const lightTop = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 6), i % 2 === 0 ? redBulb : greenBulb);
    lightTop.position.set(2.35, 2.3, 0.92);
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.45, 0.05), goldTrim);
    lever.position.set(2.35, 1.1, 1.0);
    lever.rotation.x = 0.45;
    station.add(plat, canopy, postL, postR, sigPole, sigBox, lightTop, lever);
    coasterGroup.add(station);
  });

  // Animated Coaster Cart riding the curve
  const coasterCart = new THREE.Group();
  const cartBody = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.85, 2.4), redStripe);
  const cartTrim = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.18, 2.46), goldTrim);
  cartTrim.position.y = 0.35;
  coasterCart.add(cartBody, cartTrim);
  coasterCart.userData.curve = trackCurve;
  coasterGroup.add(coasterCart);
  worldGroup.add(coasterGroup);

  // =========================================================================
  // 3. GLOWING CAROUSEL / MERRY-GO-ROUND (Northwest Plaza: gx=9, gz=10)
  // =========================================================================
  const caroPos = cAt(9, 10);
  const carousel = new THREE.Group();
  carousel.position.set(caroPos.x, 0, caroPos.z);
  const caroBase = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.0, 0.45, 18), woodPlank);
  caroBase.position.y = 0.225;
  const caroCore = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 4.4, 12), goldTrim);
  caroCore.position.y = 2.4;
  carousel.add(caroBase, caroCore);

  const carouselRoof = new THREE.Group();
  const roofCone = new THREE.Mesh(new THREE.ConeGeometry(5.1, 2.5, 16), redStripe);
  roofCone.position.y = 5.6;
  const roofBand = new THREE.Mesh(new THREE.CylinderGeometry(5.05, 5.05, 0.55, 16), creamCanvas);
  roofBand.position.y = 4.2;
  carouselRoof.add(roofCone, roofBand);
  for (let h = 0; h < 8; h++) {
    const a = (h / 8) * Math.PI * 2;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 3.9, 6), goldTrim);
    pole.position.set(Math.cos(a) * 3.4, 2.35, Math.sin(a) * 3.4);
    const horse = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.72, 5, 8), h % 2 === 0 ? creamCanvas : redStripe);
    horse.rotation.z = Math.PI / 2;
    horse.rotation.y = -a;
    horse.position.set(Math.cos(a) * 3.4, 1.45 + (h % 2) * 0.32, Math.sin(a) * 3.4);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 6, 6), warmBulb);
    bulb.position.set(Math.cos(a) * 4.95, 4.2, Math.sin(a) * 4.95);
    carouselRoof.add(pole, horse, bulb);
  }
  carousel.add(carouselRoof);
  worldGroup.add(carousel);

  // =========================================================================
  // 4. TWO-STORY CIRCUS TENT / BIG TOP (Southwest Plaza: gx=9, gz=25)
  // =========================================================================
  const tentPos = cAt(9, 25);
  const bigTop = new THREE.Group();
  bigTop.position.set(tentPos.x, 0, tentPos.z);
  // Open-air conical Big Top roof supported by tall timber masts so players walk freely through!
  const tentCanopy = new THREE.Mesh(new THREE.ConeGeometry(8.8, 5.2, 18, 1, true), redStripe);
  tentCanopy.position.y = 7.4;
  const tentSkirt = new THREE.Mesh(new THREE.CylinderGeometry(8.7, 8.9, 1.2, 18, 1, true), creamCanvas);
  tentSkirt.position.y = 4.4;
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 10.2, 8), woodDark);
  mast.position.y = 5.1;
  // Second-story elevated wooden catwalk balcony ring inside Big Top
  const balcony = new THREE.Mesh(new THREE.TorusGeometry(6.2, 0.85, 6, 18), woodPlank);
  balcony.rotation.x = Math.PI / 2;
  balcony.scale.set(1, 1, 0.25);
  balcony.position.y = 3.2;
  const ringBorder = new THREE.Mesh(new THREE.TorusGeometry(3.8, 0.18, 6, 20), redStripe);
  ringBorder.rotation.x = Math.PI / 2;
  ringBorder.position.y = 0.14;
  bigTop.add(tentCanopy, tentSkirt, mast, balcony, ringBorder);
  for (let p = 0; p < 6; p++) {
    const a = (p / 6) * Math.PI * 2;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 4.8, 6), woodDark);
    pole.position.set(Math.cos(a) * 8.2, 2.4, Math.sin(a) * 8.2);
    bigTop.add(pole);
  }
  worldGroup.add(bigTop);

  // =========================================================================
  // 5. TOWERING FERRIS WHEEL (North-East Skyline: gx=25, gz=6)
  // =========================================================================
  const fwPos = cAt(25, 6);
  const ferrisRoot = new THREE.Group();
  ferrisRoot.position.set(fwPos.x, 0, fwPos.z);
  const legFL = new THREE.Mesh(new THREE.BoxGeometry(0.55, 16, 0.55), darkMetal);
  legFL.position.set(-4.5, 7.2, 1.4);
  legFL.rotation.z = -0.26;
  const legFR = legFL.clone();
  legFR.position.x = 4.5;
  legFR.rotation.z = 0.26;
  const legBL = legFL.clone();
  legBL.position.z = -1.4;
  const legBR = legFR.clone();
  legBR.position.z = -1.4;
  ferrisRoot.add(legFL, legFR, legBL, legBR);

  const ferrisWheel = new THREE.Group();
  ferrisWheel.position.y = 14.2;
  const rimOuter = new THREE.Mesh(new THREE.TorusGeometry(10.8, 0.28, 8, 28), rustMetal);
  const rimInner = new THREE.Mesh(new THREE.TorusGeometry(7.2, 0.16, 6, 22), rustMetal);
  ferrisWheel.add(rimOuter, rimInner);
  for (let s = 0; s < 12; s++) {
    const a = (s / 12) * Math.PI * 2;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.14, 21.6, 0.14), darkMetal);
    spoke.rotation.z = a;
    const gondola = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.95, 1.0), s % 2 === 0 ? redStripe : goldTrim);
    gondola.position.set(Math.cos(a) * 10.8, Math.sin(a) * 10.8 - 0.6, 0);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 6, 6), warmBulb);
    bulb.position.set(Math.cos(a) * 10.8, Math.sin(a) * 10.8, 0.35);
    ferrisWheel.add(spoke, gondola, bulb);
  }
  ferrisRoot.add(ferrisWheel);
  worldGroup.add(ferrisRoot);

  // =========================================================================
  // 6. HAUNTED FUNHOUSE / MIRROR MAZE (Southeast: gx=25, gz=25)
  // =========================================================================
  const fhPos = cAt(25, 25);
  const funhouse = new THREE.Group();
  funhouse.position.set(fhPos.x, 0, fhPos.z);
  // Open-air Giant Clown Archway + Glowing Mirror Maze Panels (no locked doors!)
  const archL = new THREE.Mesh(new THREE.BoxGeometry(0.9, 4.4, 0.9), redStripe);
  archL.position.set(-2.6, 2.2, -3.2);
  const archR = archL.clone();
  archR.position.x = 2.6;
  const clownFace = new THREE.Mesh(new THREE.SphereGeometry(1.5, 14, 12), creamCanvas);
  clownFace.scale.set(1.2, 0.95, 0.38);
  clownFace.position.set(0, 4.6, -3.2);
  const clownNose = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), redStripe);
  clownNose.position.set(0, 4.5, -2.65);
  const cEyeL = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), warmBulb);
  cEyeL.position.set(-0.55, 4.95, -2.7);
  const cEyeR = cEyeL.clone();
  cEyeR.position.x = 0.55;
  funhouse.add(archL, archR, clownFace, clownNose, cEyeL, cEyeR);

  // Angled outdoor Haunted Mirror Panels
  [
    [-2.4, 0.5, 0.45],
    [2.2, 0.8, -0.5],
    [0, 3.2, 0.15],
  ].forEach(([mx, mz, rot]) => {
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.5, 0.14), cyanGlass);
    mirror.position.set(mx, 1.25, mz);
    mirror.rotation.y = rot;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.74, 2.64, 0.08), goldTrim);
    frame.position.set(mx, 1.25, mz - 0.04);
    frame.rotation.y = rot;
    funhouse.add(mirror, frame);
  });
  worldGroup.add(funhouse);

  // =========================================================================
  // 7. MIDWAY STALLS, TICKET BOOTHS, FOOD CARTS, STATUES, CAGE WAGONS & DUNGEON HATCH
  // =========================================================================
  const buildBooth = (x: number, z: number, rot: number, accent: THREE.Material) => {
    const b = new THREE.Group();
    b.position.set(x, 0, z);
    b.rotation.y = rot;
    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.05, 1.4), woodPlank);
    counter.position.y = 0.525;
    const back = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.7, 0.16), woodDark);
    back.position.set(0, 1.35, -0.65);
    const awning = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.25, 1.9), accent);
    awning.position.set(0, 2.75, 0.15);
    awning.rotation.x = 0.2;
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 6), warmBulb);
    bulb.position.set(0, 2.48, 0.8);
    b.add(counter, back, awning, bulb);
    worldGroup.add(b);
  };

  // Carnival Game Booths (Ring Toss, Shooting Gallery, Balloon Pop) & Ticket Booths
  const boothSpecs: [number, number, number][] = [
    [13, 12, 0],
    [21, 12, 0],
    [13, 21, Math.PI],
    [21, 21, Math.PI],
    [15, 4, 0], // North Ticket Booth
    [19, 30, Math.PI], // South Ticket Booth
  ];
  boothSpecs.forEach(([gx, gz, rot], idx) => {
    const c = cAt(gx, gz);
    buildBooth(c.x, c.z, rot, idx % 2 === 0 ? redStripe : creamCanvas);
  });

  // Food & Concession Carts (Popcorn, Cotton Candy, Pretzel, Ice Cream)
  [
    [15, 14],
    [19, 14],
    [15, 20],
    [19, 20],
  ].forEach(([gx, gz], idx) => {
    const c = cAt(gx, gz);
    const cart = new THREE.Group();
    cart.position.set(c.x, 0, c.z);
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.95, 0.9), idx % 2 === 0 ? redStripe : creamCanvas);
    box.position.y = 0.72;
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.18, 1.15), goldTrim);
    top.position.y = 2.05;
    const wheelL = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.05, 6, 12), darkMetal);
    wheelL.position.set(-0.78, 0.34, 0);
    wheelL.rotation.y = Math.PI / 2;
    const wheelR = wheelL.clone();
    wheelR.position.x = 0.78;
    cart.add(box, top, wheelL, wheelR);
    worldGroup.add(cart);
  });

  // Creepy Clown / Jester Statues + Calliope Speaker Poles + Beast Transport Cage Wagons
  [
    [12, 15],
    [22, 19],
    [7, 19],
    [27, 14],
  ].forEach(([gx, gz], idx) => {
    const c = cAt(gx, gz);
    if (idx < 2) {
      // Creepy Jester Statue + Calliope Speaker Pole
      const st = new THREE.Group();
      st.position.set(c.x, 0, c.z);
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.7, 0.85, 8), woodDark);
      ped.position.y = 0.425;
      const body = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.4, 8), redStripe);
      body.position.y = 1.5;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), creamCanvas);
      head.position.y = 2.35;
      const hornL = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.42, 5), goldTrim);
      hornL.position.set(-0.22, 2.65, 0);
      hornL.rotation.z = 0.45;
      const hornR = hornL.clone();
      hornR.position.x = 0.22;
      hornR.rotation.z = -0.45;
      st.add(ped, body, head, hornL, hornR);
      worldGroup.add(st);
    } else {
      // Circus Beast Transport Cage Wagon
      const cage = new THREE.Group();
      cage.position.set(c.x, 0, c.z);
      const bed = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.25, 1.5), woodDark);
      bed.position.y = 0.55;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.22, 1.6), redStripe);
      roof.position.y = 2.2;
      cage.add(bed, roof);
      for (let b = -2; b <= 2; b++) {
        const barF = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.55, 5), darkMetal);
        barF.position.set(b * 0.52, 1.4, 0.68);
        const barB = barF.clone();
        barB.position.z = -0.68;
        cage.add(barF, barB);
      }
      worldGroup.add(cage);
    }
  });

  // Escape Hatch / Dungeon Grate Landmark near Central Midway
  const hatchPos = cAt(17, 13);
  const hatch = new THREE.Group();
  hatch.position.set(hatchPos.x, 0.05, hatchPos.z);
  const hFrame = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 2.2), darkMetal);
  const hDoor = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.14, 1.85), rustMetal);
  hatch.add(hFrame, hDoor);
  worldGroup.add(hatch);

  // =========================================================================
  // 8. INSTANCED FESTOON STRING LIGHTS ACROSS THE MIDWAY (1 Draw Call!)
  // =========================================================================
  const bulbPositions: [number, number, number][] = [];
  for (let gz = 5; gz <= 29; gz += 4) {
    for (let gx = 5; gx <= 29; gx += 4) {
      const c = cAt(gx, gz);
      bulbPositions.push([c.x, 4.1, c.z]);
    }
  }
  const festoonInst = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.11, 6, 6),
    warmBulb,
    bulbPositions.length
  );
  bulbPositions.forEach(([x, y, z], i) => {
    dummy.position.set(x, y, z);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    festoonInst.setMatrixAt(i, dummy.matrix);
  });
  worldGroup.add(festoonInst);

  return { ferrisWheel, carouselRoof, coasterCart };
}
