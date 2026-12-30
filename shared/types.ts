export type LocationTheme = 'hospital' | 'school' | 'underground' | 'amusement_park';

export type VideoQuality = 'low' | 'medium' | 'high' | 'ultra';

/** Strictly 4 focused co-op survivor roles */
export type SurvivorRole = 'healer' | 'decoder' | 'rescuer' | 'support';

export interface AudioSettings {
  masterVolume: number; // 0..1
  musicVolume: number;  // 0..1
  sfxVolume: number;    // 0..1
  muted: boolean;
}

export interface GameSettings extends AudioSettings {
  videoQuality: VideoQuality;
}

export type CellType = 'wall' | 'floor' | 'exit';
export type SurfaceType = 'concrete' | 'tile' | 'wood' | 'metal' | 'grass' | 'mud' | 'water' | 'river';

export interface DoorData {
  id: string;
  gx: number;
  gz: number;
  orientation: 'ns' | 'ew';
  isOpen: boolean;
  isExitDoor?: boolean;
}

export interface HidingSpotData {
  id: string;
  type: 'locker' | 'table' | 'cabinet';
  x: number;
  z: number;
  rotation: number;
  occupantId: string | null;
  isOpen?: boolean;
}

export interface ShrineData {
  id: string;
  x: number;
  z: number;
  progress: number; // 0..100
  completed: boolean;
}

export interface PalletData {
  id: string;
  x: number;
  z: number;
  rotation: number;
  state: 'upright' | 'dropped' | 'broken';
}

export interface ChairData {
  id: string;
  x: number;
  z: number;
  rotation: number;
  occupantId: string | null;
}

export interface ExitGateData {
  id: string;
  label: string;
  x: number;
  z: number;
  gx: number;
  gz: number;
  unlockProgress: number; // 0..100
  isOpen: boolean;
}

export interface ChestData {
  id: string;
  x: number;
  z: number;
  rotation: number;
  opened: boolean;
  openProgress: number; // 0..100
}

export interface HatchData {
  x: number;
  z: number;
  revealed: boolean;
  isOpen: boolean;
}

export type SkillCheckOutcome = 'great' | 'good' | 'miss';

export type RoomKind = 'living' | 'bedroom' | 'music' | 'office' | 'dining' | 'comfort' | 'attic';

export interface TrapData {
  id: string;
  x: number;
  z: number;
  triggered: boolean;
}

export interface PropData {
  id: string;
  kind:
    | 'desk'
    | 'bed'
    | 'crate'
    | 'shelf'
    | 'barrel'
    | 'gurney'
    | 'bench'
    | 'sofa'
    | 'piano'
    | 'dining_table'
    | 'plant'
    | 'toilet'
    | 'sink'
    | 'chair';
  x: number;
  z: number;
  rotation: number;
  w: number;
  d: number;
  h: number;
}

export interface LightFixtureData {
  id: string;
  x: number;
  z: number;
  flickering: boolean;
  broken: boolean;
}

export interface GeneratedMap {
  seed: number;
  theme: LocationTheme;
  gridWidth: number;
  gridHeight: number;
  cellSize: number;
  grid: CellType[][]; // [gz][gx]
  surfaces: SurfaceType[][]; // [gz][gx]
  playerSpawns: { x: number; z: number }[];
  creatureSpawn: { x: number; z: number };
  exitPosition: { x: number; z: number; gx: number; gz: number };
  exitGates: ExitGateData[];
  doors: DoorData[];
  hidingSpots: HidingSpotData[];
  shrines: ShrineData[];
  pallets: PalletData[];
  chairs: ChairData[];
  chests: ChestData[];
  hatch: HatchData;
  traps: TrapData[];
  props: PropData[];
  lights: LightFixtureData[];
  shrinesRequired: number;
}

export type PlayerStatus = 'alive' | 'downed' | 'chaired' | 'eliminated' | 'escaped';

export interface PlayerState {
  id: string;
  name: string;
  isBot: boolean;
  role: SurvivorRole;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  /** 1-Heart health system: 1.0 = Full Heart, 0.5 = Half Heart (1st bonk), 0 = Knockdown (2nd bonk) */
  hearts: number;
  maxHearts: number;
  downedTimer: number; // seconds left while knocked down before auto-chair/bleedout
  chairId: string | null;
  chairTimer: number; // seconds remaining before elimination
  chairCount: number; // 3rd chair = instant elimination
  skillCooldown: number; // seconds remaining
  hitBoostTimer: number; // post-bonk adrenaline burst
  dazedTimer: number; // > 0 spins golden crown of daze stars above head!
  speedBoostTimer: number; // Support [Q] Wind of Grace movement speed boost
  decodeBoostTimer: number; // Decoder [Q] Sacred Focus decode speed boost
  shockTimer: number; // > 0 when electrocuted by a failed Shrine trigger wheel (2s decode lockout!)
  disconnected?: boolean; // true while player is refreshing / reconnecting
  actionLabel: string | null;
  actionProgress: number; // 0..100
  isRunning: boolean;
  isCrouching: boolean;
  flashlightOn: boolean;
  isHiding: boolean;
  hidingSpotId: string | null;
  status: PlayerStatus;
  score: number;
  isHost: boolean;
  color: string;
}

export type CreatureBehavior = 'patrol' | 'investigate' | 'chase' | 'search' | 'retreat' | 'mimic' | 'stunned' | 'break_pallet';
export type MimicMode = 'none' | 'human' | 'cat' | 'dog';

export interface CreatureState {
  x: number;
  z: number;
  yaw: number;
  behavior: CreatureBehavior;
  mimicMode: MimicMode;
  targetPlayerId: string | null;
  speed: number;
  alertLevel: number; // 0..1
  stunTimer: number;
  attackCooldown: number;
  revealTimer: number; // > 0 shows RED through-wall silhouette when any survivor spots the Entity!
}

export type ScoutFamiliarKind = 'owl' | 'bat';
export type ScoutBehavior = 'perched' | 'flying' | 'hopping' | 'spotting' | 'returning';

export interface ScoutFamiliarState {
  active: boolean;
  kind: ScoutFamiliarKind; // 'owl' for outdoor (amusement_park), 'bat' for indoor (hospital/school/underground)
  x: number;
  y: number;
  z: number;
  yaw: number;
  behavior: ScoutBehavior;
  spottedPlayerId: string | null;
  spotTimer: number;
}

export type RoomPhase = 'lobby' | 'loading' | 'playing' | 'ended';
export type MatchOutcome = 'survivor_victory' | 'entity_victory' | 'draw' | null;
export type SkillVfxKind = 'heal' | 'speed' | 'decode' | 'stun' | 'bonk';

export interface GameEventPayload {
  id: string;
  type:
    | 'power_outage'
    | 'power_restored'
    | 'scary_sound'
    | 'player_hit'
    | 'player_downed'
    | 'player_revived'
    | 'player_chaired'
    | 'player_rescued'
    | 'player_eliminated'
    | 'player_escaped'
    | 'shrine_completed'
    | 'gates_powered'
    | 'gate_opened'
    | 'door_toggle'
    | 'pallet_dropped'
    | 'pallet_stun'
    | 'hiding_checked'
    | 'creature_repelled'
    | 'skill_used'
    | 'trap_triggered'
    | 'mimic_reveal'
    | 'chest_opened'
    | 'chest_trap'
    | 'hatch_revealed'
    | 'hatch_opened'
    | 'skill_check_great'
    | 'skill_check_miss'
    | 'entity_blinded'
    | 'help_ping'
    | 'scout_summoned'
    | 'scout_spotted'
    | 'time_up';
  x?: number;
  z?: number;
  message?: string;
  sound?: string;
  playerId?: string;
  vfx?: SkillVfxKind;
  timestamp: number;
}

export interface RoomStatePayload {
  code: string;
  phase: RoomPhase;
  outcome: MatchOutcome;
  theme: LocationTheme;
  mapSeed: number;
  isMatchmaking?: boolean;
  matchmakingCountdown?: number;
  roundDuration: number;
  timeRemaining: number;
  startCountdown?: number;
  endedByTimeout?: boolean;
  readyCount?: number;
  humanTotal?: number;
  powerOutage: boolean;
  shrinesCompleted: number;
  shrinesRequired: number;
  gatesPowered: boolean;
  players: PlayerState[];
  creature: CreatureState;
  scout: ScoutFamiliarState;
  doors: DoorData[];
  hidingSpots: HidingSpotData[];
  shrines: ShrineData[];
  pallets: PalletData[];
  chairs: ChairData[];
  chests: ChestData[];
  hatch: HatchData;
  exitGates: ExitGateData[];
  traps: TrapData[];
}

export interface PlayerInputPayload {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  isRunning: boolean;
  isCrouching: boolean;
  flashlightOn: boolean;
  isHoldingInteract?: boolean;
}
