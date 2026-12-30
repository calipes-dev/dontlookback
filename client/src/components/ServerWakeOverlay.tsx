import React, { useEffect, useState } from 'react';
import { Loader2, Server, Play } from 'lucide-react';

interface ServerWakeOverlayProps {
  region?: string | null;
  onSkipToMenu: () => void;
}

const WAKE_TIPS = [
  'Speak Bible verses aloud near a Cursed Shrine for a +35% cleansing surge or to repel the Entity.',
  'Each player connects directly to the Singapore server — your ping depends only on your own WiFi or data.',
  'Slam wooden pallets right as the Entity approaches to stun it for 3.2 seconds.',
  'Tap the mini-map (or press M on PC) anytime to open the full facility map.',
  'First bonk leaves you at ½ Heart with a speed burst — find your Healer to recover!',
];

function getWakeStage(elapsedSec: number): string {
  if (elapsedSec < 6) return 'Contacting Singapore server...';
  if (elapsedSec < 16) return 'Booting free Render server container...';
  if (elapsedSec < 28) return 'Initializing multiplayer rooms & WebSockets...';
  if (elapsedSec < 42) return 'Almost ready — establishing live connection...';
  return 'Still booting — thank you for your patience...';
}

export const ServerWakeOverlay: React.FC<ServerWakeOverlayProps> = ({
  region,
  onSkipToMenu,
}) => {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [tipIndex, setTipIndex] = useState(() => Math.floor(Math.random() * WAKE_TIPS.length));

  useEffect(() => {
    const start = Date.now();
    const tick = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - start) / 1000));
    }, 500);
    const tipTimer = window.setInterval(() => {
      setTipIndex((i) => (i + 1) % WAKE_TIPS.length);
    }, 6000);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(tipTimer);
    };
  }, []);

  // Smooth asymptotic progress curve (~35s typical Render Free wake-up, capped at 95% until socket connects)
  const progress = Math.min(95, Math.round(12 + 83 * (1 - Math.exp(-elapsedSec / 18))));
  const stage = getWakeStage(elapsedSec);

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#050507] px-5 py-4 text-center select-none pointer-events-auto overflow-y-auto">
      {/* Dramatic crimson vignette matching LoadingOverlay */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(136, 19, 25, 0.28) 0%, rgba(5, 5, 7, 0.97) 68%)',
        }}
      />

      <div className="relative z-10 w-full max-w-md flex flex-col items-center">
        {/* Enhanced Horror Eye Icon inside pulsing crimson aura */}
        <div className="relative mb-3 sm:mb-4">
          <div className="absolute -inset-2 rounded-full bg-red-600/20 blur-xl animate-pulse pointer-events-none" />
          <div className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-full overflow-hidden border border-red-700/80 shadow-[0_0_40px_rgba(220,38,38,0.45)] bg-[#050507]">
            <img
              src="/icons/icon-192.png?v=2"
              alt="Don't Look Back"
              className="w-full h-full object-cover"
            />
          </div>
        </div>

        <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-red-950/70 border border-red-800/70 text-[10px] font-mono-hud uppercase tracking-[0.22em] text-red-300 mb-1.5">
          <Server className="w-3 h-3 text-red-400 animate-pulse" />
          {region ? `WAKING ${region} SERVER` : 'WAKING GAME SERVER'}
        </div>

        <h2 className="font-horror text-xl sm:text-3xl font-black tracking-[0.16em] text-zinc-100">
          DON&apos;T LOOK BACK
        </h2>

        {/* Animated Progress Bar */}
        <div className="w-full mt-4 sm:mt-6">
          <div className="flex items-center justify-between text-[11px] font-mono-hud text-zinc-300 mb-1.5 gap-2">
            <span className="inline-flex items-center gap-2 truncate">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-red-400 shrink-0" />
              <span className="truncate">{stage}</span>
            </span>
            <span className="text-amber-300 font-bold shrink-0">
              {progress}% · {elapsedSec}s
            </span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-zinc-900 border border-zinc-700/80 overflow-hidden shadow-inner">
            <div
              className="h-full bg-gradient-to-r from-red-800 via-red-500 to-amber-400 transition-all duration-500 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="mt-2 text-[10px] sm:text-[11px] text-zinc-500">
            Free multiplayer server sleeps when idle — first boot usually takes 20–40 seconds.
          </p>
        </div>

        {/* Rotating Survival Tip */}
        <div className="mt-4 sm:mt-5 w-full px-3.5 py-2.5 rounded-xl bg-zinc-950/85 border border-zinc-800/90 text-[11px] sm:text-xs text-zinc-400 leading-relaxed">
          <span className="text-amber-400 font-bold uppercase tracking-wider mr-1.5">Tip:</span>
          {WAKE_TIPS[tipIndex]}
        </div>

        {/* Instant Skip for Solo Players */}
        <button
          type="button"
          onClick={onSkipToMenu}
          className="mt-4 sm:mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 hover:border-zinc-500 text-zinc-200 text-[11px] sm:text-xs font-semibold uppercase tracking-[0.14em] cursor-pointer transition touch-manipulation"
        >
          <Play className="w-3.5 h-3.5 text-red-400 fill-current" />
          Continue to Menu (Play Solo Instantly)
        </button>
      </div>
    </div>
  );
};
