import { SoundEngine } from './audio';
import {
  AC130_AUTOCANNON_RANGE,
  AC130_HOWITZER_INTERVAL,
  AC130_ORBIT_SECONDS,
  CIVILIAN_FLEE_SPEED,
  ENDLESS_ACTIVE_CAP,
  ENDLESS_COLLAPSE_LIMIT,
  ENDLESS_WAVE_BASE,
  ENDLESS_WAVE_GROWTH,
  EVAC_PAYOUT_PER_CIVILIAN,
  GATE_BRUTE_MULT,
  GATE_MAX_ATTACKERS,
  GATE_WALKER_DPS,
  GUNBOAT_LOITER_SECONDS,
  GUNBOAT_RANGE,
  GUNSHIP_LOITER_SECONDS,
  GUNSHIP_RANGE,
  HASH_CELL_SIZE,
  INITIAL_BUDGET,
  INFECTION_DURATION,
  MAX_ACTIVE_AC130,
  MAX_ACTIVE_AIRSTRIKES,
  MAX_ACTIVE_BLASTS,
  MAX_ACTIVE_GUNBOATS,
  MAX_ACTIVE_GUNSHIPS,
  MAX_ACTIVE_NAPALM_RUNS,
  MAX_ACTIVE_PARTICLES,
  MAX_ACTIVE_TRACERS,
  MEDEVAC_BOARD_DURATION,
  MEDEVAC_DISPATCH_COUNT,
  MEDEVAC_FULL_BONUS,
  MEDEVAC_MAX_CAPACITY,
  MEDEVAC_WAIT_SECONDS,
  MORTAR_MIN_RANGE,
  MORTAR_SHELL_DURATION,
  NAPALM_DURATION,
  ELITE_PARA_COUNT,
  ELITE_PARA_DMG,
  ELITE_PARA_HP,
  ELITE_PARA_RALLY_RADIUS,
  ELITE_PARA_RALLY_SPEED_MULT,
  ELITE_PARA_SPEED,
  MAX_ACTIVE_PARA_SQUADS,
  PARA_RALLY_RADIUS,
  PARA_RALLY_SPEED_MULT,
  PARA_STANDARD_COUNT,
  PARA_STANDARD_DMG,
  PARA_STANDARD_HP,
  PARA_STANDARD_SPEED,
  PASSIVE_INCOME_PER_SEC,
  RESCUE_BOAT_BOARD_DURATION,
  RESCUE_BOAT_FULL_BONUS,
  RESCUE_BOAT_MAX_CAPACITY,
  ROAD_SPEED_BONUS,
  SAND_SPEED_MULT,
  SECONDARY_WARNING_SECONDS,
  TARGET_CIVILIAN_COUNT,
  TOOL_DEFS,
  TOOL_ORDER,
  UNIT_MAX_HP,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  ZOMBIE_BRUTE_HP,
  ZOMBIE_BRUTE_SPEED,
  ZOMBIE_SPRINTER_HP,
  ZOMBIE_SPRINTER_SPEED,
  ZOMBIE_WALKER_HP,
  ZOMBIE_WALKER_SPEED,
  computeRank,
  getZombieBounty,
} from './config';
import {
  buildNavGrid,
  computeBfsField,
  demolishBridgeOnGrids,
  distancePointToSegment,
  findBestGunboatTarget,
  findBridgeAtPoint,
  findGunboatPatrolPoints,
  findLandPathBetween,
  findNearestRoadSnap,
  findNearestWalkableRoadPoint,
  findWaterPathBetween,
  findWaterRouteFromEdge,
  findWaterfrontAccess,
  generateCityMap,
  hasClearWalkableLine,
  hasLineOfSight,
  igniteFireLine,
  isBoatPassablePoint,
  isPointInPolygon,
  isPointRoadOrPark,
  isPointWalkable,
  isPointWalkableWithRadius,
  sampleFlowGradient,
  sampleTerrainCell,
  wouldIsolateSafeZone,
  type NavGrid,
} from './mapGenerator';
import { SeededRNG } from './rng';
import { SpatialHashGrid } from './spatialHash';
import {
  AgentKind,
  AgentState,
  TerrainCell,
  ZombieVariant,
  type Ac130Unit,
  type AgentPool,
  type AirstrikeRun,
  type BlastRing,
  type BridgeSegment,
  type CheatSettings,
  type CityMapData,
  type DelayedBomb,
  type FirePatch,
  type FloatingCallout,
  type GameMode,
  type GamePhase,
  type GunboatUnit,
  type HelicopterUnit,
  type HudSnapshot,
  type MapPreset,
  type MedevacUnit,
  type MortarShell,
  type NapalmRun,
  type OutbreakVectorEvent,
  type ParatrooperSquad,
  type Particle,
  type RescueBoatUnit,
  type SpeedOption,
  type StructureKind,
  type TacticalStructure,
  type ToolId,
  type TracerLine,
  type TransportAircraft,
} from './types';

const MAX_AGENTS = 2200;

interface QueuedWaveGroup {
  x: number;
  y: number;
  radius: number;
  walkers: number;
  sprinters: number;
  brutes: number;
  hpScale: number;
}

export class OutbreakEngine {
  map: CityMapData;
  nav: NavGrid;
  spatial: SpatialHashGrid;
  sound = new SoundEngine();

  mode: GameMode = 'campaign';
  phase: GamePhase = 'PREP';
  speed: SpeedOption = 1;
  elapsedSeconds = 0;
  visualTime = 0;

  budget = INITIAL_BUDGET;
  initialCivilians = 0;
  civiliansAlive = 0;
  civiliansSheltered = 0;
  civiliansInfected = 0;
  zombiesAlive = 0;
  soldiersAlive = 0;
  zombiesEliminated = 0;
  collateralCasualties = 0;

  wave = 1;
  wavesCleared = 0;
  rescuedCount = 0;
  evacFundingEarned = 0;
  endlessLost = 0;

  agents: AgentPool;
  structures: TacticalStructure[] = [];
  shells: MortarShell[] = [];
  tracers: TracerLine[] = [];
  blasts: BlastRing[] = [];
  particles: Particle[] = [];
  airstrikes: AirstrikeRun[] = [];
  delayedBombs: DelayedBomb[] = [];
  helicopters: HelicopterUnit[] = [];
  ac130s: Ac130Unit[] = [];
  medevacs: MedevacUnit[] = [];
  rescueBoats: RescueBoatUnit[] = [];
  gunboats: GunboatUnit[] = [];
  paratrooperSquads: ParatrooperSquad[] = [];
  transports: TransportAircraft[] = [];
  napalmRuns: NapalmRun[] = [];
  firePatches: FirePatch[] = [];
  activeVectors: OutbreakVectorEvent[] = [];
  callouts: FloatingCallout[] = [];

  cooldowns: Record<ToolId, number>;
  cheats: CheatSettings = {
    infiniteMoney: false,
    noCooldown: false,
    infiniteUnitHealth: false,
  };
  cheatsUsedThisRun = false;
  selectedStructureId: number | null = null;
  selectedGunshipId: number | null = null;
  selectedGunboatId: number | null = null;
  screenShake = 0;
  mapDirty = true;

  private nextId = 1;
  private zombieFlowTimer = 0;
  private safeZoneDirty = false;
  private flowScratch = { dx: 0, dy: 0 };
  private spawnRng = new SeededRNG(42);
  private economyAccum = 0;
  private nextHighwayIncursionAt = 48;
  private nextRefugeeAt = 22;
  private waveBreatherTimer = 0;
  private waveQueue: QueuedWaveGroup[] = [];
  private nextScheduledWaveNumber = 2;
  private sleeperTriggered = false;
  private sleeperTriggerAt = 32;
  private fireParticleAccum = 0;
  private chargeBeepAccum = 0;

  constructor(preset: MapPreset = 'river_city', seed = 4091) {
    this.cooldowns = this.createEmptyCooldowns();
    this.agents = this.createAgentPool(MAX_AGENTS);
    this.spatial = new SpatialHashGrid(WORLD_WIDTH, WORLD_HEIGHT, HASH_CELL_SIZE, MAX_AGENTS);
    this.map = generateCityMap(preset, seed);
    this.nav = buildNavGrid(this.map);
    this.resetSimulationState();
  }

  private createEmptyCooldowns(): Record<ToolId, number> {
    return {
      sniper: 0,
      turret: 0,
      mortar: 0,
      paratroopers: 0,
      elite_paratroopers: 0,
      safe_zone: 0,
      gate: 0,
      demolish_bridge: 0,
      airstrike: 0,
      napalm: 0,
      helicopter: 0,
      ac130: 0,
      gunboat: 0,
    };
  }

  private createAgentPool(capacity: number): AgentPool {
    return {
      capacity,
      count: 0,
      kind: new Uint8Array(capacity),
      state: new Uint8Array(capacity),
      variant: new Uint8Array(capacity),
      x: new Float32Array(capacity),
      y: new Float32Array(capacity),
      vx: new Float32Array(capacity),
      vy: new Float32Array(capacity),
      hp: new Float32Array(capacity),
      maxHp: new Float32Array(capacity),
      infectionTimer: new Float32Array(capacity),
      sheltered: new Uint8Array(capacity),
      evacTimer: new Float32Array(capacity),
      cooldown: new Float32Array(capacity),
      dropTimer: new Float32Array(capacity),
      dropMaxTimer: new Float32Array(capacity),
      isEliteSoldier: new Uint8Array(capacity),
      phase: new Float32Array(capacity),
      stuckTimer: new Float32Array(capacity),
      lastCheckX: new Float32Array(capacity),
      lastCheckY: new Float32Array(capacity),
      unstuckTimer: new Float32Array(capacity),
      unstuckDirX: new Float32Array(capacity),
      unstuckDirY: new Float32Array(capacity),
      rallied: new Uint8Array(capacity),
    };
  }

  setMode(mode: GameMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.restartSameMap();
  }

  loadMap(preset: MapPreset, seed: number): void {
    this.map = generateCityMap(preset, seed);
    this.nav = buildNavGrid(this.map);
    this.mapDirty = true;
    this.resetSimulationState();
  }

  restartSameMap(): void {
    // Restore any demolished bridges & fire cells on the same map seed
    const { preset, seed } = this.map;
    this.map = generateCityMap(preset, seed);
    this.nav = buildNavGrid(this.map);
    this.mapDirty = true;
    this.resetSimulationState();
  }

  private resetSimulationState(): void {
    this.phase = 'PREP';
    this.speed = 1;
    this.elapsedSeconds = 0;
    this.budget = INITIAL_BUDGET;
    this.zombiesEliminated = 0;
    this.collateralCasualties = 0;
    this.wave = 1;
    this.wavesCleared = 0;
    this.rescuedCount = 0;
    this.evacFundingEarned = 0;
    this.endlessLost = 0;
    this.economyAccum = 0;
    this.screenShake = 0;
    this.selectedStructureId = null;
    this.selectedGunshipId = null;
    this.selectedGunboatId = null;
    this.fireParticleAccum = 0;
    this.chargeBeepAccum = 0;
    this.waveBreatherTimer = 0;
    this.waveQueue = [];
    this.nextScheduledWaveNumber = 2;

    this.structures = [];
    this.shells = [];
    this.tracers = [];
    this.blasts = [];
    this.particles = [];
    this.airstrikes = [];
    this.delayedBombs = [];
    this.helicopters = [];
    this.ac130s = [];
    this.medevacs = [];
    this.rescueBoats = [];
    this.gunboats = [];
    this.paratrooperSquads = [];
    this.transports = [];
    this.napalmRuns = [];
    this.firePatches = [];
    this.activeVectors = [];
    this.callouts = [];
    this.cooldowns = this.createEmptyCooldowns();
    this.cheatsUsedThisRun = this.isAnyCheatEnabled();

    this.map.terrain.fireTimer.fill(0);

    this.agents.count = 0;
    this.agents.state.fill(AgentState.Dead);
    this.spawnRng = new SeededRNG(this.map.seed ^ 0x9e3779b9);

    this.nextHighwayIncursionAt = this.mode === 'endless' ? 24 : this.spawnRng.range(45, 56);
    this.nextRefugeeAt = 18;
    this.sleeperTriggered = false;
    this.sleeperTriggerAt = this.spawnRng.range(28, 42);

    this.spawnInitialCivilians();
    this.rebuildSpatialHash();
    this.recomputeSafeZoneFlow();
    this.recomputeZombieFlow();
    this.updateCounts();
  }

  private getFreeAgentSlot(): number {
    // Reuse dead slots first so Endless mode runs indefinitely without exhausting MAX_AGENTS!
    if (this.agents.count < this.agents.capacity) {
      return this.agents.count++;
    }
    const st = this.agents.state;
    for (let i = 0; i < this.agents.capacity; i++) {
      if (st[i] === AgentState.Dead) return i;
    }
    return -1;
  }

  private spawnAgent(
    kind: AgentKind,
    x: number,
    y: number,
    hp: number,
    dropTimer = 0,
    variant: ZombieVariant = ZombieVariant.Walker,
    isElite = false,
  ): number {
    const i = this.getFreeAgentSlot();
    if (i === -1) return -1;
    const a = this.agents;
    a.kind[i] = kind;
    a.state[i] = AgentState.Alive;
    a.variant[i] = variant;
    a.x[i] = x;
    a.y[i] = y;
    a.vx[i] = 0;
    a.vy[i] = 0;
    a.hp[i] = hp;
    a.maxHp[i] = hp;
    a.infectionTimer[i] = 0;
    a.sheltered[i] = 0;
    a.evacTimer[i] = 0;
    a.cooldown[i] = this.spawnRng.range(0, 0.35);
    a.dropTimer[i] = dropTimer;
    a.dropMaxTimer[i] = dropTimer;
    a.isEliteSoldier[i] = isElite ? 1 : 0;
    a.phase[i] = this.spawnRng.range(0, Math.PI * 2);
    a.stuckTimer[i] = 0;
    a.lastCheckX[i] = x;
    a.lastCheckY[i] = y;
    a.unstuckTimer[i] = 0;
    a.unstuckDirX[i] = 0;
    a.unstuckDirY[i] = 0;
    a.rallied[i] = 0;
    return i;
  }

  private isWalkablePoint(x: number, y: number): boolean {
    if (x < 22 || y < 22 || x > this.map.width - 22 || y > this.map.height - 22) return false;
    return isPointWalkable(x, y, this.map);
  }

  private spawnInitialCivilians(): void {
    const clusters = this.map.populationClusters;
    const totalWeight = clusters.reduce((sum, c) => sum + c.weight, 0);
    const desired = this.mode === 'endless' ? 420 : TARGET_CIVILIAN_COUNT;
    let spawned = 0;

    for (const c of clusters) {
      const target = Math.round((c.weight / totalWeight) * desired);
      let tries = 0;
      let local = 0;
      while (local < target && tries < target * 28 && spawned < desired) {
        tries++;
        const ang = this.spawnRng.range(0, Math.PI * 2);
        const r = Math.sqrt(this.spawnRng.next()) * c.radius;
        const x = c.x + Math.cos(ang) * r;
        const y = c.y + Math.sin(ang) * r;

        let tooCloseToSpawn = false;
        for (const sp of this.map.spawnPoints) {
          if (Math.hypot(x - sp.x, y - sp.y) < 115) {
            tooCloseToSpawn = true;
            break;
          }
        }
        // Strictly spawn civilians on ROAD or PARK cells only — never inside buildings or water!
        if (tooCloseToSpawn || !isPointRoadOrPark(x, y, this.map) || !isPointWalkableWithRadius(x, y, this.map, 3.0)) {
          continue;
        }
        this.spawnAgent(AgentKind.Civilian, x, y, 30);
        local++;
        spawned++;
      }
    }

    this.initialCivilians = spawned;
  }

  private getActiveAgentCount(): number {
    return this.civiliansAlive + this.zombiesAlive + this.soldiersAlive;
  }

  startOutbreak(): void {
    if (this.phase !== 'PREP') return;
    this.sound.unlock();
    this.phase = 'ACTIVE';
    this.speed = 1;
    this.sound.playAlarmStart();

    for (const sp of this.map.spawnPoints) {
      this.spawnZombiePack(sp.x, sp.y, sp.initialZombies, 42);
      this.blasts.push({
        x: sp.x,
        y: sp.y,
        radius: 90,
        life: 0,
        maxLife: 1.2,
        color: '#ef4444',
        filled: false,
      });
    }

    this.recomputeSafeZoneFlow();
    this.recomputeZombieFlow();
    this.updateCounts();
  }

  private getQueuedZombieCount(): number {
    let total = 0;
    for (let i = 0; i < this.waveQueue.length; i++) {
      const q = this.waveQueue[i];
      total += q.walkers + q.sprinters + q.brutes;
    }
    return total;
  }

  private getWaveComposition(
    total: number,
    waveNum: number,
  ): { walkers: number; sprinters: number; brutes: number } {
    if (this.mode !== 'endless' || waveNum < 3) {
      return { walkers: total, sprinters: 0, brutes: 0 };
    }
    if (waveNum < 5) {
      const sprinters = Math.max(2, Math.round(total * 0.28));
      return { walkers: Math.max(0, total - sprinters), sprinters, brutes: 0 };
    }
    const bruteRatio = Math.min(0.18, 0.1 + (waveNum - 5) * 0.02);
    const sprinterRatio = Math.min(0.36, 0.28 + (waveNum - 5) * 0.015);
    const brutes = Math.max(1, Math.round(total * bruteRatio));
    const sprinters = Math.max(3, Math.round(total * sprinterRatio));
    const walkers = Math.max(0, total - brutes - sprinters);
    return { walkers, sprinters, brutes };
  }

  private spawnSingleZombie(
    cx: number,
    cy: number,
    radius: number,
    variant: ZombieVariant,
    hpScale = 1,
  ): boolean {
    const baseHp =
      variant === ZombieVariant.Brute
        ? ZOMBIE_BRUTE_HP
        : variant === ZombieVariant.Sprinter
          ? ZOMBIE_SPRINTER_HP
          : ZOMBIE_WALKER_HP;
    const hp = Math.round(baseHp * hpScale);
    for (let t = 0; t < 20; t++) {
      const ang = this.spawnRng.range(0, Math.PI * 2);
      const r = Math.sqrt(this.spawnRng.next()) * radius;
      const x = Math.max(24, Math.min(this.map.width - 24, cx + Math.cos(ang) * r));
      const y = Math.max(24, Math.min(this.map.height - 24, cy + Math.sin(ang) * r));
      if (!isPointWalkableWithRadius(x, y, this.map, 3.0)) continue;
      return this.spawnAgent(AgentKind.Zombie, x, y, hp, 0, variant) !== -1;
    }
    return false;
  }

  private spawnZombiePack(
    cx: number,
    cy: number,
    count: number,
    radius: number,
    hpScale = 1,
    waveNum = 1,
  ): void {
    const comp = this.getWaveComposition(count, waveNum);
    this.queueAndSpawnGroup(cx, cy, radius, comp.walkers, comp.sprinters, comp.brutes, hpScale);
  }

  private queueAndSpawnGroup(
    cx: number,
    cy: number,
    radius: number,
    walkers: number,
    sprinters: number,
    brutes: number,
    hpScale: number,
  ): void {
    const group: QueuedWaveGroup = { x: cx, y: cy, radius, walkers, sprinters, brutes, hpScale };
    this.waveQueue.push(group);
    this.flushWaveQueue(60);
  }

  private flushWaveQueue(maxPerCall = 12): void {
    if (this.waveQueue.length === 0) return;
    let active = this.getActiveAgentCount();
    let spawned = 0;
    const cap = this.mode === 'endless' ? ENDLESS_ACTIVE_CAP : MAX_AGENTS - 100;

    while (spawned < maxPerCall && active < cap && this.waveQueue.length > 0) {
      const q = this.waveQueue[0];
      let variant: ZombieVariant | null = null;
      if (q.brutes > 0) {
        variant = ZombieVariant.Brute;
        q.brutes--;
      } else if (q.sprinters > 0) {
        variant = ZombieVariant.Sprinter;
        q.sprinters--;
      } else if (q.walkers > 0) {
        variant = ZombieVariant.Walker;
        q.walkers--;
      }

      if (variant === null) {
        this.waveQueue.shift();
        continue;
      }

      if (this.spawnSingleZombie(q.x, q.y, q.radius, variant, q.hpScale)) {
        active++;
        spawned++;
      }

      if (q.walkers === 0 && q.sprinters === 0 && q.brutes === 0) {
        this.waveQueue.shift();
      }
    }
  }

  private spawnRefugeePack(cx: number, cy: number, count: number, radius: number): void {
    let placed = 0;
    let tries = 0;
    while (placed < count && tries < count * 24) {
      if (this.getActiveAgentCount() + placed >= ENDLESS_ACTIVE_CAP) break;
      tries++;
      const ang = this.spawnRng.range(0, Math.PI * 2);
      const r = Math.sqrt(this.spawnRng.next()) * radius;
      const x = Math.max(24, Math.min(this.map.width - 24, cx + Math.cos(ang) * r));
      const y = Math.max(24, Math.min(this.map.height - 24, cy + Math.sin(ang) * r));
      if (!isPointWalkableWithRadius(x, y, this.map, 3.0)) continue;
      this.spawnAgent(AgentKind.Civilian, x, y, 30);
      placed++;
    }
  }

  setSpeed(speed: SpeedOption): void {
    this.speed = speed;
  }

  canPlaceToolAt(
    toolId: ToolId,
    wx: number,
    wy: number,
  ): {
    valid: boolean;
    reason?: string;
    snapX: number;
    snapY: number;
    angle: number;
    length: number;
    bridge?: BridgeSegment;
    isolatesSafeZone?: boolean;
  } {
    const def = TOOL_DEFS[toolId];
    const base = { valid: false, snapX: wx, snapY: wy, angle: 0, length: 44 };

    if (this.phase === 'VICTORY' || this.phase === 'DEFEAT') {
      return { ...base, reason: 'Round ended' };
    }
    if (def.isAirSupport && this.phase === 'PREP') {
      return { ...base, reason: 'Available during outbreak' };
    }
    if (!this.cheats.infiniteMoney && this.budget < def.cost) {
      return { ...base, reason: 'Insufficient budget' };
    }
    if (!this.cheats.noCooldown && this.cooldowns[toolId] > 0) {
      return { ...base, reason: 'Recharging' };
    }
    if (wx < 18 || wy < 18 || wx > this.map.width - 18 || wy > this.map.height - 18) {
      return { ...base, reason: 'Out of bounds' };
    }

    if (toolId === 'demolish_bridge') {
      const bridge = findBridgeAtPoint(wx, wy, this.map.bridges, 16);
      if (!bridge) {
        if (sampleTerrainCell(this.map.terrain, wx, wy) === TerrainCell.Pier) {
          return { ...base, reason: 'Piers cannot be demolished' };
        }
        return { ...base, reason: 'Click an intact bridge' };
      }
      if (bridge.status === 'destroyed') return { ...base, reason: 'Already destroyed' };
      if (bridge.status === 'detonating') return { ...base, reason: 'Charges armed' };
      const safeZones = this.structures.filter((s) => s.kind === 'safe_zone');
      const isolatesSafeZone = wouldIsolateSafeZone(this.map, this.nav, bridge, safeZones);
      return {
        valid: true,
        snapX: bridge.cx,
        snapY: bridge.cy,
        angle: bridge.angle,
        length: bridge.length,
        bridge,
        isolatesSafeZone,
      };
    }

    if (toolId === 'airstrike') {
      if (this.airstrikes.length >= MAX_ACTIVE_AIRSTRIKES) {
        return { ...base, reason: `Max ${MAX_ACTIVE_AIRSTRIKES} airstrikes active` };
      }
      return { valid: true, snapX: wx, snapY: wy, angle: 0, length: def.radius };
    }

    if (toolId === 'napalm') {
      if (this.napalmRuns.length >= MAX_ACTIVE_NAPALM_RUNS) {
        return { ...base, reason: `Max ${MAX_ACTIVE_NAPALM_RUNS} napalm jets active` };
      }
      return { valid: true, snapX: wx, snapY: wy, angle: 0, length: def.radius };
    }

    if (toolId === 'helicopter') {
      if (this.helicopters.length >= MAX_ACTIVE_GUNSHIPS) {
        return { ...base, reason: `Max ${MAX_ACTIVE_GUNSHIPS} gunships active` };
      }
      return { valid: true, snapX: wx, snapY: wy, angle: 0, length: def.radius };
    }

    if (toolId === 'ac130') {
      if (this.ac130s.length >= MAX_ACTIVE_AC130) {
        return { ...base, reason: `Max ${MAX_ACTIVE_AC130} AC-130s active` };
      }
      return { valid: true, snapX: wx, snapY: wy, angle: 0, length: def.radius };
    }

    if (toolId === 'gunboat') {
      if (this.gunboats.length >= MAX_ACTIVE_GUNBOATS) {
        return { ...base, reason: `Max ${MAX_ACTIVE_GUNBOATS} gunboats active` };
      }
      if (!isBoatPassablePoint(this.map, this.nav, wx, wy)) {
        return { ...base, reason: 'Place on reachable water' };
      }
      if (!findWaterRouteFromEdge(this.map, this.nav, wx, wy)) {
        return { ...base, reason: 'No water route from map edge' };
      }
      return { valid: true, snapX: wx, snapY: wy, angle: 0, length: def.range };
    }

    if (toolId === 'gate') {
      const snap = findNearestRoadSnap(wx, wy, this.map, 48);
      if (!snap) return { ...base, reason: 'Place on road or bridge' };
      for (const s of this.structures) {
        if (s.kind === 'gate' && Math.hypot(s.x - snap.x, s.y - snap.y) < 34) {
          return { ...base, snapX: snap.x, snapY: snap.y, angle: snap.angle, length: snap.length, reason: 'Gate already here' };
        }
      }
      return { valid: true, snapX: snap.x, snapY: snap.y, angle: snap.angle, length: snap.length };
    }

    if (toolId === 'paratroopers' || toolId === 'elite_paratroopers') {
      if (this.phase === 'PREP') {
        return { ...base, reason: 'Deploy during outbreak' };
      }
      const activeAndPending =
        this.paratrooperSquads.length + this.transports.filter((t) => !t.dropped).length;
      if (activeAndPending >= MAX_ACTIVE_PARA_SQUADS) {
        return { ...base, reason: `Max active squads (${MAX_ACTIVE_PARA_SQUADS})` };
      }
      if (!this.isWalkablePoint(wx, wy)) {
        return { ...base, reason: 'Drop on open ground' };
      }
      return { valid: true, snapX: wx, snapY: wy, angle: 0, length: toolId === 'elite_paratroopers' ? 52 : 36 };
    }

    if (!this.isWalkablePoint(wx, wy)) {
      return { ...base, reason: 'Blocked terrain' };
    }

    for (const s of this.structures) {
      if (toolId === 'safe_zone' && s.kind === 'safe_zone' && Math.hypot(s.x - wx, s.y - wy) < 110) {
        return { ...base, reason: 'Too close to Safe Zone' };
      }
      if (toolId !== 'safe_zone' && s.kind !== 'safe_zone' && Math.hypot(s.x - wx, s.y - wy) < 26) {
        return { ...base, reason: 'Occupied' };
      }
    }

    return { valid: true, snapX: wx, snapY: wy, angle: 0, length: def.radius };
  }

  placeTool(toolId: ToolId, wx: number, wy: number, dragEndX?: number, dragEndY?: number): boolean {
    const check = this.canPlaceToolAt(toolId, wx, wy);
    if (!check.valid) return false;

    const def = TOOL_DEFS[toolId];
    this.sound.unlock();
    if (!this.cheats.infiniteMoney) {
      this.budget -= def.cost;
    }
    if (!this.cheats.noCooldown && def.cooldown > 0 && this.phase === 'ACTIVE') {
      this.cooldowns[toolId] = def.cooldown;
    }

    if (toolId === 'demolish_bridge' && check.bridge) {
      check.bridge.status = 'detonating';
      check.bridge.detonateTimer = 2.0;
      this.addCallout(check.bridge.cx, check.bridge.cy - 24, `Charge armed — 2s`, '#f97316');
      this.sound.playChargeTick();
      return true;
    }

    if (toolId === 'paratroopers') {
      const spawn = this.pickNearestMapEdge(wx, wy, 120);
      const heading = Math.atan2(wy - spawn.y, wx - spawn.x);
      this.transports.push({
        id: this.nextId++,
        kind: 'transport_heli',
        state: 'INBOUND',
        x: spawn.x,
        y: spawn.y,
        dropX: wx,
        dropY: wy,
        exitX: spawn.x,
        exitY: spawn.y,
        heading,
        bank: 0,
        rotorAngle: 0,
        hoverTimer: 0,
        hoverDuration: 1.5,
        dropped: false,
        speed: 245,
        ropeIndices: [],
      });
      this.blasts.push({ x: wx, y: wy, radius: 42, life: 0, maxLife: 0.7, color: '#22c55e', filled: false });
      this.addCallout(wx, wy - 20, 'Standard Paras chopper inbound', '#22c55e');
      this.sound.playHelicopter();
      return true;
    }

    if (toolId === 'elite_paratroopers') {
      // Straight cross-map flight path centered cleanly over the drop zone
      const fromLeft = wx >= this.map.width * 0.5 ? true : Math.random() < 0.5;
      const startX = fromLeft ? -220 : this.map.width + 220;
      const endX = fromLeft ? this.map.width + 220 : -220;
      const slant = (this.map.height * 0.5 - wy) * 0.22;
      const startY = wy + slant;
      const endY = wy - slant;
      const heading = Math.atan2(endY - startY, endX - startX);
      this.transports.push({
        id: this.nextId++,
        kind: 'cargo_plane',
        state: 'INBOUND',
        x: startX,
        y: startY,
        dropX: wx,
        dropY: wy,
        exitX: endX,
        exitY: endY,
        heading,
        bank: 0,
        rotorAngle: 0,
        hoverTimer: 0,
        hoverDuration: 0.75,
        dropped: false,
        speed: 270,
        ropeIndices: [],
      });
      this.blasts.push({ x: wx, y: wy, radius: 58, life: 0, maxLife: 0.85, color: '#10b981', filled: false });
      this.addCallout(wx, wy - 22, 'Elite C-130 Paradrop inbound', '#10b981');
      this.sound.playAlarmStart();
      return true;
    }

    if (toolId === 'airstrike' || toolId === 'napalm') {
      let ex = dragEndX ?? wx + 180;
      let ey = dragEndY ?? wy;
      const dx = ex - wx;
      const dy = ey - wy;
      const len = Math.hypot(dx, dy);
      const maxLen = toolId === 'napalm' ? 280 : 300;
      if (len < 30) {
        ex = wx + 180;
        ey = wy;
      } else if (len > maxLen) {
        ex = wx + (dx / len) * maxLen;
        ey = wy + (dy / len) * maxLen;
      }
      const angle = Math.atan2(ey - wy, ex - wx);
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const pad = 920;
      const startX = wx - ux * pad;
      const startY = wy - uy * pad;
      const endX = ex + ux * pad;
      const endY = ey + uy * pad;
      const totalDist = Math.hypot(endX - startX, endY - startY);
      const targetLen = Math.hypot(ex - wx, ey - wy);

      if (toolId === 'airstrike') {
        this.airstrikes.push({
          id: this.nextId++,
          x1: wx,
          y1: wy,
          x2: ex,
          y2: ey,
          startX,
          startY,
          endX,
          endY,
          angle,
          progress: 0,
          totalDist,
          speed: 560,
          bombsDropped: 0,
          totalBombs: 6,
          dropStartFrac: pad / totalDist,
          dropEndFrac: (pad + targetLen) / totalDist,
        });
        this.addCallout(wx, wy - 20, 'Bomber en route', '#f43f5e');
        this.sound.playAlarmStart();
      } else {
        this.napalmRuns.push({
          id: this.nextId++,
          x1: wx,
          y1: wy,
          x2: ex,
          y2: ey,
          startX,
          startY,
          endX,
          endY,
          angle,
          progress: 0,
          totalDist,
          speed: 620,
          dropStartFrac: pad / totalDist,
          dropEndFrac: (pad + targetLen) / totalDist,
          ignitedSteps: 0,
          totalSteps: Math.max(6, Math.ceil(targetLen / 22)),
        });
        this.addCallout(wx, wy - 20, 'Napalm jet inbound', '#fb923c');
        this.sound.playNapalm();
      }
      return true;
    }

    if (toolId === 'helicopter') {
      const spawn = this.pickNearestMapEdge(wx, wy, 100);
      const heading = Math.atan2(wy - spawn.y, wx - spawn.x);
      const id = this.nextId++;
      this.helicopters.push({
        id,
        state: 'INBOUND',
        x: spawn.x,
        y: spawn.y,
        vx: Math.cos(heading) * 230,
        vy: Math.sin(heading) * 230,
        heading,
        bank: 0,
        targetX: wx,
        targetY: wy,
        manualWaypoint: true,
        manualHoldTimer: 5.5,
        retargetTimer: 0.6,
        orbitAngle: 0,
        orbitRadius: 56,
        rotorAngle: 0,
        life: 0,
        maxLife: GUNSHIP_LOITER_SECONDS,
        range: GUNSHIP_RANGE,
        fireCooldown: 0,
        flashTimer: 0,
        kills: 0,
        exitX: spawn.x,
        exitY: spawn.y,
      });
      this.selectedGunshipId = id;
      this.selectedStructureId = null;
      this.blasts.push({ x: wx, y: wy, radius: 72, life: 0, maxLife: 0.65, color: '#eab308', filled: false });
      this.addCallout(wx, wy - 20, `Attack Gunship inbound (${GUNSHIP_LOITER_SECONDS}s)`, '#eab308');
      this.sound.playHelicopter();
      return true;
    }

    if (toolId === 'ac130') {
      const cx = this.map.width * 0.5;
      const cy = this.map.height * 0.5;
      const rx = 470;
      const ry = 275;
      const spawn = this.pickNearestMapEdge(wx, wy, 180);
      const orbitParam = Math.atan2((spawn.y - cy) / ry, (spawn.x - cx) / rx);
      const entryX = cx + Math.cos(orbitParam) * rx;
      const entryY = cy + Math.sin(orbitParam) * ry + Math.sin(orbitParam * 2) * 62;
      const heading = Math.atan2(entryY - spawn.y, entryX - spawn.x);
      this.ac130s.push({
        id: this.nextId++,
        state: 'INBOUND',
        x: spawn.x,
        y: spawn.y,
        heading,
        bank: 0,
        orbitParam,
        propAngle: 0,
        life: 0,
        maxLife: AC130_ORBIT_SECONDS,
        autocannonCooldown: 0,
        howitzerCooldown: 1.4,
        muzzleFlashTimer: 0,
        howitzerFlashTimer: 0,
        kills: 0,
        entryX,
        entryY,
        exitX: spawn.x,
        exitY: spawn.y,
      });
      this.blasts.push({ x: cx, y: cy, radius: 140, life: 0, maxLife: 0.85, color: '#38bdf8', filled: false });
      this.addCallout(wx, wy - 22, `AC-130 Gunship inbound (${AC130_ORBIT_SECONDS}s)`, '#38bdf8');
      this.sound.playAlarmStart();
      return true;
    }

    if (toolId === 'gunboat') {
      const path = findWaterRouteFromEdge(this.map, this.nav, wx, wy);
      if (!path || path.length === 0) return false;
      const patrol = findGunboatPatrolPoints(this.map, this.nav, wx, wy);
      const start = path[0];
      const next = path[1] ?? { x: wx, y: wy };
      const heading = Math.atan2(next.y - start.y, next.x - start.x);
      const id = this.nextId++;
      this.gunboats.push({
        id,
        state: 'INBOUND',
        x: start.x,
        y: start.y,
        heading,
        turretAngle: heading,
        targetX: wx,
        targetY: wy,
        patrolA: patrol.a,
        patrolB: patrol.b,
        patrolToB: true,
        manualWaypoint: true,
        manualHoldTimer: 5.5,
        retargetTimer: 0.8,
        orbitAngle: 0,
        path,
        pathIndex: 1,
        inboundPath: path,
        life: 0,
        maxLife: GUNBOAT_LOITER_SECONDS,
        range: GUNBOAT_RANGE,
        fireCooldown: 0,
        flashTimer: 0,
        kills: 0,
        wakeTimer: 0,
      });
      this.selectedGunboatId = id;
      this.selectedGunshipId = null;
      this.selectedStructureId = null;
      this.blasts.push({ x: wx, y: wy, radius: 56, life: 0, maxLife: 0.65, color: '#22d3ee', filled: false });
      this.addCallout(wx, wy - 20, `Patrol Gunboat inbound (${GUNBOAT_LOITER_SECONDS}s)`, '#22d3ee');
      this.sound.playPlace();
      return true;
    }

    const snapGate = toolId === 'gate' ? findNearestRoadSnap(wx, wy, this.map, 48) : null;
    const maxHp =
      toolId === 'gate'
        ? UNIT_MAX_HP.gate
        : toolId === 'safe_zone'
          ? UNIT_MAX_HP.safe_zone
          : toolId === 'turret'
            ? UNIT_MAX_HP.turret
            : toolId === 'mortar'
              ? UNIT_MAX_HP.mortar
              : UNIT_MAX_HP.sniper;
    const struct: TacticalStructure = {
      id: this.nextId++,
      kind: toolId as StructureKind,
      x: check.snapX,
      y: check.snapY,
      angle: check.angle,
      range: def.range,
      minRange: toolId === 'mortar' ? MORTAR_MIN_RANGE : 0,
      hp: maxHp,
      maxHp,
      cooldown: 0,
      maxCooldown: toolId === 'sniper' ? 1.3 : toolId === 'turret' ? 0.16 : toolId === 'mortar' ? 2.8 : 0,
      cost: def.cost,
      kills: 0,
      length: toolId === 'gate' ? check.length : 0,
      thickness: toolId === 'gate' ? 12 : 0,
      flashTimer: 0,
      radius: toolId === 'safe_zone' ? def.radius : 12,
      underAttackTimer: 0,
      bridgeId: snapGate?.bridgeId,
    };

    this.structures.push(struct);
    this.selectedStructureId = struct.id;
    this.sound.playPlace();

    if (toolId === 'safe_zone') {
      const wf = findWaterfrontAccess(this.map, this.nav, struct.x, struct.y, struct.radius);
      struct.isWaterfront = wf.isWaterfront;
      struct.dockX = wf.dockX;
      struct.dockY = wf.dockY;
      this.safeZoneDirty = true;
      this.recomputeSafeZoneFlow();
      this.recomputeZombieFlow();
      this.blasts.push({ x: struct.x, y: struct.y, radius: struct.radius, life: 0, maxLife: 0.45, color: '#10b981', filled: false });
      if (wf.isWaterfront) {
        this.addCallout(struct.x, struct.y - struct.radius - 10, 'Waterfront Safe Zone · Rescue Boats', '#22d3ee');
      }
    } else if (toolId === 'gate') {
      this.blasts.push({ x: struct.x, y: struct.y, radius: 28, life: 0, maxLife: 0.35, color: '#38bdf8', filled: false });
    } else {
      // Immediately re-seed flow field when a military unit is placed
      this.recomputeZombieFlow();
    }

    return true;
  }

  selectStructureAt(wx: number, wy: number): TacticalStructure | null {
    // 1. Direct click on an active Patrol Gunboat selects it
    let bestBoat: GunboatUnit | null = null;
    let bestBoatDist = 36;
    for (const g of this.gunboats) {
      if (g.state === 'OUTBOUND') continue;
      const d = Math.hypot(wx - g.x, wy - g.y);
      if (d < bestBoatDist) {
        bestBoatDist = d;
        bestBoat = g;
      }
    }
    if (bestBoat) {
      this.selectedGunboatId = bestBoat.id;
      this.selectedGunshipId = null;
      this.selectedStructureId = null;
      return null;
    }

    // 2. Direct click on an active Attack Gunship selects it
    let bestHeli: HelicopterUnit | null = null;
    let bestHeliDist = 38;
    for (const h of this.helicopters) {
      if (h.state === 'OUTBOUND') continue;
      const d = Math.hypot(wx - h.x, wy - h.y);
      if (d < bestHeliDist) {
        bestHeliDist = d;
        bestHeli = h;
      }
    }
    if (bestHeli) {
      this.selectedGunshipId = bestHeli.id;
      this.selectedGunboatId = null;
      this.selectedStructureId = null;
      return null;
    }

    // 3. Otherwise check ground structures
    let best: TacticalStructure | null = null;
    let bestDist = 26;
    for (const s of this.structures) {
      const hitR = s.kind === 'safe_zone' ? 28 : s.kind === 'gate' ? s.length * 0.52 : 20;
      const d = Math.hypot(wx - s.x, wy - s.y);
      if (d < Math.max(hitR, bestDist) && d < bestDist + (s.kind === 'safe_zone' ? 8 : 0)) {
        bestDist = d;
        best = s;
      }
    }
    if (best) {
      this.selectedStructureId = best.id;
      this.selectedGunshipId = null;
      this.selectedGunboatId = null;
      return best;
    }

    // 4. Clicking reachable WATER while a Patrol Gunboat is active redirects it!
    if (this.redirectActiveGunboat(wx, wy)) {
      return null;
    }

    // 5. Clicking open map while an Attack Gunship is active redirects its patrol waypoint
    if (this.redirectActiveGunship(wx, wy)) {
      return null;
    }

    this.selectedStructureId = null;
    this.selectedGunshipId = null;
    this.selectedGunboatId = null;
    return null;
  }

  redirectActiveGunboat(wx: number, wy: number): boolean {
    const active = this.gunboats.filter((g) => g.state !== 'OUTBOUND');
    if (active.length === 0) return false;
    if (!isBoatPassablePoint(this.map, this.nav, wx, wy)) return false;

    let target =
      this.selectedGunboatId !== null
        ? active.find((g) => g.id === this.selectedGunboatId) ?? null
        : null;
    if (!target) {
      let bestDist = Infinity;
      for (const g of active) {
        const d = Math.hypot(wx - g.x, wy - g.y);
        if (d < bestDist) {
          bestDist = d;
          target = g;
        }
      }
    }
    if (!target) return false;

    const path = findWaterPathBetween(this.map, this.nav, target.x, target.y, wx, wy);
    if (!path || path.length === 0) return false;

    target.targetX = wx;
    target.targetY = wy;
    target.path = path;
    target.pathIndex = 0;
    target.manualWaypoint = true;
    target.manualHoldTimer = 8.0;
    this.selectedGunboatId = target.id;
    this.selectedGunshipId = null;
    this.selectedStructureId = null;
    this.blasts.push({ x: wx, y: wy, radius: 42, life: 0, maxLife: 0.45, color: '#22d3ee', filled: false });
    this.addCallout(wx, wy - 16, 'Gunboat redirected', '#22d3ee');
    this.sound.playPlace();
    return true;
  }

  redirectActiveGunship(wx: number, wy: number): boolean {
    const active = this.helicopters.filter((h) => h.state !== 'OUTBOUND');
    if (active.length === 0) return false;
    let target =
      this.selectedGunshipId !== null
        ? active.find((h) => h.id === this.selectedGunshipId) ?? null
        : null;
    if (!target) {
      // Redirect closest active Gunship
      let bestDist = Infinity;
      for (const h of active) {
        const d = Math.hypot(wx - h.x, wy - h.y);
        if (d < bestDist) {
          bestDist = d;
          target = h;
        }
      }
    }
    if (!target) return false;
    const clampedX = Math.max(36, Math.min(this.map.width - 36, wx));
    const clampedY = Math.max(36, Math.min(this.map.height - 36, wy));
    target.targetX = clampedX;
    target.targetY = clampedY;
    target.manualWaypoint = true;
    target.manualHoldTimer = 7.0;
    this.selectedGunshipId = target.id;
    this.selectedGunboatId = null;
    this.selectedStructureId = null;
    this.blasts.push({ x: clampedX, y: clampedY, radius: 42, life: 0, maxLife: 0.45, color: '#eab308', filled: false });
    this.addCallout(clampedX, clampedY - 16, 'Gunship redirected', '#eab308');
    this.sound.playPlace();
    return true;
  }

  sellSelectedStructure(): boolean {
    if (this.selectedStructureId === null) return false;
    const idx = this.structures.findIndex((s) => s.id === this.selectedStructureId);
    if (idx === -1) return false;
    const s = this.structures[idx];
    const refund = this.getRefundAmount(s);
    this.budget += refund;
    this.structures.splice(idx, 1);
    this.selectedStructureId = null;
    if (s.kind === 'safe_zone') {
      this.safeZoneDirty = true;
      this.recomputeSafeZoneFlow();
    }
    this.recomputeZombieFlow();
    this.addCallout(s.x, s.y - 14, `+$${refund}`, '#10b981');
    this.sound.playRefund();
    return true;
  }

  getRefundAmount(s: TacticalStructure): number {
    return this.phase === 'PREP' ? s.cost : Math.round(s.cost * 0.5);
  }

  getRepairCost(s: TacticalStructure): number {
    if (s.hp >= s.maxHp) return 0;
    const missingFrac = (s.maxHp - s.hp) / s.maxHp;
    return Math.max(10, Math.round(s.cost * 0.4 * missingFrac));
  }

  isAnyCheatEnabled(): boolean {
    return this.cheats.infiniteMoney || this.cheats.noCooldown || this.cheats.infiniteUnitHealth;
  }

  setCheats(patch: Partial<CheatSettings>): void {
    this.cheats = { ...this.cheats, ...patch };
    if (this.isAnyCheatEnabled()) {
      this.cheatsUsedThisRun = true;
    }

    if (this.cheats.noCooldown) {
      for (const id of TOOL_ORDER) {
        this.cooldowns[id] = 0;
      }
    }

    if (this.cheats.infiniteUnitHealth) {
      for (const s of this.structures) {
        if (s.kind === 'turret' || s.kind === 'mortar' || s.kind === 'sniper' || s.kind === 'gate') {
          s.hp = s.maxHp;
          s.underAttackTimer = 0;
        }
      }
      const a = this.agents;
      for (let i = 0; i < a.count; i++) {
        if (a.state[i] === AgentState.Alive && a.kind[i] === AgentKind.Soldier) {
          a.hp[i] = a.maxHp[i];
        }
      }
    }
  }

  resetAllCheats(): void {
    this.cheats = {
      infiniteMoney: false,
      noCooldown: false,
      infiniteUnitHealth: false,
    };
  }

  repairSelectedStructure(): boolean {
    if (this.selectedStructureId === null) return false;
    const s = this.structures.find((item) => item.id === this.selectedStructureId);
    if (!s || s.hp >= s.maxHp) return false;
    const cost = this.getRepairCost(s);
    if (!this.cheats.infiniteMoney) {
      if (this.budget < cost) return false;
      this.budget -= cost;
    }
    s.hp = s.maxHp;
    s.underAttackTimer = 0;
    this.spawnBurst(s.x, s.y, '#34d399', 8, 52);
    this.addCallout(
      s.x,
      s.y - 16,
      this.cheats.infiniteMoney ? 'Repaired (Free)' : `Repaired -$${cost}`,
      '#34d399',
    );
    this.sound.playPlace();
    return true;
  }

  private addCallout(x: number, y: number, text: string, color: string, emphasis = false): void {
    this.callouts.push({ x, y, text, color, life: 0, maxLife: emphasis ? 2.4 : 1.55, emphasis });
  }

  private awardEvacPayout(
    vehicleKind: 'heli' | 'boat',
    boardedCount: number,
    maxCapacity: number,
    x: number,
    y: number,
    aborted = false,
  ): void {
    if (boardedCount <= 0) return;
    const base = boardedCount * EVAC_PAYOUT_PER_CIVILIAN;
    const isFull = !aborted && boardedCount >= maxCapacity;
    const bonus = isFull ? (vehicleKind === 'boat' ? RESCUE_BOAT_FULL_BONUS : MEDEVAC_FULL_BONUS) : 0;
    const total = base + bonus;

    this.budget += total;
    this.evacFundingEarned += total;

    if (aborted) {
      this.addCallout(x, y, `+$${total} EVAC (${boardedCount})`, '#34d399', true);
    } else if (isFull && vehicleKind === 'boat') {
      this.addCallout(x, y, `+$${total} FULL BOAT!`, '#fbbf24', true);
    } else if (isFull) {
      this.addCallout(x, y, `+$${total} FULL CHOPPER!`, '#fbbf24', true);
    } else {
      this.addCallout(x, y, `+$${total} EVAC`, '#34d399', true);
    }
  }

  private rebuildSpatialHash(): void {
    this.spatial.clear();
    const { count, state, x, y } = this.agents;
    for (let i = 0; i < count; i++) {
      if (state[i] === AgentState.Alive) {
        this.spatial.insert(i, x[i], y[i]);
      }
    }
  }

  private recomputeSafeZoneFlow(): void {
    const seeds = this.structures.filter((s) => s.kind === 'safe_zone').map((s) => ({ x: s.x, y: s.y }));
    computeBfsField(this.nav, seeds, this.nav.safeZoneDist);
    this.safeZoneDirty = false;
  }

  private recomputeZombieFlow(): void {
    const seeds: Array<{ x: number; y: number }> = [];
    // Multi-source seed from ALL active Safe Zones AND military units so zombies
    // reliably reroute across long surviving bridges when middle spans are demolished!
    for (let i = 0; i < this.structures.length; i++) {
      const s = this.structures[i];
      if (s.kind === 'safe_zone' || s.kind === 'turret' || s.kind === 'mortar' || s.kind === 'sniper') {
        seeds.push({ x: s.x, y: s.y });
      }
    }
    const { count, state, kind, sheltered, x, y } = this.agents;
    const step = Math.max(1, Math.floor(this.civiliansAlive / 30));
    let seen = 0;
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Civilian) continue;
      if (sheltered[i] === 1) continue;
      if (seen % step === 0) seeds.push({ x: x[i], y: y[i] });
      seen++;
    }
    if (seeds.length === 0) {
      for (let i = 0; i < count; i++) {
        if (state[i] === AgentState.Alive && kind[i] === AgentKind.Civilian) {
          seeds.push({ x: x[i], y: y[i] });
          if (seeds.length >= 16) break;
        }
      }
    }
    computeBfsField(this.nav, seeds, this.nav.zombieTargetDist);
  }

  step(realDt: number): void {
    const clampedRealDt = Math.min(realDt, 0.05);
    this.visualTime += clampedRealDt;
    if (this.screenShake > 0) {
      this.screenShake = Math.max(0, this.screenShake - clampedRealDt * 24);
    }

    // Bridge detonation charges can count down even during Prep if armed, or during Active
    if (this.phase === 'PREP' || (this.phase === 'ACTIVE' && this.speed === 0)) {
      if (this.phase === 'PREP') {
        this.updateBridgeDemolitions(clampedRealDt);
      }
      this.updateEffectsOnly(clampedRealDt * 0.6);
      return;
    }

    if (this.phase !== 'ACTIVE') {
      this.updateEffectsOnly(clampedRealDt * 0.6);
      return;
    }

    const subSteps = this.speed;
    for (let s = 0; s < subSteps; s++) {
      this.stepSimulation(clampedRealDt);
      if (this.phase !== 'ACTIVE') break;
    }
  }

  private stepSimulation(dt: number): void {
    this.elapsedSeconds += dt;

    if (this.cheats.noCooldown) {
      for (const id of TOOL_ORDER) {
        this.cooldowns[id] = 0;
      }
    } else {
      for (const id of TOOL_ORDER) {
        if (this.cooldowns[id] > 0) {
          this.cooldowns[id] = Math.max(0, this.cooldowns[id] - dt);
        }
      }
    }

    this.economyAccum += PASSIVE_INCOME_PER_SEC * dt;
    if (this.economyAccum >= 1) {
      const whole = Math.floor(this.economyAccum);
      this.budget += whole;
      this.economyAccum -= whole;
    }

    if (this.safeZoneDirty) this.recomputeSafeZoneFlow();

    this.zombieFlowTimer += dt;
    if (this.zombieFlowTimer >= 0.72) {
      this.zombieFlowTimer = 0;
      this.recomputeZombieFlow();
    }

    this.updateSecondaryVectors(dt);
    this.flushWaveQueue(8);
    this.updateBridgeDemolitions(dt);
    this.updateFireTerrain(dt);

    this.rebuildSpatialHash();
    this.updateParatrooperSquads(dt);
    this.updateAgents(dt);
    this.updateStructures(dt);
    this.updateMortarShells(dt);
    this.updateAirstrikes(dt);
    this.updateNapalmRuns(dt);
    this.updateDelayedBombs(dt);
    this.updateHelicopters(dt);
    this.updateAc130s(dt);
    this.updateTransports(dt);
    this.updateMedevacs(dt);
    this.updateRescueBoats(dt);
    this.updateGunboats(dt);
    this.updateEffectsOnly(dt);
    this.updateCounts();

    const queued = this.getQueuedZombieCount();

    if (this.mode === 'endless') {
      const safeZonesLeft = this.structures.some((s) => s.kind === 'safe_zone');
      if (this.endlessLost >= ENDLESS_COLLAPSE_LIMIT || (this.civiliansAlive === 0 && !safeZonesLeft)) {
        this.phase = 'DEFEAT';
        this.sound.playOutcome(false);
      } else if (
        this.zombiesAlive === 0 &&
        queued === 0 &&
        this.civiliansInfected === 0 &&
        this.activeVectors.length === 0
      ) {
        if (this.waveBreatherTimer <= 0) {
          this.waveBreatherTimer = 5.0;
          this.wavesCleared = Math.max(this.wavesCleared + 1, this.wave);
          const stipend = 85 + Math.min(80, this.wavesCleared * 10);
          this.budget += stipend;
          this.addCallout(this.map.width * 0.5, 110, `Wave ${this.wavesCleared} cleared · +$${stipend}`, '#10b981');
          this.nextHighwayIncursionAt = Math.min(this.nextHighwayIncursionAt, this.elapsedSeconds + 3.0);
        }
      }
      if (this.waveBreatherTimer > 0) this.waveBreatherTimer -= dt;
    } else {
      // Campaign win / lose conditions (evacuated civilians count as saved)
      if (this.civiliansAlive + this.rescuedCount === 0) {
        this.phase = 'DEFEAT';
        this.sound.playOutcome(false);
      } else if (
        this.zombiesAlive === 0 &&
        queued === 0 &&
        this.civiliansInfected === 0 &&
        this.activeVectors.length === 0
      ) {
        this.phase = 'VICTORY';
        this.sound.playOutcome(true);
      }
    }
  }

  private pickSafeRefugeeEntry() {
    const entries = this.map.entryPoints;
    if (entries.length === 0) return null;

    // Collect active zombie wave warning locations + active wave queue origins
    const threatPoints: Array<{ x: number; y: number }> = [];
    for (const v of this.activeVectors) {
      if (v.kind === 'highway' || v.kind === 'sleeper') {
        threatPoints.push({ x: v.x, y: v.y });
      }
    }
    for (const q of this.waveQueue) {
      threatPoints.push({ x: q.x, y: q.y });
    }
    // Also sample a few active zombies so refugees avoid already-overrun edges
    const a = this.agents;
    let sampled = 0;
    for (let i = 0; i < a.count && sampled < 18; i += 7) {
      if (a.state[i] === AgentState.Alive && a.kind[i] === AgentKind.Zombie) {
        threatPoints.push({ x: a.x[i], y: a.y[i] });
        sampled++;
      }
    }

    if (threatPoints.length === 0) return this.spawnRng.pick(entries);

    const scored = entries.map((hw) => {
      let minDist = Infinity;
      for (const tp of threatPoints) {
        const d = Math.hypot(hw.x - tp.x, hw.y - tp.y);
        if (d < minDist) minDist = d;
      }
      return { hw, minDist };
    });
    scored.sort((a, b) => b.minDist - a.minDist);
    // Pick randomly among the safest top half of entries
    const poolSize = Math.max(1, Math.min(3, Math.ceil(scored.length * 0.45)));
    return scored[this.spawnRng.int(0, poolSize - 1)].hw;
  }

  private updateSecondaryVectors(dt: number): void {
    // 1. Incoming Refugees in Endless Survival mode — spawn away from active zombie waves
    if (this.mode === 'endless' && this.elapsedSeconds >= this.nextRefugeeAt && this.map.entryPoints.length > 0) {
      const hw = this.pickSafeRefugeeEntry();
      const refugeeCount = this.spawnRng.int(8, 12);
      if (hw && this.getActiveAgentCount() < ENDLESS_ACTIVE_CAP - 15) {
        this.spawnRefugeePack(hw.x, hw.y, refugeeCount, 28);
        this.addCallout(hw.x + hw.dirX * 52, hw.y + hw.dirY * 22, `+${refugeeCount} refugees`, '#67e8f9');
      }
      this.nextRefugeeAt = this.elapsedSeconds + this.spawnRng.range(20, 28);
    }

    // 2. Highway edge incursion warnings (exponential multi-edge scaling in Endless!)
    if (this.elapsedSeconds >= this.nextHighwayIncursionAt && this.map.entryPoints.length > 0) {
      if (this.mode === 'endless') {
        const targetWave = this.nextScheduledWaveNumber++;
        this.wave = Math.max(this.wave, targetWave);
        const totalForWave = Math.round(ENDLESS_WAVE_BASE * Math.pow(ENDLESS_WAVE_GROWTH, targetWave - 1));
        const edgeCount =
          targetWave >= 7 ? 3 : targetWave >= 4 ? 2 : 1;
        const pool = [...this.map.entryPoints];
        const chosen: typeof pool = [];
        for (let k = 0; k < edgeCount && pool.length > 0; k++) {
          const idx = this.spawnRng.int(0, pool.length - 1);
          chosen.push(pool.splice(idx, 1)[0]);
        }
        const perEdge = Math.ceil(totalForWave / Math.max(1, chosen.length));
        for (const hw of chosen) {
          this.activeVectors.push({
            id: this.nextId++,
            kind: 'highway',
            x: hw.x,
            y: hw.y,
            dirX: hw.dirX,
            dirY: hw.dirY,
            label: hw.label,
            countdown: SECONDARY_WARNING_SECONDS,
            maxCountdown: SECONDARY_WARNING_SECONDS,
            zombieCount: perEdge,
            waveNumber: targetWave,
          });
          this.addCallout(hw.x + hw.dirX * 54, hw.y + hw.dirY * 24, `Wave ${targetWave} · 15s`, '#f43f5e');
        }
        this.sound.playRadarPing();
        // Tightening inter-wave delay down to 14s relentless assault
        const nextDelay = Math.max(14, 42 - (targetWave - 1) * 3.8);
        this.nextHighwayIncursionAt = this.elapsedSeconds + nextDelay;
      } else {
        const hw = this.spawnRng.pick(this.map.entryPoints);
        const count = 20 + Math.min(26, Math.floor(this.elapsedSeconds / 28) * 4);
        this.activeVectors.push({
          id: this.nextId++,
          kind: 'highway',
          x: hw.x,
          y: hw.y,
          dirX: hw.dirX,
          dirY: hw.dirY,
          label: hw.label,
          countdown: SECONDARY_WARNING_SECONDS,
          maxCountdown: SECONDARY_WARNING_SECONDS,
          zombieCount: count,
        });
        this.addCallout(hw.x + hw.dirX * 48, hw.y + hw.dirY * 24, `Incursion in 15s`, '#f43f5e');
        this.sound.playRadarPing();
        this.nextHighwayIncursionAt = this.elapsedSeconds + this.spawnRng.range(42, 54);
      }
    }

    // 3. One-time sleeper cluster in a dense civilian district
    if (!this.sleeperTriggered && this.elapsedSeconds >= this.sleeperTriggerAt && this.civiliansAlive > 30) {
      this.sleeperTriggered = true;
      const safeZones = this.structures.filter((s) => s.kind === 'safe_zone');
      let bestCluster = this.map.populationClusters[0];
      let bestScore = -1;
      for (const c of this.map.populationClusters) {
        if (!isPointWalkable(c.x, c.y, this.map)) continue;
        let minSzDist = 9999;
        for (const sz of safeZones) {
          minSzDist = Math.min(minSzDist, Math.hypot(c.x - sz.x, c.y - sz.y));
        }
        const score = Math.min(minSzDist, 600) + this.spawnRng.range(0, 120);
        if (score > bestScore) {
          bestScore = score;
          bestCluster = c;
        }
      }
      if (bestCluster) {
        this.activeVectors.push({
          id: this.nextId++,
          kind: 'sleeper',
          x: bestCluster.x,
          y: bestCluster.y,
          dirX: 0,
          dirY: 0,
          label: 'Sleeper Cluster',
          countdown: SECONDARY_WARNING_SECONDS,
          maxCountdown: SECONDARY_WARNING_SECONDS,
          zombieCount: this.mode === 'endless' ? 14 : 12,
        });
        this.addCallout(bestCluster.x, bestCluster.y - 26, 'Sleeper Alert · 15s', '#fbbf24');
        this.sound.playRadarPing();
      }
    }

    // 4. Tick countdowns & spawn waves into overflow-safe queue
    for (let i = this.activeVectors.length - 1; i >= 0; i--) {
      const vec = this.activeVectors[i];
      vec.countdown -= dt;
      if (vec.countdown <= 0) {
        const wNum = vec.waveNumber ?? this.wave;
        const hpScale = this.mode === 'endless' ? 1 + Math.min(1.5, (wNum - 1) * 0.09) : 1;
        this.spawnZombiePack(vec.x, vec.y, vec.zombieCount, vec.kind === 'highway' ? 34 : 38, hpScale, wNum);
        this.blasts.push({
          x: vec.x,
          y: vec.y,
          radius: 75,
          life: 0,
          maxLife: 0.9,
          color: vec.kind === 'highway' ? '#ef4444' : '#f59e0b',
          filled: false,
        });
        this.addCallout(
          vec.x + vec.dirX * 38,
          vec.y - 12,
          vec.kind === 'highway' ? `Wave ${wNum} breach!` : `Sleeper emerged!`,
          '#ef4444',
        );
        this.sound.playAlarmStart();
        this.activeVectors.splice(i, 1);
      }
    }
  }

  private updateBridgeDemolitions(dt: number): void {
    let anyDetonating = false;
    for (const b of this.map.bridges) {
      if (b.status !== 'detonating') continue;
      anyDetonating = true;
      b.detonateTimer -= dt;
      if (b.detonateTimer <= 0) {
        this.executeBridgeDemolition(b);
      }
    }
    if (anyDetonating) {
      this.chargeBeepAccum += dt;
      if (this.chargeBeepAccum >= 0.45) {
        this.chargeBeepAccum = 0;
        this.sound.playChargeTick();
      }
    }
  }

  private executeBridgeDemolition(bridge: BridgeSegment): void {
    // Chain explosions visually along the entire span
    for (let i = 0; i <= 4; i++) {
      const t = i / 4;
      const bx = bridge.x1 + (bridge.x2 - bridge.x1) * t;
      const by = bridge.y1 + (bridge.y2 - bridge.y1) * t;
      this.blasts.push({ x: bx, y: by, radius: 52, life: 0, maxLife: 0.72, color: '#f97316', filled: true });
      this.blasts.push({ x: bx, y: by, radius: 68, life: 0, maxLife: 0.9, color: '#fde68a', filled: false });
      this.spawnBurst(bx, by, '#cbd5e1', 10, 110);
      this.spawnBurst(bx, by, '#fb923c', 12, 130);
    }
    this.screenShake = 12;
    this.sound.playExplosion(true);

    // Kill EVERY zombie, civilian, and soldier caught on the bridge polygon
    const a = this.agents;
    let civKills = 0;
    let zomKills = 0;
    for (let i = 0; i < a.count; i++) {
      if (a.state[i] !== AgentState.Alive) continue;
      const ax = a.x[i];
      const ay = a.y[i];
      if (Math.abs(ax - bridge.cx) > bridge.length * 0.65 && Math.abs(ay - bridge.cy) > bridge.length * 0.65) {
        continue;
      }
      if (isPointInPolygon(ax, ay, bridge.polygon)) {
        if (a.kind[i] === AgentKind.Zombie) {
          a.state[i] = AgentState.Dead;
          this.zombiesEliminated++;
          this.budget += getZombieBounty(this.mode, this.wave);
          zomKills++;
        } else if (a.kind[i] === AgentKind.Civilian) {
          a.state[i] = AgentState.Dead;
          this.collateralCasualties++;
          this.endlessLost++;
          civKills++;
        } else {
          a.state[i] = AgentState.Dead;
        }
      }
    }

    // Remove any Road Gates standing on the demolished bridge
    for (let i = this.structures.length - 1; i >= 0; i--) {
      const s = this.structures[i];
      if (s.bridgeId === bridge.id || (s.kind === 'gate' && isPointInPolygon(s.x, s.y, bridge.polygon))) {
        if (this.selectedStructureId === s.id) this.selectedStructureId = null;
        this.structures.splice(i, 1);
      }
    }

    // Flip BRIDGE -> WATER in 6px terrain grid & sync NavGrid + flow fields
    demolishBridgeOnGrids(this.map, this.nav, bridge);
    this.recomputeSafeZoneFlow();
    this.recomputeZombieFlow();
    this.mapDirty = true;

    const note = zomKills > 0 ? `${bridge.name} dropped · ${zomKills} killed` : `${bridge.name} severed`;
    this.addCallout(bridge.cx, bridge.cy - 22, note, '#f97316');
    if (civKills > 0) {
      this.addCallout(bridge.cx, bridge.cy - 6, `-${civKills} collateral`, '#f43f5e');
    }
  }

  private updateFireTerrain(dt: number): void {
    const fire = this.map.terrain.fireTimer;
    for (let i = 0; i < fire.length; i++) {
      if (fire[i] > 0) {
        fire[i] = Math.max(0, fire[i] - dt);
      }
    }

    for (let i = this.firePatches.length - 1; i >= 0; i--) {
      this.firePatches[i].life += dt;
      if (this.firePatches[i].life >= this.firePatches[i].maxLife) {
        this.firePatches.splice(i, 1);
      }
    }

    if (this.firePatches.length > 0) {
      this.fireParticleAccum += dt;
      if (this.fireParticleAccum >= 0.065) {
        this.fireParticleAccum = 0;
        const pCount = Math.min(4, this.firePatches.length);
        for (let k = 0; k < pCount; k++) {
          const patch = this.firePatches[Math.floor(Math.random() * this.firePatches.length)];
          const ang = Math.random() * Math.PI * 2;
          const r = Math.random() * patch.radius * 0.85;
          const fx = patch.x + Math.cos(ang) * r;
          const fy = patch.y + Math.sin(ang) * r;
          if (this.particles.length < 320) {
            // Flame ember
            this.particles.push({
              x: fx,
              y: fy,
              vx: (Math.random() - 0.5) * 14,
              vy: -18 - Math.random() * 24,
              size: 2.2 + Math.random() * 2.5,
              color: Math.random() > 0.35 ? '#fb923c' : '#fde047',
              life: 0,
              maxLife: 0.35 + Math.random() * 0.25,
            });
            // Smoke puff
            if (Math.random() < 0.45) {
              this.particles.push({
                x: fx,
                y: fy - 4,
                vx: (Math.random() - 0.5) * 10,
                vy: -24 - Math.random() * 16,
                size: 4.5 + Math.random() * 3.5,
                color: '#334155',
                life: 0,
                maxLife: 0.75 + Math.random() * 0.35,
              });
            }
          }
        }
      }
    }
  }

  private updateAgents(dt: number): void {
    const a = this.agents;
    const { count } = a;
    const terrain = this.map.terrain;
    const tCols = terrain.cols;
    const tCs = terrain.cellSize;
    const safeZones = this.structures.filter((s) => s.kind === 'safe_zone');
    for (let z = 0; z < safeZones.length; z++) {
      safeZones[z].waitingCount = 0;
      safeZones[z].maxWaitTimer = 0;
    }
    const gates = this.structures.filter((s) => s.kind === 'gate');
    for (let g = 0; g < gates.length; g++) {
      gates[g].frontHitTimer = Math.max(0, (gates[g].frontHitTimer ?? 0) - dt);
    }
    const gateAttackers = new Map<number, Array<{ dist: number; dmgMult: number; x: number; y: number }>>();
    const militaryUnits = this.structures.filter(
      (s) => s.kind === 'turret' || s.kind === 'mortar' || s.kind === 'sniper',
    );
    const landedSquads: ParatrooperSquad[] = [];
    for (let q = 0; q < this.paratrooperSquads.length; q++) {
      const sq = this.paratrooperSquads[q];
      if (sq.memberIndices.some((idx) => a.state[idx] === AgentState.Alive && a.dropTimer[idx] <= 0)) {
        landedSquads.push(sq);
      }
    }
    const soldierSquadMap = new Map<number, { sq: ParatrooperSquad; slot: number }>();
    for (let q = 0; q < this.paratrooperSquads.length; q++) {
      const sq = this.paratrooperSquads[q];
      for (let m = 0; m < sq.memberIndices.length; m++) {
        soldierSquadMap.set(sq.memberIndices[m], { sq, slot: m });
      }
    }

    for (let i = 0; i < count; i++) {
      if (a.state[i] !== AgentState.Alive) continue;

      const kind = a.kind[i];
      const x = a.x[i];
      const y = a.y[i];

      if (a.dropTimer[i] > 0) {
        a.dropTimer[i] = Math.max(0, a.dropTimer[i] - dt);
        continue;
      }

      // O(1) terrain lookup for road speed bonus & napalm burn damage!
      const tcx = Math.max(0, Math.min(tCols - 1, Math.floor(x / tCs)));
      const tcy = Math.max(0, Math.min(terrain.rows - 1, Math.floor(y / tCs)));
      const tIdx = tcy * tCols + tcx;
      const cell = terrain.cells[tIdx] as TerrainCell;
      const speedMult =
        cell === TerrainCell.Road || cell === TerrainCell.Bridge || cell === TerrainCell.Pier
          ? ROAD_SPEED_BONUS
          : cell === TerrainCell.Sand
            ? SAND_SPEED_MULT
            : 1.0;

      if (terrain.fireTimer[tIdx] > 0) {
        if (kind === AgentKind.Zombie) {
          a.hp[i] -= 130 * dt;
          if (a.hp[i] <= 0) {
            a.state[i] = AgentState.Dead;
            this.zombiesEliminated++;
            this.budget += getZombieBounty(this.mode, this.wave);
            this.spawnBurst(x, y, '#fb923c', 3, 40);
            continue;
          }
        } else if (kind === AgentKind.Civilian) {
          a.hp[i] -= 65 * dt;
          if (a.hp[i] <= 0) {
            a.state[i] = AgentState.Dead;
            this.collateralCasualties++;
            this.endlessLost++;
            this.spawnBurst(x, y, '#67e8f9', 2, 30);
            continue;
          }
        }
      }

      if (kind === AgentKind.Civilian) {
        let inZone = false;
        let zoneX = 0;
        let zoneY = 0;
        let zoneObj: TacticalStructure | null = null;
        for (let z = 0; z < safeZones.length; z++) {
          const sz = safeZones[z];
          if (Math.hypot(x - sz.x, y - sz.y) < sz.radius - 6) {
            inZone = true;
            zoneX = sz.x;
            zoneY = sz.y;
            zoneObj = sz;
            break;
          }
        }
        a.sheltered[i] = inZone ? 1 : 0;

        // Track wait timers inside Safe Zones for batched Medevac Helicopter extraction
        if (inZone && zoneObj && a.infectionTimer[i] === 0) {
          a.evacTimer[i] += dt;
          zoneObj.waitingCount = (zoneObj.waitingCount ?? 0) + 1;
          zoneObj.maxWaitTimer = Math.max(zoneObj.maxWaitTimer ?? 0, a.evacTimer[i]);
        } else {
          a.evacTimer[i] = 0;
        }

        if (a.infectionTimer[i] > 0) {
          a.infectionTimer[i] -= dt;
          if (a.infectionTimer[i] <= 0) {
            a.kind[i] = AgentKind.Zombie;
            a.variant[i] = ZombieVariant.Walker;
            a.hp[i] = ZOMBIE_WALKER_HP;
            a.maxHp[i] = ZOMBIE_WALKER_HP;
            a.infectionTimer[i] = 0;
            a.sheltered[i] = 0;
            a.evacTimer[i] = 0;
            a.stuckTimer[i] = 0;
            a.unstuckTimer[i] = 0;
            this.endlessLost++;
            this.blasts.push({ x, y, radius: 18, life: 0, maxLife: 0.35, color: '#a3e635', filled: false });
            this.sound.playInfection();
            continue;
          }
        }

        let fleeX = 0;
        let fleeY = 0;
        let sepX = 0;
        let sepY = 0;
        let threatCount = 0;
        const senseRadius = inZone ? 24 : 88;

        this.spatial.query(x, y, senseRadius, (j) => {
          if (j === i || a.state[j] !== AgentState.Alive) return;
          const dx = x - a.x[j];
          const dy = y - a.y[j];
          const dSq = dx * dx + dy * dy;
          if (dSq < 0.0001) return;

          if (a.kind[j] === AgentKind.Zombie) {
            if (!inZone && dSq < senseRadius * senseRadius) {
              const d = Math.sqrt(dSq);
              const w = (senseRadius - d) / senseRadius;
              fleeX += (dx / d) * w * 2.2;
              fleeY += (dy / d) * w * 2.2;
              threatCount++;
            }
          } else if (dSq < 196) {
            const d = Math.sqrt(dSq);
            const push = (14 - d) / 14;
            sepX += (dx / d) * push;
            sepY += (dy / d) * push;
          }
        });

        let moveX = 0;
        let moveY = 0;
        let maxSpeed = 30;

        if (inZone) {
          const cx = zoneX - x;
          const cy = zoneY - y;
          const cd = Math.hypot(cx, cy);
          if (cd > 16) {
            moveX += (cx / cd) * 0.45;
            moveY += (cy / cd) * 0.45;
          }
          moveX += sepX * 0.9;
          moveY += sepY * 0.9;
          maxSpeed = 20;
        } else if (threatCount > 0) {
          moveX = fleeX + sepX * 0.65;
          moveY = fleeY + sepY * 0.65;
          if (safeZones.length > 0 && sampleFlowGradient(this.nav, this.nav.safeZoneDist, x, y, this.flowScratch)) {
            moveX += this.flowScratch.dx * 0.85;
            moveY += this.flowScratch.dy * 0.85;
          }
          maxSpeed = CIVILIAN_FLEE_SPEED;
        } else if (safeZones.length > 0 && sampleFlowGradient(this.nav, this.nav.safeZoneDist, x, y, this.flowScratch)) {
          moveX = this.flowScratch.dx + sepX * 0.7;
          moveY = this.flowScratch.dy + sepY * 0.7;
          maxSpeed = 38;
        } else {
          a.phase[i] += dt * (Math.random() - 0.5) * 1.8;
          moveX = Math.cos(a.phase[i]) * 0.35 + sepX * 0.8;
          moveY = Math.sin(a.phase[i]) * 0.35 + sepY * 0.8;
          maxSpeed = 16;
        }

        // Apply unstuck recovery tangent override if active
        const isNavigatingCiv = !inZone && (threatCount > 0 || safeZones.length > 0);
        if (a.unstuckTimer[i] > 0) {
          a.unstuckTimer[i] -= dt;
          moveX = a.unstuckDirX[i] + moveX * 0.25;
          moveY = a.unstuckDirY[i] + moveY * 0.25;
          maxSpeed = Math.max(maxSpeed, 40);
        }

        // Check if boosted by a nearby Paratrooper squad anchor "Move Fast" rally aura (best active tier wins)
        let rallyMult = 1.0;
        if (!inZone && landedSquads.length > 0) {
          for (let ls = 0; ls < landedSquads.length; ls++) {
            const sq = landedSquads[ls];
            const rdx = x - sq.anchorX;
            const rdy = y - sq.anchorY;
            if (rdx * rdx + rdy * rdy <= sq.rallyRadius * sq.rallyRadius) {
              if (sq.rallySpeedMult > rallyMult) rallyMult = sq.rallySpeedMult;
            }
          }
        }
        a.rallied[i] = rallyMult > 1.0 ? 1 : 0;

        const mLen = Math.hypot(moveX, moveY);
        if (mLen > 0.01) {
          const spd = maxSpeed * speedMult * rallyMult;
          a.vx[i] += (((moveX / mLen) * Math.min(1, mLen) * spd) - a.vx[i]) * Math.min(1, dt * 6);
          a.vy[i] += (((moveY / mLen) * Math.min(1, mLen) * spd) - a.vy[i]) * Math.min(1, dt * 6);
        } else {
          a.vx[i] *= 0.86;
          a.vy[i] *= 0.86;
        }

        this.integrateAgentPosition(i, dt, false, gates, 1, gateAttackers);
        this.updateStuckRecovery(i, dt, isNavigatingCiv);
      } else if (kind === AgentKind.Zombie) {
        const variant = a.variant[i] as ZombieVariant;
        const dmgMult = variant === ZombieVariant.Brute ? 4 : 1;
        const variantBaseSpeed =
          variant === ZombieVariant.Sprinter
            ? ZOMBIE_SPRINTER_SPEED
            : variant === ZombieVariant.Brute
              ? ZOMBIE_BRUTE_SPEED
              : ZOMBIE_WALKER_SPEED;

        let bestTarget = -1;
        let bestDistSq = 140 * 140;
        let sepX = 0;
        let sepY = 0;

        this.spatial.query(x, y, 140, (j) => {
          if (j === i || a.state[j] !== AgentState.Alive) return;
          const dx = a.x[j] - x;
          const dy = a.y[j] - y;
          const dSq = dx * dx + dy * dy;
          const otherKind = a.kind[j];

          if (otherKind === AgentKind.Zombie) {
            if (dSq < 196 && dSq > 0.0001) {
              const d = Math.sqrt(dSq);
              const push = (14 - d) / 14;
              sepX -= (dx / d) * push * 0.9;
              sepY -= (dy / d) * push * 0.9;
            }
          } else {
            if (otherKind === AgentKind.Civilian && a.sheltered[j] === 1 && dSq > 55 * 55) return;
            const weightSq = otherKind === AgentKind.Soldier ? dSq * 0.72 : dSq;
            if (weightSq < bestDistSq) {
              bestDistSq = weightSq;
              bestTarget = j;
            }
          }
        });

        // Safe zone perimeter assault (validated pushback so zombies are never pushed into buildings/water)
        let hittingPerimeter = false;
        for (let z = 0; z < safeZones.length; z++) {
          const sz = safeZones[z];
          const dx = x - sz.x;
          const dy = y - sz.y;
          const dist = Math.hypot(dx, dy);
          if (dist < sz.radius + 8) {
            if (dist > 0.1) {
              const px = sz.x + (dx / dist) * (sz.radius + 5);
              const py = sz.y + (dy / dist) * (sz.radius + 5);
              if (isPointWalkableWithRadius(px, py, this.map, 3.2)) {
                a.x[i] = px;
                a.y[i] = py;
              }
            }
            sz.hp -= 14 * dmgMult * dt;
            sz.underAttackTimer = 0.25;
            hittingPerimeter = true;
            if (sz.hp <= 0) {
              this.destroyStructure(sz, true);
              this.safeZoneDirty = true;
              this.addCallout(sz.x, sz.y - 12, 'Safe Zone breached!', '#ef4444');
            }
            break;
          }
        }

        if (hittingPerimeter) {
          a.vx[i] *= 0.4;
          a.vy[i] *= 0.4;
          a.stuckTimer[i] = 0;
          continue;
        }

        // Destructible military unit aggro & melee assault (Turret / Mortar / Sniper)
        let targetUnit: TacticalStructure | null = null;
        let bestUnitDist = 86;
        for (let u = 0; u < militaryUnits.length; u++) {
          const unit = militaryUnits[u];
          if (unit.hp <= 0) continue;
          const d = Math.hypot(unit.x - x, unit.y - y);
          if (d < bestUnitDist && hasLineOfSight(terrain, x, y, unit.x, unit.y)) {
            bestUnitDist = d;
            targetUnit = unit;
          }
        }

        let attackingUnit = false;
        if (targetUnit && bestUnitDist < 19) {
          if (!this.cheats.infiniteUnitHealth) {
            targetUnit.hp -= 19 * dmgMult * dt;
            targetUnit.underAttackTimer = 0.25;
            if (targetUnit.hp <= 0) {
              const label =
                targetUnit.kind === 'turret'
                  ? 'Turret destroyed!'
                  : targetUnit.kind === 'mortar'
                    ? 'Mortar destroyed!'
                    : 'Sniper destroyed!';
              this.destroyStructure(targetUnit, true);
              this.addCallout(targetUnit.x, targetUnit.y - 14, label, '#f43f5e');
            }
          }
          attackingUnit = true;
          a.vx[i] *= 0.35;
          a.vy[i] *= 0.35;
          a.stuckTimer[i] = 0;
          continue;
        }

        let moveX = 0;
        let moveY = 0;
        let baseSpeed = variantBaseSpeed;

        if (targetUnit && (bestTarget === -1 || bestUnitDist * bestUnitDist < bestDistSq * 1.15)) {
          if (bestUnitDist < 90 && hasClearWalkableLine(terrain, x, y, targetUnit.x, targetUnit.y)) {
            const dx = targetUnit.x - x;
            const dy = targetUnit.y - y;
            const d = bestUnitDist || 1;
            moveX = dx / d + sepX * 0.55;
            moveY = dy / d + sepY * 0.55;
          } else if (sampleFlowGradient(this.nav, this.nav.zombieTargetDist, x, y, this.flowScratch)) {
            moveX = this.flowScratch.dx + sepX * 0.8;
            moveY = this.flowScratch.dy + sepY * 0.8;
            baseSpeed = variantBaseSpeed * 0.96;
          }
        } else if (bestTarget !== -1) {
          const tx = a.x[bestTarget];
          const ty = a.y[bestTarget];
          const dx = tx - x;
          const dy = ty - y;
          const dist = Math.hypot(dx, dy) || 1;

          if (dist < 11.5) {
            if (a.kind[bestTarget] === AgentKind.Civilian) {
              if (a.sheltered[bestTarget] === 0 && a.infectionTimer[bestTarget] === 0) {
                a.infectionTimer[bestTarget] = INFECTION_DURATION;
                this.spawnBurst(tx, ty, '#a3e635', 3, 28);
              }
            } else if (a.kind[bestTarget] === AgentKind.Soldier) {
              if (!this.cheats.infiniteUnitHealth) {
                a.hp[bestTarget] -= 28 * dmgMult * dt;
                if (a.hp[bestTarget] <= 0) {
                  a.state[bestTarget] = AgentState.Dead;
                  this.spawnBurst(tx, ty, '#f59e0b', 5, 42);
                }
              }
            }
          }

          // Strict anti-shoreline rule: ONLY direct-chase within 90px with zero WATER or BUILDING between!
          if (dist < 90 && hasClearWalkableLine(terrain, x, y, tx, ty)) {
            moveX = dx / dist + sepX;
            moveY = dy / dist + sepY;
          } else if (sampleFlowGradient(this.nav, this.nav.zombieTargetDist, x, y, this.flowScratch)) {
            moveX = this.flowScratch.dx + sepX * 0.8;
            moveY = this.flowScratch.dy + sepY * 0.8;
            baseSpeed = variantBaseSpeed * 0.96;
          } else if (hasClearWalkableLine(terrain, x, y, tx, ty)) {
            moveX = dx / dist + sepX;
            moveY = dy / dist + sepY;
            baseSpeed = variantBaseSpeed * 0.88;
          }
        } else if (sampleFlowGradient(this.nav, this.nav.zombieTargetDist, x, y, this.flowScratch)) {
          moveX = this.flowScratch.dx + sepX * 0.85;
          moveY = this.flowScratch.dy + sepY * 0.85;
          baseSpeed = variantBaseSpeed * 0.96;
        } else {
          a.phase[i] += dt * (Math.random() - 0.5) * 2;
          moveX = Math.cos(a.phase[i]) * 0.5 + sepX;
          moveY = Math.sin(a.phase[i]) * 0.5 + sepY;
          baseSpeed = variantBaseSpeed * 0.65;
        }

        // Gentle road-attraction nudge when off-road so hordes naturally funnel down streets & piers
        if (cell === TerrainCell.Sidewalk) {
          const probe = 15;
          let rx = 0;
          let ry = 0;
          const east = sampleTerrainCell(terrain, x + probe, y);
          const west = sampleTerrainCell(terrain, x - probe, y);
          const south = sampleTerrainCell(terrain, x, y + probe);
          const north = sampleTerrainCell(terrain, x, y - probe);
          if (east === TerrainCell.Road || east === TerrainCell.Pier) rx += 0.32;
          if (west === TerrainCell.Road || west === TerrainCell.Pier) rx -= 0.32;
          if (south === TerrainCell.Road || south === TerrainCell.Pier) ry += 0.32;
          if (north === TerrainCell.Road || north === TerrainCell.Pier) ry -= 0.32;
          moveX += rx;
          moveY += ry;
        }

        // Apply unstuck recovery tangent override if active
        if (a.unstuckTimer[i] > 0) {
          a.unstuckTimer[i] -= dt;
          moveX = a.unstuckDirX[i] + moveX * 0.22;
          moveY = a.unstuckDirY[i] + moveY * 0.22;
        }

        const mLen = Math.hypot(moveX, moveY);
        if (mLen > 0.01) {
          const spd = baseSpeed * speedMult;
          a.vx[i] += ((moveX / mLen) * spd - a.vx[i]) * Math.min(1, dt * 7);
          a.vy[i] += ((moveY / mLen) * spd - a.vy[i]) * Math.min(1, dt * 7);
        }

        const gateDmgMult = variant === ZombieVariant.Brute ? GATE_BRUTE_MULT : 1;
        const blockedByGate = this.integrateAgentPosition(i, dt, true, gates, gateDmgMult, gateAttackers);
        this.updateStuckRecovery(i, dt, !blockedByGate && !attackingUnit);
      } else if (kind === AgentKind.Soldier) {
        a.cooldown[i] = Math.max(0, a.cooldown[i] - dt);
        let nearestZ = -1;
        let nearestDistSq = 128 * 128;
        let sepX = 0;
        let sepY = 0;

        this.spatial.query(x, y, 128, (j) => {
          if (j === i || a.state[j] !== AgentState.Alive) return;
          const dx = a.x[j] - x;
          const dy = a.y[j] - y;
          const dSq = dx * dx + dy * dy;
          const otherKind = a.kind[j];
          if (otherKind === AgentKind.Zombie) {
            if (dSq < nearestDistSq && hasLineOfSight(terrain, x, y, a.x[j], a.y[j])) {
              nearestDistSq = dSq;
              nearestZ = j;
            }
          } else if (otherKind === AgentKind.Soldier && dSq < 196 && dSq > 0.001) {
            const d = Math.sqrt(dSq);
            sepX -= (dx / d) * ((14 - d) / 14);
            sepY -= (dy / d) * ((14 - d) / 14);
          }
        });

        const assign = soldierSquadMap.get(i);
        const sqDamage = assign ? assign.sq.damage : PARA_STANDARD_DMG;
        const tracerColor = assign?.sq.tier === 'elite' ? '#34d399' : '#4ade80';
        const squadSpeed = assign ? assign.sq.moveSpeed : PARA_STANDARD_SPEED;

        // Fire continuously at closest visible zombie while moving in formation
        if (nearestZ !== -1 && a.cooldown[i] <= 0) {
          const tx = a.x[nearestZ];
          const ty = a.y[nearestZ];
          a.cooldown[i] = 0.4;
          this.tracers.push({ x1: x, y1: y, x2: tx, y2: ty, color: tracerColor, width: assign?.sq.tier === 'elite' ? 1.8 : 1.5, life: 0, maxLife: 0.09 });
          this.damageZombie(nearestZ, sqDamage, false);
          this.sound.playTurret();
        }

        // Maintain cohesive formation around the squad anchor with dynamic corridor compression
        let vx = sepX * 14;
        let vy = sepY * 14;
        if (assign) {
          const { sq, slot } = assign;
          const off = sq.offsets[slot] ?? { x: 0, y: 0 };
          let goalX = sq.anchorX;
          let goalY = sq.anchorY;
          const compressScales = [1.0, 0.7, 0.45, 0.2, 0.0];
          for (let s = 0; s < compressScales.length; s++) {
            const sc = compressScales[s];
            const candX = sq.anchorX + off.x * sc;
            const candY = sq.anchorY + off.y * sc;
            if (isPointWalkableWithRadius(candX, candY, this.map, 3.0)) {
              goalX = candX;
              goalY = candY;
              break;
            }
          }
          const gdx = goalX - x;
          const gdy = goalY - y;
          const gDist = Math.hypot(gdx, gdy);
          if (gDist > 2.5) {
            const catchup = gDist > 28 ? squadSpeed * 1.48 : Math.min(squadSpeed * 1.15, gDist * 3.2);
            vx = (gdx / gDist) * catchup + sepX * 12;
            vy = (gdy / gDist) * catchup + sepY * 12;
          }
        }

        a.vx[i] = vx;
        a.vy[i] = vy;
        this.integrateAgentPosition(i, dt, false, gates, 1, gateAttackers);
      }
    }

    // Resolve Road Gate front-row damage cap (max 5 closest zombies pushing each tick)
    for (const [gateId, attackers] of gateAttackers.entries()) {
      const gate = gates.find((g) => g.id === gateId);
      if (!gate || gate.hp <= 0 || attackers.length === 0) continue;
      attackers.sort((p, q) => p.dist - q.dist);
      const cap = Math.min(GATE_MAX_ATTACKERS, attackers.length);
      let totalDmg = 0;
      for (let k = 0; k < cap; k++) {
        totalDmg += GATE_WALKER_DPS * attackers[k].dmgMult * dt;
      }
      if (!this.cheats.infiniteUnitHealth) {
        gate.hp -= totalDmg;
        gate.underAttackTimer = 0.25;
      }
      gate.frontHitX = attackers[0].x;
      gate.frontHitY = attackers[0].y;
      gate.frontHitTimer = 0.24;
      if (Math.random() < 0.28 && this.particles.length < MAX_ACTIVE_PARTICLES) {
        this.particles.push({
          x: attackers[0].x,
          y: attackers[0].y,
          vx: (Math.random() - 0.5) * 48,
          vy: (Math.random() - 0.5) * 48,
          size: 1.8 + Math.random() * 1.4,
          color: Math.random() < 0.5 ? '#fde047' : '#38bdf8',
          life: 0,
          maxLife: 0.22,
        });
      }
      if (!this.cheats.infiniteUnitHealth && gate.hp <= 0) {
        this.destroyStructure(gate, true);
        this.addCallout(gate.x, gate.y - 12, 'Gate breached!', '#f43f5e');
      }
    }
  }

  /**
   * Stuck Detector & Unstuck Recovery:
   * Checks every 1.0s; if an active agent moved < 3px while trying to navigate,
   * nudges it toward the nearest walkable ROAD cell in a 3-cell radius and picks
   * a randomized tangent direction so it clears sharp building corners cleanly.
   */
  private updateStuckRecovery(i: number, dt: number, shouldBeMoving: boolean): void {
    const a = this.agents;
    if (!shouldBeMoving) {
      a.stuckTimer[i] = 0;
      a.lastCheckX[i] = a.x[i];
      a.lastCheckY[i] = a.y[i];
      return;
    }

    a.stuckTimer[i] += dt;
    if (a.stuckTimer[i] < 1.0) return;

    const x = a.x[i];
    const y = a.y[i];
    const moved = Math.hypot(x - a.lastCheckX[i], y - a.lastCheckY[i]);
    a.stuckTimer[i] = 0;

    if (moved < 3.0) {
      const roadPt = findNearestWalkableRoadPoint(x, y, this.map, this.nav, 3);
      if (roadPt) {
        const dx = roadPt.x - x;
        const dy = roadPt.y - y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;

        // Safe micro-nudge toward nearest walkable road cell
        const nx = x + ux * Math.min(6, len);
        const ny = y + uy * Math.min(6, len);
        if (isPointWalkableWithRadius(nx, ny, this.map, 3.2)) {
          a.x[i] = nx;
          a.y[i] = ny;
        }

        // Blend road vector with randomized tangent so crowds peel smoothly around corners
        const tangentAngle = Math.atan2(uy, ux) + (this.spawnRng.next() < 0.5 ? -1 : 1) * this.spawnRng.range(0.35, 0.95);
        a.unstuckDirX[i] = Math.cos(tangentAngle);
        a.unstuckDirY[i] = Math.sin(tangentAngle);
        a.unstuckTimer[i] = 0.78;
      } else {
        const randAng = this.spawnRng.range(0, Math.PI * 2);
        a.unstuckDirX[i] = Math.cos(randAng);
        a.unstuckDirY[i] = Math.sin(randAng);
        a.unstuckTimer[i] = 0.65;
      }
    }

    a.lastCheckX[i] = a.x[i];
    a.lastCheckY[i] = a.y[i];
  }

  private integrateAgentPosition(
    i: number,
    dt: number,
    isZombie: boolean,
    gates: TacticalStructure[],
    dmgMult: number,
    gateAttackers: Map<number, Array<{ dist: number; dmgMult: number; x: number; y: number }>>,
  ): boolean {
    const a = this.agents;
    const oldX = a.x[i];
    const oldY = a.y[i];
    let nx = Math.max(12, Math.min(this.map.width - 12, oldX + a.vx[i] * dt));
    let ny = Math.max(12, Math.min(this.map.height - 12, oldY + a.vy[i] * dt));
    let blockedByGate = false;

    if (isZombie && gates.length > 0) {
      for (let g = 0; g < gates.length; g++) {
        const gate = gates[g];
        if (gate.hp <= 0) continue;
        const hw = gate.length * 0.52;
        const gx1 = gate.x - Math.cos(gate.angle) * hw;
        const gy1 = gate.y - Math.sin(gate.angle) * hw;
        const gx2 = gate.x + Math.cos(gate.angle) * hw;
        const gy2 = gate.y + Math.sin(gate.angle) * hw;
        const dist = distancePointToSegment(nx, ny, gx1, gy1, gx2, gy2);
        if (dist < gate.thickness * 0.5 + 6) {
          let list = gateAttackers.get(gate.id);
          if (!list) {
            list = [];
            gateAttackers.set(gate.id, list);
          }
          list.push({ dist, dmgMult, x: oldX, y: oldY });
          blockedByGate = true;
          nx = oldX;
          ny = oldY;
          break;
        }
      }
    }

    // Strict radius-checked axis-separated wall-sliding against 6px TerrainGrid!
    // Never allows crowd-separation pushes to place an agent inside BUILDING or WATER cells.
    const rad = 3.2;
    if (!isPointWalkableWithRadius(nx, ny, this.map, rad)) {
      const canX = isPointWalkableWithRadius(nx, oldY, this.map, rad);
      const canY = isPointWalkableWithRadius(oldX, ny, this.map, rad);
      if (canX && !canY) {
        ny = oldY;
      } else if (canY && !canX) {
        nx = oldX;
      } else if (canX && canY) {
        if (Math.abs(a.vx[i]) >= Math.abs(a.vy[i])) ny = oldY;
        else nx = oldX;
      } else {
        nx = oldX;
        ny = oldY;
      }
    }

    // Double-check target cell validity before committing position update
    if (isPointWalkableWithRadius(nx, ny, this.map, rad)) {
      a.x[i] = nx;
      a.y[i] = ny;
    } else if (isPointWalkableWithRadius(oldX, oldY, this.map, rad)) {
      a.x[i] = oldX;
      a.y[i] = oldY;
    }
    return blockedByGate;
  }

  private destroyStructure(target: TacticalStructure, showExplosion = false): void {
    const idx = this.structures.indexOf(target);
    if (idx !== -1) {
      this.structures.splice(idx, 1);
      if (this.selectedStructureId === target.id) {
        this.selectedStructureId = null;
      }
      if (showExplosion) {
        this.blasts.push({ x: target.x, y: target.y, radius: 28, life: 0, maxLife: 0.42, color: '#f97316', filled: true });
        this.blasts.push({ x: target.x, y: target.y, radius: 40, life: 0, maxLife: 0.55, color: '#fde68a', filled: false });
        this.spawnBurst(target.x, target.y, '#fb923c', 12, 95);
        this.spawnBurst(target.x, target.y, '#cbd5e1', 10, 75);
        this.screenShake = Math.min(10, this.screenShake + 3.5);
        this.sound.playExplosion(false);
      } else {
        this.spawnBurst(target.x, target.y, '#94a3b8', 12, 70);
      }
      if (target.kind !== 'gate') {
        this.recomputeZombieFlow();
      }
    }
  }

  private updateStructures(dt: number): void {
    for (const s of this.structures) {
      if (s.flashTimer > 0) s.flashTimer = Math.max(0, s.flashTimer - dt);
      if (s.underAttackTimer > 0) s.underAttackTimer = Math.max(0, s.underAttackTimer - dt);
      if (s.kind === 'safe_zone' || s.kind === 'gate') continue;

      s.cooldown = Math.max(0, s.cooldown - dt);
      if (s.cooldown > 0) continue;

      const targetIdx = this.findBestZombieTarget(
        s.x,
        s.y,
        s.range,
        s.kind !== 'mortar',
        s.minRange,
      );
      if (targetIdx === -1) continue;

      const tx = this.agents.x[targetIdx];
      const ty = this.agents.y[targetIdx];
      s.angle = Math.atan2(ty - s.y, tx - s.x);
      s.cooldown = s.maxCooldown;
      s.flashTimer = 0.09;

      if (s.kind === 'sniper') {
        this.tracers.push({ x1: s.x, y1: s.y, x2: tx, y2: ty, color: '#fef08a', width: 2.2, life: 0, maxLife: 0.16 });
        if (this.damageZombie(targetIdx, 125, false)) s.kills++;
        this.sound.playSniper();
      } else if (s.kind === 'turret') {
        this.tracers.push({ x1: s.x, y1: s.y, x2: tx, y2: ty, color: '#fbbf24', width: 1.4, life: 0, maxLife: 0.075 });
        if (this.damageZombie(targetIdx, 24, false)) s.kills++;
        this.sound.playTurret();
      } else if (s.kind === 'mortar') {
        this.shells.push({
          id: this.nextId++,
          sx: s.x,
          sy: s.y,
          tx,
          ty,
          t: 0,
          duration: MORTAR_SHELL_DURATION,
          radius: 54,
          damage: 110,
        });
        this.sound.playExplosion(false);
      }
    }
  }

  private findBestZombieTarget(
    ox: number,
    oy: number,
    range: number,
    requireLos: boolean,
    minRange = 0,
  ): number {
    let best = -1;
    let bestDistSq = range * range;
    const minDistSq = minRange * minRange;
    const a = this.agents;
    const terrain = this.map.terrain;

    this.spatial.query(ox, oy, range, (j) => {
      if (a.state[j] !== AgentState.Alive || a.kind[j] !== AgentKind.Zombie) return;
      const dx = a.x[j] - ox;
      const dy = a.y[j] - oy;
      const dSq = dx * dx + dy * dy;
      if (dSq < minDistSq || dSq >= bestDistSq) return;
      if (requireLos && !hasLineOfSight(terrain, ox, oy, a.x[j], a.y[j])) return;
      bestDistSq = dSq;
      best = j;
    });
    return best;
  }

  private damageZombie(idx: number, dmg: number, fromAir: boolean): boolean {
    const a = this.agents;
    if (a.state[idx] !== AgentState.Alive || a.kind[idx] !== AgentKind.Zombie) return false;
    a.hp[idx] -= dmg;
    if (a.hp[idx] <= 0) {
      const v = a.variant[idx] as ZombieVariant;
      a.state[idx] = AgentState.Dead;
      this.zombiesEliminated++;
      this.budget += getZombieBounty(this.mode, this.wave);
      const color = fromAir
        ? '#fb923c'
        : v === ZombieVariant.Sprinter
          ? '#facc15'
          : v === ZombieVariant.Brute
            ? '#991b1b'
            : '#ef4444';
      this.spawnBurst(a.x[idx], a.y[idx], color, v === ZombieVariant.Brute ? 10 : 4, v === ZombieVariant.Brute ? 72 : 48);
      return true;
    }
    return false;
  }

  private detonateExplosion(x: number, y: number, radius: number, damage: number, heavy: boolean): void {
    this.blasts.push({ x, y, radius, life: 0, maxLife: heavy ? 0.55 : 0.4, color: heavy ? '#f43f5e' : '#fb923c', filled: true });
    this.blasts.push({ x, y, radius: radius * 1.15, life: 0, maxLife: heavy ? 0.7 : 0.48, color: '#fde68a', filled: false });
    this.spawnBurst(x, y, heavy ? '#f97316' : '#fbbf24', heavy ? 16 : 9, heavy ? 115 : 80);
    this.screenShake = Math.min(10, this.screenShake + (heavy ? 5.5 : 2.5));
    this.sound.playExplosion(heavy);

    const rSq = radius * radius;
    const a = this.agents;
    let civKills = 0;

    this.spatial.query(x, y, radius, (j) => {
      if (a.state[j] !== AgentState.Alive) return;
      const dx = a.x[j] - x;
      const dy = a.y[j] - y;
      if (dx * dx + dy * dy > rSq) return;

      if (a.kind[j] === AgentKind.Zombie) {
        this.damageZombie(j, damage, true);
      } else if (a.kind[j] === AgentKind.Civilian) {
        a.hp[j] -= damage;
        if (a.hp[j] <= 0) {
          a.state[j] = AgentState.Dead;
          this.collateralCasualties++;
          this.endlessLost++;
          civKills++;
          this.spawnBurst(a.x[j], a.y[j], '#67e8f9', 3, 35);
        }
      }
    });

    if (civKills > 0) {
      this.addCallout(x, y - 18, `-${civKills} collateral`, '#f43f5e');
    }
  }

  private updateMortarShells(dt: number): void {
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const sh = this.shells[i];
      sh.t += dt;
      if (sh.t >= sh.duration) {
        this.detonateExplosion(sh.tx, sh.ty, sh.radius, sh.damage, Boolean(sh.isHeavy));
        this.shells.splice(i, 1);
      }
    }
  }

  private updateAirstrikes(dt: number): void {
    for (let i = this.airstrikes.length - 1; i >= 0; i--) {
      const run = this.airstrikes[i];
      run.progress += (run.speed * dt) / run.totalDist;

      while (run.bombsDropped < run.totalBombs) {
        const dropFrac =
          run.dropStartFrac +
          (run.dropEndFrac - run.dropStartFrac) * (run.bombsDropped / Math.max(1, run.totalBombs - 1));
        if (run.progress >= dropFrac) {
          const bx = run.startX + (run.endX - run.startX) * dropFrac + (Math.random() - 0.5) * 14;
          const by = run.startY + (run.endY - run.startY) * dropFrac + (Math.random() - 0.5) * 14;
          this.delayedBombs.push({ x: bx, y: by, timer: 0.24, radius: 64, damage: 220 });
          run.bombsDropped++;
        } else {
          break;
        }
      }

      if (run.progress >= 1) this.airstrikes.splice(i, 1);
    }
  }

  private updateNapalmRuns(dt: number): void {
    for (let i = this.napalmRuns.length - 1; i >= 0; i--) {
      const run = this.napalmRuns[i];
      run.progress += (run.speed * dt) / run.totalDist;

      while (run.ignitedSteps < run.totalSteps) {
        const frac =
          run.dropStartFrac +
          (run.dropEndFrac - run.dropStartFrac) * (run.ignitedSteps / Math.max(1, run.totalSteps - 1));
        if (run.progress >= frac) {
          const fx = run.startX + (run.endX - run.startX) * frac;
          const fy = run.startY + (run.endY - run.startY) * frac;
          const prevFrac =
            run.ignitedSteps > 0
              ? run.dropStartFrac +
                (run.dropEndFrac - run.dropStartFrac) * ((run.ignitedSteps - 1) / Math.max(1, run.totalSteps - 1))
              : frac;
          const px = run.startX + (run.endX - run.startX) * prevFrac;
          const py = run.startY + (run.endY - run.startY) * prevFrac;

          igniteFireLine(this.map.terrain, px, py, fx, fy, 24, NAPALM_DURATION);
          if (sampleTerrainCell(this.map.terrain, fx, fy) !== TerrainCell.Water) {
            this.firePatches.push({ x: fx, y: fy, radius: 24, life: 0, maxLife: NAPALM_DURATION });
            this.blasts.push({ x: fx, y: fy, radius: 28, life: 0, maxLife: 0.35, color: '#fb923c', filled: true });
          }
          this.sound.playNapalm();
          run.ignitedSteps++;
        } else {
          break;
        }
      }

      if (run.progress >= 1) this.napalmRuns.splice(i, 1);
    }
  }

  private updateDelayedBombs(dt: number): void {
    for (let i = this.delayedBombs.length - 1; i >= 0; i--) {
      const b = this.delayedBombs[i];
      b.timer -= dt;
      if (b.timer <= 0) {
        this.detonateExplosion(b.x, b.y, b.radius, b.damage, true);
        this.delayedBombs.splice(i, 1);
      }
    }
  }

  private pickNearestMapEdge(wx: number, wy: number, pad: number): { x: number; y: number } {
    const dLeft = wx;
    const dRight = this.map.width - wx;
    const dTop = wy;
    const dBottom = this.map.height - wy;
    const min = Math.min(dLeft, dRight, dTop, dBottom);
    if (min === dLeft) return { x: -pad, y: wy };
    if (min === dRight) return { x: this.map.width + pad, y: wy };
    if (min === dTop) return { x: wx, y: -pad };
    return { x: wx, y: this.map.height + pad };
  }

  private normalizeAngle(a: number): number {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  private findDensestZombieCluster(
    ox: number,
    oy: number,
    maxRange: number,
    preferBrutes: boolean,
  ): { x: number; y: number; score: number } | null {
    const a = this.agents;
    const maxSq = maxRange * maxRange;
    const safeZones = this.structures.filter((s) => s.kind === 'safe_zone');
    const milUnits = this.structures.filter((s) => s.kind === 'turret' || s.kind === 'mortar' || s.kind === 'sniper');

    // Coarse spatial bucket aggregation (100px cells) for O(N) instant cluster scoring
    const cell = 100;
    const cols = Math.ceil(this.map.width / cell);
    const rows = Math.ceil(this.map.height / cell);
    const scores = new Float32Array(cols * rows);
    const sumX = new Float32Array(cols * rows);
    const sumY = new Float32Array(cols * rows);
    const counts = new Uint16Array(cols * rows);

    for (let i = 0; i < a.count; i++) {
      if (a.state[i] !== AgentState.Alive || a.kind[i] !== AgentKind.Zombie) continue;
      const zx = a.x[i];
      const zy = a.y[i];
      const dx = zx - ox;
      const dy = zy - oy;
      if (dx * dx + dy * dy > maxSq) continue;

      const cx = Math.max(0, Math.min(cols - 1, Math.floor(zx / cell)));
      const cy = Math.max(0, Math.min(rows - 1, Math.floor(zy / cell)));
      const idx = cy * cols + cx;
      const v = a.variant[i] as ZombieVariant;
      let w = v === ZombieVariant.Brute && preferBrutes ? 5.5 : v === ZombieVariant.Sprinter ? 1.35 : 1.0;

      // Boost priority if zombie threatens a Safe Zone or military unit
      for (let z = 0; z < safeZones.length; z++) {
        if (Math.hypot(zx - safeZones[z].x, zy - safeZones[z].y) < 175) {
          w += 2.2;
          break;
        }
      }
      for (let u = 0; u < milUnits.length; u++) {
        if (Math.hypot(zx - milUnits[u].x, zy - milUnits[u].y) < 130) {
          w += 1.2;
          break;
        }
      }

      scores[idx] += w;
      sumX[idx] += zx;
      sumY[idx] += zy;
      counts[idx]++;
    }

    let bestIdx = -1;
    let bestScore = 0;
    for (let idx = 0; idx < scores.length; idx++) {
      if (counts[idx] === 0) continue;
      const s = scores[idx];
      if (s > bestScore) {
        bestScore = s;
        bestIdx = idx;
      }
    }

    if (bestIdx === -1) return null;
    return {
      x: sumX[bestIdx] / counts[bestIdx],
      y: sumY[bestIdx] / counts[bestIdx],
      score: bestScore,
    };
  }

  private findBestWalkerSprinterTarget(ox: number, oy: number, range: number): number {
    let best = -1;
    let bestScore = Infinity;
    const rSq = range * range;
    const a = this.agents;

    this.spatial.query(ox, oy, range, (j) => {
      if (a.state[j] !== AgentState.Alive || a.kind[j] !== AgentKind.Zombie) return;
      const dx = a.x[j] - ox;
      const dy = a.y[j] - oy;
      const dSq = dx * dx + dy * dy;
      if (dSq >= rSq) return;
      const v = a.variant[j] as ZombieVariant;
      // Strongly prefer Walkers & Sprinters for the 25mm autocannon
      const penalty = v === ZombieVariant.Brute ? 3.2 : v === ZombieVariant.Sprinter ? 0.8 : 1.0;
      const score = dSq * penalty;
      if (score < bestScore) {
        bestScore = score;
        best = j;
      }
    });
    return best;
  }

  private updateHelicopters(dt: number): void {
    for (let i = this.helicopters.length - 1; i >= 0; i--) {
      const h = this.helicopters[i];
      h.rotorAngle += dt * 32;
      h.flashTimer = Math.max(0, h.flashTimer - dt);
      h.fireCooldown = Math.max(0, h.fireCooldown - dt);

      let desiredX = h.targetX;
      let desiredY = h.targetY;
      let maxSpeed = 245;

      if (h.state === 'INBOUND') {
        const dist = Math.hypot(h.targetX - h.x, h.targetY - h.y);
        if (dist < 52) {
          h.state = 'LOITER';
          h.orbitAngle = Math.atan2(h.y - h.targetY, h.x - h.targetX);
        }
      } else if (h.state === 'LOITER') {
        h.life += dt;
        h.orbitAngle += dt * 1.15;

        if (h.manualWaypoint) {
          const distToWp = Math.hypot(h.targetX - h.x, h.targetY - h.y);
          if (distToWp < 85) {
            h.manualHoldTimer -= dt;
            if (h.manualHoldTimer <= 0) {
              h.manualWaypoint = false;
              h.retargetTimer = 0;
            }
          }
          desiredX = h.targetX + Math.cos(h.orbitAngle) * h.orbitRadius;
          desiredY = h.targetY + Math.sin(h.orbitAngle) * h.orbitRadius;
          maxSpeed = distToWp > 90 ? 215 : 130;
        } else {
          h.retargetTimer -= dt;
          if (h.retargetTimer <= 0) {
            h.retargetTimer = 1.15;
            const cluster = this.findDensestZombieCluster(h.x, h.y, 1100, true);
            if (cluster) {
              h.targetX = cluster.x;
              h.targetY = cluster.y;
            }
          }
          const distToTarget = Math.hypot(h.targetX - h.x, h.targetY - h.y);
          desiredX = h.targetX + Math.cos(h.orbitAngle) * h.orbitRadius;
          desiredY = h.targetY + Math.sin(h.orbitAngle) * h.orbitRadius;
          maxSpeed = distToTarget > 120 ? 195 : 118;
        }

        if (h.life >= h.maxLife) {
          const exit = this.pickNearestMapEdge(h.x, h.y, 140);
          h.exitX = exit.x;
          h.exitY = exit.y;
          h.state = 'OUTBOUND';
          if (this.selectedGunshipId === h.id) this.selectedGunshipId = null;
        }
      } else {
        desiredX = h.exitX;
        desiredY = h.exitY;
        maxSpeed = 275;
      }

      const toX = desiredX - h.x;
      const toY = desiredY - h.y;
      const toLen = Math.hypot(toX, toY) || 1;
      const targetHeading = Math.atan2(toY, toX);
      const headingDiff = this.normalizeAngle(targetHeading - h.heading);
      const turnRate = h.state === 'LOITER' ? 3.2 : 4.2;
      h.heading = this.normalizeAngle(h.heading + Math.max(-turnRate * dt, Math.min(turnRate * dt, headingDiff)));
      h.bank += (Math.max(-0.4, Math.min(0.4, headingDiff * 0.9)) - h.bank) * Math.min(1, dt * 6);

      const moveVx = (toX / toLen) * Math.min(maxSpeed, toLen * 3.0);
      const moveVy = (toY / toLen) * Math.min(maxSpeed, toLen * 3.0);
      h.vx += (moveVx - h.vx) * Math.min(1, dt * 4.5);
      h.vy += (moveVy - h.vy) * Math.min(1, dt * 4.5);
      h.x += h.vx * dt;
      h.y += h.vy * dt;

      // Weapon fire during loiter (and defensive fire on final approach inside map bounds)
      const inBounds = h.x > 0 && h.x < this.map.width && h.y > 0 && h.y < this.map.height;
      if (h.state !== 'OUTBOUND' && inBounds && h.fireCooldown <= 0) {
        const target = this.findBestZombieTarget(h.x, h.y, h.range, false);
        if (target !== -1) {
          h.fireCooldown = 0.068;
          h.flashTimer = 0.065;
          const tx = this.agents.x[target];
          const ty = this.agents.y[target];
          const mx = h.x + Math.cos(h.heading) * 14;
          const my = h.y + Math.sin(h.heading) * 14;
          this.tracers.push({ x1: mx, y1: my, x2: tx, y2: ty, color: '#fde047', width: 1.7, life: 0, maxLife: 0.085 });
          if (this.damageZombie(target, 34, true)) h.kills++;
          if (Math.random() < 0.04) {
            this.spatial.query(tx, ty, 11, (j) => {
              if (this.agents.state[j] === AgentState.Alive && this.agents.kind[j] === AgentKind.Civilian) {
                this.agents.hp[j] -= 14;
                if (this.agents.hp[j] <= 0) {
                  this.agents.state[j] = AgentState.Dead;
                  this.collateralCasualties++;
                  this.endlessLost++;
                }
                return false;
              }
            });
          }
          this.sound.playHelicopter();
        }
      }

      if (
        h.state === 'OUTBOUND' &&
        (h.x < -120 || h.x > this.map.width + 120 || h.y < -120 || h.y > this.map.height + 120)
      ) {
        this.helicopters.splice(i, 1);
      }
    }
  }

  private updateAc130s(dt: number): void {
    const cx = this.map.width * 0.5;
    const cy = this.map.height * 0.5;
    const rx = 470;
    const ry = 275;

    for (let i = this.ac130s.length - 1; i >= 0; i--) {
      const p = this.ac130s[i];
      p.propAngle += dt * 36;
      p.muzzleFlashTimer = Math.max(0, p.muzzleFlashTimer - dt);
      p.howitzerFlashTimer = Math.max(0, p.howitzerFlashTimer - dt);
      p.autocannonCooldown = Math.max(0, p.autocannonCooldown - dt);
      p.howitzerCooldown = Math.max(0, p.howitzerCooldown - dt);

      if (p.state === 'INBOUND') {
        const dx = p.entryX - p.x;
        const dy = p.entryY - p.y;
        const dist = Math.hypot(dx, dy) || 1;
        const targetHeading = Math.atan2(dy, dx);
        const diff = this.normalizeAngle(targetHeading - p.heading);
        p.heading = this.normalizeAngle(p.heading + Math.max(-2.6 * dt, Math.min(2.6 * dt, diff)));
        p.bank += (Math.max(-0.35, Math.min(0.35, diff * 0.9)) - p.bank) * Math.min(1, dt * 5);
        p.x += Math.cos(p.heading) * 245 * dt;
        p.y += Math.sin(p.heading) * 245 * dt;
        if (dist < 48) {
          p.state = 'LOITER';
        }
      } else if (p.state === 'LOITER') {
        p.life += dt;
        p.orbitParam += dt * 0.34;
        const nx = cx + Math.cos(p.orbitParam) * rx;
        const ny = cy + Math.sin(p.orbitParam) * ry + Math.sin(p.orbitParam * 2) * 62;
        const targetHeading = Math.atan2(ny - p.y, nx - p.x);
        const diff = this.normalizeAngle(targetHeading - p.heading);
        p.heading = targetHeading;
        p.bank += (Math.max(-0.38, Math.min(0.38, diff * 5.5 + 0.14)) - p.bank) * Math.min(1, dt * 5);
        p.x = nx;
        p.y = ny;

        if (p.life >= p.maxLife) {
          const pad = 260;
          p.exitX = p.x + Math.cos(p.heading) * 1400;
          p.exitY = p.y + Math.sin(p.heading) * 1400;
          const edge = this.pickNearestMapEdge(p.x + Math.cos(p.heading) * 320, p.y + Math.sin(p.heading) * 320, pad);
          p.exitX = edge.x;
          p.exitY = edge.y;
          p.state = 'OUTBOUND';
        }
      } else {
        const dx = p.exitX - p.x;
        const dy = p.exitY - p.y;
        const targetHeading = Math.atan2(dy, dx);
        const diff = this.normalizeAngle(targetHeading - p.heading);
        p.heading = this.normalizeAngle(p.heading + Math.max(-1.8 * dt, Math.min(1.8 * dt, diff)));
        p.bank += (Math.max(-0.35, Math.min(0.35, diff * 0.8)) - p.bank) * Math.min(1, dt * 5);
        p.x += Math.cos(p.heading) * 265 * dt;
        p.y += Math.sin(p.heading) * 265 * dt;
      }

      // Dual weapon system active while inside map bounds and not exiting
      const inBounds = p.x > 0 && p.x < this.map.width && p.y > 0 && p.y < this.map.height;
      if (p.state !== 'OUTBOUND' && inBounds) {
        // 1. 25mm Gatling Autocannon (anti-horde precision, targets Walkers & Sprinters)
        if (p.autocannonCooldown <= 0) {
          const tIdx = this.findBestWalkerSprinterTarget(p.x, p.y, AC130_AUTOCANNON_RANGE);
          if (tIdx !== -1) {
            p.autocannonCooldown = 0.062;
            p.muzzleFlashTimer = 0.06;
            const tx = this.agents.x[tIdx];
            const ty = this.agents.y[tIdx];
            const portX = p.x + Math.cos(p.heading + Math.PI * 0.5) * 8;
            const portY = p.y + Math.sin(p.heading + Math.PI * 0.5) * 8;
            this.tracers.push({ x1: portX, y1: portY, x2: tx, y2: ty, color: '#7dd3fc', width: 2.0, life: 0, maxLife: 0.095 });
            if (this.damageZombie(tIdx, 42, true)) p.kills++;
            if (Math.random() < 0.02) {
              this.spatial.query(tx, ty, 10, (j) => {
                if (this.agents.state[j] === AgentState.Alive && this.agents.kind[j] === AgentKind.Civilian) {
                  this.agents.hp[j] -= 15;
                  if (this.agents.hp[j] <= 0) {
                    this.agents.state[j] = AgentState.Dead;
                    this.collateralCasualties++;
                    this.endlessLost++;
                  }
                  return false;
                }
              });
            }
            this.sound.playAutocannon();
          }
        }

        // 2. 105mm Heavy Howitzer (moving mortar, massive AoE across ENTIRE map, collateral risk!)
        if (p.howitzerCooldown <= 0) {
          const cluster = this.findDensestZombieCluster(cx, cy, 2000, true);
          if (cluster) {
            p.howitzerCooldown = AC130_HOWITZER_INTERVAL;
            p.howitzerFlashTimer = 0.2;
            const portX = p.x + Math.cos(p.heading + Math.PI * 0.5) * 10;
            const portY = p.y + Math.sin(p.heading + Math.PI * 0.5) * 10;
            this.shells.push({
              id: this.nextId++,
              sx: portX,
              sy: portY,
              tx: cluster.x,
              ty: cluster.y,
              t: 0,
              duration: 1.45,
              radius: 78,
              damage: 280,
              isHeavy: true,
            });
            this.screenShake = Math.min(10, this.screenShake + 2.0);
            this.sound.playHowitzer();
          }
        }
      }

      if (
        p.state === 'OUTBOUND' &&
        (p.x < -240 || p.x > this.map.width + 240 || p.y < -240 || p.y > this.map.height + 240)
      ) {
        this.ac130s.splice(i, 1);
      }
    }
  }

  private updateMedevacs(dt: number): void {
    // 1. Dispatch up to 1 Rescue Boat (waterfront) or Medevac Helicopter per Safe Zone
    for (const s of this.structures) {
      if (s.kind !== 'safe_zone') continue;
      const alreadyAssigned =
        this.medevacs.some((m) => m.safeZoneId === s.id) ||
        this.rescueBoats.some((b) => b.safeZoneId === s.id);
      if (alreadyAssigned) continue;

      const waiting = s.waitingCount ?? 0;
      const maxWait = s.maxWaitTimer ?? 0;
      if (waiting === 0) continue;

      const shouldDispatchEndless =
        this.mode === 'endless' && (waiting >= MEDEVAC_DISPATCH_COUNT || maxWait >= MEDEVAC_WAIT_SECONDS);
      const shouldDispatchCampaign =
        this.mode === 'campaign' &&
        waiting >= 10 &&
        maxWait >= 14 &&
        this.medevacs.length + this.rescueBoats.length < 2;

      if (shouldDispatchEndless || shouldDispatchCampaign) {
        // Waterfront Safe Zones prioritize Rescue Boats (35 cap) with automatic helicopter fallback
        if (s.isWaterfront && s.dockX !== undefined && s.dockY !== undefined) {
          const waterRoute = findWaterRouteFromEdge(this.map, this.nav, s.dockX, s.dockY);
          if (waterRoute && waterRoute.length >= 2) {
            const start = waterRoute[0];
            const next = waterRoute[1];
            this.rescueBoats.push({
              id: this.nextId++,
              safeZoneId: s.id,
              state: 'INBOUND',
              x: start.x,
              y: start.y,
              heading: Math.atan2(next.y - start.y, next.x - start.x),
              dockX: s.dockX,
              dockY: s.dockY,
              path: waterRoute,
              pathIndex: 1,
              returnPath: [...waterRoute].reverse(),
              boardTimer: 0,
              boardDuration: RESCUE_BOAT_BOARD_DURATION,
              boardedCount: 0,
              maxCapacity: RESCUE_BOAT_MAX_CAPACITY,
              boardingIndices: [],
              visualOnly: false,
              wakeTimer: 0,
            });
            continue;
          }
        }

        const spawn = this.pickNearestMapEdge(s.x, s.y, 95);
        this.medevacs.push({
          id: this.nextId++,
          safeZoneId: s.id,
          state: 'INBOUND',
          x: spawn.x,
          y: spawn.y,
          targetX: s.x,
          targetY: s.y,
          exitX: spawn.x,
          exitY: spawn.y,
          heading: Math.atan2(s.y - spawn.y, s.x - spawn.x),
          bank: 0,
          rotorAngle: 0,
          descent: 0,
          boardTimer: 0,
          boardDuration: MEDEVAC_BOARD_DURATION,
          boardedCount: 0,
          maxCapacity: MEDEVAC_MAX_CAPACITY,
          boardingIndices: [],
          visualOnly: false,
        });
      }
    }

    // 2. Step active Medevac choppers
    const a = this.agents;
    for (let i = this.medevacs.length - 1; i >= 0; i--) {
      const m = this.medevacs[i];
      m.rotorAngle += dt * 30;

      const sz = this.structures.find((s) => s.id === m.safeZoneId && s.kind === 'safe_zone') ?? null;

      if (m.state === 'INBOUND') {
        if (!sz) {
          const exit = this.pickNearestMapEdge(m.x, m.y, 130);
          m.exitX = exit.x;
          m.exitY = exit.y;
          m.state = 'OUTBOUND';
          continue;
        }
        m.targetX = sz.x;
        m.targetY = sz.y;
        const dx = m.targetX - m.x;
        const dy = m.targetY - m.y;
        const dist = Math.hypot(dx, dy) || 1;
        const targetHeading = Math.atan2(dy, dx);
        const diff = this.normalizeAngle(targetHeading - m.heading);
        m.heading = this.normalizeAngle(m.heading + Math.max(-4 * dt, Math.min(4 * dt, diff)));
        m.bank += (Math.max(-0.32, Math.min(0.32, diff * 0.8)) - m.bank) * Math.min(1, dt * 6);
        const spd = Math.min(235, Math.max(70, dist * 2.4));
        m.x += (dx / dist) * spd * dt;
        m.y += (dy / dist) * spd * dt;

        if (dist < 18) {
          m.x = sz.x;
          m.y = sz.y;
          m.state = 'BOARDING';
          m.boardTimer = 0;

          if (!m.visualOnly) {
            // Queue up to 20 uninfected sheltered civilians waiting inside this Safe Zone
            const picked: Array<{ idx: number; wait: number }> = [];
            for (let k = 0; k < a.count; k++) {
              if (
                a.state[k] !== AgentState.Alive ||
                a.kind[k] !== AgentKind.Civilian ||
                a.infectionTimer[k] > 0 ||
                a.sheltered[k] !== 1
              ) {
                continue;
              }
              if (Math.hypot(a.x[k] - sz.x, a.y[k] - sz.y) < sz.radius) {
                picked.push({ idx: k, wait: a.evacTimer[k] });
              }
            }
            picked.sort((p1, p2) => p2.wait - p1.wait);
            m.boardingIndices = picked.slice(0, m.maxCapacity).map((p) => p.idx);
          }
        }
      } else if (m.state === 'BOARDING') {
        // Emergency abort if Safe Zone is breached during boarding!
        if (!sz) {
          const exit = this.pickNearestMapEdge(m.x, m.y, 130);
          m.exitX = exit.x;
          m.exitY = exit.y;
          m.state = 'OUTBOUND';
          if (m.boardedCount > 0) {
            this.awardEvacPayout('heli', m.boardedCount, m.maxCapacity, m.x, m.y - 24, true);
          } else {
            this.addCallout(m.x, m.y - 18, 'Medevac aborted!', '#f43f5e');
          }
          continue;
        }

        m.descent = Math.min(1, m.descent + dt * 2.2);
        m.bank *= 0.88;
        m.boardTimer += dt;

        if (!m.visualOnly && m.boardingIndices.length > 0) {
          // Guide assigned civilians visibly into the hovering chopper and board them
          const progressFrac = Math.min(1, m.boardTimer / (m.boardDuration * 0.92));
          const allowedBoardedNow = Math.ceil(progressFrac * m.boardingIndices.length);

          for (let b = m.boardingIndices.length - 1; b >= 0; b--) {
            const idx = m.boardingIndices[b];
            if (
              a.state[idx] !== AgentState.Alive ||
              a.kind[idx] !== AgentKind.Civilian ||
              a.infectionTimer[idx] > 0
            ) {
              m.boardingIndices.splice(b, 1);
              continue;
            }
            const dx = m.x - a.x[idx];
            const dy = m.y - a.y[idx];
            const d = Math.hypot(dx, dy) || 1;
            const pullSpeed = 72;
            a.x[idx] += (dx / d) * Math.min(d, pullSpeed * dt);
            a.y[idx] += (dy / d) * Math.min(d, pullSpeed * dt);

            if (d < 13 || m.boardedCount < allowedBoardedNow) {
              a.state[idx] = AgentState.Dead;
              a.evacTimer[idx] = 0;
              m.boardedCount++;
              this.rescuedCount++;
              this.blasts.push({ x: m.x, y: m.y, radius: 18, life: 0, maxLife: 0.35, color: '#22d3ee', filled: false });
              this.sound.playMedevacChime();
              m.boardingIndices.splice(b, 1);
            }
          }
        }

        if (m.boardTimer >= m.boardDuration) {
          const exit = this.pickNearestMapEdge(m.x, m.y, 130);
          m.exitX = exit.x;
          m.exitY = exit.y;
          m.state = 'OUTBOUND';
          if (!m.visualOnly && m.boardedCount > 0) {
            this.awardEvacPayout('heli', m.boardedCount, m.maxCapacity, sz.x, sz.y - 26, false);
          }
        }
      } else {
        m.descent = Math.max(0, m.descent - dt * 1.8);
        const dx = m.exitX - m.x;
        const dy = m.exitY - m.y;
        const dist = Math.hypot(dx, dy) || 1;
        const targetHeading = Math.atan2(dy, dx);
        const diff = this.normalizeAngle(targetHeading - m.heading);
        m.heading = this.normalizeAngle(m.heading + Math.max(-4 * dt, Math.min(4 * dt, diff)));
        m.bank += (Math.max(-0.32, Math.min(0.32, diff * 0.8)) - m.bank) * Math.min(1, dt * 6);
        m.x += Math.cos(m.heading) * 245 * dt;
        m.y += Math.sin(m.heading) * 245 * dt;

        if (
          dist < 24 ||
          m.x < -120 ||
          m.x > this.map.width + 120 ||
          m.y < -120 ||
          m.y > this.map.height + 120
        ) {
          this.medevacs.splice(i, 1);
        }
      }
    }
  }

  private advanceBoatAlongPath(
    boat: { x: number; y: number; heading: number; path: Array<{ x: number; y: number }>; pathIndex: number },
    speed: number,
    dt: number,
  ): boolean {
    if (boat.pathIndex >= boat.path.length) return true;
    const wp = boat.path[boat.pathIndex];
    const dx = wp.x - boat.x;
    const dy = wp.y - boat.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 10) {
      boat.pathIndex++;
      return boat.pathIndex >= boat.path.length;
    }
    const targetHeading = Math.atan2(dy, dx);
    const diff = this.normalizeAngle(targetHeading - boat.heading);
    boat.heading = this.normalizeAngle(boat.heading + Math.max(-4.5 * dt, Math.min(4.5 * dt, diff)));
    const step = Math.min(dist, speed * dt);
    boat.x += (dx / dist) * step;
    boat.y += (dy / dist) * step;
    return false;
  }

  private emitWaterWake(x: number, y: number, heading: number, spread = 8): void {
    if (this.particles.length > 320) return;
    const sx = x - Math.cos(heading) * 14;
    const sy = y - Math.sin(heading) * 14;
    const nx = -Math.sin(heading);
    const ny = Math.cos(heading);
    for (const side of [-1, 1]) {
      this.particles.push({
        x: sx + nx * side * 3.5,
        y: sy + ny * side * 3.5,
        vx: nx * side * spread - Math.cos(heading) * 8,
        vy: ny * side * spread - Math.sin(heading) * 8,
        size: 1.9,
        color: 'rgba(186, 230, 253, 0.52)',
        life: 0,
        maxLife: 0.65,
      });
    }
  }

  private updateRescueBoats(dt: number): void {
    const a = this.agents;
    for (let i = this.rescueBoats.length - 1; i >= 0; i--) {
      const b = this.rescueBoats[i];
      const sz = this.structures.find((s) => s.id === b.safeZoneId && s.kind === 'safe_zone') ?? null;

      if (b.state === 'INBOUND') {
        if (!sz) {
          b.path = b.path.slice(0, Math.max(1, b.pathIndex)).reverse();
          b.pathIndex = 0;
          b.state = 'OUTBOUND';
          continue;
        }
        const arrived = this.advanceBoatAlongPath(b, 118, dt);
        b.wakeTimer += dt;
        if (b.wakeTimer >= 0.09) {
          b.wakeTimer = 0;
          this.emitWaterWake(b.x, b.y, b.heading, 9);
        }
        if (arrived) {
          b.x = b.dockX;
          b.y = b.dockY;
          b.state = 'BOARDING';
          b.boardTimer = 0;

          if (!b.visualOnly) {
            const picked: Array<{ idx: number; wait: number }> = [];
            for (let k = 0; k < a.count; k++) {
              if (
                a.state[k] !== AgentState.Alive ||
                a.kind[k] !== AgentKind.Civilian ||
                a.infectionTimer[k] > 0 ||
                a.sheltered[k] !== 1
              ) {
                continue;
              }
              if (Math.hypot(a.x[k] - sz.x, a.y[k] - sz.y) < sz.radius) {
                picked.push({ idx: k, wait: a.evacTimer[k] });
              }
            }
            picked.sort((p1, p2) => p2.wait - p1.wait);
            b.boardingIndices = picked.slice(0, b.maxCapacity).map((p) => p.idx);
          }
        }
      } else if (b.state === 'BOARDING') {
        if (!sz) {
          const fresh = findWaterRouteFromEdge(this.map, this.nav, b.x, b.y);
          b.path = fresh ? fresh.reverse() : b.returnPath;
          b.pathIndex = 0;
          b.state = 'OUTBOUND';
          if (b.boardedCount > 0) {
            this.awardEvacPayout('boat', b.boardedCount, b.maxCapacity, b.x, b.y - 24, true);
          } else {
            this.addCallout(b.x, b.y - 18, 'Rescue Boat aborted!', '#f43f5e');
          }
          continue;
        }

        b.boardTimer += dt;
        if (!b.visualOnly && b.boardingIndices.length > 0) {
          const progressFrac = Math.min(1, b.boardTimer / (b.boardDuration * 0.92));
          const allowedBoardedNow = Math.ceil(progressFrac * b.boardingIndices.length);

          for (let k = b.boardingIndices.length - 1; k >= 0; k--) {
            const idx = b.boardingIndices[k];
            if (
              a.state[idx] !== AgentState.Alive ||
              a.kind[idx] !== AgentKind.Civilian ||
              a.infectionTimer[idx] > 0
            ) {
              b.boardingIndices.splice(k, 1);
              continue;
            }
            const dx = b.dockX - a.x[idx];
            const dy = b.dockY - a.y[idx];
            const d = Math.hypot(dx, dy) || 1;
            const pullSpeed = 78;
            a.x[idx] += (dx / d) * Math.min(d, pullSpeed * dt);
            a.y[idx] += (dy / d) * Math.min(d, pullSpeed * dt);

            if (d < 16 || b.boardedCount < allowedBoardedNow) {
              a.state[idx] = AgentState.Dead;
              a.evacTimer[idx] = 0;
              b.boardedCount++;
              this.rescuedCount++;
              this.blasts.push({ x: b.dockX, y: b.dockY, radius: 18, life: 0, maxLife: 0.35, color: '#22d3ee', filled: false });
              this.sound.playMedevacChime();
              b.boardingIndices.splice(k, 1);
            }
          }
        }

        if (b.boardTimer >= b.boardDuration) {
          const fresh = findWaterRouteFromEdge(this.map, this.nav, b.x, b.y);
          b.path = fresh ? fresh.reverse() : b.returnPath;
          b.pathIndex = 0;
          b.state = 'OUTBOUND';
          if (!b.visualOnly && b.boardedCount > 0) {
            this.awardEvacPayout('boat', b.boardedCount, b.maxCapacity, sz.x, sz.y - 26, false);
          }
        }
      } else {
        const done = this.advanceBoatAlongPath(b, 124, dt);
        b.wakeTimer += dt;
        if (b.wakeTimer >= 0.09) {
          b.wakeTimer = 0;
          this.emitWaterWake(b.x, b.y, b.heading, 9);
        }
        if (
          done ||
          b.x < -90 ||
          b.x > this.map.width + 90 ||
          b.y < -90 ||
          b.y > this.map.height + 90
        ) {
          this.rescueBoats.splice(i, 1);
        }
      }
    }
  }

  private spawnParatrooperSquad(
    wx: number,
    wy: number,
    tier: 'standard' | 'elite',
    baseDropDuration: number,
  ): number[] {
    const isElite = tier === 'elite';
    const offsets = isElite
      ? [
          { x: -13, y: -11 },
          { x: 0, y: -14 },
          { x: 13, y: -11 },
          { x: -16, y: 0 },
          { x: 16, y: 0 },
          { x: -13, y: 11 },
          { x: 0, y: 14 },
          { x: 13, y: 11 },
        ]
      : [
          { x: -10, y: -8 },
          { x: 10, y: -8 },
          { x: -9, y: 9 },
          { x: 9, y: 9 },
        ];
    const desiredCount = isElite ? ELITE_PARA_COUNT : PARA_STANDARD_COUNT;
    const hp = isElite ? ELITE_PARA_HP : PARA_STANDARD_HP;
    const memberIndices: number[] = [];
    const usedOffsets: Array<{ x: number; y: number }> = [];

    for (let k = 0; k < desiredCount; k++) {
      const off = offsets[k] ?? { x: 0, y: 0 };
      let tx = wx;
      let ty = wy;
      const scales = [1.0, 0.6, 0.3, 0.0];
      for (const sc of scales) {
        const cx = wx + off.x * sc;
        const cy = wy + off.y * sc;
        if (this.isWalkablePoint(cx, cy)) {
          tx = cx;
          ty = cy;
          break;
        }
      }
      const stagger = isElite ? k * 0.045 : k * 0.03;
      const idx = this.spawnAgent(
        AgentKind.Soldier,
        tx,
        ty,
        hp,
        baseDropDuration + stagger,
        ZombieVariant.Walker,
        isElite,
      );
      if (idx !== -1) {
        memberIndices.push(idx);
        usedOffsets.push(off);
      }
    }

    if (memberIndices.length > 0) {
      this.paratrooperSquads.push({
        id: this.nextId++,
        tier,
        anchorX: wx,
        anchorY: wy,
        heading: 0,
        targetX: wx,
        targetY: wy,
        path: [],
        pathIndex: 0,
        retargetTimer: 0.15,
        mode: 'RALLY',
        memberIndices,
        offsets: usedOffsets,
        claimedClusterKey: '',
        claimLockTimer: 0,
        stuckTimer: 0,
        lastCheckX: wx,
        lastCheckY: wy,
        rallyRadius: isElite ? ELITE_PARA_RALLY_RADIUS : PARA_RALLY_RADIUS,
        rallySpeedMult: isElite ? ELITE_PARA_RALLY_SPEED_MULT : PARA_RALLY_SPEED_MULT,
        moveSpeed: isElite ? ELITE_PARA_SPEED : PARA_STANDARD_SPEED,
        damage: isElite ? ELITE_PARA_DMG : PARA_STANDARD_DMG,
      });
    }
    this.updateCounts();
    return memberIndices;
  }

  private updateTransports(dt: number): void {
    for (let i = this.transports.length - 1; i >= 0; i--) {
      const t = this.transports[i];
      t.rotorAngle += dt * (t.kind === 'cargo_plane' ? 38 : 32);

      if (t.kind === 'transport_heli') {
        if (t.state === 'INBOUND') {
          const dx = t.dropX - t.x;
          const dy = t.dropY - t.y;
          const dist = Math.hypot(dx, dy);
          const targetHeading = Math.atan2(dy, dx);
          const diff = this.normalizeAngle(targetHeading - t.heading);
          t.heading = this.normalizeAngle(t.heading + Math.max(-3.6 * dt, Math.min(3.6 * dt, diff)));
          t.bank += (Math.max(-0.35, Math.min(0.35, diff * 0.85)) - t.bank) * Math.min(1, dt * 6);
          const spd = Math.min(t.speed, Math.max(70, dist * 3.0));
          t.x += (dx / (dist || 1)) * spd * dt;
          t.y += (dy / (dist || 1)) * spd * dt;

          if (dist < 10) {
            t.x = t.dropX;
            t.y = t.dropY;
            t.state = 'DROPPING';
            t.hoverTimer = 0;
            t.dropped = true;
            t.ropeIndices = this.spawnParatrooperSquad(t.dropX, t.dropY, 'standard', 1.45);
            this.blasts.push({ x: t.dropX, y: t.dropY, radius: 36, life: 0, maxLife: 0.6, color: '#22c55e', filled: false });
            this.addCallout(t.dropX, t.dropY - 18, 'Fast-roping Standard Paras', '#4ade80');
          }
        } else if (t.state === 'DROPPING') {
          t.hoverTimer += dt;
          t.bank += (0 - t.bank) * Math.min(1, dt * 6);
          if (t.hoverTimer >= t.hoverDuration) {
            const exit = this.pickNearestMapEdge(t.x, t.y, 130);
            t.exitX = exit.x;
            t.exitY = exit.y;
            t.ropeIndices = [];
            t.state = 'OUTBOUND';
          }
        } else {
          const dx = t.exitX - t.x;
          const dy = t.exitY - t.y;
          const dist = Math.hypot(dx, dy) || 1;
          const targetHeading = Math.atan2(dy, dx);
          const diff = this.normalizeAngle(targetHeading - t.heading);
          t.heading = this.normalizeAngle(t.heading + Math.max(-3.6 * dt, Math.min(3.6 * dt, diff)));
          t.bank += (Math.max(-0.35, Math.min(0.35, diff * 0.85)) - t.bank) * Math.min(1, dt * 6);
          t.x += (dx / dist) * 265 * dt;
          t.y += (dy / dist) * 265 * dt;
          if (t.x < -140 || t.x > this.map.width + 140 || t.y < -140 || t.y > this.map.height + 140) {
            this.transports.splice(i, 1);
          }
        }
      } else {
        // C-130 Cargo Plane: straight pass across drop zone, pops 8 Elite Parachutes overhead
        t.x += Math.cos(t.heading) * t.speed * dt;
        t.y += Math.sin(t.heading) * t.speed * dt;
        if (!t.dropped) {
          const toExitX = Math.cos(t.heading);
          const toExitY = Math.sin(t.heading);
          const pastDrop = (t.x - t.dropX) * toExitX + (t.y - t.dropY) * toExitY;
          if (pastDrop >= -18) {
            t.dropped = true;
            t.state = 'DROPPING';
            t.hoverTimer = 0;
            this.spawnParatrooperSquad(t.dropX, t.dropY, 'elite', 1.72);
            this.blasts.push({ x: t.dropX, y: t.dropY, radius: 52, life: 0, maxLife: 0.75, color: '#10b981', filled: false });
            this.addCallout(t.dropX, t.dropY - 22, 'Elite Paras dropping!', '#34d399');
            this.sound.playPlace();
          }
        } else if (t.state === 'DROPPING') {
          t.hoverTimer += dt;
          if (t.hoverTimer >= t.hoverDuration) {
            t.state = 'OUTBOUND';
          }
        } else if (t.x < -280 || t.x > this.map.width + 280 || t.y < -280 || t.y > this.map.height + 280) {
          this.transports.splice(i, 1);
        }
      }
    }
  }

  private updateParatrooperSquads(dt: number): void {
    const a = this.agents;
    const safeZones = this.structures.filter((s) => s.kind === 'safe_zone');
    const gates = this.structures.filter((s) => s.kind === 'gate');

    // Prune dead troopers first so cluster claiming sees only active squads
    for (let sIdx = this.paratrooperSquads.length - 1; sIdx >= 0; sIdx--) {
      const sq = this.paratrooperSquads[sIdx];
      for (let m = sq.memberIndices.length - 1; m >= 0; m--) {
        if (a.state[sq.memberIndices[m]] !== AgentState.Alive) {
          sq.memberIndices.splice(m, 1);
          sq.offsets.splice(m, 1);
        }
      }
      if (sq.memberIndices.length === 0) {
        this.paratrooperSquads.splice(sIdx, 1);
      }
    }

    if (this.paratrooperSquads.length === 0) return;

    // Build shared snapshot of alive zombies and 120px exposed civilian clusters once per tick if needed
    const needsRetarget = this.paratrooperSquads.some((sq) => sq.retargetTimer - dt <= 0);
    let zombies: Array<{ x: number; y: number }> = [];
    interface CivCluster {
      key: string;
      x: number;
      y: number;
      count: number;
      threatened: boolean;
      guardX: number;
      guardY: number;
    }
    const clusters: CivCluster[] = [];

    if (needsRetarget) {
      for (let i = 0; i < a.count; i++) {
        if (a.state[i] === AgentState.Alive && a.kind[i] === AgentKind.Zombie) {
          zombies.push({ x: a.x[i], y: a.y[i] });
        }
      }
      const clusterRadiusSq = 120 * 120;
      const sumX: number[] = [];
      const sumY: number[] = [];
      const counts: number[] = [];

      for (let i = 0; i < a.count; i++) {
        if (
          a.state[i] !== AgentState.Alive ||
          a.kind[i] !== AgentKind.Civilian ||
          a.sheltered[i] === 1 ||
          a.infectionTimer[i] > 0
        ) {
          continue;
        }
        const cx = a.x[i];
        const cy = a.y[i];
        let matched = -1;
        for (let c = 0; c < counts.length; c++) {
          const avgX = sumX[c] / counts[c];
          const avgY = sumY[c] / counts[c];
          const dx = cx - avgX;
          const dy = cy - avgY;
          if (dx * dx + dy * dy <= clusterRadiusSq) {
            matched = c;
            break;
          }
        }
        if (matched !== -1) {
          sumX[matched] += cx;
          sumY[matched] += cy;
          counts[matched]++;
        } else if (counts.length < 40) {
          sumX.push(cx);
          sumY.push(cy);
          counts.push(1);
        }
      }

      for (let c = 0; c < counts.length; c++) {
        const x = sumX[c] / counts[c];
        const y = sumY[c] / counts[c];
        const key = `${Math.round(x / 60)},${Math.round(y / 60)}`;
        let closestZDist = 195;
        let zThreat: { x: number; y: number } | null = null;
        for (let z = 0; z < zombies.length; z++) {
          const zd = Math.hypot(zombies[z].x - x, zombies[z].y - y);
          if (zd < closestZDist) {
            closestZDist = zd;
            zThreat = zombies[z];
          }
        }
        let guardX = x;
        let guardY = y;
        if (zThreat) {
          const tdx = zThreat.x - x;
          const tdy = zThreat.y - y;
          const tLen = Math.hypot(tdx, tdy) || 1;
          const guardDist = Math.min(34, tLen * 0.44);
          guardX = x + (tdx / tLen) * guardDist;
          guardY = y + (tdy / tLen) * guardDist;
          if (
            tLen > 95 &&
            safeZones.length > 0 &&
            sampleFlowGradient(this.nav, this.nav.safeZoneDist, x, y, this.flowScratch)
          ) {
            guardX += this.flowScratch.dx * 24;
            guardY += this.flowScratch.dy * 24;
          }
        }
        clusters.push({
          key,
          x,
          y,
          count: counts[c],
          threatened: zThreat !== null,
          guardX,
          guardY,
        });
      }
    }

    for (let sIdx = 0; sIdx < this.paratrooperSquads.length; sIdx++) {
      const sq = this.paratrooperSquads[sIdx];
      const anyLanded = sq.memberIndices.some((idx) => a.dropTimer[idx] <= 0);
      if (!anyLanded) continue;

      sq.claimLockTimer = Math.max(0, sq.claimLockTimer - dt);
      sq.retargetTimer -= dt;

      if (sq.retargetTimer <= 0) {
        sq.retargetTimer = 0.75;
        let goal: { x: number; y: number } | null = null;

        if (clusters.length > 0) {
          // Count clusters claimed by OTHER active squads so squads automatically spread out
          const otherClaims = new Map<string, number>();
          for (let o = 0; o < this.paratrooperSquads.length; o++) {
            if (o === sIdx) continue;
            const other = this.paratrooperSquads[o];
            if (other.claimedClusterKey) {
              otherClaims.set(other.claimedClusterKey, (otherClaims.get(other.claimedClusterKey) ?? 0) + 1);
            }
          }

          let chosen: CivCluster | null = null;
          // Respect 2.5s claim lock unless cluster cleared/lost
          if (sq.claimLockTimer > 0 && sq.claimedClusterKey) {
            const locked = clusters.find((c) => c.key === sq.claimedClusterKey);
            if (locked) {
              chosen = locked;
            }
          }

          if (!chosen) {
            let bestScore = Infinity;
            for (const c of clusters) {
              const dist = Math.hypot(c.x - sq.anchorX, c.y - sq.anchorY);
              const claimedCount = otherClaims.get(c.key) ?? 0;
              const score =
                dist -
                (c.threatened ? 160 : 0) -
                Math.min(110, c.count * 14) +
                claimedCount * 950;
              if (score < bestScore) {
                bestScore = score;
                chosen = c;
              }
            }
            if (chosen) {
              sq.claimedClusterKey = chosen.key;
              sq.claimLockTimer = 2.5;
            }
          }

          if (chosen) {
            sq.mode = chosen.threatened ? 'ESCORT' : 'RALLY';
            goal = { x: chosen.guardX, y: chosen.guardY };
          }
        } else {
          // No exposed civilians — defend Safe Zones & Road Gates from closest zombie threat
          sq.claimedClusterKey = '';
          sq.claimLockTimer = 0;
          sq.mode = 'DEFEND';
          let bestDefDist = Infinity;
          for (let z = 0; z < zombies.length; z++) {
            const zx = zombies[z].x;
            const zy = zombies[z].y;
            for (let k = 0; k < safeZones.length; k++) {
              const d = Math.hypot(zx - safeZones[k].x, zy - safeZones[k].y);
              if (d < bestDefDist) {
                bestDefDist = d;
                goal = { x: zx, y: zy };
              }
            }
            for (let k = 0; k < gates.length; k++) {
              const d = Math.hypot(zx - gates[k].x, zy - gates[k].y);
              if (d < bestDefDist) {
                bestDefDist = d;
                goal = { x: zx, y: zy };
              }
            }
          }
          if (!goal && zombies.length > 0) {
            goal = zombies[0];
          }
        }

        if (goal) {
          const clampedX = Math.max(24, Math.min(this.map.width - 24, goal.x));
          const clampedY = Math.max(24, Math.min(this.map.height - 24, goal.y));
          const snapGoal = this.isWalkablePoint(clampedX, clampedY)
            ? { x: clampedX, y: clampedY }
            : findNearestWalkableRoadPoint(clampedX, clampedY, this.map, this.nav, 4) ?? { x: clampedX, y: clampedY };
          sq.targetX = snapGoal.x;
          sq.targetY = snapGoal.y;
          const path = findLandPathBetween(this.nav, sq.anchorX, sq.anchorY, sq.targetX, sq.targetY);
          if (path && path.length > 0) {
            sq.path = path;
            sq.pathIndex = 0;
          } else {
            sq.path = [];
            sq.pathIndex = 0;
          }
        }
      }

      // Advance cohesive squad anchor along walkable land/bridge path
      if (sq.pathIndex < sq.path.length) {
        const wp = sq.path[sq.pathIndex];
        const dx = wp.x - sq.anchorX;
        const dy = wp.y - sq.anchorY;
        const dist = Math.hypot(dx, dy);
        if (dist < 10) {
          sq.pathIndex++;
        } else {
          const speed = sq.mode === 'ESCORT' ? sq.moveSpeed * 0.92 : sq.moveSpeed;
          const step = Math.min(dist, speed * dt);
          const nx = sq.anchorX + (dx / dist) * step;
          const ny = sq.anchorY + (dy / dist) * step;
          if (isPointWalkableWithRadius(nx, ny, this.map, 2.5)) {
            sq.anchorX = nx;
            sq.anchorY = ny;
            sq.heading = Math.atan2(dy, dx);
          } else {
            // Try axis-sliding along corner before forcing repath
            if (isPointWalkableWithRadius(nx, sq.anchorY, this.map, 2.5)) {
              sq.anchorX = nx;
            } else if (isPointWalkableWithRadius(sq.anchorX, ny, this.map, 2.5)) {
              sq.anchorY = ny;
            } else {
              sq.retargetTimer = 0;
            }
          }
        }

        // Stuck recovery: if anchor moved < 3px over 1.0s while traveling, nudge toward nearest open road/bridge & repath
        const moved = Math.hypot(sq.anchorX - sq.lastCheckX, sq.anchorY - sq.lastCheckY);
        if (moved >= 3) {
          sq.lastCheckX = sq.anchorX;
          sq.lastCheckY = sq.anchorY;
          sq.stuckTimer = 0;
        } else {
          sq.stuckTimer += dt;
          if (sq.stuckTimer >= 1.0) {
            sq.stuckTimer = 0;
            const open = findNearestWalkableRoadPoint(sq.anchorX, sq.anchorY, this.map, this.nav, 4);
            if (open) {
              const ndx = open.x - sq.anchorX;
              const ndy = open.y - sq.anchorY;
              const nLen = Math.hypot(ndx, ndy);
              if (nLen > 1) {
                const nudge = Math.min(14, nLen);
                sq.anchorX += (ndx / nLen) * nudge;
                sq.anchorY += (ndy / nLen) * nudge;
              }
            }
            sq.lastCheckX = sq.anchorX;
            sq.lastCheckY = sq.anchorY;
            sq.pathIndex = Math.min(sq.path.length, sq.pathIndex + 1);
            sq.retargetTimer = 0;
          }
        }
      } else {
        sq.stuckTimer = 0;
        sq.lastCheckX = sq.anchorX;
        sq.lastCheckY = sq.anchorY;
      }
    }
  }

  private updateGunboats(dt: number): void {
    for (let i = this.gunboats.length - 1; i >= 0; i--) {
      const g = this.gunboats[i];
      g.fireCooldown = Math.max(0, g.fireCooldown - dt);
      g.flashTimer = Math.max(0, g.flashTimer - dt);

      if (g.state === 'INBOUND') {
        const arrived = this.advanceBoatAlongPath(g, 134, dt);
        g.wakeTimer += dt;
        if (g.wakeTimer >= 0.085) {
          g.wakeTimer = 0;
          this.emitWaterWake(g.x, g.y, g.heading, 10);
        }
        if (arrived) {
          g.state = 'LOITER';
          g.path = [];
          g.pathIndex = 0;
          this.addCallout(g.x, g.y - 20, 'Gunboat on station', '#22d3ee');
        }
      } else if (g.state === 'LOITER') {
        g.life += dt;

        // Free-roaming hunter-killer water AI + manual waypoint override
        if (g.manualWaypoint) {
          if (g.pathIndex < g.path.length) {
            const arrived = this.advanceBoatAlongPath(g, 118, dt);
            g.wakeTimer += dt;
            if (g.wakeTimer >= 0.1) {
              g.wakeTimer = 0;
              this.emitWaterWake(g.x, g.y, g.heading, 8);
            }
            if (arrived) {
              g.path = [];
              g.pathIndex = 0;
            }
          } else {
            g.manualHoldTimer -= dt;
            g.orbitAngle += dt * 0.9;
            const tx = g.targetX + Math.cos(g.orbitAngle) * 20;
            const ty = g.targetY + Math.sin(g.orbitAngle) * 20;
            if (isBoatPassablePoint(this.map, this.nav, tx, ty)) {
              const dx = tx - g.x;
              const dy = ty - g.y;
              const d = Math.hypot(dx, dy);
              if (d > 2) {
                const targetH = Math.atan2(dy, dx);
                g.heading = this.normalizeAngle(g.heading + Math.max(-2.6 * dt, Math.min(2.6 * dt, this.normalizeAngle(targetH - g.heading))));
                g.x += (dx / d) * Math.min(d, 40 * dt);
                g.y += (dy / d) * Math.min(d, 40 * dt);
              }
            }
            if (g.manualHoldTimer <= 0) {
              g.manualWaypoint = false;
              g.retargetTimer = 0;
            }
          }
        } else {
          g.retargetTimer -= dt;
          if (g.retargetTimer <= 0) {
            g.retargetTimer = 1.6;
            const zombies: Array<{ x: number; y: number; isBrute: boolean }> = [];
            const a = this.agents;
            for (let z = 0; z < a.count; z++) {
              if (a.state[z] === AgentState.Alive && a.kind[z] === AgentKind.Zombie) {
                zombies.push({
                  x: a.x[z],
                  y: a.y[z],
                  isBrute: a.variant[z] === ZombieVariant.Brute,
                });
              }
            }
            const best = findBestGunboatTarget(this.map, this.nav, g.x, g.y, g.range, zombies);
            if (best && best.path.length > 0) {
              g.targetX = best.x;
              g.targetY = best.y;
              g.path = best.path;
              g.pathIndex = 0;
            }
          }

          if (g.pathIndex < g.path.length) {
            const arrived = this.advanceBoatAlongPath(g, 114, dt);
            g.wakeTimer += dt;
            if (g.wakeTimer >= 0.1) {
              g.wakeTimer = 0;
              this.emitWaterWake(g.x, g.y, g.heading, 8);
            }
            if (arrived) {
              g.path = [];
              g.pathIndex = 0;
            }
          } else {
            // Gentle holding cruise at vantage point while laying down shoreline fire
            g.orbitAngle += dt * 0.8;
            const tx = g.targetX + Math.cos(g.orbitAngle) * 18;
            const ty = g.targetY + Math.sin(g.orbitAngle) * 18;
            if (isBoatPassablePoint(this.map, this.nav, tx, ty)) {
              const dx = tx - g.x;
              const dy = ty - g.y;
              const d = Math.hypot(dx, dy);
              if (d > 2) {
                const targetH = Math.atan2(dy, dx);
                g.heading = this.normalizeAngle(g.heading + Math.max(-2.2 * dt, Math.min(2.2 * dt, this.normalizeAngle(targetH - g.heading))));
                g.x += (dx / d) * Math.min(d, 32 * dt);
                g.y += (dy / d) * Math.min(d, 32 * dt);
              }
            }
          }
        }

        if (g.life >= g.maxLife) {
          const fresh = findWaterRouteFromEdge(this.map, this.nav, g.x, g.y);
          g.path = fresh ? fresh.reverse() : [...g.inboundPath].reverse();
          g.pathIndex = 0;
          g.state = 'OUTBOUND';
          if (this.selectedGunboatId === g.id) this.selectedGunboatId = null;
        }
      } else {
        const done = this.advanceBoatAlongPath(g, 134, dt);
        g.wakeTimer += dt;
        if (g.wakeTimer >= 0.085) {
          g.wakeTimer = 0;
          this.emitWaterWake(g.x, g.y, g.heading, 10);
        }
        if (
          done ||
          g.x < -90 ||
          g.x > this.map.width + 90 ||
          g.y < -90 ||
          g.y > this.map.height + 90
        ) {
          this.gunboats.splice(i, 1);
          continue;
        }
      }

      // Rapid shoreline autocannon firing while inside map bounds and not exiting
      const inBounds = g.x > 0 && g.x < this.map.width && g.y > 0 && g.y < this.map.height;
      if (g.state !== 'OUTBOUND' && inBounds && g.fireCooldown <= 0) {
        const target = this.findBestZombieTarget(g.x, g.y, g.range, false);
        if (target !== -1) {
          g.fireCooldown = 0.14;
          g.flashTimer = 0.08;
          const tx = this.agents.x[target];
          const ty = this.agents.y[target];
          g.turretAngle = Math.atan2(ty - g.y, tx - g.x);
          const mx = g.x + Math.cos(g.turretAngle) * 12;
          const my = g.y + Math.sin(g.turretAngle) * 12;
          this.tracers.push({ x1: mx, y1: my, x2: tx, y2: ty, color: '#67e8f9', width: 1.8, life: 0, maxLife: 0.09 });
          if (this.damageZombie(target, 36, false)) g.kills++;
          if (Math.random() < 0.03) {
            this.spatial.query(tx, ty, 10, (j) => {
              if (this.agents.state[j] === AgentState.Alive && this.agents.kind[j] === AgentKind.Civilian) {
                this.agents.hp[j] -= 12;
                if (this.agents.hp[j] <= 0) {
                  this.agents.state[j] = AgentState.Dead;
                  this.collateralCasualties++;
                  this.endlessLost++;
                }
                return false;
              }
            });
          }
          this.sound.playTurret();
        }
      }
    }
  }

  private spawnBurst(x: number, y: number, color: string, count: number, speed: number): void {
    if (this.particles.length >= MAX_ACTIVE_PARTICLES) return;
    const allowed = Math.min(count, MAX_ACTIVE_PARTICLES - this.particles.length);
    for (let i = 0; i < allowed; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.35 + Math.random() * 0.85);
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 1.6 + Math.random() * 2.2,
        color,
        life: 0,
        maxLife: 0.25 + Math.random() * 0.35,
      });
    }
  }

  private updateEffectsOnly(dt: number): void {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      this.tracers[i].life += dt;
      if (this.tracers[i].life >= this.tracers[i].maxLife) this.tracers.splice(i, 1);
    }
    if (this.tracers.length > MAX_ACTIVE_TRACERS) {
      this.tracers.splice(0, this.tracers.length - MAX_ACTIVE_TRACERS);
    }
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      this.blasts[i].life += dt;
      if (this.blasts[i].life >= this.blasts[i].maxLife) this.blasts.splice(i, 1);
    }
    if (this.blasts.length > MAX_ACTIVE_BLASTS) {
      this.blasts.splice(0, this.blasts.length - MAX_ACTIVE_BLASTS);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.92;
      p.vy *= 0.92;
      if (p.life >= p.maxLife) this.particles.splice(i, 1);
    }
    if (this.particles.length > MAX_ACTIVE_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_ACTIVE_PARTICLES);
    }
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.life += dt;
      c.y -= 18 * dt;
      if (c.life >= c.maxLife) this.callouts.splice(i, 1);
    }
  }

  private updateCounts(): void {
    const a = this.agents;
    let civ = 0;
    let shelt = 0;
    let inf = 0;
    let zom = 0;
    let sol = 0;

    for (let i = 0; i < a.count; i++) {
      if (a.state[i] !== AgentState.Alive) continue;
      const k = a.kind[i];
      if (k === AgentKind.Civilian) {
        civ++;
        if (a.sheltered[i] === 1) shelt++;
        if (a.infectionTimer[i] > 0) inf++;
      } else if (k === AgentKind.Zombie) {
        zom++;
      } else if (k === AgentKind.Soldier) {
        sol++;
      }
    }

    this.civiliansAlive = civ;
    this.civiliansSheltered = shelt;
    this.civiliansInfected = inf;
    this.zombiesAlive = zom;
    this.soldiersAlive = sol;
  }

  getHudSnapshot(): HudSnapshot {
    const savedTotal = this.mode === 'campaign' ? this.civiliansAlive + this.rescuedCount : this.civiliansAlive;
    const percent = this.initialCivilians > 0 ? Math.round((savedTotal / this.initialCivilians) * 1000) / 10 : 0;
    const sel = this.selectedStructureId !== null ? this.structures.find((s) => s.id === this.selectedStructureId) ?? null : null;
    const intactBridges = this.map.bridges.filter((b) => b.status === 'intact').length;

    return {
      mode: this.mode,
      phase: this.phase,
      speed: this.speed,
      preset: this.map.preset,
      seed: this.map.seed,
      mapName: this.map.name,
      initialCivilians: this.initialCivilians,
      civiliansAlive: this.civiliansAlive,
      civiliansSheltered: this.civiliansSheltered,
      civiliansInfected: this.civiliansInfected,
      zombiesAlive: this.zombiesAlive,
      soldiersAlive: this.soldiersAlive,
      zombiesEliminated: this.zombiesEliminated,
      collateralCasualties: this.collateralCasualties,
      budget: this.budget,
      elapsedSeconds: this.elapsedSeconds,
      survivorPercent: percent,
      rank: computeRank(percent),
      wave: this.wave,
      wavesCleared:
        this.mode === 'endless'
          ? Math.max(this.wavesCleared, Math.max(0, this.wave - 1))
          : this.wavesCleared,
      rescuedCount: this.rescuedCount,
      evacFundingEarned: this.evacFundingEarned,
      endlessLost: this.endlessLost,
      endlessCollapseLimit: ENDLESS_COLLAPSE_LIMIT,
      queuedZombies: this.getQueuedZombieCount(),
      cooldowns: { ...this.cooldowns },
      cooldownMax: {
        sniper: TOOL_DEFS.sniper.cooldown,
        turret: TOOL_DEFS.turret.cooldown,
        mortar: TOOL_DEFS.mortar.cooldown,
        paratroopers: TOOL_DEFS.paratroopers.cooldown,
        elite_paratroopers: TOOL_DEFS.elite_paratroopers.cooldown,
        safe_zone: TOOL_DEFS.safe_zone.cooldown,
        gate: TOOL_DEFS.gate.cooldown,
        demolish_bridge: TOOL_DEFS.demolish_bridge.cooldown,
        airstrike: TOOL_DEFS.airstrike.cooldown,
        napalm: TOOL_DEFS.napalm.cooldown,
        helicopter: TOOL_DEFS.helicopter.cooldown,
        ac130: TOOL_DEFS.ac130.cooldown,
        gunboat: TOOL_DEFS.gunboat.cooldown,
      },
      intactBridges,
      activeVectors: this.activeVectors.map((v) => ({
        id: v.id,
        kind: v.kind,
        label: v.label,
        countdown: Math.ceil(v.countdown),
      })),
      selectedStructure: sel
        ? {
            id: sel.id,
            kind: sel.kind,
            hp: Math.ceil(sel.hp),
            maxHp: sel.maxHp,
            kills: sel.kills,
            refund: this.getRefundAmount(sel),
            repairCost: this.getRepairCost(sel),
            range: sel.range,
            minRange: sel.minRange,
            radius: sel.radius,
          }
        : null,
      selectedGunship: (() => {
        if (this.selectedGunshipId === null) return null;
        const g = this.helicopters.find((h) => h.id === this.selectedGunshipId && h.state !== 'OUTBOUND');
        if (!g) return null;
        return {
          id: g.id,
          timeLeft: Math.max(0, Math.ceil(g.maxLife - g.life)),
          kills: g.kills,
          manualWaypoint: g.manualWaypoint,
        };
      })(),
      activeGunshipCount: this.helicopters.filter((h) => h.state !== 'OUTBOUND').length,
      selectedGunboat: (() => {
        if (this.selectedGunboatId === null) return null;
        const b = this.gunboats.find((g) => g.id === this.selectedGunboatId && g.state !== 'OUTBOUND');
        if (!b) return null;
        return {
          id: b.id,
          timeLeft: Math.max(0, Math.ceil(b.maxLife - b.life)),
          kills: b.kills,
          manualWaypoint: b.manualWaypoint,
        };
      })(),
      activeGunboatCount: this.gunboats.filter((g) => g.state !== 'OUTBOUND').length,
      cheats: { ...this.cheats },
      cheatsUsedThisRun: this.cheatsUsedThisRun,
      muted: this.sound.isMuted(),
    };
  }
}
