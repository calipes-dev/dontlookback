import React, { useMemo } from 'react';
import { Loader2, Eye } from 'lucide-react';
import { LocationTheme } from '@shared/types';

interface LoadingOverlayProps {
  theme: LocationTheme;
  progress: number;
  stage: string;
  isReconnect?: boolean;
}

const THEME_TITLES: Record<LocationTheme, string> = {
  hospital: 'ST. JUDE PSYCHIATRIC HOSPITAL',
  school: 'ABANDONED SCHOOL',
  underground: 'UNDERGROUND TUNNELS',
  amusement_park: 'MOONLIT AMUSEMENT PARK',
};

const TIPS = [
  'Speak Bible verses aloud near a Cursed Shrine for a +35% cleansing surge or to repel the Entity.',
  'First bonk leaves you at ½ Heart with a speed burst — find your Healer to mend back to 1 Heart!',
  'Slam wooden pallets right as the Entity approaches to stun it for 3.2 seconds.',
  'When any teammate spots the Entity, a glowing RED silhouette reveals it through walls.',
  'Far teammates glow in their Role Color: Emerald (Healer), Cyan (Decoder), Crimson (Rescuer), Gold (Support).',
];

export const LoadingOverlay: React.FC<LoadingOverlayProps> = ({
  theme,
  progress,
  stage,
  isReconnect = false,
}) => {
  const tip = useMemo(() => TIPS[Math.floor(Math.random() * TIPS.length)], []);
  const clamped = Math.max(0, Math.min(100, Math.round(progress)));

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#050507] px-6 text-center select-none pointer-events-auto">
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(127, 29, 29, 0.22) 0%, rgba(5, 5, 7, 0.96) 68%)',
        }}
      />

      <div className="relative z-10 w-full max-w-md flex flex-col items-center">
        <div className="w-16 h-16 rounded-full bg-red-950/60 border border-red-700/70 flex items-center justify-center mb-5 shadow-[0_0_35px_rgba(220,38,38,0.35)]">
          <Eye className="w-8 h-8 text-red-400 animate-pulse" />
        </div>

        <p className="text-[11px] font-mono-hud uppercase tracking-[0.28em] text-red-400 mb-1">
          {isReconnect ? 'RECONNECTING TO ONGOING MATCH' : 'ENTERING LOCATION'}
        </p>
        <h2 className="font-horror text-2xl sm:text-3xl font-black tracking-widest text-zinc-100">
          {THEME_TITLES[theme] || 'DON’T LOOK BACK'}
        </h2>

        {/* Progress Bar */}
        <div className="w-full mt-7">
          <div className="flex items-center justify-between text-[11px] font-mono-hud text-zinc-300 mb-2">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-red-400" />
              {stage}
            </span>
            <span className="text-amber-300 font-bold">{clamped}%</span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-zinc-900 border border-zinc-700/80 overflow-hidden shadow-inner">
            <div
              className="h-full bg-gradient-to-r from-red-700 via-red-500 to-amber-400 transition-all duration-200"
              style={{ width: `${clamped}%` }}
            />
          </div>
        </div>

        <div className="mt-8 px-4 py-3 rounded-xl bg-zinc-950/80 border border-zinc-800/90 text-xs text-zinc-400 leading-relaxed">
          <span className="text-amber-400 font-bold uppercase tracking-wider mr-1.5">Tip:</span>
          {tip}
        </div>
      </div>
    </div>
  );
};
