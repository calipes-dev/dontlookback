import React from 'react';
import { RotateCcw, Maximize2 } from 'lucide-react';

interface RotateDeviceOverlayProps {
  onRequestFullscreen: () => void;
}

export const RotateDeviceOverlay: React.FC<RotateDeviceOverlayProps> = ({
  onRequestFullscreen,
}) => (
  <div className="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-[#050507] px-6 text-center select-none">
    <div
      className="pointer-events-none absolute inset-0"
      style={{
        background:
          'radial-gradient(circle at 50% 45%, rgba(127,29,29,0.22) 0%, rgba(5,5,7,0.92) 68%, #050507 100%)',
      }}
    />

    <div className="relative flex flex-col items-center max-w-sm">
      <div className="relative mb-6 flex h-24 w-24 items-center justify-center rounded-2xl border border-red-900/70 bg-zinc-950/90 shadow-[0_0_40px_rgba(185,28,28,0.28)]">
        <div className="h-14 w-9 rounded-lg border-2 border-zinc-300/80 animate-rotate-phone flex items-center justify-center">
          <div className="h-1 w-4 rounded-full bg-red-500/80 mt-9" />
        </div>
        <RotateCcw className="absolute -bottom-2 -right-2 h-6 w-6 rounded-full bg-red-950 p-1 text-red-400 border border-red-700/70" />
      </div>

      <p className="text-[10px] font-semibold uppercase tracking-[0.38em] text-red-500/90 mb-2">
        Landscape Required
      </p>

      <h2 className="font-horror text-2xl font-bold tracking-[0.08em] text-zinc-100">
        ROTATE YOUR DEVICE
      </h2>

      <p className="mt-3 text-sm leading-relaxed text-zinc-400">
        <span className="text-zinc-200 font-semibold">DON&apos;T LOOK BACK</span> can only be
        played horizontally. Turn your phone or tablet sideways to continue.
      </p>

      <button
        onClick={onRequestFullscreen}
        className="mt-6 inline-flex items-center gap-2 rounded-lg border border-red-700/70 bg-red-950/80 px-5 py-2.5 text-xs font-bold uppercase tracking-[0.18em] text-red-100 hover:bg-red-900/90 active:scale-95 transition cursor-pointer"
      >
        <Maximize2 className="h-4 w-4" />
        Fullscreen &amp; Lock Landscape
      </button>
    </div>
  </div>
);
