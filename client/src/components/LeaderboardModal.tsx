import React, { useEffect, useState } from 'react';
import { Trophy, X, Clock, Loader2 } from 'lucide-react';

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
    const urls = base ? ['/api/leaderboard?limit=20', `${base}/api/leaderboard?limit=20`] : ['/api/leaderboard?limit=20'];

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
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/82 backdrop-blur-md p-2.5 sm:p-4 pointer-events-auto"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[92dvh] flex flex-col rounded-2xl bg-zinc-950/95 border border-zinc-800 shadow-[0_0_70px_rgba(0,0,0,0.95)] p-4 sm:p-6"
      >
        <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5 sm:pb-3.5 mb-3 sm:mb-4">
          <div className="flex items-center gap-2.5">
            <Trophy className="w-5 h-5 text-amber-400" />
            <h2 className="font-horror text-xl font-bold tracking-widest text-zinc-100">
              LEADERBOARD
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-400 hover:text-white cursor-pointer"
            aria-label="Close leaderboard"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-zinc-400 text-xs gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" /> Loading...
            </div>
          ) : error ? (
            <div className="py-10 text-center text-xs text-red-400">{error}</div>
          ) : !configured ? (
            <div className="py-10 text-center text-xs text-zinc-400 leading-relaxed">
              Connect <code className="text-amber-300">DATABASE_URL</code> (Neon PostgreSQL) to save and view global scores.
            </div>
          ) : entries.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-400">
              No scores recorded yet. Finish a match to claim #1!
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-800 text-[10px] font-mono-hud uppercase tracking-wider text-zinc-500">
                  <th className="py-2 pr-2">#</th>
                  <th className="py-2 pr-2">Player</th>
                  <th className="py-2 pr-2 text-right">Score</th>
                  <th className="py-2 text-right">Time Finished</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-900 text-xs">
                {entries.map((row, idx) => (
                  <tr key={row.id} className="hover:bg-zinc-900/60">
                    <td className="py-2.5 pr-2 font-mono-hud font-bold text-zinc-400">
                      {idx === 0 ? (
                        <span className="text-amber-400">1</span>
                      ) : idx === 1 ? (
                        <span className="text-zinc-200">2</span>
                      ) : idx === 2 ? (
                        <span className="text-amber-600">3</span>
                      ) : (
                        idx + 1
                      )}
                    </td>
                    <td className="py-2.5 pr-2 font-medium text-zinc-100 truncate max-w-[140px]">
                      {row.player_name}
                    </td>
                    <td className="py-2.5 pr-2 text-right font-mono-hud font-bold text-amber-300">
                      {row.score}
                    </td>
                    <td className="py-2.5 text-right font-mono-hud text-zinc-300">
                      <span className="inline-flex items-center gap-1 justify-end">
                        <Clock className="w-3 h-3 text-zinc-500" />
                        {formatTime(row.finished_seconds)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
