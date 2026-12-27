import { NAV_CELL_SIZE, TERRAIN_CELL_SIZE, WORLD_HEIGHT, WORLD_WIDTH } from './config';
import { SeededRNG } from './rng';
import {
  TerrainCell,
  type BridgeSegment,
  type BuildingFootprint,
  type CityMapData,
  type HighwayEntry,
  type MapPreset,
  type ParkZone,
  type PierSegment,
  type PopulationCluster,
  type RoadPath,
  type RoadSegment,
  type Roundabout,
  type SandZone,
  type SpawnPoint,
  type TerrainGrid,
  type Vec2,
  type WaterChannel,
} from './types';

export interface NavGrid {
  cellSize: number;
  cols: number;
  rows: number;
  walkable: Uint8Array;
  isWater: Uint8Array;
  isBridge: Uint8Array;
  isRoad: Uint8Array;
  isSand: Uint8Array;
  losBlocked: Uint8Array;
  /** 1 on WATER or intact BRIDGE (boats pass underneath); 0 on land, piers, and destroyed bridge rubble */
  boatPassable: Uint8Array;
  safeZoneDist: Float32Array;
  zombieTargetDist: Float32Array;
  bfsQueue: Int32Array;
  inQueue: Uint8Array;
  waterDist: Float32Array;
  waterParent: Int32Array;
  waterVisited: Uint8Array;
  landParent: Int32Array;
  landVisited: Uint8Array;
  landQueue: Int32Array;
}

const CITY_ADJECTIVES = ['Alder', 'Harbor', 'Cedar', 'Iron', 'West', 'Briar', 'Red', 'Port', 'Granite', 'Oak'];
const CITY_NOUNS = ['Crossing', 'Reach', 'Basin', 'Hollow', 'Bend', 'Point', 'Ward', 'Fork', 'Sound', 'Heights'];
const BRIDGE_NAMES = ['North Span', 'Market Bridge', 'Central Viaduct', 'Harbor Bridge', 'South Crossing', 'Old Stone Span'];

/* -------------------------------------------------------------------------- */
/*  Spline & Geometry Utilities                                               */
/* -------------------------------------------------------------------------- */

function sampleCubicBezier(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, steps: number): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    pts.push({
      x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
      y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
    });
  }
  return pts;
}

function buildWaterPolygon(points: Vec2[], widths: number[]): Vec2[] {
  const left: Vec2[] = [];
  const right: Vec2[] = [];
  for (let i = 0; i < points.length; i++) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const hw = widths[i];
    left.push({ x: points[i].x + nx * hw, y: points[i].y + ny * hw });
    right.push({ x: points[i].x - nx * hw, y: points[i].y - ny * hw });
  }
  return left.concat(right.reverse());
}

function samplePolylineAtY(points: Vec2[], widths: number[], targetY: number): { x: number; halfWidth: number; angle: number } {
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if ((a.y <= targetY && b.y >= targetY) || (a.y >= targetY && b.y <= targetY)) {
      const t = (targetY - a.y) / (b.y - a.y || 1);
      const x = a.x + (b.x - a.x) * t;
      const halfWidth = widths[i] + (widths[i + 1] - widths[i]) * t;
      const bankAngle = Math.atan2(b.y - a.y, b.x - a.x);
      let normalAngle = bankAngle - Math.PI * 0.5;
      if (Math.cos(normalAngle) < 0) normalAngle += Math.PI;
      // Gently clamp extreme skew so bridges stay clean and readable
      normalAngle = Math.max(-0.42, Math.min(0.42, normalAngle));
      return { x, halfWidth, angle: normalAngle };
    }
  }
  const mid = Math.floor(points.length / 2);
  return { x: points[mid].x, halfWidth: widths[mid], angle: 0 };
}

function makeBridgePolygon(x1: number, y1: number, x2: number, y2: number, width: number): Vec2[] {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const nx = -Math.sin(angle) * (width * 0.5);
  const ny = Math.cos(angle) * (width * 0.5);
  return [
    { x: x1 + nx, y: y1 + ny },
    { x: x2 + nx, y: y2 + ny },
    { x: x2 - nx, y: y2 - ny },
    { x: x1 - nx, y: y1 - ny },
  ];
}

function makeBridge(id: string, name: string, cx: number, cy: number, angle: number, length: number, width: number): BridgeSegment {
  const dx = Math.cos(angle) * (length * 0.5);
  const dy = Math.sin(angle) * (length * 0.5);
  const x1 = cx - dx;
  const y1 = cy - dy;
  const x2 = cx + dx;
  const y2 = cy + dy;
  return {
    id,
    name,
    x1,
    y1,
    x2,
    y2,
    width,
    angle,
    length,
    cx,
    cy,
    polygon: makeBridgePolygon(x1, y1, x2, y2, width),
    status: 'intact',
    detonateTimer: 0,
  };
}

/**
 * Generates a smooth cubic Bezier highway approach aligned EXACTLY with the
 * bridge's unit tangent vector so joints have zero kinks or sharp corners.
 */
function buildBridgeApproach(
  from: Vec2,
  toBridgeEnd: Vec2,
  bridgeAngle: number,
  side: 'left' | 'right',
  tangentLen = 95,
): Vec2[] {
  const tx = Math.cos(bridgeAngle);
  const ty = Math.sin(bridgeAngle);
  const sign = side === 'left' ? -1 : 1;
  // Control point leaving/entering the bridge follows bridge tangent directly
  const pBridgeCtrl = {
    x: toBridgeEnd.x + tx * sign * tangentLen,
    y: toBridgeEnd.y + ty * sign * tangentLen,
  };
  const pFromCtrl = {
    x: from.x + (toBridgeEnd.x - from.x) * 0.35,
    y: from.y + (toBridgeEnd.y - from.y) * 0.15,
  };
  const pts = sampleCubicBezier(from, pFromCtrl, pBridgeCtrl, toBridgeEnd, 20);
  // Slight overlap into bridge deck guarantees seamless asphalt + grid connectivity
  pts.push({
    x: toBridgeEnd.x - tx * sign * 14,
    y: toBridgeEnd.y - ty * sign * 14,
  });
  return pts;
}

function connectRoundaboutSpoke(rb: Roundabout, target: Vec2, bridgeAngle?: number, bridgeSide?: 'left' | 'right'): Vec2[] {
  const ang = Math.atan2(target.y - rb.y, target.x - rb.x);
  const midR = (rb.innerRadius + rb.outerRadius) * 0.5;
  const start = { x: rb.x + Math.cos(ang) * midR, y: rb.y + Math.sin(ang) * midR };
  const c1 = { x: start.x + Math.cos(ang) * 70, y: start.y + Math.sin(ang) * 70 };
  let c2: Vec2;
  if (bridgeAngle !== undefined && bridgeSide) {
    const sign = bridgeSide === 'left' ? -1 : 1;
    c2 = {
      x: target.x + Math.cos(bridgeAngle) * sign * 88,
      y: target.y + Math.sin(bridgeAngle) * sign * 88,
    };
  } else {
    c2 = { x: target.x - (target.x - start.x) * 0.3, y: target.y - (target.y - start.y) * 0.3 };
  }
  const pts = sampleCubicBezier(start, c1, c2, target, 18);
  if (bridgeAngle !== undefined && bridgeSide) {
    const sign = bridgeSide === 'left' ? -1 : 1;
    pts.push({
      x: target.x - Math.cos(bridgeAngle) * sign * 14,
      y: target.y - Math.sin(bridgeAngle) * sign * 14,
    });
  }
  return pts;
}

function roadPathsToSegments(roadPaths: RoadPath[]): RoadSegment[] {
  const segs: RoadSegment[] = [];
  for (const path of roadPaths) {
    const tier: 'arterial' | 'street' =
      path.tier === 'highway' || path.tier === 'arterial' ? 'arterial' : 'street';
    for (let i = 0; i < path.points.length - 1; i++) {
      segs.push({
        x1: path.points[i].x,
        y1: path.points[i].y,
        x2: path.points[i + 1].x,
        y2: path.points[i + 1].y,
        width: path.width,
        tier,
      });
    }
  }
  return segs;
}

function createPolygonPark(rng: SeededRNG, cx: number, cy: number, rx: number, ry: number, sides = 8): ParkZone {
  const polygon: Vec2[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + rng.range(-0.12, 0.12);
    const rr = rng.range(0.86, 1.08);
    const px = cx + Math.cos(a) * rx * rr;
    const py = cy + Math.sin(a) * ry * rr;
    polygon.push({ x: px, y: py });
    minX = Math.min(minX, px);
    minY = Math.min(minY, py);
    maxX = Math.max(maxX, px);
    maxY = Math.max(maxY, py);
  }
  const trees: Vec2[] = [];
  const count = Math.max(10, Math.floor((rx * ry) / 400));
  for (let i = 0; i < count * 3 && trees.length < count; i++) {
    const tx = rng.range(minX + 10, maxX - 10);
    const ty = rng.range(minY + 10, maxY - 10);
    if (isPointInPolygon(tx, ty, polygon)) {
      trees.push({ x: tx, y: ty });
    }
  }
  return { polygon, x: minX, y: minY, w: maxX - minX, h: maxY - minY, trees };
}

function makeBuildingPoly(cx: number, cy: number, w: number, h: number, angle: number, lShape: boolean, rng: SeededRNG): Vec2[] {
  const hw = w * 0.5;
  const hh = h * 0.5;
  let local: Vec2[];

  if (lShape && w >= 40 && h >= 34) {
    const cutX = hw - w * rng.range(0.36, 0.46);
    const cutY = hh - h * rng.range(0.36, 0.46);
    const flip = rng.next() > 0.5 ? 1 : -1;
    local =
      flip > 0
        ? [
            { x: -hw, y: -hh },
            { x: hw, y: -hh },
            { x: hw, y: cutY },
            { x: cutX, y: cutY },
            { x: cutX, y: hh },
            { x: -hw, y: hh },
          ]
        : [
            { x: -hw, y: -hh },
            { x: cutX, y: -hh },
            { x: cutX, y: cutY },
            { x: hw, y: cutY },
            { x: hw, y: hh },
            { x: -hw, y: hh },
          ];
  } else {
    local = [
      { x: -hw, y: -hh },
      { x: hw, y: -hh },
      { x: hw, y: hh },
      { x: -hw, y: hh },
    ];
  }

  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return local.map((p) => ({
    x: cx + p.x * c - p.y * s,
    y: cy + p.x * s + p.y * c,
  }));
}

function polyBounds(poly: Vec2[]): { x: number; y: number; w: number; h: number; cx: number; cy: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) * 0.5, cy: (minY + maxY) * 0.5 };
}

/* -------------------------------------------------------------------------- */
/*  High-Resolution 6px Terrain Grid Rasterizer                               */
/* -------------------------------------------------------------------------- */

function createEmptyTerrainGrid(): TerrainGrid {
  const cols = Math.ceil(WORLD_WIDTH / TERRAIN_CELL_SIZE);
  const rows = Math.ceil(WORLD_HEIGHT / TERRAIN_CELL_SIZE);
  return {
    cellSize: TERRAIN_CELL_SIZE,
    cols,
    rows,
    cells: new Uint8Array(cols * rows),
    fireTimer: new Float32Array(cols * rows),
  };
}

function rasterizeWaterToTerrain(terrain: TerrainGrid, water: WaterChannel[]): void {
  const canvas = document.createElement('canvas');
  canvas.width = terrain.cols;
  canvas.height = terrain.rows;
  const ctx = canvas.getContext('2d')!;
  const s = 1 / terrain.cellSize;

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0000ff';

  for (const wc of water) {
    if (wc.polygon.length < 3) continue;
    ctx.beginPath();
    ctx.moveTo(wc.polygon[0].x * s, wc.polygon[0].y * s);
    for (let i = 1; i < wc.polygon.length; i++) ctx.lineTo(wc.polygon[i].x * s, wc.polygon[i].y * s);
    ctx.closePath();
    ctx.fill();
  }

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 0; i < terrain.cells.length; i++) {
    if (data[i * 4 + 2] > 96) terrain.cells[i] = TerrainCell.Water;
  }
}

function rasterizeSandToTerrain(terrain: TerrainGrid, sandZones: SandZone[]): void {
  if (sandZones.length === 0) return;
  const canvas = document.createElement('canvas');
  canvas.width = terrain.cols;
  canvas.height = terrain.rows;
  const ctx = canvas.getContext('2d')!;
  const s = 1 / terrain.cellSize;

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffaa00';

  for (const sz of sandZones) {
    if (sz.polygon.length < 3) continue;
    ctx.beginPath();
    ctx.moveTo(sz.polygon[0].x * s, sz.polygon[0].y * s);
    for (let i = 1; i < sz.polygon.length; i++) ctx.lineTo(sz.polygon[i].x * s, sz.polygon[i].y * s);
    ctx.closePath();
    ctx.fill();
  }

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 0; i < terrain.cells.length; i++) {
    if (data[i * 4] > 96 && terrain.cells[i] === TerrainCell.Sidewalk) {
      terrain.cells[i] = TerrainCell.Sand;
    }
  }
}

function rasterizePiersToTerrain(terrain: TerrainGrid, piers: PierSegment[]): void {
  if (piers.length === 0) return;
  const canvas = document.createElement('canvas');
  canvas.width = terrain.cols;
  canvas.height = terrain.rows;
  const ctx = canvas.getContext('2d')!;
  const s = 1 / terrain.cellSize;

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#00ffaa';

  const drawPoly = (poly: Vec2[]) => {
    if (poly.length < 3) return;
    ctx.beginPath();
    ctx.moveTo(poly[0].x * s, poly[0].y * s);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x * s, poly[i].y * s);
    ctx.closePath();
    ctx.fill();
  };

  for (const p of piers) {
    drawPoly(p.polygon);
    if (p.headPolygon) drawPoly(p.headPolygon);
  }

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 0; i < terrain.cells.length; i++) {
    if (data[i * 4 + 1] > 96) {
      terrain.cells[i] = TerrainCell.Pier;
    }
  }
}

function rasterizeLandPolygonsOnOcean(terrain: TerrainGrid, islands: Vec2[][]): void {
  // Start entire map as open ocean, then carve out organic islands as Sidewalk
  terrain.cells.fill(TerrainCell.Water);
  const canvas = document.createElement('canvas');
  canvas.width = terrain.cols;
  canvas.height = terrain.rows;
  const ctx = canvas.getContext('2d')!;
  const s = 1 / terrain.cellSize;

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#00ff00';

  for (const poly of islands) {
    if (poly.length < 3) continue;
    ctx.beginPath();
    ctx.moveTo(poly[0].x * s, poly[0].y * s);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x * s, poly[i].y * s);
    ctx.closePath();
    ctx.fill();
  }

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 0; i < terrain.cells.length; i++) {
    if (data[i * 4 + 1] > 96) {
      terrain.cells[i] = TerrainCell.Sidewalk;
    }
  }
}

function filterValidLandEntries(entries: HighwayEntry[], terrain: TerrainGrid): HighwayEntry[] {
  const valid: HighwayEntry[] = [];
  for (const e of entries) {
    const c = sampleTerrainCell(terrain, e.x, e.y);
    if (c !== TerrainCell.Water && c !== TerrainCell.Building) {
      valid.push(e);
      continue;
    }
    // Search small inward nudge along direction vector in case border sample clipped a wall/corner
    let found = false;
    for (let step = 12; step <= 48; step += 12) {
      const tx = Math.max(18, Math.min(WORLD_WIDTH - 18, e.x + e.dirX * step));
      const ty = Math.max(18, Math.min(WORLD_HEIGHT - 18, e.y + e.dirY * step));
      const tc = sampleTerrainCell(terrain, tx, ty);
      if (tc !== TerrainCell.Water && tc !== TerrainCell.Building) {
        valid.push({ ...e, x: tx, y: ty });
        found = true;
        break;
      }
    }
    if (!found) {
      // Drop ocean-only invalid entries so waves/refugees never spawn in water
      continue;
    }
  }
  return valid;
}

function rasterizeRoadsAndBridgesToTerrain(
  terrain: TerrainGrid,
  roadPaths: RoadPath[],
  roundabouts: Roundabout[],
  bridges: BridgeSegment[],
): void {
  const canvas = document.createElement('canvas');
  canvas.width = terrain.cols;
  canvas.height = terrain.rows;
  const ctx = canvas.getContext('2d')!;
  const s = 1 / terrain.cellSize;

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#ff0000';
  for (const path of roadPaths) {
    if (path.points.length < 2) continue;
    ctx.lineWidth = Math.max(2, path.width * s + 0.5);
    ctx.beginPath();
    ctx.moveTo(path.points[0].x * s, path.points[0].y * s);
    for (let i = 1; i < path.points.length; i++) ctx.lineTo(path.points[i].x * s, path.points[i].y * s);
    ctx.stroke();
  }

  for (const rb of roundabouts) {
    const midR = (rb.innerRadius + rb.outerRadius) * 0.5;
    ctx.lineWidth = Math.max(2.5, (rb.outerRadius - rb.innerRadius) * s + 0.5);
    ctx.beginPath();
    ctx.arc(rb.x * s, rb.y * s, midR * s, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Rasterize bridges slightly wider with generous circular landing aprons at both endpoints
  // so diagonal spans (e.g. Archipelago Southern Causeway) NEVER leave a 1-cell WATER seam.
  ctx.fillStyle = '#00ff00';
  for (const b of bridges) {
    const padW = Math.max(b.width, 36) * s;
    ctx.beginPath();
    ctx.lineWidth = padW;
    ctx.lineCap = 'round';
    ctx.moveTo(b.x1 * s, b.y1 * s);
    ctx.lineTo(b.x2 * s, b.y2 * s);
    ctx.strokeStyle = '#00ff00';
    ctx.stroke();

    const apronR = Math.max(3.2, b.width * 0.65 * s);
    ctx.beginPath();
    ctx.arc(b.x1 * s, b.y1 * s, apronR, 0, Math.PI * 2);
    ctx.arc(b.x2 * s, b.y2 * s, apronR, 0, Math.PI * 2);
    ctx.fill();
  }

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 0; i < terrain.cells.length; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    if (g > 96) {
      terrain.cells[i] = TerrainCell.Bridge;
    } else if (r > 96 && terrain.cells[i] !== TerrainCell.Water && terrain.cells[i] !== TerrainCell.Pier) {
      terrain.cells[i] = TerrainCell.Road;
    }
  }
}

/**
 * Generates cohesive secondary streets that ALWAYS terminate cleanly at existing
 * road intersections, roundabouts, or map borders — zero dangling stubs!
 */
function addConnectedStreetBand(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  waveAmp: number,
  wavePhase: number,
  terrain: TerrainGrid,
  roadPaths: RoadPath[],
): void {
  const totalLen = Math.hypot(x2 - x1, y2 - y1);
  if (totalLen < 40) return;
  const steps = Math.ceil(totalLen / 8);
  const dx = (x2 - x1) / totalLen;
  const dy = (y2 - y1) / totalLen;
  const nx = -dy;
  const ny = dx;

  let activeRun: Vec2[] = [];
  let startedOnAnchor = false;

  const isAnchor = (wx: number, wy: number): boolean => {
    if (wx <= 12 || wy <= 12 || wx >= WORLD_WIDTH - 12 || wy >= WORLD_HEIGHT - 12) return true;
    const c = sampleTerrainCell(terrain, wx, wy);
    return c === TerrainCell.Road || c === TerrainCell.Bridge;
  };

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const wave = Math.sin(t * Math.PI * 2 + wavePhase) * waveAmp * Math.sin(t * Math.PI);
    const wx = x1 + (x2 - x1) * t + nx * wave;
    const wy = y1 + (y2 - y1) * t + ny * wave;
    const cell = sampleTerrainCell(terrain, wx, wy);
    const inWater = cell === TerrainCell.Water;
    const onAnchor = isAnchor(wx, wy);

    if (inWater) {
      // Stop cleanly before river shoreline — never dangle onto open water!
      activeRun = [];
      startedOnAnchor = false;
      continue;
    }

    if (activeRun.length === 0) {
      activeRun.push({ x: wx, y: wy });
      startedOnAnchor = onAnchor;
    } else {
      activeRun.push({ x: wx, y: wy });
      // Commit segment strictly when it spans between two connected anchors (road/border -> road/border)
      if (onAnchor && activeRun.length >= 6) {
        if (startedOnAnchor) {
          roadPaths.push({ points: activeRun, width, tier: 'street' });
        }
        // Keep overlapping endpoint so next segment chains cleanly across the intersection
        activeRun = [{ x: wx, y: wy }];
        startedOnAnchor = true;
      }
    }
  }
}

function rasterizeSingleBuildingToTerrain(terrain: TerrainGrid, poly: Vec2[]): void {
  const b = polyBounds(poly);
  const cs = terrain.cellSize;
  const minCx = Math.max(0, Math.floor(b.x / cs));
  const maxCx = Math.min(terrain.cols - 1, Math.ceil((b.x + b.w) / cs));
  const minCy = Math.max(0, Math.floor(b.y / cs));
  const maxCy = Math.min(terrain.rows - 1, Math.ceil((b.y + b.h) / cs));

  for (let cy = minCy; cy <= maxCy; cy++) {
    const wy = cy * cs + cs * 0.5;
    for (let cx = minCx; cx <= maxCx; cx++) {
      const wx = cx * cs + cs * 0.5;
      if (isPointInPolygon(wx, wy, poly)) {
        terrain.cells[cy * terrain.cols + cx] = TerrainCell.Building;
      }
    }
  }
}

function canPlaceBuildingOnTerrain(
  terrain: TerrainGrid,
  poly: Vec2[],
  parks: ParkZone[],
  roundabouts: Roundabout[],
  pad = 8,
): boolean {
  const b = polyBounds(poly);
  if (b.x < 16 || b.y < 16 || b.x + b.w > WORLD_WIDTH - 16 || b.y + b.h > WORLD_HEIGHT - 16) return false;

  for (const rb of roundabouts) {
    if (Math.hypot(b.cx - rb.x, b.cy - rb.y) < rb.outerRadius + Math.hypot(b.w, b.h) * 0.44 + 8) {
      return false;
    }
  }

  for (const pk of parks) {
    if (b.x < pk.x + pk.w + 6 && b.x + b.w > pk.x - 6 && b.y < pk.y + pk.h + 6 && b.y + b.h > pk.y - 6) {
      if (isPointInPolygon(b.cx, b.cy, pk.polygon)) return false;
      for (const p of poly) {
        if (isPointInPolygon(p.x, p.y, pk.polygon)) return false;
      }
    }
  }

  const cs = terrain.cellSize;
  const minCx = Math.max(0, Math.floor((b.x - pad) / cs));
  const maxCx = Math.min(terrain.cols - 1, Math.ceil((b.x + b.w + pad) / cs));
  const minCy = Math.max(0, Math.floor((b.y - pad) / cs));
  const maxCy = Math.min(terrain.rows - 1, Math.ceil((b.y + b.h + pad) / cs));

  for (let cy = minCy; cy <= maxCy; cy++) {
    const rowOff = cy * terrain.cols;
    for (let cx = minCx; cx <= maxCx; cx++) {
      if (terrain.cells[rowOff + cx] !== TerrainCell.Sidewalk) return false;
    }
  }
  return true;
}

/**
 * Dense city-wide block filling pass so enclosed blocks on every bank/island
 * contain crisp, inset rectangular & L-shaped buildings with zero empty voids.
 */
function fillCityBlocksWithBuildings(
  rng: SeededRNG,
  terrain: TerrainGrid,
  parks: ParkZone[],
  roundabouts: Roundabout[],
  angleFn: (x: number, y: number) => number,
): BuildingFootprint[] {
  const buildings: BuildingFootprint[] = [];
  const stepX = 56;
  const stepY = 50;

  for (let gy = 34; gy < WORLD_HEIGHT - 34; gy += stepY) {
    for (let gx = 34; gx < WORLD_WIDTH - 34; gx += stepX) {
      const wx = gx + rng.range(-7, 7);
      const wy = gy + rng.range(-6, 6);
      if (sampleTerrainCell(terrain, wx, wy) !== TerrainCell.Sidewalk) continue;

      const angle = angleFn(wx, wy);
      const lShape = rng.next() > 0.52;
      // Try larger landmark/block building first, then smaller infill footprints
      const attempts = [
        { w: rng.range(48, 72), h: rng.range(36, 54), l: lShape },
        { w: rng.range(36, 52), h: rng.range(28, 42), l: false },
        { w: rng.range(26, 36), h: rng.range(22, 32), l: false },
      ];

      for (const att of attempts) {
        const poly = makeBuildingPoly(wx, wy, att.w, att.h, angle, att.l, rng);
        if (!canPlaceBuildingOnTerrain(terrain, poly, parks, roundabouts, 8)) continue;

        const bounds = polyBounds(poly);
        const roll = rng.next();
        const kind: BuildingFootprint['kind'] =
          roll < 0.44 ? 'residential' : roll < 0.78 ? 'commercial' : roll < 0.92 ? 'industrial' : 'civic';

        rasterizeSingleBuildingToTerrain(terrain, poly);
        buildings.push({
          polygon: poly,
          x: bounds.x,
          y: bounds.y,
          w: bounds.w,
          h: bounds.h,
          cx: bounds.cx,
          cy: bounds.cy,
          angle,
          kind,
          shade: rng.range(0.9, 1.12),
        });
        break;
      }
    }
  }

  return buildings;
}

/* -------------------------------------------------------------------------- */
/*  Public Map Generator Entry Point                                          */
/* -------------------------------------------------------------------------- */

export function generateCityMap(preset: MapPreset, seed: number): CityMapData {
  const rng = new SeededRNG(seed);
  const name = `${rng.pick(CITY_ADJECTIVES)} ${rng.pick(CITY_NOUNS)}`;
  if (preset === 'harbor') return buildHarborDocks(seed, name, rng);
  if (preset === 'beach') return buildCoastalBeach(seed, name, rng);
  if (preset === 'archipelago') return buildArchipelago(seed, name, rng);
  if (preset === 'dense_grid') return buildOldQuarter(seed, name, rng);
  if (preset === 'island_bridges') return buildIslandBridges(seed, name, rng);
  return buildRiverCity(seed, name, rng);
}

/* -------------------------------------------------------------------------- */
/*  Biome 1: Harbor Docks (Ocean + Seawall + 3 Piers + Shipping Containers)   */
/* -------------------------------------------------------------------------- */

function buildHarborDocks(seed: number, name: string, rng: SeededRNG): CityMapData {
  const w = WORLD_WIDTH;
  const h = WORLD_HEIGHT;
  const seawallX = Math.round(w * 0.7); // Right 30% open ocean

  const oceanPoly: Vec2[] = [
    { x: seawallX, y: -40 },
    { x: w + 60, y: -40 },
    { x: w + 60, y: h + 40 },
    { x: seawallX, y: h + 40 },
  ];
  const water: WaterChannel[] = [{ points: [], widths: [], polygon: oceanPoly }];

  const terrain = createEmptyTerrainGrid();
  rasterizeWaterToTerrain(terrain, water);

  // 3 long, narrow concrete piers extending into open water (each wide enough for 1 Road Gate)
  const pierYs = [220, 510, 800];
  const piers: PierSegment[] = pierYs.map((py, idx) => {
    const pw = 36;
    const x1 = seawallX - 18;
    const x2 = w - 85 - (idx === 1 ? -18 : rng.range(-12, 22));
    const headW = 46;
    const headH = 74;
    return {
      id: `pier-${idx}`,
      x1,
      y1: py,
      x2,
      y2: py,
      width: pw,
      polygon: [
        { x: x1, y: py - pw * 0.5 },
        { x: x2, y: py - pw * 0.5 },
        { x: x2, y: py + pw * 0.5 },
        { x: x1, y: py + pw * 0.5 },
      ],
      headPolygon: [
        { x: x2 - headW, y: py - headH * 0.5 },
        { x: x2, y: py - headH * 0.5 },
        { x: x2, y: py + headH * 0.5 },
        { x: x2 - headW, y: py + headH * 0.5 },
      ],
    };
  });
  rasterizePiersToTerrain(terrain, piers);

  // Coastal Avenue right behind the seawall + cohesive inland arterial grid
  const rb1: Roundabout = { x: 405, y: 510, innerRadius: 28, outerRadius: 56 };
  const roundabouts: Roundabout[] = [rb1];
  const roadPaths: RoadPath[] = [];

  const coastalAveX = seawallX - 36;
  roadPaths.push({ points: [{ x: coastalAveX, y: -20 }, { x: coastalAveX, y: h + 20 }], width: 34, tier: 'highway' });
  roadPaths.push({ points: [{ x: 870, y: -20 }, { x: 870, y: h + 20 }], width: 24, tier: 'arterial' });
  roadPaths.push({ points: [{ x: 650, y: -20 }, { x: 650, y: h + 20 }], width: 28, tier: 'highway' });
  roadPaths.push({ points: [{ x: 165, y: -20 }, { x: 165, y: h + 20 }], width: 24, tier: 'arterial' });
  roadPaths.push({ points: [{ x: 405, y: -20 }, { x: rb1.x, y: rb1.y - 42 }], width: 28, tier: 'arterial' });
  roadPaths.push({ points: [{ x: rb1.x, y: rb1.y + 42 }, { x: 405, y: h + 20 }], width: 28, tier: 'arterial' });

  // Horizontal avenues aligned cleanly with all 3 piers
  roadPaths.push({ points: [{ x: -20, y: 220 }, { x: coastalAveX + 18, y: 220 }], width: 30, tier: 'highway' });
  roadPaths.push({ points: [{ x: -20, y: 510 }, { x: rb1.x - 42, y: rb1.y }], width: 32, tier: 'highway' });
  roadPaths.push({ points: [{ x: rb1.x + 42, y: rb1.y }, { x: coastalAveX + 18, y: 510 }], width: 32, tier: 'highway' });
  roadPaths.push({ points: [{ x: -20, y: 800 }, { x: coastalAveX + 18, y: 800 }], width: 30, tier: 'highway' });

  rasterizeRoadsAndBridgesToTerrain(terrain, roadPaths, roundabouts, []);

  // Secondary streets ONLY in the organic inland city west of x=650
  [95, 345, 665, 925].forEach((sy) => {
    addConnectedStreetBand(0, sy, 655, sy, 16, rng.range(-7, 7), rng.range(0, 4), terrain, roadPaths);
  });
  [285, 525].forEach((sx) => {
    addConnectedStreetBand(sx, 0, sx, h, 16, rng.range(-6, 6), rng.range(0, 4), terrain, roadPaths);
  });
  rasterizeRoadsAndBridgesToTerrain(terrain, roadPaths, roundabouts, []);

  const parks: ParkZone[] = [
    createPolygonPark(rng, 285, 345, 42, 34, 8),
    createPolygonPark(rng, 525, 665, 40, 32, 7),
  ];

  // Port Yard: dense parallel rows of shipping containers with narrow claustrophobic alleys
  const buildings: BuildingFootprint[] = [];
  const yardZones = [
    { x1: 684, x2: 842, y1: 38, y2: 186 },
    { x1: 684, x2: 842, y1: 256, y2: 472 },
    { x1: 684, x2: 842, y1: 548, y2: 762 },
    { x1: 684, x2: 842, y1: 838, y2: 982 },
    { x1: 902, x2: 1060, y1: 38, y2: 186 },
    { x1: 902, x2: 1060, y1: 256, y2: 472 },
    { x1: 902, x2: 1060, y1: 548, y2: 762 },
    { x1: 902, x2: 1060, y1: 838, y2: 982 },
  ];

  for (const yz of yardZones) {
    const colW = 54;
    const rowH = 15;
    const gapX = 16;
    const gapY = 17;
    for (let cy = yz.y1 + rowH * 0.5; cy < yz.y2 - rowH * 0.5; cy += rowH + gapY) {
      for (let cx = yz.x1 + colW * 0.5; cx < yz.x2 - colW * 0.5; cx += colW + gapX) {
        if (rng.next() < 0.08) continue; // occasional missing container creates pocket flanking spot
        const cw = rng.range(48, 56);
        const ch = rng.range(13, 15);
        const poly = makeBuildingPoly(cx, cy, cw, ch, 0, false, rng);
        if (!canPlaceBuildingOnTerrain(terrain, poly, parks, roundabouts, 4)) continue;
        rasterizeSingleBuildingToTerrain(terrain, poly);
        const b = polyBounds(poly);
        buildings.push({
          polygon: poly,
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
          cx: b.cx,
          cy: b.cy,
          angle: 0,
          kind: 'container',
          shade: rng.range(0, 1),
        });
      }
    }
  }

  // Organic inland buildings west of the container yard
  const cityBuildings = fillCityBlocksWithBuildings(rng, terrain, parks, roundabouts, (x, y) => {
    if (x > 640) return 0;
    return Math.sin(y * 0.005) * 0.035;
  });
  buildings.push(...cityBuildings);

  const populationClusters: PopulationCluster[] = [
    { x: 280, y: 220, radius: 165, weight: 1.5 },
    { x: 405, y: 510, radius: 150, weight: 1.4 },
    { x: 280, y: 800, radius: 165, weight: 1.5 },
    { x: 560, y: 345, radius: 120, weight: 1.1 },
    { x: 560, y: 665, radius: 120, weight: 1.1 },
    { x: coastalAveX, y: 510, radius: 90, weight: 0.9 },
  ];

  const rawEntries: HighwayEntry[] = [
    { id: 'hb-nw', x: 34, y: 220, dirX: 1, dirY: 0, label: 'West Highway N' },
    { id: 'hb-w', x: 34, y: 510, dirX: 1, dirY: 0, label: 'Port Boulevard' },
    { id: 'hb-sw', x: 34, y: 800, dirX: 1, dirY: 0, label: 'West Highway S' },
    { id: 'hb-n1', x: 405, y: 34, dirX: 0, dirY: 1, label: 'North Ring Rd' },
    { id: 'hb-n2', x: 650, y: 34, dirX: 0, dirY: 1, label: 'North Freight Rd' },
    { id: 'hb-s1', x: 405, y: h - 34, dirX: 0, dirY: -1, label: 'South Ring Rd' },
    { id: 'hb-s2', x: 650, y: h - 34, dirX: 0, dirY: -1, label: 'South Freight Rd' },
  ];
  const entryPoints = filterValidLandEntries(rawEntries, terrain);

  const spawnPoints: SpawnPoint[] = [
    { id: 'hb-sp-1', x: 84, y: 220, label: 'West Highway N', initialZombies: 18 },
    { id: 'hb-sp-2', x: 84, y: 800, label: 'West Highway S', initialZombies: 16 },
  ];

  return {
    width: w,
    height: h,
    seed,
    preset: 'harbor',
    name,
    water,
    sandZones: [],
    piers,
    roadPaths,
    roundabouts,
    roads: roadPathsToSegments(roadPaths),
    bridges: [],
    buildings,
    parks,
    spawnPoints,
    highwayEntries: entryPoints,
    entryPoints,
    populationClusters,
    terrain,
  };
}

/* -------------------------------------------------------------------------- */
/*  Biome 2: Coastal Beach (Curved Ocean + Wide SAND Strip + Boardwalk)       */
/* -------------------------------------------------------------------------- */

function buildCoastalBeach(seed: number, name: string, rng: SeededRNG): CityMapData {
  const w = WORLD_WIDTH;
  const h = WORLD_HEIGHT;

  // Gently curving shoreline along the bottom ~24% of the map
  const shorePts = sampleCubicBezier(
    { x: -40, y: 785 },
    { x: w * 0.3, y: 740 },
    { x: w * 0.7, y: 828 },
    { x: w + 40, y: 765 },
    44,
  );
  const oceanPoly: Vec2[] = [
    ...shorePts,
    { x: w + 60, y: h + 60 },
    { x: -60, y: h + 60 },
  ];
  const water: WaterChannel[] = [{ points: shorePts, widths: shorePts.map(() => 6), polygon: oceanPoly }];

  // Boardwalk / Coastal Highway curving smoothly ~200px north of the shoreline
  const boardwalkPts = sampleCubicBezier(
    { x: -20, y: 575 },
    { x: w * 0.3, y: 530 },
    { x: w * 0.7, y: 615 },
    { x: w + 20, y: 558 },
    38,
  );

  // Sample helper for boardwalk Y at any X
  const boardwalkYAt = (x: number): number => {
    for (let i = 0; i < boardwalkPts.length - 1; i++) {
      const a = boardwalkPts[i];
      const b = boardwalkPts[i + 1];
      if (x >= a.x && x <= b.x) {
        const t = (x - a.x) / (b.x - a.x || 1);
        return a.y + (b.y - a.y) * t;
      }
    }
    return 565;
  };

  // Wide open SAND beachfront running the full length of the map
  const sandPoly: Vec2[] = [
    ...boardwalkPts.map((p) => ({ x: p.x, y: p.y + 8 })),
    { x: w + 40, y: h + 20 },
    { x: -40, y: h + 20 },
  ];
  const sandZones: SandZone[] = [{ polygon: sandPoly }];

  const terrain = createEmptyTerrainGrid();
  rasterizeWaterToTerrain(terrain, water);
  rasterizeSandToTerrain(terrain, sandZones);

  const rb1: Roundabout = { x: 430, y: 275, innerRadius: 28, outerRadius: 56 };
  const rb2: Roundabout = { x: 1190, y: 275, innerRadius: 28, outerRadius: 56 };
  const roundabouts: Roundabout[] = [rb1, rb2];
  const roadPaths: RoadPath[] = [];

  // Boardwalk / Coastal Highway
  roadPaths.push({ points: boardwalkPts, width: 32, tier: 'highway' });

  // Inland Arterial Skeleton
  roadPaths.push({ points: [{ x: -20, y: 275 }, { x: rb1.x - 42, y: rb1.y }], width: 30, tier: 'highway' });
  roadPaths.push({ points: [{ x: rb1.x + 42, y: rb1.y }, { x: rb2.x - 42, y: rb2.y }], width: 30, tier: 'highway' });
  roadPaths.push({ points: [{ x: rb2.x + 42, y: rb2.y }, { x: w + 20, y: 275 }], width: 30, tier: 'highway' });

  // Vertical arterials linking top edge -> inland city -> boardwalk
  [180, 430, 810, 1190, 1440].forEach((ax) => {
    const by = boardwalkYAt(ax);
    if (ax === 430) {
      roadPaths.push({ points: [{ x: ax, y: -20 }, { x: rb1.x, y: rb1.y - 42 }], width: 26, tier: 'arterial' });
      roadPaths.push({ points: [{ x: rb1.x, y: rb1.y + 42 }, { x: ax, y: by }], width: 26, tier: 'arterial' });
    } else if (ax === 1190) {
      roadPaths.push({ points: [{ x: ax, y: -20 }, { x: rb2.x, y: rb2.y - 42 }], width: 26, tier: 'arterial' });
      roadPaths.push({ points: [{ x: rb2.x, y: rb2.y + 42 }, { x: ax, y: by }], width: 26, tier: 'arterial' });
    } else {
      roadPaths.push({ points: [{ x: ax, y: -20 }, { x: ax, y: by }], width: 24, tier: 'arterial' });
    }
  });

  // 5 paved beach access ramps leading from boardwalk onto the wide SAND strip
  const accessXs = [215, 515, 810, 1110, 1400];
  for (const ax of accessXs) {
    const startY = boardwalkYAt(ax);
    roadPaths.push({
      points: [{ x: ax, y: startY }, { x: ax, y: startY + 72 }],
      width: 22,
      tier: 'street',
    });
  }

  rasterizeRoadsAndBridgesToTerrain(terrain, roadPaths, roundabouts, []);

  // Clipped organic inland cross streets north of the boardwalk
  [105, 195, 380, 470].forEach((sy) => {
    addConnectedStreetBand(0, sy, w, sy, 16, rng.range(-7, 7), rng.range(0, 4), terrain, roadPaths);
  });
  [620, 1000].forEach((sx) => {
    const by = boardwalkYAt(sx);
    addConnectedStreetBand(sx, 0, sx, by + 6, 16, rng.range(-6, 6), rng.range(0, 4), terrain, roadPaths);
  });

  rasterizeRoadsAndBridgesToTerrain(terrain, roadPaths, roundabouts, []);

  const parks: ParkZone[] = [
    createPolygonPark(rng, 810, 380, 56, 36, 9),
    createPolygonPark(rng, 300, 150, 44, 32, 8),
    createPolygonPark(rng, 1320, 425, 44, 32, 8),
  ];

  // Buildings strictly north of the boardwalk (SAND strip stays wide open for long Sniper sightlines!)
  const buildings = fillCityBlocksWithBuildings(rng, terrain, parks, roundabouts, (x, y) => {
    return (x < w * 0.5 ? 0.03 : -0.03) + Math.sin(y * 0.006) * 0.02;
  });

  const populationClusters: PopulationCluster[] = [
    { x: 300, y: 280, radius: 165, weight: 1.4 },
    { x: 615, y: 280, radius: 155, weight: 1.3 },
    { x: 1005, y: 280, radius: 155, weight: 1.3 },
    { x: 1320, y: 280, radius: 165, weight: 1.4 },
    { x: 810, y: 560, radius: 130, weight: 1.0 },
  ];

  const rawEntries: HighwayEntry[] = [
    { id: 'bc-w1', x: 34, y: 275, dirX: 1, dirY: 0, label: 'West Highway' },
    { id: 'bc-w2', x: 34, y: 575, dirX: 1, dirY: 0, label: 'West Boardwalk' },
    { id: 'bc-n1', x: 430, y: 34, dirX: 0, dirY: 1, label: 'North-West Rd' },
    { id: 'bc-n2', x: 810, y: 34, dirX: 0, dirY: 1, label: 'North Central' },
    { id: 'bc-n3', x: 1190, y: 34, dirX: 0, dirY: 1, label: 'North-East Rd' },
    { id: 'bc-e1', x: w - 34, y: 275, dirX: -1, dirY: 0, label: 'East Highway' },
    { id: 'bc-e2', x: w - 34, y: 558, dirX: -1, dirY: 0, label: 'East Boardwalk' },
  ];
  const entryPoints = filterValidLandEntries(rawEntries, terrain);

  const spawnPoints: SpawnPoint[] = [
    { id: 'bc-sp-1', x: 96, y: 655, label: 'West Beachfront', initialZombies: 16 },
    { id: 'bc-sp-2', x: w - 96, y: 650, label: 'East Beachfront', initialZombies: 18 },
  ];

  return {
    width: w,
    height: h,
    seed,
    preset: 'beach',
    name,
    water,
    sandZones,
    piers: [],
    roadPaths,
    roundabouts,
    roads: roadPathsToSegments(roadPaths),
    bridges: [],
    buildings,
    parks,
    spawnPoints,
    highwayEntries: entryPoints,
    entryPoints,
    populationClusters,
    terrain,
  };
}

/* -------------------------------------------------------------------------- */
/*  Biome 3: Archipelago (4 Islands + 6 Destructible Bridges + Causeways)     */
/* -------------------------------------------------------------------------- */

function makeOrganicIsland(cx: number, cy: number, rx: number, ry: number, sides: number, rng: SeededRNG): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const wob = rng.range(0.92, 1.07);
    pts.push({
      x: cx + Math.cos(a) * rx * wob,
      y: cy + Math.sin(a) * ry * wob,
    });
  }
  return pts;
}

function makeLoopPoints(cx: number, cy: number, rx: number, ry: number, steps = 28): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
  }
  return pts;
}

function makeRectIsland(x1: number, y1: number, x2: number, y2: number): Vec2[] {
  return [
    { x: x1, y: y1 },
    { x: x2, y: y1 },
    { x: x2, y: y2 },
    { x: x1, y: y2 },
  ];
}

function buildArchipelago(seed: number, name: string, rng: SeededRNG): CityMapData {
  const w = WORLD_WIDTH;
  const h = WORLD_HEIGHT;

  // 4 distinct islands: 1 Central Hub + 3 Outer Islands (with land causeways touching borders!)
  const hub = { cx: 810, cy: 500, rx: 225, ry: 215 };
  const nw = { cx: 300, cy: 270, rx: 210, ry: 175 };
  const sw = { cx: 325, cy: 765, rx: 215, ry: 165 };
  const east = { cx: 1320, cy: 510, rx: 205, ry: 285 };

  const islands: Vec2[][] = [
    makeOrganicIsland(hub.cx, hub.cy, hub.rx, hub.ry, 18, rng),
    makeOrganicIsland(nw.cx, nw.cy, nw.rx, nw.ry, 16, rng),
    makeOrganicIsland(sw.cx, sw.cy, sw.rx, sw.ry, 16, rng),
    makeOrganicIsland(east.cx, east.cy, east.rx, east.ry, 18, rng),
    // Land causeway necks to map borders so 3 outer islands have solid land entryPoints
    makeRectIsland(-40, 240, nw.cx - 120, 300), // NW West causeway
    makeRectIsland(270, -40, 330, nw.cy - 90), // NW North causeway
    makeRectIsland(-40, 735, sw.cx - 120, 795), // SW West causeway
    makeRectIsland(295, sw.cy + 85, 355, h + 40), // SW South causeway
    makeRectIsland(east.cx + 115, 480, w + 40, 540), // East causeway
    makeRectIsland(1290, -40, 1350, east.cy - 180), // East North causeway
  ];

  const water: WaterChannel[] = [
    {
      points: [],
      widths: [],
      polygon: [
        { x: -40, y: -40 },
        { x: w + 40, y: -40 },
        { x: w + 40, y: h + 40 },
        { x: -40, y: h + 40 },
      ],
    },
  ];

  const terrain = createEmptyTerrainGrid();
  rasterizeLandPolygonsOnOcean(terrain, islands);

  // Helper to construct a bridge strictly between two island anchor points
  const makeSpan = (id: string, bName: string, p1: Vec2, p2: Vec2, width = 34): BridgeSegment => {
    const cx = (p1.x + p2.x) * 0.5;
    const cy = (p1.y + p2.y) * 0.5;
    const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    return makeBridge(id, bName, cx, cy, angle, len, width);
  };

  // 6 destructible bridges linking all 4 islands cleanly
  const bridges: BridgeSegment[] = [
    makeSpan('arc-1', 'Northwest Viaduct', { x: 470, y: 345 }, { x: 625, y: 410 }, 36),
    makeSpan('arc-2', 'Southwest Viaduct', { x: 500, y: 695 }, { x: 635, y: 605 }, 36),
    makeSpan('arc-3', 'Western Strait Span', { x: 300, y: 420 }, { x: 315, y: 625 }, 32),
    makeSpan('arc-4', 'North Reef Bridge', { x: 995, y: 415 }, { x: 1150, y: 380 }, 34),
    makeSpan('arc-5', 'South Reef Bridge', { x: 995, y: 585 }, { x: 1150, y: 620 }, 34),
    makeSpan('arc-6', 'Southern Causeway', { x: 515, y: 790 }, { x: 1170, y: 715 }, 32),
  ];

  const centerRb: Roundabout = { x: hub.cx, y: hub.cy, innerRadius: 28, outerRadius: 56 };
  const roundabouts: Roundabout[] = [centerRb];
  const roadPaths: RoadPath[] = [];

  // Compact cohesive street loops on every island
  roadPaths.push({ points: makeLoopPoints(hub.cx, hub.cy, 152, 146, 28), width: 22, tier: 'arterial' });
  roadPaths.push({ points: makeLoopPoints(nw.cx, nw.cy, 130, 108, 24), width: 20, tier: 'arterial' });
  roadPaths.push({ points: makeLoopPoints(sw.cx, sw.cy, 132, 102, 24), width: 20, tier: 'arterial' });
  roadPaths.push({ points: makeLoopPoints(east.cx, east.cy, 128, 195, 28), width: 22, tier: 'arterial' });

  // Inner cross streets cleanly spanning each island loop
  roadPaths.push({ points: [{ x: hub.cx - 152, y: hub.cy }, { x: centerRb.x - 42, y: centerRb.y }], width: 22, tier: 'arterial' });
  roadPaths.push({ points: [{ x: centerRb.x + 42, y: centerRb.y }, { x: hub.cx + 152, y: hub.cy }], width: 22, tier: 'arterial' });
  roadPaths.push({ points: [{ x: hub.cx, y: hub.cy - 146 }, { x: centerRb.x, y: centerRb.y - 42 }], width: 22, tier: 'arterial' });
  roadPaths.push({ points: [{ x: centerRb.x, y: centerRb.y + 42 }, { x: hub.cx, y: hub.cy + 146 }], width: 22, tier: 'arterial' });

  roadPaths.push({ points: [{ x: nw.cx - 130, y: nw.cy }, { x: nw.cx + 130, y: nw.cy }], width: 18, tier: 'street' });
  roadPaths.push({ points: [{ x: nw.cx, y: nw.cy - 108 }, { x: nw.cx, y: nw.cy + 108 }], width: 18, tier: 'street' });

  roadPaths.push({ points: [{ x: sw.cx - 132, y: sw.cy }, { x: sw.cx + 132, y: sw.cy }], width: 18, tier: 'street' });
  roadPaths.push({ points: [{ x: sw.cx, y: sw.cy - 102 }, { x: sw.cx, y: sw.cy + 102 }], width: 18, tier: 'street' });

  roadPaths.push({ points: [{ x: east.cx - 128, y: east.cy }, { x: east.cx + 128, y: east.cy }], width: 20, tier: 'arterial' });
  roadPaths.push({ points: [{ x: east.cx, y: east.cy - 195 }, { x: east.cx, y: east.cy + 195 }], width: 20, tier: 'arterial' });

  // Outer causeway highways connecting island loops straight to map borders
  roadPaths.push({ points: [{ x: -20, y: 270 }, { x: nw.cx - 125, y: nw.cy }], width: 28, tier: 'highway' });
  roadPaths.push({ points: [{ x: 300, y: -20 }, { x: nw.cx, y: nw.cy - 104 }], width: 26, tier: 'highway' });
  roadPaths.push({ points: [{ x: -20, y: 765 }, { x: sw.cx - 126, y: sw.cy }], width: 28, tier: 'highway' });
  roadPaths.push({ points: [{ x: 325, y: h + 20 }, { x: sw.cx, y: sw.cy + 98 }], width: 26, tier: 'highway' });
  roadPaths.push({ points: [{ x: w + 20, y: 510 }, { x: east.cx + 124, y: east.cy }], width: 28, tier: 'highway' });
  roadPaths.push({ points: [{ x: 1320, y: -20 }, { x: east.cx, y: east.cy - 190 }], width: 26, tier: 'highway' });

  // Smooth short connector stubs welding every bridge end into its island loop road
  const connectBridgeStub = (p: Vec2, target: Vec2) => {
    roadPaths.push({ points: [p, target], width: 26, tier: 'arterial' });
  };
  connectBridgeStub({ x: bridges[0].x1, y: bridges[0].y1 }, { x: nw.cx + 95, y: nw.cy + 62 });
  connectBridgeStub({ x: bridges[0].x2, y: bridges[0].y2 }, { x: hub.cx - 120, y: hub.cy - 68 });
  connectBridgeStub({ x: bridges[1].x1, y: bridges[1].y1 }, { x: sw.cx + 100, y: sw.cy - 58 });
  connectBridgeStub({ x: bridges[1].x2, y: bridges[1].y2 }, { x: hub.cx - 120, y: hub.cy + 75 });
  connectBridgeStub({ x: bridges[2].x1, y: bridges[2].y1 }, { x: nw.cx, y: nw.cy + 106 });
  connectBridgeStub({ x: bridges[2].x2, y: bridges[2].y2 }, { x: sw.cx - 8, y: sw.cy - 98 });
  connectBridgeStub({ x: bridges[3].x1, y: bridges[3].y1 }, { x: hub.cx + 124, y: hub.cy - 65 });
  connectBridgeStub({ x: bridges[3].x2, y: bridges[3].y2 }, { x: east.cx - 102, y: east.cy - 115 });
  connectBridgeStub({ x: bridges[4].x1, y: bridges[4].y1 }, { x: hub.cx + 124, y: hub.cy + 65 });
  connectBridgeStub({ x: bridges[4].x2, y: bridges[4].y2 }, { x: east.cx - 102, y: east.cy + 105 });
  connectBridgeStub({ x: bridges[5].x1, y: bridges[5].y1 }, { x: sw.cx + 128, y: sw.cy + 18 });
  connectBridgeStub({ x: bridges[5].x2, y: bridges[5].y2 }, { x: east.cx - 88, y: east.cy + 150 });

  rasterizeRoadsAndBridgesToTerrain(terrain, roadPaths, roundabouts, bridges);

  const parks: ParkZone[] = [
    createPolygonPark(rng, hub.cx, hub.cy, 24, 24, 7),
    createPolygonPark(rng, east.cx, east.cy - 98, 34, 26, 7),
  ];

  const buildings = fillCityBlocksWithBuildings(rng, terrain, parks, roundabouts, (x, y) => {
    return Math.sin(x * 0.005 + y * 0.004) * 0.05;
  });

  const populationClusters: PopulationCluster[] = [
    { x: hub.cx, y: hub.cy, radius: 175, weight: 1.8 },
    { x: nw.cx, y: nw.cy, radius: 145, weight: 1.2 },
    { x: sw.cx, y: sw.cy, radius: 145, weight: 1.2 },
    { x: east.cx, y: east.cy, radius: 165, weight: 1.5 },
  ];

  const rawEntries: HighwayEntry[] = [
    { id: 'arc-nw-w', x: 34, y: 270, dirX: 1, dirY: 0, label: 'NW West Causeway' },
    { id: 'arc-nw-n', x: 300, y: 34, dirX: 0, dirY: 1, label: 'NW North Causeway' },
    { id: 'arc-sw-w', x: 34, y: 765, dirX: 1, dirY: 0, label: 'SW West Causeway' },
    { id: 'arc-sw-s', x: 325, y: h - 34, dirX: 0, dirY: -1, label: 'SW South Causeway' },
    { id: 'arc-e-main', x: w - 34, y: 510, dirX: -1, dirY: 0, label: 'East Main Causeway' },
    { id: 'arc-e-n', x: 1320, y: 34, dirX: 0, dirY: 1, label: 'East North Causeway' },
  ];
  const entryPoints = filterValidLandEntries(rawEntries, terrain);

  const spawnPoints: SpawnPoint[] = [
    { id: 'arc-sp-1', x: 84, y: 270, label: 'NW West Causeway', initialZombies: 16 },
    { id: 'arc-sp-2', x: w - 84, y: 510, label: 'East Main Causeway', initialZombies: 18 },
  ];

  return {
    width: w,
    height: h,
    seed,
    preset: 'archipelago',
    name,
    water,
    sandZones: [],
    piers: [],
    roadPaths,
    roundabouts,
    roads: roadPathsToSegments(roadPaths),
    bridges,
    buildings,
    parks,
    spawnPoints,
    highwayEntries: entryPoints,
    entryPoints,
    populationClusters,
    terrain,
  };
}

function buildRiverCity(seed: number, name: string, rng: SeededRNG): CityMapData {
  const w = WORLD_WIDTH;
  const h = WORLD_HEIGHT;

  // Smooth winding river
  const topX = w * rng.range(0.46, 0.52);
  const botX = w * rng.range(0.48, 0.54);
  const riverPts = sampleCubicBezier(
    { x: topX, y: -50 },
    { x: topX - rng.range(85, 130), y: h * 0.32 },
    { x: botX + rng.range(85, 130), y: h * 0.68 },
    { x: botX, y: h + 50 },
    38,
  );
  const riverWidths = riverPts.map((_, i) => 42 + Math.sin(i * 0.3 + seed * 0.1) * 12 + (i / riverPts.length) * 8);
  const water: WaterChannel[] = [{ points: riverPts, widths: riverWidths, polygon: buildWaterPolygon(riverPts, riverWidths) }];

  const terrain = createEmptyTerrainGrid();
  rasterizeWaterToTerrain(terrain, water);

  // 4 bridges aligned perpendicular to the river curve
  const bridgeYs = [175, 415, 650, 865];
  const bridges: BridgeSegment[] = bridgeYs.map((by, idx) => {
    const info = samplePolylineAtY(riverPts, riverWidths, by);
    return makeBridge(
      `br-${idx}`,
      BRIDGE_NAMES[idx],
      info.x,
      by,
      info.angle,
      info.halfWidth * 2 + 54,
      idx === 1 || idx === 2 ? 38 : 32,
    );
  });

  // Two cohesive hub roundabouts
  const rb1: Roundabout = { x: 400, y: 510, innerRadius: 28, outerRadius: 56 };
  const rb2: Roundabout = { x: 1210, y: 515, innerRadius: 28, outerRadius: 56 };
  const roundabouts: Roundabout[] = [rb1, rb2];

  // Primary arterial highway network with EXACT tangent-aligned bridge joints
  const roadPaths: RoadPath[] = [];

  // North cross-city highway -> Bridge 0
  roadPaths.push({ points: buildBridgeApproach({ x: -20, y: 195 }, { x: bridges[0].x1, y: bridges[0].y1 }, bridges[0].angle, 'left', 95), width: 30, tier: 'highway' });
  roadPaths.push({ points: buildBridgeApproach({ x: w + 20, y: 175 }, { x: bridges[0].x2, y: bridges[0].y2 }, bridges[0].angle, 'right', 95), width: 30, tier: 'highway' });

  // Central Boulevard -> Roundabouts -> Bridges 1 & 2
  roadPaths.push({ points: [{ x: -20, y: 505 }, { x: rb1.x - 42, y: rb1.y }], width: 34, tier: 'highway' });
  roadPaths.push({ points: connectRoundaboutSpoke(rb1, { x: bridges[1].x1, y: bridges[1].y1 }, bridges[1].angle, 'left'), width: 32, tier: 'highway' });
  roadPaths.push({ points: connectRoundaboutSpoke(rb1, { x: bridges[2].x1, y: bridges[2].y1 }, bridges[2].angle, 'left'), width: 30, tier: 'arterial' });
  roadPaths.push({ points: connectRoundaboutSpoke(rb2, { x: bridges[1].x2, y: bridges[1].y2 }, bridges[1].angle, 'right'), width: 32, tier: 'highway' });
  roadPaths.push({ points: connectRoundaboutSpoke(rb2, { x: bridges[2].x2, y: bridges[2].y2 }, bridges[2].angle, 'right'), width: 30, tier: 'arterial' });
  roadPaths.push({ points: [{ x: rb2.x + 42, y: rb2.y }, { x: w + 20, y: 525 }], width: 34, tier: 'highway' });

  // South cross-city highway -> Bridge 3
  roadPaths.push({ points: buildBridgeApproach({ x: -20, y: 835 }, { x: bridges[3].x1, y: bridges[3].y1 }, bridges[3].angle, 'left', 95), width: 28, tier: 'arterial' });
  roadPaths.push({ points: buildBridgeApproach({ x: w + 20, y: 860 }, { x: bridges[3].x2, y: bridges[3].y2 }, bridges[3].angle, 'right', 95), width: 28, tier: 'arterial' });

  // North-South Ring Arterials connecting ALL bridges and edges cleanly
  const westRingXs = [155, 400, 565];
  roadPaths.push({ points: [{ x: 155, y: -20 }, { x: 145, y: 510 }, { x: 165, y: h + 20 }], width: 24, tier: 'arterial' });
  roadPaths.push({ points: [{ x: 400, y: -20 }, { x: rb1.x, y: rb1.y - 42 }], width: 28, tier: 'arterial' });
  roadPaths.push({ points: [{ x: rb1.x, y: rb1.y + 42 }, { x: 400, y: h + 20 }], width: 28, tier: 'arterial' });
  roadPaths.push({ points: [{ x: westRingXs[2], y: -20 }, { x: 560, y: 185 }, { x: 550, y: 510 }, { x: 575, y: 855 }, { x: 580, y: h + 20 }], width: 22, tier: 'arterial' });

  roadPaths.push({ points: [{ x: 1035, y: -20 }, { x: 1045, y: 185 }, { x: 1060, y: 510 }, { x: 1040, y: 855 }, { x: 1030, y: h + 20 }], width: 22, tier: 'arterial' });
  roadPaths.push({ points: [{ x: 1210, y: -20 }, { x: rb2.x, y: rb2.y - 42 }], width: 28, tier: 'arterial' });
  roadPaths.push({ points: [{ x: rb2.x, y: rb2.y + 42 }, { x: 1210, y: h + 20 }], width: 28, tier: 'arterial' });
  roadPaths.push({ points: [{ x: 1455, y: -20 }, { x: 1465, y: 520 }, { x: 1445, y: h + 20 }], width: 24, tier: 'arterial' });

  // Rasterize arterials & bridges first so secondary streets clip cleanly at intersections!
  rasterizeRoadsAndBridgesToTerrain(terrain, roadPaths, roundabouts, bridges);

  // Connected secondary streets spanning from arterial to arterial / edge (zero dangling stubs!)
  const westSecondaryYs = [95, 295, 390, 615, 735, 945];
  for (const sy of westSecondaryYs) {
    addConnectedStreetBand(0, sy, 660, sy, 16, rng.range(-10, 10), rng.range(0, 4), terrain, roadPaths);
  }
  const eastSecondaryYs = [95, 295, 395, 625, 745, 945];
  for (const sy of eastSecondaryYs) {
    addConnectedStreetBand(960, sy, w, sy, 16, rng.range(-10, 10), rng.range(0, 4), terrain, roadPaths);
  }
  const westSecondaryXs = [275, 485];
  for (const sx of westSecondaryXs) {
    addConnectedStreetBand(sx, 0, sx, h, 16, rng.range(-8, 8), rng.range(0, 4), terrain, roadPaths);
  }
  const eastSecondaryXs = [1125, 1335];
  for (const sx of eastSecondaryXs) {
    addConnectedStreetBand(sx, 0, sx, h, 16, rng.range(-8, 8), rng.range(0, 4), terrain, roadPaths);
  }

  // Re-rasterize complete road network into terrain grid
  rasterizeRoadsAndBridgesToTerrain(terrain, roadPaths, roundabouts, bridges);

  const parks: ParkZone[] = [
    createPolygonPark(rng, 215, 342, 48, 38, 8),
    createPolygonPark(rng, 1395, 685, 52, 42, 8),
    createPolygonPark(rng, 280, 675, 46, 38, 7),
  ];

  const buildings = fillCityBlocksWithBuildings(rng, terrain, parks, roundabouts, (x, y) => {
    // Subtle coherent orientation slightly drifting with the river bank side
    return x < w * 0.5 ? Math.sin(y * 0.004) * 0.04 : -Math.sin(y * 0.004) * 0.04;
  });

  const populationClusters: PopulationCluster[] = [
    { x: 265, y: 295, radius: 165, weight: 1.4 },
    { x: 280, y: 735, radius: 165, weight: 1.3 },
    { x: 400, y: 510, radius: 130, weight: 1.1 },
    { x: 1210, y: 515, radius: 140, weight: 1.3 },
    { x: 1340, y: 295, radius: 165, weight: 1.4 },
    { x: 1335, y: 745, radius: 165, weight: 1.4 },
  ];

  const highwayEntries: HighwayEntry[] = [
    { id: 'hw-nw', x: 34, y: 195, dirX: 1, dirY: 0, label: 'West Highway N' },
    { id: 'hw-w', x: 34, y: 505, dirX: 1, dirY: 0, label: 'West Boulevard' },
    { id: 'hw-sw', x: 34, y: 835, dirX: 1, dirY: 0, label: 'South-West Arterial' },
    { id: 'hw-n1', x: 400, y: 34, dirX: 0, dirY: 1, label: 'North Ring Road' },
    { id: 'hw-s1', x: 400, y: h - 34, dirX: 0, dirY: -1, label: 'South Ring Road' },
    { id: 'hw-ne', x: w - 34, y: 175, dirX: -1, dirY: 0, label: 'East Highway N' },
    { id: 'hw-e', x: w - 34, y: 525, dirX: -1, dirY: 0, label: 'East Expressway' },
    { id: 'hw-se', x: w - 34, y: 860, dirX: -1, dirY: 0, label: 'South-East Arterial' },
  ];

  const spawnPoints: SpawnPoint[] = [
    { id: 'sp-1', x: w - 85, y: 178, label: 'East Highway N', initialZombies: 18 },
    { id: 'sp-2', x: w - 95, y: 858, label: 'South-East Arterial', initialZombies: 15 },
  ];

  const entryPoints = filterValidLandEntries(highwayEntries, terrain);

  return {
    width: w,
    height: h,
    seed,
    preset: 'river_city',
    name,
    water,
    sandZones: [],
    piers: [],
    roadPaths,
    roundabouts,
    roads: roadPathsToSegments(roadPaths),
    bridges,
    buildings,
    parks,
    spawnPoints,
    highwayEntries: entryPoints,
    entryPoints,
    populationClusters,
    terrain,
  };
}

function buildOldQuarter(seed: number, name: string, rng: SeededRNG): CityMapData {
  const w = WORLD_WIDTH;
  const h = WORLD_HEIGHT;

  const canalPts = sampleCubicBezier(
    { x: w * 0.55, y: -50 },
    { x: w * 0.45, y: h * 0.3 },
    { x: w * 0.54, y: h * 0.7 },
    { x: w * 0.44, y: h + 50 },
    36,
  );
  const canalWidths = canalPts.map(() => 40);
  const water: WaterChannel[] = [{ points: canalPts, widths: canalWidths, polygon: buildWaterPolygon(canalPts, canalWidths) }];

  const terrain = createEmptyTerrainGrid();
  rasterizeWaterToTerrain(terrain, water);

  const bridgeYs = [165, 395, 625, 850];
  const bridges: BridgeSegment[] = bridgeYs.map((by, idx) => {
    const info = samplePolylineAtY(canalPts, canalWidths, by);
    return makeBridge(`oq-br-${idx}`, BRIDGE_NAMES[idx], info.x, by, info.angle, info.halfWidth * 2 + 52, idx === 1 || idx === 2 ? 36 : 30);
  });

  const rb1: Roundabout = { x: 350, y: 510, innerRadius: 30, outerRadius: 58 };
  const rb2: Roundabout = { x: 1265, y: 510, innerRadius: 30, outerRadius: 58 };
  const roundabouts: Roundabout[] = [rb1, rb2];
  const roadPaths: RoadPath[] = [];

  // Smooth diagonal boulevards aligned with every bridge tangent
  roadPaths.push({ points: buildBridgeApproach({ x: -20, y: 150 }, { x: bridges[0].x1, y: bridges[0].y1 }, bridges[0].angle, 'left', 95), width: 28, tier: 'highway' });
  roadPaths.push({ points: buildBridgeApproach({ x: w + 20, y: 185 }, { x: bridges[0].x2, y: bridges[0].y2 }, bridges[0].angle, 'right', 95), width: 28, tier: 'highway' });

  roadPaths.push({ points: [{ x: -20, y: 510 }, { x: rb1.x - 42, y: rb1.y }], width: 32, tier: 'highway' });
  roadPaths.push({ points: connectRoundaboutSpoke(rb1, { x: bridges[1].x1, y: bridges[1].y1 }, bridges[1].angle, 'left'), width: 30, tier: 'highway' });
  roadPaths.push({ points: connectRoundaboutSpoke(rb1, { x: bridges[2].x1, y: bridges[2].y1 }, bridges[2].angle, 'left'), width: 30, tier: 'highway' });
  roadPaths.push({ points: connectRoundaboutSpoke(rb2, { x: bridges[1].x2, y: bridges[1].y2 }, bridges[1].angle, 'right'), width: 30, tier: 'highway' });
  roadPaths.push({ points: connectRoundaboutSpoke(rb2, { x: bridges[2].x2, y: bridges[2].y2 }, bridges[2].angle, 'right'), width: 30, tier: 'highway' });
  roadPaths.push({ points: [{ x: rb2.x + 42, y: rb2.y }, { x: w + 20, y: 510 }], width: 32, tier: 'highway' });

  roadPaths.push({ points: buildBridgeApproach({ x: -20, y: 865 }, { x: bridges[3].x1, y: bridges[3].y1 }, bridges[3].angle, 'left', 95), width: 28, tier: 'highway' });
  roadPaths.push({ points: buildBridgeApproach({ x: w + 20, y: 830 }, { x: bridges[3].x2, y: bridges[3].y2 }, bridges[3].angle, 'right', 95), width: 28, tier: 'highway' });

  // Vertical collector spines forming cohesive tight city blocks
  [125, 240, 350, 475, 595].forEach((x, idx) => {
    if (x === 350) {
      roadPaths.push({ points: [{ x, y: -20 }, { x: rb1.x, y: rb1.y - 42 }], width: 26, tier: 'arterial' });
      roadPaths.push({ points: [{ x: rb1.x, y: rb1.y + 42 }, { x, y: h + 20 }], width: 26, tier: 'arterial' });
    } else {
      roadPaths.push({ points: [{ x, y: -20 }, { x: x + (idx % 2 === 0 ? 12 : -10), y: h + 20 }], width: idx === 0 || idx === 4 ? 22 : 17, tier: idx === 0 || idx === 4 ? 'arterial' : 'street' });
    }
  });
  [1015, 1140, 1265, 1385, 1500].forEach((x, idx) => {
    if (x === 1265) {
      roadPaths.push({ points: [{ x, y: -20 }, { x: rb2.x, y: rb2.y - 42 }], width: 26, tier: 'arterial' });
      roadPaths.push({ points: [{ x: rb2.x, y: rb2.y + 42 }, { x, y: h + 20 }], width: 26, tier: 'arterial' });
    } else {
      roadPaths.push({ points: [{ x, y: -20 }, { x: x + (idx % 2 === 0 ? -12 : 10), y: h + 20 }], width: idx === 0 || idx === 4 ? 22 : 17, tier: idx === 0 || idx === 4 ? 'arterial' : 'street' });
    }
  });

  rasterizeRoadsAndBridgesToTerrain(terrain, roadPaths, roundabouts, bridges);

  [82, 278, 392, 628, 738, 945].forEach((sy) => {
    addConnectedStreetBand(0, sy, 680, sy, 15, rng.range(-6, 6), rng.range(0, 4), terrain, roadPaths);
    addConnectedStreetBand(940, sy, w, sy, 15, rng.range(-6, 6), rng.range(0, 4), terrain, roadPaths);
  });

  rasterizeRoadsAndBridgesToTerrain(terrain, roadPaths, roundabouts, bridges);

  const parks: ParkZone[] = [
    createPolygonPark(rng, 185, 335, 42, 34, 8),
    createPolygonPark(rng, 1440, 685, 42, 34, 8),
  ];

  const buildings = fillCityBlocksWithBuildings(rng, terrain, parks, roundabouts, () => 0);

  const populationClusters: PopulationCluster[] = [
    { x: 290, y: 270, radius: 165, weight: 1.5 },
    { x: 310, y: 740, radius: 165, weight: 1.4 },
    { x: 1265, y: 270, radius: 165, weight: 1.5 },
    { x: 1245, y: 740, radius: 165, weight: 1.4 },
    { x: 520, y: 505, radius: 105, weight: 1.0 },
  ];

  const highwayEntries: HighwayEntry[] = [
    { id: 'oq-nw', x: 34, y: 150, dirX: 1, dirY: 0, label: 'West Canal Rd' },
    { id: 'oq-w', x: 34, y: 510, dirX: 1, dirY: 0, label: 'Market Avenue' },
    { id: 'oq-sw', x: 34, y: 865, dirX: 1, dirY: 0, label: 'Harbor West' },
    { id: 'oq-ne', x: w - 34, y: 185, dirX: -1, dirY: 0, label: 'North Dock Rd' },
    { id: 'oq-e', x: w - 34, y: 510, dirX: -1, dirY: 0, label: 'East Boulevard' },
    { id: 'oq-se', x: w - 34, y: 830, dirX: -1, dirY: 0, label: 'South Gate' },
  ];

  const spawnPoints: SpawnPoint[] = [
    { id: 'sp-1', x: 84, y: 510, label: 'Market Avenue', initialZombies: 18 },
    { id: 'sp-2', x: w - 88, y: 510, label: 'East Boulevard', initialZombies: 18 },
  ];

  const entryPoints = filterValidLandEntries(highwayEntries, terrain);

  return {
    width: w,
    height: h,
    seed,
    preset: 'dense_grid',
    name,
    water,
    sandZones: [],
    piers: [],
    roadPaths,
    roundabouts,
    roads: roadPathsToSegments(roadPaths),
    bridges,
    buildings,
    parks,
    spawnPoints,
    highwayEntries: entryPoints,
    entryPoints,
    populationClusters,
    terrain,
  };
}

function buildIslandBridges(seed: number, name: string, rng: SeededRNG): CityMapData {
  const w = WORLD_WIDTH;
  const h = WORLD_HEIGHT;

  const westPts = sampleCubicBezier(
    { x: 485, y: -50 },
    { x: 395, y: h * 0.3 },
    { x: 410, y: h * 0.72 },
    { x: 495, y: h + 50 },
    36,
  );
  const eastPts = sampleCubicBezier(
    { x: 1135, y: -50 },
    { x: 1225, y: h * 0.3 },
    { x: 1210, y: h * 0.72 },
    { x: 1125, y: h + 50 },
    36,
  );
  const wWidths = westPts.map(() => 39);
  const eWidths = eastPts.map(() => 39);

  const water: WaterChannel[] = [
    { points: westPts, widths: wWidths, polygon: buildWaterPolygon(westPts, wWidths) },
    { points: eastPts, widths: eWidths, polygon: buildWaterPolygon(eastPts, eWidths) },
  ];

  const terrain = createEmptyTerrainGrid();
  rasterizeWaterToTerrain(terrain, water);

  const bridgeYs = [245, 510, 775];
  const bridges: BridgeSegment[] = [];
  bridgeYs.forEach((by, i) => {
    const wi = samplePolylineAtY(westPts, wWidths, by);
    const ei = samplePolylineAtY(eastPts, eWidths, by);
    bridges.push(makeBridge(`is-w-${i}`, `West Span ${i + 1}`, wi.x, by, wi.angle, wi.halfWidth * 2 + 54, i === 1 ? 38 : 30));
    bridges.push(makeBridge(`is-e-${i}`, `East Span ${i + 1}`, ei.x, by, ei.angle, ei.halfWidth * 2 + 54, i === 1 ? 38 : 30));
  });

  const centerRb: Roundabout = { x: 810, y: 510, innerRadius: 52, outerRadius: 84 };
  const roundabouts: Roundabout[] = [centerRb];
  const roadPaths: RoadPath[] = [];

  // Smooth island ring loop
  const ringPts: Vec2[] = [];
  for (let i = 0; i <= 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    ringPts.push({ x: 810 + Math.cos(a) * 235, y: 510 + Math.sin(a) * 300 });
  }
  roadPaths.push({ points: ringPts, width: 24, tier: 'arterial' });

  // Mainland & Island bridge approaches aligned smoothly to bridge tangents
  bridgeYs.forEach((by, i) => {
    const wb = bridges[i * 2];
    const eb = bridges[i * 2 + 1];
    roadPaths.push({ points: buildBridgeApproach({ x: -20, y: by }, { x: wb.x1, y: wb.y1 }, wb.angle, 'left', 82), width: i === 1 ? 34 : 26, tier: 'highway' });
    roadPaths.push({ points: buildBridgeApproach({ x: w + 20, y: by }, { x: eb.x2, y: eb.y2 }, eb.angle, 'right', 82), width: i === 1 ? 34 : 26, tier: 'highway' });
    roadPaths.push({ points: connectRoundaboutSpoke(centerRb, { x: wb.x2, y: wb.y2 }, wb.angle, 'right'), width: i === 1 ? 30 : 22, tier: 'arterial' });
    roadPaths.push({ points: connectRoundaboutSpoke(centerRb, { x: eb.x1, y: eb.y1 }, eb.angle, 'left'), width: i === 1 ? 30 : 22, tier: 'arterial' });
  });

  // Mainland & island vertical spines
  roadPaths.push({ points: [{ x: 185, y: -20 }, { x: 185, y: h + 20 }], width: 24, tier: 'arterial' });
  roadPaths.push({ points: [{ x: 1435, y: -20 }, { x: 1435, y: h + 20 }], width: 24, tier: 'arterial' });
  roadPaths.push({ points: [{ x: 810, y: -20 }, { x: 810, y: centerRb.y - 68 }], width: 26, tier: 'arterial' });
  roadPaths.push({ points: [{ x: 810, y: centerRb.y + 68 }, { x: 810, y: h + 20 }], width: 26, tier: 'arterial' });

  rasterizeRoadsAndBridgesToTerrain(terrain, roadPaths, roundabouts, bridges);

  // Connected cross streets clipped cleanly at arterial/river/edge intersections
  [120, 375, 645, 905].forEach((sy) => {
    addConnectedStreetBand(0, sy, 390, sy, 15, 0, 0, terrain, roadPaths);
    addConnectedStreetBand(550, sy, 1070, sy, 15, 0, 0, terrain, roadPaths);
    addConnectedStreetBand(1230, sy, w, sy, 15, 0, 0, terrain, roadPaths);
  });
  [690, 930].forEach((sx) => {
    addConnectedStreetBand(sx, 0, sx, h, 15, 0, 0, terrain, roadPaths);
  });

  rasterizeRoadsAndBridgesToTerrain(terrain, roadPaths, roundabouts, bridges);

  const parks: ParkZone[] = [
    createPolygonPark(rng, 810, 510, 44, 44, 10),
    createPolygonPark(rng, 285, 375, 42, 34, 7),
    createPolygonPark(rng, 1335, 645, 42, 34, 7),
  ];

  const buildings = fillCityBlocksWithBuildings(rng, terrain, parks, roundabouts, () => 0);

  const populationClusters: PopulationCluster[] = [
    { x: 810, y: 270, radius: 165, weight: 1.5 },
    { x: 810, y: 745, radius: 165, weight: 1.5 },
    { x: 810, y: 510, radius: 185, weight: 1.2 },
    { x: 185, y: 315, radius: 135, weight: 1.1 },
    { x: 1435, y: 705, radius: 135, weight: 1.1 },
  ];

  const highwayEntries: HighwayEntry[] = [
    { id: 'is-nw', x: 34, y: 245, dirX: 1, dirY: 0, label: 'West Causeway N' },
    { id: 'is-w', x: 34, y: 510, dirX: 1, dirY: 0, label: 'West Main Span' },
    { id: 'is-sw', x: 34, y: 775, dirX: 1, dirY: 0, label: 'West Causeway S' },
    { id: 'is-n', x: 810, y: 34, dirX: 0, dirY: 1, label: 'North Island Approach' },
    { id: 'is-s', x: 810, y: h - 34, dirX: 0, dirY: -1, label: 'South Island Approach' },
    { id: 'is-ne', x: w - 34, y: 245, dirX: -1, dirY: 0, label: 'East Causeway N' },
    { id: 'is-e', x: w - 34, y: 510, dirX: -1, dirY: 0, label: 'East Main Span' },
    { id: 'is-se', x: w - 34, y: 775, dirX: -1, dirY: 0, label: 'East Causeway S' },
  ];

  const spawnPoints: SpawnPoint[] = [
    { id: 'sp-1', x: 84, y: 245, label: 'West Causeway N', initialZombies: 16 },
    { id: 'sp-2', x: w - 84, y: 775, label: 'East Causeway S', initialZombies: 18 },
  ];

  const entryPoints = filterValidLandEntries(highwayEntries, terrain);

  return {
    width: w,
    height: h,
    seed,
    preset: 'island_bridges',
    name,
    water,
    sandZones: [],
    piers: [],
    roadPaths,
    roundabouts,
    roads: roadPathsToSegments(roadPaths),
    bridges,
    buildings,
    parks,
    spawnPoints,
    highwayEntries: entryPoints,
    entryPoints,
    populationClusters,
    terrain,
  };
}

/* -------------------------------------------------------------------------- */
/*  O(1) Terrain Grid Queries & Bridge Demolition                             */
/* -------------------------------------------------------------------------- */

export function sampleTerrainCell(terrain: TerrainGrid, wx: number, wy: number): TerrainCell {
  const cx = Math.floor(wx / terrain.cellSize);
  const cy = Math.floor(wy / terrain.cellSize);
  if (cx < 0 || cy < 0 || cx >= terrain.cols || cy >= terrain.rows) return TerrainCell.Sidewalk;
  return terrain.cells[cy * terrain.cols + cx] as TerrainCell;
}

export function isPointInPark(px: number, py: number, parks: ParkZone[]): boolean {
  for (let i = 0; i < parks.length; i++) {
    const pk = parks[i];
    if (px >= pk.x && px <= pk.x + pk.w && py >= pk.y && py <= pk.y + pk.h) {
      if (isPointInPolygon(px, py, pk.polygon)) return true;
    }
  }
  return false;
}

export function isPointRoadOrPark(px: number, py: number, map: CityMapData): boolean {
  const c = sampleTerrainCell(map.terrain, px, py);
  if (c === TerrainCell.Road || c === TerrainCell.Bridge || c === TerrainCell.Pier) return true;
  if (c === TerrainCell.Sidewalk && isPointInPark(px, py, map.parks)) return true;
  return false;
}

export function isPointWalkableWithRadius(px: number, py: number, map: CityMapData, r = 3.2): boolean {
  const t = map.terrain;
  const c0 = sampleTerrainCell(t, px, py);
  if (c0 === TerrainCell.Building || c0 === TerrainCell.Water) return false;
  if (r <= 0) return true;
  const c1 = sampleTerrainCell(t, px + r, py);
  const c2 = sampleTerrainCell(t, px - r, py);
  const c3 = sampleTerrainCell(t, px, py + r);
  const c4 = sampleTerrainCell(t, px, py - r);
  return (
    c1 !== TerrainCell.Building && c1 !== TerrainCell.Water &&
    c2 !== TerrainCell.Building && c2 !== TerrainCell.Water &&
    c3 !== TerrainCell.Building && c3 !== TerrainCell.Water &&
    c4 !== TerrainCell.Building && c4 !== TerrainCell.Water
  );
}

/**
 * Finds the nearest walkable ROAD/BRIDGE cell within a cell radius (default 3 terrain/nav cells).
 * Used by stuck-agent recovery to pull agents away from sharp building corners.
 */
export function findNearestWalkableRoadPoint(
  px: number,
  py: number,
  map: CityMapData,
  nav: NavGrid,
  cellRadius = 3,
): Vec2 | null {
  const { cols, rows, cellSize, isRoad, walkable } = nav;
  const cx = Math.max(0, Math.min(cols - 1, Math.floor(px / cellSize)));
  const cy = Math.max(0, Math.min(rows - 1, Math.floor(py / cellSize)));

  let bestRoad: Vec2 | null = null;
  let bestRoadDistSq = Infinity;
  let bestAny: Vec2 | null = null;
  let bestAnyDistSq = Infinity;

  for (let dy = -cellRadius; dy <= cellRadius; dy++) {
    for (let dx = -cellRadius; dx <= cellRadius; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const idx = ny * cols + nx;
      if (walkable[idx] === 0) continue;
      const wx = nx * cellSize + cellSize * 0.5;
      const wy = ny * cellSize + cellSize * 0.5;
      if (!isPointWalkableWithRadius(wx, wy, map, 3.2)) continue;
      const dSq = (wx - px) * (wx - px) + (wy - py) * (wy - py);
      if (isRoad[idx] === 1 && dSq < bestRoadDistSq) {
        bestRoadDistSq = dSq;
        bestRoad = { x: wx, y: wy };
      } else if (dSq < bestAnyDistSq) {
        bestAnyDistSq = dSq;
        bestAny = { x: wx, y: wy };
      }
    }
  }

  return bestRoad ?? bestAny;
}

export function igniteFireLine(terrain: TerrainGrid, x1: number, y1: number, x2: number, y2: number, radius: number, duration: number): void {
  const cs = terrain.cellSize;
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(2, Math.ceil(dist / (cs * 1.4)));
  const rCells = Math.ceil(radius / cs);

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = x1 + (x2 - x1) * t;
    const py = y1 + (y2 - y1) * t;
    const cx = Math.floor(px / cs);
    const cy = Math.floor(py / cs);
    for (let dy = -rCells; dy <= rCells; dy++) {
      for (let dx = -rCells; dx <= rCells; dx++) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= terrain.cols || ny >= terrain.rows) continue;
        if (dx * dx + dy * dy > rCells * rCells) continue;
        const idx = ny * terrain.cols + nx;
        const cell = terrain.cells[idx];
        if (cell !== TerrainCell.Water && cell !== TerrainCell.Building) {
          terrain.fireTimer[idx] = Math.max(terrain.fireTimer[idx], duration);
        }
      }
    }
  }
}

export function demolishBridgeOnGrids(map: CityMapData, nav: NavGrid, bridge: BridgeSegment): void {
  bridge.status = 'destroyed';
  const terrain = map.terrain;
  const cs = terrain.cellSize;
  const b = polyBounds(bridge.polygon);

  const minCx = Math.max(0, Math.floor((b.x - 6) / cs));
  const maxCx = Math.min(terrain.cols - 1, Math.ceil((b.x + b.w + 6) / cs));
  const minCy = Math.max(0, Math.floor((b.y - 6) / cs));
  const maxCy = Math.min(terrain.rows - 1, Math.ceil((b.y + b.h + 6) / cs));

  for (let cy = minCy; cy <= maxCy; cy++) {
    const wy = cy * cs + cs * 0.5;
    for (let cx = minCx; cx <= maxCx; cx++) {
      const wx = cx * cs + cs * 0.5;
      const idx = cy * terrain.cols + cx;
      if (terrain.cells[idx] === TerrainCell.Bridge && isPointInPolygon(wx, wy, bridge.polygon)) {
        terrain.cells[idx] = TerrainCell.Water;
        terrain.fireTimer[idx] = 0;
      }
    }
  }

  syncNavGridFromTerrain(map, nav);
}

/* -------------------------------------------------------------------------- */
/*  Geometry & Line-of-Sight helpers                                          */
/* -------------------------------------------------------------------------- */

export function isPointInPolygon(px: number, py: number, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi || 0.0001) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function distancePointToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 0.0001) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function findBridgeAtPoint(px: number, py: number, bridges: BridgeSegment[], margin = 10): BridgeSegment | null {
  for (const b of bridges) {
    if (distancePointToSegment(px, py, b.x1, b.y1, b.x2, b.y2) <= b.width * 0.5 + margin) return b;
  }
  return null;
}

export function isPointInWater(px: number, py: number, map: CityMapData): boolean {
  return sampleTerrainCell(map.terrain, px, py) === TerrainCell.Water;
}

export function isPointWalkable(px: number, py: number, map: CityMapData): boolean {
  const c = sampleTerrainCell(map.terrain, px, py);
  return (
    c === TerrainCell.Sidewalk ||
    c === TerrainCell.Road ||
    c === TerrainCell.Bridge ||
    c === TerrainCell.Sand ||
    c === TerrainCell.Pier
  );
}

export function findNearestRoadSnap(
  px: number,
  py: number,
  map: CityMapData,
  maxDist = 46,
): { x: number; y: number; angle: number; length: number; bridgeId?: string } | null {
  let bestDist = maxDist;
  let result: { x: number; y: number; angle: number; length: number; bridgeId?: string } | null = null;

  for (const b of map.bridges) {
    if (b.status === 'destroyed') continue;
    const dx = b.x2 - b.x1;
    const dy = b.y2 - b.y1;
    const lenSq = dx * dx + dy * dy || 1;
    const t = Math.max(0.12, Math.min(0.88, ((px - b.x1) * dx + (py - b.y1) * dy) / lenSq));
    const sx = b.x1 + t * dx;
    const sy = b.y1 + t * dy;
    const d = Math.hypot(px - sx, py - sy);
    if (d < bestDist) {
      bestDist = d;
      result = {
        x: sx,
        y: sy,
        angle: b.angle + Math.PI * 0.5,
        length: Math.max(46, b.width + 14),
        bridgeId: b.id,
      };
    }
  }

  // Allow Road Gates to snap cleanly onto Harbor Piers (1 gate seals the pier!)
  for (const p of map.piers) {
    const dx = p.x2 - p.x1;
    const dy = p.y2 - p.y1;
    const lenSq = dx * dx + dy * dy || 1;
    const t = Math.max(0.08, Math.min(0.86, ((px - p.x1) * dx + (py - p.y1) * dy) / lenSq));
    const sx = p.x1 + t * dx;
    const sy = p.y1 + t * dy;
    const d = Math.hypot(px - sx, py - sy);
    if (d < bestDist) {
      bestDist = d;
      result = {
        x: sx,
        y: sy,
        angle: Math.atan2(dy, dx) + Math.PI * 0.5,
        length: Math.max(42, p.width + 10),
      };
    }
  }

  for (const r of map.roads) {
    const dx = r.x2 - r.x1;
    const dy = r.y2 - r.y1;
    const lenSq = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((px - r.x1) * dx + (py - r.y1) * dy) / lenSq));
    const sx = r.x1 + t * dx;
    const sy = r.y1 + t * dy;
    const d = Math.hypot(px - sx, py - sy);
    if (d < bestDist && isPointWalkable(sx, sy, map)) {
      bestDist = d;
      result = {
        x: sx,
        y: sy,
        angle: Math.atan2(dy, dx) + Math.PI * 0.5,
        length: Math.max(38, r.width + 16),
      };
    }
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/*  Coarse Navigation Grid & Road-Preferring BFS Flow Fields                  */
/* -------------------------------------------------------------------------- */

export function buildNavGrid(map: CityMapData): NavGrid {
  const cellSize = NAV_CELL_SIZE;
  const cols = Math.ceil(map.width / cellSize);
  const rows = Math.ceil(map.height / cellSize);
  const total = cols * rows;

  const nav: NavGrid = {
    cellSize,
    cols,
    rows,
    walkable: new Uint8Array(total),
    isWater: new Uint8Array(total),
    isBridge: new Uint8Array(total),
    isRoad: new Uint8Array(total),
    isSand: new Uint8Array(total),
    losBlocked: new Uint8Array(total),
    boatPassable: new Uint8Array(total),
    safeZoneDist: new Float32Array(total),
    zombieTargetDist: new Float32Array(total),
    bfsQueue: new Int32Array(total * 2),
    inQueue: new Uint8Array(total),
    waterDist: new Float32Array(total),
    waterParent: new Int32Array(total),
    waterVisited: new Uint8Array(total),
    landParent: new Int32Array(total),
    landVisited: new Uint8Array(total),
    landQueue: new Int32Array(total),
  };

  nav.safeZoneDist.fill(1e6);
  nav.zombieTargetDist.fill(1e6);
  syncNavGridFromTerrain(map, nav);
  return nav;
}

export function syncNavGridFromTerrain(map: CityMapData, nav: NavGrid): void {
  const { cols, rows, cellSize } = nav;
  const terrain = map.terrain;

  for (let row = 0; row < rows; row++) {
    const wy = row * cellSize + cellSize * 0.5;
    for (let col = 0; col < cols; col++) {
      const wx = col * cellSize + cellSize * 0.5;
      const idx = row * cols + col;
      const c = sampleTerrainCell(terrain, wx, wy);

      nav.isWater[idx] = c === TerrainCell.Water ? 1 : 0;
      nav.isBridge[idx] = c === TerrainCell.Bridge ? 1 : 0;
      nav.isRoad[idx] = c === TerrainCell.Road || c === TerrainCell.Bridge || c === TerrainCell.Pier ? 1 : 0;
      nav.isSand[idx] = c === TerrainCell.Sand ? 1 : 0;
      nav.losBlocked[idx] = c === TerrainCell.Building ? 1 : 0;
      nav.walkable[idx] = c === TerrainCell.Water || c === TerrainCell.Building ? 0 : 1;
      nav.boatPassable[idx] = c === TerrainCell.Water || c === TerrainCell.Bridge ? 1 : 0;
    }
  }

  // Stamp intact bridges as a generous 3-4 cell wide walkable ribbon + 2-3 cell landing aprons
  // at BOTH endpoints so diagonal spans NEVER create checkerboard gaps or shoreline bottlenecks!
  for (const b of map.bridges) {
    if (b.status === 'destroyed') continue;
    const tx = Math.cos(b.angle);
    const ty = Math.sin(b.angle);
    const nx = -ty;
    const ny = tx;
    const halfSpanPad = b.length * 0.5 + cellSize * 0.85;
    const steps = Math.max(8, Math.ceil((halfSpanPad * 2) / (cellSize * 0.35)));
    const halfWidthCells = 1; // 3 cells wide centered on span

    for (let i = 0; i <= steps; i++) {
      const distAlong = -halfSpanPad + (i / steps) * (halfSpanPad * 2);
      const bx = b.cx + tx * distAlong;
      const by = b.cy + ty * distAlong;
      for (let wOff = -halfWidthCells; wOff <= halfWidthCells; wOff++) {
        const wx = bx + nx * (wOff * cellSize * 0.68);
        const wy = by + ny * (wOff * cellSize * 0.68);
        const col = Math.max(0, Math.min(cols - 1, Math.floor(wx / cellSize)));
        const row = Math.max(0, Math.min(rows - 1, Math.floor(wy / cellSize)));
        const idx = row * cols + col;
        nav.walkable[idx] = 1;
        nav.isBridge[idx] = 1;
        nav.isRoad[idx] = 1;
        nav.isWater[idx] = 0;
        nav.isSand[idx] = 0;
        // Keep boats passing freely underneath the bridge span (not on deep inland ends)
        if (Math.abs(distAlong) <= b.length * 0.52) {
          nav.boatPassable[idx] = 1;
        }
      }
    }

    // Generous 2-cell radius walkable landing aprons welded into road/land on BOTH ends
    const ends = [
      { x: b.x1, y: b.y1 },
      { x: b.x2, y: b.y2 },
    ];
    for (const end of ends) {
      const ec = Math.max(0, Math.min(cols - 1, Math.floor(end.x / cellSize)));
      const er = Math.max(0, Math.min(rows - 1, Math.floor(end.y / cellSize)));
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const cc = ec + dc;
          const rr = er + dr;
          if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue;
          const idx = rr * cols + cc;
          const cell = sampleTerrainCell(terrain, cc * cellSize + cellSize * 0.5, rr * cellSize + cellSize * 0.5);
          if (cell !== TerrainCell.Building) {
            nav.walkable[idx] = 1;
            nav.isRoad[idx] = 1;
            nav.isWater[idx] = 0;
          }
        }
      }
    }
  }

  // Destroyed bridges collapse into rubble blocking BOTH pedestrian crossing and boat passage!
  for (const b of map.bridges) {
    if (b.status !== 'destroyed') continue;
    const bounds = polyBounds(b.polygon);
    const minCol = Math.max(0, Math.floor((bounds.x - 4) / cellSize));
    const maxCol = Math.min(cols - 1, Math.ceil((bounds.x + bounds.w + 4) / cellSize));
    const minRow = Math.max(0, Math.floor((bounds.y - 4) / cellSize));
    const maxRow = Math.min(rows - 1, Math.ceil((bounds.y + bounds.h + 4) / cellSize));
    for (let row = minRow; row <= maxRow; row++) {
      const wy = row * cellSize + cellSize * 0.5;
      for (let col = minCol; col <= maxCol; col++) {
        const wx = col * cellSize + cellSize * 0.5;
        if (isPointInPolygon(wx, wy, b.polygon)) {
          const idx = row * cols + col;
          nav.boatPassable[idx] = 0;
          nav.walkable[idx] = 0;
          nav.isBridge[idx] = 0;
          nav.isRoad[idx] = 0;
        }
      }
    }
  }
}

export function hasLineOfSight(terrain: TerrainGrid, x1: number, y1: number, x2: number, y2: number): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  const step = terrain.cellSize;
  const steps = Math.ceil(dist / step);
  if (steps <= 1) return true;

  const sx = dx / steps;
  const sy = dy / steps;
  let px = x1;
  let py = y1;
  for (let i = 1; i < steps; i++) {
    px += sx;
    py += sy;
    if (sampleTerrainCell(terrain, px, py) === TerrainCell.Building) return false;
  }
  return true;
}

/**
 * Returns true ONLY if the entire segment from (x1, y1) to (x2, y2) is free of
 * BOTH BUILDING and WATER cells so zombies never attempt to walk straight across canals/straits.
 */
export function hasClearWalkableLine(terrain: TerrainGrid, x1: number, y1: number, x2: number, y2: number): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  const step = Math.max(4, terrain.cellSize * 0.85);
  const steps = Math.ceil(dist / step);
  if (steps <= 1) return true;

  const sx = dx / steps;
  const sy = dy / steps;
  let px = x1;
  let py = y1;
  for (let i = 1; i < steps; i++) {
    px += sx;
    py += sy;
    const c = sampleTerrainCell(terrain, px, py);
    if (c === TerrainCell.Building || c === TerrainCell.Water) return false;
  }
  return true;
}

const NEIGH_DX = [1, -1, 0, 0, 1, 1, -1, -1];
const NEIGH_DY = [0, 0, 1, -1, 1, -1, 1, -1];

/**
 * Uncapped multi-source 8-connected road-preferring flow field using reusable typed arrays
 * (zero per-frame allocations). Guarantees every reachable island & long diagonal bridge
 * receives an exact shortest-path distance gradient back to all Safe Zones / units.
 */
export function computeBfsField(
  grid: NavGrid,
  seeds: Array<{ x: number; y: number }>,
  outDist: Float32Array,
): void {
  const { cols, rows, cellSize, walkable, isRoad, isSand, bfsQueue, inQueue } = grid;
  const qLen = bfsQueue.length;
  outDist.fill(1e6);
  inQueue.fill(0);
  if (seeds.length === 0) return;

  let head = 0;
  let tail = 0;

  for (let i = 0; i < seeds.length; i++) {
    const cx = Math.max(0, Math.min(cols - 1, Math.floor(seeds[i].x / cellSize)));
    const cy = Math.max(0, Math.min(rows - 1, Math.floor(seeds[i].y / cellSize)));
    let seedIdx = cy * cols + cx;
    if (walkable[seedIdx] === 0) {
      // Snap seed to closest adjacent walkable cell if a unit rests near a building edge
      let found = -1;
      for (let k = 0; k < 8; k++) {
        const nx = cx + NEIGH_DX[k];
        const ny = cy + NEIGH_DY[k];
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const ni = ny * cols + nx;
        if (walkable[ni] === 1) {
          found = ni;
          break;
        }
      }
      if (found === -1) continue;
      seedIdx = found;
    }
    if (outDist[seedIdx] === 0) continue;
    outDist[seedIdx] = 0;
    if (inQueue[seedIdx] === 0) {
      inQueue[seedIdx] = 1;
      bfsQueue[tail] = seedIdx;
      tail = (tail + 1) % qLen;
    }
  }

  // Uncapped SPFA relaxation (with inQueue deduplication, converges rapidly across entire 81x51 grid)
  while (head !== tail) {
    const cur = bfsQueue[head];
    head = (head + 1) % qLen;
    inQueue[cur] = 0;

    const cx = cur % cols;
    const cy = (cur - cx) / cols;
    const baseD = outDist[cur];

    for (let k = 0; k < 8; k++) {
      const nx = cx + NEIGH_DX[k];
      const ny = cy + NEIGH_DY[k];
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const nIdx = ny * cols + nx;
      if (walkable[nIdx] === 0) continue;

      // Diagonal steps require both orthogonal neighbors walkable so paths never squeeze across water corners
      let diagMult = 1.0;
      if (k >= 4) {
        if (walkable[cy * cols + nx] === 0 || walkable[ny * cols + cx] === 0) continue;
        diagMult = 1.4142;
      }

      const terrainCost = isRoad[nIdx] === 1 ? 1.0 : isSand[nIdx] === 1 ? 1.75 : 1.38;
      const nd = baseD + terrainCost * diagMult;
      if (nd + 0.005 < outDist[nIdx]) {
        outDist[nIdx] = nd;
        if (inQueue[nIdx] === 0) {
          inQueue[nIdx] = 1;
          bfsQueue[tail] = nIdx;
          tail = (tail + 1) % qLen;
        }
      }
    }
  }
}

/**
 * Checks whether demolishing a bridge would disconnect ANY Safe Zone from all
 * land entry points (or cut it off into an unreachable island pocket).
 */
export function wouldIsolateSafeZone(
  map: CityMapData,
  nav: NavGrid,
  bridge: BridgeSegment,
  safeZones: Array<{ x: number; y: number }>,
): boolean {
  if (safeZones.length === 0 || map.entryPoints.length === 0) return false;
  const { cols, rows, cellSize, walkable } = nav;

  // Snapshot blocked cells for just this bridge polygon
  const blocked = new Uint8Array(cols * rows);
  const b = polyBounds(bridge.polygon);
  const minC = Math.max(0, Math.floor((b.x - 4) / cellSize));
  const maxC = Math.min(cols - 1, Math.ceil((b.x + b.w + 4) / cellSize));
  const minR = Math.max(0, Math.floor((b.y - 4) / cellSize));
  const maxR = Math.min(rows - 1, Math.ceil((b.y + b.h + 4) / cellSize));
  for (let r = minR; r <= maxR; r++) {
    const wy = r * cellSize + cellSize * 0.5;
    for (let c = minC; c <= maxC; c++) {
      const wx = c * cellSize + cellSize * 0.5;
      if (isPointInPolygon(wx, wy, bridge.polygon)) {
        blocked[r * cols + c] = 1;
      }
    }
  }

  // BFS from all land entry points without this bridge
  const visited = new Uint8Array(cols * rows);
  const q: number[] = [];
  for (const ep of map.entryPoints) {
    const c = Math.max(0, Math.min(cols - 1, Math.floor(ep.x / cellSize)));
    const r = Math.max(0, Math.min(rows - 1, Math.floor(ep.y / cellSize)));
    const idx = r * cols + c;
    if (walkable[idx] === 1 && blocked[idx] === 0 && visited[idx] === 0) {
      visited[idx] = 1;
      q.push(idx);
    }
  }

  let head = 0;
  while (head < q.length) {
    const cur = q[head++];
    const cx = cur % cols;
    const cy = (cur - cx) / cols;
    for (let k = 0; k < 4; k++) {
      const nx = cx + NEIGH_DX[k];
      const ny = cy + NEIGH_DY[k];
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const nIdx = ny * cols + nx;
      if (visited[nIdx] === 0 && walkable[nIdx] === 1 && blocked[nIdx] === 0) {
        visited[nIdx] = 1;
        q.push(nIdx);
      }
    }
  }

  // Check if ANY Safe Zone becomes unreachable from all entry points
  for (const sz of safeZones) {
    const c = Math.max(0, Math.min(cols - 1, Math.floor(sz.x / cellSize)));
    const r = Math.max(0, Math.min(rows - 1, Math.floor(sz.y / cellSize)));
    if (visited[r * cols + c] === 0) return true;
  }
  return false;
}

export function sampleFlowGradient(
  grid: NavGrid,
  distField: Float32Array,
  wx: number,
  wy: number,
  out: { dx: number; dy: number },
): boolean {
  const { cols, rows, cellSize } = grid;
  const cx = Math.max(0, Math.min(cols - 1, Math.floor(wx / cellSize)));
  const cy = Math.max(0, Math.min(rows - 1, Math.floor(wy / cellSize)));
  const curD = distField[cy * cols + cx];

  let bestD = curD;
  let bestDx = 0;
  let bestDy = 0;

  for (let k = 0; k < 8; k++) {
    const stepX = NEIGH_DX[k];
    const stepY = NEIGH_DY[k];
    const nx = cx + stepX;
    const ny = cy + stepY;
    if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
    const nIdx = ny * cols + nx;
    if (grid.walkable[nIdx] === 0) continue;

    // Corner smoothing: diagonal steps require at least one walkable orthogonal neighbor
    if (k >= 4) {
      const orthoX = grid.walkable[cy * cols + nx] === 1;
      const orthoY = grid.walkable[ny * cols + cx] === 1;
      if (!orthoX && !orthoY) continue;
    }

    const d = distField[nIdx];
    if (d < bestD) {
      bestD = d;
      bestDx = stepX;
      bestDy = stepY;
    }
  }

  if (bestDx === 0 && bestDy === 0) return false;
  const len = Math.hypot(bestDx, bestDy) || 1;
  out.dx = bestDx / len;
  out.dy = bestDy / len;
  return true;
}

/* -------------------------------------------------------------------------- */
/*  Water Navigation Helpers (Rescue Boats & Patrol Gunboats)                 */
/* -------------------------------------------------------------------------- */

export function isBoatPassablePoint(map: CityMapData, nav: NavGrid, wx: number, wy: number): boolean {
  if (wx < 0 || wy < 0 || wx > map.width || wy > map.height) return false;
  // Block placement directly on collapsed bridge rubble
  for (const b of map.bridges) {
    if (b.status === 'destroyed' && isPointInPolygon(wx, wy, b.polygon)) return false;
  }
  const col = Math.max(0, Math.min(nav.cols - 1, Math.floor(wx / nav.cellSize)));
  const row = Math.max(0, Math.min(nav.rows - 1, Math.floor(wy / nav.cellSize)));
  return nav.boatPassable[row * nav.cols + col] === 1;
}

/**
 * Checks whether a Safe Zone perimeter touches or lies within 3 terrain cells (18px) of WATER.
 * Returns the closest boat-navigable WATER cell coordinate for Rescue Boat docking.
 */
export function findWaterfrontAccess(
  map: CityMapData,
  nav: NavGrid,
  sx: number,
  sy: number,
  radius: number,
): { isWaterfront: boolean; dockX?: number; dockY?: number } {
  const terrain = map.terrain;
  const cs = terrain.cellSize;
  const reach = radius + cs * 3;
  const reachSq = reach * reach;

  let isWaterfront = false;
  let bestWaterX = 0;
  let bestWaterY = 0;
  let bestDistSq = Infinity;

  const minC = Math.max(0, Math.floor((sx - reach) / cs));
  const maxC = Math.min(terrain.cols - 1, Math.ceil((sx + reach) / cs));
  const minR = Math.max(0, Math.floor((sy - reach) / cs));
  const maxR = Math.min(terrain.rows - 1, Math.ceil((sy + reach) / cs));

  for (let r = minR; r <= maxR; r++) {
    const wy = r * cs + cs * 0.5;
    for (let c = minC; c <= maxC; c++) {
      const wx = c * cs + cs * 0.5;
      const dx = wx - sx;
      const dy = wy - sy;
      const dSq = dx * dx + dy * dy;
      if (dSq > reachSq) continue;
      if (terrain.cells[r * terrain.cols + c] === TerrainCell.Water) {
        isWaterfront = true;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestWaterX = wx;
          bestWaterY = wy;
        }
      }
    }
  }

  if (!isWaterfront) return { isWaterfront: false };

  // Snap dock coordinate to nearest boatPassable nav cell adjacent to the waterfront
  const nCs = nav.cellSize;
  const nCol = Math.max(0, Math.min(nav.cols - 1, Math.floor(bestWaterX / nCs)));
  const nRow = Math.max(0, Math.min(nav.rows - 1, Math.floor(bestWaterY / nCs)));
  let dockX = bestWaterX;
  let dockY = bestWaterY;
  let bestNavDistSq = Infinity;

  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const cc = nCol + dc;
      const rr = nRow + dr;
      if (cc < 0 || rr < 0 || cc >= nav.cols || rr >= nav.rows) continue;
      if (nav.boatPassable[rr * nav.cols + cc] !== 1) continue;
      const wx = cc * nCs + nCs * 0.5;
      const wy = rr * nCs + nCs * 0.5;
      const dSq = (wx - sx) * (wx - sx) + (wy - sy) * (wy - sy);
      if (dSq < bestNavDistSq) {
        bestNavDistSq = dSq;
        dockX = wx;
        dockY = wy;
      }
    }
  }

  return { isWaterfront: true, dockX, dockY };
}

/**
 * Lightweight BFS over boatPassable cells starting from (targetX, targetY) outward
 * to the nearest reachable water map edge. Returns an inbound polyline path from
 * just outside that map edge to (targetX, targetY), or null if unreachable.
 */
export function findWaterRouteFromEdge(
  map: CityMapData,
  nav: NavGrid,
  targetX: number,
  targetY: number,
): Vec2[] | null {
  const { cols, rows, cellSize, boatPassable } = nav;
  const total = cols * rows;

  const startCol = Math.max(0, Math.min(cols - 1, Math.floor(targetX / cellSize)));
  const startRow = Math.max(0, Math.min(rows - 1, Math.floor(targetY / cellSize)));
  let seedIdx = startRow * cols + startCol;

  // Allow tiny 1-cell fallback if dock point sits just inside shoreline edge
  if (boatPassable[seedIdx] !== 1) {
    let found = -1;
    let bestD = Infinity;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const cc = startCol + dc;
        const rr = startRow + dr;
        if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue;
        const idx = rr * cols + cc;
        if (boatPassable[idx] === 1) {
          const d = dc * dc + dr * dr;
          if (d < bestD) {
            bestD = d;
            found = idx;
          }
        }
      }
    }
    if (found === -1) return null;
    seedIdx = found;
  }

  const visited = new Uint8Array(total);
  const parent = new Int32Array(total);
  parent.fill(-1);
  const queue = new Int32Array(total);

  let head = 0;
  let tail = 0;
  visited[seedIdx] = 1;
  queue[tail++] = seedIdx;

  let edgeIdx = -1;

  while (head < tail) {
    const cur = queue[head++];
    const c = cur % cols;
    const r = (cur - c) / cols;

    if (c === 0 || c === cols - 1 || r === 0 || r === rows - 1) {
      edgeIdx = cur;
      break;
    }

    for (let k = 0; k < 8; k++) {
      const nc = c + NEIGH_DX[k];
      const nr = r + NEIGH_DY[k];
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const nIdx = nr * cols + nc;
      if (visited[nIdx] || boatPassable[nIdx] !== 1) continue;
      // Diagonal steps require both orthogonal neighbors passable so boats don't clip bridge rubble or piers
      if (k >= 4) {
        if (boatPassable[r * cols + nc] !== 1 || boatPassable[nr * cols + c] !== 1) continue;
      }
      visited[nIdx] = 1;
      parent[nIdx] = cur;
      queue[tail++] = nIdx;
    }
  }

  if (edgeIdx === -1) return null;

  // Backtrack from edgeIdx -> seedIdx (already oriented INBOUND from map edge to target!)
  const raw: Vec2[] = [];
  let cur = edgeIdx;
  while (cur !== -1) {
    const c = cur % cols;
    const r = (cur - c) / cols;
    raw.push({ x: c * cellSize + cellSize * 0.5, y: r * cellSize + cellSize * 0.5 });
    cur = parent[cur];
  }

  // Lightly thin waypoints for smooth curved boat steering
  const path: Vec2[] = [];
  const edgeCol = edgeIdx % cols;
  const edgeRow = (edgeIdx - edgeCol) / cols;
  const pad = 64;
  let spawnX = raw[0].x;
  let spawnY = raw[0].y;
  if (edgeCol === 0) spawnX = -pad;
  else if (edgeCol === cols - 1) spawnX = map.width + pad;
  else if (edgeRow === 0) spawnY = -pad;
  else if (edgeRow === rows - 1) spawnY = map.height + pad;
  path.push({ x: spawnX, y: spawnY });

  for (let i = 0; i < raw.length; i++) {
    if (i === 0 || i === raw.length - 1 || i % 2 === 0) {
      path.push(raw[i]);
    }
  }
  path.push({ x: targetX, y: targetY });
  return path;
}

/**
 * Picks two nearby water-only patrol points so a Patrol Gunboat cruises smoothly
 * back and forth inside reachable water near the player's target click.
 */
export function findGunboatPatrolPoints(
  map: CityMapData,
  nav: NavGrid,
  cx: number,
  cy: number,
): { a: Vec2; b: Vec2 } {
  let bestA: Vec2 = { x: cx, y: cy };
  let bestB: Vec2 = { x: cx, y: cy };
  let bestSpan = 0;

  // Try horizontal, vertical, and both diagonal axes to find the widest clear water stretch
  const axes = [
    { dx: 1, dy: 0 },
    { dx: 0, dy: 1 },
    { dx: 0.707, dy: 0.707 },
    { dx: 0.707, dy: -0.707 },
  ];

  for (const ax of axes) {
    let posDist = 0;
    for (let d = 16; d <= 96; d += 16) {
      const tx = cx + ax.dx * d;
      const ty = cy + ax.dy * d;
      if (tx < 24 || ty < 24 || tx > map.width - 24 || ty > map.height - 24) break;
      if (!isBoatPassablePoint(map, nav, tx, ty)) break;
      posDist = d;
    }
    let negDist = 0;
    for (let d = 16; d <= 96; d += 16) {
      const tx = cx - ax.dx * d;
      const ty = cy - ax.dy * d;
      if (tx < 24 || ty < 24 || tx > map.width - 24 || ty > map.height - 24) break;
      if (!isBoatPassablePoint(map, nav, tx, ty)) break;
      negDist = d;
    }
    const span = posDist + negDist;
    if (span > bestSpan) {
      bestSpan = span;
      bestA = { x: cx - ax.dx * negDist, y: cy - ax.dy * negDist };
      bestB = { x: cx + ax.dx * posDist, y: cy + ax.dy * posDist };
    }
  }

  return { a: bestA, b: bestB };
}

/**
 * Reusable zero-allocation 8-connected BFS pathfinder on walkable land & intact bridges.
 * Used by Paratrooper rescue squads to smoothly traverse islands, bridges, and city blocks.
 */
export function findLandPathBetween(
  nav: NavGrid,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
): Vec2[] | null {
  const { cols, rows, cellSize, walkable, landVisited, landParent, landQueue } = nav;
  const sc = Math.max(0, Math.min(cols - 1, Math.floor(sx / cellSize)));
  const sr = Math.max(0, Math.min(rows - 1, Math.floor(sy / cellSize)));
  const tc = Math.max(0, Math.min(cols - 1, Math.floor(tx / cellSize)));
  const tr = Math.max(0, Math.min(rows - 1, Math.floor(ty / cellSize)));

  const snapWalkable = (c: number, r: number): number => {
    const idx = r * cols + c;
    if (walkable[idx] === 1) return idx;
    for (let rad = 1; rad <= 2; rad++) {
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          const cc = c + dc;
          const rr = r + dr;
          if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue;
          if (walkable[rr * cols + cc] === 1) return rr * cols + cc;
        }
      }
    }
    return -1;
  };

  const startIdx = snapWalkable(sc, sr);
  const goalIdx = snapWalkable(tc, tr);
  if (startIdx === -1 || goalIdx === -1) return null;
  if (startIdx === goalIdx) return [{ x: tx, y: ty }];

  landVisited.fill(0);
  landParent.fill(-1);
  let head = 0;
  let tail = 0;
  landVisited[startIdx] = 1;
  landQueue[tail++] = startIdx;

  let found = false;
  while (head < tail) {
    const cur = landQueue[head++];
    if (cur === goalIdx) {
      found = true;
      break;
    }
    const c = cur % cols;
    const r = (cur - c) / cols;
    for (let k = 0; k < 8; k++) {
      const nc = c + NEIGH_DX[k];
      const nr = r + NEIGH_DY[k];
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const nIdx = nr * cols + nc;
      if (landVisited[nIdx] || walkable[nIdx] === 0) continue;
      if (k >= 4 && (walkable[r * cols + nc] === 0 || walkable[nr * cols + c] === 0)) continue;
      landVisited[nIdx] = 1;
      landParent[nIdx] = cur;
      landQueue[tail++] = nIdx;
    }
  }

  if (!found) return null;

  const rev: Vec2[] = [];
  let cur = goalIdx;
  while (cur !== -1) {
    const c = cur % cols;
    const r = (cur - c) / cols;
    rev.push({ x: c * cellSize + cellSize * 0.5, y: r * cellSize + cellSize * 0.5 });
    cur = landParent[cur];
  }
  rev.reverse();

  // Thin intermediate waypoints lightly for smooth steering
  const path: Vec2[] = [];
  for (let i = 1; i < rev.length; i++) {
    if (i === rev.length - 1 || i % 2 === 0) path.push(rev[i]);
  }
  path.push({ x: tx, y: ty });
  return path;
}

/**
 * Reusable zero-allocation 8-connected BFS pathfinder strictly over boatPassable water cells
 * (passes underneath intact bridges, steers around island coastlines and demolished bridges).
 */
export function findWaterPathBetween(
  map: CityMapData,
  nav: NavGrid,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
): Vec2[] | null {
  const { cols, rows, cellSize, boatPassable, waterVisited, waterParent, landQueue } = nav;
  const sc = Math.max(0, Math.min(cols - 1, Math.floor(sx / cellSize)));
  const sr = Math.max(0, Math.min(rows - 1, Math.floor(sy / cellSize)));
  const tc = Math.max(0, Math.min(cols - 1, Math.floor(tx / cellSize)));
  const tr = Math.max(0, Math.min(rows - 1, Math.floor(ty / cellSize)));

  const snapWater = (c: number, r: number): number => {
    const idx = r * cols + c;
    if (boatPassable[idx] === 1) return idx;
    for (let k = 0; k < 8; k++) {
      const nc = c + NEIGH_DX[k];
      const nr = r + NEIGH_DY[k];
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      if (boatPassable[nr * cols + nc] === 1) return nr * cols + nc;
    }
    return -1;
  };

  const startIdx = snapWater(sc, sr);
  const goalIdx = snapWater(tc, tr);
  if (startIdx === -1 || goalIdx === -1) return null;
  if (startIdx === goalIdx) return [{ x: tx, y: ty }];

  waterVisited.fill(0);
  waterParent.fill(-1);
  let head = 0;
  let tail = 0;
  waterVisited[startIdx] = 1;
  landQueue[tail++] = startIdx;

  let found = false;
  while (head < tail) {
    const cur = landQueue[head++];
    if (cur === goalIdx) {
      found = true;
      break;
    }
    const c = cur % cols;
    const r = (cur - c) / cols;
    for (let k = 0; k < 8; k++) {
      const nc = c + NEIGH_DX[k];
      const nr = r + NEIGH_DY[k];
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const nIdx = nr * cols + nc;
      if (waterVisited[nIdx] || boatPassable[nIdx] !== 1) continue;
      if (k >= 4 && (boatPassable[r * cols + nc] !== 1 || boatPassable[nr * cols + c] !== 1)) continue;
      waterVisited[nIdx] = 1;
      waterParent[nIdx] = cur;
      landQueue[tail++] = nIdx;
    }
  }

  if (!found) return null;

  const rev: Vec2[] = [];
  let cur = goalIdx;
  while (cur !== -1) {
    const c = cur % cols;
    const r = (cur - c) / cols;
    const wx = c * cellSize + cellSize * 0.5;
    const wy = r * cellSize + cellSize * 0.5;
    rev.push({ x: wx, y: wy });
    cur = waterParent[cur];
  }
  rev.reverse();

  const path: Vec2[] = [];
  for (let i = 1; i < rev.length; i++) {
    if (i === rev.length - 1 || i % 2 === 0) path.push(rev[i]);
  }
  if (isBoatPassablePoint(map, nav, tx, ty)) {
    path.push({ x: tx, y: ty });
  }
  return path;
}

/**
 * Autonomous Water Hunter-Killer scoring for Patrol Gunboats.
 * Computes exact BFS water travel distance from (startX, startY) to every connected water cell,
 * then picks the best shoreline/bridge/pier vantage point maximizing:
 *   score = (nearbyZombies + 3 * nearbyBrutes) / (1 + waterTravelDist * 0.004)
 */
export function findBestGunboatTarget(
  map: CityMapData,
  nav: NavGrid,
  startX: number,
  startY: number,
  gunRange: number,
  zombies: Array<{ x: number; y: number; isBrute: boolean }>,
): { x: number; y: number; path: Vec2[]; score: number } | null {
  if (zombies.length === 0) return null;
  const { cols, rows, cellSize, boatPassable, waterDist, waterParent, landQueue } = nav;

  const sc = Math.max(0, Math.min(cols - 1, Math.floor(startX / cellSize)));
  const sr = Math.max(0, Math.min(rows - 1, Math.floor(startY / cellSize)));
  let startIdx = sr * cols + sc;
  if (boatPassable[startIdx] !== 1) {
    let found = -1;
    for (let k = 0; k < 8; k++) {
      const nc = sc + NEIGH_DX[k];
      const nr = sr + NEIGH_DY[k];
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      if (boatPassable[nr * cols + nc] === 1) {
        found = nr * cols + nc;
        break;
      }
    }
    if (found === -1) return null;
    startIdx = found;
  }

  waterDist.fill(1e6);
  waterParent.fill(-1);
  let head = 0;
  let tail = 0;
  waterDist[startIdx] = 0;
  landQueue[tail++] = startIdx;

  // Single-pass BFS fills exact reachable water distances & backtrack tree
  while (head < tail) {
    const cur = landQueue[head++];
    const c = cur % cols;
    const r = (cur - c) / cols;
    const baseD = waterDist[cur];
    for (let k = 0; k < 8; k++) {
      const nc = c + NEIGH_DX[k];
      const nr = r + NEIGH_DY[k];
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const nIdx = nr * cols + nc;
      if (waterDist[nIdx] < 1e5 || boatPassable[nIdx] !== 1) continue;
      if (k >= 4 && (boatPassable[r * cols + nc] !== 1 || boatPassable[nr * cols + c] !== 1)) continue;
      waterDist[nIdx] = baseD + (k >= 4 ? cellSize * 1.4142 : cellSize);
      waterParent[nIdx] = cur;
      landQueue[tail++] = nIdx;
    }
  }

  // Score reachable water vantage cells sampled evenly every 2 nav cells (40px)
  const rSq = (gunRange * 0.96) * (gunRange * 0.96);
  let bestIdx = -1;
  let bestScore = 0;

  for (let r = 1; r < rows - 1; r += 2) {
    const wy = r * cellSize + cellSize * 0.5;
    for (let c = 1; c < cols - 1; c += 2) {
      const idx = r * cols + c;
      const wDist = waterDist[idx];
      if (wDist > 1e5 || boatPassable[idx] !== 1) continue;

      const wx = c * cellSize + cellSize * 0.5;
      if (wx < 20 || wy < 20 || wx > map.width - 20 || wy > map.height - 20) continue;

      let nearbyCount = 0;
      let nearbyBrutes = 0;
      for (let z = 0; z < zombies.length; z++) {
        const dx = zombies[z].x - wx;
        const dy = zombies[z].y - wy;
        if (dx * dx + dy * dy <= rSq) {
          nearbyCount++;
          if (zombies[z].isBrute) nearbyBrutes++;
        }
      }
      if (nearbyCount === 0) continue;

      const score = (nearbyCount + 3 * nearbyBrutes) / (1 + wDist * 0.004);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }
  }

  if (bestIdx === -1) return null;

  const rev: Vec2[] = [];
  let cur = bestIdx;
  while (cur !== -1) {
    const c = cur % cols;
    const r = (cur - c) / cols;
    rev.push({ x: c * cellSize + cellSize * 0.5, y: r * cellSize + cellSize * 0.5 });
    cur = waterParent[cur];
  }
  rev.reverse();

  const path: Vec2[] = [];
  for (let i = 1; i < rev.length; i++) {
    if (i === rev.length - 1 || i % 2 === 0) path.push(rev[i]);
  }
  const bc = bestIdx % cols;
  const br = (bestIdx - bc) / cols;
  return {
    x: bc * cellSize + cellSize * 0.5,
    y: br * cellSize + cellSize * 0.5,
    path,
    score: bestScore,
  };
}

