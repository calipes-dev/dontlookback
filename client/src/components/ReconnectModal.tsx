import React from 'react';
import { RefreshCw, LogOut, Skull, Clock } from 'lucide-react';
import { LocationTheme, SurvivorRole } from '@shared/types';
import { SURVIVOR_ROLES } from '@shared/roles';

export interface ReconnectSessionInfo {
  roomCode: string;
  theme: LocationTheme;
  role: SurvivorRole;
  timeRemaining: number;
}

interface ReconnectModalProps {
  session: ReconnectSessionInfo;
  busy: boolean;
  onReconnect: () => void;
  onQuit: () => void;
}

const THEME_LABELS: Record<LocationTheme, string> = {
  hospital: 'St. Jude Hospital',
  school: 'Abandoned School',
  underground: 'Underground Tunnels',
  amusement_park: 'Amusement Park',
};

export const ReconnectModal: React.FC<ReconnectModalProps> = ({
  session,
  busy,
  onReconnect,
  onQuit,
}) => {
  const mins = Math.floor(session.timeRemaining / 60);
  const secs = Math.floor(session.timeRemaining % 60);
  const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  const roleDef = SURVIVOR_ROLES[session.role];

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/85 backdrop-blur-md p-2.5 sm:p-4 pointer-events-auto overflow-y-auto">
      <div className="w-full max-w-md max-h-[94dvh] overflow-y-auto rounded-2xl bg-zinc-950/95 border border-red-800/80 shadow-[0_0_70px_rgba(153,27,27,0.45)] p-4 sm:p-6 text-center">
        <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-red-950/75 border border-red-600 text-red-400 mb-4">
          <Skull className="w-7 h-7" />
        </div>

        <h2 className="font-horror text-2xl font-black tracking-widest text-zinc-100">
          MATCH IN PROGRESS
        </h2>
        <p className="text-xs text-zinc-400 mt-1.5">
          Your previous match is still active. Reconnect to resume right where you left off.
        </p>

        <div className="grid grid-cols-3 gap-2 my-5 text-left">
          <div className="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800">
            <div className="text-[9px] uppercase tracking-wider text-zinc-500">Location</div>
            <div className="text-[11px] font-bold text-zinc-100 truncate mt-0.5">
              {THEME_LABELS[session.theme]}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800">
            <div className="text-[9px] uppercase tracking-wider text-zinc-500">Character</div>
            <div
              className="text-[11px] font-bold uppercase mt-0.5"
              style={{ color: roleDef?.color ?? '#38bdf8' }}
            >
              {roleDef?.title ?? session.role}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800">
            <div className="text-[9px] uppercase tracking-wider text-zinc-500">Time Left</div>
            <div className="inline-flex items-center gap-1 font-mono-hud text-xs font-bold text-amber-300 mt-0.5">
              <Clock className="w-3 h-3" /> {timeStr}
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={onReconnect}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-red-900 hover:bg-red-800 disabled:opacity-50 border border-red-500 text-white text-xs font-bold uppercase tracking-widest cursor-pointer transition shadow-lg"
          >
            <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
            {busy ? 'Reconnecting...' : 'Reconnect'}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onQuit}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 border border-zinc-700 text-zinc-300 text-xs font-semibold uppercase tracking-widest cursor-pointer transition"
          >
            <LogOut className="w-4 h-4" /> Quit
          </button>
        </div>
      </div>
    </div>
  );
};
