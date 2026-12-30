import React, { useEffect, useRef, useState } from 'react';
import {
  GameEventPayload,
  GameSettings,
  GeneratedMap,
  LocationTheme,
  RoomStatePayload,
  SurvivorRole,
} from '@shared/types';
import { GameClient } from './net/GameClient';
import { VoiceChatManager } from './net/VoiceChat';
import { HorrorScene, PlayerVitals } from './game/HorrorScene';
import { soundEngine } from './audio/SoundEngine';
import { ScriptureVoiceEngine } from './audio/ScriptureVoiceEngine';
import { BibleVerse, DEFENSE_VERSES } from '@shared/bibleVerses';
import { generateMap } from '@shared/mapGenerator';
import { MainMenu } from './components/MainMenu';
import { SettingsModal } from './components/SettingsModal';
import { LobbyModal } from './components/LobbyModal';
import { GameHUD } from './components/GameHUD';
import { MatchResultScreen } from './components/MatchResultScreen';
import { RotateDeviceOverlay } from './components/RotateDeviceOverlay';
import { LeaderboardModal } from './components/LeaderboardModal';
import { LoadingOverlay } from './components/LoadingOverlay';
import { ServerWakeOverlay } from './components/ServerWakeOverlay';
import { ReconnectModal, ReconnectSessionInfo } from './components/ReconnectModal';
import { detectDeviceLayout, DeviceLayoutInfo } from './utils/deviceLayout';

const SERVER_URL = import.meta.env.VITE_SERVER_URL?.trim() || undefined;
const SETTINGS_KEY = 'dlb_settings_v1';
const NAME_KEY = 'dlb_player_name_v1';
const TOKEN_KEY = 'dlb_player_token_v1';
const SESSION_KEY = 'dlb_active_session_v1';

const getOrCreatePlayerToken = (): string => {
  try {
    let tok = localStorage.getItem(TOKEN_KEY);
    if (!tok) {
      tok = `pt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(TOKEN_KEY, tok);
    }
    return tok;
  } catch {
    return `pt_${Math.random().toString(36).slice(2, 12)}`;
  }
};

const saveActiveSession = (roomCode: string) => {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ roomCode }));
  } catch {
    // ignore
  }
};

const readActiveSession = (): { roomCode: string } | null => {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const clearActiveSession = () => {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
};

const initialDeviceLayout = detectDeviceLayout();

const DEFAULT_SETTINGS: GameSettings = {
  masterVolume: initialDeviceLayout.isMobile ? 1.0 : 0.85,
  musicVolume: initialDeviceLayout.isMobile ? 0.85 : 0.65,
  sfxVolume: initialDeviceLayout.isMobile ? 1.0 : 0.9,
  muted: false,
  videoQuality: initialDeviceLayout.isMobile ? 'medium' : 'high',
};

export const App: React.FC = () => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<HorrorScene | null>(null);
  const clientRef = useRef<GameClient | null>(null);

  const [playerName, setPlayerName] = useState<string>(() => {
    try {
      return localStorage.getItem(NAME_KEY) || `Survivor${Math.floor(100 + Math.random() * 899)}`;
    } catch {
      return `Survivor${Math.floor(100 + Math.random() * 899)}`;
    }
  });

  const [settings, setSettings] = useState<GameSettings>(() => {
    try {
      const saved = localStorage.getItem(SETTINGS_KEY);
      return saved ? { ...DEFAULT_SETTINGS, ...JSON.parse(saved) } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });

  const [showSettings, setShowSettings] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [showMultiplayer, setShowMultiplayer] = useState(false);
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [room, setRoom] = useState<RoomStatePayload | null>(null);
  const [localId, setLocalId] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [onlineCount, setOnlineCount] = useState(1);
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [fps, setFps] = useState<number>(60);
  const [serverRegion, setServerRegion] = useState<string | null>(null);
  const [serverStatus, setServerStatus] = useState<'ready' | 'waking' | 'connecting'>('connecting');
  const [wakeOverlayArmed, setWakeOverlayArmed] = useState(false);
  const [wakeOverlayDismissed, setWakeOverlayDismissed] = useState(false);
  const [lobbyBusy, setLobbyBusy] = useState(false);
  const [lobbyError, setLobbyError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [flashlightOn, setFlashlightOn] = useState(true);
  const [isPointerLocked, setIsPointerLocked] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [showGameOverDelayed, setShowGameOverDelayed] = useState(false);
  const [currentMap, setCurrentMap] = useState<GeneratedMap | null>(null);
  const [vitals, setVitals] = useState<PlayerVitals>({
    battery: 100,
    stamina: 100,
    isCrouching: false,
    isRunning: false,
    isExhausted: false,
    surface: 'concrete',
    nearbyHidingSpot: null,
  });
  const [ambientScareFlash, setAmbientScareFlash] = useState(false);
  const [bonkFlash, setBonkFlash] = useState(false);
  const [timeUpJumpscare, setTimeUpJumpscare] = useState(false);
  const [spectateLabel, setSpectateLabel] = useState<string | null>(null);
  const playerTokenRef = useRef<string>(getOrCreatePlayerToken());
  const [loadingState, setLoadingState] = useState<{
    active: boolean;
    theme: LocationTheme;
    progress: number;
    stage: string;
    isReconnect: boolean;
  } | null>(null);
  const [reconnectSession, setReconnectSession] = useState<ReconnectSessionInfo | null>(null);
  const [reconnectBusy, setReconnectBusy] = useState(false);
  const loadingMapRef = useRef(false);
  const latestRoomRef = useRef<RoomStatePayload | null>(null);

  // Scripture & Live Team Voice Chat state
  const voiceRef = useRef<ScriptureVoiceEngine | null>(null);
  const voiceChatRef = useRef<VoiceChatManager | null>(null);
  const [voiceMicOn, setVoiceMicOn] = useState(false);
  const [speakingIds, setSpeakingIds] = useState<string[]>([]);
  const [activeVerse, setActiveVerse] = useState<BibleVerse | null>(null);
  const [verseMatchedCount, setVerseMatchedCount] = useState(0);
  const [verseMismatch, setVerseMismatch] = useState(false);
  const [lastHeardWord, setLastHeardWord] = useState('');
  const [micStatus, setMicStatus] = useState<'off' | 'listening' | 'denied' | 'unsupported'>('off');
  const [micLevel, setMicLevel] = useState(0);
  const activeVerseRef = useRef<BibleVerse | null>(null);

  const [deviceLayout, setDeviceLayout] = useState<DeviceLayoutInfo>(detectDeviceLayout);
  const isMobile = deviceLayout.isMobile;
  const isPortrait = deviceLayout.isPortrait;

  useEffect(() => {
    const updateDeviceLayout = () => {
      setDeviceLayout(detectDeviceLayout());
    };
    updateDeviceLayout();
    window.addEventListener('resize', updateDeviceLayout);
    window.addEventListener('orientationchange', updateDeviceLayout);
    return () => {
      window.removeEventListener('resize', updateDeviceLayout);
      window.removeEventListener('orientationchange', updateDeviceLayout);
    };
  }, []);

  const requestLandscapeFullscreen = async () => {
    try {
      const el = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void>;
      };
      if (!document.fullscreenElement) {
        if (el.requestFullscreen) await el.requestFullscreen();
        else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
      }
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (mode: string) => Promise<void>;
      };
      if (orientation?.lock) {
        await orientation.lock('landscape');
      }
    } catch {
      // Orientation lock is only supported in fullscreen / installed PWA on some browsers
    }
  };

  const prevPhaseRef = useRef<string>('menu');
  const prevSeedRef = useRef<number>(-1);
  const bannerTimerRef = useRef<number | null>(null);
  const gameOverTimerRef = useRef<number | null>(null);

  const clearGameOverTimer = () => {
    if (gameOverTimerRef.current !== null) {
      window.clearTimeout(gameOverTimerRef.current);
      gameOverTimerRef.current = null;
    }
  };

  const showBanner = (msg: string) => {
    setBannerMessage(msg);
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = window.setTimeout(() => setBannerMessage(null), 3500);
  };

  // Persist settings & apply to audio + voice chat + 3D renderer
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore private-browsing storage restrictions
    }
    soundEngine.updateSettings(settings);
    voiceChatRef.current?.setAudioOutput(settings.muted, settings.masterVolume);
    sceneRef.current?.applyQuality(settings.videoQuality);
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(NAME_KEY, playerName);
    } catch {
      // ignore private-browsing storage restrictions
    }
  }, [playerName]);

  // Show full-screen wake loading screen only if Render takes >650ms (sleeping cold start!)
  useEffect(() => {
    if (connected || serverStatus !== 'waking') {
      setWakeOverlayArmed(false);
      if (connected) setWakeOverlayDismissed(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setWakeOverlayArmed(true);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [connected, serverStatus]);

  // Initialize Unified GameClient (Vercel + Neon Serverless in production, Socket.IO in local dev) & 3D HorrorScene
  useEffect(() => {
    const client = new GameClient(playerTokenRef.current, {
      onConnectedChange: (isConn, id) => {
        setConnected(isConn);
        setLocalId(id);
        if (id) voiceChatRef.current?.setLocalId(id);
        if (isConn) {
          setLobbyError(null);
          const saved = readActiveSession();
          if (saved?.roomCode && prevPhaseRef.current === 'menu') {
            queueMicrotask(() => {
              const activeClient = clientRef.current;
              if (!activeClient) return;
              void activeClient.checkSession(saved.roomCode).then((res) => {
                if (res?.active && res.roomCode && res.theme && res.role) {
                  setReconnectSession({
                    roomCode: res.roomCode,
                    theme: res.theme,
                    role: res.role,
                    timeRemaining: res.timeRemaining ?? 0,
                  });
                } else {
                  clearActiveSession();
                  setReconnectSession(null);
                }
              });
            });
          }
        }
      },
      onOnlineCount: (count) => {
        setOnlineCount(count);
      },
      onPingChange: (ms) => {
        setPingMs(ms);
        sceneRef.current?.setNetworkPing(ms);
      },
      onServerRegion: (region) => {
        setServerRegion(region);
      },
      onServerStatus: (status) => {
        setServerStatus(status);
      },
      onRoomState: (nextRoom) => {
        latestRoomRef.current = nextRoom;
        setRoom(nextRoom);
        const myId = client.getLocalId();
        setLocalId(myId);
        voiceChatRef.current?.setLocalId(myId);
        voiceChatRef.current?.syncHumanPeers(
          nextRoom.players.filter((p) => !p.isBot).map((p) => p.id)
        );

        if (nextRoom.phase === 'loading' || nextRoom.phase === 'playing') {
          clearGameOverTimer();
          setShowGameOverDelayed(false);
          setTimeUpJumpscare(false);
          if (nextRoom.code !== 'SOLO') {
            saveActiveSession(nextRoom.code);
          }

          const needsMapBuild =
            (prevPhaseRef.current !== 'loading' && prevPhaseRef.current !== 'playing') ||
            prevSeedRef.current !== nextRoom.mapSeed;

          if (needsMapBuild) {
            prevSeedRef.current = nextRoom.mapSeed;
            const isReconnectLoad = prevPhaseRef.current === 'reconnecting';
            const generated = generateMap(nextRoom.mapSeed, nextRoom.theme);
            setCurrentMap(generated);
            setShowMultiplayer(false);
            setReconnectSession(null);
            loadingMapRef.current = true;
            setLoadingState({
              active: true,
              theme: nextRoom.theme,
              progress: 8,
              stage: isReconnectLoad ? 'Reconnecting to squad...' : 'Preparing nightmare...',
              isReconnect: isReconnectLoad,
            });

            void (async () => {
              await sceneRef.current?.loadMatchMapAsync(
                nextRoom.mapSeed,
                nextRoom.theme,
                myId,
                (pct, stage) => {
                  setLoadingState((prev) =>
                    prev ? { ...prev, progress: pct, stage } : null
                  );
                }
              );
              loadingMapRef.current = false;
              if (latestRoomRef.current) {
                sceneRef.current?.syncState(latestRoomRef.current, myId);
              }
              soundEngine.setTheme(nextRoom.theme);

              // Signal ready & wait if other human players are still loading!
              if (latestRoomRef.current?.phase === 'loading') {
                setLoadingState((prev) =>
                  prev
                    ? {
                        ...prev,
                        progress: 100,
                        stage: `Waiting for other players (${latestRoomRef.current?.readyCount ?? 1}/${latestRoomRef.current?.humanTotal ?? 1})...`,
                      }
                    : null
                );
                client.clientReady();
              } else {
                soundEngine.setMusicMode('gameplay');
                voiceChatRef.current?.unlockAudio();
                setLoadingState(null);
              }
            })();
          } else if (nextRoom.phase === 'loading' && !loadingMapRef.current) {
            setLoadingState((prev) =>
              prev
                ? {
                    ...prev,
                    progress: 100,
                    stage: `Waiting for other players (${nextRoom.readyCount ?? 1}/${nextRoom.humanTotal ?? 1})...`,
                  }
                : null
            );
          } else if (nextRoom.phase === 'playing' && !loadingMapRef.current) {
            if (prevPhaseRef.current === 'loading') {
              soundEngine.setMusicMode('gameplay');
              voiceChatRef.current?.unlockAudio();
              setLoadingState(null);
            }
            sceneRef.current?.syncState(nextRoom, myId);
          }

          // Activate Bible verse speech recognition ONLY while a verse is actually on screen (near Shrine or Entity)!
          // Prevents SpeechRecognition from hijacking Mobile/Desktop mic away from Team Voice Chat when no verse is active!
          const me = nextRoom.players.find((p) => p.id === myId);
          if (me && me.status === 'alive' && nextRoom.phase === 'playing' && !loadingMapRef.current) {
            const distCreature = Math.hypot(nextRoom.creature.x - me.x, nextRoom.creature.z - me.z);
            const nearShrine = nextRoom.shrines.some(
              (s) => !s.completed && Math.hypot(s.x - me.x, s.z - me.z) < 3.4
            );
            const entityDanger =
              distCreature < 19 &&
              nextRoom.creature.behavior !== 'retreat' &&
              nextRoom.creature.stunTimer <= 0;

            if (nearShrine || entityDanger) {
              if (!activeVerseRef.current) {
                const chosen = DEFENSE_VERSES[Math.floor(Math.random() * DEFENSE_VERSES.length)];
                activeVerseRef.current = chosen;
                setActiveVerse(chosen);
                voiceRef.current?.setVerse(chosen);
                if (!voiceRef.current?.isActive() && !voiceRef.current?.isDenied()) {
                  voiceRef.current?.start();
                }
              }
            } else if (activeVerseRef.current) {
              activeVerseRef.current = null;
              setActiveVerse(null);
              voiceRef.current?.setVerse(null);
              voiceRef.current?.stop();
              void voiceChatRef.current?.ensureMicTrackAlive();
            }
          } else if (activeVerseRef.current) {
            activeVerseRef.current = null;
            setActiveVerse(null);
            voiceRef.current?.setVerse(null);
            voiceRef.current?.stop();
            void voiceChatRef.current?.ensureMicTrackAlive();
          }
        } else if (nextRoom.phase === 'lobby') {
          clearGameOverTimer();
          clearActiveSession();
          setLoadingState(null);
          voiceRef.current?.stop();
          activeVerseRef.current = null;
          setActiveVerse(null);
          if (prevPhaseRef.current === 'playing' || prevPhaseRef.current === 'ended') {
            sceneRef.current?.exitPointerLock();
            sceneRef.current?.setupMenuHallway();
          }
          soundEngine.setMusicMode('lobby');
          setShowMultiplayer(true);
        } else if (nextRoom.phase === 'ended') {
          clearActiveSession();
          setLoadingState(null);
          sceneRef.current?.syncState(nextRoom, myId);
          voiceRef.current?.stop();
          activeVerseRef.current = null;
          setActiveVerse(null);
          sceneRef.current?.exitPointerLock();
          soundEngine.setMusicMode('gameover');
          const meEnded = nextRoom.players.find((p) => p.id === myId);
          clearGameOverTimer();
          if (nextRoom.endedByTimeout) {
            // Show global "TIME'S UP — YOU ALL GET KILLED" jumpscare to EVERY player for 3.4s!
            setTimeUpJumpscare(true);
            sceneRef.current?.triggerTimeoutJumpscare();
            gameOverTimerRef.current = window.setTimeout(() => {
              gameOverTimerRef.current = null;
              setTimeUpJumpscare(false);
              setShowGameOverDelayed(true);
            }, 3400);
          } else if (meEnded?.status === 'eliminated' || meEnded?.status === 'chaired') {
            gameOverTimerRef.current = window.setTimeout(() => {
              gameOverTimerRef.current = null;
              setShowGameOverDelayed(true);
            }, 2200);
          } else {
            setShowGameOverDelayed(true);
          }
        }

        prevPhaseRef.current = nextRoom.phase;
      },
      onGameEvent: (evt: GameEventPayload) => {
        if (evt.message) {
          showBanner(evt.message);
        }
        if (evt.vfx) {
          sceneRef.current?.triggerSkillVfx(evt.vfx, evt.x, evt.z, evt.playerId);
        }
        if (evt.type === 'time_up') {
          setTimeUpJumpscare(true);
          sceneRef.current?.triggerTimeoutJumpscare();
        }
        if (evt.type === 'player_hit' || evt.type === 'player_downed') {
          sceneRef.current?.triggerBonkSwing();
        }
        if (
          (evt.type === 'player_hit' || evt.type === 'player_downed') &&
          evt.playerId === client.getLocalId()
        ) {
          if (evt.type === 'player_hit') {
            // Post-1st-bonk adrenaline burst: instantly restore stamina & clear exhaustion so you can sprint away!
            sceneRef.current?.triggerHitAdrenaline();
          }
          setBonkFlash(true);
          window.setTimeout(() => setBonkFlash(false), 420);
        }
        switch (evt.sound) {
          case 'creature_step':
            if (evt.x !== undefined && evt.z !== undefined) soundEngine.playCreatureStep(evt.x, evt.z);
            break;
          case 'creature_breath':
          case 'creature_growl':
          case 'creature_roar':
            if (evt.x !== undefined && evt.z !== undefined) {
              soundEngine.playCreatureVocal(evt.sound, evt.x, evt.z);
            }
            break;
          case 'door_open':
          case 'door_close':
          case 'door_slam':
            soundEngine.playDoor(evt.sound === 'door_slam', evt.x ?? 0, evt.z ?? 0);
            break;
          case 'locker_close':
          case 'locker_rattle':
          case 'hiding_enter':
          case 'hiding_exit':
            soundEngine.playLocker(evt.sound === 'locker_rattle', evt.x ?? 0, evt.z ?? 0);
            break;
          case 'pickup_key':
          case 'key_insert':
            soundEngine.playPickup(true);
            break;
          case 'pickup_valuable':
            soundEngine.playPickup(false);
            break;
          case 'power_out':
            soundEngine.playPowerOutage(false);
            break;
          case 'power_on':
            soundEngine.playPowerOutage(true);
            break;
          case 'jumpscare':
            // Deduplicated: local chair catch & time_up screams are triggered once inside HorrorScene!
            break;
          case 'skill_heal':
            soundEngine.playSkillSound('heal', evt.x, evt.z);
            break;
          case 'skill_decode':
            soundEngine.playSkillSound('decode', evt.x, evt.z);
            break;
          case 'skill_stun':
            soundEngine.playSkillSound('stun', evt.x, evt.z);
            break;
          case 'skill_speed':
            soundEngine.playSkillSound('speed', evt.x, evt.z);
            break;
          case 'escaped':
          case 'exit_unlocked':
            soundEngine.playEscaped();
            break;
          case 'holy_repel':
            soundEngine.playHolyRepel();
            sceneRef.current?.triggerHolyBurst();
            break;
          case 'mimic_human':
          case 'mimic_cat':
          case 'mimic_dog':
            soundEngine.playMimicLure(evt.sound, evt.x ?? 0, evt.z ?? 0);
            break;
          case 'mimic_reveal':
            soundEngine.playMimicReveal(evt.x ?? 0, evt.z ?? 0);
            break;
          case 'distant_knock':
          case 'whisper':
          case 'creak':
          case 'phantom_step':
            soundEngine.playScaryAmbient(evt.sound, evt.x, evt.z);
            break;
          case 'baby_laugh':
            soundEngine.playBabyLaugh(evt.x, evt.z);
            break;
          case 'baby_cry':
            soundEngine.playBabyCry(evt.x, evt.z);
            break;
          case 'thunder':
            soundEngine.playThunder();
            sceneRef.current?.triggerLightning();
            if (Math.random() < 0.45) {
              soundEngine.playJumpScareSting();
              setAmbientScareFlash(true);
              window.setTimeout(() => setAmbientScareFlash(false), 240);
            }
            break;
          case 'skill_check_great':
            soundEngine.playSkillCheck('great');
            break;
          case 'electric_shock':
          case 'skill_check_miss':
            soundEngine.playElectricShock(evt.x, evt.z);
            if (evt.x !== undefined && evt.z !== undefined && evt.playerId) {
              sceneRef.current?.triggerElectricShock(evt.x, evt.z, evt.playerId);
            }
            break;
          case 'flashlight_blind':
            soundEngine.playFlashlightBlind();
            break;
          case 'help_ping':
            soundEngine.playHelpPing();
            break;
          case 'owl_squeak':
            soundEngine.playOwlSqueak(false, evt.x, evt.z);
            break;
          case 'owl_screech':
            soundEngine.playOwlSqueak(true, evt.x, evt.z);
            break;
          case 'bat_squeak':
            soundEngine.playBatSqueak(false, evt.x, evt.z);
            break;
          case 'bat_screech':
            soundEngine.playBatSqueak(true, evt.x, evt.z);
            break;
          case 'entity_swim':
            soundEngine.playSwimStroke(true, evt.x, evt.z);
            break;
          default:
            break;
        }
        // If this player opened a Battery Surge chest, instantly recharge battery & stamina!
        if (
          evt.type === 'chest_opened' &&
          evt.playerId === client.getLocalId() &&
          evt.message?.includes('Battery Surge')
        ) {
          sceneRef.current?.rechargeBattery();
          sceneRef.current?.rechargeBattery();
        }
      },
      onVoiceSignal: (fromPeerId, payload) => {
        void voiceChatRef.current?.handleSignal(fromPeerId, payload);
      },
      onRoomClosed: (reason) => {
        clearActiveSession();
        setLoadingState(null);
        voiceRef.current?.stop();
        voiceChatRef.current?.disableMic();
        setVoiceMicOn(false);
        voiceChatRef.current?.syncHumanPeers([]);
        activeVerseRef.current = null;
        setActiveVerse(null);
        setRoom(null);
        setLobbyError(reason);
        setShowMultiplayer(true);
        prevPhaseRef.current = 'menu';
        prevSeedRef.current = -1;
        sceneRef.current?.exitPointerLock();
        sceneRef.current?.setupMenuHallway();
        soundEngine.setMusicMode('menu');
      },
    });
    clientRef.current = client;

    voiceChatRef.current = new VoiceChatManager(
      (toPeerId, payload) => client.sendVoiceSignal(toPeerId, payload),
      (ids) => setSpeakingIds(ids),
      (lvl) => setMicLevel(lvl)
    );
    voiceChatRef.current.setLocalId(client.getLocalId());
    voiceChatRef.current.setAudioOutput(settings.muted, settings.masterVolume);

    if (mountRef.current) {
      try {
        sceneRef.current = new HorrorScene(mountRef.current, {
          onSendInput: (input) => client.sendInput(input),
          onInteract: () => client.interact(),
          onStopInteract: () => client.stopInteract(),
          onUseSkill: () => client.useSkill(),
          onCallHelp: () => client.callForHelp(),
          onToggleMic: () => void handleToggleVoiceMic(),
          onToggleMinimap: () => setMinimapOpen((prev) => !prev),
          onFlashlightBlind: () => client.triggerFlashlightBlind(),
          onPromptChange: (p) => setPrompt(p),
          onFlashlightChange: (on) => setFlashlightOn(on),
          onPointerLockChange: (locked) => setIsPointerLocked(locked),
          onVitalsChange: (v) => setVitals(v),
          onFpsChange: (f) => setFps(f),
          onSpectateTargetChange: (lbl) => setSpectateLabel(lbl),
        });
        sceneRef.current.applyQuality(settings.videoQuality);
      } catch (err) {
        console.error('[HorrorScene] WebGL initialization failed:', err);
        showBanner('3D WebGL failed to start — enable Hardware Acceleration or close extra tabs.');
      }
    }

    voiceRef.current = new ScriptureVoiceEngine({
      onProgress: (matched, heard, mismatch) => {
        setVerseMatchedCount(matched);
        setLastHeardWord(heard);
        setVerseMismatch(mismatch);
      },
      onComplete: () => {
        client.repelCreature();
        soundEngine.playHolyRepel();
        sceneRef.current?.triggerHolyBurst();
        activeVerseRef.current = null;
        setActiveVerse(null);
        voiceRef.current?.stop();
        void voiceChatRef.current?.ensureMicTrackAlive();
      },
      onMicLevel: (lvl) => {
        if (!voiceChatRef.current?.isMicEnabled()) {
          setMicLevel(lvl);
        }
      },
      onStatusChange: (st) => setMicStatus(st),
    });

    return () => {
      clearGameOverTimer();
      if (bannerTimerRef.current !== null) window.clearTimeout(bannerTimerRef.current);
      voiceRef.current?.stop();
      voiceChatRef.current?.dispose();
      client.dispose();
      sceneRef.current?.dispose();
    };
  }, []);

  const handleFindMatch = async () => {
    setLobbyError(null);
    const client = clientRef.current;
    if (!client) return;
    if (!connected && serverStatus === 'waking') {
      setWakeOverlayDismissed(false);
      setWakeOverlayArmed(true);
    }
    setLobbyBusy(true);
    const res = await client.findMatch(playerName);
    setLobbyBusy(false);
    if (!res.ok) {
      setLobbyError(res.error || 'Could not find a match.');
    } else if (res.state) {
      setRoom(res.state);
      soundEngine.setMusicMode('lobby');
    }
  };

  const handleCreateRoom = async (autoStart = false, soloTheme?: LocationTheme, soloRole?: SurvivorRole) => {
    setLobbyError(null);
    const client = clientRef.current;
    if (!client) return;
    setLobbyBusy(true);

    if (autoStart) {
      const res = await client.playSolo(playerName, soloRole ?? 'decoder', soloTheme);
      setLobbyBusy(false);
      if (!res.ok) {
        setLobbyError(res.error || 'Could not start solo match.');
      } else if (res.state) {
        setRoom(res.state);
      }
      return;
    }

    if (!connected && serverStatus === 'waking') {
      setWakeOverlayDismissed(false);
      setWakeOverlayArmed(true);
    }
    const res = await client.createRoom(playerName);
    setLobbyBusy(false);
    if (!res.ok) {
      setLobbyError(res.error || 'Could not create room.');
    } else if (res.state) {
      setRoom(res.state);
      soundEngine.setMusicMode('lobby');
    }
  };

  const handleSelectRole = (role: SurvivorRole) => {
    clientRef.current?.selectRole(role);
  };

  const handleJoinRoom = async (code: string) => {
    setLobbyError(null);
    const client = clientRef.current;
    if (!client) return;
    if (!connected && serverStatus === 'waking') {
      setWakeOverlayDismissed(false);
      setWakeOverlayArmed(true);
    }
    setLobbyBusy(true);
    const res = await client.joinRoom(code, playerName);
    setLobbyBusy(false);
    if (!res.ok) {
      setLobbyError(res.error || 'Could not join room.');
    } else if (res.state) {
      setRoom(res.state);
      soundEngine.setMusicMode('lobby');
    }
  };

  const handleLeaveRoom = () => {
    clearGameOverTimer();
    clearActiveSession();
    setReconnectSession(null);
    setLoadingState(null);
    clientRef.current?.leaveRoom();
    voiceRef.current?.stop();
    voiceChatRef.current?.disableMic();
    setVoiceMicOn(false);
    voiceChatRef.current?.syncHumanPeers([]);
    activeVerseRef.current = null;
    setActiveVerse(null);
    setRoom(null);
    setShowMultiplayer(false);
    prevPhaseRef.current = 'menu';
    prevSeedRef.current = -1;
    sceneRef.current?.exitPointerLock();
    sceneRef.current?.setupMenuHallway();
    soundEngine.setMusicMode('menu');
  };

  const handleReconnectMatch = async () => {
    if (!reconnectSession || !clientRef.current) return;
    setReconnectBusy(true);
    prevPhaseRef.current = 'reconnecting';
    prevSeedRef.current = -1;
    setLoadingState({
      active: true,
      theme: reconnectSession.theme,
      progress: 5,
      stage: 'Reconnecting to ongoing match...',
      isReconnect: true,
    });
    const res = await clientRef.current.reconnectRoom(reconnectSession.roomCode);
    setReconnectBusy(false);
    if (!res.ok) {
      clearActiveSession();
      setReconnectSession(null);
      setLoadingState(null);
      prevPhaseRef.current = 'menu';
      showBanner(res.error || 'Match has already ended.');
    }
  };

  const handleAbandonReconnect = () => {
    if (!reconnectSession) return;
    clientRef.current?.abandonSession(reconnectSession.roomCode);
    clearActiveSession();
    setReconnectSession(null);
  };

  const handleToggleVoiceMic = async () => {
    const vc = voiceChatRef.current;
    if (!vc) return;
    vc.unlockAudio();
    if (vc.isMicEnabled()) {
      vc.disableMic();
      setVoiceMicOn(false);
      // Keep Bible verse listening alive if a verse is currently active!
      if (
        latestRoomRef.current?.phase === 'playing' &&
        activeVerseRef.current &&
        !voiceRef.current?.isActive() &&
        !voiceRef.current?.isDenied()
      ) {
        voiceRef.current?.start();
      }
      showBanner('Team Mic Muted (you can still hear teammates & recite verses)');
      return;
    }
    const res = await vc.enableMic();
    if (res.ok) {
      setVoiceMicOn(true);
      if (
        latestRoomRef.current?.phase === 'playing' &&
        activeVerseRef.current &&
        !voiceRef.current?.isActive()
      ) {
        voiceRef.current?.start();
      }
      showBanner(
        vc.getKnownPeerCount() > 0
          ? 'Team Voice Mic ON — Teammates can hear you!'
          : 'Team Voice Mic ON — Ready when teammates join!'
      );
    } else {
      setVoiceMicOn(false);
      setMicStatus('denied');
      showBanner(res.error || 'Allow microphone access in your browser.');
    }
  };

  const handleStartGame = (theme?: LocationTheme) => {
    clientRef.current?.startGame(theme);
  };

  const handleReturnLobby = () => {
    clientRef.current?.returnLobby();
  };

  const isPlaying = room?.phase === 'playing' || room?.phase === 'loading';
  const isEnded = room?.phase === 'ended';
  const showResultScreen = Boolean(isEnded && showGameOverDelayed && room && localId);

  useEffect(() => {
    if (!isPlaying) {
      setMinimapOpen(false);
    }
  }, [isPlaying]);

  // Redirect cleanly to #/results screen when a match finishes (and restore root URL when returning!)
  useEffect(() => {
    try {
      if (showResultScreen) {
        if (window.location.hash !== '#/results') {
          window.history.replaceState(null, '', '#/results');
        }
      } else if (window.location.hash === '#/results') {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
      }
    } catch {
      // ignore history restrictions
    }
  }, [showResultScreen]);

  const unlockMediaAndVerseSpeech = () => {
    voiceChatRef.current?.unlockAudio();
    // On mobile browsers, SpeechRecognition requires a user gesture to start — ensure it starts when a verse is active!
    if (
      latestRoomRef.current?.phase === 'playing' &&
      activeVerseRef.current &&
      voiceRef.current &&
      !voiceRef.current.isActive() &&
      !voiceRef.current.isDenied() &&
      voiceRef.current.isSupported()
    ) {
      voiceRef.current.start();
    }
  };

  return (
    <div
      className="relative w-full h-full overflow-hidden bg-[#050507]"
      onPointerDown={unlockMediaAndVerseSpeech}
      onTouchStart={unlockMediaAndVerseSpeech}
    >
      {/* 3D WebGL Canvas Mount (hidden when redirected to the dedicated full-screen Match Result Screen!) */}
      <div
        ref={mountRef}
        className={`absolute inset-0 w-full h-full ${showResultScreen ? 'hidden' : isPlaying ? '' : 'pointer-events-none'}`}
      />

      {/* Subtle atmospheric vignette on menus */}
      {!isPlaying && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 50% 45%, rgba(0,0,0,0.15) 0%, rgba(0,0,0,0.72) 75%, rgba(0,0,0,0.92) 100%)',
          }}
        />
      )}

      {/* Main Menu (hidden cleanly when dedicated full-screen pages are open) */}
      {!isPlaying && !isEnded && !showMultiplayer && !showSettings && !showLeaderboard && (
        <MainMenu
          playerName={playerName}
          onlineCount={onlineCount}
          connected={connected}
          isMobile={isMobile}
          onChangeName={setPlayerName}
          onPlay={() => {
            soundEngine.setMusicMode('menu');
            if (isMobile) void requestLandscapeFullscreen();
            setShowMultiplayer(true);
          }}
          onOpenSettings={() => {
            soundEngine.setMusicMode('menu');
            setShowSettings(true);
          }}
          onOpenLeaderboard={() => setShowLeaderboard(true)}
          muted={settings.muted}
          onToggleMute={() => setSettings((s) => ({ ...s, muted: !s.muted }))}
        />
      )}

      {/* Global Leaderboard Modal (Score & Time Finished only) */}
      {showLeaderboard && (
        <LeaderboardModal
          apiBaseUrl={SERVER_URL}
          onClose={() => setShowLeaderboard(false)}
        />
      )}

      {/* Multiplayer Create/Join/Lobby */}
      {showMultiplayer && !isPlaying && !isEnded && (
        <LobbyModal
          room={room}
          localId={localId}
          connected={connected}
          serverStatus={serverStatus}
          serverRegion={serverRegion}
          onlineCount={onlineCount}
          busy={lobbyBusy}
          error={lobbyError}
          deviceTier={deviceLayout.tier}
          voiceMicOn={voiceMicOn}
          onToggleMic={() => void handleToggleVoiceMic()}
          onFindMatch={handleFindMatch}
          onCreateRoom={() => handleCreateRoom(false)}
          onQuickPlay={(theme, role) => handleCreateRoom(true, theme, role)}
          onJoinRoom={handleJoinRoom}
          onSelectRole={handleSelectRole}
          onLeaveRoom={handleLeaveRoom}
          onStartGame={handleStartGame}
          onBackToMenu={() => {
            setShowMultiplayer(false);
            setLobbyError(null);
          }}
        />
      )}

      {/* Settings Modal */}
      {showSettings && (
        <SettingsModal
          settings={settings}
          onChange={setSettings}
          onBack={() => setShowSettings(false)}
        />
      )}

      {/* In-Game HUD (hidden while Loading Screen is compiling shaders!) */}
      {(isPlaying || (isEnded && !showGameOverDelayed)) && !loadingState?.active && room && localId && (
        <GameHUD
          room={room}
          localId={localId}
          map={currentMap}
          vitals={vitals}
          prompt={prompt}
          flashlightOn={flashlightOn}
          isPointerLocked={isPointerLocked}
          bannerMessage={bannerMessage}
          isMobile={isMobile}
          deviceTier={deviceLayout.tier}
          minimapOpen={minimapOpen}
          onToggleMinimap={() => setMinimapOpen((v) => !v)}
          onCloseMinimap={() => setMinimapOpen(false)}
          pingMs={pingMs}
          fps={fps}
          serverRegion={room.code === 'SOLO' ? null : serverRegion}
          activeVerse={activeVerse}
          verseMatchedCount={verseMatchedCount}
          verseMismatch={verseMismatch}
          lastHeardWord={lastHeardWord}
          micStatus={micStatus}
          micLevel={micLevel}
          voiceMicOn={voiceMicOn}
          timeUpJumpscare={timeUpJumpscare}
          spectateLabel={spectateLabel}
          speakingIds={speakingIds}
          onEnableMic={() => void handleToggleVoiceMic()}
          onSkillCheck={(outcome) => clientRef.current?.submitSkillCheck(outcome)}
          onRequestLock={() => sceneRef.current?.requestPointerLock()}
          onJoystickMove={(x, y) => sceneRef.current?.setJoystickInput(x, y)}
          onLookDelta={(dx, dy) => sceneRef.current?.addLookDelta(dx, dy)}
          onFreeLookChange={(active) => sceneRef.current?.setFreeLook(active)}
          onFreeLookDelta={(dx, dy) => sceneRef.current?.addFreeLookDelta(dx, dy)}
          onToggleMobileRun={(r) => sceneRef.current?.setMobileRunning(r)}
          onToggleMobileCrouch={(c) => sceneRef.current?.setMobileCrouching(c)}
          onInteract={() => {
            sceneRef.current?.setMobileHoldingInteract(true);
            clientRef.current?.interact();
          }}
          onInteractStop={() => {
            sceneRef.current?.setMobileHoldingInteract(false);
            clientRef.current?.stopInteract();
          }}
          onUseSkill={() => clientRef.current?.useSkill()}
          onCallHelp={() => clientRef.current?.callForHelp()}
          onToggleFlashlight={() => sceneRef.current?.toggleFlashlight()}
          onCycleSpectator={() => sceneRef.current?.cycleSpectator()}
          onOpenSettings={() => setShowSettings(true)}
          onQuitGame={handleLeaveRoom}
          ambientScareFlash={ambientScareFlash}
          bonkFlash={bonkFlash}
        />
      )}

      {/* Full-Screen Render Server Wake-Up Loading Screen (auto-hides on connect; skippable for instant Solo) */}
      {!connected &&
        serverStatus === 'waking' &&
        wakeOverlayArmed &&
        !wakeOverlayDismissed &&
        !isPlaying &&
        !loadingState?.active && (
          <ServerWakeOverlay
            region={serverRegion}
            onSkipToMenu={() => setWakeOverlayDismissed(true)}
          />
        )}

      {/* Pre-Match & Reconnect Loading Screen */}
      {loadingState?.active && (
        <LoadingOverlay
          theme={loadingState.theme}
          progress={loadingState.progress}
          stage={loadingState.stage}
          isReconnect={loadingState.isReconnect}
        />
      )}

      {/* Reconnect or Quit Modal on Browser Refresh during Active Match */}
      {reconnectSession && !isPlaying && !loadingState?.active && (
        <ReconnectModal
          session={reconnectSession}
          busy={reconnectBusy}
          onReconnect={handleReconnectMatch}
          onQuit={handleAbandonReconnect}
        />
      )}

      {/* Dedicated Full-Screen Match Result Page (replaces modal on Win / Lose / Draw!) */}
      {showResultScreen && room && localId && (
        <MatchResultScreen
          room={room}
          localId={localId}
          onPlayAgain={() => handleStartGame()}
          onReturnToLobby={handleReturnLobby}
          onBackToMenu={handleLeaveRoom}
        />
      )}

      {/* Mandatory Landscape Lock Overlay for Mobile Devices */}
      {isMobile && isPortrait && (
        <RotateDeviceOverlay onRequestFullscreen={requestLandscapeFullscreen} />
      )}
    </div>
  );
};

export default App;
