import {
  FastForward,
  Maximize2,
  Menu,
  Minimize2,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { HudSnapshot, SpeedOption } from '../game/types';

interface TopHudProps {
  hud: HudSnapshot;
  isFullscreen: boolean;
  onOpenMenu: (tab?: 'menu' | 'cheats') => void;
  onStartOutbreak: () => void;
  onSetSpeed: (speed: SpeedOption) => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
}

const PHASE_LABEL: Record<HudSnapshot['phase'], string> = {
  PREP: 'Prep Phase',
  ACTIVE: 'Active Outbreak',
  VICTORY: 'Contained',
  DEFEAT: 'Overrun',
};

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function TopHud({
  hud,
  isFullscreen,
  onOpenMenu,
  onStartOutbreak,
  onSetSpeed,
  onToggleMute,
  onToggleFullscreen,
}: TopHudProps) {
  const isPrep = hud.phase === 'PREP';
  const isActive = hud.phase === 'ACTIVE';
  const isEndless = hud.mode === 'endless';
  const nearCollapse = isEndless && hud.endlessLost >= hud.endlessCollapseLimit * 0.75;
  const anyCheatOn =
    hud.cheats.infiniteMoney || hud.cheats.noCooldown || hud.cheats.infiniteUnitHealth;
  const showCheatsBadge = anyCheatOn || hud.cheatsUsedThisRun;

  return (
    <header className="pointer-events-auto flex items-center justify-between gap-2 px-3 py-1.5 bg-[#0b1320]/82 backdrop-blur-md border-b border-slate-700/60 text-sm shadow-lg">
      {/* Left: Menu button, Phase badge, clickable CHEATS ON pill */}
      <div className="flex items-center gap-2 min-w-0 shrink-0">
        <button
          type="button"
          onClick={() => onOpenMenu('menu')}
          title="Open Pause Menu (Esc)"
          aria-label="Open Pause Menu"
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800/85 hover:bg-slate-700/90 border border-slate-700/80 text-slate-100 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Menu className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Menu</span>
        </button>

        <span
          className={`px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap shrink-0 border ${
            isActive
              ? 'bg-rose-950/60 border-rose-500/45 text-rose-300'
              : hud.phase === 'VICTORY'
                ? 'bg-emerald-950/60 border-emerald-500/45 text-emerald-300'
                : 'bg-amber-950/55 border-amber-500/45 text-amber-300'
          }`}
        >
          {PHASE_LABEL[hud.phase]}
        </span>

        {showCheatsBadge && (
          <button
            type="button"
            onClick={() => onOpenMenu('cheats')}
            title="Open Cheats / Sandbox Settings"
            className="px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/32 border border-amber-500/60 text-[10px] font-mono font-semibold tracking-wide text-amber-300 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            CHEATS ON
          </button>
        )}
      </div>

      {/* Center: Live tactical stats only */}
      <div className="flex items-center gap-2.5 sm:gap-3.5 lg:gap-4 min-w-0 overflow-x-auto no-scrollbar tabular-nums px-1">
        {isEndless ? (
          <>
            <div className="flex items-baseline gap-1 whitespace-nowrap shrink-0">
              <span className="text-[11px] text-slate-400">Time</span>
              <span className="font-mono text-xs font-semibold text-slate-100">
                {formatTime(hud.elapsedSeconds)}
              </span>
            </div>

            <div className="flex items-baseline gap-1 whitespace-nowrap shrink-0">
              <span className="text-[11px] text-slate-400">Wave</span>
              <span className="font-mono text-xs font-semibold text-amber-300">
                {hud.wave}
              </span>
            </div>

            <div className="flex items-baseline gap-1 whitespace-nowrap shrink-0">
              <span className="text-[11px] text-slate-400">Rescued</span>
              <span className="font-mono text-xs font-semibold text-emerald-400">
                {hud.rescuedCount}
              </span>
            </div>

            <div className="flex items-baseline gap-1 whitespace-nowrap shrink-0">
              <span className="text-[11px] text-slate-400">Lost</span>
              <span
                className={`font-mono text-xs font-semibold ${
                  nearCollapse ? 'text-rose-400' : 'text-cyan-300'
                }`}
              >
                {hud.endlessLost}/{hud.endlessCollapseLimit}
              </span>
            </div>

            <div className="flex items-baseline gap-1 whitespace-nowrap shrink-0">
              <span className="text-[11px] text-slate-400">Zombies</span>
              <span className="font-mono text-xs font-semibold text-rose-400">
                {hud.zombiesAlive}
              </span>
              {hud.queuedZombies > 0 && (
                <span
                  className="font-mono text-[11px] text-orange-300"
                  title="Queued wave reinforcements"
                >
                  +{hud.queuedZombies}
                </span>
              )}
              {hud.civiliansInfected > 0 && (
                <span className="font-mono text-[11px] text-lime-400">
                  ({hud.civiliansInfected})
                </span>
              )}
            </div>

            <div className="flex items-baseline gap-1 whitespace-nowrap shrink-0">
              <span className="text-[11px] text-slate-400">Budget</span>
              <span className="font-mono text-xs font-semibold text-amber-300">
                {hud.cheats.infiniteMoney ? '∞' : `$${hud.budget.toLocaleString()}`}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-baseline gap-1.5 whitespace-nowrap shrink-0">
              <span className="text-xs text-slate-400">Survivors</span>
              <span className="font-mono text-xs sm:text-sm font-semibold text-cyan-300">
                {hud.civiliansAlive + hud.rescuedCount}
              </span>
              <span className="font-mono text-xs text-slate-400">
                ({hud.survivorPercent.toFixed(0)}%)
              </span>
            </div>

            <div className="flex items-baseline gap-1.5 whitespace-nowrap shrink-0">
              <span className="text-xs text-slate-400">Zombies</span>
              <span className="font-mono text-xs sm:text-sm font-semibold text-rose-400">
                {hud.zombiesAlive}
              </span>
              {hud.civiliansInfected > 0 && (
                <span className="font-mono text-xs text-lime-400">
                  +{hud.civiliansInfected}
                </span>
              )}
            </div>

            <div className="flex items-baseline gap-1.5 whitespace-nowrap shrink-0">
              <span className="text-xs text-slate-400">Budget</span>
              <span className="font-mono text-xs sm:text-sm font-semibold text-amber-300">
                {hud.cheats.infiniteMoney ? '∞' : `$${hud.budget.toLocaleString()}`}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Right: Start Outbreak or Speed Controls, Audio, Fullscreen */}
      <div className="flex items-center gap-1.5 shrink-0">
        {isPrep ? (
          <button
            type="button"
            onClick={onStartOutbreak}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Start Outbreak
          </button>
        ) : (
          <div className="flex items-center bg-slate-900/85 border border-slate-700/80 rounded-md p-0.5 shrink-0">
            {([0, 1, 2, 4] as SpeedOption[]).map((spd) => {
              const active = hud.speed === spd && isActive;
              return (
                <button
                  key={spd}
                  type="button"
                  onClick={() => onSetSpeed(spd)}
                  disabled={!isActive}
                  title={spd === 0 ? 'Pause (Space)' : `${spd}x speed`}
                  className={`flex items-center justify-center gap-1 px-2 py-1 rounded text-xs font-mono font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                    active
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {spd === 0 ? (
                    <Pause className="w-3.5 h-3.5" />
                  ) : spd === 4 ? (
                    <>
                      <FastForward className="w-3 h-3" />
                      4x
                    </>
                  ) : (
                    `${spd}x`
                  )}
                </button>
              );
            })}
          </div>
        )}

        <button
          type="button"
          onClick={onToggleMute}
          title={hud.muted ? 'Unmute audio' : 'Mute audio'}
          aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
          className="p-1.5 rounded-md bg-slate-800/85 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700/75 transition-colors shrink-0 cursor-pointer"
        >
          {hud.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          onClick={onToggleFullscreen}
          title={isFullscreen ? 'Exit Fullscreen (F)' : 'Enter Fullscreen (F)'}
          aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
          className="p-1.5 rounded-md bg-slate-800/85 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700/75 transition-colors shrink-0 cursor-pointer"
        >
          {isFullscreen ? (
            <Minimize2 className="w-3.5 h-3.5 text-amber-300" />
          ) : (
            <Maximize2 className="w-3.5 h-3.5" />
          )}
        </button>
      </div>
    </header>
  );
}
