import type { MapPreset, ToolId } from './types';

export const WORLD_WIDTH = 1620;
export const WORLD_HEIGHT = 1020;
export const TERRAIN_CELL_SIZE = 6;
export const NAV_CELL_SIZE = 20;
export const HASH_CELL_SIZE = 44;

export const INITIAL_BUDGET = 1350;
export const PASSIVE_INCOME_PER_SEC = 11;
export const ZOMBIE_BOUNTY = 5;
export const INFECTION_DURATION = 2.6;
export const TARGET_CIVILIAN_COUNT = 620;
export const ROAD_SPEED_BONUS = 1.26;
export const SAND_SPEED_MULT = 0.65;
export const SECONDARY_WARNING_SECONDS = 15;
export const NAPALM_DURATION = 12;

export const ENDLESS_EVAC_TIME = 10.0;
export const ENDLESS_EVAC_REWARD = 5;
export const ENDLESS_COLLAPSE_LIMIT = 120;
export const ENDLESS_ACTIVE_CAP = 1000;

export const MEDEVAC_DISPATCH_COUNT = 8;
export const MEDEVAC_WAIT_SECONDS = 10.0;
export const MEDEVAC_BOARD_DURATION = 2.5;
export const MEDEVAC_MAX_CAPACITY = 20;

export const RESCUE_BOAT_MAX_CAPACITY = 35;
export const RESCUE_BOAT_BOARD_DURATION = 3.0;

export const EVAC_PAYOUT_PER_CIVILIAN = 12;
export const MEDEVAC_FULL_BONUS = 50;
export const RESCUE_BOAT_FULL_BONUS = 85;
export const GUNBOAT_LOITER_SECONDS = 45;
export const GUNBOAT_RANGE = 225;

export const GATE_MAX_ATTACKERS = 5;
export const GATE_WALKER_DPS = 4.0;
export const GATE_BRUTE_MULT = 5.5;

export const PARA_SEARCH_RADIUS = 195;
export const PARA_RALLY_RADIUS = 95;
export const PARA_RALLY_SPEED_MULT = 1.18;
export const PARA_STANDARD_COUNT = 4;
export const PARA_STANDARD_HP = 95;
export const PARA_STANDARD_SPEED = 56;
export const PARA_STANDARD_DMG = 36;

export const ELITE_PARA_COUNT = 8;
export const ELITE_PARA_HP = 135;
export const ELITE_PARA_SPEED = PARA_STANDARD_SPEED * 1.25;
export const ELITE_PARA_DMG = Math.round(PARA_STANDARD_DMG * 1.6);
export const ELITE_PARA_RALLY_RADIUS = 128;
export const ELITE_PARA_RALLY_SPEED_MULT = 1.2;

export const MAX_ACTIVE_PARA_SQUADS = 10;

export const GUNSHIP_LOITER_SECONDS = 24;
export const GUNSHIP_RANGE = 235;
export const AC130_ORBIT_SECONDS = 20;
export const AC130_AUTOCANNON_RANGE = 430;
export const AC130_HOWITZER_INTERVAL = 2.2;

export const MAX_ACTIVE_AC130 = 6;
export const MAX_ACTIVE_GUNSHIPS = 8;
export const MAX_ACTIVE_GUNBOATS = 8;
export const MAX_ACTIVE_AIRSTRIKES = 8;
export const MAX_ACTIVE_NAPALM_RUNS = 8;
export const MAX_ACTIVE_PARTICLES = 360;
export const MAX_ACTIVE_BLASTS = 140;
export const MAX_ACTIVE_TRACERS = 180;

export const CIVILIAN_FLEE_SPEED = 48;
export const ZOMBIE_WALKER_SPEED = CIVILIAN_FLEE_SPEED * 1.25; // 60 (1.25x civilian)
export const ZOMBIE_SPRINTER_SPEED = CIVILIAN_FLEE_SPEED * 1.7; // ~81.6 (fast shell dodger)
export const ZOMBIE_BRUTE_SPEED = CIVILIAN_FLEE_SPEED * 0.85; // ~40.8 (tanky siege unit)

export const ZOMBIE_WALKER_HP = 75;
export const ZOMBIE_SPRINTER_HP = 38;
export const ZOMBIE_BRUTE_HP = ZOMBIE_WALKER_HP * 8; // 600 HP

export const MORTAR_MIN_RANGE = 115;
export const MORTAR_SHELL_DURATION = 1.15;

export const UNIT_MAX_HP = {
  sniper: 80,
  turret: 120,
  mortar: 90,
  safe_zone: 260,
  gate: 280,
} as const;

export const ENDLESS_WAVE_BASE = 24;
export const ENDLESS_WAVE_GROWTH = 1.32;

export function getZombieBounty(mode: 'campaign' | 'endless', wave: number): number {
  if (mode === 'campaign') return ZOMBIE_BOUNTY;
  if (wave <= 1) return 5;
  if (wave === 2) return 4;
  if (wave === 3) return 3;
  if (wave === 4) return 2;
  if (wave === 5) return 2;
  if (wave <= 7) return 1;
  return 0;
}

export interface ToolDefinition {
  id: ToolId;
  name: string;
  shortName: string;
  hotkey: string;
  cost: number;
  cooldown: number;
  range: number;
  radius: number;
  category: 'ground' | 'defense' | 'air';
  description: string;
  accent: string;
  isAirSupport?: boolean;
  requiresDrag?: boolean;
}

export const TOOL_DEFS: Record<ToolId, ToolDefinition> = {
  sniper: {
    id: 'sniper',
    name: 'Sniper Squad',
    shortName: 'Sniper',
    hotkey: '1',
    cost: 160,
    cooldown: 0,
    range: 285,
    radius: 12,
    category: 'ground',
    description: 'Long range, instant-kill shots. Blocked by buildings.',
    accent: '#f59e0b',
  },
  turret: {
    id: 'turret',
    name: 'Auto-Turret',
    shortName: 'Turret',
    hotkey: '2',
    cost: 130,
    cooldown: 0,
    range: 170,
    radius: 12,
    category: 'ground',
    description: 'Rapid fire choke-point suppression for bridges.',
    accent: '#fbbf24',
  },
  mortar: {
    id: 'mortar',
    name: 'Mortar Squad',
    shortName: 'Mortar',
    hotkey: '3',
    cost: 240,
    cooldown: 0,
    range: 365,
    radius: 56,
    category: 'ground',
    description: 'AoE over buildings. Has min-range dead zone; friendly fire risk.',
    accent: '#fb923c',
  },
  paratroopers: {
    id: 'paratroopers',
    name: 'Standard Paras',
    shortName: 'Paras',
    hotkey: '4',
    cost: 180,
    cooldown: 10,
    range: 118,
    radius: 36,
    category: 'ground',
    description: 'Chopper fast-ropes 4 green troopers (+18% rally aura).',
    accent: '#22c55e',
  },
  elite_paratroopers: {
    id: 'elite_paratroopers',
    name: 'Elite Paras',
    shortName: 'Elite Paras',
    hotkey: 'R',
    cost: 380,
    cooldown: 45,
    range: 140,
    radius: 44,
    category: 'ground',
    description: 'C-130 drops 8 fast, heavy troopers (+20% wider rally aura).',
    accent: '#10b981',
  },
  safe_zone: {
    id: 'safe_zone',
    name: 'Safe Zone',
    shortName: 'Safe Zone',
    hotkey: '5',
    cost: 140,
    cooldown: 0,
    range: 82,
    radius: 82,
    category: 'defense',
    description: 'Attracts & shelters civilians behind a perimeter.',
    accent: '#10b981',
  },
  gate: {
    id: 'gate',
    name: 'Road Gate',
    shortName: 'Gate',
    hotkey: '6',
    cost: 75,
    cooldown: 0,
    range: 0,
    radius: 34,
    category: 'defense',
    description: 'Snaps to roads/bridges to physically block zombies.',
    accent: '#38bdf8',
  },
  demolish_bridge: {
    id: 'demolish_bridge',
    name: 'Demolish Bridge',
    shortName: 'Demo Bridge',
    hotkey: '7',
    cost: 340,
    cooldown: 0,
    range: 0,
    radius: 46,
    category: 'defense',
    description: '2s charge permanently severs bridge into water.',
    accent: '#f97316',
  },
  airstrike: {
    id: 'airstrike',
    name: 'Airstrike Bomber',
    shortName: 'Airstrike',
    hotkey: '8',
    cost: 220,
    cooldown: 22,
    range: 240,
    radius: 64,
    category: 'air',
    description: 'Drag a strike line. Wipes zombies & civilians inside.',
    accent: '#f43f5e',
    isAirSupport: true,
    requiresDrag: true,
  },
  napalm: {
    id: 'napalm',
    name: 'Napalm Wall',
    shortName: 'Napalm',
    hotkey: '9',
    cost: 190,
    cooldown: 24,
    range: 280,
    radius: 26,
    category: 'air',
    description: 'Drag a 12s burning fire line across streets or parks.',
    accent: '#fb923c',
    isAirSupport: true,
    requiresDrag: true,
  },
  helicopter: {
    id: 'helicopter',
    name: 'Attack Gunship',
    shortName: 'Gunship',
    hotkey: '0',
    cost: 260,
    cooldown: 28,
    range: GUNSHIP_RANGE,
    radius: GUNSHIP_RANGE,
    category: 'air',
    description: 'Patrols 24s hunting zombie clusters. Click map to redirect.',
    accent: '#eab308',
    isAirSupport: true,
  },
  ac130: {
    id: 'ac130',
    name: 'AC-130 Gunship',
    shortName: 'AC-130',
    hotkey: 'Q',
    cost: 450,
    cooldown: 65,
    range: AC130_AUTOCANNON_RANGE,
    radius: 78,
    category: 'air',
    description: 'Orbits map 20s: 25mm autocannon + 105mm howitzer (collateral risk).',
    accent: '#38bdf8',
    isAirSupport: true,
  },
  gunboat: {
    id: 'gunboat',
    name: 'Patrol Gunboat',
    shortName: 'Gunboat',
    hotkey: 'E',
    cost: 280,
    cooldown: 40,
    range: GUNBOAT_RANGE,
    radius: GUNBOAT_RANGE,
    category: 'air',
    description: 'Free-roaming hunter boat (45s). Click reachable water to redirect.',
    accent: '#22d3ee',
    isAirSupport: true,
  },
};

export const TOOL_ORDER: ToolId[] = [
  'sniper',
  'turret',
  'mortar',
  'paratroopers',
  'elite_paratroopers',
  'safe_zone',
  'gate',
  'demolish_bridge',
  'airstrike',
  'napalm',
  'helicopter',
  'ac130',
  'gunboat',
];

export const MAP_PRESETS: Array<{ id: MapPreset; label: string }> = [
  { id: 'river_city', label: 'River City' },
  { id: 'harbor', label: 'Harbor Docks' },
  { id: 'beach', label: 'Coastal Beach' },
  { id: 'archipelago', label: 'Archipelago' },
  { id: 'dense_grid', label: 'Old Quarter' },
  { id: 'island_bridges', label: 'Island Bridges' },
];

export function computeRank(percent: number): 'Ruby' | 'Gold' | 'Silver' | 'Bronze' | 'Failed' {
  if (percent >= 95) return 'Ruby';
  if (percent >= 85) return 'Gold';
  if (percent >= 65) return 'Silver';
  if (percent >= 40) return 'Bronze';
  return 'Failed';
}
