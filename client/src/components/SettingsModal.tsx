import React from 'react';
import { ArrowLeft, Volume2, Music, VolumeX, Monitor, Sliders } from 'lucide-react';
import { GameSettings, VideoQuality } from '@shared/types';

interface SettingsModalProps {
  settings: GameSettings;
  onChange: (next: GameSettings) => void;
  onBack: () => void;
}

const QUALITIES: { value: VideoQuality; label: string; hint: string }[] = [
  { value: 'low', label: 'Low', hint: 'Best battery & FPS' },
  { value: 'medium', label: 'Medium', hint: 'Balanced clarity' },
  { value: 'high', label: 'High', hint: 'Crisp textures & IBL' },
  { value: 'ultra', label: 'Ultra', hint: 'Max shadows & sharpness' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({ settings, onChange, onBack }) => {
  const update = (patch: Partial<GameSettings>) => onChange({ ...settings, ...patch });

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#060609]/96 backdrop-blur-md pointer-events-auto overflow-hidden safe-area-hud">
      {/* Full-Screen Sticky Header */}
      <header className="shrink-0 w-full border-b border-zinc-800/80 bg-[#08080c]/95 px-4 sm:px-8 py-3.5 sm:py-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 text-xs font-semibold uppercase tracking-wider text-zinc-200 hover:text-white transition cursor-pointer touch-manipulation"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
            <div className="flex items-center gap-2.5">
              <Sliders className="w-5 h-5 text-red-400 shrink-0" />
              <h1 className="font-horror text-xl sm:text-2xl font-bold tracking-widest text-zinc-100">
                SETTINGS
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={() => update({ muted: !settings.muted })}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold uppercase tracking-wider cursor-pointer transition touch-manipulation ${
              settings.muted
                ? 'bg-red-950/80 border-red-600/80 text-red-200'
                : 'bg-zinc-900 border-zinc-700 text-zinc-300 hover:text-white hover:border-zinc-500'
            }`}
          >
            {settings.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            <span>{settings.muted ? 'Muted' : 'Audio On'}</span>
          </button>
        </div>
      </header>

      {/* Main Organized Settings Body */}
      <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-5 sm:py-8">
        <div className="max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
          {/* Audio Panel */}
          <section className="rounded-2xl bg-zinc-950/80 border border-zinc-800/80 p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2 border-b border-zinc-800/80 pb-3">
              <Volume2 className="w-4 h-4 text-red-500" />
              <h2 className="text-xs font-bold uppercase tracking-[0.2em] text-zinc-300">Audio</h2>
            </div>

            {/* Master Volume */}
            <div>
              <div className="flex justify-between text-sm mb-2">
                <span className="flex items-center gap-2 text-zinc-200 font-medium">
                  <Volume2 className="w-4 h-4 text-red-400" /> Master Volume
                </span>
                <span className="font-mono-hud text-xs text-zinc-400">
                  {Math.round(settings.masterVolume * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={settings.masterVolume}
                onChange={(e) => update({ masterVolume: parseFloat(e.target.value) })}
                className="w-full horror-slider"
              />
            </div>

            {/* Background Music */}
            <div>
              <div className="flex justify-between text-sm mb-2">
                <span className="flex items-center gap-2 text-zinc-200 font-medium">
                  <Music className="w-4 h-4 text-red-400" /> Suspense &amp; Music
                </span>
                <span className="font-mono-hud text-xs text-zinc-400">
                  {Math.round(settings.musicVolume * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={settings.musicVolume}
                onChange={(e) => update({ musicVolume: parseFloat(e.target.value) })}
                className="w-full horror-slider"
              />
            </div>

            {/* Sound Effects */}
            <div>
              <div className="flex justify-between text-sm mb-2">
                <span className="flex items-center gap-2 text-zinc-200 font-medium">
                  <Volume2 className="w-4 h-4 text-red-400" /> Sound Effects
                </span>
                <span className="font-mono-hud text-xs text-zinc-400">
                  {Math.round(settings.sfxVolume * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={settings.sfxVolume}
                onChange={(e) => update({ sfxVolume: parseFloat(e.target.value) })}
                className="w-full horror-slider"
              />
            </div>
          </section>

          {/* Graphics Panel */}
          <section className="rounded-2xl bg-zinc-950/80 border border-zinc-800/80 p-5 sm:p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 border-b border-zinc-800/80 pb-3 mb-5">
                <Monitor className="w-4 h-4 text-red-500" />
                <h2 className="text-xs font-bold uppercase tracking-[0.2em] text-zinc-300">
                  Video Quality
                </h2>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {QUALITIES.map((q) => (
                  <button
                    key={q.value}
                    type="button"
                    onClick={() => update({ videoQuality: q.value })}
                    className={`p-3.5 rounded-xl text-left border transition cursor-pointer touch-manipulation ${
                      settings.videoQuality === q.value
                        ? 'bg-red-950/75 border-red-500 text-white shadow-[0_0_16px_rgba(220,38,38,0.3)]'
                        : 'bg-zinc-900/70 border-zinc-800 text-zinc-300 hover:text-white hover:border-zinc-600'
                    }`}
                  >
                    <div className="text-xs sm:text-sm font-bold uppercase tracking-wider">
                      {q.label}
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">{q.hint}</div>
                  </button>
                ))}
              </div>
            </div>

            <p className="mt-5 text-[11px] text-zinc-500 leading-relaxed">
              Changes save automatically and apply immediately to audio, reflections, shadows, and sharpness.
            </p>
          </section>
        </div>
      </main>
    </div>
  );
};
