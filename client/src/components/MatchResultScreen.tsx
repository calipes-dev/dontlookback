import React from 'react';
import { RotateCcw, Home, Trophy, Skull, Scale, Clock, LogOut } from 'lucide-react';
import { LocationTheme, RoomStatePayload } from '@shared/types';
import { SURVIVOR_ROLES } from '@shared/roles';

interface MatchResultScreenProps {
  room: RoomStatePayload;
  localId: string;
  onPlayAgain: () => void;
  onReturnToLobby: () => void;
  onBackToMenu: () => void;
}

const LOCATION_LABELS: Record<LocationTheme, string> = {
  hospital: 'St. Jude Hospital',
  school: 'Abandoned School',
  underground: 'Underground Tunnels',
  amusement_park: 'Amusement Park',
};

function formatElapsed(roundDuration: number, timeRemaining: number): string {
  const elapsed = Math.max(0, Math.round(roundDuration - timeRemaining));
  const m = Math.floor(elapsed / 60);
  const s = elapsed % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const MatchResultScreen: React.FC<MatchResultScreenProps> = ({
  room,
  localId,
  onPlayAgain,
  onReturnToLobby,
  onBackToMenu,
}) => {
  const local = room.players.find((p) => p.id === localId);
  const isHost = local?.isHost ?? false;
  const isSolo = room.code === 'SOLO';

  const outcome = room.outcome;
  const isWin = outcome === 'survivor_victory';
  const isDraw = outcome === 'draw';
  const totalSurvivors = Math.max(1, room.players.length);
  const escapedCount = room.players.filter((p) => p.status === 'escaped').length;
  const timeFinished = formatElapsed(room.roundDuration, room.timeRemaining);
  const locationName = LOCATION_LABELS[room.theme] || 'Unknown Location';

  const statusHeadline = room.endedByTimeout
    ? "TIME'S UP — YOU LOSE"
    : isWin
    ? 'YOU WIN'
    : isDraw
    ? 'DRAW'
    : 'YOU LOSE';

  const sorted = [...room.players].sort((a, b) => b.score - a.score);

  const bgGradient = isWin
    ? 'radial-gradient(circle at 50% 18%, rgba(16, 185, 129, 0.2) 0%, rgba(5, 10, 9, 0.96) 52%, #040507 100%)'
    : isDraw
    ? 'radial-gradient(circle at 50% 18%, rgba(245, 158, 11, 0.18) 0%, rgba(10, 9, 6, 0.96) 52%, #040507 100%)'
    : 'radial-gradient(circle at 50% 18%, rgba(220, 38, 38, 0.24) 0%, rgba(12, 5, 6, 0.96) 52%, #040507 100%)';

  return (
    <div
      className="fixed inset-0 z-40 w-full h-full flex flex-col justify-between safe-area-hud overflow-y-auto pointer-events-auto"
      style={{ background: bgGradient }}
    >
      {/* Top Bar */}
      <header className="w-full max-w-5xl mx-auto px-4 sm:px-8 pt-3 sm:pt-6 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 text-[10px] sm:text-xs font-mono-hud uppercase tracking-[0.2em] text-zinc-400">
          <span className="text-zinc-200 font-bold">DON&apos;T LOOK BACK</span>
          <span>&bull;</span>
          <span className="truncate">{locationName}</span>
        </div>
        <div className="flex items-center gap-1.5 text-[10px] sm:text-xs font-mono-hud text-zinc-300">
          <Clock className="w-3.5 h-3.5 text-red-400" />
          <span>{timeFinished}</span>
        </div>
      </header>

      {/* Main Full-Screen Result Content */}
      <main className="w-full max-w-5xl mx-auto flex-1 flex flex-col justify-center px-4 sm:px-8 py-3 sm:py-6 gap-4 sm:gap-7">
        {/* Hero Status + Personal Score */}
        <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 sm:gap-6 pb-3 sm:pb-5 border-b border-zinc-800/80">
          <div className="flex items-center gap-3 sm:gap-5">
            <div
              className={`flex items-center justify-center w-12 h-12 sm:w-16 sm:h-16 rounded-full border-2 shrink-0 ${
                isWin
                  ? 'bg-emerald-950/70 border-emerald-500 text-emerald-300 shadow-[0_0_32px_rgba(16,185,129,0.35)]'
                  : isDraw
                  ? 'bg-amber-950/70 border-amber-400 text-amber-300 shadow-[0_0_32px_rgba(245,158,11,0.3)]'
                  : 'bg-red-950/70 border-red-600 text-red-400 shadow-[0_0_32px_rgba(220,38,38,0.4)]'
              }`}
            >
              {isWin ? (
                <Trophy className="w-6 h-6 sm:w-8 sm:h-8" />
              ) : isDraw ? (
                <Scale className="w-6 h-6 sm:w-8 sm:h-8" />
              ) : (
                <Skull className="w-6 h-6 sm:w-8 sm:h-8" />
              )}
            </div>

            <div>
              <h1
                className={`font-horror text-2xl sm:text-5xl font-black tracking-[0.14em] leading-none ${
                  isWin ? 'text-emerald-300' : isDraw ? 'text-amber-300' : 'text-red-500'
                }`}
              >
                {statusHeadline}
              </h1>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-[10px] sm:text-xs font-mono-hud uppercase tracking-wider text-zinc-400">
                <span>
                  Shrines{' '}
                  <strong className="text-amber-300">
                    {room.shrinesCompleted}/{room.shrinesRequired}
                  </strong>
                </span>
                <span>
                  Escaped{' '}
                  <strong className="text-emerald-400">
                    {escapedCount}/{totalSurvivors}
                  </strong>
                </span>
                {local && (
                  <span
                    className={
                      local.status === 'escaped' ? 'text-emerald-300 font-bold' : 'text-red-400 font-bold'
                    }
                  >
                    {local.status === 'escaped' ? 'ESCAPED' : 'ELIMINATED'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Highlighted Local Player Score */}
          <div className="flex sm:flex-col items-baseline sm:items-end justify-between sm:justify-end gap-1 shrink-0">
            <span className="text-[10px] sm:text-xs font-mono-hud uppercase tracking-[0.2em] text-zinc-400">
              Your Score
            </span>
            <span className="font-mono-hud text-3xl sm:text-5xl font-black text-white leading-none tabular-nums">
              {local?.score ?? 0}
              <span className="text-xs sm:text-base font-semibold text-zinc-400 ml-1.5">PTS</span>
            </span>
          </div>
        </section>

        {/* Full-Width Squad Scoreboard */}
        <section>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
            {sorted.map((p, idx) => {
              const roleDef = SURVIVOR_ROLES[p.role];
              const isMe = p.id === localId;
              return (
                <div
                  key={p.id}
                  className={`flex items-center justify-between px-3.5 sm:px-4 py-2.5 sm:py-3.5 rounded-xl border transition ${
                    isMe
                      ? 'bg-zinc-900/95 border-zinc-500/80 shadow-lg'
                      : 'bg-zinc-950/70 border-zinc-800/80'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-mono-hud text-xs font-bold text-zinc-500 w-5 shrink-0">
                      #{idx + 1}
                    </span>
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: roleDef.color }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs sm:text-sm font-bold text-zinc-100 truncate">
                          {p.name}
                        </span>
                        {isMe && (
                          <span className="text-[9px] font-mono-hud uppercase px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 shrink-0">
                            You
                          </span>
                        )}
                      </div>
                      <span
                        className="text-[10px] font-bold uppercase tracking-wider"
                        style={{ color: roleDef.color }}
                      >
                        {roleDef.title}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 sm:gap-4 shrink-0">
                    <span
                      className={`uppercase font-mono-hud font-bold text-[10px] sm:text-xs ${
                        p.status === 'escaped' ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {p.status === 'escaped' ? 'Escaped' : 'Lost'}
                    </span>
                    <span className="font-mono-hud text-sm sm:text-base font-extrabold text-white tabular-nums min-w-[64px] text-right">
                      {p.score} pts
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </main>

      {/* Bottom Action Bar */}
      <footer className="w-full max-w-5xl mx-auto px-4 sm:px-8 pb-4 sm:pb-7 pt-2 flex flex-wrap items-center justify-center sm:justify-between gap-2.5 shrink-0">
        {isHost ? (
          <>
            <button
              type="button"
              onClick={onBackToMenu}
              className="flex items-center justify-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 rounded-xl bg-zinc-950/90 hover:bg-zinc-900 border border-zinc-800 text-zinc-300 text-xs font-semibold uppercase tracking-widest cursor-pointer transition"
            >
              <LogOut className="w-4 h-4" /> Main Menu
            </button>

            <div className="flex items-center gap-2.5 flex-1 sm:flex-initial justify-end">
              {!isSolo && (
                <button
                  type="button"
                  onClick={onReturnToLobby}
                  className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-5 py-2.5 sm:py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 text-xs font-semibold uppercase tracking-widest cursor-pointer transition"
                >
                  <Home className="w-4 h-4" /> Lobby
                </button>
              )}
              <button
                type="button"
                onClick={onPlayAgain}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-6 py-2.5 sm:py-3 rounded-xl bg-red-900 hover:bg-red-800 border border-red-500 text-white text-xs font-bold uppercase tracking-widest cursor-pointer transition shadow-lg"
              >
                <RotateCcw className="w-4 h-4" /> Play Again
              </button>
            </div>
          </>
        ) : (
          <div className="w-full flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-mono-hud uppercase tracking-wider text-zinc-400">
              Waiting for host...
            </span>
            <button
              type="button"
              onClick={onBackToMenu}
              className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-semibold uppercase tracking-widest cursor-pointer transition"
            >
              <LogOut className="w-4 h-4" /> Leave
            </button>
          </div>
        )}
      </footer>
    </div>
  );
};
