import {
  ChevronDown,
  ChevronUp,
  Home,
  Maximize2,
  Minimize2,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useState } from 'react';
import type { CheatSettings, HudSnapshot } from '../game/types';
import { CheatToggles } from './CheatToggles';

interface PauseMenuProps {
  hud: HudSnapshot;
  volume: number;
  isFullscreen: boolean;
  initialTab?: 'menu' | 'cheats';
  onResume: () => void;
  onChangeVolume: (val: number) => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
  onToggleCheat: (key: keyof CheatSettings) => void;
  onResetCheats: () => void;
  onRestart: () => void;
  onNewMap: () => void;
  onReturnToMenu: () => void;
}

export function PauseMenu({
  hud,
  volume,
  isFullscreen,
  initialTab = 'menu',
  onResume,
  onChangeVolume,
  onToggleMute,
  onToggleFullscreen,
  onToggleCheat,
  onResetCheats,
  onRestart,
  onNewMap,
  onReturnToMenu,
}: PauseMenuProps) {
  const [cheatsOpen, setCheatsOpen] = useState(initialTab === 'cheats');
  const activeCheatCount =
    (hud.cheats.infiniteMoney ? 1 : 0) +
    (hud.cheats.noCooldown ? 1 : 0) +
    (hud.cheats.infiniteUnitHealth ? 1 : 0);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-sm overflow-y-auto">
      <div className="w-full max-w-md rounded-2xl bg-[#0b1320]/94 backdrop-blur-md border border-slate-700/90 shadow-2xl p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              {hud.mode === 'endless' ? 'Endless Survival' : 'Campaign'} · {hud.mapName}
            </div>
            <h2 className="mt-0.5 font-display text-3xl font-bold tracking-tight text-white">
              Paused
            </h2>
          </div>
          {(activeCheatCount > 0 || hud.cheatsUsedThisRun) && (
            <span className="px-2 py-0.5 rounded bg-amber-500/18 border border-amber-500/55 text-[10px] font-mono font-semibold tracking-wide text-amber-300 whitespace-nowrap">
              CHEATS ON
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onResume}
          className="mt-4 w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold transition-colors cursor-pointer"
        >
          <Play className="w-4 h-4 fill-current" />
          Resume
        </button>

        {/* Audio Volume / Mute & Fullscreen */}
        <div className="mt-4 p-3 rounded-xl bg-slate-900/75 border border-slate-800 space-y-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
              className="p-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 cursor-pointer shrink-0"
            >
              {hud.muted || volume === 0 ? (
                <VolumeX className="w-4 h-4 text-rose-300" />
              ) : (
                <Volume2 className="w-4 h-4 text-amber-300" />
              )}
            </button>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                <span>Audio Volume</span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {hud.muted ? 'Muted' : `${Math.round(volume * 100)}%`}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={hud.muted ? 0 : Math.round(volume * 100)}
                onChange={(e) => onChangeVolume(Number(e.target.value) / 100)}
                aria-label="Audio volume"
                className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-amber-400"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleFullscreen}
            className="w-full flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-amber-400" />
                Exit Fullscreen
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-amber-400" />
                Enter Fullscreen
              </>
            )}
            <span className="font-mono text-[10px] text-slate-400 ml-1">(F)</span>
          </button>
        </div>

        {/* Live Cheats / Sandbox Settings */}
        <div className="mt-3 rounded-xl border border-slate-800 bg-slate-900/55 overflow-hidden">
          <button
            type="button"
            onClick={() => setCheatsOpen((v) => !v)}
            className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-slate-800/60 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
              <span className="text-xs font-semibold text-slate-100">
                Cheats / Sandbox Settings
              </span>
              {activeCheatCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono text-[10px] font-semibold">
                  {activeCheatCount} ON
                </span>
              )}
            </div>
            {cheatsOpen ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </button>

          {cheatsOpen && (
            <div className="px-3.5 pb-3 pt-1 border-t border-slate-800/80">
              <CheatToggles
                cheats={hud.cheats}
                cheatsUsedThisRun={hud.cheatsUsedThisRun}
                onToggleCheat={onToggleCheat}
                onResetCheats={onResetCheats}
                compact
              />
            </div>
          )}
        </div>

        {/* Session Actions */}
        <div className="mt-4 pt-3 border-t border-slate-800 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onRestart}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Restart Same Map
          </button>
          <button
            type="button"
            onClick={onNewMap}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            New Random Map
          </button>
        </div>

        <button
          type="button"
          onClick={onReturnToMenu}
          className="mt-2.5 w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-transparent hover:bg-slate-800/70 border border-slate-700/70 text-xs font-medium text-slate-300 hover:text-white transition-colors cursor-pointer"
        >
          <Home className="w-3.5 h-3.5" />
          Return to Main Menu
        </button>
      </div>
    </div>
  );
}
