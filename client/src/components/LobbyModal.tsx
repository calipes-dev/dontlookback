import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Copy,
  Check,
  Plus,
  LogIn,
  Users,
  Play,
  Search,
  Bot,
  Info,
  X,
  HeartPulse,
  BookOpen,
  ShieldAlert,
  Wind,
  MapPin,
  Mic,
  MicOff,
} from 'lucide-react';
import { LocationTheme, RoomStatePayload, SurvivorRole } from '@shared/types';
import { ROLE_LIST, ROLE_ORDER, RoleDefinition, SURVIVOR_ROLES } from '@shared/roles';
import type { DeviceTier } from '../utils/deviceLayout';

interface LobbyModalProps {
  room: RoomStatePayload | null;
  localId: string | null;
  connected: boolean;
  serverStatus?: 'ready' | 'waking' | 'connecting';
  serverRegion?: string | null;
  onlineCount: number;
  busy: boolean;
  error: string | null;
  deviceTier?: DeviceTier;
  voiceMicOn?: boolean;
  onToggleMic?: () => void;
  onFindMatch: () => void;
  onCreateRoom: () => void;
  onQuickPlay: (theme?: LocationTheme, role?: SurvivorRole) => void;
  onJoinRoom: (code: string) => void;
  onSelectRole: (role: SurvivorRole) => void;
  onLeaveRoom: () => void;
  onStartGame: (theme?: LocationTheme) => void;
  onBackToMenu: () => void;
}

const THEMES: { id: LocationTheme | 'random'; label: string }[] = [
  { id: 'random', label: 'Random' },
  { id: 'hospital', label: 'Hospital' },
  { id: 'school', label: 'School' },
  { id: 'underground', label: 'Underground' },
  { id: 'amusement_park', label: 'Amusement Park' },
];

const RoleIcon: React.FC<{ role: SurvivorRole; className?: string }> = ({ role, className = 'w-6 h-6' }) => {
  switch (role) {
    case 'healer':
      return <HeartPulse className={className} />;
    case 'decoder':
      return <BookOpen className={className} />;
    case 'rescuer':
      return <ShieldAlert className={className} />;
    case 'support':
      return <Wind className={className} />;
  }
};

export const LobbyModal: React.FC<LobbyModalProps> = ({
  room,
  localId,
  connected,
  serverStatus = 'connecting',
  serverRegion = null,
  onlineCount,
  busy,
  error,
  deviceTier = 'desktop',
  voiceMicOn = false,
  onToggleMic,
  onFindMatch,
  onCreateRoom,
  onQuickPlay,
  onJoinRoom,
  onSelectRole,
  onLeaveRoom,
  onStartGame,
  onBackToMenu,
}) => {
  // Full-screen views: 'modes' | 'join' | 'solo_select' | (room active = Create Match / Find Match Lobby Screen)
  const [view, setView] = useState<'modes' | 'join' | 'solo_select'>('modes');
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [selectedTheme, setSelectedTheme] = useState<LocationTheme | 'random'>('random');
  const [soloRole, setSoloRole] = useState<SurvivorRole>('decoder');
  const [optimisticRole, setOptimisticRole] = useState<{ role: SurvivorRole; until: number } | null>(null);

  const [hoveredInfoRole, setHoveredInfoRole] = useState<SurvivorRole | null>(null);
  const [pinnedInfoRole, setPinnedInfoRole] = useState<SurvivorRole | null>(null);

  const isTablet = deviceTier === 'tablet';
  const canHoverPointer =
    typeof window !== 'undefined' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  useEffect(() => {
    setHoveredInfoRole(null);
    setPinnedInfoRole(null);
    setOptimisticRole(null);
  }, [room?.code, view]);

  const localPlayer = room?.players.find((p) => p.id === localId);
  const isHost = localPlayer?.isHost ?? false;

  useEffect(() => {
    if (optimisticRole && localPlayer?.role === optimisticRole.role) {
      setOptimisticRole(null);
    }
  }, [localPlayer?.role, optimisticRole]);

  const serverRole = localPlayer?.role ?? 'decoder';
  const effectiveRoomRole =
    optimisticRole && Date.now() < optimisticRole.until ? optimisticRole.role : serverRole;
  const activeRole = room ? effectiveRoomRole : soloRole;

  const activeInfoRole: SurvivorRole | null = pinnedInfoRole ?? (canHoverPointer ? hoveredInfoRole : null);
  const activeInfoDef: RoleDefinition | null = activeInfoRole ? SURVIVOR_ROLES[activeInfoRole] : null;

  const handleRoomRolePick = (role: SurvivorRole) => {
    setPinnedInfoRole(null);
    setHoveredInfoRole(null);
    setOptimisticRole({ role, until: Date.now() + 2600 });
    onSelectRole(role);
  };

  const copyCode = () => {
    if (!room) return;
    navigator.clipboard?.writeText(room.code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const isMatchmaking = Boolean(room?.isMatchmaking);
  const humansInRoom = room ? room.players.filter((p) => !p.isBot) : [];
  const takenRoles = new Set<SurvivorRole>(humansInRoom.map((p) => p.role));
  const missingRoles = ROLE_ORDER.filter((r) => !takenRoles.has(r));
  const botFillRoles: SurvivorRole[] = [];
  const waitingSlots = Math.max(0, 4 - humansInRoom.length);
  if (room && !isMatchmaking) {
    let idx = 0;
    while (humansInRoom.length + botFillRoles.length < 4) {
      botFillRoles.push(missingRoles.shift() ?? ROLE_ORDER[idx % ROLE_ORDER.length]);
      idx++;
    }
  }
  const canStartMatch = !isMatchmaking || humansInRoom.length >= 2;
  const matchmakingCountdown = room?.matchmakingCountdown ?? 0;

  /** Clean, minimal Free Character Cards with non-nested sibling (i) Info button */
  const renderCharacterGrid = (selected: SurvivorRole, onPick: (role: SurvivorRole) => void) => (
    <div className="relative">
      <div className={`grid grid-cols-2 sm:grid-cols-4 ${isTablet ? 'gap-4' : 'gap-2.5 sm:gap-3.5'}`}>
        {ROLE_LIST.map((r) => {
          const isSelected = selected === r.id;
          return (
            <div key={r.id} className="relative">
              <button
                type="button"
                onClick={() => onPick(r.id)}
                className={`w-full h-full relative group flex flex-col items-center justify-center rounded-2xl border-2 transition cursor-pointer select-none touch-manipulation active:scale-95 ${
                  isTablet ? 'p-5' : 'p-3.5 sm:p-5'
                } ${
                  isSelected
                    ? 'bg-zinc-900 shadow-[0_0_24px_rgba(0,0,0,0.65)] scale-[1.01]'
                    : 'bg-zinc-950/75 border-zinc-800 hover:border-zinc-600 hover:bg-zinc-900/80'
                }`}
                style={
                  isSelected
                    ? {
                        borderColor: r.color,
                        boxShadow: `0 0 22px ${r.color}30`,
                      }
                    : undefined
                }
              >
                <span
                  className={`absolute top-2.5 left-2.5 px-1.5 py-0.5 rounded bg-emerald-950/90 border border-emerald-600/70 font-bold uppercase tracking-wider text-emerald-300 pointer-events-none ${
                    isTablet ? 'text-[10px]' : 'text-[9px]'
                  }`}
                >
                  Free
                </span>

                <div
                  className={`mt-4 sm:mt-3 mb-2 rounded-full flex items-center justify-center border-2 transition-transform group-hover:scale-105 pointer-events-none ${
                    isTablet ? 'w-16 h-16' : 'w-12 h-12 sm:w-14 sm:h-14'
                  }`}
                  style={{
                    borderColor: r.color,
                    backgroundColor: `${r.color}20`,
                    color: r.color,
                  }}
                >
                  <RoleIcon role={r.id} className={isTablet ? 'w-8 h-8' : 'w-6 h-6 sm:w-7 sm:h-7'} />
                </div>

                <div
                  className={`font-bold text-zinc-100 uppercase tracking-wider pointer-events-none ${
                    isTablet ? 'text-base' : 'text-xs sm:text-sm'
                  }`}
                >
                  {r.title}
                </div>
                <div
                  className={`text-zinc-400 mt-0.5 pointer-events-none ${
                    isTablet ? 'text-xs' : 'text-[10px] sm:text-[11px]'
                  }`}
                >
                  {r.codename}
                </div>
              </button>

              <button
                type="button"
                aria-label={`${r.title} info`}
                onMouseEnter={() => {
                  if (canHoverPointer) setHoveredInfoRole(r.id);
                }}
                onMouseLeave={() => {
                  if (canHoverPointer) setHoveredInfoRole((cur) => (cur === r.id ? null : cur));
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setPinnedInfoRole((cur) => (cur === r.id ? null : r.id));
                }}
                className={`absolute top-2 right-2 z-10 rounded-full border flex items-center justify-center transition cursor-pointer touch-manipulation ${
                  isTablet ? 'w-7 h-7' : 'w-6 h-6'
                } ${
                  activeInfoRole === r.id
                    ? 'bg-amber-400 border-amber-300 text-zinc-950'
                    : 'bg-zinc-950/90 border-zinc-600 text-zinc-300 hover:border-white hover:text-white'
                }`}
              >
                <Info className={isTablet ? 'w-4 h-4' : 'w-3.5 h-3.5'} />
              </button>
            </div>
          );
        })}
      </div>

      {/* Role Skill Details Popover */}
      {activeInfoDef && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${
            pinnedInfoRole ? 'bg-black/60 backdrop-blur-xs pointer-events-auto' : 'pointer-events-none'
          }`}
          onClick={() => {
            if (pinnedInfoRole) {
              setPinnedInfoRole(null);
              setHoveredInfoRole(null);
            }
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-zinc-950/95 border-2 shadow-[0_24px_80px_rgba(0,0,0,0.95)] p-5 backdrop-blur-md"
            style={{
              borderColor: activeInfoDef.color,
              boxShadow: `0 0 36px ${activeInfoDef.color}38, 0 24px 70px rgba(0,0,0,0.92)`,
            }}
          >
            <div className="flex items-start justify-between gap-3 border-b border-zinc-800 pb-3 mb-3">
              <div className="flex items-center gap-2.5">
                <div
                  className="w-10 h-10 rounded-full flex items-center justify-center border"
                  style={{
                    borderColor: activeInfoDef.color,
                    backgroundColor: `${activeInfoDef.color}22`,
                    color: activeInfoDef.color,
                  }}
                >
                  <RoleIcon role={activeInfoDef.id} className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold uppercase tracking-wider text-zinc-100">
                    {activeInfoDef.title}
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    {activeInfoDef.codename} &bull; {activeInfoDef.tag}
                  </div>
                </div>
              </div>
              {pinnedInfoRole && (
                <button
                  type="button"
                  onClick={() => {
                    setPinnedInfoRole(null);
                    setHoveredInfoRole(null);
                  }}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer transition touch-manipulation"
                  aria-label="Close character info"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="space-y-2.5">
              <div className="p-2.5 rounded-xl bg-zinc-900/90 border border-zinc-800">
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                  [Q] {activeInfoDef.skillName} &bull; {activeInfoDef.skillCooldown}s
                </div>
                <p className="text-xs text-zinc-200 mt-1 leading-relaxed">{activeInfoDef.skillDesc}</p>
              </div>

              <div className="text-xs text-zinc-300 leading-relaxed">
                <span className="text-zinc-400 font-semibold uppercase text-[10px] tracking-wider block">
                  Passive
                </span>
                {activeInfoDef.passiveDesc}
              </div>

              <div className="text-[11px] text-zinc-400 italic pt-1 border-t border-zinc-800/80">
                {activeInfoDef.appearanceDesc}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  /** Map / Location Selector (Shown ONLY for Solo or Room Host!) */
  const renderLocationSelector = () => (
    <div className="mt-5 pt-4 border-t border-zinc-800/80">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-400 mb-2.5">
        <MapPin className="w-3.5 h-3.5 text-red-400" /> Choose Location
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSelectedTheme(t.id)}
            className={`rounded-xl font-semibold border transition cursor-pointer touch-manipulation ${
              isTablet ? 'px-3 py-3 text-sm' : 'px-3 py-2.5 text-xs'
            } ${
              selectedTheme === t.id
                ? 'bg-red-950/85 border-red-500 text-white shadow-[0_0_12px_rgba(220,38,38,0.3)]'
                : 'bg-zinc-950/75 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );

  // Compute header title & back handler for each dedicated full-screen page
  const pageTitle = room
    ? isMatchmaking
      ? 'FIND MATCH'
      : 'CREATE MATCH'
    : view === 'solo_select'
    ? 'PLAY SOLO'
    : view === 'join'
    ? 'JOIN ROOM'
    : 'PLAY';

  const handleHeaderBack = () => {
    setPinnedInfoRole(null);
    setHoveredInfoRole(null);
    if (room) {
      setView('modes');
      onLeaveRoom();
    } else if (view !== 'modes') {
      setView('modes');
    } else {
      onBackToMenu();
    }
  };

  return (
    <div className="fixed inset-0 z-20 flex flex-col bg-[#060609]/96 backdrop-blur-md pointer-events-auto overflow-hidden safe-area-hud">
      {/* ==================== FULL-SCREEN TOP NAVIGATION BAR ==================== */}
      <header className="shrink-0 w-full border-b border-zinc-800/80 bg-[#08080c]/95 px-4 sm:px-8 py-3.5 sm:py-4">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleHeaderBack}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 text-xs font-semibold uppercase tracking-wider text-zinc-200 hover:text-white transition cursor-pointer touch-manipulation"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
            <h1 className="font-horror text-xl sm:text-2xl font-bold tracking-widest text-zinc-100">
              {pageTitle}
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Online status on mode screen */}
            {!room && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono-hud uppercase tracking-wider text-zinc-400">
                <span
                  className={`w-2 h-2 rounded-full ${
                    connected ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'
                  }`}
                />
                {connected
                  ? serverRegion
                    ? `${serverRegion} · ${onlineCount} Online`
                    : `${onlineCount} Online`
                  : serverStatus === 'waking'
                  ? 'Waking Server...'
                  : 'Connecting...'}
              </span>
            )}

            {/* Voice Mic & Room Code when inside Create Match / Find Match lobby */}
            {room && (
              <>
                {onToggleMic && (
                  <button
                    type="button"
                    onClick={onToggleMic}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[11px] font-bold uppercase tracking-wider cursor-pointer transition touch-manipulation ${
                      voiceMicOn
                        ? 'bg-emerald-950/85 border-emerald-500 text-emerald-200'
                        : 'bg-zinc-900 border-zinc-700 text-zinc-300 hover:border-zinc-500'
                    }`}
                    title="Toggle Team Voice Mic"
                  >
                    {voiceMicOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                    <span>{voiceMicOn ? 'Mic On' : 'Mic Off'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={copyCode}
                  className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-700 hover:border-red-600 transition cursor-pointer touch-manipulation"
                  title="Copy Room Code"
                >
                  <span className="text-[10px] uppercase tracking-wider text-zinc-400">Code</span>
                  <span className="font-mono-hud text-sm font-bold tracking-[0.2em] text-red-400">
                    {room.code}
                  </span>
                  {copied ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4 text-zinc-400" />
                  )}
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* ==================== MAIN FULL-SCREEN CONTENT ==================== */}
      <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-5 sm:py-8">
        <div className="max-w-5xl mx-auto">
          {!connected && serverStatus === 'waking' && !room && (
            <div className="mb-5 px-4 py-3 rounded-xl bg-amber-950/45 border border-amber-700/50 text-amber-200 text-xs leading-relaxed">
              Waking the free game server (~20–40s after idle). Multiplayer connects automatically once awake — <span className="font-semibold text-white">Play Solo</span> starts instantly!
            </div>
          )}

          {error && (
            <div className="mb-5 px-4 py-3 rounded-xl bg-red-950/65 border border-red-700/75 text-red-200 text-xs">
              {error}
            </div>
          )}

          {/* ==================== SCREEN 1: MODE SELECTION ==================== */}
          {!room && view === 'modes' && (
            <div className="py-2 sm:py-6">
              <p className="text-xs uppercase tracking-[0.22em] text-zinc-400 mb-4">
                Choose how you want to play
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onFindMatch}
                  className="group flex items-center gap-4 p-5 sm:p-6 rounded-2xl bg-red-950/65 hover:bg-red-900/80 disabled:opacity-50 border border-red-500/75 text-left transition cursor-pointer touch-manipulation"
                >
                  <div className="w-12 h-12 rounded-xl bg-red-900/80 border border-red-500/60 flex items-center justify-center text-white shrink-0">
                    <Search className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm sm:text-base font-bold uppercase tracking-[0.14em] text-white">
                      {busy ? 'Searching...' : 'Find Match'}
                    </div>
                    <div className="text-xs text-red-200/75 mt-0.5">
                      Match online with real survivors
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setPinnedInfoRole(null);
                    setView('solo_select');
                  }}
                  className="group flex items-center gap-4 p-5 sm:p-6 rounded-2xl bg-zinc-950/80 hover:bg-zinc-900 disabled:opacity-50 border border-zinc-800 hover:border-zinc-600 text-left transition cursor-pointer touch-manipulation"
                >
                  <div className="w-12 h-12 rounded-xl bg-zinc-900 border border-zinc-700 flex items-center justify-center text-zinc-100 shrink-0">
                    <Play className="w-5 h-5 fill-current" />
                  </div>
                  <div>
                    <div className="text-sm sm:text-base font-bold uppercase tracking-[0.14em] text-zinc-100">
                      Play Solo
                    </div>
                    <div className="text-xs text-zinc-400 mt-0.5">
                      Instant 0ms match with smart AI teammates
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={onCreateRoom}
                  className="group flex items-center gap-4 p-5 sm:p-6 rounded-2xl bg-zinc-950/80 hover:bg-zinc-900 disabled:opacity-50 border border-zinc-800 hover:border-zinc-600 text-left transition cursor-pointer touch-manipulation"
                >
                  <div className="w-12 h-12 rounded-xl bg-zinc-900 border border-zinc-700 flex items-center justify-center text-zinc-100 shrink-0">
                    <Plus className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm sm:text-base font-bold uppercase tracking-[0.14em] text-zinc-100">
                      {busy ? 'Creating...' : 'Create Match'}
                    </div>
                    <div className="text-xs text-zinc-400 mt-0.5">
                      Host a private room and invite friends by code
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setView('join')}
                  className="group flex items-center gap-4 p-5 sm:p-6 rounded-2xl bg-zinc-950/80 hover:bg-zinc-900 disabled:opacity-50 border border-zinc-800 hover:border-zinc-600 text-left transition cursor-pointer touch-manipulation"
                >
                  <div className="w-12 h-12 rounded-xl bg-zinc-900 border border-zinc-700 flex items-center justify-center text-zinc-100 shrink-0">
                    <LogIn className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm sm:text-base font-bold uppercase tracking-[0.14em] text-zinc-100">
                      Join Room
                    </div>
                    <div className="text-xs text-zinc-400 mt-0.5">
                      Enter a 5-letter room code to join friends
                    </div>
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* ==================== SCREEN 2: JOIN ROOM ==================== */}
          {!room && view === 'join' && (
            <div className="max-w-md mx-auto py-8 sm:py-14">
              <p className="text-xs uppercase tracking-[0.2em] text-zinc-400 text-center mb-4">
                Enter your friend&apos;s room code
              </p>
              <input
                type="text"
                autoFocus
                value={joinCode}
                maxLength={6}
                placeholder="ROOM CODE"
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => e.key === 'Enter' && joinCode.trim() && onJoinRoom(joinCode)}
                className="w-full mb-4 px-4 py-4 rounded-2xl bg-zinc-950 border border-zinc-700 text-center font-mono-hud text-xl tracking-[0.32em] text-white uppercase focus:outline-none focus:border-red-500"
              />
              <button
                type="button"
                disabled={!joinCode.trim() || busy}
                onClick={() => joinCode.trim() && onJoinRoom(joinCode)}
                className="w-full flex items-center justify-center gap-2 py-4 rounded-2xl bg-red-900 hover:bg-red-800 disabled:opacity-40 border border-red-500 text-white text-xs sm:text-sm font-bold uppercase tracking-widest cursor-pointer transition touch-manipulation"
              >
                <LogIn className="w-4 h-4" /> {busy ? 'Joining...' : 'Join Room'}
              </button>
            </div>
          )}

          {/* ==================== SCREEN 3: PLAY SOLO ==================== */}
          {!room && view === 'solo_select' && (
            <div className="space-y-2">
              <p className="text-xs uppercase tracking-[0.18em] text-zinc-400 mb-3">
                Select Your Survivor
              </p>
              {renderCharacterGrid(soloRole, setSoloRole)}
              {renderLocationSelector()}
            </div>
          )}

          {/* ==================== SCREEN 4: CREATE MATCH / FIND MATCH LOBBY ==================== */}
          {room && (
            <div className="space-y-5">
              {/* Clean Borderless Waiting / Squad Status Header */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-zinc-400 uppercase tracking-wider">
                  <Users className="w-4 h-4 text-zinc-400" />
                  <span>
                    {isMatchmaking
                      ? `Players (${humansInRoom.length}/4)`
                      : `Squad (${humansInRoom.length}/4)`}
                  </span>
                </div>

                {/* Borderless clean text status — NO border or pill box on Waiting for players! */}
                <span className="text-xs font-semibold uppercase tracking-wider text-amber-300/90">
                  {isMatchmaking
                    ? matchmakingCountdown > 0
                      ? `Starting in ${matchmakingCountdown}s...`
                      : humansInRoom.length >= 4
                      ? 'Squad Full'
                      : `Waiting for players (${humansInRoom.length}/4)...`
                    : isHost
                    ? 'Host Ready'
                    : 'Waiting for host...'}
                </span>
              </div>

              {/* Organized 4-Slot Squad Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {humansInRoom.map((p) => {
                  const displayRole = p.id === localId ? activeRole : p.role;
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800"
                    >
                      <span className="text-xs text-zinc-100 truncate font-medium">
                        {p.name}
                      </span>
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 ml-2"
                        style={{ backgroundColor: SURVIVOR_ROLES[displayRole].color }}
                        title={SURVIVOR_ROLES[displayRole].title}
                      />
                    </div>
                  );
                })}
                {isMatchmaking
                  ? Array.from({ length: waitingSlots }).map((_, idx) => (
                      /* Borderless clean text for open matchmaking waiting slots! */
                      <div
                        key={`wait_slot_${idx}`}
                        className="flex items-center px-3 py-2.5 text-xs text-zinc-500"
                      >
                        Waiting for player...
                      </div>
                    ))
                  : botFillRoles.map((role, idx) => (
                      <div
                        key={`bot_slot_${idx}`}
                        className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-zinc-950/45 border border-zinc-900"
                      >
                        <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
                          <Bot className="w-3.5 h-3.5" /> AI
                        </span>
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: SURVIVOR_ROLES[role].color }}
                          title={SURVIVOR_ROLES[role].title}
                        />
                      </div>
                    ))}
              </div>

              <div>
                <p className="text-xs uppercase tracking-[0.18em] text-zinc-400 mb-3">
                  Select Your Survivor
                </p>
                {renderCharacterGrid(activeRole, handleRoomRolePick)}
              </div>

              {isHost && renderLocationSelector()}
            </div>
          )}
        </div>
      </main>

      {/* ==================== STICKY FULL-SCREEN FOOTER BAR (SOLO & LOBBY) ==================== */}
      {((!room && view === 'solo_select') || room) && (
        <footer className="shrink-0 w-full border-t border-zinc-800/80 bg-[#08080c]/95 px-4 sm:px-8 py-3.5">
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleHeaderBack}
              className={`flex items-center gap-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 font-semibold uppercase tracking-wider text-zinc-300 cursor-pointer touch-manipulation ${
                isTablet ? 'px-6 py-3.5 text-sm' : 'px-4 py-2.5 text-xs'
              }`}
            >
              <ArrowLeft className="w-4 h-4" /> {room ? 'Leave' : 'Back'}
            </button>

            {!room && view === 'solo_select' ? (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onQuickPlay(selectedTheme === 'random' ? undefined : selectedTheme, soloRole)
                }
                className={`flex items-center justify-center gap-2.5 rounded-xl bg-red-900 hover:bg-red-800 disabled:opacity-50 border border-red-500 text-white font-bold uppercase tracking-widest cursor-pointer shadow-lg transition touch-manipulation ${
                  isTablet ? 'px-9 py-4 text-sm' : 'px-7 py-3 text-xs'
                }`}
              >
                <Play className="w-4 h-4 fill-current" /> Start Solo Match
              </button>
            ) : isHost ? (
              canStartMatch ? (
                <button
                  type="button"
                  onClick={() =>
                    onStartGame(selectedTheme === 'random' ? undefined : selectedTheme)
                  }
                  className={`flex items-center gap-2 rounded-xl bg-red-900 hover:bg-red-800 border border-red-500 text-white font-bold uppercase tracking-widest cursor-pointer shadow-lg transition touch-manipulation ${
                    isTablet ? 'px-9 py-4 text-sm' : 'px-7 py-3 text-xs'
                  }`}
                >
                  <Play className="w-4 h-4 fill-current" />{' '}
                  {isMatchmaking ? `Start Match (${humansInRoom.length}/4)` : 'Start Match'}
                </button>
              ) : (
                /* Borderless clean text when waiting for players! */
                <span className={`text-amber-300/90 font-medium tracking-wider ${isTablet ? 'text-sm' : 'text-xs'}`}>
                  Waiting for players ({humansInRoom.length}/4)...
                </span>
              )
            ) : (
              <span className={`text-zinc-400 tracking-wider ${isTablet ? 'text-sm' : 'text-xs'}`}>
                {isMatchmaking && humansInRoom.length < 2
                  ? `Waiting for players (${humansInRoom.length}/4)...`
                  : matchmakingCountdown > 0
                  ? `Starting in ${matchmakingCountdown}s...`
                  : 'Waiting for host...'}
              </span>
            )}
          </div>
        </footer>
      )}
    </div>
  );
};
