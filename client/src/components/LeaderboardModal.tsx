import React, { useEffect, useState } from 'react';
import { ArrowLeft, Trophy, Clock, Loader2 } from 'lucide-react';

interface LeaderboardEntry {
  id: number;
  player_name: string;
  score: number;
  finished_seconds: number;
}

interface LeaderboardModalProps {
  apiBaseUrl?: string;
  onClose: () => void;
}

function formatTime(totalSec: number): string {
  const safe = Math.max(0, Math.round(totalSec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const LeaderboardModal: React.FC<LeaderboardModalProps> = ({ apiBaseUrl, onClose }) => {
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [configured, setConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const base = apiBaseUrl ? apiBaseUrl.replace(/\/$/, '') : '';
    const urls = base
      ? ['/api/leaderboard?limit=20', `${base}/api/leaderboard?limit=20`]
      : ['/api/leaderboard?limit=20'];

    void (async () => {
      let lastData: { configured?: boolean; entries?: LeaderboardEntry[] } | null = null;
      for (const url of urls) {
        try {
          const r = await fetch(url);
          if (!r.ok) continue;
          const data = (await r.json()) as { configured?: boolean; entries?: LeaderboardEntry[] };
          lastData = data;
          if (data?.configured) {
            if (!active) return;
            setConfigured(true);
            setEntries(Array.isArray(data.entries) ? data.entries : []);
            setLoading(false);
            return;
          }
        } catch {
          // Try next endpoint
        }
      }
      if (!active) return;
      if (lastData) {
        setConfigured(Boolean(lastData.configured));
        setEntries(Array.isArray(lastData.entries) ? lastData.entries : []);
      } else {
        setError('Could not load leaderboard.');
      }
      setLoading(false);
    })();

    return () => {
      active = false;
    };
  }, [apiBaseUrl]);

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-[#060609]/96 backdrop-blur-md pointer-events-auto overflow-hidden safe-area-hud">
      {/* Sticky Full-Screen Header with Back Button */}
      <header className="shrink-0 w-full border-b border-zinc-800/80 bg-[#08080c]/95 px-4 sm:px-8 py-3.5 sm:py-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 text-xs font-semibold uppercase tracking-wider text-zinc-200 hover:text-white transition cursor-pointer touch-manipulation"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
            <div className="flex items-center gap-2.5">
              <Trophy className="w-5 h-5 text-amber-400 shrink-0" />
              <h1 className="font-horror text-xl sm:text-2xl font-bold tracking-widest text-zinc-100">
                LEADERBOARD
              </h1>
            </div>
          </div>
          <span className="hidden sm:inline text-[11px] font-mono-hud uppercase tracking-widest text-zinc-500">
            Top 20 Survivors
          </span>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-5 sm:py-8">
        <div className="max-w-4xl mx-auto">
          {loading ? (
            <div className="flex items-center justify-center py-20 text-zinc-400 text-sm gap-2.5">
              <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
              <span>Loading rankings...</span>
            </div>
          ) : error ? (
            <div className="py-16 text-center text-sm text-red-400">{error}</div>
          ) : !configured ? (
            <div className="py-16 text-center text-sm text-zinc-400 leading-relaxed max-w-md mx-auto">
              Connect <code className="text-amber-300">DATABASE_URL</code> (Neon PostgreSQL) to save and view global survivor rankings.
            </div>
          ) : entries.length === 0 ? (
            <div className="py-16 text-center text-sm text-zinc-400">
              No scores recorded yet. Survive a match to claim #1!
            </div>
          ) : (
            <div className="rounded-2xl bg-zinc-950/75 border border-zinc-800/80 overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-800/90 bg-zinc-900/50 text-[11px] font-mono-hud uppercase tracking-wider text-zinc-400">
                    <th className="py-3.5 pl-4 sm:pl-6 pr-3 w-16">Rank</th>
                    <th className="py-3.5 pr-3">Survivor</th>
                    <th className="py-3.5 pr-3 text-right">Score</th>
                    <th className="py-3.5 pl-3 pr-4 sm:pr-6 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900/90 text-xs sm:text-sm">
                  {entries.map((row, idx) => (
                    <tr
                      key={row.id}
                      className={`transition-colors hover:bg-zinc-900/55 ${
                        idx === 0 ? 'bg-amber-950/15' : ''
                      }`}
                    >
                      <td className="py-3.5 pl-4 sm:pl-6 pr-3 font-mono-hud font-bold">
                        {idx === 0 ? (
                          <span className="text-amber-400">#1</span>
                        ) : idx === 1 ? (
                          <span className="text-zinc-200">#2</span>
                        ) : idx === 2 ? (
                          <span className="text-amber-600">#3</span>
                        ) : (
                          <span className="text-zinc-500">#{idx + 1}</span>
                        )}
                      </td>
                      <td className="py-3.5 pr-3 font-semibold text-zinc-100 truncate max-w-[180px] sm:max-w-xs">
                        {row.player_name}
                      </td>
                      <td className="py-3.5 pr-3 text-right font-mono-hud font-bold text-amber-300">
                        {row.score.toLocaleString()}
                      </td>
                      <td className="py-3.5 pl-3 pr-4 sm:pr-6 text-right font-mono-hud text-zinc-300">
                        <span className="inline-flex items-center gap-1.5 justify-end">
                          <Clock className="w-3.5 h-3.5 text-zinc-500" />
                          {formatTime(row.finished_seconds)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
