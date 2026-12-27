import React from 'react';
import { ArrowLeft, Volume2, Music, VolumeX, Monitor } from 'lucide-react';
import { GameSettings, VideoQuality } from '@shared/types';

interface SettingsModalProps {
  settings: GameSettings;
  onChange: (next: GameSettings) => void;
  onBack: () => void;
}

const QUALITIES: { value: VideoQuality; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'ultra', label: 'Ultra' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({ settings, onChange, onBack }) => {
  const update = (patch: Partial<GameSettings>) => onChange({ ...settings, ...patch });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 backdrop-blur-md p-2.5 sm:p-4 pointer-events-auto overflow-y-auto">
      <div className="w-full max-w-lg max-h-[94dvh] overflow-y-auto rounded-2xl bg-zinc-950/95 border border-zinc-800 shadow-[0_0_60px_rgba(0,0,0,0.95)] p-4 sm:p-7">
        <div className="flex items-center justify-between border-b border-zinc-800/90 pb-3 mb-4 sm:pb-4 sm:mb-6">
          <h2 className="font-horror text-xl sm:text-2xl font-bold tracking-wider text-zinc-100">SETTINGS</h2>
          <button
            onClick={() => update({ muted: !settings.muted })}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-semibold uppercase tracking-wider cursor-pointer transition ${
              settings.muted
                ? 'bg-red-950/70 border-red-700 text-red-300'
                : 'bg-zinc-900 border-zinc-700 text-zinc-300 hover:text-white'
            }`}
          >
            {settings.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            {settings.muted ? 'Muted' : 'Mute Audio'}
          </button>
        </div>

        <div className="space-y-5">
          {/* Master Volume */}
          <div>
            <div className="flex justify-between text-sm mb-2">
              <span className="flex items-center gap-2 text-zinc-200 font-medium">
                <Volume2 className="w-4 h-4 text-red-500" /> Master Volume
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
                <Music className="w-4 h-4 text-red-500" /> Background Music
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
                <Volume2 className="w-4 h-4 text-red-500" /> Sound Effects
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

          {/* Video Quality */}
          <div className="pt-2">
            <div className="flex items-center gap-2 text-sm text-zinc-200 font-medium mb-2.5">
              <Monitor className="w-4 h-4 text-red-500" /> Video Quality
            </div>
            <div className="grid grid-cols-4 gap-2">
              {QUALITIES.map((q) => (
                <button
                  key={q.value}
                  onClick={() => update({ videoQuality: q.value })}
                  className={`py-2 rounded-lg text-xs font-semibold uppercase tracking-wider border transition cursor-pointer ${
                    settings.videoQuality === q.value
                      ? 'bg-red-900/80 border-red-500 text-white shadow-[0_0_12px_rgba(220,38,38,0.4)]'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                  }`}
                >
                  {q.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-8 pt-4 border-t border-zinc-800/90 flex justify-end">
          <button
            onClick={onBack}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 text-sm font-semibold tracking-wider uppercase transition cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back
          </button>
        </div>
      </div>
    </div>
  );
};
