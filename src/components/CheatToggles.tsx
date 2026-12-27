import type { CheatSettings } from '../game/types';

interface CheatTogglesProps {
  cheats: CheatSettings;
  cheatsUsedThisRun: boolean;
  onToggleCheat: (key: keyof CheatSettings) => void;
  onResetCheats: () => void;
  compact?: boolean;
}

const CHEAT_ITEMS: Array<{
  key: keyof CheatSettings;
  label: string;
  desc: string;
}> = [
  {
    key: 'infiniteMoney',
    label: 'Infinite Money',
    desc: 'Free placements, repairs, demos & support. Shows ∞ budget.',
  },
  {
    key: 'noCooldown',
    label: 'No Cooldown',
    desc: '0s recharge on Paratroopers & support. Capped at 6 AC-130, 8 Gunships & 8 Boats.',
  },
  {
    key: 'infiniteUnitHealth',
    label: 'Infinite Health — Player Units & Gates Only',
    desc: 'Turrets, Mortars, Snipers, Paras & Gates only. Civilians & zombies stay vulnerable.',
  },
];

export function CheatToggles({
  cheats,
  cheatsUsedThisRun,
  onToggleCheat,
  onResetCheats,
  compact = false,
}: CheatTogglesProps) {
  const anyOn = cheats.infiniteMoney || cheats.noCooldown || cheats.infiniteUnitHealth;

  return (
    <div className="space-y-2">
      {CHEAT_ITEMS.map((item) => {
        const enabled = cheats[item.key];
        return (
          <button
            key={item.key}
            type="button"
            onClick={() => onToggleCheat(item.key)}
            className={`w-full flex items-start justify-between gap-3 ${
              compact ? 'p-2' : 'p-2.5'
            } rounded-lg border text-left transition-colors cursor-pointer ${
              enabled
                ? 'bg-amber-950/35 border-amber-500/60'
                : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div className="min-w-0">
              <div
                className={`text-xs font-semibold leading-snug ${
                  enabled ? 'text-amber-200' : 'text-slate-100'
                }`}
              >
                {item.label}
              </div>
              <div className="text-[11px] text-slate-400 leading-snug mt-0.5">
                {item.desc}
              </div>
            </div>
            <span
              className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                enabled
                  ? 'bg-amber-500 border-amber-400'
                  : 'bg-slate-800 border-slate-600'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                  enabled ? 'translate-x-4' : 'translate-x-0.5'
                }`}
              />
            </span>
          </button>
        );
      })}

      <div className="pt-2 flex items-center justify-between gap-2 border-t border-slate-800/90">
        <span className="text-[11px] text-slate-400">
          {cheatsUsedThisRun || anyOn ? 'Flagged as CHEATS ON on summary' : 'Standard run'}
        </span>
        <button
          type="button"
          onClick={onResetCheats}
          disabled={!anyOn}
          className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-medium text-slate-200 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
        >
          Reset All Cheats
        </button>
      </div>
    </div>
  );
}
