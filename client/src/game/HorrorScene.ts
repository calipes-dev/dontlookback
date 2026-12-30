import * as THREE from 'three';
import {
  CELL_SIZE,
  generateMap,
  gridToWorld,
  hasLineOfSight,
  isSwimmingAt,
  isWalkable,
  worldToGrid,
} from '@shared/mapGenerator';
import {
  GeneratedMap,
  LocationTheme,
  PlayerInputPayload,
  PlayerState,
  RoomStatePayload,
  SkillVfxKind,
  SurfaceType,
  SurvivorRole,
  VideoQuality,
} from '@shared/types';
import { SURVIVOR_ROLES } from '@shared/roles';
import {
  createBloodPoolTexture,
  createMonsterFaceBumpTexture,
  createMonsterFaceTexture,
  createTatteredRobeTexture,
  createThemeTextures,
} from './ProceduralTextures';
import { getSculptedEntityHeadGeo, getSculptedEntityHunchGeo } from './SdfSculpt';
import { computeGroundedFootTarget, solveSagittalLegIK } from './TwoBoneIK';
import {
  createFlowingRiverMaterial,
  enhanceArchitectureMaterial,
  enhanceEntityFaceMaterial,
  enhanceEntityRobeMaterial,
  enhanceHardSurfaceMaterial,
  enhanceWetSurfaceMaterial,
  horrorShaderUniforms,
} from './HorrorShaders';
import { HorrorEnvironmentIBL } from './HorrorEnvironmentIBL';
import { paintThemeTexturesAsync, WorkerThemeTextures } from './WorkerTextureLoader';
import {
  ArticulatedCritter,
  buildMenuBackdropRoom,
  buildRealisticCockroach,
  buildRealisticSpider,
  buildRealisticWorm,
  populateEnvironmentDetails,
} from './EnvironmentDetails';
import type { AmusementParkAnimHandles } from './AmusementParkBuilder';
import {
  AnimatedGLBHandle,
  animateSurvivorRig,
  buildNameplateSprite,
  buildRoleSurvivorRig,
  buildSilhouetteOverlay,
  getRoleHexColor,
  tryAttachGLBModel,
} from './CharacterModels';
import { animateScoutRig, buildScoutBatRig, buildScoutOwlRig } from './ScoutModels';
import { soundEngine } from '../audio/SoundEngine';

export interface PlayerVitals {
  battery: number;
  stamina: number;
  isCrouching: boolean;
  isRunning: boolean;
  isExhausted: boolean;
  surface: SurfaceType;
  nearbyHidingSpot: string | null;
}

interface SceneCallbacks {
  onSendInput: (input: PlayerInputPayload) => void;
  onInteract: () => void;
  onStopInteract?: () => void;
  onUseSkill: () => void;
  onCallHelp?: () => void;
  onToggleMic?: () => void;
  onToggleMinimap?: () => void;
  onFlashlightBlind?: () => void;
  onPromptChange: (prompt: string | null) => void;
  onFlashlightChange: (on: boolean) => void;
  onPointerLockChange: (locked: boolean) => void;
  onVitalsChange?: (vitals: PlayerVitals) => void;
  onFpsChange?: (fps: number) => void;
  onSpectateTargetChange?: (label: string | null) => void;
}

export class HorrorScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private callbacks: SceneCallbacks;

  private map: GeneratedMap | null = null;
  private worldGroup = new THREE.Group();
  private numpadTex: THREE.CanvasTexture | null = null;
  private numpadShared: {
    housingGeo: THREE.BoxGeometry;
    housingMat: THREE.MeshStandardMaterial;
    screenGeo: THREE.PlaneGeometry;
    ledGeo: THREE.SphereGeometry;
    faceGeo: THREE.PlaneGeometry;
    faceMat: THREE.MeshStandardMaterial;
    activeKeyGeo: THREE.BoxGeometry;
    activeKeyMat: THREE.MeshBasicMaterial;
  } | null = null;
  private doorMeshes = new Map<
    string,
    {
      pivot: THREE.Group;
      handle: THREE.Group;
      anim: number;
      numpads: { screenMat: THREE.MeshBasicMaterial; ledMat: THREE.MeshBasicMaterial; activeKey: THREE.Mesh }[];
    }
  >();
  private hidingSpotMeshes = new Map<
    string,
    { doorL?: THREE.Group; doorR?: THREE.Group; anim: number }
  >();
  private shrineMeshes = new Map<
    string,
    {
      crystal: THREE.Mesh;
      ring: THREE.Mesh;
      outerRing: THREE.Mesh | null;
      mat: THREE.MeshStandardMaterial;
      numpads: { screenMat: THREE.MeshBasicMaterial; ledMat: THREE.MeshBasicMaterial; activeKey: THREE.Mesh }[];
    }
  >();
  private palletMeshes = new Map<string, { pivot: THREE.Group; group: THREE.Group; anim: number }>();
  private chairMeshes = new Map<string, { group: THREE.Group; ropes: THREE.Group }>();
  private chestMeshes = new Map<
    string,
    { group: THREE.Group; lid: THREE.Group; glowMat: THREE.MeshBasicMaterial; anim: number }
  >();
  private hatchMesh: { group: THREE.Group; glowMat: THREE.MeshBasicMaterial } | null = null;
  private exitGateMeshes = new Map<
    string,
    {
      signMat: THREE.MeshBasicMaterial;
      light: THREE.PointLight | null;
      doorL: THREE.Group;
      doorR: THREE.Group;
      numpad: { screenMat: THREE.MeshBasicMaterial; ledMat: THREE.MeshBasicMaterial; activeKey: THREE.Mesh };
      anim: number;
    }
  >();
  private trapMeshes = new Map<string, { jawL: THREE.Mesh; jawR: THREE.Mesh; anim: number }>();
  private critters: ArticulatedCritter[] = [];
  private ceilingFans: THREE.Group[] = [];
  private parkAnims: AmusementParkAnimHandles | null = null;
  private tmpVec = new THREE.Vector3();
  private lastLosCheckMs = 0;
  private lastEntityOccluded = true;
  private lastLightSortMs = 0;
  private lastEmittedPrompt: string | null = null;
  private windowSkyMats: THREE.MeshBasicMaterial[] = [];
  private lightningTimer = 0;
  private playerMeshes = new Map<
    string,
    {
      group: THREE.Group;
      silhouette: THREE.Group;
      nameplate: THREE.Sprite;
      name: string;
      role: SurvivorRole;
      targetX: number;
      targetZ: number;
      targetYaw: number;
      velX: number;
      velZ: number;
      lastSyncMs: number;
      smoothSpeed: number;
      lastOccluded: boolean;
    }
  >();
  private localPlayerMesh: THREE.Group | null = null;
  private localNameplate: THREE.Sprite | null = null;
  private localPlayerName = '';
  private localPlayerRole: SurvivorRole | null = null;
  private chairMouseDragging = false;
  private chairMouseLastX = 0;
  private chairMouseLastY = 0;
  private creatureMesh: THREE.Group | null = null;
  private scoutMesh: THREE.Group | null = null;
  private scoutShadowMesh: THREE.Mesh | null = null;
  private scoutPrevYaw = 0;
  private creatureNet = { x: 0, z: 0, velX: 0, velZ: 0, lastSyncMs: 0, initialized: false };
  private netPingMs = 40;
  private lastSentInputKey = '';
  private entitySilhouette: THREE.Group | null = null;
  // Pre-allocated zero-GC pooled Skill VFX (zero runtime Geometry/Material creation -> 60 FPS on mobile!)
  private vfxPool: {
    active: boolean;
    group: THREE.Group;
    ring: THREE.Mesh;
    halo: THREE.Mesh;
    motes: THREE.Mesh[];
    mat: THREE.MeshBasicMaterial;
    kind: SkillVfxKind;
    age: number;
    maxAge: number;
    maxScale: number;
  }[] = [];
  // Zero-GC pooled 3D Fracture Physics fragments (bonk blood bursts, bone/spark shards, shattering pallet splinters!)
  private debrisPool: {
    active: boolean;
    mesh: THREE.Mesh;
    vx: number;
    vy: number;
    vz: number;
    rx: number;
    ry: number;
    rz: number;
    age: number;
    maxAge: number;
    baseScaleX: number;
    baseScaleY: number;
    baseScaleZ: number;
    bounce: number;
    kind: 'blood' | 'wood' | 'bone' | 'spark' | 'water';
  }[] = [];
  private debrisMats: {
    blood: THREE.MeshStandardMaterial;
    wood: THREE.MeshStandardMaterial;
    bone: THREE.MeshStandardMaterial;
    spark: THREE.MeshBasicMaterial;
    water: THREE.MeshStandardMaterial;
  } | null = null;
  private debrisGeos: {
    droplet: THREE.BufferGeometry;
    splinter: THREE.BufferGeometry;
  } | null = null;
  private localWasSwimming = false;
  private localSwimSplashTimer = 0;
  private entityWasSwimming = false;
  private entitySwimSplashTimer = 0;
  private remoteSwimState = new Map<string, { wasSwim: boolean; splashT: number }>();
  // Persistent ring-buffered wet glossy blood splatter floor decals spawned on every bonk!
  private splatterPool: THREE.Mesh[] = [];
  private splatterCursor = 0;
  private prevPalletStates = new Map<string, string>();
  private prevTrapStates = new Map<string, boolean>();
  private isMobileGpu = false;
  private blindCharge = 0;
  private blindCooldown = 0;
  private skillCastTimers = new Map<string, number>();
  private hitShakeTimer = 0;
  private ceilingLights: {
    x: number;
    z: number;
    color: number;
    mesh: THREE.Mesh;
    cone?: THREE.Mesh;
    flickering: boolean;
    broken: boolean;
  }[] = [];
  private envIbl: HorrorEnvironmentIBL;
  private pooledRoomLights: THREE.PointLight[] = [];
  private glbMixers: AnimatedGLBHandle[] = [];
  private particles: THREE.Points | null = null;
  private holyLightFlash: THREE.PointLight | null = null;
  private holyFlashIntensity = 0;
  private chairFocusLight: THREE.PointLight | null = null;
  private menuLampGroup: THREE.Group | null = null;
  private menuDollsGroup: THREE.Group | null = null;
  private jumpscareTimer = 0;
  private timeoutJumpscareTimer = 0;
  private bonkSwingTimer = 0;
  private catchChairPos = new THREE.Vector3();
  private catchOpenAngle = 0;
  private prevLocalStatus: string = 'alive';
  private prevMimicMode: string = 'none';
  private mimicBurstTimer = 0;
  private jumpscareLight: THREE.PointLight | null = null;
  private lastSpectateLabel: string | null = null;
  private electricShockBolts: {
    active: boolean;
    timer: number;
    midSparkFired: boolean;
    shrineX: number;
    shrineZ: number;
    playerId: string;
    reseedTimer: number;
    mainLine: THREE.Line;
    glowLine: THREE.Line;
    auraGroup: THREE.Group;
  }[] = [];

  // Local player controller
  private flashlight: THREE.SpotLight;
  private flashlightTarget = new THREE.Object3D();
  private flashlightOn = true;
  private yaw = 0;
  private pitch = 0;
  private targetYaw = 0;
  private targetPitch = 0;
  private freeLookActive = false;
  private freeLookYawOffset = 0;
  private freeLookPitchOffset = 0;
  private characterYaw = 0;
  private characterTurnBank = 0;
  private velX = 0;
  private velZ = 0;
  private smoothCamPos = new THREE.Vector3(0, 1.8, 3);
  private pos = new THREE.Vector3(0, 1.65, 0);
  private keysPressed = new Set<string>();
  private mobileMove = { x: 0, y: 0 };
  private mobileRunning = false;
  private mobileCrouching = false;
  private holdingInteract = false;
  private mobileHoldingInteract = false;
  private currentEyeHeight = 1.65;
  private battery = 100;
  private stamina = 100;
  private isExhausted = false;
  private lastVitalsEmit = 0;
  private lastVitalsKey = '';
  private lastWaterReflMs = 0;
  private fpsFrames = 0;
  private fpsLastSampleMs = performance.now();
  private lastEmittedFps = -1;
  private isPointerLocked = false;
  private localId: string | null = null;
  private roomState: RoomStatePayload | null = null;
  private spectateIndex = 0;
  private headBobPhase = 0;
  private footstepTimer = 0;
  private lastInputSend = 0;
  private animFrameId: number | null = null;
  private lastFrameTime = performance.now();
  private menuMode = true;
  private quality: VideoQuality = 'high';

  constructor(container: HTMLElement, callbacks: SceneCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070709);
    this.scene.fog = new THREE.FogExp2(0x070709, 0.036);

    this.isMobileGpu =
      typeof window !== 'undefined' &&
      ('ontouchstart' in window ||
        navigator.maxTouchPoints > 0 ||
        Math.min(window.innerWidth, window.innerHeight) <= 540);

    this.camera = new THREE.PerspectiveCamera(
      74,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      this.isMobileGpu ? 58 : 260
    );
    this.scene.add(this.camera);

    // Crisp MSAA on Desktop; disable heavy 4x MSAA on mobile tile GPUs for a major FPS boost!
    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: !this.isMobileGpu,
        precision: this.isMobileGpu ? 'mediump' : 'highp',
        powerPreference: 'high-performance',
      });
    } catch {
      this.renderer = new THREE.WebGLRenderer({
        antialias: false,
        precision: 'mediump',
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false,
      });
    }
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
    });
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.38;
    container.appendChild(this.renderer.domElement);
    this.envIbl = new HorrorEnvironmentIBL(this.renderer);
    this.scene.environment = this.envIbl.getEnvironment('menu');
    this.scene.environmentIntensity = 0.68;

    // Rich cinematic horror color & shadow shading: cool slate sky fill, warm earthy bounce & raking rim light
    const hemi = new THREE.HemisphereLight(0x5b6f8c, 0x1e1816, 0.88);
    this.scene.add(hemi);
    const ambient = new THREE.AmbientLight(0x231f2b, 0.48);
    this.scene.add(ambient);
    // Subtle raking moonlit/overhead rim directional light (carves crisp normal-map & pilaster depth!)
    const rimDir = new THREE.DirectionalLight(0x7d95b8, 0.44);
    rimDir.position.set(14, 24, -10);
    this.scene.add(rimDir);

    // Dramatic player flashlight slicing cleanly through the horror fog with crisp PCF soft shadows
    // Placed in world space ahead of the character's hand (NEVER behind the character at the camera!)
    this.flashlight = new THREE.SpotLight(0xfff4dc, 12.2, 44, Math.PI / 4.2, 0.62, 1.05);
    this.flashlight.castShadow = true;
    this.flashlight.shadow.mapSize.set(512, 512);
    this.flashlight.shadow.bias = -0.0005;
    this.flashlight.shadow.normalBias = 0.025;
    this.flashlight.shadow.camera.near = 0.2;
    this.flashlight.shadow.camera.far = 36;
    this.scene.add(this.flashlight);
    this.scene.add(this.flashlightTarget);
    this.flashlight.target = this.flashlightTarget;

    // Unified dynamic FX PointLight attached to camera (reused for Holy burst & Jumpscare chiaroscuro -> saves 2 PBR shader loops!)
    this.jumpscareLight = new THREE.PointLight(0xd4a498, 0, 7.5, 1.0);
    this.camera.add(this.jumpscareLight);
    this.holyLightFlash = this.jumpscareLight;

    // Warm overhead Blood Chair light (reuses pooledRoomLights[0] when chaired -> saves another full PBR shader loop!)
    this.chairFocusLight = null;

    // Dynamic PointLight pool: 2 pooled dynamic lights on mobile, 3 on desktop for dramatic flickering corridors & wet reflections!
    const roomLightCount = this.isMobileGpu ? 2 : 3;
    for (let i = 0; i < roomLightCount; i++) {
      const pl = new THREE.PointLight(0xffe3ba, 0, 19, 1.35);
      pl.position.set(0, -10, 0);
      this.scene.add(pl);
      this.pooledRoomLights.push(pl);
    }

    this.scene.add(this.worldGroup);
    this.initVfxPool();
    this.createParticles();
    this.applyQuality(this.quality);
    this.setupMenuHallway();

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    document.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mouseup', this.handleWindowMouseUp);
    this.renderer.domElement.addEventListener('mousedown', this.handleCanvasMouseDown);

    this.initElectricShockPool();
    this.lastFrameTime = performance.now();
    this.loop();
  }

  public applyQuality(quality: VideoQuality): void {
    this.quality = quality;
    const dpr = window.devicePixelRatio || 1;
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy?.() || 1;

    let targetRatio = 1.0;
    let enableShadows = false;
    let shadowSize = 512;
    let aniso = 1;

    if (this.isMobileGpu) {
      if (quality === 'low') {
        targetRatio = Math.min(dpr, 0.68);
        aniso = 1;
      } else if (quality === 'medium') {
        targetRatio = Math.min(dpr, 0.85);
        aniso = Math.min(2, maxAniso);
      } else if (quality === 'high') {
        targetRatio = Math.min(dpr, 1.05);
        aniso = Math.min(2, maxAniso);
      } else {
        targetRatio = Math.min(dpr, 1.25);
        enableShadows = true;
        shadowSize = 512;
        aniso = Math.min(4, maxAniso);
      }
    } else {
      if (quality === 'low') {
        targetRatio = Math.min(dpr, 0.78);
        aniso = 1;
      } else if (quality === 'medium') {
        targetRatio = Math.min(dpr, 0.95);
        aniso = Math.min(2, maxAniso);
      } else if (quality === 'high') {
        targetRatio = Math.min(dpr, 1.1);
        aniso = Math.min(4, maxAniso);
      } else {
        targetRatio = Math.min(dpr, 1.5);
        enableShadows = true;
        shadowSize = 1024;
        aniso = Math.min(4, maxAniso);
      }
    }

    // Fast-path water reflection shaders on mobile & low quality for higher FPS!
    horrorShaderUniforms.uDetail.value = this.isMobileGpu || quality === 'low' ? 0 : 1;

    this.renderer.setPixelRatio(targetRatio);
    this.renderer.setSize(
      Math.max(1, this.container.clientWidth),
      Math.max(1, this.container.clientHeight),
      false
    );
    this.renderer.shadowMap.enabled = enableShadows;
    if (enableShadows) {
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      if (this.flashlight.shadow.mapSize.width !== shadowSize) {
        this.flashlight.shadow.mapSize.set(shadowSize, shadowSize);
        this.flashlight.shadow.map?.dispose();
        this.flashlight.shadow.map = null;
      }
    }
    this.flashlight.castShadow = enableShadows;

    // Update anisotropic filtering on active world textures so hallways stay sharp at grazing angles
    this.worldGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of mats) {
        const std = m as THREE.MeshStandardMaterial;
        if (std.map && std.map.anisotropy !== aniso) {
          std.map.anisotropy = aniso;
          std.map.needsUpdate = true;
        }
        if (std.normalMap && std.normalMap.anisotropy !== aniso) {
          std.normalMap.anisotropy = aniso;
          std.normalMap.needsUpdate = true;
        }
      }
    });
  }

  /** Pre-allocates reusable pooled 3D VFX meshes once at startup (ZERO lag/GC during skill casts!) */
  private initVfxPool(): void {
    const poolSize = this.isMobileGpu ? 3 : 5;
    const ringGeo = new THREE.RingGeometry(0.45, 0.78, 20);
    const haloGeo = new THREE.TorusGeometry(0.92, 0.045, 6, 20);
    const moteGeo = new THREE.OctahedronGeometry(0.11, 0);

    for (let s = 0; s < poolSize; s++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const group = new THREE.Group();
      group.visible = false;

      const ring = new THREE.Mesh(ringGeo, mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.1;

      const halo = new THREE.Mesh(haloGeo, mat);
      halo.rotation.x = Math.PI / 2;
      halo.position.y = 0.85;

      const motes: THREE.Mesh[] = [];
      const moteCount = this.isMobileGpu ? 4 : 6;
      for (let m = 0; m < moteCount; m++) {
        const mesh = new THREE.Mesh(moteGeo, mat);
        group.add(mesh);
        motes.push(mesh);
      }

      group.add(ring, halo);
      this.scene.add(group);
      this.vfxPool.push({
        active: false,
        group,
        ring,
        halo,
        motes,
        mat,
        kind: 'heal',
        age: 0,
        maxAge: 1,
        maxScale: 4,
      });
    }

    // ---- Pre-allocated Fracture Physics Pool (Bonk blood bursts, bone/spark shards, wooden pallet splinters!) ----
    const dropletGeo = new THREE.OctahedronGeometry(0.055, 0);
    const splinterGeo = new THREE.BoxGeometry(0.08, 0.032, 0.34);
    this.debrisGeos = { droplet: dropletGeo, splinter: splinterGeo };
    this.debrisMats = {
      blood: enhanceWetSurfaceMaterial(
        new THREE.MeshStandardMaterial({
          color: 0x990a10,
          emissive: 0x2a0204,
          emissiveIntensity: 0.35,
          roughness: 0.1,
          metalness: 0.25,
        }),
        'blood'
      ),
      wood: new THREE.MeshStandardMaterial({ color: 0x4e3522, roughness: 0.88, metalness: 0.04 }),
      bone: new THREE.MeshStandardMaterial({ color: 0xd6cab4, roughness: 0.55, metalness: 0.08 }),
      spark: new THREE.MeshBasicMaterial({ color: 0xfde047, fog: false }),
      water: new THREE.MeshStandardMaterial({
        color: 0xcffafe,
        emissive: 0x22d3ee,
        emissiveIntensity: 0.22,
        roughness: 0.08,
        metalness: 0.15,
        transparent: true,
        opacity: 0.84,
      }),
    };

    const debrisCount = this.isMobileGpu ? 28 : 48;
    for (let i = 0; i < debrisCount; i++) {
      const mesh = new THREE.Mesh(dropletGeo, this.debrisMats.blood);
      mesh.visible = false;
      this.scene.add(mesh);
      this.debrisPool.push({
        active: false,
        mesh,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        age: 0,
        maxAge: 1,
        baseScaleX: 1,
        baseScaleY: 1,
        baseScaleZ: 1,
        bounce: 0.35,
        kind: 'blood',
      });
    }

    // ---- Pre-allocated Persistent Wet Blood Splatter Floor Decals (glisten under flashlights after every bonk!) ----
    const splatterGeo = new THREE.PlaneGeometry(1.45, 1.45);
    const splatterMat = enhanceWetSurfaceMaterial(
      new THREE.MeshStandardMaterial({
        map: createBloodPoolTexture(),
        transparent: true,
        opacity: 0.94,
        roughness: 0.1,
        metalness: 0.26,
        depthWrite: false,
      }),
      'blood'
    );
    const splatterCount = this.isMobileGpu ? 10 : 18;
    for (let i = 0; i < splatterCount; i++) {
      const dec = new THREE.Mesh(splatterGeo, splatterMat);
      dec.rotation.x = -Math.PI / 2;
      dec.visible = false;
      this.scene.add(dec);
      this.splatterPool.push(dec);
    }
  }

  /** Spawns an explosive 3D rigid-body burst (bonk blood + bone/spark shards, wood splinters, or 3D water splashes!) */
  private spawnFractureBurst(
    kind: 'bonk_blood' | 'wood_shatter' | 'spark_burst' | 'water_splash' | 'water_plunge',
    x: number,
    y: number,
    z: number
  ): void {
    if (!this.debrisMats || !this.debrisGeos || this.debrisPool.length === 0) return;
    if (Math.hypot(x - this.pos.x, z - this.pos.z) > 28) return;

    const count =
      kind === 'bonk_blood'
        ? this.isMobileGpu
          ? 14
          : 22
        : kind === 'wood_shatter'
        ? this.isMobileGpu
          ? 12
          : 20
        : kind === 'water_plunge'
        ? this.isMobileGpu
          ? 10
          : 16
        : kind === 'water_splash'
        ? this.isMobileGpu
          ? 5
          : 8
        : 8;

    let spawned = 0;
    for (let pass = 0; pass < 2 && spawned < count; pass++) {
      for (let i = 0; i < this.debrisPool.length && spawned < count; i++) {
        const d = this.debrisPool[i];
        if (pass === 0 && d.active) continue;

        const angle = (spawned / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.65;
        let pKind: 'blood' | 'wood' | 'bone' | 'spark' | 'water' = 'blood';
        if (kind === 'water_splash' || kind === 'water_plunge') {
          pKind = 'water';
        } else if (kind === 'bonk_blood') {
          pKind = spawned % 5 === 0 ? 'bone' : spawned % 7 === 0 ? 'spark' : 'blood';
        } else if (kind === 'wood_shatter') {
          pKind = spawned % 5 === 0 ? 'spark' : 'wood';
        } else {
          pKind = spawned % 2 === 0 ? 'spark' : 'blood';
        }

        d.active = true;
        d.kind = pKind;
        d.age = 0;
        d.maxAge =
          pKind === 'water'
            ? kind === 'water_plunge'
              ? 0.55 + Math.random() * 0.35
              : 0.38 + Math.random() * 0.28
            : pKind === 'wood'
            ? 1.45 + Math.random() * 0.65
            : pKind === 'spark'
            ? 0.45 + Math.random() * 0.25
            : 0.95 + Math.random() * 0.55;
        d.bounce = pKind === 'water' ? 0.16 : pKind === 'wood' ? 0.42 : pKind === 'blood' ? 0.22 : 0.48;

        const spd =
          pKind === 'water'
            ? kind === 'water_plunge'
              ? 1.15 + Math.random() * 1.9
              : 0.7 + Math.random() * 1.35
            : pKind === 'spark'
            ? 3.8 + Math.random() * 3.6
            : pKind === 'wood'
            ? 2.6 + Math.random() * 3.8
            : 1.9 + Math.random() * 3.4;
        d.vx = Math.cos(angle) * spd;
        d.vz = Math.sin(angle) * spd;
        d.vy =
          pKind === 'water'
            ? (kind === 'water_plunge' ? 2.4 : 1.55) + Math.random() * (kind === 'water_plunge' ? 2.1 : 1.45)
            : (pKind === 'wood' ? 2.6 : 2.1) + Math.random() * 3.4;
        d.rx = (Math.random() - 0.5) * 14;
        d.ry = (Math.random() - 0.5) * 14;
        d.rz = (Math.random() - 0.5) * 14;

        d.mesh.geometry = pKind === 'wood' ? this.debrisGeos.splinter : this.debrisGeos.droplet;
        d.mesh.material =
          pKind === 'water'
            ? this.debrisMats.water
            : pKind === 'blood'
            ? this.debrisMats.blood
            : pKind === 'wood'
            ? this.debrisMats.wood
            : pKind === 'bone'
            ? this.debrisMats.bone
            : this.debrisMats.spark;

        if (pKind === 'water') {
          const s = (kind === 'water_plunge' ? 0.95 : 0.65) + Math.random() * 0.85;
          d.baseScaleX = s;
          d.baseScaleY = s * 1.15;
          d.baseScaleZ = s;
        } else if (pKind === 'wood') {
          d.baseScaleX = 0.7 + Math.random() * 0.9;
          d.baseScaleY = 0.6 + Math.random() * 0.8;
          d.baseScaleZ = 0.7 + Math.random() * 1.1;
        } else if (pKind === 'blood') {
          const s = 0.75 + Math.random() * 1.15;
          d.baseScaleX = s;
          d.baseScaleY = s * 0.85;
          d.baseScaleZ = s * 1.35;
        } else if (pKind === 'bone') {
          d.baseScaleX = 0.65;
          d.baseScaleY = 0.45;
          d.baseScaleZ = 1.45;
        } else {
          d.baseScaleX = 0.42;
          d.baseScaleY = 0.42;
          d.baseScaleZ = 0.85;
        }

        const spread = pKind === 'water' ? 0.45 : 0.35;
        d.mesh.position.set(
          x + (Math.random() - 0.5) * spread,
          y + (pKind === 'water' ? Math.random() * 0.16 : (Math.random() - 0.5) * 0.3),
          z + (Math.random() - 0.5) * spread
        );
        d.mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
        d.mesh.scale.set(d.baseScaleX, d.baseScaleY, d.baseScaleZ);
        d.mesh.visible = true;
        spawned++;
      }
    }
  }

  /** Drops a persistent wet glossy blood-splatter decal on the floor beneath a bonked survivor */
  private spawnBloodSplatter(x: number, z: number): void {
    if (this.splatterPool.length === 0) return;
    const dec = this.splatterPool[this.splatterCursor % this.splatterPool.length];
    this.splatterCursor++;
    const sc = 0.78 + Math.random() * 0.62;
    dec.position.set(x + (Math.random() - 0.5) * 0.35, 0.018 + (this.splatterCursor % 5) * 0.001, z + (Math.random() - 0.5) * 0.35);
    dec.rotation.set(-Math.PI / 2, 0, Math.random() * Math.PI * 2);
    dec.scale.set(sc, sc, 1);
    dec.visible = true;
  }

  private createParticles(): void {
    const count = this.isMobileGpu ? 45 : 300;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 60;
      positions[i * 3 + 1] = 0.2 + Math.random() * 3.2;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 60;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0x9ca3af,
      size: 0.045,
      transparent: true,
      opacity: 0.38,
    });
    this.particles = new THREE.Points(geo, mat);
    this.scene.add(this.particles);
  }

  public setupMenuHallway(): void {
    this.menuMode = true;
    this.clearWorld();
    this.scene.environment = this.envIbl.getEnvironment('menu');
    this.scene.environmentIntensity = 0.7;
    const tex = createThemeTextures('school');
    const floorMat = enhanceArchitectureMaterial(
      new THREE.MeshStandardMaterial({ map: tex.floor, roughness: 0.84, metalness: 0.1 }),
      'floor'
    );
    const wallMat = enhanceArchitectureMaterial(
      new THREE.MeshStandardMaterial({ map: tex.wall, roughness: 0.86, metalness: 0.05 }),
      'wall'
    );

    const { lamp, dolls } = buildMenuBackdropRoom(this.worldGroup, floorMat, wallMat);
    this.menuLampGroup = lamp;
    this.menuDollsGroup = dolls;

    // Subtle cool moon rim from the left
    const rim = new THREE.PointLight(0x6c8bb0, 1.15, 11);
    rim.position.set(-3.2, 2.5, -1.2);
    this.worldGroup.add(rim);

    // Subtle red eerie edge glow in the far shadow
    const redGlow = new THREE.PointLight(0x991b1b, 0.9, 9);
    redGlow.position.set(3.4, 1.8, -2.5);
    this.worldGroup.add(redGlow);

    this.flashlight.intensity = 0;
    this.camera.up.set(0, 1, 0);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(0, 0, 0);
    this.camera.position.set(-0.35, 1.62, 1.85);
    this.camera.lookAt(0.55, 1.65, -3.9);
  }

  /** Async staged match loader with progress reporting & WebGL shader pre-compilation (zero start lag!) */
  public async loadMatchMapAsync(
    seed: number,
    theme: LocationTheme,
    localPlayerId: string,
    onProgress?: (pct: number, stage: string) => void
  ): Promise<void> {
    const waitFrame = () => new Promise<void>((res) => requestAnimationFrame(() => res()));
    onProgress?.(12, 'Generating layout & pathways...');
    await waitFrame();

    onProgress?.(22, 'Painting surface & normal maps in Web Worker...');
    const lowDetailTex = this.isMobileGpu && (this.quality === 'low' || this.quality === 'medium');
    const workerTex = await paintThemeTexturesAsync(theme, lowDetailTex);
    await waitFrame();

    onProgress?.(54, 'Sculpting organic SDF characters & 3D world...');
    await waitFrame();
    this.loadMatchMap(seed, theme, localPlayerId, workerTex);

    onProgress?.(82, 'Compiling WebGL shaders & lighting...');
    await waitFrame();
    this.renderer.compile(this.scene, this.camera);

    onProgress?.(100, 'Entering nightmare...');
    await waitFrame();
  }

  public triggerBonkSwing(): void {
    this.bonkSwingTimer = 0.6;
  }

  public loadMatchMap(
    seed: number,
    theme: LocationTheme,
    localPlayerId: string,
    workerTex?: WorkerThemeTextures
  ): void {
    this.menuMode = false;
    this.roomState = null;
    this.jumpscareTimer = 0;
    this.timeoutJumpscareTimer = 0;
    this.prevLocalStatus = 'alive';
    this.prevMimicMode = 'none';
    this.mimicBurstTimer = 0;
    this.lightningTimer = 0;
    this.keysPressed.clear();
    this.mobileMove = { x: 0, y: 0 };
    this.mobileRunning = false;
    this.mobileCrouching = false;
    this.holdingInteract = false;
    this.mobileHoldingInteract = false;
    this.yaw = 0;
    this.pitch = 0;
    this.targetYaw = 0;
    this.targetPitch = 0;
    this.freeLookActive = false;
    this.freeLookYawOffset = 0;
    this.freeLookPitchOffset = 0;
    this.characterYaw = 0;
    this.characterTurnBank = 0;
    this.velX = 0;
    this.velZ = 0;
    this.battery = 100;
    this.stamina = 100;
    this.isExhausted = false;
    this.camera.up.set(0, 1, 0);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(0, 0, 0);
    if (this.jumpscareLight) this.jumpscareLight.intensity = 0;
    if (this.chairFocusLight) this.chairFocusLight.intensity = 0;
    this.lastSpectateLabel = null;
    this.lastEmittedPrompt = null;
    this.lastLightSortMs = 0;
    this.callbacks.onSpectateTargetChange?.(null);
    this.localId = localPlayerId;
    this.clearWorld();

    this.map = generateMap(seed, theme);
    const tex = workerTex ?? { ...createThemeTextures(theme), floorNormal: null, wallNormal: null };
    const useHighDetail = !this.isMobileGpu || this.quality === 'high' || this.quality === 'ultra';
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy?.() || 1;
    const aniso =
      this.quality === 'ultra'
        ? Math.min(8, maxAniso)
        : this.quality === 'high'
        ? Math.min(4, maxAniso)
        : this.quality === 'medium'
        ? Math.min(2, maxAniso)
        : 1;
    for (const t of [tex.floor, tex.floorNormal, tex.wall, tex.wallNormal, tex.ceiling]) {
      if (t) {
        t.anisotropy = aniso;
        t.needsUpdate = true;
      }
    }

    // Balanced horror atmosphere per location (clearly readable yet spooky!)
    const themeMood: Record<LocationTheme, { bg: number; fog: number; density: number; light: number }> = {
      hospital: { bg: 0x0b1415, fog: 0x0b1415, density: 0.034, light: 0xbef8f0 },
      school: { bg: 0x14100d, fog: 0x14100d, density: 0.031, light: 0xfadcb5 },
      underground: { bg: 0x09101a, fog: 0x09101a, density: 0.038, light: 0x94c2fa },
      amusement_park: { bg: 0x0d1422, fog: 0x0d1422, density: 0.022, light: 0xffd796 },
    };
    const mood = themeMood[theme];
    this.scene.background = new THREE.Color(mood.bg);
    this.scene.fog = new THREE.FogExp2(mood.fog, mood.density);
    this.scene.environment = this.envIbl.getEnvironment(theme);
    this.scene.environmentIntensity = theme === 'amusement_park' ? 0.78 : 0.68;

    // Tight frustum far-clip per theme (fog is 100% opaque by ~42m indoors -> culls 70% of map for huge FPS boost!)
    this.camera.far = theme === 'amusement_park' ? (useHighDetail ? 130 : 74) : 48;
    this.camera.updateProjectionMatrix();

    const worldW = this.map.gridWidth * CELL_SIZE;
    const worldH = this.map.gridHeight * CELL_SIZE;

    const floorMat = enhanceArchitectureMaterial(
      new THREE.MeshStandardMaterial({
        map: tex.floor,
        normalMap: useHighDetail ? tex.floorNormal ?? undefined : undefined,
        normalScale: new THREE.Vector2(1.05, 1.05),
        bumpMap: !useHighDetail || tex.floorNormal ? undefined : tex.floor,
        bumpScale: 0.04,
        roughness: 0.84,
        metalness: 0.12,
      }),
      'floor'
    );
    const ceilMat = new THREE.MeshLambertMaterial({ map: tex.ceiling });
    const wallMat = enhanceArchitectureMaterial(
      new THREE.MeshStandardMaterial({
        map: tex.wall,
        normalMap: useHighDetail ? tex.wallNormal ?? undefined : undefined,
        normalScale: new THREE.Vector2(1.05, 1.05),
        bumpMap: !useHighDetail || tex.wallNormal ? undefined : tex.wall,
        bumpScale: 0.05,
        roughness: 0.86,
        metalness: 0.06,
      }),
      'wall'
    );

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(worldW, worldH), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.worldGroup.add(floor);

    // Indoor ceiling (Amusement Park = full open sky; Hospital & School = TWO buildings divided by an open-sky flowing river!)
    const hasDividingRiver = theme === 'hospital' || theme === 'school';
    if (hasDividingRiver) {
      // North Building roof (gz = 0..14 -> z in [-70, -10]) & South Building roof (gz = 20..34 -> z in [+10, +70])
      const wingLen = 60;
      const ceilNorth = new THREE.Mesh(new THREE.PlaneGeometry(worldW, wingLen), ceilMat);
      ceilNorth.rotation.x = Math.PI / 2;
      ceilNorth.position.set(0, 3.5, -40);
      const ceilSouth = new THREE.Mesh(new THREE.PlaneGeometry(worldW, wingLen), ceilMat);
      ceilSouth.rotation.x = Math.PI / 2;
      ceilSouth.position.set(0, 3.5, 40);
      this.worldGroup.add(ceilNorth, ceilSouth);

      // Architectural concrete roof parapets framing the open night sky between North & South buildings
      const parapetMat = new THREE.MeshStandardMaterial({ color: 0x262930, roughness: 0.88, metalness: 0.12 });
      const parapetGeo = new THREE.BoxGeometry(worldW - 4, 0.48, 0.42);
      const paraN = new THREE.Mesh(parapetGeo, parapetMat);
      paraN.position.set(0, 3.72, -10.05);
      const paraS = new THREE.Mesh(parapetGeo, parapetMat);
      paraS.position.set(0, 3.72, 10.05);
      this.worldGroup.add(paraN, paraS);

      // Pale haunting moon visible in the open night sky while crossing the dividing river!
      const moonMesh = new THREE.Mesh(
        new THREE.SphereGeometry(2.6, 20, 16),
        new THREE.MeshBasicMaterial({ color: 0xdbeafe, fog: false })
      );
      moonMesh.position.set(-28, 34, -14);
      const moonHalo = new THREE.Mesh(
        new THREE.SphereGeometry(4.4, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.14, fog: false, depthWrite: false })
      );
      moonHalo.position.copy(moonMesh.position);
      this.worldGroup.add(moonMesh, moonHalo);

      // Sunken dark riverbed silt beneath the translucent flowing water for deep teal color shading!
      const riverSpan = worldW - 8;
      const riverWidth = CELL_SIZE * 3.06;
      const riverBed = new THREE.Mesh(
        new THREE.PlaneGeometry(riverSpan, riverWidth + 0.4),
        new THREE.MeshStandardMaterial({ color: 0x07161c, roughness: 0.96, metalness: 0.04 })
      );
      riverBed.rotation.x = -Math.PI / 2;
      riverBed.position.set(0, 0.012, 0);
      this.worldGroup.add(riverBed);

      // Subdivided Animated Flowing River Shader Mesh (GPU vertex waves, center current, bank foam & character reflections!)
      const riverMat = createFlowingRiverMaterial();
      const riverMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(riverSpan, riverWidth, this.isMobileGpu ? 32 : 64, this.isMobileGpu ? 10 : 16),
        riverMat
      );
      riverMesh.rotation.x = -Math.PI / 2;
      riverMesh.position.set(0, 0.24, 0);
      this.worldGroup.add(riverMesh);

      // Low weathered stone riverbank retaining curbs along both banks (gz = 15/16 & 18/19 edges)
      const curbMat = new THREE.MeshStandardMaterial({ color: 0x31363d, roughness: 0.92, metalness: 0.08 });
      const curbGeo = new THREE.BoxGeometry(riverSpan, 0.18, 0.36);
      const curbN = new THREE.Mesh(curbGeo, curbMat);
      curbN.position.set(0, 0.09, -(riverWidth / 2 + 0.12));
      const curbS = new THREE.Mesh(curbGeo, curbMat);
      curbS.position.set(0, 0.09, riverWidth / 2 + 0.12);
      this.worldGroup.add(curbN, curbS);

      // Warm riverside exterior doorway lanterns marking the 3 crossing exits on BOTH buildings (gx = 7, 17, 27)!
      const lanternMetalMat = new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.5, metalness: 0.78 });
      const lanternBulbMat = new THREE.MeshBasicMaterial({ color: 0xfde68a, fog: false });
      const lanternGlowMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const doorwayGx = [7, 17, 27];
      for (const dgx of doorwayGx) {
        const dx = gridToWorld(dgx, 17).x;
        for (const side of [-1, 1]) {
          const lz = side * 10.12;
          for (const offset of [-2.25, 2.25]) {
            const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.32), lanternMetalMat);
            bracket.position.set(dx + offset, 2.55, lz - side * 0.12);
            const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), lanternBulbMat);
            bulb.position.set(dx + offset, 2.42, lz - side * 0.22);
            const glow = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), lanternGlowMat);
            glow.position.copy(bulb.position);
            this.worldGroup.add(bracket, bulb, glow);
          }
        }
      }
    } else if (theme !== 'amusement_park') {
      const ceil = new THREE.Mesh(new THREE.PlaneGeometry(worldW, worldH), ceilMat);
      ceil.rotation.x = Math.PI / 2;
      ceil.position.y = 3.5;
      this.worldGroup.add(ceil);
    }

    // Walls + Realistic Baseboards, Shattered Windows & Broken Glass
    const wallGeo = new THREE.BoxGeometry(CELL_SIZE, 3.5, CELL_SIZE);
    const baseboardMat = new THREE.MeshStandardMaterial({ color: 0x161412, roughness: 0.9 });
    const baseboardGeo = new THREE.BoxGeometry(CELL_SIZE + 0.04, 0.22, CELL_SIZE + 0.04);
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xa5f3fc,
      roughness: 0.12,
      metalness: 0.35,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    });
    const plankMat = new THREE.MeshStandardMaterial({ color: 0x3b2818, roughness: 0.9 });

    const fencePostMat = new THREE.MeshStandardMaterial({ color: 0x2a2420, metalness: 0.72, roughness: 0.55 });
    const fenceMeshMat = new THREE.MeshStandardMaterial({
      color: 0x3b3532,
      metalness: 0.65,
      roughness: 0.5,
      transparent: true,
      opacity: 0.36,
    });
    const isOutdoorPark = theme === 'amusement_park';

    // InstancedMesh batching for ALL walls, baseboards & outdoor fences (~1,600 meshes -> 2-3 GPU draw calls!)
    const wallCells: { gx: number; gz: number; x: number; z: number }[] = [];
    for (let gz = 0; gz < this.map.gridHeight; gz++) {
      for (let gx = 0; gx < this.map.gridWidth; gx++) {
        if (this.map.grid[gz][gx] === 'wall') {
          const c = gridToWorld(gx, gz);
          wallCells.push({ gx, gz, x: c.x, z: c.z });
        }
      }
    }

    // Outdoor Amusement Park has ZERO interior walls or doors (only outer iron fence built by AmusementParkBuilder)!
    const dummy = new THREE.Object3D();
    if (!isOutdoorPark && wallCells.length > 0) {
      const wallInst = new THREE.InstancedMesh(wallGeo, wallMat, wallCells.length);
      wallInst.receiveShadow = true;
      const baseInst = new THREE.InstancedMesh(baseboardGeo, baseboardMat, wallCells.length);
      wallCells.forEach((wc, idx) => {
        dummy.position.set(wc.x, 1.75, wc.z);
        dummy.updateMatrix();
        wallInst.setMatrixAt(idx, dummy.matrix);
        dummy.position.set(wc.x, 0.11, wc.z);
        dummy.updateMatrix();
        baseInst.setMatrixAt(idx, dummy.matrix);
      });
      this.worldGroup.add(wallInst, baseInst);
    }

    // Interior stormy windows & wall boards — FULLY BATCHED into InstancedMeshes (~800 draw calls -> 5 draw calls!)
    if (!isOutdoorPark) {
      const winPositions: { x: number; z: number }[] = [];
      const boardPositions: { x: number; z: number }[] = [];
      for (const wc of wallCells) {
        const { gx, gz } = wc;
        const hasFloorSouth = gz + 1 < this.map.gridHeight && this.map.grid[gz + 1][gx] === 'floor';
        if (!hasFloorSouth) continue;
        const hash = Math.abs(Math.sin(gx * 12.9898 + gz * 78.233 + seed) * 43758.5453) % 1;
        if (hash < 0.14) {
          winPositions.push({ x: wc.x, z: wc.z + CELL_SIZE / 2 + 0.03 });
        } else if (hash > 0.89) {
          boardPositions.push({ x: wc.x, z: wc.z + CELL_SIZE / 2 + 0.03 });
        }
      }

      if (winPositions.length > 0) {
        const sharedSkyMat = new THREE.MeshBasicMaterial({ color: 0x0b1320 });
        this.windowSkyMats.push(sharedSkyMat);

        const frameInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.56, 1.26, 0.06), baseboardMat, winPositions.length);
        const skyInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.36, 1.06), sharedSkyMat, winPositions.length);
        const glassInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.36, 1.06), glassMat, winPositions.length);
        const mulVInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.04, 1.08, 0.03), baseboardMat, winPositions.length);
        const mulHInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.38, 0.04, 0.03), baseboardMat, winPositions.length);

        winPositions.forEach((wp, idx) => {
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.position.set(wp.x, 1.78, wp.z);
          dummy.updateMatrix();
          frameInst.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(wp.x, 1.78, wp.z + 0.032);
          dummy.updateMatrix();
          skyInst.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(wp.x, 1.78, wp.z + 0.044);
          dummy.updateMatrix();
          glassInst.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(wp.x, 1.78, wp.z + 0.05);
          dummy.updateMatrix();
          mulVInst.setMatrixAt(idx, dummy.matrix);
          mulHInst.setMatrixAt(idx, dummy.matrix);
        });
        [frameInst, skyInst, glassInst, mulVInst, mulHInst].forEach((inst) => {
          inst.matrixAutoUpdate = false;
          inst.updateMatrix();
          this.worldGroup.add(inst);
        });
      }

      if (boardPositions.length > 0) {
        const boardInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 0.8, 0.05), plankMat, boardPositions.length);
        boardPositions.forEach((bp, idx) => {
          dummy.position.set(bp.x, 1.8, bp.z);
          dummy.rotation.set(0, 0, -0.09);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          boardInst.setMatrixAt(idx, dummy.matrix);
        });
        boardInst.matrixAutoUpdate = false;
        boardInst.updateMatrix();
        this.worldGroup.add(boardInst);
      }
    }

    // Dual Exit Gates (Gate A & Gate B — animated sliding steel gate bars + illuminated 3x4 keypad!)
    const archMat = new THREE.MeshLambertMaterial({ color: 0x2c2d32 });
    const barMat = new THREE.MeshLambertMaterial({ color: 0x454a52 });
    const barGeo = new THREE.CylinderGeometry(0.032, 0.032, 2.38, 6);
    for (const gate of this.map.exitGates) {
      const exitGroup = new THREE.Group();
      exitGroup.position.set(gate.x, 0, gate.z);
      const postL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 2.9, 0.32), archMat);
      postL.position.set(-1.1, 1.45, 0);
      const postR = new THREE.Mesh(new THREE.BoxGeometry(0.32, 2.9, 0.32), archMat);
      postR.position.set(1.1, 1.45, 0);
      const header = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.38, 0.38), archMat);
      header.position.set(0, 2.95, 0);

      // Sliding Left & Right Heavy Iron Gate Halves (slide apart smoothly as gate unlocks/opens!)
      const buildGateHalf = (side: -1 | 1) => {
        const half = new THREE.Group();
        half.position.set(side * 0.48, 0, 0);
        const railT = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.09, 0.09), barMat);
        railT.position.y = 2.32;
        const railM = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.08, 0.08), barMat);
        railM.position.y = 1.24;
        const railB = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.1, 0.09), barMat);
        railB.position.y = 0.12;
        half.add(railT, railM, railB);
        const barCount = this.isMobileGpu ? 3 : 5;
        for (let b = 0; b < barCount; b++) {
          const bx = -0.38 + (b / (barCount - 1)) * 0.76;
          const bar = new THREE.Mesh(barGeo, barMat);
          bar.position.set(bx, 1.22, 0);
          half.add(bar);
        }
        return half;
      };
      const doorL = buildGateHalf(-1);
      const doorR = buildGateHalf(1);

      const signMat = new THREE.MeshBasicMaterial({ color: 0xdc2626 });
      const signMesh = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.32, 0.14), signMat);
      signMesh.position.set(0, 2.52, 0);

      // Keypad switch box beside gate (upgraded with illuminated 3x4 numpad; no per-gate PointLight -> huge FPS gain!)
      const gatePad = this.buildNumpadUnit(0x38bdf8);
      gatePad.group.position.set(1.25, 1.24, 0.16);
      exitGroup.add(postL, postR, header, doorL, doorR, signMesh, gatePad.group);
      this.worldGroup.add(exitGroup);
      this.exitGateMeshes.set(gate.id, {
        signMat,
        light: null,
        doorL,
        doorR,
        numpad: gatePad,
        anim: 0,
      });
    }

    // Doors (side-hinged inside full 3D frame with rotating lever handle + illuminated security numpads on both sides!)
    const doorMat = new THREE.MeshLambertMaterial({ color: 0x4c3624 });
    const frameMat = new THREE.MeshLambertMaterial({ color: 0x281d16 });
    const brassMat = new THREE.MeshLambertMaterial({ color: 0xd4a345 });
    const doorW = CELL_SIZE * 0.86;

    for (const d of this.map.doors) {
      const dc = gridToWorld(d.gx, d.gz);
      const container = new THREE.Group();
      container.position.set(dc.x, 0, dc.z);
      if (d.orientation === 'ew') {
        container.rotation.y = Math.PI / 2;
      }

      // Door frame jambs & lintel
      const jambL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.95, 0.28), frameMat);
      jambL.position.set(-doorW / 2 - 0.08, 1.475, 0);
      const jambR = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.95, 0.28), frameMat);
      jambR.position.set(doorW / 2 + 0.08, 1.475, 0);
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(doorW + 0.34, 0.22, 0.28), frameMat);
      lintel.position.set(0, 2.95, 0);
      container.add(jambL, jambR, lintel);

      // Mounted 3x4 illuminated security numpads on BOTH sides of the right jamb at hand height!
      const doorPadFront = this.buildNumpadUnit(0xf43f5e);
      doorPadFront.group.position.set(doorW / 2 + 0.08, 1.24, 0.165);
      const doorPadBack = this.buildNumpadUnit(0xf43f5e);
      doorPadBack.group.position.set(doorW / 2 + 0.08, 1.24, -0.165);
      doorPadBack.group.rotation.y = Math.PI;
      container.add(doorPadFront.group, doorPadBack.group);

      // Side-hinged pivot
      const pivot = new THREE.Group();
      pivot.position.set(-doorW / 2, 0, 0);

      const panel = new THREE.Mesh(new THREE.BoxGeometry(doorW, 2.82, 0.12), doorMat);
      panel.position.set(doorW / 2, 1.41, 0);
      panel.castShadow = true;
      panel.receiveShadow = true;
      pivot.add(panel);

      // Recessed trim panels on door
      const trimUpper = new THREE.Mesh(new THREE.BoxGeometry(doorW * 0.68, 0.9, 0.145), frameMat);
      trimUpper.position.set(doorW / 2, 2.05, 0);
      const trimLower = new THREE.Mesh(new THREE.BoxGeometry(doorW * 0.68, 0.9, 0.145), frameMat);
      trimLower.position.set(doorW / 2, 0.78, 0);
      pivot.add(trimUpper, trimLower);

      // Rotating lever handle
      const handleGroup = new THREE.Group();
      handleGroup.position.set(doorW - 0.28, 1.15, 0);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.15), brassMat);
      const leverF = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.035, 0.04), brassMat);
      leverF.position.set(-0.07, 0, 0.09);
      const leverB = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.035, 0.04), brassMat);
      leverB.position.set(-0.07, 0, -0.09);
      handleGroup.add(plate, leverF, leverB);
      pivot.add(handleGroup);

      container.add(pivot);
      this.worldGroup.add(container);
      this.doorMeshes.set(d.id, {
        pivot,
        handle: handleGroup,
        anim: 0,
        numpads: [doorPadFront, doorPadBack],
      });
    }

    // Detailed Interactive Hiding Spots (Lockers, Cabinets, Tables)
    for (const spot of this.map.hidingSpots) {
      const g = new THREE.Group();
      g.position.set(spot.x, 0, spot.z);
      g.rotation.y = spot.rotation;
      let doorL: THREE.Group | undefined;
      let doorR: THREE.Group | undefined;

      if (spot.type === 'locker') {
        const lockerMat = new THREE.MeshStandardMaterial({ color: 0x333b45, metalness: 0.55, roughness: 0.5 });
        const darkSlitMat = new THREE.MeshBasicMaterial({ color: 0x0b0d10 });
        const back = new THREE.Mesh(new THREE.BoxGeometry(0.92, 2.15, 0.06), lockerMat);
        back.position.set(0, 1.075, -0.4);
        const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.15, 0.85), lockerMat);
        sideL.position.set(-0.43, 1.075, 0);
        const sideR = sideL.clone();
        sideR.position.x = 0.43;
        const top = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.06, 0.85), lockerMat);
        top.position.set(0, 2.12, 0);
        const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.04, 0.72), lockerMat);
        shelf.position.set(0, 1.28, -0.02);
        g.add(back, sideL, sideR, top, shelf);

        doorL = new THREE.Group();
        doorL.position.set(-0.43, 0, 0.42);
        const dPanel = new THREE.Mesh(new THREE.BoxGeometry(0.86, 2.08, 0.05), lockerMat);
        dPanel.position.set(0.43, 1.06, 0);
        dPanel.castShadow = true;
        doorL.add(dPanel);
        for (let v = 0; v < 4; v++) {
          const vent = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.035, 0.065), darkSlitMat);
          vent.position.set(0.43, 1.82 - v * 0.08, 0);
          doorL.add(vent);
        }
        const latch = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.16, 0.08), brassMat);
        latch.position.set(0.76, 1.15, 0.02);
        doorL.add(latch);
        g.add(doorL);
      } else if (spot.type === 'table') {
        const woodMat = new THREE.MeshStandardMaterial({ color: 0x4a3525, roughness: 0.78 });
        const trimMat = new THREE.MeshStandardMaterial({ color: 0x2c1f15, roughness: 0.85 });
        const top = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, 1.05), woodMat);
        top.position.y = 0.86;
        top.castShadow = true;
        top.receiveShadow = true;
        const apron = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.12, 0.88), trimMat);
        apron.position.y = 0.76;
        g.add(top, apron);
        [
          [-0.68, -0.42],
          [0.68, -0.42],
          [-0.68, 0.42],
          [0.68, 0.42],
        ].forEach(([lx, lz]) => {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.84, 0.09), trimMat);
          leg.position.set(lx, 0.42, lz);
          leg.castShadow = true;
          g.add(leg);
        });
        const paper = new THREE.Mesh(
          new THREE.BoxGeometry(0.26, 0.01, 0.34),
          new THREE.MeshStandardMaterial({ color: 0xd6d3cd, roughness: 0.9 })
        );
        paper.position.set(-0.25, 0.92, 0.1);
        paper.rotation.y = 0.35;
        const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.05, 10), brassMat);
        lampBase.position.set(0.45, 0.93, -0.2);
        const lampPole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.28, 8), brassMat);
        lampPole.position.set(0.45, 1.06, -0.2);
        g.add(paper, lampBase, lampPole);
      } else {
        const cabMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1e, roughness: 0.8 });
        const trimMat = new THREE.MeshStandardMaterial({ color: 0x241811, roughness: 0.85 });
        const back = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.9, 0.06), cabMat);
        back.position.set(0, 0.95, -0.4);
        const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.9, 0.85), cabMat);
        sideL.position.set(-0.555, 0.95, 0);
        const sideR = sideL.clone();
        sideR.position.x = 0.555;
        const crown = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.1, 0.92), trimMat);
        crown.position.y = 1.93;
        const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.05, 0.74), trimMat);
        shelf.position.set(0, 1.05, -0.02);
        g.add(back, sideL, sideR, crown, shelf);

        doorL = new THREE.Group();
        doorL.position.set(-0.54, 0, 0.42);
        const panelL = new THREE.Mesh(new THREE.BoxGeometry(0.52, 1.72, 0.045), trimMat);
        panelL.position.set(0.26, 0.95, 0);
        const knobL = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), brassMat);
        knobL.position.set(0.46, 0.98, 0.04);
        doorL.add(panelL, knobL);

        doorR = new THREE.Group();
        doorR.position.set(0.54, 0, 0.42);
        const panelR = new THREE.Mesh(new THREE.BoxGeometry(0.52, 1.72, 0.045), trimMat);
        panelR.position.set(-0.26, 0.95, 0);
        const knobR = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), brassMat);
        knobR.position.set(-0.46, 0.98, 0.04);
        doorR.add(panelR, knobR);
        g.add(doorL, doorR);
      }
      this.worldGroup.add(g);
      this.hidingSpotMeshes.set(spot.id, { doorL, doorR, anim: 0 });
    }

    // Detailed Props (Living, Bedroom, Music, Office, Dining, Plants) — fast MeshLambertMaterial!
    const propWoodMat = new THREE.MeshLambertMaterial({ color: 0x3b2e24 });
    const propMetalMat = new THREE.MeshLambertMaterial({ color: 0x454952 });
    const clothMat = new THREE.MeshLambertMaterial({ color: 0x625850 });
    const pianoBlackMat = new THREE.MeshLambertMaterial({ color: 0x16161b });
    const potMat = new THREE.MeshLambertMaterial({ color: 0x703926 });
    const leafMat = new THREE.MeshLambertMaterial({ color: 0x284124 });

    for (const prop of this.map.props) {
      const pg = new THREE.Group();
      pg.position.set(prop.x, 0, prop.z);
      pg.rotation.y = prop.rotation;
      if (prop.kind === 'bed' || prop.kind === 'gurney') {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(prop.w, 0.22, prop.d), propMetalMat);
        frame.position.y = 0.44;
        const hbL = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.05, 8), propMetalMat);
        hbL.position.set(-prop.w * 0.46, 0.525, -prop.d * 0.48);
        const hbR = hbL.clone();
        hbR.position.x = prop.w * 0.46;
        const hbTop = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, prop.w * 0.94, 8), propMetalMat);
        hbTop.rotation.z = Math.PI / 2;
        hbTop.position.set(0, 1.02, -prop.d * 0.48);
        const mattress = new THREE.Mesh(new THREE.BoxGeometry(prop.w * 0.92, 0.16, prop.d * 0.94), clothMat);
        mattress.position.y = 0.63;
        const blanketMat = new THREE.MeshStandardMaterial({ color: 0x5c3622, roughness: 0.96 });
        const blanket = new THREE.Mesh(new THREE.BoxGeometry(prop.w * 0.95, 0.09, prop.d * 0.62), blanketMat);
        blanket.position.set(0.02, 0.72, prop.d * 0.14);
        blanket.rotation.y = 0.04;
        const pillow = new THREE.Mesh(
          new THREE.BoxGeometry(prop.w * 0.58, 0.11, 0.34),
          new THREE.MeshStandardMaterial({ color: 0x9c9487, roughness: 0.92 })
        );
        pillow.position.set(-0.04, 0.75, -prop.d * 0.31);
        pillow.rotation.y = -0.08;
        pg.add(frame, hbL, hbR, hbTop, mattress, blanket, pillow);
      } else if (prop.kind === 'sofa') {
        const leatherMat = new THREE.MeshStandardMaterial({ color: 0x3b2c25, roughness: 0.84 });
        const base = new THREE.Mesh(new THREE.BoxGeometry(prop.w, 0.16, prop.d), propWoodMat);
        base.position.y = 0.16;
        pg.add(base);
        const cw = (prop.w - 0.36) / 3;
        for (let c = -1; c <= 1; c++) {
          const cush = new THREE.Mesh(new THREE.BoxGeometry(cw - 0.03, 0.18, prop.d * 0.85), leatherMat);
          cush.position.set(c * cw, 0.33, 0.05);
          const backCush = new THREE.Mesh(new THREE.BoxGeometry(cw - 0.03, 0.44, 0.2), leatherMat);
          backCush.position.set(c * cw, 0.62, -prop.d / 2 + 0.14);
          backCush.rotation.x = -0.1;
          pg.add(cush, backCush);
        }
        const armL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.48, prop.d), leatherMat);
        armL.position.set(-prop.w / 2 + 0.09, 0.42, 0);
        const armR = armL.clone();
        armR.position.x = prop.w / 2 - 0.09;
        const throwP = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 0.12), clothMat);
        throwP.position.set(-prop.w * 0.3, 0.52, -0.06);
        throwP.rotation.set(-0.2, 0.35, 0.18);
        pg.add(armL, armR, throwP);
      } else if (prop.kind === 'piano') {
        const body = new THREE.Mesh(new THREE.BoxGeometry(prop.w, 1.15, 0.58), pianoBlackMat);
        body.position.y = 0.575;
        const keybed = new THREE.Mesh(new THREE.BoxGeometry(prop.w * 0.94, 0.08, 0.28), pianoBlackMat);
        keybed.position.set(0, 0.74, 0.32);
        const keys = new THREE.Mesh(
          new THREE.BoxGeometry(prop.w * 0.86, 0.03, 0.2),
          new THREE.MeshStandardMaterial({ color: 0xe5e5e0, roughness: 0.4 })
        );
        keys.position.set(0, 0.79, 0.33);
        pg.add(body, keybed, keys);
      } else if (prop.kind === 'dining_table') {
        const top = new THREE.Mesh(new THREE.BoxGeometry(prop.w, 0.08, prop.d), propWoodMat);
        top.position.y = 0.8;
        pg.add(top);
        [
          [-prop.w * 0.42, -prop.d * 0.4],
          [prop.w * 0.42, -prop.d * 0.4],
          [-prop.w * 0.42, prop.d * 0.4],
          [prop.w * 0.42, prop.d * 0.4],
        ].forEach(([lx, lz]) => {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.78, 0.08), propWoodMat);
          leg.position.set(lx, 0.39, lz);
          pg.add(leg);
        });
      } else if (prop.kind === 'plant') {
        // Realistic potted plant: terracotta pot, rim, dark soil, woody stems & layered drooping botanical leaves
        const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.15, 0.36, 14), potMat);
        pot.position.y = 0.18;
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.025, 8, 16), potMat);
        rim.rotation.x = Math.PI / 2;
        rim.position.y = 0.35;
        const soil = new THREE.Mesh(
          new THREE.CylinderGeometry(0.195, 0.195, 0.03, 12),
          new THREE.MeshStandardMaterial({ color: 0x1d140e, roughness: 0.98 })
        );
        soil.position.y = 0.34;
        pg.add(pot, rim, soil);

        const stemMat = new THREE.MeshStandardMaterial({ color: 0x2a361e, roughness: 0.9 });
        const leafMat2 = new THREE.MeshStandardMaterial({
          color: 0x1b3319,
          roughness: 0.72,
          side: THREE.DoubleSide,
        });
        const leafMatLight = new THREE.MeshStandardMaterial({
          color: 0x2f4d26,
          roughness: 0.68,
          side: THREE.DoubleSide,
        });

        for (let l = 0; l < 11; l++) {
          const ang = (l / 11) * Math.PI * 2 + (l % 2) * 0.25;
          const tier = l < 5 ? 0 : 1;
          const stemLen = tier === 0 ? 0.44 : 0.62;
          const lean = tier === 0 ? 0.58 : 0.34;

          const branch = new THREE.Group();
          branch.position.set(Math.cos(ang) * 0.05, 0.35, Math.sin(ang) * 0.05);
          branch.rotation.y = -ang;

          const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.014, stemLen, 5), stemMat);
          stem.position.set(Math.sin(lean) * (stemLen * 0.45), Math.cos(lean) * (stemLen * 0.45), 0);
          stem.rotation.z = -lean;
          branch.add(stem);

          const leafBlade = new THREE.Mesh(
            new THREE.SphereGeometry(0.13, 8, 6),
            l % 2 === 0 ? leafMat2 : leafMatLight
          );
          leafBlade.scale.set(1.65, 0.08, 0.82);
          leafBlade.position.set(
            Math.sin(lean) * stemLen + 0.09,
            Math.cos(lean) * stemLen + 0.02,
            0
          );
          leafBlade.rotation.z = -lean - 0.38;
          branch.add(leafBlade);
          pg.add(branch);
        }
      } else if (prop.kind === 'toilet') {
        const porcMat = new THREE.MeshStandardMaterial({ color: 0xd6d3ce, roughness: 0.3 });
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.16, 0.42, 12), porcMat);
        bowl.position.set(0, 0.21, 0.08);
        const tank = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.42, 0.22), porcMat);
        tank.position.set(0, 0.55, -0.18);
        pg.add(bowl, tank);
      } else if (prop.kind === 'sink') {
        const porcMat = new THREE.MeshStandardMaterial({ color: 0xd6d3ce, roughness: 0.3 });
        const ped = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.78, 0.48), propWoodMat);
        ped.position.y = 0.39;
        const basin = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.1, 0.44), porcMat);
        basin.position.y = 0.82;
        const mirror = new THREE.Mesh(
          new THREE.BoxGeometry(0.65, 0.75, 0.04),
          new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.85, roughness: 0.15 })
        );
        mirror.position.set(0, 1.55, -0.2);
        pg.add(ped, basin, mirror);
      } else if (prop.kind === 'chair') {
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.46), propWoodMat);
        seat.position.y = 0.46;
        const back = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.48, 0.06), propWoodMat);
        back.position.set(0, 0.72, -0.2);
        pg.add(seat, back);
        [
          [-0.19, -0.19],
          [0.19, -0.19],
          [-0.19, 0.19],
          [0.19, 0.19],
        ].forEach(([lx, lz]) => {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.45, 0.05), propWoodMat);
          leg.position.set(lx, 0.225, lz);
          pg.add(leg);
        });
      } else if (prop.kind === 'barrel') {
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.95, 12), propMetalMat);
        barrel.position.y = 0.475;
        barrel.castShadow = true;
        pg.add(barrel);
      } else {
        const m = new THREE.Mesh(new THREE.BoxGeometry(prop.w, prop.h, prop.d), propWoodMat);
        m.position.y = prop.h / 2;
        m.castShadow = true;
        m.receiveShadow = true;
        pg.add(m);
      }
      this.worldGroup.add(pg);
    }

    // ---- 7 CURSED SHRINES (Cipher Machines) ----
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x2c2a32, roughness: 0.88, metalness: 0.15 });
    for (const sh of this.map.shrines) {
      const sg = new THREE.Group();
      sg.position.set(sh.x, 0, sh.z);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.72, 0.28, 8), stoneMat);
      base.position.y = 0.14;
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.38, 1.15, 8), stoneMat);
      pillar.position.y = 0.84;
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.12, 0.76), stoneMat);
      cap.position.y = 1.46;

      // Glowing floating sigil crystal + orbiting halo ring
      const crystalMat = new THREE.MeshStandardMaterial({
        color: 0xf43f5e,
        emissive: 0xe11d48,
        emissiveIntensity: 0.95,
        roughness: 0.2,
        metalness: 0.6,
      });
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), crystalMat);
      crystal.position.y = 2.02;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.028, 8, 20), crystalMat);
      ring.position.y = 2.02;
      ring.rotation.x = Math.PI / 2.4;

      let outerRing: THREE.Mesh | null = null;
      if (!this.isMobileGpu) {
        outerRing = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.016, 6, 22), crystalMat);
        outerRing.position.y = 2.02;
        outerRing.rotation.set(Math.PI / 3, 0.4, 0);
        sg.add(outerRing);
      }

      // Tall subtle antenna/cross beacon so players can spot shrines across rooms
      const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.62, 0.06), brassMat);
      crossV.position.y = 2.85;
      const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.06, 0.06), brassMat);
      crossH.position.y = 2.98;

      // Illuminated 3x4 Cipher Numpad Consoles mounted at hand height on front & back of every Shrine!
      const shrinePadF = this.buildNumpadUnit(0xf43f5e);
      shrinePadF.group.position.set(0, 1.18, 0.42);
      shrinePadF.group.rotation.x = -0.32;
      const shrinePadB = this.buildNumpadUnit(0xf43f5e);
      shrinePadB.group.position.set(0, 1.18, -0.42);
      shrinePadB.group.rotation.y = Math.PI;
      shrinePadB.group.rotation.x = -0.32;

      sg.add(base, pillar, cap, crystal, ring, crossV, crossH, shrinePadF.group, shrinePadB.group);
      this.worldGroup.add(sg);
      this.shrineMeshes.set(sh.id, {
        crystal,
        ring,
        outerRing,
        mat: crystalMat,
        numpads: [shrinePadF, shrinePadB],
      });
    }

    // ---- 10 WOODEN PALLETS (Kiting Barricades that slam down & stun Entity!) ----
    const palletWoodMat = new THREE.MeshStandardMaterial({ color: 0x6b4829, roughness: 0.86 });
    for (const pl of this.map.pallets) {
      const pg = new THREE.Group();
      pg.position.set(pl.x, 0, pl.z);
      pg.rotation.y = pl.rotation;

      const pivot = new THREE.Group();
      pivot.position.set(-0.68, 0.04, 0);
      // Slats forming a rugged wooden shipping pallet
      for (let s = 0; s < 5; s++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.55, 0.14), palletWoodMat);
        slat.position.set(0.07, 0.78, -0.52 + s * 0.26);
        pivot.add(slat);
      }
      const railTop = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 1.24), frameMat);
      railTop.position.set(0.07, 1.42, 0);
      const railBot = railTop.clone();
      railBot.position.y = 0.16;
      pivot.add(railTop, railBot);

      // Upright leaning slightly inward
      pivot.rotation.z = -0.18;
      pg.add(pivot);
      this.worldGroup.add(pg);
      this.palletMeshes.set(pl.id, { pivot, group: pg, anim: 0 });
    }

    // ---- 8 BLOOD CHAIRS (Rocket Chairs with Tied Hemp Ropes — NO red light cylinder!) ----
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x2a1c1e, metalness: 0.78, roughness: 0.45 });
    const ropeMat = new THREE.MeshStandardMaterial({ color: 0xb89668, roughness: 0.94 });
    for (const ch of this.map.chairs) {
      const cg = new THREE.Group();
      cg.position.set(ch.x, 0, ch.z);
      cg.rotation.y = ch.rotation;

      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.1, 0.72), propWoodMat);
      seat.position.y = 0.56;
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.15, 0.1), ironMat);
      back.position.set(0, 1.16, -0.32);
      const armL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.72), ironMat);
      armL.position.set(-0.36, 0.86, 0);
      const armR = armL.clone();
      armR.position.x = 0.36;
      [
        [-0.32, -0.28],
        [0.32, -0.28],
        [-0.32, 0.28],
        [0.32, 0.28],
      ].forEach(([lx, lz]) => {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.56, 0.08), ironMat);
        leg.position.set(lx, 0.28, lz);
        cg.add(leg);
      });

      // Coiled hemp ropes binding the survivor tightly to the chair & armrests (visible only when occupied!)
      const ropes = new THREE.Group();
      ropes.visible = false;
      [0.95, 1.12, 1.28].forEach((ry, idx) => {
        const coil = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.026, 7, 18), ropeMat);
        coil.rotation.x = Math.PI / 2 + (idx - 1) * 0.12;
        coil.scale.set(1.1, 1.25, 1);
        coil.position.set(0, ry, -0.08);
        ropes.add(coil);
      });
      // Wrist lashings on left & right armrests + heavy center knot
      [-0.36, 0.36].forEach((rx) => {
        const wristBind = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.022, 6, 12), ropeMat);
        wristBind.rotation.y = Math.PI / 2;
        wristBind.position.set(rx, 0.9, 0.1);
        ropes.add(wristBind);
      });
      const knot = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), ropeMat);
      knot.position.set(0, 1.12, 0.28);
      ropes.add(knot);

      cg.add(seat, back, armL, armR, ropes);
      this.worldGroup.add(cg);
      this.chairMeshes.set(ch.id, { group: cg, ropes });
    }

    // Floor Traps
    const trapMat = new THREE.MeshStandardMaterial({ color: 0x52525b, metalness: 0.8, roughness: 0.4 });
    for (const tr of this.map.traps) {
      const tg = new THREE.Group();
      tg.position.set(tr.x, 0.02, tr.z);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.03, 6, 14), trapMat);
      ring.rotation.x = Math.PI / 2;
      const jawL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.08), trapMat);
      jawL.position.set(0, 0.04, -0.18);
      const jawR = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.08), trapMat);
      jawR.position.set(0, 0.04, 0.18);
      tg.add(ring, jawL, jawR);
      this.worldGroup.add(tg);
      this.trapMeshes.set(tr.id, { jawL, jawR, anim: 0 });
    }

    // Realistic Articulated Critters (skip on mobile GPUs & Amusement Park to save ~200 draw calls!)
    const critterCount = this.isMobileGpu || theme === 'amusement_park' ? 0 : 10;
    for (let i = 0; i < critterCount; i++) {
      const spawn = this.map.playerSpawns[i % this.map.playerSpawns.length];
      const rx = spawn.x + (Math.random() - 0.5) * 32;
      const rz = spawn.z + (Math.random() - 0.5) * 32;
      const kind: 'spider' | 'roach' | 'worm' = i % 3 === 0 ? 'spider' : i % 3 === 1 ? 'roach' : 'worm';
      if (kind === 'spider') {
        const { group, legs } = buildRealisticSpider();
        group.position.set(rx, 0.01, rz);
        this.worldGroup.add(group);
        this.critters.push({
          mesh: group,
          kind,
          cx: rx,
          cz: rz,
          phase: Math.random() * Math.PI * 2,
          speed: 2.2 + Math.random() * 1.1,
          legs,
        });
      } else if (kind === 'roach') {
        const { group, legs, antennae } = buildRealisticCockroach();
        group.position.set(rx, 0.008, rz);
        this.worldGroup.add(group);
        this.critters.push({
          mesh: group,
          kind,
          cx: rx,
          cz: rz,
          phase: Math.random() * Math.PI * 2,
          speed: 3.4 + Math.random() * 1.4,
          legs,
          antennae,
        });
      } else {
        const { group, segments } = buildRealisticWorm();
        group.position.set(rx, 0.008, rz);
        group.rotation.y = Math.random() * Math.PI * 2;
        this.worldGroup.add(group);
        this.critters.push({
          mesh: group,
          kind,
          cx: rx,
          cz: rz,
          phase: Math.random() * Math.PI * 2,
          speed: 1.8 + Math.random() * 0.7,
          segments,
        });
      }
    }

    // Emissive ceiling fixtures + AAA Volumetric Atmospheric Light Shafts (soft additive god-ray cones!)
    let volConeGeo: THREE.ConeGeometry | null = null;
    let volConeAlpha: THREE.CanvasTexture | null = null;
    if (theme !== 'amusement_park') {
      volConeGeo = new THREE.ConeGeometry(1.55, 3.15, 14, 1, true);
      const vc = document.createElement('canvas');
      vc.width = 32;
      vc.height = 128;
      const vctx = vc.getContext('2d')!;
      const vg = vctx.createLinearGradient(0, 0, 0, 128);
      vg.addColorStop(0, 'rgba(255,255,255,0.68)');
      vg.addColorStop(0.45, 'rgba(255,255,255,0.20)');
      vg.addColorStop(1, 'rgba(255,255,255,0)');
      vctx.fillStyle = vg;
      vctx.fillRect(0, 0, 32, 128);
      volConeAlpha = new THREE.CanvasTexture(vc);
    }
    const volStride = this.isMobileGpu ? 3 : 2;

    for (let li = 0; li < this.map.lights.length; li++) {
      const l = this.map.lights[li];
      const isEmergencyRed = theme === 'underground' && li % 3 === 1;
      const bulbColor = l.broken ? 0x27272a : isEmergencyRed ? 0xef4444 : mood.light;
      const tube = new THREE.Mesh(
        new THREE.BoxGeometry(1.15, 0.08, 0.24),
        new THREE.MeshBasicMaterial({ color: bulbColor })
      );
      tube.position.set(l.x, 3.44, l.z);
      let cone: THREE.Mesh | undefined;
      const inOpenRiverSky = hasDividingRiver && Math.abs(l.z) < 10.2;
      if (theme !== 'amusement_park' && !inOpenRiverSky) {
        this.worldGroup.add(tube);
        if (!l.broken && volConeGeo && volConeAlpha && li % volStride === 0) {
          const coneMat = new THREE.MeshBasicMaterial({
            color: bulbColor,
            alphaMap: volConeAlpha,
            transparent: true,
            opacity: isEmergencyRed ? 0.09 : 0.065,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          cone = new THREE.Mesh(volConeGeo, coneMat);
          cone.position.set(l.x, 1.85, l.z);
          this.worldGroup.add(cone);
        }
      }
      this.ceilingLights.push({
        x: l.x,
        z: l.z,
        color: bulbColor,
        mesh: tube,
        cone,
        flickering: l.flickering,
        broken: l.broken,
      });
    }

    // Populate creepy room clutter, instanced blood/mud/water & outdoor Amusement Park landmarks
    const env = populateEnvironmentDetails(this.worldGroup, this.map, this.isMobileGpu);
    this.ceilingFans = env.fans;
    this.parkAnims = env.parkAnims;

    // 3 Mystery Horror Supply Chests (weathered oak + hard-surface riveted iron & brass trim + animated lid!)
    const chestWoodMat = new THREE.MeshStandardMaterial({ color: 0x4a2e1a, roughness: 0.88 });
    const chestIronMat = enhanceHardSurfaceMaterial(
      new THREE.MeshStandardMaterial({ color: 0x3b3d42, metalness: 0.8, roughness: 0.32 })
    );
    const chestGoldMat = enhanceHardSurfaceMaterial(
      new THREE.MeshStandardMaterial({ color: 0xd4a345, metalness: 0.86, roughness: 0.24 })
    );
    for (const ch of this.map.chests) {
      const cg = new THREE.Group();
      cg.position.set(ch.x, 0, ch.z);
      cg.rotation.y = ch.rotation;
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.44, 0.56), chestWoodMat);
      base.position.y = 0.22;
      const bandL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.46, 0.58), chestIronMat);
      bandL.position.set(-0.28, 0.22, 0);
      const bandR = bandL.clone();
      bandR.position.x = 0.28;
      const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.06), chestGoldMat);
      clasp.position.set(0, 0.4, 0.29);

      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, 0.44, -0.28);
      const lidMesh = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.16, 0.58), chestWoodMat);
      lidMesh.position.set(0, 0.08, 0.28);
      lidPivot.add(lidMesh);

      const glowMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0,
      });
      const innerGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.4), glowMat);
      innerGlow.rotation.x = -Math.PI / 2;
      innerGlow.position.set(0, 0.45, 0);

      cg.add(base, bandL, bandR, clasp, innerGlow, lidPivot);
      this.worldGroup.add(cg);
      this.chestMeshes.set(ch.id, { group: cg, lid: lidPivot, glowMat, anim: 0 });
    }

    // Secret Escape Hatch (hidden until 2+ shrines cleansed or 1 survivor remains!)
    const hatchGroup = new THREE.Group();
    hatchGroup.position.set(this.map.hatch.x, 0.03, this.map.hatch.z);
    hatchGroup.visible = false;
    const hatchRim = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.08, 1.75), chestIronMat);
    const hatchGlowMat = new THREE.MeshBasicMaterial({ color: 0x3f3f46 });
    const hatchCore = new THREE.Mesh(new THREE.PlaneGeometry(1.38, 1.38), hatchGlowMat);
    hatchCore.rotation.x = -Math.PI / 2;
    hatchCore.position.y = 0.05;
    hatchGroup.add(hatchRim, hatchCore);
    this.worldGroup.add(hatchGroup);
    this.hatchMesh = { group: hatchGroup, glowMat: hatchGlowMat };

    // Creature + RED Through-Wall Silhouette (activates when ANY survivor spots the Entity!)
    this.creatureMesh = this.buildCreatureMesh();
    this.creatureMesh.position.set(this.map.creatureSpawn.x, 0, this.map.creatureSpawn.z);
    this.entitySilhouette = buildSilhouetteOverlay(0xff1e2d, 1.0, true);
    this.creatureMesh.add(this.entitySilhouette);
    this.worldGroup.add(this.creatureMesh);

    // Entity Familiar Scout: Realistic 3D Brown Owl (outdoor Amusement Park) or Creepy Red-Eyed Bat (indoor)!
    this.scoutMesh = theme === 'amusement_park' ? buildScoutOwlRig() : buildScoutBatRig();
    this.scoutMesh.visible = false;
    this.scoutMesh.position.set(this.map.creatureSpawn.x, theme === 'amusement_park' ? 3.5 : 2.35, this.map.creatureSpawn.z);
    this.worldGroup.add(this.scoutMesh);
    const scoutShadow = this.scoutMesh.userData.groundShadow as THREE.Mesh | undefined;
    if (scoutShadow) {
      scoutShadow.visible = false;
      this.scoutShadowMesh = scoutShadow;
      this.worldGroup.add(scoutShadow);
    } else {
      this.scoutShadowMesh = null;
    }

    // Local Player Role-Distinct 3rd-Person Character Rig (rebuilt to exact role on first syncState)
    this.localPlayerRole = 'decoder';
    this.localPlayerMesh = buildRoleSurvivorRig('decoder', this.isMobileGpu);
    tryAttachGLBModel('/models/survivor.glb', this.localPlayerMesh, 1.72, (h) => this.glbMixers.push(h));
    this.worldGroup.add(this.localPlayerMesh);

    // Cool moon/rim directional light for clear 3D depth across all locations
    const rimDir = new THREE.DirectionalLight(
      theme === 'amusement_park' ? 0xa5ccfd : 0xdce4ee,
      theme === 'amusement_park' ? 0.78 : 0.52
    );
    rimDir.position.set(18, 28, -14);
    this.worldGroup.add(rimDir);

    this.flashlightOn = true;
    this.flashlight.intensity = 10.5;
    this.callbacks.onFlashlightChange(true);
    this.freezeStaticWorldMatrices();
  }

  /** Freezes matrixAutoUpdate on all static world walls/floors/props/trees so Three.js skips hundreds of matrix rebuilds/frame! */
  private freezeStaticWorldMatrices(): void {
    const dynamicRoots = new Set<THREE.Object3D>();
    const addDyn = (obj?: THREE.Object3D | null) => {
      if (!obj) return;
      dynamicRoots.add(obj);
      obj.traverse((child) => dynamicRoots.add(child));
    };

    addDyn(this.localPlayerMesh);
    addDyn(this.creatureMesh);
    addDyn(this.scoutMesh);
    addDyn(this.scoutShadowMesh);
    addDyn(this.particles);
    for (const d of this.doorMeshes.values()) {
      addDyn(d.pivot);
      for (const pad of d.numpads) addDyn(pad.activeKey);
    }
    for (const h of this.hidingSpotMeshes.values()) {
      addDyn(h.doorL);
      addDyn(h.doorR);
    }
    for (const sh of this.shrineMeshes.values()) {
      addDyn(sh.crystal);
      addDyn(sh.ring);
      addDyn(sh.outerRing);
      for (const pad of sh.numpads) addDyn(pad.activeKey);
    }
    for (const g of this.exitGateMeshes.values()) {
      addDyn(g.doorL);
      addDyn(g.doorR);
      addDyn(g.numpad.activeKey);
    }
    for (const pl of this.palletMeshes.values()) {
      addDyn(pl.group);
    }
    for (const ch of this.chairMeshes.values()) {
      addDyn(ch.ropes);
    }
    for (const tr of this.trapMeshes.values()) {
      addDyn(tr.jawL);
      addDyn(tr.jawR);
    }
    for (const cs of this.chestMeshes.values()) {
      addDyn(cs.lid);
    }
    if (this.hatchMesh) addDyn(this.hatchMesh.group);
    for (const f of this.ceilingFans) addDyn(f);
    if (this.parkAnims) {
      addDyn(this.parkAnims.ferrisWheel);
      addDyn(this.parkAnims.carouselRoof);
      addDyn(this.parkAnims.coasterCart);
    }
    for (const cr of this.critters) addDyn(cr.mesh);

    this.worldGroup.updateMatrixWorld(true);
    this.worldGroup.traverse((obj) => {
      if (obj === this.worldGroup || dynamicRoots.has(obj)) return;
      obj.matrixAutoUpdate = false;
    });
  }

  private buildCreatureMesh(): THREE.Group {
    const root = new THREE.Group();

    // ---- 1. TRUE ENTITY FORM: Terrifying Gaunt Old Woman in Tattered Mourning Gown with Bright Red Glowing Eyes ----
    const g = new THREE.Group();
    g.name = 'trueForm';

    const skinMat = new THREE.MeshStandardMaterial({
      color: 0x6b6258,
      roughness: 0.88,
      metalness: 0.02,
    });
    const robeTex = createTatteredRobeTexture();
    // GPU vertex-rippling Victorian mourning gown shader + blood-soaked hem grime!
    const robeMat = enhanceEntityRobeMaterial(
      new THREE.MeshStandardMaterial({
        map: robeTex,
        color: 0x342c28,
        roughness: 0.96,
        side: THREE.DoubleSide,
      })
    );
    const shawlMat = new THREE.MeshStandardMaterial({
      map: robeTex,
      color: 0x191517,
      roughness: 0.97,
      side: THREE.DoubleSide,
    });
    const ropeMat = new THREE.MeshLambertMaterial({ color: 0x5c4a38 });
    const faceTex = createMonsterFaceTexture();
    const faceBumpTex = createMonsterFaceBumpTexture();
    // High-relief 3D wrinkle bump map + procedural GLSL living-horror skin shader + anti-whiteout clamp!
    const faceMat = enhanceEntityFaceMaterial(
      new THREE.MeshStandardMaterial({
        map: faceTex,
        bumpMap: faceBumpTex,
        bumpScale: 0.052,
        roughness: 0.88,
        metalness: 0.02,
      })
    );
    const socketMat = new THREE.MeshBasicMaterial({ color: 0x050203 });
    // Piercing bright red eyes (fog: false so they burn through the dark horror fog from far away!)
    const brightRedEyeMat = new THREE.MeshBasicMaterial({ color: 0xff1624, fog: false });
    const eyeCoreMat = new THREE.MeshBasicMaterial({ color: 0xffb8be, fog: false });
    const redHaloMat = new THREE.MeshBasicMaterial({
      color: 0xff0018,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const pupilMat = new THREE.MeshBasicMaterial({ color: 0x050102 });
    const clawMat = new THREE.MeshStandardMaterial({ color: 0x241916, roughness: 0.42, metalness: 0.15 });
    const ironMat = enhanceHardSurfaceMaterial(
      new THREE.MeshStandardMaterial({ color: 0x2c292e, metalness: 0.84, roughness: 0.36 })
    );
    const toothMat = new THREE.MeshStandardMaterial({ color: 0x9e8c68, roughness: 0.32, metalness: 0.08 });
    const rottenToothMat = new THREE.MeshStandardMaterial({ color: 0x5c4730, roughness: 0.45, metalness: 0.06 });
    const bloodWetMat = enhanceWetSurfaceMaterial(
      new THREE.MeshStandardMaterial({ color: 0x7c080c, roughness: 0.1, metalness: 0.24 }),
      'blood'
    );

    // Sculpted Victorian Mourning Dress Silhouette (LatheGeometry — cinched waist, flared tattered skirt!)
    const gownPts = [
      new THREE.Vector2(0.49, 0.14),
      new THREE.Vector2(0.41, 0.46),
      new THREE.Vector2(0.32, 0.86),
      new THREE.Vector2(0.22, 1.22),
      new THREE.Vector2(0.25, 1.54),
      new THREE.Vector2(0.29, 1.82),
      new THREE.Vector2(0.14, 1.94),
    ];
    const gown = new THREE.Mesh(new THREE.LatheGeometry(gownPts, 16), robeMat);
    gown.position.set(0, 0, 0.03);
    gown.rotation.x = 0.08;
    g.add(gown);

    // Jagged torn hem tatters & blood-soaked lace fringe around bottom of skirt
    for (let t = 0; t < 10; t++) {
      const a = (t / 10) * Math.PI * 2;
      const tatter = new THREE.Mesh(
        new THREE.ConeGeometry(0.11, 0.3 + (t % 3) * 0.08, 4),
        t % 2 === 0 ? robeMat : shawlMat
      );
      tatter.position.set(Math.cos(a) * 0.45, 0.16, Math.sin(a) * 0.45 + 0.03);
      tatter.rotation.x = Math.PI;
      g.add(tatter);
    }

    // Draped tattered dark mourning shawl / hunched shoulders mantle
    const shawl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.42, 0.42, 14, 1, true),
      shawlMat
    );
    shawl.position.set(0, 1.76, 0.07);
    shawl.rotation.x = 0.2;
    g.add(shawl);

    // Organic SDF-sculpted hunched bony shoulders & spine mantle (Surface Nets sculpted!)
    const hump = new THREE.Mesh(getSculptedEntityHunchGeo(this.isMobileGpu), shawlMat);
    hump.position.set(0, 1.84, 0.02);
    g.add(hump);

    // Protruding gnarled spine vertebrae jutting through her hunched back
    for (let v = 0; v < 5; v++) {
      const vert = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.078, 5), skinMat);
      vert.position.set(0, 1.62 + v * 0.095, -0.17 - Math.sin((v / 4) * Math.PI) * 0.05);
      vert.rotation.x = -Math.PI * 0.46;
      g.add(vert);
    }

    // Frayed rope belt tied around cinched waist + hanging rusted iron cross talisman
    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.024, 6, 16), ropeMat);
    belt.rotation.x = Math.PI / 2 + 0.08;
    belt.position.set(0, 1.24, 0.04);
    const knotEndL = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.008, 0.42, 5), ropeMat);
    knotEndL.position.set(-0.05, 1.02, 0.24);
    knotEndL.rotation.z = 0.12;
    const knotEndR = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.008, 0.34, 5), ropeMat);
    knotEndR.position.set(0.05, 1.06, 0.24);
    knotEndR.rotation.z = -0.15;
    const talismanV = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.18, 0.016), ironMat);
    talismanV.position.set(-0.05, 0.84, 0.26);
    const talismanH = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.022, 0.016), ironMat);
    talismanH.position.set(-0.05, 0.88, 0.26);
    g.add(belt, knotEndL, knotEndR, talismanV, talismanH);

    // Gaunt wrinkled neck jutting forward creepily + Hard-Surface Bolted Iron Restraint Collar & broken chain!
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.105, 0.24, 8), skinMat);
    neck.position.set(0, 2.02, 0.14);
    neck.rotation.x = 0.34;
    const collarBand = new THREE.Mesh(new THREE.TorusGeometry(0.108, 0.02, 6, 14), ironMat);
    collarBand.rotation.x = Math.PI / 2 + 0.3;
    collarBand.position.set(0, 2.0, 0.145);
    g.add(neck, collarBand);
    // Protruding riveted iron bolts & dangling broken chain links on restraint collar
    for (let b = 0; b < 4; b++) {
      const ba = (b / 4) * Math.PI * 2 + 0.4;
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.036, 6), ironMat);
      bolt.position.set(Math.cos(ba) * 0.125, 2.0, 0.145 + Math.sin(ba) * 0.12);
      bolt.rotation.z = Math.PI / 2;
      bolt.rotation.y = -ba;
      g.add(bolt);
    }
    for (let ln = 0; ln < 3; ln++) {
      const link = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.006, 5, 10), ironMat);
      link.position.set(0.08 + ln * 0.012, 1.92 - ln * 0.038, 0.235);
      link.rotation.y = ln % 2 === 0 ? 0 : Math.PI / 2;
      g.add(link);
    }

    // ---- HEAD GROUP: Seamless Asymmetric SDF-Sculpted Horror Face + 3D Jagged Fangs & Piercing Eyes! ----
    const headGroup = new THREE.Group();
    headGroup.name = 'headGroup';
    headGroup.position.set(0, 2.22, 0.24);

    const sculptedHead = new THREE.Mesh(getSculptedEntityHeadGeo(this.isMobileGpu), faceMat);
    headGroup.add(sculptedHead);

    // 3D Asymmetric Piercing Crimson Eyes nestled deep inside SDF-carved orbital hollows + Additive Halos!
    const eyeSpecs: [number, number, number, string, string][] = [
      [-0.074, 0.038, 1.08, 'redEyeL', 'redEyeHaloL'],
      [0.071, 0.029, 0.94, 'redEyeR', 'redEyeHaloR'],
    ];
    eyeSpecs.forEach(([ex, ey, sc, eyeName, haloName]) => {
      const socket = new THREE.Mesh(new THREE.SphereGeometry(0.04 * sc, 10, 8), socketMat);
      socket.scale.set(1.25, 0.9, 0.7);
      socket.position.set(ex, ey, 0.165);

      const eyeGroup = new THREE.Group();
      eyeGroup.name = eyeName;
      eyeGroup.position.set(ex, ey, 0.184);

      // Bloodshot pale sclera ring behind blazing crimson iris
      const sclera = new THREE.Mesh(
        new THREE.SphereGeometry(0.027 * sc, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0x3b0c10, roughness: 0.14, metalness: 0.1 })
      );
      const redIris = new THREE.Mesh(new THREE.SphereGeometry(0.022 * sc, 10, 8), brightRedEyeMat);
      redIris.position.z = 0.008;
      const eyeCore = new THREE.Mesh(new THREE.SphereGeometry(0.01 * sc, 8, 8), eyeCoreMat);
      eyeCore.position.z = 0.02;
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.0052 * sc, 6, 6), pupilMat);
      pupil.position.z = 0.026;

      const halo = new THREE.Mesh(new THREE.SphereGeometry(0.052 * sc, 10, 8), redHaloMat);
      halo.name = haloName;
      halo.position.z = 0.008;

      eyeGroup.add(sclera, redIris, eyeCore, pupil, halo);
      headGroup.add(socket, eyeGroup);
    });

    // Pitch-black gaping inner throat void + 3D Upper Maxilla Jagged Fangs!
    const mouthVoid = new THREE.Mesh(new THREE.SphereGeometry(0.088, 10, 8), socketMat);
    mouthVoid.scale.set(1.18, 0.72, 0.9);
    mouthVoid.position.set(0.002, -0.132, 0.145);
    headGroup.add(mouthVoid);

    const toothGeo = new THREE.ConeGeometry(0.009, 0.036, 5);
    for (let ti = 0; ti < 7; ti++) {
      if (ti === 3) continue; // eerie broken gap in front teeth!
      const u = (ti / 6) * 2 - 1;
      const fang = new THREE.Mesh(toothGeo, ti % 3 === 0 ? rottenToothMat : toothMat);
      const lenScale = ti === 1 || ti === 5 ? 1.32 : 0.85 + (ti % 2) * 0.25;
      fang.scale.set(0.95, lenScale, 0.9);
      fang.position.set(u * 0.072, -0.114, 0.205 - Math.abs(u) * 0.036);
      fang.rotation.x = Math.PI + 0.12;
      fang.rotation.z = u * 0.14;
      headGroup.add(fang);
    }

    // Articulated unhinging bony lower jaw + Lower 3D Fangs & bloody chin (widens terrifyingly on chase/jumpscare!)
    const jaw = new THREE.Group();
    jaw.name = 'jaw';
    jaw.position.set(0, -0.142, 0.075);
    const chin = new THREE.Mesh(new THREE.SphereGeometry(0.092, 10, 8), skinMat);
    chin.scale.set(0.94, 0.62, 1.08);
    chin.position.set(0.003, -0.062, 0.108);
    const bloodyChin = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 6), bloodWetMat);
    bloodyChin.scale.set(1.1, 0.45, 0.85);
    bloodyChin.position.set(0.003, -0.028, 0.135);
    jaw.add(chin, bloodyChin);
    for (let ti = 0; ti < 6; ti++) {
      if (ti === 2) continue;
      const u = (ti / 5) * 2 - 1;
      const fang = new THREE.Mesh(toothGeo, ti % 2 === 0 ? toothMat : rottenToothMat);
      fang.scale.set(0.82, 0.82 + (ti % 2) * 0.28, 0.82);
      fang.position.set(u * 0.064, -0.022, 0.132 - Math.abs(u) * 0.032);
      fang.rotation.x = 0.14;
      fang.rotation.z = -u * 0.12;
      jaw.add(fang);
    }
    headGroup.add(jaw);

    // Layered Unkempt Silver-White & Charcoal Old-Woman Hair (crown + ragged drapes down shoulders!)
    const hairSilverMat = new THREE.MeshStandardMaterial({ color: 0x9ca0a6, roughness: 0.92 });
    const hairGreyMat = new THREE.MeshStandardMaterial({ color: 0x565a62, roughness: 0.94 });
    const hairDarkMat = new THREE.MeshStandardMaterial({ color: 0x222227, roughness: 0.95 });

    const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.245, 14, 12), hairGreyMat);
    hairCap.scale.set(0.94, 0.96, 1.04);
    hairCap.position.set(0, 0.06, -0.045);
    headGroup.add(hairCap);

    const strandGeo = new THREE.CylinderGeometry(0.016, 0.004, 0.82, 5);
    const strandCount = this.isMobileGpu ? 16 : 26;
    for (let h = 0; h < strandCount; h++) {
      const angle = (h / strandCount) * Math.PI * 1.6 + Math.PI * 0.2;
      const mat = h % 3 === 0 ? hairSilverMat : h % 3 === 1 ? hairGreyMat : hairDarkMat;
      const strand = new THREE.Mesh(strandGeo, mat);
      strand.scale.y = 0.85 + (h % 3) * 0.16;
      strand.position.set(Math.cos(angle) * 0.215, -0.12, Math.sin(angle) * 0.19 - 0.04);
      strand.rotation.z = Math.cos(angle) * 0.16;
      strand.rotation.x = -0.08 + (h % 2) * 0.06;
      headGroup.add(strand);
    }

    // Loose eerie wispy strands hanging slightly over forehead & cheekbones
    [-0.14, -0.08, 0.09, 0.145].forEach((fx, idx) => {
      const wisp = new THREE.Mesh(new THREE.ConeGeometry(0.015, 0.22 + (idx % 2) * 0.08, 5), hairSilverMat);
      wisp.position.set(fx, 0.12, 0.17);
      wisp.rotation.set(0.18, 0, Math.PI + (fx > 0 ? -0.14 : 0.14));
      headGroup.add(wisp);
    });

    g.add(headGroup);

    // Draped tattered Victorian sleeves + gaunt gnarled forearms, blackened claws & Hard-Surface Bloody Butcher Cleaver!
    const buildArm = (side: -1 | 1) => {
      const armPivot = new THREE.Group();
      armPivot.name = side === -1 ? 'armL' : 'armR';
      armPivot.position.set(side * 0.34, 1.84, 0.08);

      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.135, 0.58, 8), robeMat);
      sleeve.position.set(0, -0.26, 0.04);
      sleeve.rotation.x = -0.18;
      armPivot.add(sleeve);

      // Rusted iron wrist shackle on each arm
      const shackle = new THREE.Mesh(new THREE.TorusGeometry(0.046, 0.011, 5, 10), ironMat);
      shackle.rotation.x = Math.PI / 2 - 0.35;
      shackle.position.set(0, -0.92, 0.22);
      armPivot.add(shackle);

      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.03, 0.56, 7), skinMat);
      forearm.position.set(0, -0.74, 0.16);
      forearm.rotation.x = -0.35;
      armPivot.add(forearm);

      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.1, 0.046), skinMat);
      hand.position.set(0, -1.03, 0.25);
      armPivot.add(hand);

      // 4 long curved blackened claws per hand
      for (let c = -1.5; c <= 1.5; c += 1) {
        const finger = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.19, 5), clawMat);
        finger.position.set(c * 0.022, -1.14, 0.285);
        finger.rotation.x = Math.PI - 0.48;
        armPivot.add(finger);
      }

      // Heavy Hard-Surface Riveted & Blood-Drenched Butcher Cleaver gripped in right hand!
      if (side === 1) {
        const knife = new THREE.Group();
        knife.position.set(0, -1.04, 0.32);
        knife.rotation.set(0.32, 0, -0.08);
        const handleMat = new THREE.MeshStandardMaterial({ color: 0x26150e, roughness: 0.85 });
        const steelMat = enhanceHardSurfaceMaterial(
          new THREE.MeshStandardMaterial({
            color: 0x9aa2ab,
            metalness: 0.9,
            roughness: 0.24,
          })
        );
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.044, 0.18), handleMat);
        const guard = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.072, 0.02), ironMat);
        guard.position.set(0, -0.006, 0.086);
        const pommel = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.006, 5, 10), ironMat);
        pommel.position.set(0, 0, -0.1);
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.155, 0.38), steelMat);
        blade.position.set(0, -0.026, 0.265);
        const spine = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.026, 0.385), ironMat);
        spine.position.set(0, 0.048, 0.265);
        const bloodEdge = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.072, 0.31), bloodWetMat);
        bloodEdge.position.set(0, -0.068, 0.295);
        // Steel handle rivets
        [-0.04, 0.02].forEach((rz) => {
          const rivet = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.042, 6), ironMat);
          rivet.rotation.z = Math.PI / 2;
          rivet.position.set(0, 0, rz);
          knife.add(rivet);
        });
        knife.add(handle, guard, pommel, blade, spine, bloodEdge);
        armPivot.add(knife);
      }
      return armPivot;
    };

    g.add(buildArm(-1), buildArm(1));

    // Two-Bone IK Articulated Gaunt Legs (hip thigh + bending knee shin + bare dirt-stained feet!)
    const buildLeg = (side: -1 | 1) => {
      const legPivot = new THREE.Group();
      legPivot.name = side === -1 ? 'legL' : 'legR';
      legPivot.position.set(side * 0.15, 0.74, 0);

      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.044, 0.36, 7), skinMat);
      thigh.position.y = -0.18;

      const shinPivot = new THREE.Group();
      shinPivot.name = side === -1 ? 'shinL' : 'shinR';
      shinPivot.position.y = -0.36;

      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.03, 0.36, 7), skinMat);
      shin.position.y = -0.18;
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.055, 0.24), skinMat);
      foot.position.set(0, -0.36, 0.07);
      shinPivot.add(shin, foot);
      legPivot.add(thigh, shinPivot);
      return legPivot;
    };
    g.add(buildLeg(-1), buildLeg(1));

    // Grounded soft radial contact shadow beneath the Entity's gown
    const entShadowCanvas = document.createElement('canvas');
    entShadowCanvas.width = 64;
    entShadowCanvas.height = 64;
    const esCtx = entShadowCanvas.getContext('2d')!;
    const esGrad = esCtx.createRadialGradient(32, 32, 6, 32, 32, 30);
    esGrad.addColorStop(0, 'rgba(0,0,0,0.82)');
    esGrad.addColorStop(0.55, 'rgba(0,0,0,0.38)');
    esGrad.addColorStop(1, 'rgba(0,0,0,0)');
    esCtx.fillStyle = esGrad;
    esCtx.fillRect(0, 0, 64, 64);
    const entShadowTex = new THREE.CanvasTexture(entShadowCanvas);
    const entShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.45, 1.45),
      new THREE.MeshBasicMaterial({ map: entShadowTex, transparent: true, depthWrite: false })
    );
    entShadow.rotation.x = -Math.PI / 2;
    entShadow.position.y = 0.015;
    g.add(entShadow);

    // Subtle dim blood-tinted under-rim on Desktop ONLY (NEVER washes her wrinkled skin white; skipped on mobile for FPS!)
    if (!this.isMobileGpu) {
      const aura = new THREE.PointLight(0x9e2420, 0.52, 4.4, 1.4);
      aura.position.set(0, 1.88, 0.92);
      g.add(aura);
    }
    root.add(g);

    // ---- 2. HUMAN MIMIC DISGUISE (looks identical to a survivor teammate!) ----
    const humanMimic = buildRoleSurvivorRig('support', this.isMobileGpu);
    humanMimic.name = 'humanMimic';
    humanMimic.visible = false;
    root.add(humanMimic);

    // ---- 3. CAT MIMIC DISGUISE (stray black cat with glowing amber eyes) ----
    const catMimic = new THREE.Group();
    catMimic.name = 'catMimic';
    catMimic.visible = false;
    const furDark = new THREE.MeshStandardMaterial({ color: 0x161518, roughness: 0.92 });
    const amberEye = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
    const cBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.28, 6, 8), furDark);
    cBody.rotation.x = Math.PI / 2;
    cBody.position.set(0, 0.26, 0);
    const cHead = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), furDark);
    cHead.position.set(0, 0.34, 0.22);
    const cEarL = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.09, 4), furDark);
    cEarL.position.set(-0.055, 0.44, 0.22);
    const cEarR = cEarL.clone();
    cEarR.position.x = 0.055;
    const cEyeL = new THREE.Mesh(new THREE.SphereGeometry(0.015, 6, 6), amberEye);
    cEyeL.position.set(-0.04, 0.36, 0.31);
    const cEyeR = cEyeL.clone();
    cEyeR.position.x = 0.04;
    const cTail = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.36, 6), furDark);
    cTail.position.set(0, 0.4, -0.24);
    cTail.rotation.x = -0.55;
    catMimic.add(cBody, cHead, cEarL, cEarR, cEyeL, cEyeR, cTail);
    [[-0.06, 0.14], [0.06, 0.14], [-0.06, -0.14], [0.06, -0.14]].forEach(([lx, lz]) => {
      const paw = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.02, 0.24, 6), furDark);
      paw.position.set(lx, 0.12, lz);
      catMimic.add(paw);
    });
    root.add(catMimic);

    // ---- 4. DOG MIMIC DISGUISE (gaunt stray hound) ----
    const dogMimic = new THREE.Group();
    dogMimic.name = 'dogMimic';
    dogMimic.visible = false;
    const houndFur = new THREE.MeshStandardMaterial({ color: 0x2b221c, roughness: 0.94 });
    const dBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.48, 6, 10), houndFur);
    dBody.rotation.x = Math.PI / 2;
    dBody.position.set(0, 0.48, 0);
    const dHead = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.17, 0.24), houndFur);
    dHead.position.set(0, 0.62, 0.34);
    const dSnout = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.09, 0.16), houndFur);
    dSnout.position.set(0, 0.58, 0.49);
    const dEarL = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.12, 4), houndFur);
    dEarL.position.set(-0.07, 0.74, 0.3);
    const dEarR = dEarL.clone();
    dEarR.position.x = 0.07;
    const dEyeL = new THREE.Mesh(new THREE.SphereGeometry(0.016, 6, 6), amberEye);
    dEyeL.position.set(-0.05, 0.65, 0.465);
    const dEyeR = dEyeL.clone();
    dEyeR.position.x = 0.05;
    const dTail = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.34, 6), houndFur);
    dTail.position.set(0, 0.56, -0.34);
    dTail.rotation.x = -0.8;
    dogMimic.add(dBody, dHead, dSnout, dEarL, dEarR, dEyeL, dEyeR, dTail);
    [[-0.1, 0.22], [0.1, 0.22], [-0.1, -0.22], [0.1, -0.22]].forEach(([lx, lz]) => {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.028, 0.44, 6), houndFur);
      leg.position.set(lx, 0.22, lz);
      dogMimic.add(leg);
    });
    root.add(dogMimic);

    // Pre-cache all rig parts once for zero-overhead O(1) animation lookup every frame!
    root.userData.parts = {
      trueForm: g,
      humanMimic,
      catMimic,
      dogMimic,
      armL: g.getObjectByName('armL'),
      armR: g.getObjectByName('armR'),
      legL: g.getObjectByName('legL'),
      shinL: g.getObjectByName('shinL'),
      legR: g.getObjectByName('legR'),
      shinR: g.getObjectByName('shinR'),
      head: g.getObjectByName('headGroup'),
      jaw: g.getObjectByName('jaw'),
      eyeL: g.getObjectByName('redEyeL'),
      eyeR: g.getObjectByName('redEyeR'),
      haloL: g.getObjectByName('redEyeHaloL'),
      haloR: g.getObjectByName('redEyeHaloR'),
    };

    return root;
  }

  private buildPlayerMesh(role: SurvivorRole, name: string): {
    group: THREE.Group;
    silhouette: THREE.Group;
    nameplate: THREE.Sprite;
  } {
    const group = buildRoleSurvivorRig(role, this.isMobileGpu);
    const silhouette = buildSilhouetteOverlay(getRoleHexColor(role), 1.0, false);
    const nameplate = buildNameplateSprite(name, role);
    group.add(silhouette, nameplate);
    return { group, silhouette, nameplate };
  }

  /** Computes exact front-facing seated position & yaw for any Blood Chair (back against backrest, facing outward!) */
  private getChairSeatPose(
    chairId: string | null,
    fallbackX: number,
    fallbackZ: number,
    fallbackYaw: number
  ): { x: number; z: number; facingYaw: number; frontDirYaw: number } {
    const chair = chairId
      ? this.roomState?.chairs.find((ch) => ch.id === chairId) ?? this.map?.chairs.find((ch) => ch.id === chairId)
      : undefined;
    if (chair) {
      return {
        x: chair.x + Math.sin(chair.rotation) * 0.04,
        z: chair.z + Math.cos(chair.rotation) * 0.04,
        // Blood Chair backrest is at -Z (open front is +Z); Survivor face is at -Z -> rotate by +PI to sit facing front!
        facingYaw: chair.rotation + Math.PI,
        frontDirYaw: chair.rotation,
      };
    }
    return {
      x: fallbackX,
      z: fallbackZ,
      facingYaw: fallbackYaw,
      frontDirYaw: fallbackYaw + Math.PI,
    };
  }

  public setNetworkPing(pingMs: number | null): void {
    this.netPingMs = pingMs !== null ? Math.max(1, Math.min(400, pingMs)) : 40;
  }

  public syncState(state: RoomStatePayload, localId: string): void {
    const wasNull = this.roomState === null;
    this.roomState = state;
    this.localId = localId;

    const local = state.players.find((p) => p.id === localId);
    if (local) {
      if (wasNull) {
        this.pos.set(local.x, local.y, local.z);
        this.yaw = local.yaw;
        this.pitch = local.pitch;
        this.targetYaw = local.yaw;
        this.targetPitch = local.pitch;
      }
      // Rebuild local 3D character rig if role differs from initial placeholder
      if (this.localPlayerRole !== local.role) {
        if (this.localPlayerMesh) this.worldGroup.remove(this.localPlayerMesh);
        this.localPlayerRole = local.role;
        this.localPlayerName = local.name;
        this.localPlayerMesh = buildRoleSurvivorRig(local.role, this.isMobileGpu);
        this.localNameplate = buildNameplateSprite(local.name, local.role);
        this.localPlayerMesh.add(this.localNameplate);
        this.localPlayerMesh.position.set(this.pos.x, 0, this.pos.z);
        this.worldGroup.add(this.localPlayerMesh);
      } else if (this.localPlayerMesh && (!this.localNameplate || this.localPlayerName !== local.name)) {
        if (this.localNameplate) {
          this.localPlayerMesh.remove(this.localNameplate);
          (this.localNameplate.material as THREE.SpriteMaterial).map?.dispose();
          this.localNameplate.material.dispose();
        }
        this.localPlayerName = local.name;
        this.localNameplate = buildNameplateSprite(local.name, local.role);
        this.localPlayerMesh.add(this.localNameplate);
      }
      const syncNow = performance.now();
      if (wasNull && this.creatureMesh) {
        this.creatureMesh.position.set(state.creature.x, 0, state.creature.z);
        this.creatureMesh.rotation.y = state.creature.yaw;
        this.creatureNet = {
          x: state.creature.x,
          z: state.creature.z,
          velX: 0,
          velZ: 0,
          lastSyncMs: syncNow,
          initialized: true,
        };
      } else {
        const prevC = this.creatureNet;
        const dtNet = Math.max(0.03, Math.min(0.45, (syncNow - prevC.lastSyncMs) / 1000));
        const dxC = state.creature.x - prevC.x;
        const dzC = state.creature.z - prevC.z;
        const distC = Math.hypot(dxC, dzC);
        if (!prevC.initialized || distC > 6.0) {
          prevC.velX = 0;
          prevC.velZ = 0;
        } else if (distC < 0.005) {
          prevC.velX *= 0.25;
          prevC.velZ *= 0.25;
        } else {
          const rawVx = dxC / dtNet;
          const rawVz = dzC / dtNet;
          const rawSpd = Math.hypot(rawVx, rawVz);
          const clampScale = rawSpd > 9.5 ? 9.5 / rawSpd : 1;
          prevC.velX = prevC.velX * 0.35 + rawVx * clampScale * 0.65;
          prevC.velZ = prevC.velZ * 0.35 + rawVz * clampScale * 0.65;
        }
        prevC.x = state.creature.x;
        prevC.z = state.creature.z;
        prevC.lastSyncMs = syncNow;
        prevC.initialized = true;
      }
      // Never rubber-band an actively walking player on slightly delayed server snapshots!
      // Only snap on spawn (wasNull), when forced onto a Blood Chair, or on extreme desync (>10m).
      if (
        local.status === 'chaired' ||
        Math.hypot(local.x - this.pos.x, local.z - this.pos.z) > 10.0
      ) {
        this.pos.set(local.x, local.y, local.z);
      }
      // Play scream & 2-phase Face-to-Face Grab -> Tie-to-Chair cinematic whenever CAUGHT (including 3rd capture)!
      const caughtNow =
        (this.prevLocalStatus === 'alive' || this.prevLocalStatus === 'downed') &&
        (local.status === 'chaired' || (local.status === 'eliminated' && !state.endedByTimeout));
      const rescuedNow =
        (this.prevLocalStatus === 'chaired' || this.prevLocalStatus === 'downed') &&
        local.status === 'alive';

      if (caughtNow) {
        this.jumpscareTimer = 2.9;
        this.mobileMove.x = 0;
        this.mobileMove.y = 0;
        this.velX = 0;
        this.velZ = 0;
        this.mobileRunning = false;
        this.mobileCrouching = false;
        this.holdingInteract = false;
        this.mobileHoldingInteract = false;
        this.freeLookActive = false;
        if (this.entitySilhouette) this.entitySilhouette.visible = false;
        this.catchChairPos.set(local.x, 0, local.z);
        // Find the clearest open walkable direction from the chair so walls/chair NEVER block the Entity's face!
        let bestAng = this.yaw;
        let bestOpenScore = -1;
        for (let i = 0; i < 12; i++) {
          const ang = (i / 12) * Math.PI * 2;
          let score = 0;
          if (this.map) {
            for (const d of [0.75, 1.35, 1.95, 2.5]) {
              if (
                isWalkable(
                  this.map,
                  local.x + Math.sin(ang) * d,
                  local.z + Math.cos(ang) * d,
                  0.25,
                  state.doors
                )
              ) {
                score += 1;
              } else {
                break;
              }
            }
          }
          if (score > bestOpenScore) {
            bestOpenScore = score;
            bestAng = ang;
          }
        }
        this.catchOpenAngle = bestAng;
        // Aim initial chair orbit camera toward the front of the chair so player sees themselves seated & can swipe 360°!
        const seatPose = this.getChairSeatPose(local.chairId, local.x, local.z, local.yaw);
        this.yaw = seatPose.frontDirYaw;
        this.targetYaw = seatPose.frontDirYaw;
        this.pitch = -0.14;
        this.targetPitch = -0.14;
        soundEngine.playJumpscare();
      } else if (rescuedNow) {
        // Cleanly release chair/downed state so rescued player can IMMEDIATELY move with joystick or WASD!
        this.jumpscareTimer = 0;
        this.mobileMove.x = 0;
        this.mobileMove.y = 0;
        this.velX = 0;
        this.velZ = 0;
        this.mobileRunning = false;
        this.mobileCrouching = false;
        this.holdingInteract = false;
        this.mobileHoldingInteract = false;
        this.freeLookActive = false;
        this.currentEyeHeight = 1.65;
        this.pos.set(local.x, 1.65, local.z);
        this.flashlightOn = true;
        this.callbacks.onFlashlightChange(true);
        if (this.localPlayerMesh) this.localPlayerMesh.visible = true;
        if (this.jumpscareLight) this.jumpscareLight.intensity = 0;
      }
      this.prevLocalStatus = local.status;
    }

    // Update dual Exit Gate lights & signs (red=unpowered, amber=powered, emerald=open)
    for (const gate of state.exitGates) {
      const gm = this.exitGateMeshes.get(gate.id);
      if (!gm) continue;
      if (gate.isOpen) {
        gm.light?.color.setHex(0x10b981);
        gm.signMat.color.setHex(0x10b981);
      } else if (state.gatesPowered) {
        gm.light?.color.setHex(0xf59e0b);
        gm.signMat.color.setHex(0xf59e0b);
      } else {
        gm.light?.color.setHex(0xdc2626);
        gm.signMat.color.setHex(0xdc2626);
      }
    }

    // Sync teammate targets (smooth 60 FPS velocity-predicted interpolation & animation happen in updateGameplay!)
    const activeIds = new Set<string>();
    const syncPlayerNow = performance.now();
    for (const p of state.players) {
      if (
        p.id === localId ||
        (p.status !== 'alive' && p.status !== 'downed' && p.status !== 'chaired') ||
        p.isHiding
      ) {
        continue;
      }
      activeIds.add(p.id);
      let entry = this.playerMeshes.get(p.id);
      if (!entry || entry.role !== p.role || entry.name !== p.name) {
        if (entry) {
          this.worldGroup.remove(entry.group);
          (entry.nameplate.material as THREE.SpriteMaterial).map?.dispose();
          entry.nameplate.material.dispose();
        }
        const built = this.buildPlayerMesh(p.role, p.name);
        if (p.status === 'chaired') {
          const seat = this.getChairSeatPose(p.chairId, p.x, p.z, p.yaw);
          built.group.position.set(seat.x, 0, seat.z);
          built.group.rotation.y = seat.facingYaw;
        } else {
          built.group.position.set(p.x, 0, p.z);
          built.group.rotation.y = p.yaw;
        }
        this.worldGroup.add(built.group);
        entry = {
          ...built,
          name: p.name,
          role: p.role,
          targetX: p.x,
          targetZ: p.z,
          targetYaw: p.yaw,
          velX: 0,
          velZ: 0,
          lastSyncMs: syncPlayerNow,
          smoothSpeed: 0,
          lastOccluded: false,
        };
        this.playerMeshes.set(p.id, entry);
      } else {
        const dtNet = Math.max(0.03, Math.min(0.45, (syncPlayerNow - entry.lastSyncMs) / 1000));
        const dx = p.x - entry.targetX;
        const dz = p.z - entry.targetZ;
        const dist = Math.hypot(dx, dz);
        if (dist > 6.0 || p.status === 'chaired') {
          entry.velX = 0;
          entry.velZ = 0;
        } else if (dist < 0.005) {
          entry.velX *= 0.2;
          entry.velZ *= 0.2;
        } else {
          const rawVx = dx / dtNet;
          const rawVz = dz / dtNet;
          const rawSpd = Math.hypot(rawVx, rawVz);
          const clampScale = rawSpd > 10.0 ? 10.0 / rawSpd : 1;
          entry.velX = entry.velX * 0.35 + rawVx * clampScale * 0.65;
          entry.velZ = entry.velZ * 0.35 + rawVz * clampScale * 0.65;
        }
        entry.targetX = p.x;
        entry.targetZ = p.z;
        entry.targetYaw = p.yaw;
        entry.lastSyncMs = syncPlayerNow;
      }
    }
    for (const [id, entry] of this.playerMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.worldGroup.remove(entry.group);
        (entry.nameplate.material as THREE.SpriteMaterial).map?.dispose();
        entry.nameplate.material.dispose();
        this.playerMeshes.delete(id);
      }
    }

    // Sync audio tension ONLY relative to YOUR character (never play chase heartbeat when someone else is caught!)
    if (local && (local.status === 'alive' || local.status === 'downed')) {
      const dist = Math.hypot(state.creature.x - this.pos.x, state.creature.z - this.pos.z);
      const isRetreating = state.creature.behavior === 'retreat' || state.creature.stunTimer > 0;
      const proximity = isRetreating ? 0 : Math.max(0, Math.min(1, 1 - dist / 24));
      const isChasingMe =
        !isRetreating &&
        state.creature.behavior === 'chase' &&
        state.creature.targetPlayerId === localId &&
        dist < 24;
      soundEngine.setTension(proximity, isChasingMe);
    } else {
      soundEngine.setTension(0, false);
    }
  }

  public requestPointerLock(): void {
    if (!this.menuMode && document.pointerLockElement !== this.renderer.domElement) {
      try {
        const res = this.renderer.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // Ignore pointer lock rejection in restricted/iframe browsers
      }
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
  }

  public setJoystickInput(x: number, y: number): void {
    this.mobileMove.x = x;
    this.mobileMove.y = y;
  }

  public addLookDelta(dx: number, dy: number): void {
    if (this.freeLookActive) {
      this.freeLookYawOffset -= dx * 0.0052;
      this.freeLookPitchOffset = Math.max(-0.95, Math.min(0.95, this.freeLookPitchOffset - dy * 0.0044));
      return;
    }
    this.targetYaw -= dx * 0.0042;
    this.targetPitch = Math.max(-1.32, Math.min(1.32, this.targetPitch - dy * 0.0042));
  }

  public setFreeLook(active: boolean): void {
    this.freeLookActive = active;
  }

  public addFreeLookDelta(dx: number, dy: number): void {
    this.freeLookYawOffset -= dx * 0.0055;
    this.freeLookPitchOffset = Math.max(-0.95, Math.min(0.95, this.freeLookPitchOffset - dy * 0.0045));
  }

  public quickLookBack(): void {
    this.targetYaw += Math.PI;
    this.yaw += Math.PI;
  }

  public triggerTimeoutJumpscare(): void {
    if (this.timeoutJumpscareTimer > 0) return;
    this.timeoutJumpscareTimer = 3.4;
    if (this.entitySilhouette) this.entitySilhouette.visible = false;
    soundEngine.playJumpscare();
  }

  /** Instant stamina surge, blood fracture burst & exhaustion clear when survivor survives 1st bonk */
  public triggerHitAdrenaline(): void {
    this.isExhausted = false;
    this.stamina = Math.min(100, this.stamina + 45);
    this.hitShakeTimer = 0.36;
    this.spawnFractureBurst('bonk_blood', this.pos.x, 1.25, this.pos.z);
    this.spawnBloodSplatter(this.pos.x, this.pos.z);
    if (this.holyLightFlash) {
      this.holyLightFlash.color.setHex(0xdc1424);
      this.holyFlashIntensity = Math.max(this.holyFlashIntensity, 4.2);
    }
  }

  public setMobileRunning(running: boolean): void {
    this.mobileRunning = running;
  }

  public setMobileCrouching(crouching: boolean): void {
    this.mobileCrouching = crouching;
  }

  public setMobileHoldingInteract(holding: boolean): void {
    this.mobileHoldingInteract = holding;
  }

  public toggleFlashlight(): void {
    const local = this.roomState?.players.find((p) => p.id === this.localId);
    if (local?.isHiding || local?.status !== 'alive') return;
    this.flashlightOn = !this.flashlightOn;
    this.flashlight.intensity = this.flashlightOn ? 8.5 : 0;
    soundEngine.playFlashlight();
    this.callbacks.onFlashlightChange(this.flashlightOn);
  }

  public triggerHolyBurst(): void {
    this.holyFlashIntensity = 7.5;
  }

  private initElectricShockPool(): void {
    const segCount = 14;
    for (let i = 0; i < 2; i++) {
      const mainGeo = new THREE.BufferGeometry();
      mainGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((segCount + 1) * 3), 3));
      const mainMat = new THREE.LineBasicMaterial({
        color: 0xe0faff,
        transparent: true,
        opacity: 0.96,
        fog: false,
      });
      const mainLine = new THREE.Line(mainGeo, mainMat);
      mainLine.visible = false;
      mainLine.frustumCulled = false;

      const glowGeo = new THREE.BufferGeometry();
      glowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((segCount + 1) * 3), 3));
      const glowMat = new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      const glowLine = new THREE.Line(glowGeo, glowMat);
      glowLine.visible = false;
      glowLine.frustumCulled = false;

      const auraGroup = new THREE.Group();
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      const ringA = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.022, 6, 18), ringMat);
      const ringB = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.018, 6, 18), ringMat);
      ringB.rotation.x = Math.PI / 2;
      const ringC = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.016, 6, 16), ringMat);
      ringC.rotation.y = Math.PI / 2;
      auraGroup.add(ringA, ringB, ringC);
      auraGroup.visible = false;

      this.scene.add(mainLine, glowLine, auraGroup);
      this.electricShockBolts.push({
        active: false,
        timer: 0,
        midSparkFired: false,
        shrineX: 0,
        shrineZ: 0,
        playerId: '',
        reseedTimer: 0,
        mainLine,
        glowLine,
        auraGroup,
      });
    }
  }

  /** Animates a jagged high-voltage 3D lightning bolt from the Shrine/Gate to an electrocuted survivor for 2.0s! */
  public triggerElectricShock(shrineX: number, shrineZ: number, playerId: string): void {
    const slot =
      this.electricShockBolts.find((b) => b.active && b.playerId === playerId) ||
      this.electricShockBolts.find((b) => !b.active) ||
      this.electricShockBolts[0];
    if (!slot) return;

    slot.active = true;
    slot.timer = 2.0;
    slot.midSparkFired = false;
    slot.shrineX = shrineX;
    slot.shrineZ = shrineZ;
    slot.playerId = playerId;
    slot.reseedTimer = 0;
    slot.mainLine.visible = true;
    slot.glowLine.visible = true;
    slot.auraGroup.visible = true;

    const targetPos = this.resolveShockTargetPos(playerId, shrineX, shrineZ);
    this.spawnFractureBurst('spark_burst', shrineX, 2.0, shrineZ);
    this.spawnFractureBurst('spark_burst', targetPos.x, 1.15, targetPos.z);

    if (playerId === this.localId) {
      this.hitShakeTimer = Math.max(this.hitShakeTimer, 0.45);
      if (this.holyLightFlash) {
        this.holyLightFlash.color.setHex(0x38bdf8);
        this.holyFlashIntensity = Math.max(this.holyFlashIntensity, 5.2);
      }
    }
  }

  private resolveShockTargetPos(playerId: string, fallbackX: number, fallbackZ: number): { x: number; z: number } {
    if (playerId === this.localId) {
      return { x: this.pos.x, z: this.pos.z };
    }
    const entry = this.playerMeshes.get(playerId);
    if (entry) {
      return { x: entry.group.position.x, z: entry.group.position.z };
    }
    const p = this.roomState?.players.find((pl) => pl.id === playerId);
    if (p) {
      return { x: p.x, z: p.z };
    }
    return { x: fallbackX, z: fallbackZ };
  }

  private updateElectricShockBolts(dt: number, t: number): void {
    for (const b of this.electricShockBolts) {
      if (!b.active) continue;
      b.timer -= dt;
      if (b.timer <= 0) {
        b.active = false;
        b.mainLine.visible = false;
        b.glowLine.visible = false;
        b.auraGroup.visible = false;
        continue;
      }

      const tgt = this.resolveShockTargetPos(b.playerId, b.shrineX, b.shrineZ);
      // Secondary mid-shock spark burst around 1.0s
      if (!b.midSparkFired && b.timer <= 1.05) {
        b.midSparkFired = true;
        this.spawnFractureBurst('spark_burst', tgt.x, 1.15, tgt.z);
      }

      // Update crackling electric hoops around the electrocuted survivor
      b.auraGroup.position.set(tgt.x, 1.08 + Math.sin(t * 42) * 0.05, tgt.z);
      b.auraGroup.rotation.y += dt * 13.5;
      b.auraGroup.rotation.x += dt * 8.2;
      const flick = 0.72 + Math.sin(t * 68) * 0.28;
      const fade = Math.min(1, b.timer * 1.4);
      b.auraGroup.scale.setScalar((0.86 + Math.sin(t * 52) * 0.14) * fade);

      // Reseed jagged lightning midpoint vertices at ~24Hz for authentic arcing voltage!
      b.reseedTimer -= dt;
      if (b.reseedTimer <= 0) {
        b.reseedTimer = 0.04;
        const sx = b.shrineX;
        const sy = 2.02;
        const sz = b.shrineZ;
        const ex = tgt.x;
        const ey = 1.12;
        const ez = tgt.z;

        const updateLine = (line: THREE.Line, jitter: number) => {
          const attr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
          const segs = attr.count - 1;
          for (let i = 0; i <= segs; i++) {
            const u = i / segs;
            const env = Math.sin(u * Math.PI); // 0 at endpoints, peak in middle
            const bx = sx + (ex - sx) * u + (Math.random() - 0.5) * jitter * env;
            const by = sy + (ey - sy) * u + (Math.random() - 0.5) * jitter * 0.85 * env;
            const bz = sz + (ez - sz) * u + (Math.random() - 0.5) * jitter * env;
            attr.setXYZ(i, bx, by, bz);
          }
          attr.needsUpdate = true;
          (line.material as THREE.LineBasicMaterial).opacity = Math.min(1, flick * fade);
        };

        updateLine(b.mainLine, 0.34);
        updateLine(b.glowLine, 0.58);
      }
    }
  }

  private getChaseIntensityForPlayer(p: PlayerState, px: number, pz: number): number {
    if (!this.roomState || p.status !== 'alive' || p.isHiding) return 0;
    const c = this.roomState.creature;
    if (c.stunTimer > 0) return 0;
    const cx = this.creatureMesh ? this.creatureMesh.position.x : c.x;
    const cz = this.creatureMesh ? this.creatureMesh.position.z : c.z;
    const d = Math.hypot(cx - px, cz - pz);
    if (c.behavior === 'chase' && c.targetPlayerId === p.id) {
      return Math.max(0.55, Math.min(1, 1 - (d - 2.0) / 18.0));
    }
    if (c.behavior === 'chase' && d < 12.5) {
      return Math.max(0.25, Math.min(1, (12.5 - d) / 9.5));
    }
    return 0;
  }

  private updateWaterReflectionUniforms(nowMs: number): void {
    // Skip reflection uniform updates completely on mobile/low quality (uDetail === 0) and throttle to 30Hz!
    if (horrorShaderUniforms.uDetail.value < 0.5) return;
    if (nowMs - this.lastWaterReflMs < 33) return;
    this.lastWaterReflMs = nowMs;

    horrorShaderUniforms.uWaterCamPos.value.copy(this.camera.position);
    const slotsPos = horrorShaderUniforms.uReflPos.value;
    const slotsCol = horrorShaderUniforms.uReflColor.value;
    let idx = 0;

    if (!this.menuMode && this.roomState) {
      // Slot 0..3: active visible survivors (local + teammates) — zero array allocations!
      for (const p of this.roomState.players) {
        if (idx >= 4) break;
        if (p.status !== 'alive' && p.status !== 'downed') continue;
        if (p.isHiding) continue;
        let rx = p.x;
        let rz = p.z;
        if (p.id === this.localId) {
          rx = this.pos.x;
          rz = this.pos.z;
        } else {
          const entry = this.playerMeshes.get(p.id);
          if (entry) {
            rx = entry.group.position.x;
            rz = entry.group.position.z;
          }
        }
        const yOff = p.isCrouching ? -0.25 : p.status === 'downed' ? -0.95 : 0;
        slotsPos[idx].set(rx, yOff, rz, 1.0);
        if (p.role === 'healer') slotsCol[idx].set(0.85, 0.9, 0.88);
        else if (p.role === 'decoder') slotsCol[idx].set(0.16, 0.32, 0.52);
        else if (p.role === 'rescuer') slotsCol[idx].set(0.58, 0.18, 0.2);
        else slotsCol[idx].set(0.46, 0.24, 0.58);
        idx++;
      }

      // Remaining slot: the Entity!
      if (this.creatureMesh && this.creatureMesh.visible && idx < 5) {
        slotsPos[idx].set(this.creatureMesh.position.x, 0, this.creatureMesh.position.z, 2.0);
        slotsCol[idx].set(0.32, 0.14, 0.16);
        idx++;
      }
    }

    for (; idx < 5; idx++) {
      slotsPos[idx].set(0, -99, 0, 0);
    }
  }

  public triggerSkillVfx(kind: SkillVfxKind, x?: number, z?: number, casterId?: string): void {
    if (casterId) {
      this.skillCastTimers.set(casterId, 0.65);
    }
    const vx = x ?? this.pos.x;
    const vz = z ?? this.pos.z;
    const distFromLocal = Math.hypot(vx - this.pos.x, vz - this.pos.z);

    if (kind === 'bonk') {
      if (casterId === this.localId || distFromLocal < 4.0) {
        this.hitShakeTimer = 0.34;
      }
      // Explosive 3D blood droplet + bone/spark shard fracture physics + persistent wet blood floor splatter!
      this.spawnFractureBurst('bonk_blood', vx, 1.25, vz);
      this.spawnBloodSplatter(vx, vz);
    }

    // Distance-cull far AI bot skill VFX (>26m) to preserve mobile 60 FPS!
    if (distFromLocal > 26) {
      return;
    }

    const colorMap: Record<SkillVfxKind, number> = {
      heal: 0x10b981,
      speed: 0xfbbf24,
      decode: 0x38bdf8,
      stun: 0xfef08a,
      bonk: 0xef4444,
    };
    const hex = colorMap[kind];
    if (!this.isMobileGpu) {
      if (this.holyLightFlash) this.holyLightFlash.color.setHex(kind === 'bonk' ? 0xc8101e : hex);
      this.holyFlashIntensity = Math.max(
        this.holyFlashIntensity,
        kind === 'stun' ? 6.0 : kind === 'bonk' ? 4.4 : 3.5
      );
    }

    // Grab an idle or oldest pre-allocated pool slot (ZERO geometry/material allocation!)
    let slot = this.vfxPool.find((s) => !s.active);
    if (!slot) {
      slot = this.vfxPool.reduce((oldest, cur) => (cur.age > oldest.age ? cur : oldest), this.vfxPool[0]);
    }
    if (!slot) return;

    slot.active = true;
    slot.kind = kind;
    slot.age = 0;
    slot.maxAge = kind === 'bonk' ? 0.5 : kind === 'stun' ? 0.95 : 1.1;
    slot.maxScale = kind === 'bonk' ? 2.2 : kind === 'stun' ? 5.6 : kind === 'speed' ? 5.0 : 4.4;
    slot.mat.color.setHex(hex);
    slot.mat.opacity = 0.88;
    slot.group.position.set(vx, 0, vz);
    slot.group.visible = true;
    slot.ring.scale.set(1, 1, 1);
    slot.halo.scale.set(1, 1, 1);
    slot.halo.position.y = kind === 'decode' ? 1.15 : 0.7;
    slot.motes.forEach((m, idx) => {
      const a = (idx / slot!.motes.length) * Math.PI * 2;
      m.position.set(Math.cos(a) * 0.85, 0.35 + (idx % 2) * 0.25, Math.sin(a) * 0.85);
      m.scale.setScalar(kind === 'decode' ? 1.1 : 0.95);
    });
  }

  public triggerLightning(): void {
    this.lightningTimer = 0.55;
  }

  public rechargeBattery(): void {
    this.battery = Math.min(100, this.battery + 45);
    this.stamina = Math.min(100, this.stamina + 35);
    this.isExhausted = false;
  }

  public cycleSpectator(): void {
    this.spectateIndex++;
  }

  private getNumpadTexture(): THREE.CanvasTexture {
    if (this.numpadTex) return this.numpadTex;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#111318';
      ctx.fillRect(0, 0, 128, 160);
      ctx.strokeStyle = '#3f4552';
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, 124, 156);
      const labels = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
      ctx.font = 'bold 20px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 3; c++) {
          const x = 14 + c * 36;
          const y = 12 + r * 36;
          ctx.fillStyle = '#232732';
          ctx.fillRect(x, y, 28, 28);
          ctx.strokeStyle = '#525b6e';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x, y, 28, 28);
          ctx.fillStyle = '#e4e4e7';
          ctx.fillText(labels[r * 3 + c], x + 14, y + 15);
        }
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.numpadTex = tex;
    return tex;
  }

  /** Builds a lightweight 3D illuminated 3x4 keypad console (shared geometries/materials for 60 FPS mobile!) */
  private buildNumpadUnit(initialColorHex: number): {
    group: THREE.Group;
    screenMat: THREE.MeshBasicMaterial;
    ledMat: THREE.MeshBasicMaterial;
    activeKey: THREE.Mesh;
  } {
    if (!this.numpadShared) {
      this.numpadShared = {
        housingGeo: new THREE.BoxGeometry(0.24, 0.34, 0.055),
        housingMat: new THREE.MeshStandardMaterial({
          color: 0x181a20,
          metalness: 0.72,
          roughness: 0.36,
        }),
        screenGeo: new THREE.PlaneGeometry(0.15, 0.052),
        ledGeo: new THREE.SphereGeometry(0.014, 6, 6),
        faceGeo: new THREE.PlaneGeometry(0.19, 0.22),
        faceMat: new THREE.MeshStandardMaterial({
          map: this.getNumpadTexture(),
          roughness: 0.55,
          metalness: 0.25,
        }),
        activeKeyGeo: new THREE.BoxGeometry(0.042, 0.042, 0.016),
        activeKeyMat: new THREE.MeshBasicMaterial({
          color: 0xfbbf24,
          transparent: true,
          opacity: 0.88,
        }),
      };
    }
    const sh = this.numpadShared;
    const group = new THREE.Group();
    const housing = new THREE.Mesh(sh.housingGeo, sh.housingMat);
    group.add(housing);

    // Top illuminated status LCD display
    const screenMat = new THREE.MeshBasicMaterial({ color: initialColorHex });
    const screen = new THREE.Mesh(sh.screenGeo, screenMat);
    screen.position.set(-0.02, 0.118, 0.03);
    group.add(screen);

    // Status LED dot beside screen
    const ledMat = new THREE.MeshBasicMaterial({ color: initialColorHex });
    const led = new THREE.Mesh(sh.ledGeo, ledMat);
    led.position.set(0.082, 0.118, 0.032);
    group.add(led);

    // Crisp 3x4 tactile numpad faceplate (1-9, *, 0, #) — 1 draw call instead of 13!
    const face = new THREE.Mesh(sh.faceGeo, sh.faceMat);
    face.position.set(0, -0.032, 0.03);
    group.add(face);

    // Glowing active-key highlight box (jumps from key to key while a player is pressing the numpad!)
    const activeKey = new THREE.Mesh(sh.activeKeyGeo, sh.activeKeyMat);
    activeKey.position.set(0, 0.044, 0.033);
    activeKey.visible = false;
    group.add(activeKey);

    return { group, screenMat, ledMat, activeKey };
  }

  private clearWorld(): void {
    // Safely dispose per-match GPU geometries & materials (preserve shared numpad cache!) to stop multi-match VRAM leaks
    const sharedGeos = new Set<THREE.BufferGeometry>(
      this.numpadShared
        ? [
            this.numpadShared.housingGeo,
            this.numpadShared.screenGeo,
            this.numpadShared.ledGeo,
            this.numpadShared.faceGeo,
            this.numpadShared.activeKeyGeo,
          ]
        : []
    );
    const sharedMats = new Set<THREE.Material>(
      this.numpadShared
        ? [this.numpadShared.housingMat, this.numpadShared.faceMat, this.numpadShared.activeKeyMat]
        : []
    );
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    this.worldGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (
        mesh.geometry &&
        !mesh.geometry.userData?.cachedGeo &&
        !sharedGeos.has(mesh.geometry) &&
        !disposedGeos.has(mesh.geometry)
      ) {
        disposedGeos.add(mesh.geometry);
        mesh.geometry.dispose();
      }
      if (mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (m && !sharedMats.has(m) && !disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      }
    });
    while (this.worldGroup.children.length > 0) {
      this.worldGroup.remove(this.worldGroup.children[0]);
    }
    this.doorMeshes.clear();
    this.hidingSpotMeshes.clear();
    this.shrineMeshes.clear();
    this.palletMeshes.clear();
    this.chairMeshes.clear();
    this.chestMeshes.clear();
    this.hatchMesh = null;
    this.exitGateMeshes.clear();
    this.trapMeshes.clear();
    this.critters = [];
    this.ceilingFans = [];
    this.parkAnims = null;
    this.windowSkyMats = [];
    this.playerMeshes.clear();
    this.localPlayerMesh = null;
    this.localNameplate = null;
    this.localPlayerName = '';
    this.localPlayerRole = null;
    this.chairMouseDragging = false;
    this.entitySilhouette = null;
    this.lastEntityOccluded = true;
    for (const s of this.vfxPool) {
      s.active = false;
      s.group.visible = false;
    }
    for (const d of this.debrisPool) {
      d.active = false;
      d.mesh.visible = false;
    }
    for (const dec of this.splatterPool) {
      dec.visible = false;
    }
    this.splatterCursor = 0;
    this.localWasSwimming = false;
    this.localSwimSplashTimer = 0;
    this.entityWasSwimming = false;
    this.entitySwimSplashTimer = 0;
    this.remoteSwimState.clear();
    this.prevPalletStates.clear();
    this.prevTrapStates.clear();
    this.blindCharge = 0;
    this.blindCooldown = 0;
    this.skillCastTimers.clear();
    this.hitShakeTimer = 0;
    this.ceilingLights = [];
    this.glbMixers = [];
    for (const pl of this.pooledRoomLights) {
      pl.intensity = 0;
    }
    this.creatureMesh = null;
    this.menuLampGroup = null;
    this.menuDollsGroup = null;
  }

  private handleResize = (): void => {
    if (!this.container) return;
    const w = this.container.clientWidth;
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private handlePointerLockChange = (): void => {
    this.isPointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.callbacks.onPointerLockChange(this.isPointerLocked);
  };

  private handleCanvasMouseDown = (e: MouseEvent): void => {
    if (this.menuMode || this.isMobileGpu) return;
    const local = this.roomState?.players.find((p) => p.id === this.localId);
    // While tied in a Blood Chair on PC, allow easy click-and-drag orbiting around the chair even without pointer lock!
    if (local?.status === 'chaired' && !this.isPointerLocked) {
      this.chairMouseDragging = true;
      this.chairMouseLastX = e.clientX;
      this.chairMouseLastY = e.clientY;
      return;
    }
    // Clicking the 3D viewport during active desktop play immediately locks mouse (no forced Pause popup!)
    if (this.roomState?.phase === 'playing' && (this.roomState.startCountdown ?? 0) <= 0 && !this.isPointerLocked) {
      this.requestPointerLock();
    }
  };

  private handleWindowMouseUp = (): void => {
    this.chairMouseDragging = false;
  };

  private handleMouseMove = (e: MouseEvent): void => {
    if (this.menuMode) return;
    if (!this.isPointerLocked) {
      if (this.chairMouseDragging) {
        const dx = e.clientX - this.chairMouseLastX;
        const dy = e.clientY - this.chairMouseLastY;
        this.chairMouseLastX = e.clientX;
        this.chairMouseLastY = e.clientY;
        this.targetYaw -= dx * 0.006;
        this.targetPitch = Math.max(-0.55, Math.min(0.72, this.targetPitch - dy * 0.005));
      }
      return;
    }
    const altFreeLook = this.freeLookActive || this.keysPressed.has('AltLeft') || this.keysPressed.has('AltRight');
    if (altFreeLook) {
      this.freeLookYawOffset -= e.movementX * 0.0026;
      this.freeLookPitchOffset = Math.max(-0.95, Math.min(0.95, this.freeLookPitchOffset - e.movementY * 0.0022));
      return;
    }
    this.yaw -= e.movementX * 0.0022;
    this.pitch = Math.max(-1.32, Math.min(1.32, this.pitch - e.movementY * 0.0022));
    this.targetYaw = this.yaw;
    this.targetPitch = this.pitch;
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.menuMode) return;
    const code = e.code;
    if (
      e.ctrlKey ||
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'KeyC' ||
      code === 'ControlLeft' ||
      code === 'ControlRight' ||
      code === 'AltLeft' ||
      code === 'AltRight'
    ) {
      e.preventDefault();
    }
    this.keysPressed.add(code);
    if (e.repeat) return;
    if (code === 'KeyE') {
      this.holdingInteract = true;
      this.callbacks.onInteract();
    } else if (code === 'KeyQ') {
      this.callbacks.onUseSkill();
    } else if (code === 'KeyV') {
      this.callbacks.onToggleMic?.();
    } else if (code === 'KeyM') {
      e.preventDefault();
      this.callbacks.onToggleMinimap?.();
    } else if (code === 'KeyF' || code === 'Digit1') {
      this.toggleFlashlight();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysPressed.delete(e.code);
    if (e.code === 'KeyE' && this.holdingInteract) {
      this.holdingInteract = false;
      this.callbacks.onStopInteract?.();
    }
  };

  private handleWindowBlur = (): void => {
    this.keysPressed.clear();
    if (this.holdingInteract) {
      this.holdingInteract = false;
      this.callbacks.onStopInteract?.();
    }
  };

  private loop = (): void => {
    this.animFrameId = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;

    // Lightweight 2Hz FPS telemetry (zero allocation, only notifies HUD when integer FPS changes!)
    this.fpsFrames++;
    const fpsElapsed = now - this.fpsLastSampleMs;
    if (fpsElapsed >= 500) {
      const fps = Math.max(1, Math.min(240, Math.round((this.fpsFrames * 1000) / fpsElapsed)));
      this.fpsFrames = 0;
      this.fpsLastSampleMs = now;
      if (fps !== this.lastEmittedFps) {
        this.lastEmittedFps = fps;
        this.callbacks.onFpsChange?.(fps);
      }
    }

    this.updateEffects(now / 1000, dt, now);

    if (!this.menuMode && this.map && this.roomState) {
      this.updateGameplay(dt, now);
    }

    this.renderer.render(this.scene, this.camera);
  };

  private updateEffects(t: number, dt: number, nowMs: number): void {
    // Drive GPU procedural GLSL shaders (rippling Entity mourning gown + living horror facial micro-quiver!)
    horrorShaderUniforms.uTime.value = t;
    const isChasing =
      this.roomState?.creature.behavior === 'chase' ||
      this.jumpscareTimer > 0 ||
      this.timeoutJumpscareTimer > 0;
    const chaseTarget = isChasing ? 1 : 0;
    horrorShaderUniforms.uChase.value +=
      (chaseTarget - horrorShaderUniforms.uChase.value) * Math.min(1, dt * 4);
    this.updateWaterReflectionUniforms(nowMs);
    this.updateElectricShockBolts(dt, t);

    // Menu subtle camera sway over the dark investigation room
    if (this.menuMode) {
      this.camera.position.x = -0.35 + Math.sin(t * 0.28) * 0.16;
      this.camera.position.y = 1.62 + Math.cos(t * 0.42) * 0.04;
      this.camera.lookAt(0.55, 1.65, -3.9);
      if (this.menuLampGroup) {
        this.menuLampGroup.rotation.z = Math.sin(t * 0.85) * 0.025;
      }
      if (this.menuDollsGroup) {
        this.menuDollsGroup.rotation.z = Math.sin(t * 1.15 + 1.2) * 0.04;
      }
    }

    // Floating dust particles
    if (this.particles) {
      this.particles.rotation.y += dt * 0.015;
    }

    // Holy light burst decay (skip if jumpscare is actively driving the shared camera light)
    if (this.holyLightFlash && this.jumpscareTimer <= 0 && this.timeoutJumpscareTimer <= 0 && this.holyFlashIntensity > 0.01) {
      this.holyFlashIntensity = Math.max(0, this.holyFlashIntensity - dt * 5.5);
      this.holyLightFlash.intensity = this.holyFlashIntensity;
    }

    // Update any custom GLB skeletal animation mixers
    for (const handle of this.glbMixers) {
      handle.mixer.update(dt);
    }

    // Dynamic pooled room lights: update nearest active ceiling bulbs at ~4Hz (eliminates 60x/sec array allocation & sort!)
    const outage = this.roomState?.powerOutage ?? false;
    if (nowMs - this.lastLightSortMs > 220) {
      this.lastLightSortMs = nowMs;
      const activeNear: { cl: HorrorScene['ceilingLights'][number]; d2: number; flick: number }[] = [];
      for (const cl of this.ceilingLights) {
        if (cl.broken || outage) {
          (cl.mesh.material as THREE.MeshBasicMaterial).color.setHex(0x111114);
          if (cl.cone) cl.cone.visible = false;
        } else {
          const entDx = this.roomState ? cl.x - this.roomState.creature.x : 99;
          const entDz = this.roomState ? cl.z - this.roomState.creature.z : 99;
          const entNearLamp = entDx * entDx + entDz * entDz < 64;
          const stutter = Math.sin(t * 21 + cl.x * 1.7) * Math.sin(t * 8.9 + cl.z);
          const flick =
            (cl.flickering || entNearLamp) && stutter > (entNearLamp ? 0.35 : 0.65)
              ? 0.28
              : entNearLamp
              ? 1.95
              : 1.75;
          (cl.mesh.material as THREE.MeshBasicMaterial).color.setHex(flick < 0.5 ? 0x3f3f46 : cl.color);
          if (cl.cone) cl.cone.visible = flick >= 0.5;
          const dx = cl.x - this.pos.x;
          const dz = cl.z - this.pos.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < 900) activeNear.push({ cl, d2, flick });
        }
      }
      activeNear.sort((a, b) => a.d2 - b.d2);
      const localChaired = this.roomState?.players.find((p) => p.id === this.localId)?.status === 'chaired';
      const ent = this.roomState?.creature;
      const entVisibleForm = Boolean(ent && (!ent.mimicMode || ent.mimicMode === 'none'));
      const entDist =
        ent && this.creatureMesh
          ? Math.hypot(this.creatureMesh.position.x - this.pos.x, this.creatureMesh.position.z - this.pos.z)
          : 99;
      const useEntityLight = entVisibleForm && entDist < 17 && this.pooledRoomLights.length >= 2 && this.creatureMesh;

      for (let i = 0; i < this.pooledRoomLights.length; i++) {
        if (i === 0 && localChaired) continue; // Reserved for overhead Blood Chair spotlight when local player is tied!
        const pl = this.pooledRoomLights[i];
        // Reserve last pooled dynamic light for eerie crimson Entity stalking glow (reflects off wet puddles & walls!)
        if (useEntityLight && i === this.pooledRoomLights.length - 1 && this.creatureMesh) {
          const eyaw = this.creatureMesh.rotation.y;
          pl.position.set(
            this.creatureMesh.position.x + Math.sin(eyaw) * 0.72,
            2.15,
            this.creatureMesh.position.z + Math.cos(eyaw) * 0.72
          );
          const chasePulse = ent!.behavior === 'chase' ? 1.55 + Math.sin(t * 11) * 0.35 : 0.85 + Math.sin(t * 3.8) * 0.15;
          pl.color.setHex(ent!.behavior === 'chase' ? 0xdc1e2e : 0x991b24);
          pl.distance = ent!.behavior === 'chase' ? 11.5 : 8.5;
          pl.intensity = chasePulse * Math.max(0.25, 1 - entDist / 19);
          continue;
        }
        pl.distance = 19;
        const chosen = activeNear[i];
        if (chosen) {
          pl.position.set(chosen.cl.x, 3.1, chosen.cl.z);
          pl.color.setHex(chosen.cl.color);
          pl.intensity = chosen.flick;
        } else {
          pl.intensity = 0;
        }
      }
    }

    // Animate lightning sky flash outside windows (rain visuals removed for cleaner look & mobile FPS)
    if (this.lightningTimer > 0) {
      this.lightningTimer = Math.max(0, this.lightningTimer - dt);
      const flash = Math.sin(this.lightningTimer * 36) > 0 ? 0x9ec5f0 : 0x263b57;
      for (const sm of this.windowSkyMats) sm.color.setHex(flash);
    } else if (this.windowSkyMats.length > 0) {
      for (const sm of this.windowSkyMats) sm.color.setHex(0x0b1320);
    }

    // Rotate industrial ceiling fans slowly + animate Amusement Park Ferris Wheel, Carousel & Coaster!
    for (const fan of this.ceilingFans) {
      const blades = fan.userData.blades as THREE.Group | undefined;
      if (blades) blades.rotation.y += dt * (outage ? 0.15 : 1.45);
    }
    if (this.parkAnims) {
      this.parkAnims.ferrisWheel.rotation.z += dt * 0.14;
      this.parkAnims.carouselRoof.rotation.y += dt * 0.42;
      const curve = this.parkAnims.coasterCart.userData.curve as THREE.CatmullRomCurve3 | undefined;
      if (curve) {
        const u = (t * 0.045) % 1;
        curve.getPointAt(u, this.tmpVec);
        this.parkAnims.coasterCart.position.copy(this.tmpVec);
        const tangent = curve.getTangentAt(u);
        this.parkAnims.coasterCart.lookAt(
          this.tmpVec.x + tangent.x,
          this.tmpVec.y + tangent.y,
          this.tmpVec.z + tangent.z
        );
      }
    }

    // Animate realistic articulated critters (skip distant critters >18m for silky 60 FPS on mobile!)
    for (const cr of this.critters) {
      const dxC = cr.cx - this.pos.x;
      const dzC = cr.cz - this.pos.z;
      if (dxC * dxC + dzC * dzC > 324) continue;
      const ang = t * cr.speed + cr.phase;
      if (cr.kind === 'worm' && cr.segments) {
        // Peristaltic slithering & segment wave
        cr.segments.forEach((seg, idx) => {
          const wave = Math.sin(ang * 3.5 - idx * 0.85);
          seg.position.x = wave * 0.014;
          const bulge = 1 + Math.sin(ang * 3.5 - idx * 0.7) * 0.18;
          seg.scale.set(0.95 * bulge, 0.82 * bulge, 1.55 / bulge);
        });
        cr.mesh.position.x = cr.cx + Math.sin(ang * 0.25) * 0.22;
        cr.mesh.position.z = cr.cz + Math.cos(ang * 0.25) * 0.22;
      } else {
        const radius = cr.kind === 'spider' ? 0.75 : 0.95;
        const nx = cr.cx + Math.cos(ang * 0.6) * radius;
        const nz = cr.cz + Math.sin(ang * 0.85) * radius;
        cr.mesh.rotation.y = Math.atan2(nx - cr.mesh.position.x, nz - cr.mesh.position.z);
        cr.mesh.position.x = nx;
        cr.mesh.position.z = nz;

        // Articulated leg scuttling
        if (cr.legs) {
          cr.legs.forEach((leg, idx) => {
            leg.rotation.x = Math.sin(t * 22 + idx * 1.4 + cr.phase) * 0.26;
          });
        }
        // Twitching cockroach antennae
        if (cr.antennae) {
          cr.antennae.forEach((ant, idx) => {
            ant.rotation.y = Math.sin(t * 14 + idx * 2.1 + cr.phase) * 0.28;
          });
        }
      }
    }
  }

  private updateGameplay(dt: number, nowMs: number): void {
    if (!this.map || !this.roomState) return;

    // Pre-scan active channeling flags ONCE per frame (eliminates ~40 per-frame closure scans across doors/shrines/gates!)
    let anyDoorTyping = false;
    let anyShrineTyping = false;
    let anyGateTyping = false;
    for (const pl of this.roomState.players) {
      if (pl.status !== 'alive' || !pl.actionLabel) continue;
      if (pl.actionLabel === 'Opening Door' || pl.actionLabel === 'Closing Door') anyDoorTyping = true;
      else if (pl.actionLabel === 'Cleansing Shrine') anyShrineTyping = true;
      else if (pl.actionLabel.startsWith('Unlocking')) anyGateTyping = true;
    }

    // Animate hinged doors & lever handles smoothly
    const tKey = Math.floor(nowMs / 105);
    for (const d of this.roomState.doors) {
      const entry = this.doorMeshes.get(d.id);
      if (!entry) continue;
      const target = d.isOpen ? 1 : 0;
      const prev = entry.anim;
      if (Math.abs(target - prev) > 0.001) {
        entry.anim += (target - entry.anim) * Math.min(1, dt * 8.5);
        entry.pivot.rotation.y = entry.anim * (Math.PI * 0.48);
        entry.handle.rotation.z = Math.abs(target - prev) > 0.03 ? -0.45 : 0;
      } else if (entry.handle.rotation.z !== 0) {
        entry.handle.rotation.z = 0;
      }

      // Animate Door Numpad LEDs & glowing key-presses ONLY when someone is actually typing or door state changed!
      let beingTyped = false;
      if (anyDoorTyping) {
        const dc = gridToWorld(d.gx, d.gz);
        for (const pl of this.roomState.players) {
          if (
            pl.status === 'alive' &&
            (pl.actionLabel === 'Opening Door' || pl.actionLabel === 'Closing Door') &&
            Math.hypot(pl.x - dc.x, pl.z - dc.z) < 3.2
          ) {
            beingTyped = true;
            break;
          }
        }
      }
      for (const pad of entry.numpads) {
        if (beingTyped) {
          pad.screenMat.color.setHex(0x38bdf8);
          pad.ledMat.color.setHex(tKey % 2 === 0 ? 0xfbbf24 : 0x38bdf8);
          const idx = (tKey * 7 + d.gx * 3 + d.gz) % 12;
          const col = idx % 3;
          const row = Math.floor(idx / 3);
          pad.activeKey.visible = true;
          pad.activeKey.position.set((col - 1) * 0.054, 0.044 - row * 0.051, 0.034);
        } else if (d.isOpen) {
          pad.screenMat.color.setHex(0x34d399);
          pad.ledMat.color.setHex(0x34d399);
          if (pad.activeKey.visible) pad.activeKey.visible = false;
        } else {
          pad.screenMat.color.setHex(0x991b1b);
          pad.ledMat.color.setHex(0xef4444);
          if (pad.activeKey.visible) pad.activeKey.visible = false;
        }
      }
    }

    // Animate hinged locker & cabinet doors
    for (const spot of this.roomState.hidingSpots) {
      const entry = this.hidingSpotMeshes.get(spot.id);
      if (!entry) continue;
      const target = spot.isOpen ? 1 : 0;
      entry.anim += (target - entry.anim) * Math.min(1, dt * 10);
      if (entry.doorL) {
        entry.doorL.rotation.y = -entry.anim * (Math.PI * 0.58);
      }
      if (entry.doorR) {
        entry.doorR.rotation.y = entry.anim * (Math.PI * 0.58);
      }
    }

    // Animate Cursed Shrines (crimson -> amber -> emerald glow, faster spin & live numpad key flashes while decoding!)
    const tSec = nowMs / 1000;
    const tShrineKey = Math.floor(nowMs / 95);
    for (const sh of this.roomState.shrines) {
      const sm = this.shrineMeshes.get(sh.id);
      if (!sm) continue;
      let beingDecoded = false;
      if (anyShrineTyping && !sh.completed) {
        for (const pl of this.roomState.players) {
          if (pl.status === 'alive' && pl.actionLabel === 'Cleansing Shrine' && Math.hypot(pl.x - sh.x, pl.z - sh.z) < 3.9) {
            beingDecoded = true;
            break;
          }
        }
      }
      const spin = sh.completed ? 0.9 : beingDecoded ? 5.6 : sh.progress > 0 ? 2.4 + (sh.progress / 100) * 2.4 : 1.5;
      sm.crystal.rotation.y += dt * spin;
      sm.crystal.rotation.x = Math.sin(tSec * (beingDecoded ? 5.2 : 1.8) + sh.x) * 0.22;
      sm.crystal.position.y = 2.02 + Math.sin(tSec * (beingDecoded ? 6.2 : 2.8) + sh.x) * (beingDecoded ? 0.12 : 0.08);
      const pulseScale = beingDecoded
        ? 1.06 + Math.sin(tSec * 12 + sh.x) * 0.09
        : 1 + Math.sin(tSec * 3.2 + sh.x) * 0.03;
      sm.crystal.scale.setScalar(pulseScale);
      sm.ring.rotation.z += dt * spin * 1.35;
      if (sm.outerRing) {
        sm.outerRing.rotation.y -= dt * spin * 0.85;
        sm.outerRing.rotation.x = Math.PI / 3 + Math.sin(tSec * (beingDecoded ? 4.5 : 1.6) + sh.z) * 0.28;
      }
      if (sh.completed) {
        sm.mat.color.setHex(0x34d399);
        sm.mat.emissive.setHex(0x10b981);
        sm.mat.emissiveIntensity = 1.15;
      } else if (sh.progress >= 45) {
        sm.mat.color.setHex(0xfbbf24);
        sm.mat.emissive.setHex(0xd97706);
        sm.mat.emissiveIntensity = beingDecoded ? 1.25 : 0.95;
      } else {
        sm.mat.color.setHex(0xf43f5e);
        sm.mat.emissive.setHex(0xe11d48);
        sm.mat.emissiveIntensity = beingDecoded ? 1.25 : 0.95;
      }

      for (const pad of sm.numpads) {
        if (sh.completed) {
          pad.screenMat.color.setHex(0x34d399);
          pad.ledMat.color.setHex(0x34d399);
          pad.activeKey.visible = false;
        } else if (beingDecoded) {
          pad.screenMat.color.setHex(0x38bdf8);
          pad.ledMat.color.setHex(tShrineKey % 2 === 0 ? 0xfbbf24 : 0x38bdf8);
          const idx = (tShrineKey * 5 + Math.round(sh.x + sh.z)) % 12;
          const safeIdx = ((idx % 12) + 12) % 12;
          const col = safeIdx % 3;
          const row = Math.floor(safeIdx / 3);
          pad.activeKey.visible = true;
          pad.activeKey.position.set((col - 1) * 0.054, 0.044 - row * 0.051, 0.034);
        } else if (sh.progress > 0) {
          pad.screenMat.color.setHex(0xd97706);
          pad.ledMat.color.setHex(0xfbbf24);
          pad.activeKey.visible = false;
        } else {
          pad.screenMat.color.setHex(0x991b1b);
          pad.ledMat.color.setHex(0xf43f5e);
          pad.activeKey.visible = false;
        }
      }
    }

    // Animate Exit Gate Sliding Iron Doors & Live Numpad Key Flashes!
    for (const gate of this.roomState.exitGates) {
      const gm = this.exitGateMeshes.get(gate.id);
      if (!gm) continue;
      const targetOpen = gate.isOpen ? 1 : (gate.unlockProgress / 100) * 0.14;
      gm.anim += (targetOpen - gm.anim) * Math.min(1, dt * 4.5);
      const slide = gm.anim * 0.86;
      const shudder =
        !gate.isOpen && gate.unlockProgress > 0 && Math.abs(targetOpen - gm.anim) > 0.004
          ? Math.sin(tSec * 42) * 0.014
          : 0;
      gm.doorL.position.x = -0.48 - slide + shudder;
      gm.doorR.position.x = 0.48 + slide - shudder;

      let beingUnlocked = false;
      if (anyGateTyping && !gate.isOpen) {
        for (const pl of this.roomState.players) {
          if (pl.status === 'alive' && pl.actionLabel?.startsWith('Unlocking') && Math.hypot(pl.x - gate.x, pl.z - gate.z) < 4.2) {
            beingUnlocked = true;
            break;
          }
        }
      }
      if (gate.isOpen) {
        gm.numpad.screenMat.color.setHex(0x34d399);
        gm.numpad.ledMat.color.setHex(0x34d399);
        gm.numpad.activeKey.visible = false;
      } else if (beingUnlocked) {
        gm.numpad.screenMat.color.setHex(0x38bdf8);
        gm.numpad.ledMat.color.setHex(tShrineKey % 2 === 0 ? 0xfbbf24 : 0x38bdf8);
        const idx = ((tShrineKey * 7 + Math.round(gate.x)) % 12 + 12) % 12;
        gm.numpad.activeKey.visible = true;
        gm.numpad.activeKey.position.set(((idx % 3) - 1) * 0.054, 0.044 - Math.floor(idx / 3) * 0.051, 0.034);
      } else if (this.roomState.gatesPowered) {
        gm.numpad.screenMat.color.setHex(0xf59e0b);
        gm.numpad.ledMat.color.setHex(Math.sin(tSec * 5) > 0 ? 0xfbbf24 : 0x78350f);
        gm.numpad.activeKey.visible = false;
      } else {
        gm.numpad.screenMat.color.setHex(0x991b1b);
        gm.numpad.ledMat.color.setHex(0xef4444);
        gm.numpad.activeKey.visible = false;
      }
    }

    // Animate Wooden Pallets (upright -> bouncy slam flat -> shake while Entity chops -> explosive splinter fracture!)
    const entityBreaking = this.roomState.creature.behavior === 'break_pallet';
    for (const pl of this.roomState.pallets) {
      const pm = this.palletMeshes.get(pl.id);
      if (!pm) continue;
      const prevState = this.prevPalletStates.get(pl.id);
      if (prevState && prevState !== 'broken' && pl.state === 'broken') {
        this.spawnFractureBurst('wood_shatter', pl.x, 0.55, pl.z);
      }
      this.prevPalletStates.set(pl.id, pl.state);

      if (pl.state === 'broken') {
        pm.group.visible = false;
      } else {
        pm.group.visible = true;
        const target = pl.state === 'dropped' ? 1 : 0;
        const prevAnim = pm.anim;
        pm.anim += (target - pm.anim) * Math.min(1, dt * 15);
        // Subtle wood bounce right as the pallet hits the floor
        const impactBounce =
          pl.state === 'dropped' && pm.anim > 0.78 && pm.anim < 0.99 && Math.abs(pm.anim - prevAnim) > 0.0005
            ? Math.sin((pm.anim - 0.78) * Math.PI * 10) * 0.045
            : 0;
        // Violent wood tremor when the Entity is chopping through this dropped pallet!
        const chopShake =
          entityBreaking &&
          pl.state === 'dropped' &&
          Math.hypot(pl.x - this.roomState.creature.x, pl.z - this.roomState.creature.z) < 2.6
            ? Math.sin(tSec * 48) * 0.055
            : 0;
        pm.pivot.rotation.z = -0.18 - pm.anim * (Math.PI * 0.44) + impactBounce + chopShake;
      }
    }

    // Show Tied Hemp Ropes on occupied Blood Chairs (cinch tight during catch + subtle strain during struggle!)
    for (const ch of this.roomState.chairs) {
      const cm = this.chairMeshes.get(ch.id);
      if (!cm) continue;
      cm.ropes.visible = ch.occupantId !== null;
      if (ch.occupantId === this.localId && this.jumpscareTimer > 0 && this.jumpscareTimer < 1.4) {
        const tiePct = 1 - this.jumpscareTimer / 1.4;
        const cinch = 1.42 - tiePct * 0.42;
        cm.ropes.scale.set(cinch, 1, cinch);
      } else if (ch.occupantId !== null) {
        const strain = 1 + Math.pow(Math.max(0, Math.sin(tSec * 0.9)), 3) * Math.sin(tSec * 14) * 0.045;
        cm.ropes.scale.set(strain, 1, strain);
      } else {
        cm.ropes.scale.set(1, 1, 1);
      }
    }

    // Animate triggered floor traps (smooth spring-snap jaw closure + spark/blood fracture burst!)
    for (const tr of this.roomState.traps) {
      const entry = this.trapMeshes.get(tr.id);
      if (!entry) continue;
      const prevTrig = this.prevTrapStates.get(tr.id);
      if (prevTrig === false && tr.triggered) {
        this.spawnFractureBurst('spark_burst', tr.x, 0.25, tr.z);
        this.spawnBloodSplatter(tr.x, tr.z);
      }
      this.prevTrapStates.set(tr.id, tr.triggered);
      const targetSnap = tr.triggered ? 1 : 0;
      entry.anim += (targetSnap - entry.anim) * Math.min(1, dt * 22);
      entry.jawL.position.z = -0.18 + entry.anim * 0.14;
      entry.jawR.position.z = 0.18 - entry.anim * 0.14;
    }

    // Update skill cast pose timers (direct Map iteration -> zero Array.from allocation!)
    if (this.skillCastTimers.size > 0) {
      for (const [pid, left] of this.skillCastTimers) {
        const next = left - dt;
        if (next <= 0) this.skillCastTimers.delete(pid);
        else this.skillCastTimers.set(pid, next);
      }
    }

    // Smooth touch-camera interpolation for buttery mobile panning
    const camSmooth = Math.min(1, 1 - Math.exp(-18 * dt));
    this.yaw += (this.targetYaw - this.yaw) * camSmooth;
    this.pitch += (this.targetPitch - this.pitch) * camSmooth;

    // Animate Mystery Supply Chests (pry tremor while opening + warm golden interior glow!) & Secret Escape Hatch
    for (const ch of this.roomState.chests ?? []) {
      const entry = this.chestMeshes.get(ch.id);
      if (!entry) continue;
      const target = ch.opened ? 1 : ch.openProgress > 0 ? (ch.openProgress / 100) * 0.48 : 0;
      entry.anim += (target - entry.anim) * Math.min(1, dt * 8);
      const pryShake = !ch.opened && ch.openProgress > 0 ? Math.sin(tSec * 32) * 0.035 : 0;
      entry.lid.rotation.x = -entry.anim * (Math.PI * 0.58) + pryShake;
      entry.glowMat.opacity = ch.opened ? 0.28 + Math.sin(tSec * 3.5) * 0.1 : ch.openProgress > 0 ? 0.18 : 0;
    }
    if (this.hatchMesh && this.roomState.hatch) {
      this.hatchMesh.group.visible = this.roomState.hatch.revealed;
      if (this.roomState.hatch.isOpen) {
        const pulse = 0.7 + Math.sin(tSec * 5) * 0.3;
        this.hatchMesh.glowMat.color.setRGB(0.06 * pulse, 0.85 * pulse, 0.5 * pulse);
      } else {
        this.hatchMesh.glowMat.color.setHex(0x27272a);
      }
    }

    // Update zero-allocation pooled Skill VFX (direct transform math, ZERO traverse/alloc!)
    for (const fx of this.vfxPool) {
      if (!fx.active) continue;
      fx.age += dt;
      const pct = Math.min(1, fx.age / fx.maxAge);
      const fade = Math.max(0, 1 - pct);

      const s = 1 + pct * fx.maxScale;
      fx.ring.scale.set(s, s, 1);
      const hs = 1 + pct * (fx.kind === 'stun' ? 4.2 : 2.0);
      fx.halo.scale.set(hs, hs, 1);
      fx.halo.rotation.z += dt * (fx.kind === 'speed' ? 8.0 : 4.2);
      fx.halo.position.y = 0.45 + pct * 1.35;

      const count = fx.motes.length;
      for (let m = 0; m < count; m++) {
        const mote = fx.motes[m];
        const a = (m / count) * Math.PI * 2 + pct * (fx.kind === 'speed' ? 6.5 : 3.2);
        const r = 0.75 + pct * (fx.kind === 'stun' ? 3.8 : 1.6);
        mote.position.set(Math.cos(a) * r, 0.35 + pct * 1.85 + (m % 2) * 0.25, Math.sin(a) * r);
        mote.rotation.y += dt * 5;
      }
      fx.mat.opacity = fade * 0.85;

      if (fx.age >= fx.maxAge) {
        fx.active = false;
        fx.group.visible = false;
      }
    }

    // Update 3D Rigid-Body Fracture Physics Pool (gravity, floor bounce, spin damping & fade!)
    for (const d of this.debrisPool) {
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.maxAge) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      d.vy -= 14.5 * dt;
      d.mesh.position.x += d.vx * dt;
      d.mesh.position.y += d.vy * dt;
      d.mesh.position.z += d.vz * dt;
      d.mesh.rotation.x += d.rx * dt;
      d.mesh.rotation.y += d.ry * dt;
      d.mesh.rotation.z += d.rz * dt;

      const floorY = d.kind === 'water' ? 0.24 : d.kind === 'wood' ? 0.025 : 0.032;
      if (d.mesh.position.y < floorY) {
        d.mesh.position.y = floorY;
        if (d.kind === 'water') {
          // Splash droplet merges back into the flowing river surface cleanly
          d.vy = -d.vy * d.bounce;
          d.vx *= 0.45;
          d.vz *= 0.45;
          if (Math.abs(d.vy) < 0.35) {
            d.age = Math.max(d.age, d.maxAge * 0.84);
          }
        } else if (Math.abs(d.vy) > 0.65) {
          d.vy = -d.vy * d.bounce;
          d.vx *= 0.65;
          d.vz *= 0.65;
          d.rx *= 0.55;
          d.ry *= 0.55;
          d.rz *= 0.55;
        } else {
          d.vy = 0;
          d.vx *= 0.8;
          d.vz *= 0.8;
          d.rx *= 0.7;
          d.ry *= 0.7;
          d.rz *= 0.7;
        }
      }

      const lifePct = d.age / d.maxAge;
      const shrink = lifePct > 0.68 ? Math.max(0.01, 1 - (lifePct - 0.68) / 0.32) : 1;
      d.mesh.scale.set(d.baseScaleX * shrink, d.baseScaleY * shrink, d.baseScaleZ * shrink);
    }

    // Animate creature (including Mimic disguise forms, RED spotted silhouette & scary reveal!)
    if (this.creatureMesh) {
      const c = this.roomState.creature;
      const mode = this.jumpscareTimer > 0 ? 'none' : c.mimicMode || 'none';

      // Show Entity RED through-wall silhouette ONLY when far/occluded during the 3s bonk reveal!
      // NEVER show it when the Entity is near, in clear line-of-sight up close, or when the player is caught/in jumpscare.
      if (this.entitySilhouette) {
        const localPlayer = this.roomState.players.find((p) => p.id === this.localId);
        const distToLocal = Math.hypot(c.x - this.pos.x, c.z - this.pos.z);
        const distToCam = Math.hypot(c.x - this.camera.position.x, c.z - this.camera.position.z);
        const distToEntity = Math.min(distToLocal, distToCam);

        if (nowMs - this.lastLosCheckMs > 100 && this.map) {
          const refX = localPlayer?.status === 'eliminated' ? this.camera.position.x : this.pos.x;
          const refZ = localPlayer?.status === 'eliminated' ? this.camera.position.z : this.pos.z;
          this.lastEntityOccluded = !hasLineOfSight(
            this.map,
            refX,
            refZ,
            c.x,
            c.z,
            this.roomState.doors
          );
        }

        const isLocalCaught =
          this.jumpscareTimer > 0 ||
          this.timeoutJumpscareTimer > 0 ||
          this.roomState.phase === 'ended' ||
          localPlayer?.status === 'chaired' ||
          localPlayer?.status === 'downed';

        const isNearOrDirectlyVisible =
          distToEntity < 14.0 || (!this.lastEntityOccluded && distToEntity < 24.0);

        const showBonkReveal =
          mode === 'none' &&
          c.revealTimer > 0 &&
          !isLocalCaught &&
          !isNearOrDirectlyVisible;

        this.entitySilhouette.visible = showBonkReveal;
        if (showBonkReveal) {
          const smat = this.entitySilhouette.userData.mat as THREE.MeshBasicMaterial | undefined;
          if (smat) {
            smat.blending = THREE.NormalBlending;
            smat.opacity = 0.72 + Math.sin(tSec * 8.5) * 0.14;
          }
        }
      }

      // Detect terrifying reveal from mimic -> true monster
      if (this.prevMimicMode !== 'none' && mode === 'none') {
        this.mimicBurstTimer = 0.75;
      }
      this.prevMimicMode = mode;

      const parts = this.creatureMesh.userData.parts as {
        trueForm?: THREE.Object3D;
        humanMimic?: THREE.Object3D;
        catMimic?: THREE.Object3D;
        dogMimic?: THREE.Object3D;
        armL?: THREE.Object3D;
        armR?: THREE.Object3D;
        legL?: THREE.Object3D;
        shinL?: THREE.Object3D;
        legR?: THREE.Object3D;
        shinR?: THREE.Object3D;
        head?: THREE.Object3D;
        jaw?: THREE.Object3D;
        eyeL?: THREE.Object3D;
        eyeR?: THREE.Object3D;
        haloL?: THREE.Object3D;
        haloR?: THREE.Object3D;
      };
      const trueForm = parts?.trueForm;
      const humanMimic = parts?.humanMimic;
      const catMimic = parts?.catMimic;
      const dogMimic = parts?.dogMimic;
      if (trueForm) trueForm.visible = mode === 'none';
      if (humanMimic) humanMimic.visible = mode === 'human';
      if (catMimic) catMimic.visible = mode === 'cat';
      if (dogMimic) dogMimic.visible = mode === 'dog';

      if (this.mimicBurstTimer > 0) {
        this.mimicBurstTimer = Math.max(0, this.mimicBurstTimer - dt);
        const pop = 1 + Math.sin((this.mimicBurstTimer / 0.75) * Math.PI) * 0.22;
        this.creatureMesh.scale.set(pop, pop, pop);
        if (this.jumpscareLight && this.jumpscareTimer <= 0) {
          this.jumpscareLight.color.setHex(0xdc2626);
          this.jumpscareLight.intensity = (this.mimicBurstTimer / 0.75) * 4.5;
        }
      } else {
        this.creatureMesh.scale.set(1, 1, 1);
      }

      // ---- Smooth, ping-adaptive velocity-predicted Entity locomotion ----
      const cud = this.creatureMesh.userData as Record<string, number>;
      const prevCx = this.creatureMesh.position.x;
      const prevCy = this.creatureMesh.position.y;
      const prevCz = this.creatureMesh.position.z;
      const maxLead = Math.max(0.09, Math.min(0.22, 0.07 + this.netPingMs / 950));
      const cLeadSec = Math.min(maxLead, Math.max(0, (nowMs - this.creatureNet.lastSyncMs) / 1000));
      let predCx = c.x + this.creatureNet.velX * cLeadSec;
      let predCz = c.z + this.creatureNet.velZ * cLeadSec;
      if (this.map && !isWalkable(this.map, predCx, predCz, 0.25, this.roomState.doors)) {
        predCx = c.x;
        predCz = c.z;
      }
      const cErr = Math.hypot(predCx - prevCx, predCz - prevCz);
      if (cErr > 6.5) {
        this.creatureMesh.position.x = c.x;
        this.creatureMesh.position.z = c.z;
      } else {
        const cLambda = Math.max(9.5, Math.min(17, 16.5 - this.netPingMs / 35));
        this.tmpVec.set(predCx, prevCy, predCz);
        this.creatureMesh.position.lerp(this.tmpVec, Math.min(1, 1 - Math.exp(-cLambda * dt)));
      }
      const cMoved = Math.hypot(this.creatureMesh.position.x - prevCx, this.creatureMesh.position.z - prevCz);
      const cSpeedRaw = dt > 0 ? cMoved / dt : 0;
      cud.smoothSpeed = (cud.smoothSpeed ?? 0) + (cSpeedRaw - (cud.smoothSpeed ?? 0)) * Math.min(1, dt * 6);
      const cSpeed = cud.smoothSpeed;
      let yawDiff = c.yaw - this.creatureMesh.rotation.y;
      yawDiff = Math.atan2(Math.sin(yawDiff), Math.cos(yawDiff));
      this.creatureMesh.rotation.y += yawDiff * Math.min(1, 1 - Math.exp(-9 * dt));
      // Gait phase advances with actual distance travelled -> feet plant believably
      cud.gait = (cud.gait ?? 0) + cMoved * (c.behavior === 'chase' ? 3.1 : 3.6);
      const swing = Math.sin(cud.gait);
      const cMoving = cSpeed > 0.25;

      // Detect Entity swimming in deep river water (smooth plunge, predatory crawl & 3D water splashes!)
      const entitySwimming = Boolean(
        this.map && mode === 'none' && isSwimmingAt(this.map, this.creatureMesh.position.x, this.creatureMesh.position.z)
      );
      if (entitySwimming && !this.entityWasSwimming) {
        this.spawnFractureBurst('water_plunge', this.creatureMesh.position.x, 0.34, this.creatureMesh.position.z);
        soundEngine.playWaterPlunge(this.creatureMesh.position.x, this.creatureMesh.position.z);
        this.entitySwimSplashTimer = 0.24;
      }
      this.entityWasSwimming = entitySwimming;

      // Silky-smooth continuous-phase Entity swimming (ZERO phase teleports when switching chase/patrol or speed!)
      const targetSwimMove = entitySwimming ? Math.min(1, Math.max(0, (cSpeed - 0.1) / 1.4)) : 0;
      cud.swimMoveBlend = (cud.swimMoveBlend ?? 0) + (targetSwimMove - (cud.swimMoveBlend ?? 0)) * Math.min(1, 1 - Math.exp(-4.5 * dt));
      const swimMove = cud.swimMoveBlend;
      const targetSwimRate = c.behavior === 'chase' ? 5.1 : 2.5 + swimMove * 1.65;
      cud.swimRate = (cud.swimRate ?? 3.0) + (targetSwimRate - (cud.swimRate ?? 3.0)) * Math.min(1, 1 - Math.exp(-4.0 * dt));
      cud.swimPhase = (cud.swimPhase ?? 0) + dt * cud.swimRate;
      const entitySwimPhase = cud.swimPhase;
      if (entitySwimming && swimMove > 0.25) {
        this.entitySwimSplashTimer -= dt;
        if (this.entitySwimSplashTimer <= 0) {
          this.entitySwimSplashTimer = c.behavior === 'chase' ? 0.36 : 0.58;
          const fwdX = Math.sin(this.creatureMesh.rotation.y) * 0.42;
          const fwdZ = Math.cos(this.creatureMesh.rotation.y) * 0.42;
          this.spawnFractureBurst(
            'water_splash',
            this.creatureMesh.position.x + fwdX,
            0.29,
            this.creatureMesh.position.z + fwdZ
          );
        }
      }

      // Lurching, uneven old-woman limp on land vs silky buoyant predatory waterline in river!
      const limpDip = cMoving ? Math.max(0, Math.sin(cud.gait)) * 0.07 : 0;
      const breathe = Math.sin(tSec * (c.behavior === 'chase' ? 5.5 : 1.6)) * 0.012;
      const landY = mode === 'none' ? Math.abs(Math.cos(cud.gait)) * (cMoving ? 0.04 : 0) - limpDip + breathe : 0;
      const targetCy = entitySwimming
        ? -0.44 + Math.sin(entitySwimPhase * 0.65) * 0.042
        : landY;
      this.creatureMesh.position.y = prevCy + (targetCy - prevCy) * Math.min(1, 1 - Math.exp(-(entitySwimming ? 5.5 : 8.5) * dt));

      const trueFormLean = trueForm;
      if (trueFormLean && mode === 'none') {
        const targetLean = entitySwimming
          ? 0.24 + swimMove * 0.26
          : c.behavior === 'chase'
          ? 0.26 + Math.min(0.12, cSpeed * 0.02)
          : c.behavior === 'retreat'
          ? -0.12
          : 0.1;
        trueFormLean.rotation.x += (targetLean - trueFormLean.rotation.x) * Math.min(1, 1 - Math.exp(-5.5 * dt));
        const targetRoll = entitySwimming
          ? Math.sin(entitySwimPhase) * (0.045 + swimMove * 0.115) + yawDiff * -0.18
          : (cMoving ? Math.sin(cud.gait) * 0.07 : Math.sin(tSec * 0.7) * 0.025) + yawDiff * -0.25;
        trueFormLean.rotation.z += (targetRoll - trueFormLean.rotation.z) * Math.min(1, 1 - Math.exp(-5.5 * dt));
      }

      // Subtle eerie twitch while in disguise
      if (mode === 'human' && humanMimic) {
        humanMimic.rotation.z = Math.sin(nowMs * 0.004) * 0.04;
      } else if (mode === 'cat' && catMimic) {
        catMimic.rotation.z = Math.sin(nowMs * 0.006) * 0.05;
      } else if (mode === 'dog' && dogMimic) {
        dogMimic.rotation.z = Math.sin(nowMs * 0.007) * 0.04;
      }

      const armL = parts?.armL;
      const armR = parts?.armR;
      const legL = parts?.legL;
      const shinL = parts?.shinL;
      const legR = parts?.legR;
      const shinR = parts?.shinR;
      const head = parts?.head;
      const jaw = parts?.jaw;
      const eyeL = parts?.eyeL;
      const eyeR = parts?.eyeR;

      // Damped joint targets -> fluid, unsettling motion instead of snapping poses
      const jd = (cur: number, target: number, lambda: number) =>
        cur + (target - cur) * Math.min(1, 1 - Math.exp(-lambda * dt));
      let tArmLX = 0;
      let tArmRX = 0;
      let tArmLZ = 0.08;
      let tArmRZ = -0.08;
      let tJaw = 0.1;
      let tHeadZ = 0;
      let tHeadX = 0.05;
      let tHeadY = 0;
      let armLambda = 9;

      // Creepy random head twitches (sharp jerk, then slow settle)
      cud.twitchT = (cud.twitchT ?? 1.5) - dt;
      if (cud.twitchT <= 0) {
        cud.twitchT = c.behavior === 'chase' ? 0.5 + Math.random() * 0.9 : 1.2 + Math.random() * 2.8;
        cud.twitchZ = (Math.random() - 0.5) * (c.behavior === 'chase' ? 0.8 : 0.55);
        cud.twitchY = (Math.random() - 0.5) * 0.6;
      }
      cud.twitchZ = (cud.twitchZ ?? 0) * Math.exp(-2.2 * dt);
      cud.twitchY = (cud.twitchY ?? 0) * Math.exp(-1.6 * dt);

      // Head slowly tracks the local survivor when close (the stare)
      const dxL = this.pos.x - this.creatureMesh.position.x;
      const dzL = this.pos.z - this.creatureMesh.position.z;
      const distL = Math.hypot(dxL, dzL);
      if (distL < 14 && distL > 0.01) {
        let rel = Math.atan2(dxL, dzL) - this.creatureMesh.rotation.y;
        rel = Math.atan2(Math.sin(rel), Math.cos(rel));
        tHeadY = Math.max(-1.1, Math.min(1.1, rel));
      }

      // Pulse glowing red eye halos + eerie sporadic blink / predatory glare squint!
      const haloL = parts?.haloL;
      const haloR = parts?.haloR;
      if (eyeL && eyeR) {
        cud.blinkT = (cud.blinkT ?? 2.8) - dt;
        if (cud.blinkT <= 0) cud.blinkT = 2.6 + Math.random() * 4.2;
        const blinking = cud.blinkT < 0.11;
        const eyeScaleY = blinking ? 0.14 : c.behavior === 'chase' ? 1.18 : 0.92;
        eyeL.scale.y = jd(eyeL.scale.y, eyeScaleY, 26);
        eyeR.scale.y = jd(eyeR.scale.y, eyeScaleY, 26);
      }
      if (haloL && haloR) {
        const eyeFlare =
          c.behavior === 'chase' || this.bonkSwingTimer > 0
            ? 1.28 + Math.sin(tSec * 14) * 0.2
            : c.behavior === 'stunned' || c.stunTimer > 0
            ? 0.55
            : 0.95 + Math.sin(tSec * 3.5) * 0.1;
        haloL.scale.setScalar(eyeFlare);
        haloR.scale.setScalar(eyeFlare);
      }

      if (this.bonkSwingTimer > 0) {
        // Anticipation wind-up -> violent overhead cleaver slam -> follow-through
        this.bonkSwingTimer = Math.max(0, this.bonkSwingTimer - dt);
        const pct = 1 - this.bonkSwingTimer / 0.6;
        const ease = (x: number) => x * x * (3 - 2 * x);
        const slamAngle = pct < 0.4 ? -2.7 * ease(pct / 0.4) : -2.7 + ease((pct - 0.4) / 0.6) * 3.3;
        tArmRX = slamAngle;
        tArmLX = -0.9;
        tArmLZ = 0.4;
        tJaw = 0.7;
        tHeadX = pct < 0.4 ? -0.25 : 0.3;
        armLambda = 40;
      } else if (c.behavior === 'stunned' || c.stunTimer > 0) {
        // Reeling in agony / blinded: both claws clutch glowing red eyes, head thrashes side-to-side!
        tArmLX = -2.25 + Math.sin(tSec * 18) * 0.14;
        tArmRX = -2.15 - Math.sin(tSec * 18) * 0.14;
        tArmLZ = -0.45;
        tArmRZ = 0.45;
        tHeadX = -0.35 + Math.sin(tSec * 15) * 0.12;
        tHeadZ = Math.sin(tSec * 24) * 0.34;
        tJaw = 0.72;
        armLambda = 16;
      } else if (entitySwimming) {
        // Silky blended predatory swimming surge (smooth continuous blend from treading scull -> gliding crawl!)
        const sw = Math.sin(entitySwimPhase);
        const swR = Math.sin(entitySwimPhase + Math.PI * 0.92);
        const treadLX = -0.82 + sw * 0.15;
        const treadLZ = 0.42 + Math.cos(entitySwimPhase) * 0.16;
        const treadRX = -0.82 - sw * 0.15;
        const treadRZ = -0.42 - Math.cos(entitySwimPhase) * 0.16;

        const glideLX = -1.24 + sw * 0.58;
        const glideLZ = 0.36 + Math.max(0, Math.cos(entitySwimPhase)) * 0.52;
        const glideRX = -1.3 + swR * 0.52;
        const glideRZ = -0.36 - Math.max(0, Math.cos(entitySwimPhase + Math.PI * 0.92)) * 0.48;

        tArmLX = treadLX + (glideLX - treadLX) * swimMove;
        tArmLZ = treadLZ + (glideLZ - treadLZ) * swimMove;
        tArmRX = treadRX + (glideRX - treadRX) * swimMove;
        tArmRZ = treadRZ + (glideRZ - treadRZ) * swimMove;

        // Keep head cleanly lifted above the waterline staring forward with fluid sway
        tHeadX = -0.32 - swimMove * 0.06;
        tHeadZ = Math.sin(entitySwimPhase * 0.5) * 0.075;
        tJaw = c.behavior === 'chase' ? 0.46 + Math.abs(Math.sin(tSec * 8.5)) * 0.2 : 0.18;
        armLambda = 7.5;
      } else if (c.behavior === 'break_pallet') {
        // Heavy rhythmic overhead cleaver chops smashing through a dropped wooden pallet!
        const chop = Math.sin(tSec * 12.5);
        tArmRX = -1.65 + chop * 1.15;
        tArmLX = -1.35 + chop * 0.75;
        tArmLZ = 0.18;
        tArmRZ = -0.18;
        tHeadX = 0.22 + chop * 0.16;
        tJaw = 0.48 + Math.max(0, chop) * 0.22;
        armLambda = 22;
      } else if (c.attackCooldown > 0.9 && c.behavior === 'chase') {
        // Post-bonk bloody cleaver wipe recovery (visual cue while slowed — gives survivor their escape window!)
        const wipe = Math.sin(tSec * 9.5);
        tArmRX = -1.12;
        tArmRZ = 0.38;
        tArmLX = -1.15 + wipe * 0.32;
        tArmLZ = -0.42;
        tHeadX = 0.24;
        tHeadZ = -0.18 + wipe * 0.08;
        tJaw = 0.32 + Math.abs(wipe) * 0.18;
        armLambda = 12;
      } else if (c.behavior === 'retreat') {
        // Shield face with clawed arms and tremble while fleeing!
        tArmLX = -2.1 + swing * 0.15;
        tArmRX = -2.1 - swing * 0.15;
        tArmLZ = -0.35;
        tArmRZ = 0.35;
        tHeadZ = Math.sin(tSec * 40) * 0.12;
        tHeadX = 0.35;
        tJaw = 0.55;
        armLambda = 14;
      } else if (c.behavior === 'chase') {
        // Predatory lunge: cleaver raised, free claw reaching forward
        tArmRX = -1.55 + swing * 0.18;
        tArmRZ = -0.25;
        tArmLX = -1.2 - swing * 0.35;
        tArmLZ = 0.18 + Math.sin(tSec * 9) * 0.06;
        tHeadX = -0.12;
        tHeadZ = Math.sin(tSec * 6.5) * 0.08;
        tJaw = 0.45 + Math.abs(Math.sin(tSec * 11)) * 0.25;
        armLambda = 11;
      } else {
        // Stalking: arms dangle and sway, claws twitching, head drooped to one side
        tArmLX = (cMoving ? swing * 0.28 : 0) + Math.sin(tSec * 1.3) * 0.05;
        tArmRX = (cMoving ? -swing * 0.28 : 0) - 0.2;
        tHeadZ = 0.18 + Math.sin(tSec * 0.9) * 0.05;
        tHeadX = 0.18;
        tJaw = 0.08 + Math.max(0, Math.sin(tSec * 0.8)) * 0.18;
        armLambda = 6;
      }
      tHeadZ += cud.twitchZ;
      tHeadY += cud.twitchY;

      if (armL) {
        armL.rotation.x = jd(armL.rotation.x, tArmLX, armLambda);
        armL.rotation.z = jd(armL.rotation.z, tArmLZ, armLambda);
      }
      if (armR) {
        armR.rotation.x = jd(armR.rotation.x, tArmRX, armLambda);
        armR.rotation.z = jd(armR.rotation.z, tArmRZ, armLambda);
      }
      if (head) {
        head.rotation.x = jd(head.rotation.x, tHeadX, 7);
        head.rotation.y = jd(head.rotation.y, tHeadY, 4);
        head.rotation.z = jd(head.rotation.z, tHeadZ, 14);
      }
      if (jaw) jaw.rotation.x = jd(jaw.rotation.x, tJaw, 12);
      if (legL && legR) {
        if (entitySwimming) {
          // Smooth underwater propulsion flutter-kick with natural knee lag
          const kickPh = entitySwimPhase * 1.75;
          const amp = 0.18 + swimMove * 0.2;
          const kL = 0.42 + Math.sin(kickPh) * amp;
          const kR = 0.42 - Math.sin(kickPh) * amp;
          legL.rotation.x = jd(legL.rotation.x, kL, 8);
          if (shinL) shinL.rotation.x = jd(shinL.rotation.x, 0.3 + Math.sin(kickPh - 0.65) * (amp * 0.85), 8);
          legR.rotation.x = jd(legR.rotation.x, kR, 8);
          if (shinR) shinR.rotation.x = jd(shinR.rotation.x, 0.3 - Math.sin(kickPh - 0.65) * (amp * 0.85), 8);
        } else {
          // Two-Bone Analytical IK for grounded old-woman limping gait (real knee articulation, zero foot sliding!)
          const hipH = Math.max(0.45, 0.72 + (this.creatureMesh.position.y || 0));
          if (cMoving) {
            const strideHalf = c.behavior === 'chase' ? 0.34 : 0.22;
            const liftL = c.behavior === 'chase' ? 0.17 : 0.11;
            const liftR = c.behavior === 'chase' ? 0.12 : 0.07; // Asymmetric old-hag limp drag!
            const fL = computeGroundedFootTarget(cud.gait ?? 0, strideHalf, liftL);
            const fR = computeGroundedFootTarget((cud.gait ?? 0) + Math.PI, strideHalf, liftR);
            const ikL = solveSagittalLegIK(fL.forward, Math.max(0.32, hipH - fL.lift), 0.36, 0.38, 1);
            const ikR = solveSagittalLegIK(fR.forward, Math.max(0.32, hipH - fR.lift), 0.36, 0.38, 1);
            legL.rotation.x = jd(legL.rotation.x, ikL.hipPitch, 16);
            if (shinL) shinL.rotation.x = jd(shinL.rotation.x, ikL.kneePitch, 16);
            legR.rotation.x = jd(legR.rotation.x, ikR.hipPitch, 16);
            if (shinR) shinR.rotation.x = jd(shinR.rotation.x, ikR.kneePitch, 16);
          } else {
            const ikIdle = solveSagittalLegIK(0.02, hipH, 0.36, 0.38, 1);
            legL.rotation.x = jd(legL.rotation.x, ikIdle.hipPitch, 10);
            if (shinL) shinL.rotation.x = jd(shinL.rotation.x, ikIdle.kneePitch, 10);
            legR.rotation.x = jd(legR.rotation.x, ikIdle.hipPitch, 10);
            if (shinR) shinR.rotation.x = jd(shinR.rotation.x, ikIdle.kneePitch, 10);
          }
        }
      }
    }

    // ---- ENTITY SCOUT FAMILIAR (3D Brown Owl outdoors / Red-Eyed Bat indoors): Flight, Hopping & Altitude Shadow ----
    const sc = this.roomState.scout;
    if (this.scoutMesh && sc) {
      if (!sc.active) {
        this.scoutMesh.visible = false;
        if (this.scoutShadowMesh) this.scoutShadowMesh.visible = false;
      } else {
        const justActivated = !this.scoutMesh.visible;
        this.scoutMesh.visible = true;
        if (justActivated) {
          this.scoutMesh.position.set(sc.x, sc.y, sc.z);
          this.scoutMesh.rotation.y = sc.yaw;
          this.scoutPrevYaw = sc.yaw;
        }
        const prevSx = this.scoutMesh.position.x;
        const prevSz = this.scoutMesh.position.z;
        const sLerp = Math.min(1, 1 - Math.exp(-12 * dt));
        this.scoutMesh.position.x += (sc.x - this.scoutMesh.position.x) * sLerp;
        this.scoutMesh.position.y += (sc.y - this.scoutMesh.position.y) * sLerp;
        this.scoutMesh.position.z += (sc.z - this.scoutMesh.position.z) * sLerp;

        let sYawDiff = sc.yaw - this.scoutMesh.rotation.y;
        while (sYawDiff > Math.PI) sYawDiff -= Math.PI * 2;
        while (sYawDiff < -Math.PI) sYawDiff += Math.PI * 2;
        this.scoutMesh.rotation.y += sYawDiff * Math.min(1, 1 - Math.exp(-10 * dt));

        let yawRate = this.scoutMesh.rotation.y - this.scoutPrevYaw;
        while (yawRate > Math.PI) yawRate -= Math.PI * 2;
        while (yawRate < -Math.PI) yawRate += Math.PI * 2;
        this.scoutPrevYaw = this.scoutMesh.rotation.y;
        const turnBank = dt > 0.001 ? Math.max(-1, Math.min(1, (yawRate / dt) * 0.35)) : 0;
        const scoutSpeed =
          dt > 0.001
            ? Math.hypot(this.scoutMesh.position.x - prevSx, this.scoutMesh.position.z - prevSz) / dt
            : 0;

        animateScoutRig(
          this.scoutMesh,
          {
            behavior: sc.behavior,
            altitude: this.scoutMesh.position.y,
            speed: scoutSpeed,
            turnBank,
            time: tSec,
          },
          dt
        );

        // Grounded shadow shading directly under the Owl/Bat: crisp when hopping, wider & softer when flying high!
        if (this.scoutShadowMesh) {
          this.scoutShadowMesh.visible = true;
          this.scoutShadowMesh.position.set(this.scoutMesh.position.x, 0.028, this.scoutMesh.position.z);
          const alt = Math.max(0, this.scoutMesh.position.y);
          const sScale = 0.65 + Math.min(1.6, alt * 0.32);
          this.scoutShadowMesh.scale.set(sScale, sScale, 1);
          const shMat = this.scoutShadowMesh.material as THREE.MeshBasicMaterial;
          shMat.opacity = Math.max(0.18, 0.72 - alt * 0.12);
        }
      }
    }

    // Smooth 60 FPS interpolation, floating nameplates & ONLY-WHEN-OCCLUDED role silhouettes for allies!
    const localPlayerForLos = this.roomState.players.find((p) => p.id === this.localId);
    const losRefX =
      localPlayerForLos?.status === 'eliminated' || localPlayerForLos?.status === 'chaired'
        ? this.camera.position.x
        : this.pos.x;
    const losRefZ =
      localPlayerForLos?.status === 'eliminated' || localPlayerForLos?.status === 'chaired'
        ? this.camera.position.z
        : this.pos.z;

    const pLambda = Math.max(10, Math.min(18, 17.5 - this.netPingMs / 35));
    const pMaxLead = Math.max(0.09, Math.min(0.22, 0.07 + this.netPingMs / 950));
    for (const p of this.roomState.players) {
      const entry = this.playerMeshes.get(p.id);
      if (!entry) continue;
      const prevX = entry.group.position.x;
      const prevZ = entry.group.position.z;
      const lerpAlpha = Math.min(1, 1 - Math.exp(-pLambda * dt));

      let desiredYaw = entry.targetYaw;
      if (p.status === 'chaired') {
        // Sit squarely on the Blood Chair facing straight front out of the backrest!
        const seat = this.getChairSeatPose(p.chairId, entry.targetX, entry.targetZ, entry.targetYaw);
        entry.group.position.set(seat.x, 0, seat.z);
        desiredYaw = seat.facingYaw;
      } else {
        const pLeadSec = Math.min(pMaxLead, Math.max(0, (nowMs - entry.lastSyncMs) / 1000));
        let predX = entry.targetX + entry.velX * pLeadSec;
        let predZ = entry.targetZ + entry.velZ * pLeadSec;
        if (this.map && !isWalkable(this.map, predX, predZ, 0.24, this.roomState.doors)) {
          predX = entry.targetX;
          predZ = entry.targetZ;
        }
        if (Math.hypot(predX - prevX, predZ - prevZ) > 6.5) {
          entry.group.position.set(entry.targetX, 0, entry.targetZ);
        } else {
          entry.group.position.x += (predX - entry.group.position.x) * lerpAlpha;
          entry.group.position.y += (0 - entry.group.position.y) * lerpAlpha;
          entry.group.position.z += (predZ - entry.group.position.z) * lerpAlpha;
        }
      }

      const remoteTyping =
        Boolean(p.actionLabel) &&
        (p.actionLabel!.startsWith('Cleansing') ||
          p.actionLabel!.startsWith('Opening Door') ||
          p.actionLabel!.startsWith('Closing Door') ||
          p.actionLabel!.startsWith('Unlocking'));

      if (remoteTyping && p.status !== 'chaired') {
        const padPos = this.findNearestNumpadTarget(entry.group.position.x, entry.group.position.z, p.actionLabel);
        if (padPos) {
          desiredYaw = Math.atan2(-(padPos.x - entry.group.position.x), -(padPos.z - entry.group.position.z));
        }
      }
      if (p.status === 'chaired') {
        entry.group.rotation.y = desiredYaw;
      } else {
        let yawDiff = desiredYaw - entry.group.rotation.y;
        while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
        while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
        entry.group.rotation.y += yawDiff * Math.min(1, 1 - Math.exp(-12 * dt));
      }

      const instSpeed = dt > 0.001 ? Math.hypot(entry.group.position.x - prevX, entry.group.position.z - prevZ) / dt : 0;
      entry.smoothSpeed += (instSpeed - entry.smoothSpeed) * Math.min(1, dt * 10);

      const remoteSwimming = Boolean(
        this.map && p.status === 'alive' && isSwimmingAt(this.map, entry.group.position.x, entry.group.position.z)
      );
      let rSwim = this.remoteSwimState.get(p.id);
      if (!rSwim) {
        rSwim = { wasSwim: false, splashT: 0 };
        this.remoteSwimState.set(p.id, rSwim);
      }
      if (remoteSwimming && !rSwim.wasSwim) {
        this.spawnFractureBurst('water_plunge', entry.group.position.x, 0.32, entry.group.position.z);
        soundEngine.playWaterPlunge(entry.group.position.x, entry.group.position.z);
        rSwim.splashT = 0.32;
      }
      rSwim.wasSwim = remoteSwimming;
      if (remoteSwimming && entry.smoothSpeed > 0.35) {
        rSwim.splashT -= dt;
        if (rSwim.splashT <= 0) {
          rSwim.splashT = p.isRunning ? 0.44 : 0.62;
          this.spawnFractureBurst('water_splash', entry.group.position.x, 0.28, entry.group.position.z);
          soundEngine.playSwimStroke(false, entry.group.position.x, entry.group.position.z);
        }
      }

      animateSurvivorRig(
        entry.group,
        {
          speed: entry.smoothSpeed,
          isRunning: p.isRunning || entry.smoothSpeed > 4.0,
          isCrouching: p.isCrouching,
          isInjured: p.hearts <= 0.5 && p.status === 'alive',
          isDazed: p.dazedTimer > 0,
          isDowned: p.status === 'downed',
          isChaired: p.status === 'chaired',
          isSwimming: remoteSwimming,
          isChanneling: Boolean(p.actionLabel) && !remoteTyping && entry.smoothSpeed < 0.35,
          isTypingNumpad: remoteTyping && entry.smoothSpeed < 0.45,
          isCastingSkill: this.skillCastTimers.has(p.id),
          flashlightOn: p.flashlightOn,
          speedBoosted: p.speedBoostTimer > 0,
          hitBoosted: p.hitBoostTimer > 0,
          chaseIntensity: this.getChaseIntensityForPlayer(p, entry.group.position.x, entry.group.position.z),
          isElectrocuted: (p.shockTimer ?? 0) > 0,
          time: tSec,
        },
        dt
      );

      // Throttle LOS occlusion check to 10Hz for rock-solid 60 FPS!
      const distFromLocal = Math.hypot(entry.group.position.x - losRefX, entry.group.position.z - losRefZ);
      if (nowMs - this.lastLosCheckMs > 100) {
        const camSight = hasLineOfSight(
          this.map,
          this.camera.position.x,
          this.camera.position.z,
          entry.group.position.x,
          entry.group.position.z,
          this.roomState.doors
        );
        const bodySight = hasLineOfSight(
          this.map,
          losRefX,
          losRefZ,
          entry.group.position.x,
          entry.group.position.z,
          this.roomState.doors
        );
        entry.lastOccluded = !(camSight || bodySight);
      }
      const occluded = entry.lastOccluded;
      const urgent = p.status === 'downed' || p.status === 'chaired';

      // NEVER show ally silhouette when in direct line of sight! Only show through-wall silhouette when occluded behind walls!
      const showSilhouette = occluded;
      entry.silhouette.visible = showSilhouette;

      // Always keep detailed sculpted 3D body visible whenever ally is in sight (or nearby)!
      const bodyPivot = entry.group.getObjectByName('bodyPivot');
      if (bodyPivot) bodyPivot.visible = !occluded || distFromLocal <= 18;

      // Plain readable text-only nametag shown whenever teammate is in sight (no walls between you!)
      // Keep steady height even when crouching!
      const showName = !occluded && !p.isHiding;
      entry.nameplate.visible = showName;
      if (showName) {
        const distScale = Math.max(1.0, Math.min(2.65, 0.85 + distFromLocal * 0.085));
        entry.nameplate.scale.set(1.5 * distScale, 0.28 * distScale, 1);
        entry.nameplate.position.y =
          p.status === 'downed'
            ? 0.96
            : p.status === 'chaired'
            ? 1.82
            : 2.08 + Math.min(0.35, distFromLocal * 0.015);
      }

      if (showSilhouette) {
        const smat = entry.silhouette.userData.mat as THREE.MeshBasicMaterial | undefined;
        if (smat) {
          if (urgent) {
            smat.color.setHex(0xff2a2a);
            smat.opacity = 0.78 + Math.sin(tSec * 8.5) * 0.18;
          } else {
            smat.color.set(getRoleHexColor(p.role));
            smat.opacity = distFromLocal > 12 ? 0.82 : 0.6;
          }
        }
        entry.silhouette.scale.y = p.status === 'downed' ? 0.38 : 1.0;
      }
    }
    if (nowMs - this.lastLosCheckMs > 100) {
      this.lastLosCheckMs = nowMs;
    }

    const local = this.roomState.players.find((p) => p.id === this.localId);
    if (!local) return;

      // GLOBAL "TIME'S UP — YOU ALL GET KILLED" JUMPSCARE CINEMATIC (overrides all views for every player!)
    if (this.timeoutJumpscareTimer > 0) {
      this.timeoutJumpscareTimer = Math.max(0, this.timeoutJumpscareTimer - dt);
      this.flashlight.intensity = 0;
      if (this.chairFocusLight) this.chairFocusLight.intensity = 0;
      if (this.localPlayerMesh) this.localPlayerMesh.visible = false;
      if (this.entitySilhouette) this.entitySilhouette.visible = false;

      const cx = this.pos.x;
      const cz = this.pos.z;
      const faceDist = 0.72 + Math.sin(nowMs * 0.045) * 0.08;
      const fx = cx - Math.sin(this.yaw) * faceDist;
      const fz = cz - Math.cos(this.yaw) * faceDist;
      if (this.creatureMesh) {
        this.creatureMesh.visible = true;
        this.creatureMesh.position.set(fx, 0, fz);
        this.creatureMesh.rotation.y = Math.atan2(cx - fx, cz - fz);
        const tf = this.creatureMesh.getObjectByName('trueForm');
        const hm = this.creatureMesh.getObjectByName('humanMimic');
        const cm = this.creatureMesh.getObjectByName('catMimic');
        const dm = this.creatureMesh.getObjectByName('dogMimic');
        if (tf) {
          tf.visible = true;
          tf.rotation.set(0.05, 0, 0);
        }
        if (hm) hm.visible = false;
        if (cm) cm.visible = false;
        if (dm) dm.visible = false;
        const headG = this.creatureMesh.getObjectByName('headGroup');
        const jawG = this.creatureMesh.getObjectByName('jaw');
        if (headG) headG.rotation.set(0.02, Math.sin(nowMs * 0.03) * 0.06, Math.sin(nowMs * 0.024) * 0.12);
        if (jawG) jawG.rotation.x = 0.68 + Math.abs(Math.sin(nowMs * 0.04)) * 0.2;
        const armR = this.creatureMesh.getObjectByName('armR');
        const armL = this.creatureMesh.getObjectByName('armL');
        if (armR) {
          armR.rotation.x = -1.6 + Math.sin(nowMs * 0.05) * 0.25;
          armR.rotation.z = -0.38;
        }
        if (armL) {
          armL.rotation.x = -1.6 - Math.sin(nowMs * 0.05) * 0.25;
          armL.rotation.z = 0.38;
        }
      }
      const shakeX = (Math.random() - 0.5) * 0.06;
      const shakeY = (Math.random() - 0.5) * 0.055;
      this.camera.up.set(0, 1, 0);
      this.camera.position.set(
        cx + Math.cos(this.yaw) * shakeX,
        2.18 + shakeY,
        cz - Math.sin(this.yaw) * shakeX
      );
      this.camera.lookAt(fx + Math.sin(this.yaw) * 0.26, 2.21, fz + Math.cos(this.yaw) * 0.26);
      if (this.jumpscareLight) {
        // Moody horror-film crimson-warm chiaroscuro (NO whiteout -> every deep old-woman wrinkle & blood tear pops!)
        this.jumpscareLight.color.setHex(Math.sin(nowMs * 0.08) > 0 ? 0xd99b8c : 0xb83636);
        this.jumpscareLight.intensity = Math.sin(nowMs * 0.09) > 0 ? 3.2 : 1.9;
      }
      this.emitPrompt(null);
      return;
    }

    if (local.status === 'chaired' || local.status === 'eliminated') {
      this.holdingInteract = false;
      this.mobileHoldingInteract = false;
      this.freeLookActive = false;
      this.flashlight.intensity = 0;
      if (this.jumpscareTimer > 0) {
        this.jumpscareTimer = Math.max(0, this.jumpscareTimer - dt);
        const elapsed = 2.9 - this.jumpscareTimer; // 0.0 -> 2.9s
        const cx = this.catchChairPos.x || local.x;
        const cz = this.catchChairPos.z || local.z;
        const openAng = this.catchOpenAngle;
        const dirX = Math.sin(openAng);
        const dirZ = Math.cos(openAng);

        if (elapsed < 1.5) {
          // ---- PHASE 1 (0.0s -> 1.5s): UNOBSTRUCTED FACE-TO-FACE GRAB JUMPSCARE ----
          // Hide own survivor body & stage Entity + Camera in open room space so her wrinkled face & glowing red eyes fill the screen!
          const grabPct = elapsed / 1.5;
          if (this.localPlayerMesh) this.localPlayerMesh.visible = false;
          if (this.entitySilhouette) this.entitySilhouette.visible = false;

          const mx = cx + dirX * 0.42;
          const mz = cz + dirZ * 0.42;
          // Lunge terrifyingly close to her face (0.78m -> 0.56m) while keeping full face, wrinkles & red eyes crystal clear!
          const lungeDist = 0.78 - Math.sin(Math.min(1, grabPct * 1.25) * Math.PI * 0.5) * 0.22;
          const faceWorldX = mx + dirX * 0.26;
          const faceWorldZ = mz + dirZ * 0.26;

          if (this.creatureMesh) {
            this.creatureMesh.visible = true;
            this.creatureMesh.scale.set(1, 1, 1);
            this.creatureMesh.position.set(mx, 0, mz);
            this.creatureMesh.rotation.y = openAng;

            const tf = this.creatureMesh.getObjectByName('trueForm');
            const hm = this.creatureMesh.getObjectByName('humanMimic');
            const cm = this.creatureMesh.getObjectByName('catMimic');
            const dm = this.creatureMesh.getObjectByName('dogMimic');
            if (tf) {
              tf.visible = true;
              tf.rotation.set(0.05, 0, Math.sin(nowMs * 0.025) * 0.05);
            }
            if (hm) hm.visible = false;
            if (cm) cm.visible = false;
            if (dm) dm.visible = false;

            const headG = this.creatureMesh.getObjectByName('headGroup');
            const jawG = this.creatureMesh.getObjectByName('jaw');
            const haloL = this.creatureMesh.getObjectByName('redEyeHaloL');
            const haloR = this.creatureMesh.getObjectByName('redEyeHaloR');
            if (headG) {
              // Lock Entity gaze straight into the camera with unsettling horror head-tilt & tremor!
              headG.rotation.set(
                0.03 + Math.sin(nowMs * 0.042) * 0.04,
                Math.sin(nowMs * 0.028) * 0.06,
                Math.sin(nowMs * 0.022) * 0.14
              );
            }
            if (jawG) {
              jawG.rotation.x = 0.66 + Math.abs(Math.sin(nowMs * 0.038)) * 0.22;
            }
            if (haloL && haloR) {
              const flare = 1.45 + Math.sin(nowMs * 0.03) * 0.25;
              haloL.scale.setScalar(flare);
              haloR.scale.setScalar(flare);
            }
            const armR = this.creatureMesh.getObjectByName('armR');
            const armL = this.creatureMesh.getObjectByName('armL');
            // Spread clawed arms & cleaver wide to frame the edges of the screen WITHOUT covering her face!
            if (armR) {
              armR.rotation.x = -1.55 - Math.sin(grabPct * Math.PI) * 0.35;
              armR.rotation.z = -0.44;
            }
            if (armL) {
              armL.rotation.x = -1.55 - Math.sin(grabPct * Math.PI) * 0.35;
              armL.rotation.z = 0.44;
            }
          }

          const shakeSide = (Math.random() - 0.5) * 0.05;
          const shakeY = (Math.random() - 0.5) * 0.045;
          const camX = faceWorldX + dirX * lungeDist + dirZ * shakeSide;
          const camY = 2.18 + shakeY;
          const camZ = faceWorldZ + dirZ * lungeDist - dirX * shakeSide;

          this.camera.up.set(0, 1, 0);
          this.camera.position.set(camX, camY, camZ);
          this.camera.lookAt(faceWorldX, 2.21, faceWorldZ);

          if (this.jumpscareLight) {
            // Reduced moody warm-crimson strobe so wrinkled old-woman skin, deep furrows & glowing red eyes NEVER bleach white!
            this.jumpscareLight.color.setHex(Math.sin(nowMs * 0.06) > 0 ? 0xd8a898 : 0xb83838);
            this.jumpscareLight.intensity = Math.sin(nowMs * 0.075) > 0 ? 3.4 : 2.0;
          }
        } else {
          // ---- PHASE 2 (1.5s -> 2.9s): CARRY & TIE TO BLOOD CHAIR WITH ROPES (FACING FRONT!) ----
          const tiePct = (elapsed - 1.5) / 1.4;
          const seatPose = this.getChairSeatPose(local.chairId, cx, cz, this.yaw);
          if (this.entitySilhouette) this.entitySilhouette.visible = false;
          if (this.localPlayerMesh) {
            this.localPlayerMesh.visible = true;
            this.localPlayerMesh.position.set(seatPose.x, 0, seatPose.z);
            this.localPlayerMesh.rotation.y = seatPose.facingYaw;
            if (this.localNameplate) {
              this.localNameplate.visible = true;
              this.localNameplate.position.y = 1.82;
            }
            animateSurvivorRig(
              this.localPlayerMesh,
              {
                speed: 0,
                isRunning: false,
                isCrouching: false,
                isInjured: false,
                isDazed: true,
                isDowned: false,
                isChaired: true,
                isChanneling: false,
                flashlightOn: false,
                speedBoosted: false,
                time: tSec,
              },
              dt
            );
          }

          // Entity leans over the chair tying ropes along the open side, then backs away glaring!
          const monsterDist = tiePct < 0.68 ? 0.92 : 0.92 + ((tiePct - 0.68) / 0.32) * 1.15;
          const mx = cx + dirX * monsterDist;
          const mz = cz + dirZ * monsterDist;
          if (this.creatureMesh) {
            this.creatureMesh.position.set(mx, 0, mz);
            this.creatureMesh.rotation.y = Math.atan2(cx - mx, cz - mz);
            const armR = this.creatureMesh.getObjectByName('armR');
            const armL = this.creatureMesh.getObjectByName('armL');
            const tieWave = Math.sin(tiePct * Math.PI * 6) * 0.35;
            if (armR) {
              armR.rotation.x = -1.25 + tieWave;
              armR.rotation.z = -0.14;
            }
            if (armL) {
              armL.rotation.x = -1.25 - tieWave;
              armL.rotation.z = 0.14;
            }
          }

          // Dramatic 3rd-person orbit camera along the open direction (never clips inside walls!)
          const camAng = openAng + 0.55 - tiePct * 0.7;
          const camX = cx + Math.sin(camAng) * 2.35;
          const camZ = cz + Math.cos(camAng) * 2.35;
          this.camera.up.set(0, 1, 0);
          this.camera.position.set(camX, 1.88, camZ);
          this.camera.lookAt(cx, 1.35, cz);

          if (this.jumpscareLight) {
            this.jumpscareLight.intensity = 2.4 * (1 - tiePct * 0.55);
          }
        }
      } else {
        if (this.jumpscareLight) this.jumpscareLight.intensity = 0;
        if (local.status === 'chaired') {
          if (this.lastSpectateLabel !== null) {
            this.lastSpectateLabel = null;
            this.callbacks.onSpectateTargetChange?.(null);
          }
          const seatPose = this.getChairSeatPose(local.chairId, local.x, local.z, local.yaw);
          // Reuse pooledRoomLights[0] as warm overhead Blood Chair spotlight showing YOUR tied character & ropes!
          const chairPl = this.pooledRoomLights[0];
          if (chairPl) {
            chairPl.position.set(
              seatPose.x + Math.sin(seatPose.frontDirYaw) * 0.55,
              2.65,
              seatPose.z + Math.cos(seatPose.frontDirYaw) * 0.55
            );
            chairPl.color.setHex(0xffdca8);
            chairPl.intensity = 3.2;
          }
          if (this.localPlayerMesh) {
            this.localPlayerMesh.visible = true;
            this.localPlayerMesh.position.set(seatPose.x, 0, seatPose.z);
            this.localPlayerMesh.rotation.y = seatPose.facingYaw;
            if (this.localNameplate) {
              this.localNameplate.visible = true;
              this.localNameplate.position.y = 1.82;
            }
            animateSurvivorRig(
              this.localPlayerMesh,
              {
                speed: 0,
                isRunning: false,
                isCrouching: false,
                isInjured: false,
                isDowned: false,
                isChaired: true,
                isChanneling: false,
                flashlightOn: false,
                speedBoosted: false,
                time: tSec,
              },
              dt
            );
          }
          // Full 360° swipe/drag orbit camera around the Blood Chair with wall-collision pull-in!
          const orbitPitch = Math.max(-0.48, Math.min(0.72, this.pitch));
          const maxOrbitR = 2.75;
          const horizR = Math.cos(orbitPitch) * maxOrbitR;
          const sinO = Math.sin(this.yaw);
          const cosO = Math.cos(this.yaw);
          let safeX = seatPose.x + sinO * horizR;
          let safeZ = seatPose.z + cosO * horizR;
          if (this.map) {
            for (let step = 0.55; step <= horizR; step += 0.25) {
              const tx = seatPose.x + sinO * step;
              const tz = seatPose.z + cosO * step;
              if (!isWalkable(this.map, tx, tz, 0.24, this.roomState.doors)) {
                const clamped = Math.max(0.5, step - 0.28);
                safeX = seatPose.x + sinO * clamped;
                safeZ = seatPose.z + cosO * clamped;
                break;
              }
            }
          }
          const camY = Math.max(0.72, Math.min(2.75, 1.48 - Math.sin(orbitPitch) * 1.45));
          this.tmpVec.set(safeX, camY, safeZ);
          this.camera.position.lerp(this.tmpVec, Math.min(1, dt * 11));
          this.camera.up.set(0, 1, 0);
          this.camera.lookAt(seatPose.x, 1.24, seatPose.z);
          soundEngine.updateListener(this.camera.position.x, this.camera.position.y, this.camera.position.z, this.yaw);
        } else {
          if (this.chairFocusLight) this.chairFocusLight.intensity = 0;
          if (this.localPlayerMesh) this.localPlayerMesh.visible = false;
          const alive = this.roomState.players.filter(
            (p) => p.id !== this.localId && (p.status === 'alive' || p.status === 'downed' || p.status === 'chaired')
          );
          if (alive.length > 0) {
            const target = alive[this.spectateIndex % alive.length];
            const cleanName = target.name.replace(' [AI]', '');
            const label = `${cleanName} (${SURVIVOR_ROLES[target.role].title})`;
            if (this.lastSpectateLabel !== label) {
              this.lastSpectateLabel = label;
              this.callbacks.onSpectateTargetChange?.(label);
            }

            // Smooth 3rd-person behind-the-shoulder spectator POV (uses interpolated ally mesh + wall safety!)
            const meshEntry = this.playerMeshes.get(target.id);
            const tx = meshEntry ? meshEntry.group.position.x : target.x;
            const tz = meshEntry ? meshEntry.group.position.z : target.z;
            const allyYaw = meshEntry ? meshEntry.group.rotation.y : target.yaw;

            let yawDiff = allyYaw - this.targetYaw;
            while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
            while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
            this.targetYaw += yawDiff * Math.min(1, dt * 4.5);

            const backD = target.status === 'downed' ? 2.3 : 2.75;
            const desX = tx + Math.sin(this.yaw) * backD;
            const desZ = tz + Math.cos(this.yaw) * backD;
            let safeX = tx;
            let safeZ = tz;
            for (let s = 1; s <= 10; s++) {
              const f = s / 10;
              const px = tx + (desX - tx) * f;
              const pz = tz + (desZ - tz) * f;
              if (isWalkable(this.map, px, pz, 0.25, this.roomState.doors)) {
                safeX = px;
                safeZ = pz;
              } else {
                break;
              }
            }
            const specCamY = target.status === 'downed' ? 1.35 : 2.15;
            this.tmpVec.set(safeX, specCamY, safeZ);
            if (this.camera.position.distanceToSquared(this.tmpVec) > 64) {
              this.camera.position.copy(this.tmpVec);
            } else {
              this.camera.position.lerp(this.tmpVec, Math.min(1, dt * 10));
            }
            this.camera.up.set(0, 1, 0);
            this.camera.lookAt(tx, target.status === 'downed' ? 0.65 : 1.35, tz);

            // Project the spectated ally's flashlight ahead of them so you can clearly see where they go!
            if (target.flashlightOn && target.status === 'alive') {
              const fdx = -Math.sin(allyYaw);
              const fdz = -Math.cos(allyYaw);
              this.flashlight.intensity = 7.5;
              this.flashlight.position.set(tx + fdx * 0.65, 1.35, tz + fdz * 0.65);
              this.flashlightTarget.position.set(tx + fdx * 14, 0.9, tz + fdz * 14);
              this.flashlightTarget.updateMatrixWorld();
            } else {
              this.flashlight.intensity = 0;
            }
          }
        }
      }
      this.callbacks.onPromptChange(null);
      return;
    }

    if (this.chairFocusLight) this.chairFocusLight.intensity = 0;
    if (this.lastSpectateLabel !== null) {
      this.lastSpectateLabel = null;
      this.callbacks.onSpectateTargetChange?.(null);
    }

    if (local.status === 'escaped') {
      this.holdingInteract = false;
      this.mobileHoldingInteract = false;
      this.freeLookActive = false;
      this.flashlight.intensity = 0;
      this.callbacks.onPromptChange(null);
      return;
    }

    if (local.isHiding) {
      this.holdingInteract = false;
      this.mobileHoldingInteract = false;
      this.freeLookActive = false;
      this.flashlight.intensity = 0;
      if (this.localPlayerMesh) this.localPlayerMesh.visible = false;
      const spot = this.roomState.hidingSpots.find((s) => s.id === local.hidingSpotId);
      if (spot) {
        this.camera.position.set(spot.x, 1.25, spot.z);
        this.camera.rotation.order = 'YXZ';
        this.camera.rotation.set(this.pitch, this.yaw, 0);
      }
      this.stamina = Math.min(100, this.stamina + dt * 18);
      this.battery = Math.min(100, this.battery + dt * 2.5);
      this.callbacks.onPromptChange('[E] Exit Hiding Spot');
      soundEngine.updateListener(this.camera.position.x, this.camera.position.y, this.camera.position.z, this.yaw);
      return;
    }

    // Flashlight battery drain (gentle since Battery button is removed) & fast passive recharge when OFF
    if (this.flashlightOn) {
      this.battery = Math.max(0, this.battery - dt * 0.55);
      if (this.battery <= 0.1) {
        this.flashlightOn = false;
        this.callbacks.onFlashlightChange(false);
      }
    } else {
      this.battery = Math.min(100, this.battery + dt * 6.5);
    }
    const lowFlicker =
      this.flashlightOn && this.battery < 18 && Math.sin(nowMs * 0.045) > 0.72 ? 0.35 : 1;
    this.flashlight.intensity = this.flashlightOn ? 10.5 * lowFlicker : 0;

    // Movement input + Stamina system (frozen during 5-second pre-match countdown, camera look still free!)
    const inStartCountdown = (this.roomState.startCountdown ?? 0) > 0;
    let moveForward = 0;
    let moveRight = 0;
    if (!inStartCountdown) {
      if (this.keysPressed.has('KeyW') || this.keysPressed.has('ArrowUp')) moveForward += 1;
      if (this.keysPressed.has('KeyS') || this.keysPressed.has('ArrowDown')) moveForward -= 1;
      if (this.keysPressed.has('KeyD') || this.keysPressed.has('ArrowRight')) moveRight += 1;
      if (this.keysPressed.has('KeyA') || this.keysPressed.has('ArrowLeft')) moveRight -= 1;

      if (Math.abs(this.mobileMove.x) > 0.05 || Math.abs(this.mobileMove.y) > 0.05) {
        moveRight += this.mobileMove.x;
        moveForward -= this.mobileMove.y;
      }
    }

    const len = Math.hypot(moveForward, moveRight);
    const isMoving = len > 0.05;
    const isCrouching =
      this.keysPressed.has('KeyC') ||
      this.keysPressed.has('ControlLeft') ||
      this.keysPressed.has('ControlRight') ||
      this.mobileCrouching;
    const wantsRun =
      !isCrouching &&
      isMoving &&
      (this.keysPressed.has('ShiftLeft') || this.keysPressed.has('ShiftRight') || this.mobileRunning);

    const isDowned = local.status === 'downed';
    const hasHitAdrenaline = !isDowned && local.hitBoostTimer > 0;
    if (hasHitAdrenaline) {
      // During post-1st-bonk adrenaline burst: NEVER drain stamina or block sprinting!
      this.isExhausted = false;
      this.stamina = Math.min(100, this.stamina + dt * 12);
    } else if (wantsRun && !this.isExhausted && this.stamina > 2) {
      this.stamina = Math.max(0, this.stamina - dt * 18);
      if (this.stamina <= 2) this.isExhausted = true;
    } else {
      this.stamina = Math.min(100, this.stamina + dt * (isMoving ? 13 : 20));
      if (this.isExhausted && this.stamina >= 20) this.isExhausted = false;
    }

    // After 1st bonk, moving without crouching automatically sprints at full Adrenaline speed (+55%)!
    const isRunning =
      !isDowned &&
      ((hasHitAdrenaline && isMoving && !isCrouching) || (wantsRun && !this.isExhausted && this.stamina > 2));

    // Terrain slowdown + Role speed + Post-1st-bonk Adrenaline (+48%) + Support Speed Boost (+26%) + Support Aura (+6%)
    const { gx: curGx, gz: curGz } = worldToGrid(this.pos.x, this.pos.z);
    const currentSurface: SurfaceType = this.map.surfaces[curGz]?.[curGx] ?? 'concrete';
    const localSwimming = !isDowned && isSwimmingAt(this.map, this.pos.x, this.pos.z);
    const terrainMult = localSwimming
      ? 0.56
      : currentSurface === 'mud'
      ? 0.70
      : currentSurface === 'water'
      ? 0.78
      : 1.0;

    if (localSwimming && !this.localWasSwimming) {
      this.spawnFractureBurst('water_plunge', this.pos.x, 0.34, this.pos.z);
      soundEngine.playWaterPlunge();
      this.localSwimSplashTimer = 0.28;
    }
    this.localWasSwimming = localSwimming;

    let supportAura = 1.0;
    for (const ally of this.roomState.players) {
      if (ally.id !== local.id && ally.role === 'support' && ally.status === 'alive') {
        if (Math.hypot(ally.x - this.pos.x, ally.z - this.pos.z) < 14) {
          supportAura = 1.06;
          break;
        }
      }
    }

    // Balanced horror pacing (Walk 2.95, Sprint 4.30, Crouch 1.65, Crawl 0.95; +48% Adrenaline escape after 1st bonk!)
    const roleMult = SURVIVOR_ROLES[local.role]?.sprintSpeedMult ?? 1.0;
    const hitBoost = hasHitAdrenaline ? 1.48 : 1.0;
    const speedBoost = local.speedBoostTimer > 0 ? 1.26 : 1.0;
    const baseSpeed = isDowned ? 0.95 : isCrouching && !localSwimming ? 1.65 : isRunning ? 4.3 * roleMult : 2.95;
    const speed = baseSpeed * hitBoost * speedBoost * supportAura * terrainMult;

    // Kinetic FOV kick: widens strongly during Post-1st-Bonk Adrenaline burst (83°) & Support Speed Boost (80°)!
    const targetFov = hasHitAdrenaline ? 83 : local.speedBoostTimer > 0 ? 80 : isRunning ? 76.5 : 74;
    if (Math.abs(this.camera.fov - targetFov) > 0.08) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 8);
      this.camera.updateProjectionMatrix();
    }

    const targetEyeY = isDowned ? 0.55 : localSwimming ? 1.26 : isCrouching ? 1.12 : 1.65;
    this.currentEyeHeight += (targetEyeY - this.currentEyeHeight) * Math.min(1, dt * 10);

    // Smooth damped velocity, analog joystick speed scaling & athletic turn banking!
    let targetVX = 0;
    let targetVZ = 0;
    let turnDiff = 0;
    if (isMoving) {
      const analogScale = Math.min(1, len);
      const nf = (moveForward / len) * analogScale;
      const nr = (moveRight / len) * analogScale;
      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      targetVX = (-sin * nf + cos * nr) * speed;
      targetVZ = (-cos * nf - sin * nr) * speed;

      const desiredCharYaw = Math.atan2(-targetVX, -targetVZ);
      let diff = desiredCharYaw - this.characterYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      turnDiff = diff;
      this.characterYaw += diff * Math.min(1, dt * 12);

      this.headBobPhase += dt * (localSwimming ? 4.8 : isCrouching ? 5 : isRunning ? 13 : 8.5) * terrainMult * analogScale;
      if (localSwimming) {
        this.localSwimSplashTimer -= dt;
        if (this.localSwimSplashTimer <= 0) {
          this.localSwimSplashTimer = isRunning ? 0.42 : 0.6;
          soundEngine.playSwimStroke(false);
          const armFwdX = -Math.sin(this.characterYaw) * 0.35;
          const armFwdZ = -Math.cos(this.characterYaw) * 0.35;
          this.spawnFractureBurst('water_splash', this.pos.x + armFwdX, 0.28, this.pos.z + armFwdZ);
        }
      } else if (!isCrouching) {
        this.footstepTimer -= dt;
        if (this.footstepTimer <= 0) {
          this.footstepTimer = (isRunning ? 0.32 : 0.48) / terrainMult;
          soundEngine.playFootstep(currentSurface, isRunning);
        }
      }
    } else {
      this.headBobPhase = 0;
    }
    this.characterTurnBank += (Math.max(-1, Math.min(1, turnDiff * 1.4)) - this.characterTurnBank) * Math.min(1, dt * 10);

    const damping = Math.min(1, dt * 14);
    this.velX += (targetVX - this.velX) * damping;
    this.velZ += (targetVZ - this.velZ) * damping;
    const dx = this.velX * dt;
    const dz = this.velZ * dt;

    if (Math.abs(dx) > 0.0001 && isWalkable(this.map, this.pos.x + dx, this.pos.z, 0.32, this.roomState.doors)) {
      this.pos.x += dx;
    }
    if (Math.abs(dz) > 0.0001 && isWalkable(this.map, this.pos.x, this.pos.z + dz, 0.32, this.roomState.doors)) {
      this.pos.z += dz;
    }

    // ---- SMOOTH MULTI-JOINT 3RD-PERSON SURVIVOR ANIMATION & DAMPED CAMERA ----
    const curSpeed = Math.hypot(this.velX, this.velZ);
    const localTypingNumpad =
      !isDowned &&
      Boolean(local.actionLabel) &&
      (local.actionLabel!.startsWith('Cleansing') ||
        local.actionLabel!.startsWith('Opening Door') ||
        local.actionLabel!.startsWith('Closing Door') ||
        local.actionLabel!.startsWith('Unlocking'));

    if (localTypingNumpad && curSpeed < 0.45) {
      const padPos = this.findNearestNumpadTarget(this.pos.x, this.pos.z, local.actionLabel);
      if (padPos) {
        const desired = Math.atan2(-(padPos.x - this.pos.x), -(padPos.z - this.pos.z));
        let dYaw = desired - this.characterYaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        this.characterYaw += dYaw * Math.min(1, dt * 14);
      }
    }

    if (this.localPlayerMesh) {
      this.localPlayerMesh.visible = true;
      this.localPlayerMesh.position.set(this.pos.x, 0, this.pos.z);
      this.localPlayerMesh.rotation.y = this.characterYaw;
      if (this.localNameplate) {
        this.localNameplate.visible = true;
        this.localNameplate.position.y = isDowned ? 0.96 : localSwimming ? 1.62 : 2.08;
      }
      animateSurvivorRig(
        this.localPlayerMesh,
        {
          speed: curSpeed,
          isRunning,
          isCrouching: isCrouching && !localSwimming,
          isInjured: local.hearts <= 0.5 && !isDowned,
          isDazed: local.dazedTimer > 0,
          isDowned,
          isChaired: false,
          isSwimming: localSwimming,
          isChanneling: Boolean(local.actionLabel) && !localTypingNumpad && curSpeed < 0.25,
          isTypingNumpad: localTypingNumpad && curSpeed < 0.45,
          isCastingSkill: this.skillCastTimers.has(local.id),
          turnBank: this.characterTurnBank,
          flashlightOn: this.flashlightOn && !isDowned,
          speedBoosted: local.speedBoostTimer > 0,
          hitBoosted: hasHitAdrenaline,
          chaseIntensity: this.getChaseIntensityForPlayer(local, this.pos.x, this.pos.z),
          isElectrocuted: (local.shockTimer ?? 0) > 0,
          time: tSec,
        },
        dt
      );
    }

    if (isDowned) {
      this.flashlight.intensity = 0;
    }

    // Centered free-orbit 3rd-person camera (supports 360° Free-Look Eye / Alt without turning character!)
    const isFreeLooking =
      this.freeLookActive || this.keysPressed.has('AltLeft') || this.keysPressed.has('AltRight');
    if (!isFreeLooking) {
      const snapBack = Math.min(1, 1 - Math.exp(-12 * dt));
      this.freeLookYawOffset *= 1 - snapBack;
      this.freeLookPitchOffset *= 1 - snapBack;
      if (Math.abs(this.freeLookYawOffset) < 0.001) this.freeLookYawOffset = 0;
      if (Math.abs(this.freeLookPitchOffset) < 0.001) this.freeLookPitchOffset = 0;
    }
    const camYaw = this.yaw + this.freeLookYawOffset;
    const camPitch = Math.max(-1.28, Math.min(1.28, this.pitch + this.freeLookPitchOffset));
    const sinY = Math.sin(camYaw);
    const cosY = Math.cos(camYaw);
    const backDist = isDowned ? 2.45 : isCrouching ? 2.3 : 2.85;
    const rightOff = isDowned ? 0 : 0.22;
    const desiredCamX = this.pos.x + sinY * backDist + cosY * rightOff;
    const desiredCamZ = this.pos.z + cosY * backDist - sinY * rightOff;

    let safeCamX = this.pos.x;
    let safeCamZ = this.pos.z;
    const steps = 12;
    for (let s = 1; s <= steps; s++) {
      const f = s / steps;
      const tx = this.pos.x + (desiredCamX - this.pos.x) * f;
      const tz = this.pos.z + (desiredCamZ - this.pos.z) * f;
      if (isWalkable(this.map, tx, tz, 0.25, this.roomState.doors)) {
        safeCamX = tx;
        safeCamZ = tz;
      } else {
        break;
      }
    }

    const bobY =
      isMoving && !isDowned
        ? Math.sin(this.headBobPhase) * (isCrouching ? 0.014 : isRunning ? 0.036 : 0.02)
        : 0;
    const targetCamY = (isDowned ? 1.18 : isCrouching ? 1.55 : 2.05) + bobY;
    if (this.smoothCamPos.distanceToSquared(this.pos) > 36) {
      this.smoothCamPos.set(safeCamX, targetCamY, safeCamZ);
    } else {
      this.tmpVec.set(safeCamX, targetCamY, safeCamZ);
      this.smoothCamPos.lerp(this.tmpVec, Math.min(1, dt * 14));
    }

    let shakeOffX = 0;
    let shakeOffY = 0;
    if (this.hitShakeTimer > 0) {
      this.hitShakeTimer = Math.max(0, this.hitShakeTimer - dt);
      const amp = (this.hitShakeTimer / 0.36) * 0.14;
      shakeOffX = (Math.random() - 0.5) * amp;
      shakeOffY = (Math.random() - 0.5) * amp;
    }

    this.camera.position.set(
      this.smoothCamPos.x + shakeOffX,
      this.smoothCamPos.y + shakeOffY,
      this.smoothCamPos.z
    );
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(camPitch + shakeOffY * 0.35, camYaw + shakeOffX * 0.35, 0);

    // Position the SpotLight right in front of the character's held flashlight so it lights the path ahead,
    // NEVER illuminating the character's own back/body!
    const lookSin = Math.sin(this.yaw);
    const lookCos = Math.cos(this.yaw);
    const pitchCos = Math.cos(this.pitch);
    const pitchSin = Math.sin(this.pitch);
    const dirX = -lookSin * pitchCos;
    const dirY = pitchSin;
    const dirZ = -lookCos * pitchCos;
    const rightX = lookCos;
    const rightZ = -lookSin;
    const torchY = isDowned ? 0.42 : isCrouching ? 0.92 : 1.32;
    const originX = this.pos.x + dirX * 0.68 + rightX * 0.22;
    const originY = torchY;
    const originZ = this.pos.z + dirZ * 0.68 + rightZ * 0.22;
    this.flashlight.position.set(originX, originY, originZ);
    this.flashlightTarget.position.set(
      originX + dirX * 14,
      Math.max(-2, originY + dirY * 14),
      originZ + dirZ * 14
    );
    this.flashlightTarget.updateMatrixWorld();

    // Flashlight Face-Blind Counterplay: shining beam into Entity's face for 1.8s blinds & stuns it!
    if (this.blindCooldown > 0) this.blindCooldown = Math.max(0, this.blindCooldown - dt);
    const cr = this.roomState.creature;
    if (
      this.flashlightOn &&
      !isDowned &&
      this.blindCooldown <= 0 &&
      cr.stunTimer <= 0 &&
      cr.behavior !== 'retreat' &&
      cr.mimicMode === 'none'
    ) {
      const toEx = cr.x - this.pos.x;
      const toEz = cr.z - this.pos.z;
      const distE = Math.hypot(toEx, toEz);
      if (distE >= 2.2 && distE <= 8.8) {
        const dot = (toEx / distE) * dirX + (toEz / distE) * dirZ;
        if (dot > 0.92 && hasLineOfSight(this.map, this.pos.x, this.pos.z, cr.x, cr.z, this.roomState.doors)) {
          this.blindCharge += dt;
          if (this.blindCharge >= 1.8) {
            this.blindCharge = 0;
            this.blindCooldown = 5.5;
            this.callbacks.onFlashlightBlind?.();
          }
        } else {
          this.blindCharge = Math.max(0, this.blindCharge - dt * 1.4);
        }
      } else {
        this.blindCharge = Math.max(0, this.blindCharge - dt * 1.4);
      }
    } else {
      this.blindCharge = 0;
    }

    soundEngine.updateListener(this.pos.x, this.currentEyeHeight, this.pos.z, this.yaw);

    // Emit vitals & terrain surface to HUD ONLY when values actually change (prevents redundant React re-renders!)
    const vitalsInterval = this.isMobileGpu ? 240 : 120;
    if (nowMs - this.lastVitalsEmit > vitalsInterval && this.callbacks.onVitalsChange) {
      this.lastVitalsEmit = nowMs;
      let nearbyHidingSpot: string | null = null;
      for (const spot of this.roomState.hidingSpots) {
        if (!spot.occupantId && Math.hypot(spot.x - this.pos.x, spot.z - this.pos.z) < 4.0) {
          nearbyHidingSpot = spot.type === 'table' ? 'UNDER TABLE' : spot.type.toUpperCase();
          break;
        }
      }
      const bInt = Math.round(this.battery);
      const sInt = Math.round(this.stamina);
      const vKey = `${bInt}|${sInt}|${isCrouching ? 1 : 0}|${isRunning ? 1 : 0}|${this.isExhausted ? 1 : 0}|${currentSurface}|${nearbyHidingSpot ?? ''}`;
      if (vKey !== this.lastVitalsKey) {
        this.lastVitalsKey = vKey;
        this.callbacks.onVitalsChange({
          battery: bInt,
          stamina: sInt,
          isCrouching,
          isRunning,
          isExhausted: this.isExhausted,
          surface: currentSurface,
          nearbyHidingSpot,
        });
      }
    }

    // Send quantized input at ~17Hz while moving/acting, or ~2.2Hz keepalive when stationary (saves free server quota!)
    const elapsedSend = nowMs - this.lastInputSend;
    if (elapsedSend >= 58) {
      const qx = Math.round(this.pos.x * 100) / 100;
      const qy = Math.round(this.currentEyeHeight * 100) / 100;
      const qz = Math.round(this.pos.z * 100) / 100;
      const qYaw = Math.round(this.yaw * 1000) / 1000;
      const qPitch = Math.round(this.pitch * 1000) / 1000;
      const holdInt = this.holdingInteract || this.mobileHoldingInteract;
      const key = `${qx},${qy},${qz},${qYaw},${qPitch},${isRunning ? 1 : 0},${isCrouching ? 1 : 0},${this.flashlightOn ? 1 : 0},${holdInt ? 1 : 0}`;
      if (key !== this.lastSentInputKey || elapsedSend >= 450) {
        this.lastSentInputKey = key;
        this.lastInputSend = nowMs;
        this.callbacks.onSendInput({
          x: qx,
          y: qy,
          z: qz,
          yaw: qYaw,
          pitch: qPitch,
          isRunning,
          isCrouching,
          flashlightOn: this.flashlightOn,
          isHoldingInteract: holdInt,
        });
      }
    }

    // Update interaction prompt ONLY when text actually changes (prevents redundant React checks!)
    this.emitPrompt(this.computePrompt(local));
  }

  private emitPrompt(next: string | null): void {
    if (next === this.lastEmittedPrompt) return;
    this.lastEmittedPrompt = next;
    this.callbacks.onPromptChange(next);
  }

  private findNearestNumpadTarget(
    px: number,
    pz: number,
    actionLabel: string | null
  ): { x: number; z: number } | null {
    if (!this.roomState || !actionLabel) return null;
    if (actionLabel.startsWith('Cleansing')) {
      let best: { x: number; z: number } | null = null;
      let bestD = 4.5;
      for (const sh of this.roomState.shrines) {
        const d = Math.hypot(sh.x - px, sh.z - pz);
        if (d < bestD) {
          bestD = d;
          best = { x: sh.x, z: sh.z };
        }
      }
      return best;
    }
    if (actionLabel.startsWith('Opening Door') || actionLabel.startsWith('Closing Door')) {
      let best: { x: number; z: number } | null = null;
      let bestD = 4.0;
      for (const door of this.roomState.doors) {
        const dc = gridToWorld(door.gx, door.gz);
        const d = Math.hypot(dc.x - px, dc.z - pz);
        if (d < bestD) {
          bestD = d;
          best = dc;
        }
      }
      return best;
    }
    if (actionLabel.startsWith('Unlocking')) {
      let best: { x: number; z: number } | null = null;
      let bestD = 5.0;
      for (const g of this.roomState.exitGates) {
        const d = Math.hypot(g.x - px, g.z - pz);
        if (d < bestD) {
          bestD = d;
          best = { x: g.x, z: g.z };
        }
      }
      return best;
    }
    return null;
  }

  private computePrompt(local: PlayerState): string | null {
    if (!this.map || !this.roomState || local.status !== 'alive') return null;

    // 1. Rescue Chaired Teammate (Hold)
    for (const ch of this.roomState.chairs) {
      if (ch.occupantId && Math.hypot(ch.x - this.pos.x, ch.z - this.pos.z) < 2.8) {
        return '[HOLD E] Rescue Teammate from Blood Chair!';
      }
    }

    // 2. Revive Knocked-Down (0 Heart) Teammate! (Hold)
    for (const p of this.roomState.players) {
      if (
        p.id !== local.id &&
        p.status === 'downed' &&
        Math.hypot(p.x - this.pos.x, p.z - this.pos.z) < 2.7
      ) {
        return `[HOLD E] Revive ${p.name} (Knocked Down!)`;
      }
    }

    // 3. Slam Upright Pallet
    for (const pl of this.roomState.pallets) {
      if (pl.state === 'upright' && Math.hypot(pl.x - this.pos.x, pl.z - this.pos.z) < 2.7) {
        return '[E] Slam Wooden Pallet!';
      }
    }

    // 4. Cleanse Cursed Shrine (Hold)
    for (const sh of this.roomState.shrines) {
      if (!sh.completed && Math.hypot(sh.x - this.pos.x, sh.z - this.pos.z) < 2.9) {
        if ((local.shockTimer ?? 0) > 0) {
          return `⚡ ELECTROCUTED! Cannot decode (${local.shockTimer.toFixed(1)}s)`;
        }
        return `[HOLD E] Cleanse Cursed Shrine (${Math.round(sh.progress)}%) — or Speak Scripture!`;
      }
    }

    // 5. Dual Exit Gates (Hold to unlock)
    for (const gate of this.roomState.exitGates) {
      if (Math.hypot(gate.x - this.pos.x, gate.z - this.pos.z) < 3.1) {
        if (gate.isOpen) return `[E] ESCAPE THROUGH ${gate.label.toUpperCase()}!`;
        if (this.roomState.gatesPowered) {
          if ((local.shockTimer ?? 0) > 0) {
            return `⚡ ELECTROCUTED! Cannot unlock (${local.shockTimer.toFixed(1)}s)`;
          }
          return `[HOLD E] Unlock ${gate.label} (${Math.round(gate.unlockProgress)}%)`;
        }
        const rem = Math.max(0, this.roomState.shrinesRequired - this.roomState.shrinesCompleted);
        return `${gate.label} Locked — Cleanse ${rem} more Shrine(s)`;
      }
    }

    // 5b. Secret Escape Hatch
    if (this.roomState.hatch?.isOpen && Math.hypot(this.roomState.hatch.x - this.pos.x, this.roomState.hatch.z - this.pos.z) < 2.8) {
      return '[E] ESCAPE THROUGH SECRET HATCH!';
    }

    // 5c. Mystery Horror Chests (Hold)
    for (const ch of this.roomState.chests ?? []) {
      if (!ch.opened && Math.hypot(ch.x - this.pos.x, ch.z - this.pos.z) < 2.8) {
        return '[HOLD E] Open Mystery Chest';
      }
    }

    // 6. Doors (instant single press E / tap Hand!)
    for (const door of this.roomState.doors) {
      const dc = gridToWorld(door.gx, door.gz);
      if (Math.hypot(dc.x - this.pos.x, dc.z - this.pos.z) < 2.6) {
        return door.isOpen ? '[E] Close Door' : '[E] Open Door';
      }
    }

    // 7. Hiding Spots
    for (const spot of this.roomState.hidingSpots) {
      if (spot.occupantId) continue;
      if (Math.hypot(spot.x - this.pos.x, spot.z - this.pos.z) < 2.4) {
        if ((spot.type === 'locker' || spot.type === 'cabinet') && !spot.isOpen) {
          return `[E] Open ${spot.type}`;
        }
        return spot.type === 'table' ? '[E] Hide under Table' : `[E] Hide in ${spot.type}`;
      }
    }

    return null;
  }

  public dispose(): void {
    if (this.animFrameId !== null) cancelAnimationFrame(this.animFrameId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    document.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('mouseup', this.handleWindowMouseUp);
    this.renderer.domElement.removeEventListener('mousedown', this.handleCanvasMouseDown);
    this.exitPointerLock();
    this.envIbl.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
