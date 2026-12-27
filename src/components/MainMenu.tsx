import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Play,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import type { CheatSettings, GameMode, MapPreset } from '../game/types';
import { CheatToggles } from './CheatToggles';

interface MainMenuProps {
  mode: GameMode;
  preset: MapPreset;
  seed: number;
  cheats: CheatSettings;
  cheatsUsedThisRun: boolean;
  onChangeMode: (mode: GameMode) => void;
  onChangePreset: (preset: MapPreset) => void;
  onRandomizeSeed: () => void;
  onToggleCheat: (key: keyof CheatSettings) => void;
  onResetCheats: () => void;
  onDeploy: () => void;
}

const FEATURED_BIOMES: Array<{
  id: MapPreset;
  label: string;
  tag: string;
  accent: string;
  svg: React.ReactNode;
}> = [
  {
    id: 'river_city',
    label: 'River City',
    tag: 'Winding river & steel bridges',
    accent: 'border-sky-500/70 bg-sky-950/30',
    svg: (
      <svg viewBox="0 0 80 34" className="w-full h-7 rounded bg-[#0c1622] border border-slate-800">
        <path d="M0 24 Q22 10 40 19 T80 12" fill="none" stroke="#164e7a" strokeWidth="7" />
        <line x1="22" y1="7" x2="25" y2="27" stroke="#94a3b8" strokeWidth="2.5" />
        <line x1="56" y1="6" x2="59" y2="28" stroke="#94a3b8" strokeWidth="2.5" />
        <rect x="6" y="4" width="11" height="7" fill="#334155" rx="1" />
        <rect x="65" y="21" width="11" height="8" fill="#334155" rx="1" />
      </svg>
    ),
  },
  {
    id: 'harbor',
    label: 'Harbor Docks',
    tag: 'Concrete piers & deep basin',
    accent: 'border-cyan-500/70 bg-cyan-950/30',
    svg: (
      <svg viewBox="0 0 80 34" className="w-full h-7 rounded bg-[#0c1622] border border-slate-800">
        <rect x="52" y="0" width="28" height="34" fill="#0d3556" />
        <line x1="52" y1="0" x2="52" y2="34" stroke="#64748b" strokeWidth="2" />
        <rect x="52" y="6" width="18" height="4" fill="#475569" />
        <rect x="52" y="16" width="21" height="4" fill="#475569" />
        <rect x="52" y="25" width="15" height="4" fill="#475569" />
        <rect x="10" y="6" width="18" height="7" fill="#3b5a73" rx="1" />
        <rect x="28" y="18" width="16" height="9" fill="#5c3e36" rx="1" />
      </svg>
    ),
  },
  {
    id: 'beach',
    label: 'Coastal Beach',
    tag: 'Open shoreline & slow sand',
    accent: 'border-amber-500/70 bg-amber-950/25',
    svg: (
      <svg viewBox="0 0 80 34" className="w-full h-7 rounded bg-[#0c1622] border border-slate-800">
        <rect x="0" y="17" width="80" height="8" fill="#594f37" />
        <path d="M0 24 Q20 21 40 25 T80 23 L80 34 L0 34 Z" fill="#0f3d61" />
        <rect x="8" y="4" width="14" height="8" fill="#334155" rx="1" />
        <rect x="31" y="5" width="16" height="7" fill="#334155" rx="1" />
        <rect x="56" y="4" width="15" height="8" fill="#334155" rx="1" />
      </svg>
    ),
  },
  {
    id: 'archipelago',
    label: 'Archipelago',
    tag: 'Split islands & long spans',
    accent: 'border-emerald-500/70 bg-emerald-950/25',
    svg: (
      <svg viewBox="0 0 80 34" className="w-full h-7 rounded bg-[#0a2d49] border border-slate-800">
        <ellipse cx="18" cy="17" rx="14" ry="11" fill="#1e293b" stroke="#475569" strokeWidth="1" />
        <ellipse cx="47" cy="11" rx="12" ry="8" fill="#1e293b" stroke="#475569" strokeWidth="1" />
        <ellipse cx="62" cy="24" rx="13" ry="8" fill="#1e293b" stroke="#475569" strokeWidth="1" />
        <line x1="29" y1="13" x2="37" y2="11" stroke="#cbd5e1" strokeWidth="2.2" />
        <line x1="28" y1="22" x2="51" y2="24" stroke="#cbd5e1" strokeWidth="2.2" />
        <line x1="53" y1="17" x2="56" y2="20" stroke="#cbd5e1" strokeWidth="2" />
      </svg>
    ),
  },
];

export function MainMenu({
  mode,
  preset,
  seed,
  cheats,
  cheatsUsedThisRun,
  onChangeMode,
  onChangePreset,
  onRandomizeSeed,
  onToggleCheat,
  onResetCheats,
  onDeploy,
}: MainMenuProps) {
  const [cheatsExpanded, setCheatsExpanded] = useState(false);
  const activeCheatCount =
    (cheats.infiniteMoney ? 1 : 0) +
    (cheats.noCooldown ? 1 : 0) +
    (cheats.infiniteUnitHealth ? 1 : 0);

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-[4px] overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl bg-[#0b1320]/90 backdrop-blur-md border border-slate-700/80 shadow-2xl p-6 sm:p-7">
        {/* Title header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="w-6 h-6 text-amber-400 shrink-0" />
              <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-white leading-none">
                REDLINE EVAC
              </h1>
            </div>
            <p className="mt-2 text-xs sm:text-sm text-slate-300">
              Contain the outbreak. Hold the crossings. Evacuate every survivor.
            </p>
          </div>
          {activeCheatCount > 0 && (
            <span className="px-2 py-1 rounded bg-amber-500/18 border border-amber-500/55 text-[11px] font-mono font-semibold tracking-wide text-amber-300 whitespace-nowrap">
              CHEATS ON ({activeCheatCount})
            </span>
          )}
        </div>

        {/* Mode Selector */}
        <div className="mt-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
            Operation Mode
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {(
              [
                {
                  id: 'campaign' as GameMode,
                  title: 'Campaign',
                  desc: 'Eliminate every outbreak cluster while maximizing civilian survival.',
                  activeCls: 'border-amber-400/80 bg-amber-950/30',
                },
                {
                  id: 'endless' as GameMode,
                  title: 'Endless Survival',
                  desc: 'Hold escalating multi-edge waves until evacuation collapses.',
                  activeCls: 'border-emerald-400/80 bg-emerald-950/30',
                },
              ] as const
            ).map((opt) => {
              const selected = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeMode(opt.id)}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    selected
                      ? `${opt.activeCls} shadow-sm`
                      : 'border-slate-800 bg-slate-900/65 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-white">{opt.title}</span>
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        selected
                          ? opt.id === 'endless'
                            ? 'bg-emerald-400'
                            : 'bg-amber-400'
                          : 'bg-slate-700'
                      }`}
                    />
                  </div>
                  <p className="mt-1 text-xs text-slate-400 leading-snug">{opt.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Map Biome Selector */}
        <div className="mt-5">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Map Biome
            </span>
            <button
              type="button"
              onClick={onRandomizeSeed}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-[11px] font-medium text-slate-200 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3 h-3 text-amber-400" />
              Randomize Map Seed
              <span className="font-mono text-slate-400 ml-0.5">#{seed}</span>
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {FEATURED_BIOMES.map((biome) => {
              const selected = preset === biome.id;
              return (
                <button
                  key={biome.id}
                  type="button"
                  onClick={() => onChangePreset(biome.id)}
                  className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                    selected
                      ? `${biome.accent} shadow-sm`
                      : 'border-slate-800 bg-slate-900/65 hover:border-slate-600'
                  }`}
                >
                  {biome.svg}
                  <div className="mt-2 text-xs font-semibold text-white truncate">
                    {biome.label}
                  </div>
                  <div className="text-[10px] text-slate-400 leading-tight mt-0.5">
                    {biome.tag}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Cheats / Sandbox Accordion */}
        <div className="mt-4 rounded-xl border border-slate-800 bg-slate-900/55 overflow-hidden">
          <button
            type="button"
            onClick={() => setCheatsExpanded((v) => !v)}
            className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-slate-800/60 transition-colors cursor-pointer"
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
            {cheatsExpanded ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </button>

          {cheatsExpanded && (
            <div className="px-3.5 pb-3 pt-1 border-t border-slate-800/80">
              <CheatToggles
                cheats={cheats}
                cheatsUsedThisRun={cheatsUsedThisRun}
                onToggleCheat={onToggleCheat}
                onResetCheats={onResetCheats}
                compact
              />
            </div>
          )}
        </div>

        {/* Primary CTA */}
        <button
          type="button"
          onClick={onDeploy}
          className="mt-5 w-full flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-slate-950 font-display text-lg font-bold tracking-wide transition-colors cursor-pointer shadow-lg shadow-amber-500/15"
        >
          <Play className="w-4 h-4 fill-current" />
          Deploy to City
        </button>
      </div>
    </div>
  );
}
