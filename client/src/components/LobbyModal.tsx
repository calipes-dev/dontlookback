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
  // Pre-room sub-views: 'modes' (4 clean options only) | 'join' (enter code) | 'solo_select' (free character + map)
  const [view, setView] = useState<'modes' | 'join' | 'solo_select'>('modes');
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [selectedTheme, setSelectedTheme] = useState<LocationTheme | 'random'>('random');
  const [soloRole, setSoloRole] = useState<SurvivorRole>('decoder');
  const [optimisticRole, setOptimisticRole] = useState<{ role: SurvivorRole; until: number } | null>(null);

  // Character Info popover state (hover ONLY on fine-pointer mouse devices; click/tap everywhere!)
  const [hoveredInfoRole, setHoveredInfoRole] = useState<SurvivorRole | null>(null);
  const [pinnedInfoRole, setPinnedInfoRole] = useState<SurvivorRole | null>(null);

  const isTablet = deviceTier === 'tablet';
  const canHoverPointer =
    typeof window !== 'undefined' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  // Always clear stale popovers & optimistic state when switching rooms or views so nothing blocks role taps!
  useEffect(() => {
    setHoveredInfoRole(null);
    setPinnedInfoRole(null);
    setOptimisticRole(null);
  }, [room?.code, view]);

  const localPlayer = room?.players.find((p) => p.id === localId);
  const isHost = localPlayer?.isHost ?? false;

  // Clear optimistic override once server/host confirms the chosen role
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

  // Compute AI auto-fill preview ONLY for Private Rooms (Find a Match strictly waits for real players — NO AI!)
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

  /** Clean, minimal Free Character Cards with non-nested sibling (i) Info button for 100% reliable touch & mouse presses */
  const renderCharacterGrid = (selected: SurvivorRole, onPick: (role: SurvivorRole) => void) => (
    <div className="relative">
      <div className={`grid grid-cols-4 ${isTablet ? 'gap-3.5' : 'gap-2 sm:gap-3'}`}>
        {ROLE_LIST.map((r) => {
          const isSelected = selected === r.id;
          return (
            <div key={r.id} className="relative">
              {/* Primary Role Select Button (full card surface, native <button>, touch-manipulation!) */}
              <button
                type="button"
                onClick={() => onPick(r.id)}
                className={`w-full h-full relative group flex flex-col items-center justify-center rounded-xl border-2 transition cursor-pointer select-none touch-manipulation active:scale-95 ${
                  isTablet ? 'p-5' : 'p-2.5 sm:p-4'
                } ${
                  isSelected
                    ? 'bg-zinc-900 shadow-[0_0_24px_rgba(0,0,0,0.65)] scale-[1.02]'
                    : 'bg-zinc-900/55 border-zinc-800 hover:border-zinc-600 hover:bg-zinc-900/80'
                }`}
                style={
                  isSelected
                    ? {
                        borderColor: r.color,
                        boxShadow: `0 0 22px ${r.color}33`,
                      }
                    : undefined
                }
              >
                {/* Top-left FREE pill */}
                <span
                  className={`absolute top-2 left-2 px-1.5 py-0.5 rounded bg-emerald-950/90 border border-emerald-600/70 font-bold uppercase tracking-wider text-emerald-300 pointer-events-none ${
                    isTablet ? 'text-[10px]' : 'text-[9px]'
                  }`}
                >
                  Free
                </span>

                {/* Character Emblem Avatar */}
                <div
                  className={`mt-4 sm:mt-3 mb-1.5 sm:mb-2.5 rounded-full flex items-center justify-center border-2 transition-transform group-hover:scale-105 pointer-events-none ${
                    isTablet ? 'w-16 h-16' : 'w-10 h-10 sm:w-14 sm:h-14'
                  }`}
                  style={{
                    borderColor: r.color,
                    backgroundColor: `${r.color}20`,
                    color: r.color,
                  }}
                >
                  <RoleIcon
                    role={r.id}
                    className={isTablet ? 'w-8 h-8' : 'w-5 h-5 sm:w-7 sm:h-7'}
                  />
                </div>

                {/* Character Name */}
                <div
                  className={`font-bold text-zinc-100 uppercase tracking-wider pointer-events-none ${
                    isTablet ? 'text-base' : 'text-[11px] sm:text-sm'
                  }`}
                >
                  {r.title}
                </div>
                <div
                  className={`hidden sm:block text-zinc-400 mt-0.5 pointer-events-none ${
                    isTablet ? 'text-xs' : 'text-[10px]'
                  }`}
                >
                  {r.codename}
                </div>
              </button>

              {/* Top-right Sibling (i) Info Button — never nested inside role button! */}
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
                className={`absolute top-1.5 right-1.5 z-10 rounded-full border flex items-center justify-center transition cursor-pointer touch-manipulation ${
                  isTablet ? 'w-7 h-7' : 'w-5 h-5 sm:w-6 sm:h-6'
                } ${
                  activeInfoRole === r.id
                    ? 'bg-amber-400 border-amber-300 text-zinc-950'
                    : 'bg-zinc-950/90 border-zinc-600 text-zinc-300 hover:border-white hover:text-white'
                }`}
              >
                <Info className={isTablet ? 'w-4 h-4' : 'w-3 h-3 sm:w-3.5 sm:h-3.5'} />
              </button>
            </div>
          );
        })}
      </div>

      {/* Floating Dialog Box for Character Info (does NOT push layout below!) */}
      {activeInfoDef && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${
            pinnedInfoRole ? 'bg-black/55 backdrop-blur-xs pointer-events-auto' : 'pointer-events-none'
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
    <div className="mt-3 sm:mt-5 pt-3 sm:pt-4 border-t border-zinc-800">
      <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-400 mb-1.5 sm:mb-2">
        <MapPin className="w-3.5 h-3.5 text-red-400" /> Choose Location
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 sm:gap-2">
        {THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSelectedTheme(t.id)}
            className={`rounded-lg font-semibold border transition cursor-pointer touch-manipulation ${
              isTablet ? 'px-3 py-2.5 text-sm' : 'px-2 py-1.5 sm:py-2 text-[11px] sm:text-xs'
            } ${
              selectedTheme === t.id
                ? 'bg-red-950/85 border-red-500 text-white shadow-[0_0_12px_rgba(220,38,38,0.3)]'
                : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/82 backdrop-blur-md p-2 sm:p-4 pointer-events-auto overflow-y-auto">
      <div
        className={`w-full max-h-[95dvh] overflow-y-auto rounded-2xl bg-zinc-950/95 border border-zinc-800 shadow-[0_0_60px_rgba(0,0,0,0.95)] ${
          isTablet ? 'max-w-3xl p-7' : 'max-w-2xl p-3.5 sm:p-6'
        }`}
      >
        {/* ==================== VIEW 1: CLEAN MATCH SELECTION (4 OPTIONS ONLY, NO DESCRIPTIONS) ==================== */}
        {!room && view === 'modes' && (
          <>
            <div className="flex items-center justify-between border-b border-zinc-800 pb-4 mb-5">
              <div className="flex items-center gap-3">
                <h2 className="font-horror text-2xl font-bold tracking-wider text-zinc-100">
                  SELECT MODE
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider border ${
                    connected
                      ? 'bg-emerald-950/70 border-emerald-700/70 text-emerald-300'
                      : 'bg-amber-950/70 border-amber-700/70 text-amber-300'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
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
              </div>
              <button
                type="button"
                onClick={onBackToMenu}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-300 uppercase tracking-wider cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Menu
              </button>
            </div>

            {!connected && serverStatus === 'waking' && (
              <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-amber-950/60 border border-amber-700/70 text-amber-200 text-xs leading-relaxed">
                Waking the free game server (first load after idle takes ~20–40s). Multiplayer buttons will connect automatically once ready — <span className="font-semibold text-white">Play Solo</span> starts instantly!
              </div>
            )}

            {error && (
              <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-950/70 border border-red-700/80 text-red-200 text-xs">
                {error}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5">
              <button
                type="button"
                disabled={busy}
                onClick={onFindMatch}
                className="flex items-center justify-center gap-2.5 py-4 sm:py-6 px-4 rounded-xl bg-red-900 hover:bg-red-800 disabled:opacity-50 border border-red-500/80 text-white text-xs sm:text-sm font-bold uppercase tracking-[0.16em] cursor-pointer transition shadow-lg"
              >
                <Search className="w-4 h-4 sm:w-5 sm:h-5" /> {busy ? 'Searching...' : 'Find a Match'}
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPinnedInfoRole(null);
                  setView('solo_select');
                }}
                className="flex items-center justify-center gap-2.5 py-4 sm:py-6 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 border border-zinc-700 hover:border-zinc-500 text-zinc-100 text-xs sm:text-sm font-bold uppercase tracking-[0.16em] cursor-pointer transition"
              >
                <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-current" /> Play Solo
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={onCreateRoom}
                className="flex items-center justify-center gap-2.5 py-4 sm:py-6 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 border border-zinc-700 hover:border-zinc-500 text-zinc-100 text-xs sm:text-sm font-bold uppercase tracking-[0.16em] cursor-pointer transition"
              >
                <Plus className="w-4 h-4 sm:w-5 sm:h-5" /> {busy ? 'Creating...' : 'Create Room'}
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => setView('join')}
                className="flex items-center justify-center gap-2.5 py-4 sm:py-6 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 border border-zinc-700 hover:border-zinc-500 text-zinc-100 text-xs sm:text-sm font-bold uppercase tracking-[0.16em] cursor-pointer transition"
              >
                <LogIn className="w-4 h-4 sm:w-5 sm:h-5" /> Join Room
              </button>
            </div>
          </>
        )}

        {/* ==================== VIEW 2: JOIN ROOM CODE INPUT ==================== */}
        {!room && view === 'join' && (
          <>
            <div className="flex items-center justify-between border-b border-zinc-800 pb-4 mb-5">
              <h2 className="font-horror text-2xl font-bold tracking-wider text-zinc-100">
                JOIN ROOM
              </h2>
              <button
                type="button"
                onClick={() => setView('modes')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-300 uppercase tracking-wider cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>
            </div>

            {error && (
              <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-950/70 border border-red-700/80 text-red-200 text-xs">
                {error}
              </div>
            )}

            <div className="max-w-sm mx-auto py-3">
              <input
                type="text"
                autoFocus
                value={joinCode}
                maxLength={6}
                placeholder="ENTER ROOM CODE"
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => e.key === 'Enter' && joinCode.trim() && onJoinRoom(joinCode)}
                className="w-full mb-4 px-4 py-3.5 rounded-xl bg-zinc-900 border border-zinc-700 text-center font-mono-hud text-lg tracking-[0.28em] text-white uppercase focus:outline-none focus:border-red-500"
              />
              <button
                type="button"
                disabled={!joinCode.trim() || busy}
                onClick={() => joinCode.trim() && onJoinRoom(joinCode)}
                className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl bg-red-900 hover:bg-red-800 disabled:opacity-40 border border-red-500 text-white text-xs font-bold uppercase tracking-widest cursor-pointer transition"
              >
                <LogIn className="w-4 h-4" /> {busy ? 'Joining...' : 'Join Room'}
              </button>
            </div>
          </>
        )}

        {/* ==================== VIEW 3: SOLO CHARACTER SELECTION + BOTTOM MAP SELECTION ==================== */}
        {!room && view === 'solo_select' && (
          <>
            <div className="flex items-center justify-between border-b border-zinc-800 pb-4 mb-5">
              <h2 className="font-horror text-2xl font-bold tracking-wider text-zinc-100">
                CHOOSE CHARACTER
              </h2>
              <button
                type="button"
                onClick={() => {
                  setPinnedInfoRole(null);
                  setView('modes');
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-300 uppercase tracking-wider cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>
            </div>

            {error && (
              <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-950/70 border border-red-700/80 text-red-200 text-xs">
                {error}
              </div>
            )}

            {renderCharacterGrid(soloRole, setSoloRole)}

            {/* Map Selection at Bottom (Solo!) */}
            {renderLocationSelector()}

            <div className="flex justify-end mt-5 pt-4 border-t border-zinc-800">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onQuickPlay(selectedTheme === 'random' ? undefined : selectedTheme, soloRole)
                }
                className="w-full sm:w-auto flex items-center justify-center gap-2.5 px-8 py-3.5 rounded-xl bg-red-900 hover:bg-red-800 disabled:opacity-50 border border-red-500 text-white text-xs font-bold uppercase tracking-widest cursor-pointer shadow-lg transition"
              >
                <Play className="w-4 h-4 fill-current" /> Start Solo Match
              </button>
            </div>
          </>
        )}

        {/* ==================== VIEW 4: MULTIPLAYER CHARACTER SELECTION LOBBY ==================== */}
        {room && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4 mb-4">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="font-horror text-2xl font-bold tracking-wider text-zinc-100">
                  {isMatchmaking ? 'MATCHMAKING' : 'CHOOSE CHARACTER'}
                </h2>
                {isMatchmaking && (
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                      humansInRoom.length >= 4
                        ? 'bg-emerald-950/80 border-emerald-500/80 text-emerald-300'
                        : 'bg-amber-950/80 border-amber-600/70 text-amber-300'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        humansInRoom.length >= 4
                          ? 'bg-emerald-400'
                          : 'bg-amber-400 animate-ping'
                      }`}
                    />
                    {matchmakingCountdown > 0
                      ? `Starting in ${matchmakingCountdown}s`
                      : humansInRoom.length >= 4
                      ? 'Squad Full'
                      : 'Waiting for Players'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {onToggleMic && (
                  <button
                    type="button"
                    onClick={onToggleMic}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[11px] font-bold uppercase tracking-wider cursor-pointer transition ${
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
                  onClick={copyCode}
                  className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-700 hover:border-red-600 transition cursor-pointer"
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
              </div>
            </div>

            {/* Compact 4-Slot Squad Strip */}
            <div className="mb-4">
              <div className="flex items-center justify-between text-[10px] text-zinc-400 uppercase tracking-wider mb-2">
                <span className="flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" />{' '}
                  {isMatchmaking
                    ? `Players (${humansInRoom.length}/4) • No AI`
                    : `Squad (${humansInRoom.length}/4)`}
                </span>
                <span>
                  {isMatchmaking
                    ? humansInRoom.length < 2
                      ? 'Need at least 2 players'
                      : matchmakingCountdown > 0
                      ? `Auto-starting in ${matchmakingCountdown}s...`
                      : isHost
                      ? 'Ready to start (Host)'
                      : 'Waiting for Host...'
                    : isHost
                    ? 'Host'
                    : 'Waiting for Host...'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {humansInRoom.map((p) => {
                  const displayRole = p.id === localId ? activeRole : p.role;
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700/80"
                    >
                      <span className="text-[11px] text-zinc-100 truncate font-medium">
                        {p.name}
                      </span>
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 ml-1"
                        style={{ backgroundColor: SURVIVOR_ROLES[displayRole].color }}
                        title={SURVIVOR_ROLES[displayRole].title}
                      />
                    </div>
                  );
                })}
                {isMatchmaking
                  ? Array.from({ length: waitingSlots }).map((_, idx) => (
                      <div
                        key={`wait_slot_${idx}`}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-zinc-900/35 border border-dashed border-amber-700/45"
                      >
                        <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-200/75">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                          Waiting...
                        </span>
                      </div>
                    ))
                  : botFillRoles.map((role, idx) => (
                      <div
                        key={`bot_slot_${idx}`}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-zinc-900/40 border border-dashed border-zinc-800"
                      >
                        <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                          <Bot className="w-3 h-3" /> AI
                        </span>
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: SURVIVOR_ROLES[role].color }}
                          title={SURVIVOR_ROLES[role].title}
                        />
                      </div>
                    ))}
              </div>
            </div>

            {/* Free Character Selection Grid */}
            {renderCharacterGrid(activeRole, handleRoomRolePick)}

            {/* Choose Location — ONLY shown if Host! */}
            {isHost && renderLocationSelector()}

            <div className="flex items-center justify-between gap-3 mt-5 pt-4 border-t border-zinc-800">
              <button
                type="button"
                onClick={() => {
                  setView('modes');
                  setPinnedInfoRole(null);
                  onLeaveRoom();
                }}
                className={`rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 font-semibold uppercase tracking-wider text-zinc-300 cursor-pointer touch-manipulation ${
                  isTablet ? 'px-6 py-3.5 text-sm' : 'px-4 py-2.5 text-xs'
                }`}
              >
                Leave
              </button>

              {isHost ? (
                <button
                  type="button"
                  disabled={!canStartMatch}
                  onClick={() =>
                    onStartGame(selectedTheme === 'random' ? undefined : selectedTheme)
                  }
                  className={`flex items-center gap-2 rounded-xl bg-red-900 hover:bg-red-800 disabled:bg-zinc-900 disabled:border-zinc-700 disabled:text-zinc-500 disabled:cursor-not-allowed border border-red-500 text-white font-bold uppercase tracking-widest cursor-pointer shadow-lg transition touch-manipulation ${
                    isTablet ? 'px-9 py-4 text-sm' : 'px-7 py-3 text-xs'
                  }`}
                >
                  <Play className="w-4 h-4 fill-current" />{' '}
                  {!canStartMatch
                    ? `Waiting for Players (${humansInRoom.length}/4)...`
                    : isMatchmaking
                    ? `Start Match (${humansInRoom.length}/4)`
                    : 'Start Match'}
                </button>
              ) : (
                <span className={`text-zinc-400 uppercase tracking-wider ${isTablet ? 'text-sm' : 'text-xs'}`}>
                  {isMatchmaking && humansInRoom.length < 2
                    ? `Waiting for Players (${humansInRoom.length}/4)...`
                    : matchmakingCountdown > 0
                    ? `Starting in ${matchmakingCountdown}s...`
                    : 'Waiting for Host...'}
                </span>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
