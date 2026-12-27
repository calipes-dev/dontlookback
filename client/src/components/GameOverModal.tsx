import React from 'react';
import { RotateCcw, Home, Trophy, Skull, Scale } from 'lucide-react';
import { RoomStatePayload } from '@shared/types';
import { SURVIVOR_ROLES } from '@shared/roles';

interface GameOverModalProps {
  room: RoomStatePayload;
  localId: string;
  onPlayAgain: () => void;
  onReturnToLobby: () => void;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({
  room,
  localId,
  onPlayAgain,
  onReturnToLobby,
}) => {
  const local = room.players.find((p) => p.id === localId);
  const isHost = local?.isHost ?? false;

  const outcome = room.outcome;
  const totalSurvivors = Math.max(1, room.players.length);
  const escapedCount = room.players.filter((p) => p.status === 'escaped').length;
  const eliminatedCount = room.players.filter((p) => p.status !== 'escaped').length;

  const title = room.endedByTimeout
    ? "TIME'S UP"
    : outcome === 'survivor_victory'
    ? 'SURVIVOR VICTORY'
    : outcome === 'draw'
    ? 'DRAW'
    : 'ENTITY VICTORY';
  const subtitle = room.endedByTimeout
    ? 'Time ran out — you all got killed in the dark.'
    : outcome === 'survivor_victory'
    ? `${escapedCount} of ${totalSurvivors} survivors cleansed the shrines and escaped alive.`
    : outcome === 'draw'
    ? `${escapedCount} escaped, ${eliminatedCount} claimed by the Entity.`
    : `${eliminatedCount} of ${totalSurvivors} survivors were claimed in the dark.`;

  const sorted = [...room.players].sort((a, b) => b.score - a.score);

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/85 backdrop-blur-md p-2.5 sm:p-4 pointer-events-auto overflow-y-auto">
      <div className="w-full max-w-lg max-h-[94dvh] overflow-y-auto rounded-2xl bg-zinc-950/95 border border-zinc-800 shadow-[0_0_70px_rgba(0,0,0,0.95)] p-4 sm:p-7 text-center">
        <div
          className={`inline-flex items-center justify-center w-11 h-11 sm:w-14 sm:h-14 rounded-full mb-2.5 sm:mb-4 border ${
            outcome === 'survivor_victory'
              ? 'bg-emerald-950/70 border-emerald-600 text-emerald-400'
              : outcome === 'draw'
              ? 'bg-amber-950/70 border-amber-600 text-amber-300'
              : 'bg-red-950/70 border-red-700 text-red-500'
          }`}
        >
          {outcome === 'survivor_victory' ? (
            <Trophy className="w-7 h-7" />
          ) : outcome === 'draw' ? (
            <Scale className="w-7 h-7" />
          ) : (
            <Skull className="w-7 h-7" />
          )}
        </div>

        <h2
          className={`font-horror text-2xl sm:text-4xl font-black tracking-widest ${
            outcome === 'survivor_victory'
              ? 'text-emerald-300'
              : outcome === 'draw'
              ? 'text-amber-300'
              : 'text-red-500'
          }`}
        >
          {title}
        </h2>

        <p className="text-xs text-zinc-400 mt-1.5">{subtitle}</p>

        {/* Match Stats */}
        <div className="grid grid-cols-3 gap-2 my-3 sm:my-5">
          <div className="p-3 rounded-xl bg-zinc-900/80 border border-zinc-800">
            <div className="text-[10px] uppercase tracking-wider text-zinc-400">Shrines</div>
            <div className="font-mono-hud text-xl font-bold text-amber-300 mt-0.5">
              {room.shrinesCompleted}/{room.shrinesRequired}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-zinc-900/80 border border-zinc-800">
            <div className="text-[10px] uppercase tracking-wider text-zinc-400">Escaped</div>
            <div className="font-mono-hud text-xl font-bold text-emerald-400 mt-0.5">
              {escapedCount}/{totalSurvivors}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-zinc-900/80 border border-zinc-800">
            <div className="text-[10px] uppercase tracking-wider text-zinc-400">Your Score</div>
            <div className="font-mono-hud text-xl font-bold text-white mt-0.5">
              {local?.score ?? 0}
            </div>
          </div>
        </div>

        {/* Squad Summary */}
        <div className="text-left mb-4 sm:mb-6">
          <div className="text-xs uppercase tracking-wider text-zinc-400 mb-1.5">
            {totalSurvivors}-Survivor Squad
          </div>
          <div className="space-y-1.5 max-h-32 sm:max-h-44 overflow-y-auto">
            {sorted.map((p) => {
              const roleDef = SURVIVOR_ROLES[p.role];
              return (
                <div
                  key={p.id}
                  className="flex items-center justify-between px-3 py-2 rounded-lg bg-zinc-900/70 border border-zinc-800/80 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: roleDef.color }}
                    />
                    <span className="text-zinc-100 font-medium truncate">{p.name}</span>
                    <span
                      className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-950 border uppercase font-semibold"
                      style={{ borderColor: roleDef.color, color: roleDef.color }}
                    >
                      {roleDef.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`uppercase font-bold text-[10px] ${
                        p.status === 'escaped' ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {p.status}
                    </span>
                    <span className="font-mono-hud text-zinc-300">{p.score} pts</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          {isHost ? (
            <>
              <button
                onClick={onPlayAgain}
                className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-red-900 hover:bg-red-800 border border-red-600 text-white text-xs font-bold uppercase tracking-widest cursor-pointer transition"
              >
                <RotateCcw className="w-4 h-4" /> Play Again
              </button>
              <button
                onClick={onReturnToLobby}
                className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-semibold uppercase tracking-widest cursor-pointer transition"
              >
                <Home className="w-4 h-4" /> Return to Lobby
              </button>
            </>
          ) : (
            <p className="text-xs text-zinc-400 py-2">
              Waiting for host to start rematch or return to lobby...
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
