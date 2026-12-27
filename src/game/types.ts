export type GamePhase = 'PREP' | 'ACTIVE' | 'VICTORY' | 'DEFEAT';

export type GameMode = 'campaign' | 'endless';

export type MapPreset = 'river_city' | 'harbor' | 'beach' | 'archipelago' | 'dense_grid' | 'island_bridges';

export type ToolId =
  | 'sniper'
  | 'turret'
  | 'mortar'
  | 'paratroopers'
  | 'elite_paratroopers'
  | 'safe_zone'
  | 'gate'
  | 'airstrike'
  | 'helicopter'
  | 'ac130'
  | 'gunboat'
  | 'demolish_bridge'
  | 'napalm';

export type SpeedOption = 0 | 1 | 2 | 4;

export interface CheatSettings {
  infiniteMoney: boolean;
  noCooldown: boolean;
  infiniteUnitHealth: boolean;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const enum TerrainCell {
  Sidewalk = 0,
  Road = 1,
  Building = 2,
  Water = 3,
  Bridge = 4,
  Sand = 5,
  Pier = 6,
}

export interface TerrainGrid {
  cellSize: number;
  cols: number;
  rows: number;
  cells: Uint8Array;
  /** Per-cell burning timer > 0 when ignited by Napalm Wall */
  fireTimer: Float32Array;
}

export interface RoadPath {
  points: Vec2[];
  width: number;
  tier: 'highway' | 'arterial' | 'street' | 'alley';
}

export interface Roundabout {
  x: number;
  y: number;
  innerRadius: number;
  outerRadius: number;
}

export interface RoadSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  tier: 'arterial' | 'street';
}

export interface BridgeSegment {
  id: string;
  name: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  angle: number;
  length: number;
  cx: number;
  cy: number;
  polygon: Vec2[];
  status: 'intact' | 'detonating' | 'destroyed';
  detonateTimer: number;
}

export interface BuildingFootprint {
  /** World-space polygon (rectangle or L-shape rotated to district angle) */
  polygon: Vec2[];
  /** Axis-aligned bounding box for quick checks */
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  angle: number;
  kind: 'residential' | 'commercial' | 'industrial' | 'civic' | 'container';
  shade: number;
}

export interface PierSegment {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  polygon: Vec2[];
  /** Optional widened mooring deck at the seaward end */
  headPolygon?: Vec2[];
}

export interface SandZone {
  polygon: Vec2[];
}

export interface ParkZone {
  polygon: Vec2[];
  x: number;
  y: number;
  w: number;
  h: number;
  trees: Vec2[];
}

export interface WaterChannel {
  /** Smooth centerline polyline points */
  points: Vec2[];
  /** Half-width of water body at each point */
  widths: number[];
  /** Left bank then reversed right bank polygon */
  polygon: Vec2[];
}

export interface SpawnPoint {
  id: string;
  x: number;
  y: number;
  label: string;
  initialZombies: number;
}

export interface HighwayEntry {
  id: string;
  x: number;
  y: number;
  dirX: number;
  dirY: number;
  label: string;
}

export interface PopulationCluster {
  x: number;
  y: number;
  radius: number;
  weight: number;
}

export interface OutbreakVectorEvent {
  id: number;
  kind: 'highway' | 'sleeper' | 'refugee';
  x: number;
  y: number;
  dirX: number;
  dirY: number;
  label: string;
  countdown: number;
  maxCountdown: number;
  zombieCount: number;
  waveNumber?: number;
}

export interface NapalmRun {
  id: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  angle: number;
  progress: number;
  totalDist: number;
  speed: number;
  dropStartFrac: number;
  dropEndFrac: number;
  ignitedSteps: number;
  totalSteps: number;
}

export interface FirePatch {
  x: number;
  y: number;
  radius: number;
  life: number;
  maxLife: number;
}

/**
 * Modular city representation structured so an OpenStreetMap / GeoJSON loader
 * can replace the procedural generator without modifying the simulation engine.
 */
export interface CityMapData {
  width: number;
  height: number;
  seed: number;
  preset: MapPreset;
  name: string;
  water: WaterChannel[];
  sandZones: SandZone[];
  piers: PierSegment[];
  roadPaths: RoadPath[];
  roundabouts: Roundabout[];
  roads: RoadSegment[];
  bridges: BridgeSegment[];
  buildings: BuildingFootprint[];
  parks: ParkZone[];
  spawnPoints: SpawnPoint[];
  highwayEntries: HighwayEntry[];
  /** Strictly land-only border entry points for waves and refugees */
  entryPoints: HighwayEntry[];
  populationClusters: PopulationCluster[];
  terrain: TerrainGrid;
}

export const enum AgentKind {
  Civilian = 0,
  Zombie = 1,
  Soldier = 2,
}

export const enum AgentState {
  Alive = 1,
  Dead = 0,
}

export const enum ZombieVariant {
  Walker = 0,
  Sprinter = 1,
  Brute = 2,
}

export interface AgentPool {
  capacity: number;
  count: number;
  kind: Uint8Array;
  state: Uint8Array;
  variant: Uint8Array;
  x: Float32Array;
  y: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  hp: Float32Array;
  maxHp: Float32Array;
  /** >0 means civilian is bitten and counting down to turn */
  infectionTimer: Float32Array;
  /** 1 if civilian is sheltered inside an intact safe zone */
  sheltered: Uint8Array;
  /** Seconds spent sheltered inside an unbreached safe zone (Endless evacuation) */
  evacTimer: Float32Array;
  /** Attack / fire cooldown */
  cooldown: Float32Array;
  /** For paratrooper drop animation (0 = landed, >0 = descending) */
  dropTimer: Float32Array;
  /** Initial drop duration for smooth altitude & shadow interpolation */
  dropMaxTimer: Float32Array;
  /** 1 if Elite Paratrooper, 0 if Standard Paratrooper */
  isEliteSoldier: Uint8Array;
  /** Subtle per-agent wander seed */
  phase: Float32Array;
  /** Stuck detection timer (checks every 1.0s) */
  stuckTimer: Float32Array;
  lastCheckX: Float32Array;
  lastCheckY: Float32Array;
  /** Active unstuck recovery steering duration & tangent direction */
  unstuckTimer: Float32Array;
  unstuckDirX: Float32Array;
  unstuckDirY: Float32Array;
  /** 1 if civilian is currently boosted by a nearby Paratrooper rally aura */
  rallied: Uint8Array;
}

export type StructureKind = 'sniper' | 'turret' | 'mortar' | 'safe_zone' | 'gate';

export interface TacticalStructure {
  id: number;
  kind: StructureKind;
  x: number;
  y: number;
  angle: number;
  range: number;
  minRange: number;
  hp: number;
  maxHp: number;
  cooldown: number;
  maxCooldown: number;
  cost: number;
  kills: number;
  length: number;
  thickness: number;
  flashTimer: number;
  radius: number;
  underAttackTimer: number;
  bridgeId?: string;
  /** Number of uninfected sheltered civilians currently waiting in this Safe Zone */
  waitingCount?: number;
  /** Longest wait time (seconds) among civilians currently waiting here */
  maxWaitTimer?: number;
  /** True when Safe Zone perimeter touches or lies within 3 cells of WATER */
  isWaterfront?: boolean;
  /** Closest adjacent WATER docking coordinates for Rescue Boats */
  dockX?: number;
  dockY?: number;
  /** Front-edge contact point & timer for Road Gate impact ripple */
  frontHitX?: number;
  frontHitY?: number;
  frontHitTimer?: number;
}

export interface MortarShell {
  id: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  t: number;
  duration: number;
  radius: number;
  damage: number;
  isHeavy?: boolean;
}

export interface TracerLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
  life: number;
  maxLife: number;
}

export interface BlastRing {
  x: number;
  y: number;
  radius: number;
  life: number;
  maxLife: number;
  color: string;
  filled: boolean;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface AirstrikeRun {
  id: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  angle: number;
  progress: number;
  totalDist: number;
  speed: number;
  bombsDropped: number;
  totalBombs: number;
  dropStartFrac: number;
  dropEndFrac: number;
}

export interface DelayedBomb {
  x: number;
  y: number;
  timer: number;
  radius: number;
  damage: number;
}

export type AirUnitState = 'INBOUND' | 'LOITER' | 'OUTBOUND';

export interface HelicopterUnit {
  id: number;
  state: AirUnitState;
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  bank: number;
  /** Current patrol/target point */
  targetX: number;
  targetY: number;
  /** True when the player explicitly clicked to redirect this Gunship */
  manualWaypoint: boolean;
  /** Time remaining before automatically clearing manual waypoint on arrival */
  manualHoldTimer: number;
  /** Timer before next hunter-killer cluster scan */
  retargetTimer: number;
  orbitAngle: number;
  orbitRadius: number;
  rotorAngle: number;
  /** Active on-station loiter time accumulated */
  life: number;
  maxLife: number;
  /** Weapon firing range */
  range: number;
  fireCooldown: number;
  flashTimer: number;
  kills: number;
  exitX: number;
  exitY: number;
}

export interface Ac130Unit {
  id: number;
  state: AirUnitState;
  x: number;
  y: number;
  heading: number;
  bank: number;
  orbitParam: number;
  propAngle: number;
  life: number;
  maxLife: number;
  autocannonCooldown: number;
  howitzerCooldown: number;
  muzzleFlashTimer: number;
  howitzerFlashTimer: number;
  kills: number;
  exitX: number;
  exitY: number;
  entryX: number;
  entryY: number;
}

export type MedevacState = 'INBOUND' | 'BOARDING' | 'OUTBOUND';

export interface MedevacUnit {
  id: number;
  safeZoneId: number;
  state: MedevacState;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  exitX: number;
  exitY: number;
  heading: number;
  bank: number;
  rotorAngle: number;
  /** 0 = full cruise altitude, 1 = low hover over Safe Zone */
  descent: number;
  boardTimer: number;
  boardDuration: number;
  boardedCount: number;
  maxCapacity: number;
  /** Indices of civilians currently assigned to walk into this chopper */
  boardingIndices: number[];
  /** Visual-only flyby flag (used in Campaign mode so survivor math stays intact) */
  visualOnly: boolean;
}

export type WaterUnitState = 'INBOUND' | 'BOARDING' | 'LOITER' | 'OUTBOUND';

export interface RescueBoatUnit {
  id: number;
  safeZoneId: number;
  state: 'INBOUND' | 'BOARDING' | 'OUTBOUND';
  x: number;
  y: number;
  heading: number;
  dockX: number;
  dockY: number;
  path: Vec2[];
  pathIndex: number;
  returnPath: Vec2[];
  boardTimer: number;
  boardDuration: number;
  boardedCount: number;
  maxCapacity: number;
  boardingIndices: number[];
  visualOnly: boolean;
  wakeTimer: number;
}

export interface ParatrooperSquad {
  id: number;
  tier: 'standard' | 'elite';
  anchorX: number;
  anchorY: number;
  heading: number;
  targetX: number;
  targetY: number;
  path: Vec2[];
  pathIndex: number;
  retargetTimer: number;
  mode: 'ESCORT' | 'RALLY' | 'DEFEND';
  memberIndices: number[];
  /** Tight formation offsets around (anchorX, anchorY), dynamically clamped to walkable cells */
  offsets: Vec2[];
  /** Cluster claim locking to prevent multi-squad jitter */
  claimedClusterKey: string | null;
  claimLockTimer: number;
  /** Anchor stuck detection & recovery */
  stuckTimer: number;
  lastCheckX: number;
  lastCheckY: number;
  /** Tier stats */
  rallyRadius: number;
  rallySpeedMult: number;
  moveSpeed: number;
  damage: number;
}

export interface TransportAircraft {
  id: number;
  kind: 'transport_heli' | 'cargo_plane';
  state: 'INBOUND' | 'DROPPING' | 'OUTBOUND';
  x: number;
  y: number;
  dropX: number;
  dropY: number;
  exitX: number;
  exitY: number;
  heading: number;
  bank: number;
  rotorAngle: number;
  hoverTimer: number;
  hoverDuration: number;
  dropped: boolean;
  speed: number;
  /** For fast-rope visual lines linked to active dropping soldiers */
  ropeIndices: number[];
}

export interface GunboatUnit {
  id: number;
  state: 'INBOUND' | 'LOITER' | 'OUTBOUND';
  x: number;
  y: number;
  heading: number;
  turretAngle: number;
  targetX: number;
  targetY: number;
  patrolA: Vec2;
  patrolB: Vec2;
  patrolToB: boolean;
  /** True when player manually clicked water to redirect this Gunboat */
  manualWaypoint: boolean;
  /** Seconds remaining before resuming autonomous water hunting */
  manualHoldTimer: number;
  /** Seconds until next autonomous water cluster scan */
  retargetTimer: number;
  /** Small local patrol circle phase when holding a vantage point */
  orbitAngle: number;
  path: Vec2[];
  pathIndex: number;
  inboundPath: Vec2[];
  life: number;
  maxLife: number;
  range: number;
  fireCooldown: number;
  flashTimer: number;
  kills: number;
  wakeTimer: number;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
  targetZoom: number;
}

export interface FloatingCallout {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  emphasis?: boolean;
}

export interface HudSnapshot {
  mode: GameMode;
  phase: GamePhase;
  speed: SpeedOption;
  preset: MapPreset;
  seed: number;
  mapName: string;
  initialCivilians: number;
  civiliansAlive: number;
  civiliansSheltered: number;
  civiliansInfected: number;
  zombiesAlive: number;
  soldiersAlive: number;
  zombiesEliminated: number;
  collateralCasualties: number;
  budget: number;
  elapsedSeconds: number;
  survivorPercent: number;
  rank: 'Ruby' | 'Gold' | 'Silver' | 'Bronze' | 'Failed';
  wave: number;
  wavesCleared: number;
  rescuedCount: number;
  evacFundingEarned: number;
  endlessLost: number;
  endlessCollapseLimit: number;
  queuedZombies: number;
  cooldowns: Record<ToolId, number>;
  cooldownMax: Record<ToolId, number>;
  intactBridges: number;
  activeVectors: Array<{
    id: number;
    kind: 'highway' | 'sleeper' | 'refugee';
    label: string;
    countdown: number;
  }>;
  selectedStructure: {
    id: number;
    kind: StructureKind;
    hp: number;
    maxHp: number;
    kills: number;
    refund: number;
    repairCost: number;
    range: number;
    minRange: number;
    radius: number;
  } | null;
  selectedGunship: {
    id: number;
    timeLeft: number;
    kills: number;
    manualWaypoint: boolean;
  } | null;
  activeGunshipCount: number;
  selectedGunboat: {
    id: number;
    timeLeft: number;
    kills: number;
    manualWaypoint: boolean;
  } | null;
  activeGunboatCount: number;
  cheats: CheatSettings;
  cheatsUsedThisRun: boolean;
  muted: boolean;
}
