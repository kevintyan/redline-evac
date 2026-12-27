import { Home, RefreshCw, RotateCcw } from 'lucide-react';
import type { HudSnapshot } from '../game/types';

interface EndScreenProps {
  hud: HudSnapshot;
  onRestart: () => void;
  onNewMap: () => void;
  onReturnToMenu: () => void;
}

const RANK_COLOR: Record<HudSnapshot['rank'], string> = {
  Ruby: 'text-rose-400',
  Gold: 'text-amber-300',
  Silver: 'text-slate-200',
  Bronze: 'text-orange-400',
  Failed: 'text-red-500',
};

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function EndScreen({ hud, onRestart, onNewMap, onReturnToMenu }: EndScreenProps) {
  const isEndless = hud.mode === 'endless';
  const victory = hud.phase === 'VICTORY';
  const collapsed = isEndless && hud.endlessLost >= hud.endlessCollapseLimit;

  const title = isEndless
    ? collapsed
      ? 'Evacuation Collapsed'
      : 'City Overrun'
    : victory
      ? 'Outbreak Contained'
      : 'City Overrun';

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-xl bg-[#0e1624] border border-slate-700/90 p-6 shadow-2xl">
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-xs font-medium text-slate-400">
            <span className="text-slate-200 font-semibold">Redline Evac</span>
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            {isEndless ? 'Endless Survival' : 'Campaign'}
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            {hud.mapName}
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            {formatDuration(hud.elapsedSeconds)}
          </div>
          {hud.cheatsUsedThisRun && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/18 border border-amber-500/55 text-[10px] font-mono font-semibold tracking-wide text-amber-300 whitespace-nowrap">
              CHEATS ON
            </span>
          )}
        </div>

        <h2 className="mt-1 font-display text-3xl font-bold tracking-tight text-white">
          {title}
        </h2>
        {hud.cheatsUsedThisRun && (
          <p className="mt-1 text-xs text-amber-300/85">
            Sandbox cheats enabled during this run.
          </p>
        )}

        {!isEndless && (
          <div className="mt-4 pt-4 border-t border-slate-800 flex items-baseline justify-between">
            <span className="text-xs text-slate-400">Containment Rank</span>
            <span className={`font-display text-2xl font-bold ${RANK_COLOR[hud.rank]}`}>
              {hud.rank}
            </span>
          </div>
        )}

        {isEndless ? (
          <div className="mt-4 grid grid-cols-2 gap-y-4 gap-x-6 py-4 border-y border-slate-800 tabular-nums">
            <div>
              <div className="text-xs text-slate-400">Time Survived</div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-100">
                {formatDuration(hud.elapsedSeconds)}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400">Wave Reached</div>
              <div className="mt-1 font-mono text-xl font-semibold text-amber-300">
                {hud.wave}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400">Waves Survived</div>
              <div className="mt-1 font-mono text-xl font-semibold text-amber-200">
                {hud.wavesCleared}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400">Civilians Rescued</div>
              <div className="mt-1 font-mono text-xl font-semibold text-emerald-400">
                {hud.rescuedCount}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400">Total Evac Funding Earned</div>
              <div className="mt-1 font-mono text-xl font-semibold text-amber-300">
                +${hud.evacFundingEarned.toLocaleString()}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400">Zombies Eliminated</div>
              <div className="mt-1 font-mono text-xl font-semibold text-amber-300">
                {hud.zombiesEliminated}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400">Civilians Lost</div>
              <div className="mt-1 font-mono text-xl font-semibold text-rose-400">
                {hud.endlessLost}
                <span className="ml-1 text-sm text-slate-500">
                  / {hud.endlessCollapseLimit}
                </span>
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400">Collateral Casualties</div>
              <div
                className={`mt-1 font-mono text-xl font-semibold ${
                  hud.collateralCasualties > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {hud.collateralCasualties}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="mt-4 grid grid-cols-2 gap-y-4 gap-x-6 py-4 border-y border-slate-800 tabular-nums">
              <div>
                <div className="text-xs text-slate-400">Civilians Saved</div>
                <div className="mt-1 font-mono text-xl font-semibold text-cyan-300">
                  {hud.civiliansAlive + hud.rescuedCount}
                  <span className="ml-1.5 text-sm text-slate-400">
                    ({hud.survivorPercent.toFixed(1)}%)
                  </span>
                </div>
              </div>

              <div>
                <div className="text-xs text-slate-400">Civilians Rescued</div>
                <div className="mt-1 font-mono text-xl font-semibold text-emerald-400">
                  {hud.rescuedCount}
                </div>
              </div>

              <div>
                <div className="text-xs text-slate-400">Total Evac Funding Earned</div>
                <div className="mt-1 font-mono text-xl font-semibold text-amber-300">
                  +${hud.evacFundingEarned.toLocaleString()}
                </div>
              </div>

              <div>
                <div className="text-xs text-slate-400">Zombies Eliminated</div>
                <div className="mt-1 font-mono text-xl font-semibold text-amber-300">
                  {hud.zombiesEliminated}
                </div>
              </div>

              <div>
                <div className="text-xs text-slate-400">Collateral Casualties</div>
                <div
                  className={`mt-1 font-mono text-xl font-semibold ${
                    hud.collateralCasualties > 0 ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {hud.collateralCasualties}
                </div>
              </div>

              <div>
                <div className="text-xs text-slate-400">Initial Population</div>
                <div className="mt-1 font-mono text-xl font-semibold text-slate-200">
                  {hud.initialCivilians}
                </div>
              </div>
            </div>

            <p className="mt-3 text-xs text-slate-400">
              Bronze 40% · Silver 65% · Gold 85% · Ruby 95%
            </p>
          </>
        )}

        <div className="mt-5 flex items-center gap-3">
          <button
            type="button"
            onClick={onRestart}
            className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Play Again
          </button>
          <button
            type="button"
            onClick={onNewMap}
            className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            New City Map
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

