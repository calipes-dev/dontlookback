import React, { useEffect, useState } from 'react';
import {
  Play,
  Settings,
  Trophy,
  User,
  Edit3,
  Check,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { soundEngine } from '../audio/SoundEngine';

interface MainMenuProps {
  playerName: string;
  onlineCount: number;
  connected: boolean;
  isMobile: boolean;
  onChangeName: (name: string) => void;
  onPlay: () => void;
  onOpenSettings: () => void;
  onOpenLeaderboard: () => void;
  muted: boolean;
  onToggleMute: () => void;
}

const CreepyEye: React.FC<{ offsetX: number; offsetY: number; blinking: boolean }> = ({
  offsetX,
  offsetY,
  blinking,
}) => (
  <span className="relative inline-flex items-center justify-center mx-[0.04em] w-[0.82em] h-[0.82em] rounded-full bg-[#09090b] border-2 border-red-900/80 shadow-[0_0_20px_rgba(220,38,38,0.45),inset_0_0_12px_rgba(0,0,0,0.95)] overflow-hidden align-middle">
    <span
      className="absolute inset-[2px] rounded-full"
      style={{
        background: 'radial-gradient(circle at 50% 50%, #d4cfc9 0%, #9b8885 68%, #471515 100%)',
      }}
    />
    <svg className="absolute inset-0 w-full h-full opacity-60 pointer-events-none" viewBox="0 0 100 100">
      <path d="M8,45 Q22,42 30,48" stroke="#7f1d1d" strokeWidth="1.8" fill="none" />
      <path d="M14,68 Q26,60 34,58" stroke="#7f1d1d" strokeWidth="1.4" fill="none" />
      <path d="M92,40 Q76,44 69,49" stroke="#7f1d1d" strokeWidth="1.8" fill="none" />
      <path d="M85,68 Q73,61 66,57" stroke="#7f1d1d" strokeWidth="1.3" fill="none" />
    </svg>
    <span
      className="relative flex items-center justify-center w-[52%] h-[52%] rounded-full transition-transform duration-150 ease-out"
      style={{
        transform: `translate(${offsetX}px, ${offsetY}px)`,
        background: 'radial-gradient(circle, #7f1d1d 18%, #dc2626 48%, #450a0a 88%, #09090b 100%)',
        boxShadow: '0 0 8px rgba(0,0,0,0.85)',
      }}
    >
      <span className="w-[46%] h-[46%] rounded-full bg-black relative">
        <span className="absolute top-[15%] left-[20%] w-[28%] h-[28%] rounded-full bg-white/80" />
      </span>
    </span>
    <span
      className={`absolute inset-x-0 top-0 bg-[#050507] transition-all duration-100 ${
        blinking ? 'h-full' : 'h-0'
      }`}
    />
  </span>
);

export const MainMenu: React.FC<MainMenuProps> = ({
  playerName,
  onlineCount,
  connected,
  isMobile,
  onChangeName,
  onPlay,
  onOpenSettings,
  onOpenLeaderboard,
  muted,
  onToggleMute,
}) => {
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(playerName);
  const [eyeOffset, setEyeOffset] = useState({ x: 0, y: 0 });
  const [blinking, setBlinking] = useState(false);

  useEffect(() => {
    const handleMove = (e: MouseEvent) => {
      const nx = (e.clientX / window.innerWidth - 0.5) * 7;
      const ny = (e.clientY / window.innerHeight - 0.5) * 5;
      setEyeOffset({ x: nx, y: ny });
    };
    window.addEventListener('mousemove', handleMove);

    const blinkTimer = window.setInterval(() => {
      if (Math.random() < 0.55) {
        setBlinking(true);
        window.setTimeout(() => setBlinking(false), 140);
      } else {
        setEyeOffset((prev) => ({
          x: Math.max(-4, Math.min(4, prev.x + (Math.random() - 0.5) * 3)),
          y: Math.max(-3, Math.min(3, prev.y + (Math.random() - 0.5) * 2)),
        }));
      }
    }, 2800);

    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.clearInterval(blinkTimer);
    };
  }, []);

  const saveName = () => {
    const clean = draftName.trim().slice(0, 20) || 'Survivor';
    onChangeName(clean);
    setDraftName(clean);
    setEditingName(false);
  };

  return (
    <div
      className="relative z-10 w-full h-full flex flex-col justify-between safe-area-hud px-4 sm:px-8 py-3 sm:py-6 pointer-events-auto overflow-y-auto"
      onClick={() => soundEngine.init()}
    >
      {/* Subtle dark radial vignette to keep centered menu crisp over the 3D room */}
      <div
        className="pointer-events-none fixed inset-0 -z-10"
        style={{
          background:
            'radial-gradient(circle at 50% 48%, rgba(5,5,7,0.45) 0%, rgba(5,5,7,0.72) 60%, rgba(5,5,7,0.92) 100%)',
        }}
      />

      {/* Top Bar: Audio Quick Toggle (Left) + Player Profile (Right) */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <button
          onClick={onToggleMute}
          className="flex items-center gap-1.5 px-2.5 py-1.5 bg-[#0c0c0f]/82 border border-zinc-700/70 text-zinc-300 hover:text-white hover:border-zinc-500 transition cursor-pointer text-[11px] uppercase tracking-wider"
          title={muted ? 'Unmute Audio' : 'Mute Audio'}
        >
          {muted ? <VolumeX className="w-3.5 h-3.5 text-red-500" /> : <Volume2 className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">{muted ? 'Muted' : 'Audio On'}</span>
        </button>

        {/* Player Profile & Online Status */}
        <div className="flex items-center gap-2 px-2.5 py-1.5 bg-[#0c0c0f]/82 border border-zinc-700/70 backdrop-blur-sm">
          <div className="w-7 h-7 bg-red-950/70 border border-red-900/60 flex items-center justify-center text-red-400 shrink-0">
            <User className="w-3.5 h-3.5" />
          </div>
          <div className="text-left">
            {editingName ? (
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={draftName}
                  maxLength={20}
                  autoFocus
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && saveName()}
                  className="w-24 sm:w-32 bg-zinc-900 border border-zinc-700 px-1.5 py-0.5 text-xs text-white focus:outline-none focus:border-red-600"
                />
                <button
                  onClick={saveName}
                  className="p-1 bg-red-800 hover:bg-red-700 text-white cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => {
                  setDraftName(playerName);
                  setEditingName(true);
                }}
                className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100 hover:text-white cursor-pointer"
              >
                <span className="truncate max-w-[110px] sm:max-w-[160px]">{playerName}</span>
                <Edit3 className="w-3 h-3 text-zinc-500 shrink-0" />
              </button>
            )}
            <div className="flex items-center gap-1.5 text-[10px] text-zinc-400 leading-none mt-0.5">
              <span
                className={`inline-block w-1.5 h-1.5 rounded-full ${
                  connected ? 'bg-emerald-400' : 'bg-zinc-600'
                }`}
              />
              <span>{connected ? `${onlineCount} Online` : 'Offline'}</span>
            </div>
          </div>
        </div>
      </div>

      {/* CENTERED HERO LOGO & MENU (Responsive for small landscape phones & desktop) */}
      <div className="my-auto flex flex-col items-center justify-center text-center py-1 sm:py-2 px-2">
        <p className="text-[9px] sm:text-xs uppercase tracking-[0.38em] text-red-500/90 font-semibold animate-flicker mb-1 sm:mb-2">
          HIDE &bull; LISTEN &bull; PRAY &bull; ESCAPE
        </p>

        <h1 className="font-horror text-3xl sm:text-5xl md:text-7xl lg:text-8xl font-black tracking-[0.06em] text-zinc-100 drop-shadow-[0_6px_28px_rgba(0,0,0,0.95)] leading-[0.95]">
          DON&apos;T L
          <CreepyEye offsetX={eyeOffset.x} offsetY={eyeOffset.y} blinking={blinking} />
          <CreepyEye offsetX={eyeOffset.x} offsetY={eyeOffset.y} blinking={blinking} />
          K BACK
        </h1>

        <p className="mt-1 sm:mt-2.5 text-[9px] sm:text-xs md:text-sm tracking-[0.26em] uppercase text-zinc-400 font-medium">
          By Bryan Kim Calipes
        </p>

        {/* Centered Menu Actions (compact horizontal row on small landscape screens, clean stack/row on desktop) */}
        <nav className="mt-3 sm:mt-8 flex flex-wrap items-center justify-center gap-2 sm:gap-3 w-full max-w-xl">
          <button
            onClick={() => {
              soundEngine.init();
              onPlay();
            }}
            className="flex-1 min-w-[110px] sm:min-w-[165px] max-w-[200px] flex items-center justify-center gap-2 px-4 sm:px-5 py-2 sm:py-3.5 bg-red-900/90 hover:bg-red-800 border border-red-500/80 text-white font-bold tracking-[0.18em] text-[11px] sm:text-sm uppercase transition-all hover:scale-[1.03] animate-pulse-red cursor-pointer shadow-xl"
          >
            <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-current" />
            Play
          </button>

          <button
            onClick={() => {
              soundEngine.init();
              onOpenLeaderboard();
            }}
            className="flex-1 min-w-[115px] sm:min-w-[140px] max-w-[180px] flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 sm:py-3.5 bg-[#0c0c0f]/88 hover:bg-zinc-800/90 border border-zinc-700/80 hover:border-zinc-500 text-zinc-200 font-semibold tracking-[0.14em] text-[11px] sm:text-sm uppercase transition cursor-pointer backdrop-blur-sm"
          >
            <Trophy className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-400" />
            Leaderboard
          </button>

          <button
            onClick={() => {
              soundEngine.init();
              onOpenSettings();
            }}
            className="flex-1 min-w-[100px] sm:min-w-[140px] max-w-[180px] flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 sm:py-3.5 bg-[#0c0c0f]/88 hover:bg-zinc-800/90 border border-zinc-700/80 hover:border-zinc-500 text-zinc-200 font-semibold tracking-[0.14em] text-[11px] sm:text-sm uppercase transition cursor-pointer backdrop-blur-sm"
          >
            <Settings className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            Settings
          </button>
        </nav>
      </div>

      {/* Bottom Bar: Compact Centered Info & Keycap Hints */}
      <div className="flex flex-wrap items-center justify-center sm:justify-between gap-2 text-[10px] sm:text-xs shrink-0">
        <p className="text-zinc-500 tracking-widest uppercase">
          4-Survivor Co-op Horror &bull; Headphones &amp; Mic Recommended
        </p>

        {!isMobile && (
          <div className="hidden md:flex items-center gap-3 text-zinc-300 font-medium">
            <span className="flex items-center gap-1.5">
              <kbd className="px-1.5 py-0.5 bg-zinc-100 text-zinc-950 font-mono-hud text-[10px] font-bold">
                C
              </kbd>
              <span className="text-zinc-400">Sneak</span>
            </span>
            <span className="flex items-center gap-1.5">
              <kbd className="px-1.5 py-0.5 bg-zinc-100 text-zinc-950 font-mono-hud text-[10px] font-bold">
                E
              </kbd>
              <span className="text-zinc-400">Search / Open</span>
            </span>
            <span className="flex items-center gap-1.5">
              <kbd className="px-1.5 py-0.5 bg-zinc-100 text-zinc-950 font-mono-hud text-[10px] font-bold">
                F
              </kbd>
              <span className="text-zinc-400">Light</span>
            </span>
            <span className="flex items-center gap-1.5">
              <kbd className="px-1.5 py-0.5 bg-amber-400 text-zinc-950 font-mono-hud text-[10px] font-bold">
                MIC
              </kbd>
              <span className="text-zinc-400">Scripture</span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
