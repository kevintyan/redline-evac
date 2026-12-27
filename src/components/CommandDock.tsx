import { useState } from 'react';
import {
  Anchor,
  Bomb,
  Construction,
  Crosshair,
  Fan,
  Flame,
  Hammer,
  Plane,
  Radar,
  Shield,
  ShieldPlus,
  Target,
  Trash2,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { TOOL_DEFS, TOOL_ORDER } from '../game/config';
import type { HudSnapshot, ToolId } from '../game/types';

interface CommandDockProps {
  hud: HudSnapshot;
  activeTool: ToolId | null;
  onSelectTool: (tool: ToolId | null) => void;
  onRepairSelected: () => void;
  onSellSelected: () => void;
  onClearSelection: () => void;
}

const TOOL_ICONS: Record<ToolId, typeof Crosshair> = {
  sniper: Crosshair,
  turret: Target,
  mortar: Bomb,
  paratroopers: Users,
  elite_paratroopers: ShieldPlus,
  safe_zone: Shield,
  gate: Construction,
  demolish_bridge: Hammer,
  airstrike: Plane,
  napalm: Flame,
  helicopter: Fan,
  ac130: Radar,
  gunboat: Anchor,
};

const STRUCT_NAMES: Record<string, string> = {
  sniper: 'Sniper Squad',
  turret: 'Auto-Turret',
  mortar: 'Mortar Squad',
  safe_zone: 'Safe Zone',
  gate: 'Road Gate',
};

export function CommandDock({
  hud,
  activeTool,
  onSelectTool,
  onRepairSelected,
  onSellSelected,
  onClearSelection,
}: CommandDockProps) {
  const [hoveredTool, setHoveredTool] = useState<ToolId | null>(null);

  const isPrep = hud.phase === 'PREP';
  const activeDef = activeTool ? TOOL_DEFS[activeTool] : null;
  const hoveredDef = hoveredTool && hoveredTool !== activeTool ? TOOL_DEFS[hoveredTool] : null;
  const sel = hud.selectedStructure;
  const gunship = hud.selectedGunship;
  const gunboat = hud.selectedGunboat;

  return (
    <div className="pointer-events-none flex flex-col items-center gap-2 px-2 pb-2.5">
      {/* Upward hover tooltip rendered above the dock bar so it never clips or overlaps siblings */}
      {hoveredDef && (
        <div className="pointer-events-none flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-[#0b1320]/94 backdrop-blur-md border border-slate-600/80 text-xs shadow-xl max-w-[92vw]">
          <span className="font-semibold whitespace-nowrap" style={{ color: hoveredDef.accent }}>
            {hoveredDef.name}
          </span>
          <span className="font-mono text-slate-300 whitespace-nowrap">
            {hud.cheats.infiniteMoney ? 'Free' : `$${hoveredDef.cost}`}
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="text-slate-300 truncate">{hoveredDef.description}</span>
          <span className="text-slate-500 font-mono text-[10px] shrink-0">[{hoveredDef.hotkey}]</span>
        </div>
      )}

      {/* Selected active Attack Gunship bar */}
      {gunship && !activeTool && !sel && (
        <div className="pointer-events-auto flex items-center gap-3 px-3.5 py-1.5 rounded-lg bg-[#0b1320]/88 backdrop-blur-md border border-amber-500/70 text-xs shadow-lg">
          <span className="font-semibold text-amber-300 whitespace-nowrap">Attack Gunship</span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span className="font-mono text-slate-200 tabular-nums whitespace-nowrap">
            {gunship.timeLeft}s fuel
          </span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span className="font-mono text-amber-200 tabular-nums whitespace-nowrap">
            {gunship.kills} kills
          </span>
          <span className="text-slate-500 hidden sm:inline" aria-hidden="true">·</span>
          <span className="text-slate-300 hidden sm:inline whitespace-nowrap">
            {gunship.manualWaypoint
              ? 'Holding waypoint — click map to redirect'
              : 'Patrolling clusters — click map to redirect'}
          </span>
          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Close gunship panel"
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Selected active Patrol Gunboat bar */}
      {gunboat && !activeTool && !sel && !gunship && (
        <div className="pointer-events-auto flex items-center gap-3 px-3.5 py-1.5 rounded-lg bg-[#0b1320]/88 backdrop-blur-md border border-cyan-500/70 text-xs shadow-lg">
          <span className="font-semibold text-cyan-300 whitespace-nowrap">Patrol Gunboat</span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span className="font-mono text-slate-200 tabular-nums whitespace-nowrap">
            {gunboat.timeLeft}s fuel
          </span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span className="font-mono text-cyan-200 tabular-nums whitespace-nowrap">
            {gunboat.kills} kills
          </span>
          <span className="text-slate-500 hidden sm:inline" aria-hidden="true">·</span>
          <span className="text-slate-300 hidden sm:inline whitespace-nowrap">
            {gunboat.manualWaypoint
              ? 'Holding waypoint — click water to redirect'
              : 'Hunting shoreline clusters — click water to redirect'}
          </span>
          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Close gunboat panel"
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Selected structure bar */}
      {sel && !activeTool && (
        <div className="pointer-events-auto flex items-center gap-4 px-3.5 py-2 rounded-lg bg-[#0b1320]/88 backdrop-blur-md border border-slate-700/80 text-xs shadow-lg">
          <span className="font-semibold text-slate-100 whitespace-nowrap">
            {STRUCT_NAMES[sel.kind]}
          </span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span className="font-mono text-slate-300 tabular-nums whitespace-nowrap">
            Integrity {sel.hp}/{sel.maxHp}
          </span>
          {sel.kills > 0 && (
            <>
              <span className="text-slate-500" aria-hidden="true">·</span>
              <span className="font-mono text-amber-300 tabular-nums whitespace-nowrap">
                {sel.kills} kills
              </span>
            </>
          )}
          {sel.repairCost > 0 && (
            <button
              type="button"
              onClick={onRepairSelected}
              disabled={!hud.cheats.infiniteMoney && hud.budget < sel.repairCost}
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-950/85 hover:bg-emerald-900 border border-emerald-600/70 text-emerald-200 font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Wrench className="w-3 h-3" />
              {hud.cheats.infiniteMoney ? 'Repair (Free)' : `Repair -$${sel.repairCost}`}
            </button>
          )}
          <button
            type="button"
            onClick={onSellSelected}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-rose-950/80 hover:bg-rose-900 border border-rose-700/70 text-rose-200 font-medium transition-colors whitespace-nowrap cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            Sell +${sel.refund}
          </button>
          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Close unit panel"
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Active tool hint strip */}
      {activeDef && !hoveredDef && (
        <div className="pointer-events-auto flex items-center gap-3 px-3.5 py-1.5 rounded-lg bg-[#0b1320]/88 backdrop-blur-md border border-slate-700/80 text-xs text-slate-200 shadow-lg">
          <span className="font-semibold text-white whitespace-nowrap">{activeDef.name}</span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span className="text-slate-300">{activeDef.description}</span>
          <span className="text-slate-500 hidden sm:inline" aria-hidden="true">·</span>
          <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
            Right-click or Esc to cancel
          </span>
        </div>
      )}

      {/* Main translucent glass Command Dock */}
      <nav
        aria-label="Tactical units and support"
        className="pointer-events-auto flex items-stretch gap-0.5 sm:gap-1 p-1.5 rounded-xl bg-[#0b1320]/84 backdrop-blur-md border border-slate-700/75 shadow-2xl max-w-full overflow-x-auto"
      >
        {TOOL_ORDER.map((toolId, index) => {
          const def = TOOL_DEFS[toolId];
          const Icon = TOOL_ICONS[toolId];
          const selected = activeTool === toolId;
          const cd = hud.cooldowns[toolId];
          const cdMax = hud.cooldownMax[toolId];
          const cdRatio = cdMax > 0 ? Math.min(1, cd / cdMax) : 0;
          const lockedInPrep =
            isPrep && (def.isAirSupport || toolId === 'paratroopers' || toolId === 'elite_paratroopers');
          const noBridgesLeft = toolId === 'demolish_bridge' && hud.intactBridges === 0;
          const cantAfford = !hud.cheats.infiniteMoney && hud.budget < def.cost;
          const disabled =
            lockedInPrep || noBridgesLeft || cd > 0 || hud.phase === 'VICTORY' || hud.phase === 'DEFEAT';

          return (
            <div key={toolId} className="flex items-stretch shrink-0">
              {(index === 5 || index === 8) && (
                <div className="w-px bg-slate-700/70 my-1.5 mx-0.5 shrink-0" aria-hidden="true" />
              )}
              <button
                type="button"
                onClick={() => onSelectTool(selected ? null : toolId)}
                onMouseEnter={() => setHoveredTool(toolId)}
                onMouseLeave={() => setHoveredTool((cur) => (cur === toolId ? null : cur))}
                onFocus={() => setHoveredTool(toolId)}
                onBlur={() => setHoveredTool((cur) => (cur === toolId ? null : cur))}
                disabled={disabled && !selected}
                aria-label={`${def.name} (${hud.cheats.infiniteMoney ? 'Free' : `$${def.cost}`})`}
                className={`relative overflow-hidden flex flex-col justify-between w-[54px] sm:w-[60px] lg:w-[65px] xl:w-[69px] px-1.5 py-1.5 rounded-lg border text-left transition-all cursor-pointer disabled:cursor-not-allowed ${
                  selected
                    ? 'bg-slate-800/95 border-amber-400 text-white shadow-[0_0_0_1px_rgba(251,191,36,0.45)]'
                    : disabled
                      ? 'bg-slate-900/45 border-slate-800/70 text-slate-500'
                      : cantAfford
                        ? 'bg-slate-900/75 border-slate-800 text-slate-400 hover:border-slate-600'
                        : 'bg-slate-900/80 border-slate-700/75 text-slate-200 hover:bg-slate-800/90 hover:border-slate-500'
                }`}
              >
                {cd > 0 && (
                  <div
                    className="absolute inset-x-0 bottom-0 bg-slate-950/75 pointer-events-none"
                    style={{ height: `${cdRatio * 100}%` }}
                  />
                )}

                <div className="relative flex items-center justify-between gap-1">
                  <Icon
                    className="w-4 h-4 shrink-0"
                    style={{ color: disabled ? '#64748b' : def.accent }}
                  />
                  <span className="font-mono text-[10px] text-slate-400">{def.hotkey}</span>
                </div>

                <div className="relative mt-1.5">
                  <div className="text-[10px] font-semibold leading-tight truncate">
                    {def.shortName}
                  </div>
                  <div
                    className={`font-mono text-[10px] tabular-nums mt-0.5 ${
                      cd > 0
                        ? 'text-amber-300'
                        : lockedInPrep || noBridgesLeft
                          ? 'text-slate-500'
                          : cantAfford
                            ? 'text-rose-400/90'
                            : 'text-slate-300'
                    }`}
                  >
                    {cd > 0
                      ? `${Math.ceil(cd)}s`
                      : noBridgesLeft
                        ? 'None left'
                        : lockedInPrep
                          ? 'Active only'
                          : hud.cheats.infiniteMoney
                            ? 'Free'
                            : `$${def.cost}`}
                  </div>
                </div>
              </button>
            </div>
          );
        })}
      </nav>
    </div>
  );
}
