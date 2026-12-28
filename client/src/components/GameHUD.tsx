import React, { useEffect, useRef, useState } from 'react';
import {
  Flashlight,
  Clock,
  Eye,
  Hand,
  Zap,
  Mic,
  MicOff,
  BookOpen,
  Heart,
  Footprints,
  Droplets,
  User,
  Skull,
  ShieldCheck,
  Sparkles,
  Wind,
  AlertTriangle,
  Play,
  Settings,
  LogOut,
  Pause,
  Wifi,
  Megaphone,
} from 'lucide-react';
import { GeneratedMap, LocationTheme, RoomStatePayload, SkillCheckOutcome } from '@shared/types';
import { SURVIVOR_ROLES } from '@shared/roles';
import { BibleVerse } from '@shared/bibleVerses';
import { worldToGrid } from '@shared/mapGenerator';
import { soundEngine } from '../audio/SoundEngine';
import { createMonsterFaceTexture } from '../game/ProceduralTextures';
import type { PlayerVitals } from '../game/HorrorScene';

let cachedEntityFaceUrl: string | null = null;
function getEntityFaceDataUrl(): string {
  if (cachedEntityFaceUrl) return cachedEntityFaceUrl;
  try {
    const tex = createMonsterFaceTexture();
    const img = tex.image as HTMLCanvasElement | undefined;
    if (img && typeof img.toDataURL === 'function') {
      cachedEntityFaceUrl = img.toDataURL('image/png');
      tex.dispose();
      return cachedEntityFaceUrl;
    }
  } catch {
    // fallback
  }
  return '/textures/monster-face.jpg';
}

interface GameHUDProps {
  room: RoomStatePayload;
  localId: string;
  map: GeneratedMap | null;
  vitals: PlayerVitals;
  prompt: string | null;
  flashlightOn: boolean;
  isPointerLocked: boolean;
  bannerMessage: string | null;
  isMobile: boolean;
  pingMs: number | null;
  activeVerse: BibleVerse | null;
  verseMatchedCount: number;
  verseMismatch: boolean;
  lastHeardWord: string;
  micStatus: 'off' | 'listening' | 'denied' | 'unsupported';
  micLevel: number;
  voiceMicOn?: boolean;
  ambientScareFlash?: boolean;
  bonkFlash?: boolean;
  timeUpJumpscare?: boolean;
  spectateLabel?: string | null;
  speakingIds?: string[];
  onEnableMic: () => void;
  onSkillCheck?: (outcome: SkillCheckOutcome) => void;
  onRequestLock: () => void;
  onJoystickMove: (x: number, y: number) => void;
  onLookDelta: (dx: number, dy: number) => void;
  onFreeLookChange?: (active: boolean) => void;
  onFreeLookDelta?: (dx: number, dy: number) => void;
  onToggleMobileRun: (running: boolean) => void;
  onToggleMobileCrouch: (crouching: boolean) => void;
  onInteract: () => void;
  onInteractStop?: () => void;
  onUseSkill: () => void;
  onCallHelp?: () => void;
  onToggleFlashlight: () => void;
  onCycleSpectator: () => void;
  onOpenSettings: () => void;
  onQuitGame: () => void;
}

const LOCATION_META: Record<
  LocationTheme,
  { title: string; radarFill: string; radarBorder: string; accent: string }
> = {
  hospital: {
    title: 'ST. JUDE HOSPITAL',
    radarFill: 'rgba(34, 150, 145, 0.32)',
    radarBorder: 'rgba(94, 234, 212, 0.45)',
    accent: 'text-teal-200',
  },
  school: {
    title: 'ABANDONED SCHOOL',
    radarFill: 'rgba(195, 145, 78, 0.32)',
    radarBorder: 'rgba(253, 224, 160, 0.45)',
    accent: 'text-amber-200',
  },
  underground: {
    title: 'UNDERGROUND TUNNELS',
    radarFill: 'rgba(180, 92, 68, 0.34)',
    radarBorder: 'rgba(248, 113, 113, 0.45)',
    accent: 'text-orange-200',
  },
  amusement_park: {
    title: 'AMUSEMENT PARK',
    radarFill: 'rgba(120, 145, 190, 0.3)',
    radarBorder: 'rgba(191, 219, 254, 0.45)',
    accent: 'text-sky-200',
  },
};

/** Crisp SVG 1-Heart Icon supporting Full (1.0), Half (0.5), and Empty/Knockdown (0.0) */
const SingleHeartIcon: React.FC<{ hearts: number; size?: number }> = ({ hearts, size = 20 }) => {
  const full = hearts >= 0.99;
  const half = hearts >= 0.4 && hearts < 0.99;
  const clipId = `half-heart-${size}-${Math.round(hearts * 10)}`;
  const path =
    'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z';
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="shrink-0">
      <defs>
        <clipPath id={clipId}>
          <rect x="0" y="0" width="12" height="24" />
        </clipPath>
      </defs>
      {/* Empty outline / dark background */}
      <path d={path} fill="rgba(24,24,27,0.75)" stroke="#71717a" strokeWidth="1.8" />
      {full && <path d={path} fill="#ef4444" stroke="#fca5a5" strokeWidth="1.2" />}
      {half && (
        <>
          <path d={path} fill="#ef4444" clipPath={`url(#${clipId})`} />
          <path d={path} fill="none" stroke="#fca5a5" strokeWidth="1.4" />
          <line x1="12" y1="5" x2="12" y2="21" stroke="#09090b" strokeWidth="1.4" />
        </>
      )}
    </svg>
  );
};

/** Frosted circular radar mini-map with Role-Colored Teammates, Shrines, Chairs, Gates & Spotted Entity */
const CircularRadar: React.FC<{
  map: GeneratedMap | null;
  room: RoomStatePayload;
  localId: string;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  fill: string;
  stroke: string;
  compact?: boolean;
}> = ({ map, room, localId, playerX, playerZ, playerYaw, fill, stroke, compact = false }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCacheRef = useRef<{ seed: number; canvas: HTMLCanvasElement } | null>(null);
  const lastDrawRef = useRef({ x: -999, z: -999, yaw: -999, t: 0 });

  useEffect(() => {
    const now = performance.now();
    const prev = lastDrawRef.current;
    if (
      now - prev.t < (compact ? 240 : 120) &&
      Math.hypot(playerX - prev.x, playerZ - prev.z) < 0.45 &&
      Math.abs(playerYaw - prev.yaw) < 0.12
    ) {
      return;
    }
    lastDrawRef.current = { x: playerX, z: playerZ, yaw: playerYaw, t: now };
    const canvas = canvasRef.current;
    if (!canvas || !map) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = canvas.width;
    const pad = 10;
    const cellW = (size - pad * 2) / map.gridWidth;
    const cellH = (size - pad * 2) / map.gridHeight;

    // Pre-render the static map layout ONCE onto an offscreen canvas (eliminates 2,500+ draw calls/sec on mobile!)
    if (!bgCacheRef.current || bgCacheRef.current.seed !== map.seed) {
      const off = document.createElement('canvas');
      off.width = size;
      off.height = size;
      const octx = off.getContext('2d');
      if (octx) {
        const bg = octx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
        bg.addColorStop(0, 'rgba(36, 46, 56, 0.52)');
        bg.addColorStop(1, 'rgba(10, 14, 18, 0.72)');
        octx.fillStyle = bg;
        octx.fillRect(0, 0, size, size);

        octx.fillStyle = fill;
        octx.strokeStyle = stroke;
        octx.lineWidth = 0.4;
        for (let gz = 0; gz < map.gridHeight; gz++) {
          for (let gx = 0; gx < map.gridWidth; gx++) {
            if (map.grid[gz][gx] !== 'wall') {
              octx.fillRect(pad + gx * cellW, pad + gz * cellH, cellW + 0.5, cellH + 0.5);
              if (!compact) {
                octx.strokeRect(pad + gx * cellW, pad + gz * cellH, cellW, cellH);
              }
            }
          }
        }
      }
      bgCacheRef.current = { seed: map.seed, canvas: off };
    }

    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(bgCacheRef.current.canvas, 0, 0);

    const toPx = (wx: number, wz: number) => {
      const g = worldToGrid(wx, wz);
      return { x: pad + (g.gx + 0.5) * cellW, y: pad + (g.gz + 0.5) * cellH };
    };

    // Cursed Shrines
    for (const sh of room.shrines) {
      const pt = toPx(sh.x, sh.z);
      ctx.fillStyle = sh.completed ? '#34d399' : sh.progress > 0 ? '#fbbf24' : '#cbd5e1';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Dual Exit Gates
    for (const gate of room.exitGates) {
      const pt = toPx(gate.x, gate.z);
      ctx.fillStyle = gate.isOpen ? '#34d399' : room.gatesPowered ? '#f59e0b' : '#71717a';
      ctx.fillRect(pt.x - 3, pt.y - 3, 6, 6);
    }

    // Teammates rendered in their exact Role Color (pulsing red ring if Downed or Chaired!)
    for (const p of room.players) {
      if (p.id === localId || p.status === 'eliminated' || p.status === 'escaped') continue;
      const ppt = toPx(p.x, p.z);
      const urgent = p.status === 'downed' || p.status === 'chaired';
      if (urgent) {
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(ppt.x, ppt.y, 4.8, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = urgent ? '#ef4444' : SURVIVOR_ROLES[p.role].color;
      ctx.beginPath();
      ctx.arc(ppt.x, ppt.y, 2.9, 0, Math.PI * 2);
      ctx.fill();
    }

    // Entity Red Dot (visible whenever any survivor spots the Entity!)
    if (room.creature.revealTimer > 0) {
      const cpt = toPx(room.creature.x, room.creature.z);
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cpt.x, cpt.y, 5.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ff1e2d';
      ctx.beginPath();
      ctx.arc(cpt.x, cpt.y, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Local Player cone + white arrow
    const me = toPx(playerX, playerZ);
    ctx.save();
    ctx.translate(me.x, me.y);
    ctx.rotate(-playerYaw);

    const cone = ctx.createRadialGradient(0, 0, 1, 0, -14, 24);
    cone.addColorStop(0, 'rgba(255,255,255,0.45)');
    cone.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-14, -26);
    ctx.lineTo(14, -26);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -5);
    ctx.lineTo(3.5, 4);
    ctx.lineTo(0, 2);
    ctx.lineTo(-3.5, 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }, [map, room, localId, playerX, playerZ, playerYaw, fill, stroke]);

  return (
    <div
      className={`relative rounded-full overflow-hidden border border-white/25 shadow-[0_0_20px_rgba(0,0,0,0.65)] bg-black/75 ${
        compact ? 'w-[62px] h-[62px]' : 'w-24 h-24 sm:w-28 sm:h-28'
      }`}
    >
      <canvas ref={canvasRef} width={116} height={116} className="w-full h-full" />
    </div>
  );
};

export const GameHUD: React.FC<GameHUDProps> = ({
  room,
  localId,
  map,
  vitals,
  prompt,
  flashlightOn,
  isPointerLocked,
  bannerMessage,
  isMobile,
  pingMs,
  activeVerse,
  verseMatchedCount,
  verseMismatch,
  lastHeardWord,
  micStatus,
  micLevel,
  voiceMicOn = false,
  ambientScareFlash = false,
  bonkFlash = false,
  timeUpJumpscare = false,
  spectateLabel = null,
  speakingIds = [],
  onEnableMic,
  onSkillCheck,
  onRequestLock,
  onJoystickMove,
  onLookDelta,
  onFreeLookChange,
  onFreeLookDelta,
  onToggleMobileRun,
  onToggleMobileCrouch,
  onInteract,
  onInteractStop,
  onUseSkill,
  onCallHelp,
  onToggleFlashlight,
  onCycleSpectator,
  onOpenSettings,
  onQuitGame,
}) => {
  const local = room.players.find((p) => p.id === localId);
  const roleInfo = local ? SURVIVOR_ROLES[local.role] : SURVIVOR_ROLES.decoder;
  const meta = LOCATION_META[room.theme] || LOCATION_META.hospital;

  const mins = Math.floor(room.timeRemaining / 60);
  const secs = Math.floor(room.timeRemaining % 60);
  const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const distToCreature = local
    ? Math.hypot(room.creature.x - local.x, room.creature.z - local.z)
    : 99;
  const isRetreating = room.creature.behavior === 'retreat' || room.creature.stunTimer > 0;
  // NEVER flash red danger/heartbeat when the Entity is chasing or catching ANOTHER teammate across the map!
  const isChasingMe =
    !isRetreating &&
    room.creature.behavior === 'chase' &&
    room.creature.targetPlayerId === localId;
  const inDanger =
    !isRetreating &&
    (local?.status === 'alive' || local?.status === 'downed') &&
    (isChasingMe || distToCreature < 11.5);

  const heartbeatTier: 'QUIET' | 'FAINT' | 'CLOSE' | 'RUN!' =
    isRetreating ||
    (local?.status !== 'alive' && local?.status !== 'downed') ||
    distToCreature > 24
      ? 'QUIET'
      : distToCreature > 16
      ? 'FAINT'
      : distToCreature > 9.5
      ? 'CLOSE'
      : 'RUN!';
  const pulseMs =
    heartbeatTier === 'RUN!'
      ? '0.42s'
      : heartbeatTier === 'CLOSE'
      ? '0.68s'
      : heartbeatTier === 'FAINT'
      ? '1.15s'
      : '2.4s';

  const shrinesRemaining = Math.max(0, room.shrinesRequired - room.shrinesCompleted);
  const anyGateOpen = room.exitGates.some((g) => g.isOpen);
  const verseWords = activeVerse ? activeVerse.text.split(/\s+/) : [];

  const skillReady = (local?.skillCooldown ?? 0) <= 0.05;
  const skillLabel = roleInfo.skillName.split(' ')[0].toUpperCase();

  // 5-second match start countdown visual & audio cue
  const countdownNum = Math.ceil(room.startCountdown ?? 0);
  const prevCountdownRef = useRef<number>(0);

  useEffect(() => {
    const prev = prevCountdownRef.current;
    if (countdownNum > 0 && countdownNum !== prev) {
      soundEngine.playCountdownTick(false);
    } else if (prev > 0 && countdownNum === 0) {
      soundEngine.playCountdownTick(true);
    }
    prevCountdownRef.current = countdownNum;
  }, [countdownNum]);

  // Mobile joystick & look state
  const [joyOffset, setJoyOffset] = useState({ x: 0, y: 0 });
  const [joyActive, setJoyActive] = useState(false);
  const [joyOrigin, setJoyOrigin] = useState<{ x: number; y: number } | null>(null);
  const [mobileRunActive, setMobileRunActive] = useState(false);
  const [mobileCrouchActive, setMobileCrouchActive] = useState(false);
  const [mobilePauseOpen, setMobilePauseOpen] = useState(false);
  const [desktopPauseOpen, setDesktopPauseOpen] = useState(false);
  const [helpPingCd, setHelpPingCd] = useState(0);
  const wasPointerLockedRef = useRef(false);
  const [smoothActionProg, setSmoothActionProg] = useState(0);
  const smoothActionRef = useRef({ label: null as string | null, value: 0, target: 0 });
  const [holdingInteractUi, setHoldingInteractUi] = useState(false);
  const holdingInteractRef = useRef(false);

  // PC Pause Handling: NEVER auto-pause after countdown! Only pause when ESC is pressed or pointer lock is exited after playing.
  useEffect(() => {
    if (isMobile) return;
    if (isPointerLocked) {
      wasPointerLockedRef.current = true;
      setDesktopPauseOpen(false);
    } else if (wasPointerLockedRef.current && countdownNum <= 0 && (local?.status === 'alive' || local?.status === 'downed')) {
      wasPointerLockedRef.current = false;
      setDesktopPauseOpen(true);
    }
  }, [isMobile, isPointerLocked, countdownNum, local?.status]);

  useEffect(() => {
    if (isMobile) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.code === 'Escape' && !e.repeat && countdownNum <= 0) {
        if (!document.pointerLockElement) {
          setDesktopPauseOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isMobile, countdownNum]);

  // 4s cooldown tick for the Blood Chair "NEED HELP!" distress button
  useEffect(() => {
    if (helpPingCd <= 0) return;
    const id = window.setInterval(() => {
      setHelpPingCd((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [helpPingCd > 0]);

  const handlePressCallHelp = () => {
    if (helpPingCd > 0) return;
    setHelpPingCd(4);
    onCallHelp?.();
  };

  useEffect(() => {
    if (isMobile || local?.status !== 'chaired') return;
    const onKeyH = (e: KeyboardEvent) => {
      if (e.code === 'KeyH' && !e.repeat) {
        handlePressCallHelp();
      }
    };
    window.addEventListener('keydown', onKeyH);
    return () => window.removeEventListener('keydown', onKeyH);
  }, [isMobile, local?.status, helpPingCd]);

  // Smooth 60 FPS decimal interpolation for Decoding / Rescuing / Reviving / Gate / Chest progress bar!
  const activeActionLabel = local?.status === 'alive' ? local.actionLabel : null;
  const activeActionTarget = local?.status === 'alive' ? local.actionProgress : 0;
  useEffect(() => {
    if (!activeActionLabel) {
      smoothActionRef.current = { label: null, value: 0, target: 0 };
      setSmoothActionProg(0);
      return;
    }
    if (smoothActionRef.current.label !== activeActionLabel) {
      smoothActionRef.current = { label: activeActionLabel, value: activeActionTarget, target: activeActionTarget };
      setSmoothActionProg(activeActionTarget);
    } else {
      smoothActionRef.current.target = activeActionTarget;
    }
  }, [activeActionLabel, activeActionTarget]);

  useEffect(() => {
    if (!activeActionLabel) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const st = smoothActionRef.current;
      // Gently anticipate & glide toward latest server decimal target so progress ALWAYS feels fluid!
      const diff = st.target - st.value;
      if (Math.abs(diff) > 12) {
        st.value = st.target;
      } else if (diff > 0.01) {
        st.value = Math.min(100, st.value + diff * Math.min(1, dt * 11));
      } else if (diff < -0.5) {
        st.value = Math.max(0, st.value + diff * Math.min(1, dt * 14));
      } else if (st.target < 99.8) {
        // Tiny continuous creep (capped at +0.6% ahead of last snapshot) so bar never appears frozen between ticks
        st.value = Math.min(Math.min(100, st.target + 0.6), st.value + dt * 1.4);
      }
      setSmoothActionProg(st.value);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [activeActionLabel]);
  const [eyeFreeLookActive, setEyeFreeLookActive] = useState(false);
  const eyeTouchId = useRef<number | null>(null);
  const eyeLastPos = useRef({ x: 0, y: 0 });
  const eyeMouseDragging = useRef(false);

  const handleEyeTouchStart = (e: React.TouchEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const t = e.changedTouches[0];
    if (!t) return;
    eyeTouchId.current = t.identifier;
    eyeLastPos.current = { x: t.clientX, y: t.clientY };
    setEyeFreeLookActive(true);
    onFreeLookChange?.(true);
  };

  const handleEyeTouchMove = (e: React.TouchEvent) => {
    e.preventDefault();
    e.stopPropagation();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === eyeTouchId.current) {
        const dx = t.clientX - eyeLastPos.current.x;
        const dy = t.clientY - eyeLastPos.current.y;
        eyeLastPos.current = { x: t.clientX, y: t.clientY };
        onFreeLookDelta?.(dx, dy);
      }
    }
  };

  const handleEyeTouchEnd = (e: React.TouchEvent) => {
    e.preventDefault();
    e.stopPropagation();
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === eyeTouchId.current) {
        eyeTouchId.current = null;
        setEyeFreeLookActive(false);
        onFreeLookChange?.(false);
      }
    }
  };

  const handleEyeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    eyeMouseDragging.current = true;
    eyeLastPos.current = { x: e.clientX, y: e.clientY };
    setEyeFreeLookActive(true);
    onFreeLookChange?.(true);
    const onMove = (me: MouseEvent) => {
      if (!eyeMouseDragging.current) return;
      const dx = me.clientX - eyeLastPos.current.x;
      const dy = me.clientY - eyeLastPos.current.y;
      eyeLastPos.current = { x: me.clientX, y: me.clientY };
      onFreeLookDelta?.(dx, dy);
    };
    const onUp = () => {
      eyeMouseDragging.current = false;
      setEyeFreeLookActive(false);
      onFreeLookChange?.(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startHoldInteract = () => {
    if (holdingInteractRef.current) return;
    holdingInteractRef.current = true;
    setHoldingInteractUi(true);
    onInteract();
  };

  const stopHoldInteract = () => {
    // If the calibration wheel is showing, stopping decoding (releasing Hand/E) evaluates the RED stop zone!
    if (skillCheckRef.current) {
      triggerSkillCheckAttempt(false);
    }
    if (!holdingInteractRef.current) return;
    holdingInteractRef.current = false;
    setHoldingInteractUi(false);
    onInteractStop?.();
  };

  const formatOneLineAction = (raw: string | null): string => {
    if (!raw) return '';
    const isHold = /^\[HOLD E\]/i.test(raw);
    const cleaned = raw
      .replace(/^\[(HOLD )?E\]\s*/i, '')
      .replace(/\s*—\s*or Speak Scripture!?/i, '')
      .replace(/from Blood Chair!?/i, '')
      .replace(/\(Knocked Down!\)/i, '')
      .replace(/Cleanse Cursed Shrine/i, 'Decode Shrine')
      .replace(/Slam Wooden Pallet!?/i, 'Slam Pallet')
      .replace(/Open Mystery Chest/i, 'Open Chest')
      .trim();
    const prefix = isHold ? (isMobile ? 'Hold' : 'Hold [E]') : isMobile ? 'Tap' : '[E]';
    return `${prefix} • ${cleaned}`;
  };

  // Automatically turn OFF the mobile Run button when stamina runs out!
  useEffect(() => {
    if (isMobile && mobileRunActive && (vitals.isExhausted || vitals.stamina <= 2)) {
      setMobileRunActive(false);
      onToggleMobileRun(false);
    }
  }, [isMobile, mobileRunActive, vitals.isExhausted, vitals.stamina, onToggleMobileRun]);

  // Release-to-Stop Calibration Wheel (triggers while decoding a Shrine or unlocking a Gate!)
  // Stopping decoding (releasing Hand / E) while the needle is in the RED zone passes silently without alerting the Entity!
  const isCalibrating =
    local?.status === 'alive' &&
    Boolean(local.actionLabel) &&
    (local.actionLabel!.startsWith('Cleansing') || local.actionLabel!.startsWith('Unlocking'));

  const [skillCheck, setSkillCheck] = useState<{
    angle: number; // 0..360 current needle angle
    zoneStart: number; // start of RED safe stop zone
    zoneSize: number; // total RED safe stop zone size (64 deg)
    greatStart: number; // center bullseye inside RED zone (18 deg)
    greatSize: number;
  } | null>(null);
  const skillCheckRef = useRef(skillCheck);
  skillCheckRef.current = skillCheck;

  const triggerSkillCheckAttempt = (alsoStopDecoding = true) => {
    const sc = skillCheckRef.current;
    if (!sc) return;
    skillCheckRef.current = null;
    setSkillCheck(null);
    let outcome: SkillCheckOutcome = 'miss';
    if (sc.angle >= sc.greatStart && sc.angle <= sc.greatStart + sc.greatSize) {
      outcome = 'great';
    } else if (sc.angle >= sc.zoneStart && sc.angle <= sc.zoneStart + sc.zoneSize) {
      outcome = 'good';
    }
    soundEngine.playSkillCheck(outcome);
    onSkillCheck?.(outcome);
    if (alsoStopDecoding && holdingInteractRef.current) {
      holdingInteractRef.current = false;
      setHoldingInteractUi(false);
      onInteractStop?.();
    }
  };

  useEffect(() => {
    if (!isCalibrating) {
      // If the player stopped decoding while the wheel was active (e.g., released E or walked away), evaluate it now!
      if (skillCheckRef.current) {
        triggerSkillCheckAttempt(false);
      }
      return;
    }
    let timerId: number | null = null;
    const scheduleNext = () => {
      const delay = 9500 + Math.random() * 5500;
      timerId = window.setTimeout(() => {
        if (!skillCheckRef.current) {
          const zoneStart = 115 + Math.floor(Math.random() * 140);
          setSkillCheck({
            angle: 0,
            zoneStart,
            zoneSize: 64,
            greatStart: zoneStart + 23,
            greatSize: 18,
          });
        }
        scheduleNext();
      }, delay);
    };
    scheduleNext();
    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [isCalibrating]);

  useEffect(() => {
    if (!skillCheck) return;
    let raf = 0;
    let last = performance.now();
    let active = true;
    const step = (now: number) => {
      if (!active) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const cur = skillCheckRef.current;
      if (!cur) return;
      const nextAngle = cur.angle + dt * 215; // smooth ~1.67s sweep so stopping in RED is fair on mobile & PC
      if (nextAngle >= 360) {
        skillCheckRef.current = null;
        setSkillCheck(null);
        soundEngine.playSkillCheck('miss');
        onSkillCheck?.('miss');
        return;
      }
      const updated = { ...cur, angle: nextAngle };
      skillCheckRef.current = updated;
      setSkillCheck(updated);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        triggerSkillCheckAttempt(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyE' && skillCheckRef.current) {
        // Releasing [E] (stopping decoding) evaluates the RED stop zone!
        triggerSkillCheckAttempt(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      active = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [Boolean(skillCheck)]);
  const joyTouchId = useRef<number | null>(null);
  const joyCenter = useRef({ x: 0, y: 0 });
  const lookTouchId = useRef<number | null>(null);
  const lastLook = useRef({ x: 0, y: 0 });
  const canMove = local?.status === 'alive' || local?.status === 'downed';

  const isTouchStillActive = (touches: React.TouchList | TouchList, id: number | null): boolean => {
    if (id === null) return false;
    for (let i = 0; i < touches.length; i++) {
      if (touches[i].identifier === id) return true;
    }
    return false;
  };

  const resetAllTouchControls = () => {
    joyTouchId.current = null;
    lookTouchId.current = null;
    eyeTouchId.current = null;
    setJoyOffset({ x: 0, y: 0 });
    setJoyOrigin(null);
    setJoyActive(false);
    setEyeFreeLookActive(false);
    onFreeLookChange?.(false);
    onJoystickMove(0, 0);
    if (holdingInteractRef.current) {
      holdingInteractRef.current = false;
      setHoldingInteractUi(false);
      onInteractStop?.();
    }
  };

  // CRITICAL: Reset stuck touch IDs whenever player status transitions (e.g. chaired -> rescued!),
  // because unmounting the touch divs while a finger is down skips onTouchEnd and would permanently jam joyTouchId!
  const localStatus = local?.status ?? null;
  useEffect(() => {
    if (!isMobile) return;
    resetAllTouchControls();
    if (localStatus !== 'alive') {
      setMobileRunActive(false);
      setMobileCrouchActive(false);
      onToggleMobileRun(false);
      onToggleMobileCrouch(false);
    }
  }, [isMobile, canMove, localStatus, mobilePauseOpen, timeUpJumpscare]);

  // Global mobile touch-end/cancel/blur failsafe so OS gesture interruptions NEVER leave joystick or camera wedged!
  useEffect(() => {
    if (!isMobile) return;
    const handleGlobalTouchEnd = (ev: TouchEvent) => {
      if (joyTouchId.current !== null && !isTouchStillActive(ev.touches, joyTouchId.current)) {
        joyTouchId.current = null;
        setJoyOffset({ x: 0, y: 0 });
        setJoyOrigin(null);
        setJoyActive(false);
        onJoystickMove(0, 0);
      }
      if (lookTouchId.current !== null && !isTouchStillActive(ev.touches, lookTouchId.current)) {
        lookTouchId.current = null;
      }
      if (eyeTouchId.current !== null && !isTouchStillActive(ev.touches, eyeTouchId.current)) {
        eyeTouchId.current = null;
        setEyeFreeLookActive(false);
        onFreeLookChange?.(false);
      }
    };
    const handleVisibilityOrBlur = () => {
      resetAllTouchControls();
    };
    window.addEventListener('touchend', handleGlobalTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleGlobalTouchEnd, { passive: true });
    window.addEventListener('blur', handleVisibilityOrBlur);
    document.addEventListener('visibilitychange', handleVisibilityOrBlur);
    return () => {
      window.removeEventListener('touchend', handleGlobalTouchEnd);
      window.removeEventListener('touchcancel', handleGlobalTouchEnd);
      window.removeEventListener('blur', handleVisibilityOrBlur);
      document.removeEventListener('visibilitychange', handleVisibilityOrBlur);
    };
  }, [isMobile]);

  const handleJoyStart = (e: React.TouchEvent) => {
    // Auto-heal stale joyTouchId if the previous touch is no longer physically on screen!
    if (joyTouchId.current !== null && !isTouchStillActive(e.touches, joyTouchId.current)) {
      joyTouchId.current = null;
    }
    if (joyTouchId.current !== null) return;
    const t = e.changedTouches[0];
    if (!t) return;
    joyTouchId.current = t.identifier;
    joyCenter.current = { x: t.clientX, y: t.clientY };
    setJoyOrigin({ x: t.clientX, y: t.clientY });
    setJoyOffset({ x: 0, y: 0 });
    setJoyActive(true);
  };

  const handleJoyMove = (e: React.TouchEvent) => {
    if (joyTouchId.current === null) return;
    let t: React.Touch | null = null;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === joyTouchId.current) {
        t = e.changedTouches[i];
        break;
      }
    }
    if (!t) {
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i].identifier === joyTouchId.current) {
          t = e.touches[i];
          break;
        }
      }
    }
    if (!t) return;
    const dx = t.clientX - joyCenter.current.x;
    const dy = t.clientY - joyCenter.current.y;
    const maxR = 38;
    const dist = Math.hypot(dx, dy);
    const clamped = dist > maxR ? maxR / dist : 1;
    const ox = dx * clamped;
    const oy = dy * clamped;
    setJoyOffset({ x: ox, y: oy });
    onJoystickMove(ox / maxR, oy / maxR);
  };

  const handleJoyEnd = (e: React.TouchEvent) => {
    let ended = false;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === joyTouchId.current) {
        ended = true;
        break;
      }
    }
    if (ended || (joyTouchId.current !== null && !isTouchStillActive(e.touches, joyTouchId.current))) {
      joyTouchId.current = null;
      setJoyOffset({ x: 0, y: 0 });
      setJoyOrigin(null);
      setJoyActive(false);
      onJoystickMove(0, 0);
    }
  };

  const handleLookStart = (e: React.TouchEvent) => {
    if (lookTouchId.current !== null && !isTouchStillActive(e.touches, lookTouchId.current)) {
      lookTouchId.current = null;
    }
    if (lookTouchId.current !== null) return;
    const t = e.changedTouches[0];
    if (!t) return;
    lookTouchId.current = t.identifier;
    lastLook.current = { x: t.clientX, y: t.clientY };
  };

  const handleLookMove = (e: React.TouchEvent) => {
    if (lookTouchId.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === lookTouchId.current) {
        const dx = t.clientX - lastLook.current.x;
        const dy = t.clientY - lastLook.current.y;
        lastLook.current = { x: t.clientX, y: t.clientY };
        onLookDelta(dx * 1.55, dy * 1.55);
      }
    }
  };

  const handleLookEnd = (e: React.TouchEvent) => {
    let ended = false;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === lookTouchId.current) {
        ended = true;
        break;
      }
    }
    if (ended || (lookTouchId.current !== null && !isTouchStillActive(e.touches, lookTouchId.current))) {
      lookTouchId.current = null;
    }
  };

  return (
    <div
      className="fixed inset-0 z-10 pointer-events-none select-none"
      style={{ touchAction: 'none' }}
    >
      {/* Deeper creepy atmospheric horror vignette */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 48%, transparent 44%, rgba(0,0,0,0.42) 78%, rgba(0,0,0,0.84) 100%)',
        }}
      />

      {/* Entity Bonk Blood-Splatter Hit Flash */}
      {bonkFlash && (
        <div
          className="fixed inset-0 z-40 pointer-events-none transition-opacity duration-200"
          style={{
            background:
              'radial-gradient(circle, rgba(220,38,38,0.18) 25%, rgba(153,27,27,0.72) 75%, rgba(69,10,10,0.94) 100%)',
          }}
        />
      )}

      {/* Post-1st-Bonk Adrenaline Escape Speed Surge Edge Glow */}
      {local && local.status === 'alive' && local.hitBoostTimer > 0 && (
        <div
          className="fixed inset-0 z-10 pointer-events-none animate-adrenaline"
          style={{
            background:
              'radial-gradient(circle, transparent 54%, rgba(251, 191, 36, 0.22) 82%, rgba(239, 68, 68, 0.42) 100%)',
          }}
        />
      )}

      {/* 5-SECOND MATCH START COUNTDOWN: Clean pure white numbers 5 -> 1 ONLY (no card, no tips!) */}
      {countdownNum > 0 && !timeUpJumpscare && (
        <div className="fixed inset-0 z-30 pointer-events-none flex items-center justify-center">
          <div
            key={countdownNum}
            className="animate-countdown-pop font-horror text-7xl sm:text-9xl font-black text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.95)] leading-none select-none"
          >
            {countdownNum}
          </div>
        </div>
      )}

      {/* GLOBAL "TIME'S UP — YOU ALL GET KILLED" FULL-SCREEN JUMPSCARE */}
      {timeUpJumpscare && (
        <div className="fixed inset-0 z-50 pointer-events-none flex flex-col items-center justify-center bg-black/80 overflow-hidden">
          <img
            src={getEntityFaceDataUrl()}
            alt="The Entity"
            className="absolute inset-0 w-full h-full object-cover opacity-90 contrast-135 saturate-125 scale-105 animate-pulse"
          />
          <div
            className="absolute inset-0 animate-vignette"
            style={{
              background:
                'radial-gradient(circle, rgba(185,28,28,0.28) 25%, rgba(69,10,10,0.92) 90%)',
            }}
          />
          <div className="relative z-10 text-center px-4 drop-shadow-[0_6px_30px_rgba(0,0,0,0.98)]">
            <h2 className="font-horror text-4xl sm:text-7xl font-black tracking-[0.2em] text-red-500 animate-pulse">
              TIME&apos;S UP
            </h2>
            <p className="font-horror text-lg sm:text-3xl font-extrabold tracking-[0.22em] text-red-100 uppercase mt-2">
              YOU ALL GET KILLED
            </p>
          </div>
        </div>
      )}

      {/* Ambient Subliminal Jump-Scare Flash */}
      {ambientScareFlash && (
        <div className="fixed inset-0 z-40 pointer-events-none flex items-center justify-center bg-black/55">
          <img
            src={getEntityFaceDataUrl()}
            alt=""
            className="w-full h-full object-cover opacity-65 contrast-135 saturate-125 scale-105"
          />
        </div>
      )}

      {/* Injured (1/2 Heart) / Danger Vignette */}
      {(inDanger || (local && local.hearts <= 0.5 && canMove)) && (
        <div
          className="absolute inset-0 pointer-events-none animate-vignette"
          style={{
            background:
              'radial-gradient(circle, transparent 42%, rgba(153, 27, 27, 0.44) 84%, rgba(69, 10, 10, 0.84) 100%)',
          }}
        />
      )}

      {/* ==================== TOP BAR ==================== */}
      <div
        className={`relative z-20 safe-area-hud flex items-start justify-between gap-1.5 ${
          isMobile ? 'px-2 pt-1' : 'px-4 sm:px-6 pt-3 gap-3'
        }`}
      >
        {/* TOP-LEFT: Circular Mini-Map Radar + Mobile Pause Button */}
        <div className="flex flex-col items-start gap-0.5 shrink-0">
          <div
            className={`flex items-center gap-1 font-mono-hud text-zinc-300/90 ${
              isMobile ? 'text-[8px]' : 'text-[10px] gap-2 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]'
            }`}
          >
            {isMobile ? (
              <button
                type="button"
                onClick={() => setMobilePauseOpen(true)}
                className="pointer-events-auto inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-black/75 border border-white/25 text-zinc-100 text-[8px] font-bold uppercase cursor-pointer active:scale-95"
              >
                <Pause className="w-2 h-2" /> Menu
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setDesktopPauseOpen(true)}
                className="pointer-events-auto hidden sm:inline hover:text-white cursor-pointer"
              >
                [ESC] Menu
              </button>
            )}
            <span className={`font-bold tracking-wider truncate max-w-[78px] sm:max-w-none ${meta.accent}`}>
              {meta.title}
            </span>
            <span className="inline-flex items-center gap-0.5 text-zinc-200">
              <Clock className="w-2 h-2 sm:w-3 sm:h-3 text-red-400" />
              {timeStr}
            </span>
            {pingMs !== null && (
              <span
                className={`inline-flex items-center gap-0.5 font-mono-hud font-bold ${
                  pingMs <= 80
                    ? 'text-emerald-400'
                    : pingMs <= 160
                    ? 'text-amber-300'
                    : 'text-red-400'
                }`}
              >
                <Wifi className="w-2 h-2 sm:w-3 sm:h-3" />
                {pingMs}ms
              </span>
            )}
          </div>
          <CircularRadar
            map={map}
            room={room}
            localId={localId}
            playerX={local?.x ?? 0}
            playerZ={local?.z ?? 0}
            playerYaw={local?.yaw ?? 0}
            fill={meta.radarFill}
            stroke={meta.radarBorder}
            compact={isMobile}
          />
        </div>

        {/* TOP-CENTER: Clean Objective, Status Pills & Notification Banner directly below Shrine Info */}
        <div
          className={`flex flex-col items-center text-center flex-1 min-w-0 max-w-[56%] sm:max-w-[46%] ${
            isMobile ? 'pt-0 gap-0.5' : 'pt-1 gap-1.5 drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)]'
          }`}
        >
          <div
            className={`flex items-center gap-1 rounded-full bg-black/80 border border-white/15 font-semibold text-zinc-100 whitespace-nowrap ${
              isMobile ? 'px-2 py-0.5 text-[8.5px]' : 'px-3.5 py-1 text-xs sm:text-sm gap-2.5'
            }`}
          >
            <span
              className={`rounded-full shadow-[0_0_10px_currentColor] shrink-0 ${
                isMobile ? 'w-2 h-2' : 'w-2.5 h-2.5'
              } ${
                anyGateOpen || room.hatch?.isOpen
                  ? 'bg-emerald-400 text-emerald-400'
                  : room.gatesPowered
                  ? 'bg-amber-400 text-amber-400'
                  : 'bg-lime-400 text-lime-400'
              }`}
            />
            <span>
              {room.hatch?.isOpen
                ? 'Secret Hatch Open!'
                : anyGateOpen
                ? 'Exit Gate Open — Escape!'
                : room.gatesPowered
                ? 'Exit Gates Powered'
                : `${shrinesRemaining} Shrine(s) Left`}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {/* Desktop Mic Pill stays top-center; Mobile Mic Pill moves to Left-Center edge! */}
            {!isMobile && (
              <button
                type="button"
                onClick={onEnableMic}
                className={`pointer-events-auto inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[10px] font-semibold uppercase tracking-wider cursor-pointer transition ${
                  voiceMicOn
                    ? 'bg-emerald-950/75 border-emerald-500/70 text-emerald-200'
                    : 'bg-red-950/80 border-red-600/70 text-red-200'
                }`}
                title="Toggle Team Voice Chat [V]"
              >
                {voiceMicOn ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
                <span>
                  {voiceMicOn
                    ? 'Mic On [V]'
                    : micStatus === 'denied'
                    ? 'Mic Blocked [V]'
                    : 'Mic Off [V]'}
                </span>
                {voiceMicOn && (
                  <span className="w-5 h-1.5 rounded-full bg-zinc-900 overflow-hidden">
                    <span
                      className="block h-full bg-emerald-400 transition-all duration-75"
                      style={{ width: `${Math.max(12, Math.round(micLevel * 100))}%` }}
                    />
                  </span>
                )}
              </button>
            )}

            {room.creature.revealTimer > 0 && (
              <span
                className={`inline-flex items-center gap-1 rounded-full bg-red-950/90 border border-red-500/85 text-red-200 font-bold uppercase tracking-wider animate-pulse ${
                  isMobile ? 'px-2 py-0.5 text-[8px]' : 'px-2.5 py-0.5 text-[10px]'
                }`}
              >
                <AlertTriangle className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-red-400" />
                {isMobile
                  ? `Entity (${Math.ceil(room.creature.revealTimer)}s)`
                  : `Entity Location Revealed (${Math.ceil(room.creature.revealTimer)}s)`}
              </span>
            )}
          </div>

          {/* Event Notification Info (Power Outage, Shrine Cleansed, Bonk, etc.) centered directly below Shrine Info */}
          {bannerMessage && (
            <div
              key={bannerMessage}
              className={`animate-banner-in mt-0.5 bg-[#12090a]/92 border-l-2 border-r-2 border-red-600 text-zinc-100 font-semibold tracking-[0.1em] uppercase shadow-2xl text-center max-w-full truncate ${
                isMobile ? 'px-2.5 py-0.5 text-[8.5px]' : 'px-4 py-1 text-xs sm:text-sm'
              }`}
            >
              {bannerMessage}
            </div>
          )}
        </div>

        {/* TOP-RIGHT: 4-Survivor Squad Portraits + (Mobile) Vitals Strip directly underneath! */}
        <div
          className={`flex flex-col items-end shrink-0 ${
            isMobile ? 'gap-0.5' : 'gap-1 drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]'
          }`}
        >
          <div className={`flex items-start ${isMobile ? 'gap-0.5' : 'gap-2 sm:gap-3'}`}>
            {room.players.slice(0, 4).map((p) => {
              const pRole = SURVIVOR_ROLES[p.role];
              const isSpeaking = speakingIds.includes(p.id);
              return (
                <div
                  key={p.id}
                  className={`flex flex-col items-center text-center ${
                    isMobile ? 'w-8' : 'w-14 sm:w-16'
                  }`}
                >
                  <div
                    className={`relative rounded-full flex items-center justify-center border-2 ${
                      isMobile ? 'w-6 h-6 bg-zinc-900/85' : 'w-9 h-9 sm:w-11 sm:h-11 bg-zinc-900/85'
                    } ${
                      p.status === 'eliminated'
                        ? 'bg-red-950/80 border-red-700 text-red-500'
                        : p.status === 'chaired' || p.status === 'downed'
                        ? 'bg-red-950/85 border-red-500 text-red-300 animate-pulse'
                        : p.status === 'escaped'
                        ? 'bg-emerald-950/70 border-emerald-500 text-emerald-300'
                        : 'bg-zinc-900/75 text-zinc-100'
                    } ${isSpeaking ? 'ring-2 ring-emerald-400' : ''}`}
                    style={
                      p.status === 'alive' ? { borderColor: pRole.color } : undefined
                    }
                  >
                    {p.status === 'eliminated' ? (
                      <Skull className={isMobile ? 'w-3 h-3' : 'w-5 h-5'} />
                    ) : p.status === 'chaired' ? (
                      <span className={`font-mono-hud font-bold text-red-300 ${isMobile ? 'text-[7.5px]' : 'text-xs'}`}>
                        {Math.ceil(p.chairTimer)}s
                      </span>
                    ) : p.status === 'downed' ? (
                      <span className={`font-mono-hud font-bold text-red-300 ${isMobile ? 'text-[6px]' : 'text-[10px]'}`}>
                        DOWN
                      </span>
                    ) : p.status === 'escaped' ? (
                      <ShieldCheck className={isMobile ? 'w-3 h-3' : 'w-5 h-5'} />
                    ) : (
                      <User className={isMobile ? 'w-3 h-3' : 'w-5 h-5'} style={{ color: pRole.color }} />
                    )}

                    {p.isBot && (
                      <span className="absolute -top-1 -right-1 px-0.5 rounded bg-zinc-950 border border-zinc-600 text-[5.5px] sm:text-[7px] font-mono-hud font-bold text-zinc-300">
                        AI
                      </span>
                    )}
                    {isSpeaking && !p.isBot && (
                      <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-emerald-500 border border-zinc-950 flex items-center justify-center">
                        <Mic className="w-1.5 h-1.5 sm:w-2 sm:h-2 text-zinc-950" />
                      </span>
                    )}
                  </div>

                  <span
                    className={`mt-0.5 font-semibold text-zinc-100 truncate w-full ${
                      isMobile ? 'text-[7px] leading-tight' : 'text-[10px] mt-1'
                    }`}
                  >
                    {p.name.replace(' [AI]', '')}
                  </span>
                  {!isMobile && (
                    <span
                      className="text-[8px] font-bold uppercase tracking-wider"
                      style={{ color: pRole.color }}
                    >
                      {pRole.title}
                    </span>
                  )}

                  {(p.status === 'alive' || p.status === 'downed') && (
                    <div className="mt-0.5 flex items-center justify-center">
                      <SingleHeartIcon hearts={p.hearts} size={isMobile ? 9 : 14} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* MOBILE VITALS STRIP: Heart, Heartbeat (QUIET/CLOSE/RUN!), Stamina & Water/Mud directly BELOW Player Status! */}
          {isMobile && local && canMove && (
            <div className="flex flex-wrap items-center justify-end gap-1 mt-0.5 pointer-events-none">
              <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-black/75 border border-white/20">
                <SingleHeartIcon hearts={local.hearts} size={10} />
                <Heart
                  className={`w-2.5 h-2.5 fill-current ${
                    heartbeatTier === 'RUN!'
                      ? 'text-red-500'
                      : heartbeatTier === 'CLOSE'
                      ? 'text-fuchsia-400'
                      : heartbeatTier === 'FAINT'
                      ? 'text-purple-300'
                      : 'text-zinc-400'
                  }`}
                  style={{
                    animation: heartbeatTier === 'QUIET' ? 'none' : `pulse ${pulseMs} infinite`,
                  }}
                />
                <span className="font-mono-hud text-[7px] font-bold text-zinc-200 uppercase">
                  {heartbeatTier}
                </span>
                <div className="w-9 h-1 rounded-full bg-zinc-900 border border-white/15 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-100 ${
                      vitals.isExhausted ? 'bg-red-500' : 'bg-amber-300'
                    }`}
                    style={{ width: `${vitals.stamina}%` }}
                  />
                </div>
              </div>

              {(vitals.surface === 'mud' || vitals.surface === 'water') && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-sky-950/90 border border-sky-500/65 text-sky-200 font-mono-hud text-[8px] uppercase">
                  <Droplets className="w-2.5 h-2.5" />
                  {vitals.surface === 'mud' ? 'Mud' : 'Water'}
                </span>
              )}

              {local.hitBoostTimer > 0 && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-orange-950/92 border border-orange-400 text-orange-200 font-mono-hud text-[8px] font-bold uppercase animate-pulse">
                  <Zap className="w-2.5 h-2.5 text-amber-300" /> RUN +55% ({local.hitBoostTimer.toFixed(1)}s)
                </span>
              )}

              {local.speedBoostTimer > 0 && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-amber-950/90 border border-amber-400 text-amber-200 font-mono-hud text-[8px] font-bold uppercase animate-pulse">
                  <Wind className="w-2.5 h-2.5" /> +34%
                </span>
              )}

              {local.decodeBoostTimer > 0 && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-sky-950/90 border border-sky-400 text-sky-200 font-mono-hud text-[8px] font-bold uppercase">
                  <Sparkles className="w-2.5 h-2.5" /> +45%
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Action Progress Bar (Smooth 60 FPS Decimal Progress + Animated Shimmer Fill!) */}
      {local?.status === 'alive' && local.actionLabel && (
        <div
          className={`absolute left-1/2 -translate-x-1/2 z-20 rounded-lg bg-black/85 border border-amber-400/40 shadow-2xl ${
            isMobile ? 'bottom-[4.5rem] w-48 px-3 py-1.5' : 'bottom-32 w-64 sm:w-80 px-4 py-2'
          }`}
        >
          <div className="flex items-center justify-between text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-zinc-100 mb-1">
            <span className="truncate">{local.actionLabel}</span>
            <span className="font-mono-hud text-amber-300 ml-2 tabular-nums">
              {Math.min(100, Math.max(0, smoothActionProg)).toFixed(1)}%
            </span>
          </div>
          <div className="w-full h-2 sm:h-2.5 rounded-full bg-zinc-900 overflow-hidden border border-white/15">
            <div
              className="h-full progress-shimmer-bar rounded-full"
              style={{ width: `${Math.min(100, Math.max(0.5, smoothActionProg)).toFixed(2)}%` }}
            />
          </div>
        </div>
      )}

      {/* Live Bible Verse Scripture Panel (VOICE RECITATION ONLY — no tap-to-recite on PC or Mobile!) */}
      {activeVerse && local?.status === 'alive' && (
        <div
          className={`absolute left-1/2 -translate-x-1/2 z-20 bg-[#0b0a0c]/92 border border-zinc-700/75 border-t-2 border-t-amber-500/90 shadow-xl ${
            isMobile
              ? 'bottom-2 w-[46%] max-w-[290px] px-2 py-1.5'
              : 'bottom-24 w-[92%] max-w-2xl px-5 py-3.5'
          }`}
        >
          <div className="flex items-center justify-between mb-0.5 pb-0.5 border-b border-zinc-800 gap-1.5">
            <div
              className={`flex items-center gap-1 text-amber-400 font-bold uppercase tracking-[0.12em] truncate ${
                isMobile ? 'text-[8px]' : 'text-[11px] tracking-[0.2em] gap-1.5'
              }`}
            >
              <BookOpen className={isMobile ? 'w-2.5 h-2.5 shrink-0' : 'w-3 h-3 shrink-0'} />
              <span className="truncate">{activeVerse.reference}</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <span
                className={`inline-block w-1.5 h-1.5 rounded-full ${
                  micStatus === 'listening'
                    ? 'bg-emerald-400 animate-pulse'
                    : micStatus === 'denied'
                    ? 'bg-red-500'
                    : 'bg-amber-400'
                }`}
                title={
                  micStatus === 'listening'
                    ? 'Listening for verse'
                    : micStatus === 'denied'
                    ? 'Allow browser mic permission to recite'
                    : 'Voice recognition standby'
                }
              />
              {lastHeardWord && (
                <span className="text-[8px] sm:text-[10px] font-mono-hud px-1 py-0.5 bg-zinc-900 border border-zinc-700 text-zinc-300">
                  &ldquo;{lastHeardWord}&rdquo;
                </span>
              )}
            </div>
          </div>

          <p
            className={`font-horror text-center leading-snug tracking-wide py-0.5 select-none ${
              isMobile ? 'text-[9.5px]' : 'text-sm sm:text-base leading-relaxed'
            }`}
          >
            {verseWords.map((word, idx) => {
              const isSpoken = idx < verseMatchedCount;
              const isCurrent = idx === verseMatchedCount;
              return (
                <span
                  key={`${word}_${idx}`}
                  className={`inline-block mx-0.5 sm:mx-1 transition-all duration-150 ${
                    isSpoken
                      ? 'text-amber-300 font-bold'
                      : isCurrent
                      ? verseMismatch
                        ? 'text-red-400 underline decoration-red-500 decoration-2 font-bold'
                        : 'text-white underline decoration-amber-400 decoration-2 font-bold'
                      : 'text-zinc-400'
                  }`}
                >
                  {word}
                </span>
              );
            })}
          </p>

          <div className="mt-1 h-1 bg-zinc-900 overflow-hidden rounded-full">
            <div
              className="h-full bg-amber-400 transition-all duration-150"
              style={{
                width: `${verseWords.length ? Math.round((verseMatchedCount / verseWords.length) * 100) : 0}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* CALIBRATION SKILL CHECK WHEEL (Stop decoding inside the RED zone — silent, will NOT notify the Entity!) */}
      {skillCheck && local?.status === 'alive' && (
        <button
          type="button"
          onTouchStart={(e) => {
            e.preventDefault();
            e.stopPropagation();
            triggerSkillCheckAttempt(true);
          }}
          onClick={(e) => {
            e.stopPropagation();
            triggerSkillCheckAttempt(true);
          }}
          className="pointer-events-auto fixed top-[42%] left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 w-28 h-28 sm:w-32 sm:h-32 rounded-full flex items-center justify-center cursor-pointer active:scale-95"
          aria-label="Stop decoding in red zone"
        >
          <svg viewBox="0 0 120 120" className="w-full h-full drop-shadow-[0_0_18px_rgba(0,0,0,0.95)]">
            <circle cx="60" cy="60" r="46" fill="rgba(9,9,11,0.72)" stroke="rgba(255,255,255,0.22)" strokeWidth="7" />
            {/* RED Safe Stop Zone arc (stopping decoding here will NOT notify the Entity!) */}
            <circle
              cx="60"
              cy="60"
              r="46"
              fill="none"
              stroke="#ef4444"
              strokeWidth="10"
              strokeDasharray={`${(skillCheck.zoneSize / 360) * 289} 289`}
              transform={`rotate(${skillCheck.zoneStart - 90} 60 60)`}
            />
            {/* Bright Crimson-Gold Center Bullseye inside RED Zone */}
            <circle
              cx="60"
              cy="60"
              r="46"
              fill="none"
              stroke="#fca5a5"
              strokeWidth="10"
              strokeDasharray={`${(skillCheck.greatSize / 360) * 289} 289`}
              transform={`rotate(${skillCheck.greatStart - 90} 60 60)`}
            />
            {/* High-Contrast Sweeping White Needle */}
            <line
              x1="60"
              y1="60"
              x2="60"
              y2="10"
              stroke="#ffffff"
              strokeWidth="3.5"
              strokeLinecap="round"
              transform={`rotate(${skillCheck.angle} 60 60)`}
            />
            <circle cx="60" cy="60" r="5" fill="#fafafa" />
          </svg>
          <span className="absolute bottom-2 text-[9px] sm:text-[10px] font-mono-hud font-bold uppercase tracking-widest text-red-300 drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
            STOP
          </span>
        </button>
      )}

      {/* MOBILE RIGHT-MIDDLE ROW: Eye Button (Left, with space) + Action Info (Exact middle between Heart/QUIET/Water & Flashlight!) */}
      {isMobile && local?.status === 'alive' && (
        <div
          style={{ right: 'max(0.65rem, env(safe-area-inset-right))' }}
          className="fixed top-[36%] -translate-y-1/2 z-20 flex items-center justify-end gap-3.5 pointer-events-none"
        >
          {/* Free-Look EYE Button on the LEFT side of Action Info with clean gap-3.5 spacing! */}
          <button
            type="button"
            onTouchStart={handleEyeTouchStart}
            onTouchMove={handleEyeTouchMove}
            onTouchEnd={handleEyeTouchEnd}
            onTouchCancel={handleEyeTouchEnd}
            className={`pointer-events-auto shrink-0 w-10 h-10 rounded-full border-2 flex items-center justify-center transition select-none shadow-lg ${
              eyeFreeLookActive
                ? 'bg-sky-900/90 border-sky-300 text-sky-100 scale-110'
                : 'bg-[#0c0c0f]/82 border-zinc-400/80 text-zinc-100'
            }`}
            aria-label="Hold and drag to look around"
          >
            <Eye className="w-4 h-4" />
          </button>

          {/* Action Guide Pill in the exact middle between Heart/QUIET/Water (above) and Flashlight (below) */}
          {prompt && !skillCheck && (
            <button
              type="button"
              onTouchStart={(e) => {
                e.preventDefault();
                e.stopPropagation();
                startHoldInteract();
              }}
              onTouchEnd={(e) => {
                e.preventDefault();
                e.stopPropagation();
                stopHoldInteract();
              }}
              onTouchCancel={(e) => {
                e.preventDefault();
                e.stopPropagation();
                stopHoldInteract();
              }}
              className={`pointer-events-auto inline-flex items-center gap-1.5 rounded-full border transition select-none cursor-pointer shadow-lg pl-0.5 pr-2.5 py-0.5 max-w-[44vw] ${
                holdingInteractUi
                  ? 'bg-amber-950/88 border-amber-300 scale-95'
                  : 'bg-black/78 border-amber-400/75'
              }`}
              aria-label={formatOneLineAction(prompt)}
            >
              <span
                className={`shrink-0 w-6 h-6 rounded-full border-2 flex items-center justify-center ${
                  holdingInteractUi
                    ? 'bg-amber-400/30 border-amber-200'
                    : 'bg-amber-500/15 border-amber-400 animate-pulse'
                }`}
              >
                <Hand className="w-3 h-3 text-amber-300" />
              </span>
              <span className="font-semibold uppercase tracking-wider text-zinc-100 whitespace-nowrap truncate text-[8.5px]">
                {formatOneLineAction(prompt)}
              </span>
            </button>
          )}
        </div>
      )}

      {/* DESKTOP ACTION GUIDE: Center-lower Hand-in-Circle + One-Line Action Info */}
      {!isMobile && local?.status === 'alive' && prompt && !skillCheck && (
        <button
          type="button"
          onMouseDown={(e) => {
            e.stopPropagation();
            startHoldInteract();
          }}
          onMouseUp={(e) => {
            e.stopPropagation();
            stopHoldInteract();
          }}
          onMouseLeave={() => stopHoldInteract()}
          className={`pointer-events-auto z-20 inline-flex items-center rounded-full border transition select-none cursor-pointer shadow-lg absolute top-[55%] left-1/2 -translate-x-1/2 -translate-y-1/2 pl-1.5 pr-4 py-1.5 gap-2 max-w-[84vw] ${
            holdingInteractUi
              ? 'bg-amber-950/88 border-amber-300 scale-95'
              : 'bg-black/78 border-amber-400/75'
          }`}
          aria-label={formatOneLineAction(prompt)}
        >
          <span
            className={`shrink-0 w-8 h-8 rounded-full border-2 flex items-center justify-center ${
              holdingInteractUi
                ? 'bg-amber-400/30 border-amber-200'
                : 'bg-amber-500/15 border-amber-400 animate-pulse'
            }`}
          >
            <Hand className="w-4 h-4 text-amber-300" />
          </span>
          <span className="font-semibold uppercase tracking-wider text-zinc-100 whitespace-nowrap truncate text-xs">
            {formatOneLineAction(prompt)}
          </span>
        </button>
      )}

      {/* KNOCKED DOWN TIMER TEXT ONLY (No card, no descriptions!) */}
      {local?.status === 'downed' && (
        <div
          className={`pointer-events-none absolute left-1/2 -translate-x-1/2 z-30 text-center drop-shadow-[0_2px_10px_rgba(0,0,0,0.95)] ${
            isMobile ? 'top-16' : 'top-24'
          }`}
        >
          <p className={`font-horror font-bold text-red-400 tracking-wider ${isMobile ? 'text-sm' : 'text-lg'}`}>
            DOWN — {Math.ceil(local.downedTimer)}s
          </p>
        </div>
      )}

      {/* ==================== BOTTOM BAR (Desktop) ==================== */}
      {local && canMove && !isMobile && (
        <div className="absolute inset-x-0 bottom-0 z-20 flex items-end justify-between px-6 pb-5 pointer-events-none">
          {/* BOTTOM-LEFT: 1-Heart Widget + Active Buffs + Stances + Heartbeat + Stamina */}
          <div className="flex flex-col items-start gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Local 1-Heart Health Pill */}
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-black/75 border border-white/25 backdrop-blur-sm">
                <SingleHeartIcon hearts={local.hearts} size={18} />
                <span className="font-mono-hud text-[11px] font-bold uppercase tracking-wider text-zinc-100">
                  {local.hearts >= 0.99
                    ? '1 / 1 HEART'
                    : local.hearts >= 0.4
                    ? '½ HEART — INJURED!'
                    : '0 HEART — KNOCKDOWN'}
                </span>
              </div>

              {(vitals.surface === 'mud' || vitals.surface === 'water') && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-sky-950/80 border border-sky-500/60 text-sky-200 font-mono-hud text-[10px] uppercase tracking-wider">
                  <Droplets className="w-3.5 h-3.5" />
                  <span>{vitals.surface === 'mud' ? 'MUD — SLOWED' : 'WATER — SLOWED'}</span>
                </div>
              )}

              {local.hitBoostTimer > 0 && (
                <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-orange-950/90 border border-orange-400 text-orange-200 font-mono-hud text-[10px] font-bold uppercase animate-pulse">
                  <Zap className="w-3.5 h-3.5 text-amber-300" /> ADRENALINE ESCAPE +55% ({local.hitBoostTimer.toFixed(1)}s)
                </div>
              )}

              {local.speedBoostTimer > 0 && (
                <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-950/85 border border-amber-400 text-amber-200 font-mono-hud text-[10px] font-bold uppercase animate-pulse">
                  <Wind className="w-3.5 h-3.5" /> SPEED BOOST +34% ({local.speedBoostTimer.toFixed(1)}s)
                </div>
              )}

              {local.decodeBoostTimer > 0 && (
                <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-sky-950/85 border border-sky-400 text-sky-200 font-mono-hud text-[10px] font-bold uppercase">
                  <Sparkles className="w-3.5 h-3.5" /> SACRED FOCUS +45% ({local.decodeBoostTimer.toFixed(1)}s)
                </div>
              )}
            </div>

            <div className="flex items-end gap-4">
              <div className="flex items-center gap-3">
                <div
                  className={`flex flex-col items-center ${
                    vitals.isCrouching
                      ? 'text-emerald-300 drop-shadow-[0_0_10px_rgba(52,211,153,0.8)]'
                      : 'text-zinc-400'
                  }`}
                >
                  <Footprints className="w-6 h-6" />
                  <span className="font-mono-hud text-[10px] mt-0.5">[C]</span>
                </div>

                <div
                  className={`flex flex-col items-center ${
                    vitals.isRunning
                      ? 'text-amber-300 drop-shadow-[0_0_12px_rgba(251,191,36,0.9)]'
                      : vitals.isExhausted
                      ? 'text-red-400'
                      : 'text-zinc-300'
                  }`}
                >
                  <Zap className="w-6 h-6" />
                  <span className="font-mono-hud text-[10px] mt-0.5">[Shift]</span>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <Heart
                    className={`w-5 h-5 fill-current transition-colors ${
                      heartbeatTier === 'RUN!'
                        ? 'text-red-500 drop-shadow-[0_0_14px_rgba(239,68,68,0.95)]'
                        : heartbeatTier === 'CLOSE'
                        ? 'text-fuchsia-500 drop-shadow-[0_0_12px_rgba(217,70,239,0.85)]'
                        : heartbeatTier === 'FAINT'
                        ? 'text-purple-400/90'
                        : 'text-zinc-500'
                    }`}
                    style={{
                      animation:
                        heartbeatTier === 'QUIET'
                          ? 'none'
                          : `pulse ${pulseMs} cubic-bezier(0.4, 0, 0.6, 1) infinite`,
                    }}
                  />
                  <span
                    className={`font-mono-hud text-[11px] font-bold tracking-wider uppercase ${
                      heartbeatTier === 'RUN!'
                        ? 'text-red-400'
                        : heartbeatTier === 'CLOSE'
                        ? 'text-fuchsia-300'
                        : heartbeatTier === 'FAINT'
                        ? 'text-purple-300'
                        : 'text-zinc-400'
                    }`}
                  >
                    HEARTBEAT: {heartbeatTier}
                  </span>
                </div>

                <div className="w-36 h-1.5 rounded-full bg-black/70 border border-white/20 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-100 ${
                      vitals.isExhausted ? 'bg-red-500' : 'bg-amber-200'
                    }`}
                    style={{ width: `${vitals.stamina}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* BOTTOM-RIGHT: Free-Look Eye + [Q] Role Skill Circle + [F] Flashlight + [E] Action */}
          {local.status === 'alive' && (
            <div className="flex items-end gap-3.5 pointer-events-auto">
              <button
                type="button"
                onMouseDown={handleEyeMouseDown}
                className={`relative w-12 h-12 rounded-full border flex flex-col items-center justify-center cursor-pointer transition backdrop-blur-sm select-none ${
                  eyeFreeLookActive
                    ? 'bg-sky-900/85 border-sky-300 text-sky-100 shadow-[0_0_18px_rgba(56,189,248,0.55)] scale-95'
                    : 'bg-black/65 hover:bg-zinc-900/80 border-white/25 text-zinc-200'
                }`}
                title="Free-Look Around Without Turning Character (Hold ALT or Drag Eye)"
              >
                <Eye className="w-4 h-4" />
                <span className="absolute -bottom-4 font-mono-hud text-[9px] text-zinc-300">[ALT]</span>
              </button>

              <button
                onClick={onUseSkill}
                className={`relative w-16 h-16 rounded-full border-2 flex flex-col items-center justify-center cursor-pointer transition backdrop-blur-sm ${
                  skillReady
                    ? 'bg-zinc-950/85 hover:bg-zinc-900 text-white shadow-[0_0_20px_rgba(251,191,36,0.35)]'
                    : 'bg-black/75 border-zinc-600 text-zinc-400'
                }`}
                style={skillReady ? { borderColor: roleInfo.color } : undefined}
                title={`${roleInfo.skillName} [Q] — ${roleInfo.skillDesc}`}
              >
                <Sparkles className="w-5 h-5" style={skillReady ? { color: roleInfo.color } : undefined} />
                <span className="font-mono-hud text-[9px] font-bold uppercase mt-0.5">
                  {skillReady ? skillLabel : `${Math.ceil(local.skillCooldown)}s`}
                </span>
                <span className="absolute -bottom-4 font-mono-hud text-[9px] text-zinc-300">[Q]</span>
              </button>

              <button
                onClick={onToggleFlashlight}
                className={`relative w-13 h-13 rounded-full border flex flex-col items-center justify-center cursor-pointer transition backdrop-blur-sm ${
                  flashlightOn
                    ? 'bg-amber-950/75 border-amber-400 text-amber-200 shadow-[0_0_18px_rgba(251,191,36,0.35)]'
                    : 'bg-black/65 border-white/25 text-zinc-400'
                }`}
                title="Toggle Flashlight [F / 1]"
              >
                <Flashlight className="w-4 h-4" />
                <span className="font-mono-hud text-[9px]">{vitals.battery}%</span>
                <span className="absolute -bottom-4 font-mono-hud text-[9px] text-zinc-300">[F]</span>
              </button>

              <button
                type="button"
                onMouseDown={startHoldInteract}
                onMouseUp={stopHoldInteract}
                onMouseLeave={stopHoldInteract}
                onTouchStart={(e) => {
                  e.preventDefault();
                  startHoldInteract();
                }}
                onTouchEnd={(e) => {
                  e.preventDefault();
                  stopHoldInteract();
                }}
                onTouchCancel={(e) => {
                  e.preventDefault();
                  stopHoldInteract();
                }}
                className={`relative w-16 h-16 rounded-full border-2 flex flex-col items-center justify-center text-white cursor-pointer transition backdrop-blur-sm select-none ${
                  holdingInteractUi
                    ? 'bg-red-800/95 border-amber-300 shadow-[0_0_24px_rgba(251,191,36,0.65)] scale-95'
                    : 'bg-red-950/80 hover:bg-red-900/90 border-red-400/80 shadow-[0_0_20px_rgba(220,38,38,0.4)]'
                }`}
                title="Interact [E]"
              >
                <Hand className="w-6 h-6 text-amber-300" />
                <span className="absolute -bottom-4 font-mono-hud text-[9px] text-zinc-300">[E]</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Blood Chair Full-Screen Swipe-to-Look Layer (Mobile) */}
      {isMobile && local?.status === 'chaired' && !mobilePauseOpen && (
        <div
          onTouchStart={handleLookStart}
          onTouchMove={handleLookMove}
          onTouchEnd={handleLookEnd}
          onTouchCancel={handleLookEnd}
          className="absolute top-14 inset-x-0 bottom-0 z-10 pointer-events-auto"
        />
      )}

      {/* Blood Chair Text-Only Timer + Help Action Info (NO card, NO descriptions!) */}
      {local?.status === 'chaired' && (
        <div
          className={`pointer-events-none absolute left-1/2 -translate-x-1/2 z-30 text-center flex flex-col items-center gap-1.5 drop-shadow-[0_2px_10px_rgba(0,0,0,0.95)] ${
            isMobile ? 'bottom-4' : 'bottom-8'
          }`}
          onTouchStart={(e) => e.stopPropagation()}
        >
          <p className={`font-horror font-bold text-red-400 tracking-wider ${isMobile ? 'text-sm' : 'text-lg'}`}>
            {Math.ceil(local.chairTimer)}s
          </p>
          <button
            type="button"
            disabled={helpPingCd > 0}
            onClick={(e) => {
              e.stopPropagation();
              handlePressCallHelp();
            }}
            className={`pointer-events-auto inline-flex items-center justify-center gap-1.5 font-semibold uppercase tracking-wider transition active:scale-95 cursor-pointer ${
              isMobile ? 'text-[11px]' : 'text-xs'
            } ${
              helpPingCd > 0
                ? 'text-zinc-400 cursor-not-allowed'
                : 'text-amber-300 hover:text-amber-200 animate-pulse'
            }`}
          >
            <Megaphone className={isMobile ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
            <span>
              {helpPingCd > 0
                ? `Help Sent (${helpPingCd}s)`
                : isMobile
                ? 'Tap for Help'
                : 'Press (H) for Help'}
            </span>
          </button>
        </div>
      )}

      {/* Spectator Minimal Controls (No description!) */}
      {local?.status === 'eliminated' && !timeUpJumpscare && (
        <div className="absolute bottom-6 sm:bottom-8 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 pointer-events-auto drop-shadow-[0_2px_10px_rgba(0,0,0,0.95)]">
          <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-zinc-100 whitespace-nowrap">
            {spectateLabel || 'Spectating'}
          </span>
          <button
            onClick={onCycleSpectator}
            className="px-3 py-1 rounded-full bg-zinc-100 hover:bg-white text-zinc-950 text-[11px] font-bold uppercase cursor-pointer"
          >
            Next
          </button>
        </div>
      )}

      {/* Escaped Text-Only (No card, no description!) */}
      {local?.status === 'escaped' && (
        <div className="pointer-events-none absolute top-1/3 left-1/2 -translate-x-1/2 z-20 text-center drop-shadow-[0_2px_12px_rgba(0,0,0,0.95)]">
          <p className="font-horror text-xl font-bold text-emerald-300 tracking-wider">ESCAPED</p>
        </div>
      )}

      {/* In-Game ESC Pause Menu (Desktop ONLY when user presses ESC / unlocks after playing; Mobile when Menu tapped) */}
      {((!isMobile && desktopPauseOpen && canMove && countdownNum <= 0) || (isMobile && mobilePauseOpen)) && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/75 pointer-events-auto p-3 sm:p-4">
          <div className="w-full max-w-sm max-h-[92dvh] overflow-y-auto rounded-2xl bg-zinc-950/95 border border-zinc-700/80 shadow-[0_0_60px_rgba(0,0,0,0.95)] p-4 sm:p-6 text-center">
            <h3 className="font-horror text-xl sm:text-2xl font-black tracking-[0.2em] text-zinc-100 mb-0.5 sm:mb-1">
              PAUSED
            </h3>
            <p className="text-[11px] text-zinc-400 mb-3.5 sm:mb-5">
              {meta.title} &bull; {roleInfo.title}
            </p>

            <div className="flex flex-col gap-2 sm:gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setMobilePauseOpen(false);
                  setDesktopPauseOpen(false);
                  if (!isMobile) onRequestLock();
                }}
                className="w-full flex items-center justify-center gap-2 py-2.5 sm:py-3 rounded-xl bg-red-900 hover:bg-red-800 border border-red-500 text-white text-xs font-bold uppercase tracking-widest cursor-pointer transition shadow-lg"
              >
                <Play className="w-4 h-4 fill-current" /> Resume Game
              </button>

              <button
                type="button"
                onClick={onEnableMic}
                className={`w-full flex items-center justify-center gap-2 py-2.5 sm:py-3 rounded-xl border text-xs font-semibold uppercase tracking-widest cursor-pointer transition ${
                  voiceMicOn
                    ? 'bg-emerald-950/85 hover:bg-emerald-900 border-emerald-500 text-emerald-200'
                    : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-700 text-zinc-200'
                }`}
              >
                {voiceMicOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                {voiceMicOn ? 'Team Voice Mic: ON' : 'Team Voice Mic: OFF'}
              </button>

              <button
                type="button"
                onClick={onOpenSettings}
                className="w-full flex items-center justify-center gap-2 py-2.5 sm:py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-semibold uppercase tracking-widest cursor-pointer transition"
              >
                <Settings className="w-4 h-4" /> Settings
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobilePauseOpen(false);
                  setDesktopPauseOpen(false);
                  onQuitGame();
                }}
                className="w-full flex items-center justify-center gap-2 py-2.5 sm:py-3 rounded-xl bg-zinc-950 hover:bg-red-950/80 border border-red-800/70 text-red-300 text-xs font-bold uppercase tracking-widest cursor-pointer transition"
              >
                <LogOut className="w-4 h-4" /> Quit Game
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MOBILE LEFT-CENTER MIC / VOICE CHAT BUTTON (always accessible, even when chaired or spectating!) */}
      {isMobile && local && !mobilePauseOpen && (
        <button
          type="button"
          onTouchStart={(e) => {
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.stopPropagation();
            onEnableMic();
          }}
          style={{ left: 'max(0.5rem, env(safe-area-inset-left))' }}
          className={`pointer-events-auto fixed top-1/2 -translate-y-1/2 z-30 flex items-center gap-1 px-2 py-1 rounded-full border text-[8px] font-bold uppercase tracking-wider active:scale-95 transition ${
            voiceMicOn
              ? 'bg-emerald-950/90 border-emerald-400 text-emerald-200'
              : 'bg-red-950/90 border-red-500 text-red-200'
          }`}
          aria-label="Toggle Voice Mic"
        >
          {voiceMicOn ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
          <span>{voiceMicOn ? 'Mic' : 'Muted'}</span>
          {voiceMicOn && (
            <span className="w-3.5 h-1 rounded-full bg-zinc-900 overflow-hidden">
              <span
                className="block h-full bg-emerald-400 transition-all duration-75"
                style={{ width: `${Math.max(15, Math.round(micLevel * 100))}%` }}
              />
            </span>
          )}
        </button>
      )}

      {/* ==================== MOBILE TOUCH CONTROLS (LANDSCAPE) ==================== */}
      {isMobile && local && canMove && (
        <>
          {/* Left-Half Virtual Joystick Touch Zone */}
          <div
            onTouchStart={handleJoyStart}
            onTouchMove={handleJoyMove}
            onTouchEnd={handleJoyEnd}
            onTouchCancel={handleJoyEnd}
            className="absolute top-14 left-0 bottom-0 w-1/2 z-10 pointer-events-auto"
          />

          {/* Right-Half Smooth 360° Camera Look Touch Zone */}
          <div
            onTouchStart={handleLookStart}
            onTouchMove={handleLookMove}
            onTouchEnd={handleLookEnd}
            onTouchCancel={handleLookEnd}
            className="absolute top-14 right-0 bottom-0 w-1/2 z-10 pointer-events-auto"
          />

          {/* MOBA-STYLE LEFT ANALOG JOYSTICK */}
          <div
            className={`pointer-events-none z-20 w-26 h-26 rounded-full border-2 flex items-center justify-center ${
              joyActive
                ? 'fixed -translate-x-1/2 -translate-y-1/2 bg-[#0c0c0f]/70 border-amber-300/80 opacity-100'
                : 'absolute bg-[#0c0c0f]/45 border-zinc-400/55 opacity-85'
            }`}
            style={
              joyActive && joyOrigin
                ? { left: joyOrigin.x, top: joyOrigin.y }
                : {
                    left: 'max(0.9rem, env(safe-area-inset-left))',
                    bottom: 'max(0.8rem, env(safe-area-inset-bottom))',
                  }
            }
          >
            <div className="relative w-18 h-18 rounded-full border border-white/20 flex items-center justify-center">
              <span className="absolute top-0.5 text-[7px] text-zinc-400/75">&#9650;</span>
              <span className="absolute bottom-0.5 text-[7px] text-zinc-400/75">&#9660;</span>
              <span className="absolute left-1 text-[7px] text-zinc-400/75">&#9664;</span>
              <span className="absolute right-1 text-[7px] text-zinc-400/75">&#9654;</span>
              <div
                className="w-10 h-10 rounded-full bg-gradient-to-b from-zinc-100 to-zinc-400 border-2 border-white shadow"
                style={{ transform: `translate(${joyOffset.x}px, ${joyOffset.y}px)` }}
              />
            </div>
          </div>

          {/* MOBA-STYLE RADIAL ARC ACTION WHEEL (Bottom-Right Thumb Arc — NO Battery button!) */}
          {local.status === 'alive' && (
            <div
              className="absolute z-20 w-44 h-44 pointer-events-none"
              style={{
                right: 'max(0.65rem, env(safe-area-inset-right))',
                bottom: 'max(0.55rem, env(safe-area-inset-bottom))',
              }}
            >
              {/* 1. Primary MOBA Corner Anchor: Interact / Hand (Hold for Shrine/Rescue, Tap for Door/Pallet) */}
              <button
                type="button"
                onTouchStart={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  startHoldInteract();
                }}
                onTouchEnd={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  stopHoldInteract();
                }}
                onTouchCancel={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  stopHoldInteract();
                }}
                className={`pointer-events-auto absolute right-0 bottom-0 w-16 h-16 rounded-full border-2 text-white flex flex-col items-center justify-center transition select-none ${
                  holdingInteractUi
                    ? 'bg-red-700 border-amber-300 scale-90'
                    : prompt
                    ? 'bg-red-800/95 border-amber-300'
                    : 'bg-red-950/90 border-red-400/85'
                }`}
                aria-label="Interact"
              >
                <Hand className="w-6 h-6 text-amber-300" />
              </button>

              {/* 2. MOBA Inner-Left Skill Slot: Role Skill [Q] */}
              <button
                type="button"
                onTouchStart={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onUseSkill();
                }}
                className={`pointer-events-auto absolute right-[74px] bottom-[4px] w-12 h-12 rounded-full border-2 flex flex-col items-center justify-center text-[7px] font-bold uppercase active:scale-90 transition select-none ${
                  skillReady
                    ? 'bg-zinc-950/92 text-white'
                    : 'bg-[#0c0c0f]/82 border-zinc-600 text-zinc-400'
                }`}
                style={skillReady ? { borderColor: roleInfo.color } : undefined}
                aria-label={roleInfo.skillName}
              >
                <Sparkles className="w-4 h-4" style={skillReady ? { color: roleInfo.color } : undefined} />
                <span className="leading-none mt-0.5">
                  {skillReady ? skillLabel : `${Math.ceil(local.skillCooldown)}s`}
                </span>
              </button>

              {/* 3. MOBA Diagonal-Left Slot: Run (Auto-offs when stamina empties!) */}
              <button
                type="button"
                onTouchStart={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const next = !mobileRunActive;
                  setMobileRunActive(next);
                  if (next) {
                    setMobileCrouchActive(false);
                    onToggleMobileCrouch(false);
                  }
                  onToggleMobileRun(next);
                }}
                className={`pointer-events-auto absolute right-[62px] bottom-[62px] w-11 h-11 rounded-full border-2 flex flex-col items-center justify-center text-[7px] font-bold uppercase active:scale-90 transition select-none ${
                  mobileRunActive
                    ? 'bg-red-800/92 border-amber-400 text-white'
                    : 'bg-[#0c0c0f]/82 border-zinc-500 text-zinc-200'
                }`}
                aria-label="Toggle Sprint"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>Run</span>
              </button>

              {/* 4. MOBA Upper-Arc Slot: Sneak / Crouch */}
              <button
                type="button"
                onTouchStart={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const next = !mobileCrouchActive;
                  setMobileCrouchActive(next);
                  if (next) {
                    setMobileRunActive(false);
                    onToggleMobileRun(false);
                  }
                  onToggleMobileCrouch(next);
                }}
                className={`pointer-events-auto absolute right-[10px] bottom-[78px] w-11 h-11 rounded-full border-2 flex flex-col items-center justify-center text-[7px] font-bold uppercase active:scale-90 transition select-none ${
                  mobileCrouchActive
                    ? 'bg-emerald-900/92 border-emerald-400 text-white'
                    : 'bg-[#0c0c0f]/82 border-zinc-500 text-zinc-200'
                }`}
                aria-label="Toggle Sneak"
              >
                <Footprints className="w-3.5 h-3.5" />
                <span>Sneak</span>
              </button>

              {/* 5. MOBA Outer-Top Utility Slot: Flashlight */}
              <button
                type="button"
                onTouchStart={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleFlashlight();
                }}
                className={`pointer-events-auto absolute right-[4px] bottom-[130px] w-10 h-10 rounded-full border flex flex-col items-center justify-center text-[7px] font-bold uppercase active:scale-90 transition select-none ${
                  flashlightOn
                    ? 'bg-amber-900/88 border-amber-400 text-amber-100'
                    : 'bg-[#0c0c0f]/82 border-zinc-600 text-zinc-300'
                }`}
                aria-label="Toggle Flashlight"
              >
                <Flashlight className="w-3 h-3" />
                <span>{vitals.battery}%</span>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
