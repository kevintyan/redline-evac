import { ENDLESS_EVAC_TIME, GUNBOAT_LOITER_SECONDS, MORTAR_MIN_RANGE, TOOL_DEFS } from './config';
import type { OutbreakEngine } from './engine';
import { isPointInPolygon } from './mapGenerator';
import {
  AgentKind,
  AgentState,
  TerrainCell,
  ZombieVariant,
  type CameraState,
  type CityMapData,
  type ToolId,
  type Vec2,
} from './types';

export interface RenderInteractionState {
  activeTool: ToolId | null;
  hoverWorld: { x: number; y: number } | null;
  dragStart: { x: number; y: number } | null;
  camera: CameraState;
}

function tracePoly(ctx: CanvasRenderingContext2D, poly: Vec2[]): void {
  if (poly.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(poly[0].x, poly[0].y);
  for (let i = 1; i < poly.length; i++) {
    ctx.lineTo(poly[i].x, poly[i].y);
  }
  ctx.closePath();
}

export class TacticalRenderer {
  private mapCanvas: HTMLCanvasElement;
  private mapCtx: CanvasRenderingContext2D;

  constructor() {
    this.mapCanvas = document.createElement('canvas');
    this.mapCtx = this.mapCanvas.getContext('2d')!;
  }

  private bakeStaticMap(map: CityMapData): void {
    this.mapCanvas.width = map.width;
    this.mapCanvas.height = map.height;
    const ctx = this.mapCtx;

    // 1. Base tactical slate ground
    ctx.fillStyle = '#0e1520';
    ctx.fillRect(0, 0, map.width, map.height);

    // 2. Terrain-accurate WATER & SAND pass with shallow-water depth & shoreline foam contours
    const { cells, cols, rows, cellSize: cs } = map.terrain;
    const isLandCell = (c: number): boolean =>
      c === TerrainCell.Sidewalk ||
      c === TerrainCell.Sand ||
      c === TerrainCell.Road ||
      c === TerrainCell.Building;

    // 2a. Deep water base
    ctx.fillStyle = '#091d2f';
    for (let r = 0; r < rows; r++) {
      const rowOff = r * cols;
      const y = r * cs;
      let start = -1;
      for (let c = 0; c <= cols; c++) {
        const isW = c < cols && cells[rowOff + c] === TerrainCell.Water;
        if (isW && start === -1) start = c;
        else if (!isW && start !== -1) {
          ctx.fillRect(start * cs, y, (c - start) * cs, cs);
          start = -1;
        }
      }
    }

    // 2b. Shallow-water bathymetry contour bands (dist 3, dist 2, dist 1 from real land)
    const shoreDist = new Uint8Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      const rowOff = r * cols;
      for (let c = 0; c < cols; c++) {
        if (cells[rowOff + c] !== TerrainCell.Water) continue;
        let d = 0;
        // 4-neighbor immediate shoreline
        if (
          (c > 0 && isLandCell(cells[rowOff + c - 1])) ||
          (c + 1 < cols && isLandCell(cells[rowOff + c + 1])) ||
          (r > 0 && isLandCell(cells[rowOff - cols + c])) ||
          (r + 1 < rows && isLandCell(cells[rowOff + cols + c]))
        ) {
          d = 1;
        } else if (
          (c > 1 && isLandCell(cells[rowOff + c - 2])) ||
          (c + 2 < cols && isLandCell(cells[rowOff + c + 2])) ||
          (r > 1 && isLandCell(cells[rowOff - cols * 2 + c])) ||
          (r + 2 < rows && isLandCell(cells[rowOff + cols * 2 + c])) ||
          (c > 0 && r > 0 && isLandCell(cells[rowOff - cols + c - 1])) ||
          (c + 1 < cols && r > 0 && isLandCell(cells[rowOff - cols + c + 1])) ||
          (c > 0 && r + 1 < rows && isLandCell(cells[rowOff + cols + c - 1])) ||
          (c + 1 < cols && r + 1 < rows && isLandCell(cells[rowOff + cols + c + 1]))
        ) {
          d = 2;
        } else if (
          (c > 2 && isLandCell(cells[rowOff + c - 3])) ||
          (c + 3 < cols && isLandCell(cells[rowOff + c + 3])) ||
          (r > 2 && isLandCell(cells[rowOff - cols * 3 + c])) ||
          (r + 3 < rows && isLandCell(cells[rowOff + cols * 3 + c])) ||
          (c > 1 && r > 1 && isLandCell(cells[rowOff - cols * 2 + c - 2])) ||
          (c + 2 < cols && r > 1 && isLandCell(cells[rowOff - cols * 2 + c + 2])) ||
          (c > 1 && r + 2 < rows && isLandCell(cells[rowOff + cols * 2 + c - 2])) ||
          (c + 2 < cols && r + 2 < rows && isLandCell(cells[rowOff + cols * 2 + c + 2]))
        ) {
          d = 3;
        }
        shoreDist[rowOff + c] = d;
      }
    }

    ctx.fillStyle = '#0c2740';
    for (let r = 0; r < rows; r++) {
      const rowOff = r * cols;
      for (let c = 0; c < cols; c++) {
        if (shoreDist[rowOff + c] === 3) ctx.fillRect(c * cs, r * cs, cs, cs);
      }
    }
    ctx.fillStyle = '#113552';
    for (let r = 0; r < rows; r++) {
      const rowOff = r * cols;
      for (let c = 0; c < cols; c++) {
        if (shoreDist[rowOff + c] === 2) ctx.fillRect(c * cs, r * cs, cs, cs);
      }
    }
    ctx.fillStyle = '#174568';
    for (let r = 0; r < rows; r++) {
      const rowOff = r * cols;
      for (let c = 0; c < cols; c++) {
        if (shoreDist[rowOff + c] === 1) ctx.fillRect(c * cs, r * cs, cs, cs);
      }
    }
    // Thin crisp coastal foam rim on dist-1 shoreline
    ctx.fillStyle = 'rgba(125, 211, 252, 0.24)';
    for (let r = 0; r < rows; r++) {
      const rowOff = r * cols;
      for (let c = 0; c < cols; c++) {
        if (shoreDist[rowOff + c] !== 1) continue;
        const x = c * cs;
        const y = r * cs;
        if (c > 0 && isLandCell(cells[rowOff + c - 1])) ctx.fillRect(x, y, 2, cs);
        if (c + 1 < cols && isLandCell(cells[rowOff + c + 1])) ctx.fillRect(x + cs - 2, y, 2, cs);
        if (r > 0 && isLandCell(cells[rowOff - cols + c])) ctx.fillRect(x, y, cs, 2);
        if (r + 1 < rows && isLandCell(cells[rowOff + cols + c])) ctx.fillRect(x, y + cs - 2, cs, 2);
      }
    }

    // 2c. Muted dark-tactical sandy-tan/slate beaches (SAND)
    ctx.fillStyle = '#3d3627';
    for (let r = 0; r < rows; r++) {
      const rowOff = r * cols;
      const y = r * cs;
      let start = -1;
      for (let c = 0; c <= cols; c++) {
        const isS = c < cols && cells[rowOff + c] === TerrainCell.Sand;
        if (isS && start === -1) start = c;
        else if (!isS && start !== -1) {
          ctx.fillRect(start * cs, y, (c - start) * cs, cs);
          start = -1;
        }
      }
    }
    // Subtle dune contour lines inside sand zones
    if (map.sandZones.length > 0) {
      ctx.save();
      for (const sz of map.sandZones) {
        tracePoly(ctx, sz.polygon);
        ctx.clip();
        ctx.strokeStyle = 'rgba(214, 194, 152, 0.14)';
        ctx.lineWidth = 1.2;
        for (let offset = 12; offset < 220; offset += 24) {
          ctx.beginPath();
          for (let sx = 0; sx <= map.width; sx += 36) {
            const wave = Math.sin(sx * 0.0085 + offset * 0.12) * 8;
            const sy = map.height * 0.62 + offset + wave;
            if (sx === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.stroke();
        }
        // Subtle sand stipple
        ctx.fillStyle = 'rgba(214, 194, 152, 0.09)';
        for (let sy = Math.floor(map.height * 0.55); sy < map.height; sy += 18) {
          for (let sx = (sy % 36 === 0 ? 6 : 15); sx < map.width; sx += 26) {
            ctx.fillRect(sx, sy, 2, 1.5);
          }
        }
      }
      ctx.restore();
    }

    // 2d. Subtle cartographic coordinate grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.04)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= map.width; x += 90) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, map.height);
    }
    for (let y = 0; y <= map.height; y += 90) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(map.width, y + 0.5);
    }
    ctx.stroke();

    // 3. Organic polygon parks & plazas
    for (const p of map.parks) {
      tracePoly(ctx, p.polygon);
      ctx.fillStyle = '#142522';
      ctx.fill();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.16)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = '#1b332e';
      for (const t of p.trees) {
        ctx.beginPath();
        ctx.arc(t.x, t.y, 7.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#23423b';
      for (const t of p.trees) {
        ctx.beginPath();
        ctx.arc(t.x - 1.5, t.y - 1.5, 3.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 4. Concrete seawall trim for Harbor Docks
    if (map.preset === 'harbor') {
      const wallX = Math.round(map.width * 0.7);
      ctx.fillStyle = 'rgba(2, 6, 12, 0.55)';
      ctx.fillRect(wallX, 0, 8, map.height);
      ctx.fillStyle = '#475569';
      ctx.fillRect(wallX - 6, 0, 8, map.height);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(wallX - 1, 0, 2, map.height);
      ctx.fillStyle = '#1e293b';
      for (let by = 18; by < map.height; by += 36) {
        ctx.fillRect(wallX - 5, by, 4, 4);
      }
    }

    // 4b. Concrete dock piers extending over water (NOT demolishable)
    for (const pier of map.piers) {
      const dx = pier.x2 - pier.x1;
      const dy = pier.y2 - pier.y1;
      const len = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const hw = pier.width * 0.5;

      // Water shadow beneath pier
      ctx.save();
      ctx.translate(4, 6);
      tracePoly(ctx, pier.polygon);
      ctx.fillStyle = 'rgba(2, 6, 12, 0.52)';
      ctx.fill();
      if (pier.headPolygon && pier.headPolygon.length >= 3) {
        tracePoly(ctx, pier.headPolygon);
        ctx.fill();
      }
      ctx.restore();

      // Main concrete deck
      tracePoly(ctx, pier.polygon);
      ctx.fillStyle = '#2d3a4b';
      ctx.fill();
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Mooring head platform if present
      if (pier.headPolygon && pier.headPolygon.length >= 3) {
        tracePoly(ctx, pier.headPolygon);
        ctx.fillStyle = '#334155';
        ctx.fill();
        ctx.strokeStyle = '#7c8ea6';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // Expansion joints & timber/steel pilings along both edges
      ctx.save();
      ctx.translate(pier.x1, pier.y1);
      ctx.rotate(ang);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.42)';
      ctx.lineWidth = 1;
      for (let px = 22; px < len - 10; px += 26) {
        ctx.beginPath();
        ctx.moveTo(px, -hw + 2);
        ctx.lineTo(px, hw - 2);
        ctx.stroke();
      }
      // Subtle center safety guide line
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.16)';
      ctx.setLineDash([6, 8]);
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(len - 10, 0);
      ctx.stroke();
      ctx.setLineDash([]);

      // Edge pilings
      ctx.fillStyle = '#94a3b8';
      for (let px = 14; px < len; px += 30) {
        ctx.beginPath();
        ctx.arc(px, -hw - 1.5, 2.4, 0, Math.PI * 2);
        ctx.arc(px, hw + 1.5, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Mooring bollards on head platform
      if (pier.headPolygon && pier.headPolygon.length >= 4) {
        ctx.fillStyle = '#fbbf24';
        for (const hp of pier.headPolygon) {
          const mx = hp.x + (pier.x2 - hp.x) * 0.24;
          const my = hp.y + (pier.y2 - hp.y) * 0.24;
          ctx.beginPath();
          ctx.arc(mx, my, 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 5. Organic curved road network (pass 1: shoulders, pass 2: asphalt, pass 3: lane markings)
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const rp of map.roadPaths) {
      if (rp.points.length < 2) continue;
      ctx.strokeStyle = rp.tier === 'highway' ? '#33445c' : rp.tier === 'arterial' ? '#2c3b50' : '#223044';
      ctx.lineWidth = rp.width + 2.5;
      ctx.beginPath();
      ctx.moveTo(rp.points[0].x, rp.points[0].y);
      for (let i = 1; i < rp.points.length; i++) ctx.lineTo(rp.points[i].x, rp.points[i].y);
      ctx.stroke();
    }
    for (const rp of map.roadPaths) {
      if (rp.points.length < 2) continue;
      ctx.strokeStyle = rp.tier === 'highway' ? '#202c3d' : rp.tier === 'arterial' ? '#1c2635' : '#17202e';
      ctx.lineWidth = rp.width - 1.5;
      ctx.beginPath();
      ctx.moveTo(rp.points[0].x, rp.points[0].y);
      for (let i = 1; i < rp.points.length; i++) ctx.lineTo(rp.points[i].x, rp.points[i].y);
      ctx.stroke();
    }

    // Roundabouts
    for (const rb of map.roundabouts) {
      const midR = (rb.innerRadius + rb.outerRadius) * 0.5;
      const ringW = rb.outerRadius - rb.innerRadius;
      ctx.strokeStyle = '#33445c';
      ctx.lineWidth = ringW + 3;
      ctx.beginPath();
      ctx.arc(rb.x, rb.y, midR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#1f2b3c';
      ctx.lineWidth = ringW - 1;
      ctx.beginPath();
      ctx.arc(rb.x, rb.y, midR, 0, Math.PI * 2);
      ctx.stroke();

      // Landscaped roundabout island
      ctx.fillStyle = '#152925';
      ctx.beginPath();
      ctx.arc(rb.x, rb.y, rb.innerRadius - 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#1f3b35';
      ctx.beginPath();
      ctx.arc(rb.x, rb.y, Math.max(8, rb.innerRadius * 0.55), 0, Math.PI * 2);
      ctx.fill();

      // Dashed ring centerline
      ctx.save();
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.16)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([8, 10]);
      ctx.beginPath();
      ctx.arc(rb.x, rb.y, midR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Highway & arterial dashed centerlines
    ctx.save();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.2)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([10, 12]);
    for (const rp of map.roadPaths) {
      if (rp.tier !== 'highway' && rp.tier !== 'arterial') continue;
      ctx.strokeStyle = rp.tier === 'highway' ? 'rgba(251, 191, 36, 0.24)' : 'rgba(226, 232, 240, 0.14)';
      ctx.beginPath();
      ctx.moveTo(rp.points[0].x, rp.points[0].y);
      for (let i = 1; i < rp.points.length; i++) ctx.lineTo(rp.points[i].x, rp.points[i].y);
      ctx.stroke();
    }
    ctx.restore();

    // 6. Bridges (intact steel truss spans vs demolished broken abutments & rubble)
    for (const b of map.bridges) {
      ctx.save();
      ctx.translate(b.cx, b.cy);
      ctx.rotate(b.angle);
      const hw = b.length * 0.5;
      const hh = b.width * 0.5;

      if (b.status === 'destroyed') {
        // Shattered west abutment
        ctx.fillStyle = '#2b3648';
        ctx.beginPath();
        ctx.moveTo(-hw, -hh);
        ctx.lineTo(-hw + 22, -hh + 3);
        ctx.lineTo(-hw + 14, 0);
        ctx.lineTo(-hw + 26, hh - 4);
        ctx.lineTo(-hw, hh);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // Shattered east abutment
        ctx.fillStyle = '#2b3648';
        ctx.beginPath();
        ctx.moveTo(hw, -hh);
        ctx.lineTo(hw - 24, -hh + 4);
        ctx.lineTo(hw - 15, 3);
        ctx.lineTo(hw - 21, hh - 3);
        ctx.lineTo(hw, hh);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Floating rubble slabs in river
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-hw + 32, -hh + 6, 12, 8);
        ctx.fillRect(-6, hh - 16, 14, 9);
        ctx.fillRect(14, -10, 10, 7);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-hw + 20, -hh + 3);
        ctx.lineTo(-hw + 38, -hh + 9);
        ctx.moveTo(hw - 22, hh - 5);
        ctx.lineTo(hw - 40, hh - 11);
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(2, 6, 12, 0.58)';
        ctx.fillRect(-hw, -hh + 6, b.length, b.width + 2);

        ctx.fillStyle = '#28364c';
        ctx.fillRect(-hw, -hh, b.length, b.width);

        ctx.fillStyle = '#1c2737';
        ctx.fillRect(-hw, -hh + 4, b.length, b.width - 8);

        // Side steel girders
        ctx.fillStyle = '#64748b';
        ctx.fillRect(-hw, -hh, b.length, 3);
        ctx.fillRect(-hw, hh - 3, b.length, 3);

        // Bridge pylons
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(-hw - 3, -hh - 2, 7, 7);
        ctx.fillRect(-hw - 3, hh - 5, 7, 7);
        ctx.fillRect(hw - 4, -hh - 2, 7, 7);
        ctx.fillRect(hw - 4, hh - 5, 7, 7);

        ctx.strokeStyle = 'rgba(251, 191, 36, 0.38)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([8, 8]);
        ctx.beginPath();
        ctx.moveTo(-hw + 8, 0);
        ctx.lineTo(hw - 8, 0);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 7. Varied angled rectangular & L-shaped building footprints (high-contrast tactical read)
    for (const b of map.buildings) {
      // Grounded drop shadow
      ctx.save();
      ctx.translate(4, 4);
      tracePoly(ctx, b.polygon);
      ctx.fillStyle = 'rgba(2, 5, 11, 0.62)';
      ctx.fill();
      ctx.restore();

      if (b.kind === 'container') {
        const palettes = [
          { base: '#32506b', edge: '#5a82a6' },
          { base: '#5c3932', edge: '#8c5b50' },
          { base: '#2e504e', edge: '#52827f' },
          { base: '#574a30', edge: '#85724c' },
        ];
        const pal = palettes[Math.abs(Math.floor(b.shade * 10)) % palettes.length];
        tracePoly(ctx, b.polygon);
        ctx.fillStyle = pal.base;
        ctx.fill();
        ctx.strokeStyle = pal.edge;
        ctx.lineWidth = 1.1;
        ctx.stroke();

        // Shipping container corrugation ribs
        ctx.save();
        ctx.translate(b.cx, b.cy);
        ctx.rotate(b.angle);
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.34)';
        ctx.lineWidth = 1;
        const hw = b.w * 0.44;
        const hh = b.h * 0.42;
        if (b.w >= b.h) {
          for (let rx = -hw + 5; rx < hw - 2; rx += 6) {
            ctx.beginPath();
            ctx.moveTo(rx, -hh);
            ctx.lineTo(rx, hh);
            ctx.stroke();
          }
        } else {
          for (let ry = -hh + 5; ry < hh - 2; ry += 6) {
            ctx.beginPath();
            ctx.moveTo(-hw, ry);
            ctx.lineTo(hw, ry);
            ctx.stroke();
          }
        }
        ctx.restore();
        continue;
      }

      let base = '#2a3b52';
      let edge = '#526d8f';
      let roof = 'rgba(203, 213, 225, 0.08)';
      if (b.kind === 'commercial') {
        base = '#30445f';
        edge = '#5f7ea3';
        roof = 'rgba(186, 230, 253, 0.09)';
      } else if (b.kind === 'industrial') {
        base = '#263345';
        edge = '#4a5e78';
        roof = 'rgba(148, 163, 184, 0.06)';
      } else if (b.kind === 'civic') {
        base = '#2e4557';
        edge = '#587d96';
        roof = 'rgba(167, 243, 208, 0.08)';
      }

      tracePoly(ctx, b.polygon);
      ctx.fillStyle = base;
      ctx.fill();
      ctx.strokeStyle = edge;
      ctx.lineWidth = 1.15;
      ctx.stroke();

      // Subtle inner roof highlight on larger buildings
      if (b.w > 34 && b.h > 24 && b.polygon.length >= 4) {
        let cx = 0;
        let cy = 0;
        for (const p of b.polygon) {
          cx += p.x;
          cy += p.y;
        }
        cx /= b.polygon.length;
        cy /= b.polygon.length;
        const inset = 0.72;
        ctx.beginPath();
        for (let i = 0; i < b.polygon.length; i++) {
          const px = cx + (b.polygon[i].x - cx) * inset;
          const py = cy + (b.polygon[i].y - cy) * inset;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.strokeStyle = roof;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // 8. Border frame
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, map.width - 2, map.height - 2);
  }

  render(
    ctx: CanvasRenderingContext2D,
    viewportWidth: number,
    viewportHeight: number,
    engine: OutbreakEngine,
    ui: RenderInteractionState,
  ): void {
    if (engine.mapDirty) {
      this.bakeStaticMap(engine.map);
      engine.mapDirty = false;
    }

    ctx.save();
    ctx.fillStyle = '#090e16';
    ctx.fillRect(0, 0, viewportWidth, viewportHeight);

    const shakeX = engine.screenShake > 0 ? (Math.random() - 0.5) * engine.screenShake * 1.4 : 0;
    const shakeY = engine.screenShake > 0 ? (Math.random() - 0.5) * engine.screenShake * 1.4 : 0;

    ctx.translate(viewportWidth * 0.5 + shakeX, viewportHeight * 0.5 + shakeY);
    ctx.scale(ui.camera.zoom, ui.camera.zoom);
    ctx.translate(-ui.camera.x, -ui.camera.y);

    ctx.drawImage(this.mapCanvas, 0, 0);

    this.renderWaterFlow(ctx, engine.map, engine.visualTime);
    this.renderNavalUnits(ctx, engine);
    this.renderBridgeOverlays(ctx, engine, ui.activeTool);
    this.renderFireWall(ctx, engine);
    this.renderSpawnZones(ctx, engine);
    this.renderSecondaryVectors(ctx, engine);
    this.renderSafeZones(ctx, engine);
    this.renderSelectedRange(ctx, engine);
    this.renderAgents(ctx, engine);
    this.renderStructures(ctx, engine);
    this.renderOrdnanceWarnings(ctx, engine);
    this.renderTracersAndBlasts(ctx, engine);
    this.renderParticles(ctx, engine);
    this.renderMortarShells(ctx, engine);
    this.renderAirUnits(ctx, engine);
    this.renderCallouts(ctx, engine);
    this.renderToolPreview(ctx, engine, ui);

    ctx.restore();
  }

  private renderWaterFlow(ctx: CanvasRenderingContext2D, map: CityMapData, time: number): void {
    if (map.preset === 'archipelago' || map.preset === 'harbor' || map.preset === 'beach') {
      return;
    }
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([16, 38]);
    ctx.lineDashOffset = -time * 18;
    for (const wc of map.water) {
      if (wc.points.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(wc.points[0].x, wc.points[0].y);
      for (let i = 1; i < wc.points.length; i++) ctx.lineTo(wc.points[i].x, wc.points[i].y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private isUnderIntactBridge(x: number, y: number, map: CityMapData): boolean {
    for (const b of map.bridges) {
      if (b.status !== 'destroyed' && isPointInPolygon(x, y, b.polygon)) return true;
    }
    return false;
  }

  private renderNavalUnits(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    const t = engine.visualTime;

    // 1. Patrol Gunboat range circles & manual/selected waypoint lines
    for (const g of engine.gunboats) {
      if (g.state === 'OUTBOUND') continue;
      const selected = engine.selectedGunboatId === g.id;
      ctx.save();
      ctx.strokeStyle = selected ? 'rgba(34, 211, 238, 0.45)' : 'rgba(34, 211, 238, 0.19)';
      ctx.lineWidth = selected ? 1.8 : 1.2;
      ctx.setLineDash([7, 7]);
      ctx.beginPath();
      ctx.arc(g.x, g.y, g.range, 0, Math.PI * 2);
      ctx.stroke();

      if (g.manualWaypoint || selected) {
        ctx.strokeStyle = g.manualWaypoint ? 'rgba(103, 232, 249, 0.55)' : 'rgba(34, 211, 238, 0.35)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(g.x, g.y);
        ctx.lineTo(g.targetX, g.targetY);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(g.targetX, g.targetY, 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(g.targetX, g.targetY, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = g.manualWaypoint ? '#67e8f9' : '#22d3ee';
        ctx.fill();
      }
      ctx.restore();
    }

    // 2. Rescue Boats (white/cyan medical launch + red cross + bow wake)
    for (const b of engine.rescueBoats) {
      const underBridge = this.isUnderIntactBridge(b.x, b.y, engine.map);
      ctx.save();
      ctx.globalAlpha = underBridge ? 0.5 : 1;

      // Subtle water ripple ring when boarding at the dock
      if (b.state === 'BOARDING') {
        const ripple = (t * 1.1) % 1;
        ctx.strokeStyle = `rgba(103, 232, 249, ${(1 - ripple) * 0.5})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 14 + ripple * 22, 0, Math.PI * 2);
        ctx.stroke();

        const prog = Math.min(1, b.boardTimer / b.boardDuration);
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 20, -Math.PI * 0.5, -Math.PI * 0.5 + prog * Math.PI * 2);
        ctx.stroke();
      }

      ctx.translate(b.x, b.y);
      ctx.rotate(b.heading);

      // Soft V-wake foam behind moving rescue boat
      if (b.state !== 'BOARDING') {
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.36)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-10, -4);
        ctx.lineTo(-28, -11);
        ctx.moveTo(-10, 4);
        ctx.lineTo(-28, 11);
        ctx.stroke();
      }

      // Hull shadow
      ctx.fillStyle = 'rgba(2, 6, 12, 0.42)';
      ctx.beginPath();
      ctx.moveTo(15, 2);
      ctx.lineTo(-10, -6.5);
      ctx.lineTo(-13, 2);
      ctx.lineTo(-10, 10.5);
      ctx.closePath();
      ctx.fill();

      // White/cyan medical boat hull
      ctx.fillStyle = '#f1f5f9';
      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(4, -6.5);
      ctx.lineTo(-12, -6);
      ctx.lineTo(-13, 0);
      ctx.lineTo(-12, 6);
      ctx.lineTo(4, 6.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Cabin & tinted windshield
      ctx.fillStyle = '#0e7490';
      ctx.fillRect(1, -3.5, 5, 7);

      // Red medical cross
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(-7.5, -1.3, 6.5, 2.6);
      ctx.fillRect(-5.55, -3.25, 2.6, 6.5);

      // Flashing rescue strobe
      if (Math.sin(t * 10) > 0.25) {
        ctx.fillStyle = '#67e8f9';
        ctx.beginPath();
        ctx.arc(-11, 0, 2.1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 3. Patrol Gunboats (dark-tactical warship hull + rotating deck turret + remaining-time bar)
    for (const g of engine.gunboats) {
      const selected = engine.selectedGunboatId === g.id;
      const underBridge = this.isUnderIntactBridge(g.x, g.y, engine.map);
      ctx.save();
      ctx.globalAlpha = underBridge ? 0.5 : 1;

      ctx.translate(g.x, g.y);
      ctx.rotate(g.heading);

      // Bow V-wake
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.34)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-12, -5);
      ctx.lineTo(-32, -13);
      ctx.moveTo(-12, 5);
      ctx.lineTo(-32, 13);
      ctx.stroke();

      // Water shadow
      ctx.fillStyle = 'rgba(2, 6, 12, 0.5)';
      ctx.beginPath();
      ctx.moveTo(19, 2.5);
      ctx.lineTo(-14, -5.5);
      ctx.lineTo(-16, 2.5);
      ctx.lineTo(-14, 10.5);
      ctx.closePath();
      ctx.fill();

      // Dark-tactical armored hull
      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = selected ? '#e0f2fe' : '#38bdf8';
      ctx.lineWidth = selected ? 2.2 : 1.5;
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.lineTo(8, -7);
      ctx.lineTo(-15, -6.5);
      ctx.lineTo(-16, 0);
      ctx.lineTo(-15, 6.5);
      ctx.lineTo(8, 7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Deck superstructure & stripe
      ctx.fillStyle = '#334155';
      ctx.fillRect(-9, -4.2, 13, 8.4);
      ctx.fillStyle = '#22d3ee';
      ctx.fillRect(-13, -1.2, 3, 2.4);

      // Rotating twin-barrel bow turret
      ctx.save();
      ctx.translate(4, 0);
      ctx.rotate(g.turretAngle - g.heading);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(2, -2.5, 11, 1.8);
      ctx.fillRect(2, 0.7, 11, 1.8);
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#67e8f9';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (g.flashTimer > 0) {
        ctx.fillStyle = '#e0f2fe';
        ctx.beginPath();
        ctx.arc(14, 0, 4.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      ctx.restore();

      // Compact remaining-time bar above active Patrol Gunboat
      if (g.state === 'LOITER') {
        const rem = Math.max(0, 1 - g.life / g.maxLife);
        this.renderHealthBar(ctx, g.x, g.y - 18, 30, rem, '#22d3ee');
      }
    }
  }

  private renderBridgeOverlays(ctx: CanvasRenderingContext2D, engine: OutbreakEngine, activeTool: ToolId | null): void {
    const pulse = 0.5 + 0.5 * Math.sin(engine.visualTime * 8);
    for (const b of engine.map.bridges) {
      if (b.status === 'detonating') {
        ctx.save();
        tracePoly(ctx, b.polygon);
        ctx.fillStyle = `rgba(249, 115, 22, ${0.22 + pulse * 0.25})`;
        ctx.fill();
        ctx.strokeStyle = '#fb923c';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // Countdown ring
        const frac = Math.max(0, b.detonateTimer / 2.0);
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(b.cx, b.cy, 22, -Math.PI * 0.5, -Math.PI * 0.5 + frac * Math.PI * 2);
        ctx.stroke();
        ctx.font = '700 13px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fff';
        ctx.fillText(b.detonateTimer.toFixed(1), b.cx, b.cy + 4);
        ctx.restore();
      } else if (activeTool === 'demolish_bridge' && b.status === 'intact') {
        ctx.save();
        tracePoly(ctx, b.polygon);
        ctx.fillStyle = `rgba(249, 115, 22, ${0.14 + pulse * 0.1})`;
        ctx.fill();
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = '600 11px "DM Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fed7aa';
        ctx.fillText(b.name, b.cx, b.cy - b.width * 0.5 - 8);
        ctx.restore();
      }
    }
  }

  private renderFireWall(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    if (engine.firePatches.length === 0) return;
    const t = engine.visualTime;
    ctx.save();
    for (const fp of engine.firePatches) {
      const fade = Math.max(0, 1 - fp.life / fp.maxLife);
      const flicker = 0.85 + 0.18 * Math.sin(t * 18 + fp.x * 0.2 + fp.y * 0.15);
      const r = fp.radius * flicker * (0.45 + fade * 0.55);

      ctx.globalAlpha = fade * 0.45;
      ctx.fillStyle = '#ea580c';
      ctx.beginPath();
      ctx.arc(fp.x, fp.y, r * 1.15, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = fade * 0.72;
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(fp.x, fp.y, r * 0.78, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = fade * 0.85;
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(fp.x + Math.sin(t * 14 + fp.y) * 2.5, fp.y + Math.cos(t * 12 + fp.x) * 2.5, r * 0.36, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private renderSpawnZones(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    const isPrep = engine.phase === 'PREP';
    const pulse = 0.5 + 0.5 * Math.sin(engine.visualTime * 3.8);

    ctx.save();
    for (const sp of engine.map.spawnPoints) {
      const r = isPrep ? 54 + pulse * 8 : 32;
      ctx.fillStyle = isPrep ? `rgba(239, 68, 68, ${0.09 + pulse * 0.08})` : 'rgba(239, 68, 68, 0.05)';
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = isPrep ? `rgba(248, 113, 113, ${0.55 + pulse * 0.35})` : 'rgba(239, 68, 68, 0.25)';
      ctx.lineWidth = isPrep ? 2 : 1;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = isPrep ? '#fca5a5' : 'rgba(248, 113, 113, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sp.x - 8, sp.y - 8);
      ctx.lineTo(sp.x + 8, sp.y + 8);
      ctx.moveTo(sp.x + 8, sp.y - 8);
      ctx.lineTo(sp.x - 8, sp.y + 8);
      ctx.stroke();

      if (isPrep) {
        ctx.font = '600 12px "DM Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fecaca';
        ctx.fillText('Outbreak Risk', sp.x, sp.y - r - 10);
      }
    }
    ctx.restore();
  }

  private renderSecondaryVectors(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    const t = engine.visualTime;
    for (const v of engine.activeVectors) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 7);
      const isSleeper = v.kind === 'sleeper';
      const isRefugee = v.kind === 'refugee';
      const color = isRefugee ? '#34d399' : isSleeper ? '#fbbf24' : '#f43f5e';
      const r = 38 + pulse * 18;

      ctx.save();
      ctx.fillStyle = isRefugee
        ? `rgba(52, 211, 153, ${0.08 + pulse * 0.08})`
        : isSleeper
          ? `rgba(251, 191, 36, ${0.08 + pulse * 0.08})`
          : `rgba(244, 63, 94, ${0.1 + pulse * 0.1})`;
      ctx.beginPath();
      ctx.arc(v.x, v.y, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.arc(v.x, v.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Directional arrow for highway edge incursions
      if (!isSleeper) {
        const ang = Math.atan2(v.dirY, v.dirX);
        ctx.save();
        ctx.translate(v.x + v.dirX * 14, v.y + v.dirY * 14);
        ctx.rotate(ang);
        ctx.fillStyle = isRefugee ? '#6ee7b7' : '#fb7185';
        ctx.beginPath();
        ctx.moveTo(22, 0);
        ctx.lineTo(-4, -10);
        ctx.lineTo(2, 0);
        ctx.lineTo(-4, 10);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else {
        ctx.strokeStyle = '#fde68a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(v.x, v.y, 12, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Countdown label anchored inward so edge labels never clip offscreen
      const lx = Math.max(85, Math.min(engine.map.width - 85, v.x + v.dirX * 36));
      const ly = Math.max(58, Math.min(engine.map.height - 58, v.y - 26));
      ctx.font = '700 12px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#020617';
      const label = `${isRefugee ? 'REFUGEE' : isSleeper ? 'SLEEPER' : 'WAVE'} ${Math.ceil(v.countdown)}s`;
      ctx.fillText(label, lx + 1, ly + 1);
      ctx.fillStyle = color;
      ctx.fillText(label, lx, ly);
      ctx.restore();
    }
  }

  private renderSafeZones(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    for (const s of engine.structures) {
      if (s.kind !== 'safe_zone') continue;
      const attacked = s.underAttackTimer > 0;
      ctx.save();
      ctx.fillStyle = attacked ? 'rgba(239, 68, 68, 0.12)' : 'rgba(16, 185, 129, 0.11)';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = attacked ? '#f87171' : '#10b981';
      ctx.lineWidth = engine.selectedStructureId === s.id ? 2.8 : 2;
      ctx.setLineDash([10, 6]);
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = 'rgba(6, 78, 59, 0.85)';
      ctx.beginPath();
      ctx.arc(s.x, s.y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#6ee7b7';
      ctx.fillRect(s.x - 2, s.y - 6, 4, 12);
      ctx.fillRect(s.x - 6, s.y - 2, 12, 4);

      // Waterfront anchor/dock icon on perimeter facing nearest WATER docking point
      if (s.isWaterfront && s.dockX !== undefined && s.dockY !== undefined) {
        const dAng = Math.atan2(s.dockY - s.y, s.dockX - s.x);
        const ax = s.x + Math.cos(dAng) * (s.radius + 2);
        const ay = s.y + Math.sin(dAng) * (s.radius + 2);
        ctx.save();
        ctx.translate(ax, ay);
        ctx.fillStyle = 'rgba(8, 47, 73, 0.92)';
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Minimal crisp anchor glyph
        ctx.strokeStyle = '#67e8f9';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(0, -3, 1.8, 0, Math.PI * 2);
        ctx.moveTo(0, -1.2);
        ctx.lineTo(0, 4.2);
        ctx.moveTo(-3.2, 0.6);
        ctx.lineTo(3.2, 0.6);
        ctx.moveTo(-4, 2.2);
        ctx.quadraticCurveTo(0, 6.2, 4, 2.2);
        ctx.stroke();
        ctx.restore();
      }

      // Landing-zone / dock pulse ring if a Medevac Helicopter or Rescue Boat is inbound/boarding here
      const med = engine.medevacs.find((m) => m.safeZoneId === s.id && m.state !== 'OUTBOUND');
      const boat = engine.rescueBoats.find((b) => b.safeZoneId === s.id && b.state !== 'OUTBOUND');
      const activeEvac = med ?? boat;
      if (activeEvac) {
        const pulse = 0.5 + 0.5 * Math.sin(engine.visualTime * (activeEvac.state === 'BOARDING' ? 9 : 4.5));
        const lzR = activeEvac.state === 'BOARDING' ? 22 + pulse * 14 : 26 + pulse * 8;
        ctx.strokeStyle = `rgba(34, 211, 238, ${activeEvac.state === 'BOARDING' ? 0.65 : 0.42})`;
        ctx.lineWidth = activeEvac.state === 'BOARDING' ? 2.2 : 1.5;
        ctx.beginPath();
        ctx.arc(s.x, s.y, lzR, 0, Math.PI * 2);
        ctx.stroke();

        // Subtle expanding wash ring during boarding
        if (med && med.state === 'BOARDING') {
          const wash = (engine.visualTime * 1.4) % 1;
          ctx.strokeStyle = `rgba(226, 232, 240, ${(1 - wash) * 0.28})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(s.x, s.y, 14 + wash * 38, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (boat && boat.state === 'BOARDING') {
          const wash = (engine.visualTime * 1.2) % 1;
          ctx.strokeStyle = `rgba(103, 232, 249, ${(1 - wash) * 0.42})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(boat.dockX, boat.dockY, 12 + wash * 26, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Compact waiting / sheltered badge on Safe Zone
      const waiting = s.waitingCount ?? 0;
      if (waiting > 0) {
        const label = engine.mode === 'endless' ? `Waiting: ${waiting}` : `Sheltered: ${waiting}`;
        const ly = s.y + s.radius + 14;
        ctx.font = '600 11px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(2, 6, 12, 0.84)';
        const tw = ctx.measureText(label).width + 10;
        ctx.fillRect(s.x - tw * 0.5, ly - 10, tw, 14);
        ctx.fillStyle = activeEvac ? '#67e8f9' : '#6ee7b7';
        ctx.fillText(label, s.x, ly);
      }

      if (s.hp < s.maxHp) {
        this.renderHealthBar(ctx, s.x, s.y - s.radius - 8, 52, s.hp / s.maxHp, '#10b981');
      }
      ctx.restore();
    }
  }

  private renderSelectedRange(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    if (engine.selectedStructureId === null) return;
    const s = engine.structures.find((item) => item.id === engine.selectedStructureId);
    if (!s || s.range <= 0 || s.kind === 'safe_zone') return;

    ctx.save();
    ctx.fillStyle = 'rgba(245, 158, 11, 0.06)';
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.range, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.stroke();

    // Inner red dashed minimum-range dead zone for Mortars
    if (s.minRange > 0) {
      ctx.fillStyle = 'rgba(244, 63, 94, 0.1)';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.minRange, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(244, 63, 94, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
    }
    ctx.restore();
  }

  private renderAgents(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    const a = engine.agents;
    const { count, state, kind, variant, x, y, infectionTimer, sheltered, dropTimer, dropMaxTimer, isEliteSoldier } = a;

    // Civilians
    ctx.fillStyle = 'rgba(103, 232, 249, 0.25)';
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Civilian || infectionTimer[i] > 0) continue;
      ctx.moveTo(x[i] + 5.2, y[i]);
      ctx.arc(x[i], y[i], 5.2, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.fillStyle = '#e0f2fe';
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Civilian || infectionTimer[i] > 0 || sheltered[i] === 1) continue;
      ctx.moveTo(x[i] + 2.7, y[i]);
      ctx.arc(x[i], y[i], 2.7, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.fillStyle = '#6ee7b7';
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Civilian || infectionTimer[i] > 0 || sheltered[i] === 0) continue;
      ctx.moveTo(x[i] + 2.7, y[i]);
      ctx.arc(x[i], y[i], 2.7, 0, Math.PI * 2);
    }
    ctx.fill();

    // Subtle directional speed chevrons for civilians boosted by a Paratrooper rally aura
    const { rallied, vx, vy } = a;
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.68)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      if (
        state[i] !== AgentState.Alive ||
        kind[i] !== AgentKind.Civilian ||
        infectionTimer[i] > 0 ||
        sheltered[i] === 1 ||
        rallied[i] === 0
      ) {
        continue;
      }
      const sp = Math.hypot(vx[i], vy[i]);
      if (sp < 4) continue;
      const ux = vx[i] / sp;
      const uy = vy[i] / sp;
      const px = -uy;
      const py = ux;
      const tipX = x[i] + ux * 6.5;
      const tipY = y[i] + uy * 6.5;
      ctx.moveTo(x[i] + ux * 2.5 + px * 2.6, y[i] + uy * 2.5 + py * 2.6);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(x[i] + ux * 2.5 - px * 2.6, y[i] + uy * 2.5 - py * 2.6);
    }
    ctx.stroke();

    // Subtle evacuation extraction ring for sheltered civilians in Endless mode
    if (engine.mode === 'endless') {
      const { evacTimer } = a;
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 1.4;
      for (let i = 0; i < count; i++) {
        if (
          state[i] !== AgentState.Alive ||
          kind[i] !== AgentKind.Civilian ||
          infectionTimer[i] > 0 ||
          sheltered[i] === 0 ||
          evacTimer[i] < 0.2
        ) {
          continue;
        }
        const frac = Math.min(1, evacTimer[i] / ENDLESS_EVAC_TIME);
        ctx.beginPath();
        ctx.arc(x[i], y[i], 5.4, -Math.PI * 0.5, -Math.PI * 0.5 + frac * Math.PI * 2);
        ctx.stroke();
      }
    }

    // Incubating civilians
    const pulseR = 6.2 + Math.sin(engine.visualTime * 14) * 1.4;
    ctx.fillStyle = 'rgba(163, 230, 53, 0.35)';
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Civilian || infectionTimer[i] <= 0) continue;
      ctx.moveTo(x[i] + pulseR, y[i]);
      ctx.arc(x[i], y[i], pulseR, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.fillStyle = '#a3e635';
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Civilian || infectionTimer[i] <= 0) continue;
      ctx.moveTo(x[i] + 3.2, y[i]);
      ctx.arc(x[i], y[i], 3.2, 0, Math.PI * 2);
    }
    ctx.fill();

    // Zombies — Walkers (standard crimson)
    ctx.fillStyle = 'rgba(239, 68, 68, 0.28)';
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Zombie || variant[i] !== ZombieVariant.Walker) continue;
      ctx.moveTo(x[i] + 6, y[i]);
      ctx.arc(x[i], y[i], 6, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Zombie || variant[i] !== ZombieVariant.Walker) continue;
      ctx.moveTo(x[i] + 3.3, y[i]);
      ctx.arc(x[i], y[i], 3.3, 0, Math.PI * 2);
    }
    ctx.fill();

    // Zombies — Sprinters (fast neon orange/yellow)
    ctx.fillStyle = 'rgba(251, 146, 60, 0.36)';
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Zombie || variant[i] !== ZombieVariant.Sprinter) continue;
      ctx.moveTo(x[i] + 5.6, y[i]);
      ctx.arc(x[i], y[i], 5.6, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Zombie || variant[i] !== ZombieVariant.Sprinter) continue;
      ctx.moveTo(x[i] + 2.9, y[i]);
      ctx.arc(x[i], y[i], 2.9, 0, Math.PI * 2);
    }
    ctx.fill();

    // Zombies — Brutes (larger dark crimson dot with armored ring)
    ctx.fillStyle = 'rgba(153, 27, 27, 0.42)';
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Zombie || variant[i] !== ZombieVariant.Brute) continue;
      ctx.moveTo(x[i] + 9.2, y[i]);
      ctx.arc(x[i], y[i], 9.2, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.fillStyle = '#991b1b';
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Zombie || variant[i] !== ZombieVariant.Brute) continue;
      ctx.moveTo(x[i] + 5.6, y[i]);
      ctx.arc(x[i], y[i], 5.6, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.strokeStyle = '#fb7185';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Zombie || variant[i] !== ZombieVariant.Brute) continue;
      ctx.moveTo(x[i] + 6.8, y[i]);
      ctx.arc(x[i], y[i], 6.8, 0, Math.PI * 2);
    }
    ctx.stroke();

    // Paratrooper "Move Fast" rally aura centered on each cohesive squad anchor (tactical green, gold trim for Elite)
    if (engine.paratrooperSquads.length > 0) {
      ctx.save();
      for (const sq of engine.paratrooperSquads) {
        let hasLanded = false;
        for (const idx of sq.memberIndices) {
          if (state[idx] === AgentState.Alive && kind[idx] === AgentKind.Soldier && dropTimer[idx] <= 0) {
            hasLanded = true;
            break;
          }
        }
        if (!hasLanded) continue;
        if (sq.tier === 'elite') {
          ctx.lineWidth = 1.6;
          ctx.setLineDash([7, 6]);
          ctx.strokeStyle = 'rgba(16, 185, 129, 0.36)';
          ctx.beginPath();
          ctx.arc(sq.anchorX, sq.anchorY, sq.rallyRadius, 0, Math.PI * 2);
          ctx.stroke();

          ctx.lineWidth = 1.0;
          ctx.setLineDash([3, 12]);
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.34)';
          ctx.beginPath();
          ctx.arc(sq.anchorX, sq.anchorY, sq.rallyRadius + 2.5, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.lineWidth = 1.25;
          ctx.setLineDash([6, 7]);
          ctx.strokeStyle = sq.mode === 'DEFEND' ? 'rgba(34, 197, 94, 0.34)' : 'rgba(74, 222, 128, 0.28)';
          ctx.beginPath();
          ctx.arc(sq.anchorX, sq.anchorY, sq.rallyRadius, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Soldiers (Standard Paras: #22c55e fast-rope | Elite Paras: #10b981 + #fbbf24 gold trim parachute)
    for (let i = 0; i < count; i++) {
      if (state[i] !== AgentState.Alive || kind[i] !== AgentKind.Soldier) continue;
      const dtLeft = dropTimer[i];
      const isElite = isEliteSoldier[i] === 1;
      if (dtLeft > 0) {
        const maxT = Math.max(0.4, dropMaxTimer[i] || (isElite ? 1.72 : 1.45));
        const frac = Math.min(1, dtLeft / maxT);

        if (isElite) {
          // Drifting emerald + gold parachute canopy with shrinking ground shadow
          const alt = frac * 78;
          const sway = Math.sin(engine.visualTime * 4.2 + i * 1.7) * (frac * 5);
          const px = x[i] + sway;
          const py = y[i] - alt;

          // Ground shadow grows as trooper nears landing
          ctx.fillStyle = `rgba(0,0,0,${0.18 + (1 - frac) * 0.32})`;
          ctx.beginPath();
          ctx.ellipse(x[i], y[i], 3 + frac * 5, 2 + frac * 3, 0, 0, Math.PI * 2);
          ctx.fill();

          // Canopy lines
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(px - 8.5, py - 9);
          ctx.lineTo(px, py);
          ctx.moveTo(px + 8.5, py - 9);
          ctx.lineTo(px, py);
          ctx.moveTo(px, py - 10);
          ctx.lineTo(px, py);
          ctx.stroke();

          // Parachute canopy dome (emerald + gold trim arc)
          ctx.fillStyle = 'rgba(16, 185, 129, 0.92)';
          ctx.beginPath();
          ctx.arc(px, py - 9, 9.5, Math.PI, 0);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(px, py - 9, 9.5, Math.PI, 0);
          ctx.stroke();

          // Descending Elite trooper dot
          ctx.fillStyle = '#0f172a';
          ctx.beginPath();
          ctx.arc(px, py, 4.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#10b981';
          ctx.beginPath();
          ctx.arc(px, py, 3.2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Fast-rope descent from olive twin-rotor transport helicopter
          const alt = frac * 54;
          const ropeTop = y[i] - 58;

          // Ground shadow
          ctx.fillStyle = `rgba(0,0,0,${0.2 + (1 - frac) * 0.3})`;
          ctx.beginPath();
          ctx.arc(x[i], y[i], 2.5 + (1 - frac) * 2.2, 0, Math.PI * 2);
          ctx.fill();

          // Fast-rope line anchored straight up to hovering chopper
          ctx.strokeStyle = 'rgba(226, 232, 240, 0.65)';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(x[i], ropeTop);
          ctx.lineTo(x[i], y[i]);
          ctx.stroke();

          // Descending Standard trooper dot
          ctx.fillStyle = '#0f172a';
          ctx.beginPath();
          ctx.arc(x[i], y[i] - alt, 4.1, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#22c55e';
          ctx.beginPath();
          ctx.arc(x[i], y[i] - alt, 2.9, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (isElite) {
        // Landed Elite trooper: dark rim + gold trim ring + emerald body + gold chevron
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(x[i], y[i], 5.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(x[i], y[i], 4.6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#10b981';
        ctx.beginPath();
        ctx.arc(x[i], y[i], 3.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fde68a';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(x[i] - 2.1, y[i] + 0.8);
        ctx.lineTo(x[i], y[i] - 1.5);
        ctx.lineTo(x[i] + 2.1, y[i] + 0.8);
        ctx.stroke();
      } else {
        // Landed Standard trooper: tactical green
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(x[i], y[i], 5.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.arc(x[i], y[i], 3.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private renderStructures(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    for (const s of engine.structures) {
      if (s.kind === 'safe_zone') continue;
      const isSelected = engine.selectedStructureId === s.id;

      if (s.kind === 'gate') {
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(s.angle);
        const hw = s.length * 0.5;
        const hh = s.thickness * 0.5;

        ctx.fillStyle = 'rgba(2, 6, 12, 0.55)';
        ctx.fillRect(-hw + 2, -hh + 3, s.length, s.thickness);
        ctx.fillStyle = s.underAttackTimer > 0 ? '#7f1d1d' : '#1e3a5f';
        ctx.fillRect(-hw, -hh, s.length, s.thickness);
        ctx.strokeStyle = isSelected ? '#fde047' : '#38bdf8';
        ctx.lineWidth = isSelected ? 2.4 : 1.6;
        ctx.strokeRect(-hw, -hh, s.length, s.thickness);

        ctx.fillStyle = '#f59e0b';
        for (let bx = -hw + 6; bx < hw - 6; bx += 11) {
          ctx.fillRect(bx, -hh + 2, 4, s.thickness - 4);
        }
        ctx.restore();

        // Front-edge impact ripple & sparks strictly where front-row zombies push the gate
        if ((s.frontHitTimer ?? 0) > 0 && s.frontHitX !== undefined && s.frontHitY !== undefined) {
          const hitAlpha = Math.min(1, (s.frontHitTimer ?? 0) / 0.24);
          ctx.save();
          ctx.strokeStyle = `rgba(253, 224, 71, ${hitAlpha * 0.85})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(s.frontHitX, s.frontHitY, 4 + (1 - hitAlpha) * 10, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = `rgba(56, 189, 248, ${hitAlpha * 0.7})`;
          ctx.beginPath();
          ctx.arc(s.frontHitX, s.frontHitY, 2.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        if (s.hp < s.maxHp) {
          this.renderHealthBar(ctx, s.x, s.y - 22, 44, s.hp / s.maxHp, '#38bdf8');
        }
        continue;
      }

      ctx.save();
      ctx.translate(s.x, s.y);

      if (isSelected) {
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 17, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = 'rgba(2, 6, 12, 0.6)';
      ctx.beginPath();
      ctx.arc(2, 3, 12, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.arc(0, 0, 11.5, 0, Math.PI * 2);
      ctx.fill();

      if (s.kind === 'sniper') {
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.rotate(s.angle);
        ctx.fillStyle = '#fef3c7';
        ctx.fillRect(0, -1.6, 18, 3.2);
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(7, 0);
        ctx.lineTo(-4, -5.5);
        ctx.lineTo(-4, 5.5);
        ctx.closePath();
        ctx.fill();
      } else if (s.kind === 'turret') {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.rotate(s.angle);
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(2, -4, 12, 2.5);
        ctx.fillRect(2, 1.5, 12, 2.5);
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(-5, -5.5, 10, 11);
      } else if (s.kind === 'mortar') {
        ctx.strokeStyle = '#fb923c';
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.fillStyle = '#fb923c';
        ctx.beginPath();
        ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      if (s.underAttackTimer > 0) {
        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 14.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (s.flashTimer > 0) {
        ctx.fillStyle = s.kind === 'mortar' ? 'rgba(251, 146, 60, 0.9)' : 'rgba(254, 240, 138, 0.85)';
        ctx.beginPath();
        if (s.kind === 'mortar') {
          ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
        } else {
          ctx.arc(16, 0, 4.5, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      ctx.restore();

      // Compact health bar beneath damaged military units (Turret / Mortar / Sniper)
      if (s.hp < s.maxHp) {
        const barColor = s.kind === 'mortar' ? '#fb923c' : s.kind === 'turret' ? '#fbbf24' : '#f59e0b';
        this.renderHealthBar(ctx, s.x, s.y + 15, 28, s.hp / s.maxHp, barColor);
      }
    }
  }

  private renderOrdnanceWarnings(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    ctx.save();
    for (const sh of engine.shells) {
      const p = sh.t / sh.duration;
      if (sh.isHeavy) {
        ctx.fillStyle = `rgba(244, 63, 94, ${0.06 + p * 0.14})`;
        ctx.beginPath();
        ctx.arc(sh.tx, sh.ty, sh.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = `rgba(248, 113, 113, ${0.35 + p * 0.55})`;
        ctx.lineWidth = 2.2;
        ctx.setLineDash([7, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
        // Closing inner ring showing exact impact moment
        ctx.strokeStyle = `rgba(253, 224, 71, ${0.4 + p * 0.5})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(sh.tx, sh.ty, Math.max(4, sh.radius * (1 - p)), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.strokeStyle = `rgba(251, 146, 60, ${0.22 + p * 0.45})`;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.arc(sh.tx, sh.ty, sh.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    for (const b of engine.delayedBombs) {
      ctx.fillStyle = 'rgba(244, 63, 94, 0.14)';
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  private renderTracersAndBlasts(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    for (const tr of engine.tracers) {
      const alpha = 1 - tr.life / tr.maxLife;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = tr.color;
      ctx.lineWidth = tr.width;
      ctx.beginPath();
      ctx.moveTo(tr.x1, tr.y1);
      ctx.lineTo(tr.x2, tr.y2);
      ctx.stroke();
      ctx.restore();
    }

    for (const bl of engine.blasts) {
      const t = bl.life / bl.maxLife;
      const r = bl.radius * (bl.filled ? 0.25 + t * 0.78 : 0.2 + t * 0.85);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      if (bl.filled) {
        ctx.fillStyle = bl.color;
        ctx.beginPath();
        ctx.arc(bl.x, bl.y, r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.strokeStyle = bl.color;
        ctx.lineWidth = 2.6 * (1 - t * 0.6);
        ctx.beginPath();
        ctx.arc(bl.x, bl.y, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private renderParticles(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    for (const p of engine.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private renderMortarShells(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    for (const sh of engine.shells) {
      const t = sh.t / sh.duration;
      const gx = sh.sx + (sh.tx - sh.sx) * t;
      const gy = sh.sy + (sh.ty - sh.sy) * t;
      const arcH = sh.isHeavy ? Math.sin(t * Math.PI) * 52 * (1 - t * 0.35) : Math.sin(t * Math.PI) * 78;

      ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
      ctx.beginPath();
      ctx.arc(gx, gy, sh.isHeavy ? 5 : 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = sh.isHeavy ? '#fb923c' : '#fde68a';
      ctx.beginPath();
      ctx.arc(gx, gy - arcH, sh.isHeavy ? 6.2 : 4.2, 0, Math.PI * 2);
      ctx.fill();
      if (sh.isHeavy) {
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(gx, gy - arcH, 3.0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private renderAirUnits(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    // Ground-projected tactical overlays for active Attack Gunships & AC-130 (below aircraft bodies)
    for (const h of engine.helicopters) {
      if (h.state === 'OUTBOUND') continue;
      const selected = engine.selectedGunshipId === h.id;
      ctx.save();
      ctx.strokeStyle = selected ? 'rgba(234, 179, 8, 0.42)' : 'rgba(234, 179, 8, 0.16)';
      ctx.lineWidth = selected ? 1.6 : 1.1;
      ctx.setLineDash([7, 7]);
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.range, 0, Math.PI * 2);
      ctx.stroke();

      if (h.manualWaypoint || selected) {
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 6]);
        ctx.beginPath();
        ctx.moveTo(h.x, h.y);
        ctx.lineTo(h.targetX, h.targetY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = '#eab308';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(h.targetX, h.targetY, 10, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    for (const p of engine.ac130s) {
      if (p.state === 'OUTBOUND') continue;
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([12, 10]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 430, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // PASS 1: Offset dark ground shadows beneath ALL air units (top canvas layer)
    // Attack Gunships (+18, +22)
    for (const h of engine.helicopters) {
      ctx.save();
      ctx.translate(h.x + 18, h.y + 22);
      ctx.rotate(h.heading);
      ctx.fillStyle = 'rgba(2, 6, 12, 0.34)';
      ctx.beginPath();
      ctx.ellipse(0, 0, 17, 7.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(-26, -2.5, 16, 5);
      ctx.fillRect(-3, -15, 6, 30);
      ctx.restore();
    }

    // Medevac Rescue Helicopters (shrinks from +18,+22 down toward +7,+9 during landing descent)
    for (const m of engine.medevacs) {
      const altScale = 1 - m.descent * 0.58;
      ctx.save();
      ctx.translate(m.x + 18 * altScale, m.y + 22 * altScale);
      ctx.rotate(m.heading);
      ctx.fillStyle = `rgba(2, 6, 12, ${0.28 + m.descent * 0.12})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, 16, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(-25, -2.5, 15, 5);
      ctx.restore();
    }

    // Airstrike bombers & Napalm jets (+18, +22)
    for (const run of engine.airstrikes) {
      const bx = run.startX + (run.endX - run.startX) * run.progress;
      const by = run.startY + (run.endY - run.startY) * run.progress;
      this.drawJetShadow(ctx, bx, by, run.angle);
    }
    for (const run of engine.napalmRuns) {
      const bx = run.startX + (run.endX - run.startX) * run.progress;
      const by = run.startY + (run.endY - run.startY) * run.progress;
      this.drawJetShadow(ctx, bx, by, run.angle);
    }

    // AC-130 high-altitude wider soft ground shadow (+34, +42)
    for (const p of engine.ac130s) {
      ctx.save();
      ctx.translate(p.x + 34, p.y + 42);
      ctx.rotate(p.heading);
      ctx.fillStyle = 'rgba(2, 6, 12, 0.28)';
      ctx.beginPath();
      ctx.ellipse(2, 0, 32, 7.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(-4, -46, 13, 92);
      ctx.fillRect(-31, -18, 8, 36);
      ctx.restore();
    }

    // Transport aircraft shadows (Olive twin-rotor heli + C-130 Elite Cargo Plane)
    for (const t of engine.transports) {
      ctx.save();
      if (t.kind === 'transport_heli') {
        ctx.translate(t.x + 20, t.y + 24);
        ctx.rotate(t.heading);
        ctx.fillStyle = 'rgba(2, 6, 12, 0.34)';
        ctx.beginPath();
        ctx.ellipse(0, 0, 22, 8.2, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.translate(t.x + 34, t.y + 42);
        ctx.rotate(t.heading);
        ctx.fillStyle = 'rgba(2, 6, 12, 0.28)';
        ctx.beginPath();
        ctx.ellipse(2, 0, 34, 8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(-4, -48, 14, 96);
        ctx.fillRect(-32, -19, 8, 38);
      }
      ctx.restore();
    }

    // PASS 2: Crisp aircraft bodies on top of all shadows, buildings, trees, and projectiles
    // Medevac Rescue Helicopters (white/cyan medical livery + red cross)
    for (const m of engine.medevacs) {
      this.drawMedevacChopper(ctx, m, engine.visualTime);
    }

    // Attack Gunships (free-roaming hunter-killer helicopter)
    for (const h of engine.helicopters) {
      this.drawAttackGunship(ctx, h, engine.selectedGunshipId === h.id);
    }

    // Transport helicopters (Standard Paras fast-rope insertion)
    for (const t of engine.transports) {
      if (t.kind === 'transport_heli') {
        this.drawTransportHeli(ctx, t, engine.visualTime);
      }
    }

    // Airstrike bombers
    for (const run of engine.airstrikes) {
      const bx = run.startX + (run.endX - run.startX) * run.progress;
      const by = run.startY + (run.endY - run.startY) * run.progress;
      this.drawJetBody(ctx, bx, by, run.angle, '#334155', '#f8fafc', false);
    }

    // Napalm jets
    for (const run of engine.napalmRuns) {
      const bx = run.startX + (run.endX - run.startX) * run.progress;
      const by = run.startY + (run.endY - run.startY) * run.progress;
      this.drawJetBody(ctx, bx, by, run.angle, '#7c2d12', '#fdba74', true);
    }

    // AC-130 Gunship Plane (largest high-altitude aircraft silhouette)
    for (const p of engine.ac130s) {
      this.drawAc130(ctx, p, engine.visualTime);
    }

    // Elite Paratrooper C-130 Cargo Transport Plane
    for (const t of engine.transports) {
      if (t.kind === 'cargo_plane') {
        this.drawCargoPlane(ctx, t, engine.visualTime);
      }
    }
  }

  private drawAttackGunship(
    ctx: CanvasRenderingContext2D,
    h: OutbreakEngine['helicopters'][number],
    selected: boolean,
  ): void {
    ctx.save();
    // Loiter fuel arc around active chopper
    if (h.state !== 'OUTBOUND') {
      const rem = Math.max(0, 1 - h.life / h.maxLife);
      ctx.strokeStyle = selected ? '#fde047' : 'rgba(234, 179, 8, 0.72)';
      ctx.lineWidth = selected ? 2.6 : 2;
      ctx.beginPath();
      ctx.arc(h.x, h.y, 26, -Math.PI * 0.5, -Math.PI * 0.5 + rem * Math.PI * 2);
      ctx.stroke();
    }

    ctx.translate(h.x, h.y);
    ctx.rotate(h.heading);
    ctx.scale(1, Math.max(0.76, 1 - Math.abs(h.bank) * 0.45));

    // Stub weapon wings
    ctx.fillStyle = '#334155';
    ctx.fillRect(-4, -15, 7, 30);
    ctx.fillStyle = '#eab308';
    ctx.fillRect(-2, -16, 4, 3);
    ctx.fillRect(-2, 13, 4, 3);

    // Tail boom & vertical stabilizer
    ctx.fillStyle = '#334155';
    ctx.fillRect(-27, -2.2, 17, 4.4);
    ctx.fillStyle = '#475569';
    ctx.fillRect(-29, -6.5, 4, 13);

    // Armored attack fuselage
    ctx.fillStyle = '#475569';
    ctx.strokeStyle = selected ? '#fef08a' : '#eab308';
    ctx.lineWidth = selected ? 1.8 : 1.3;
    ctx.beginPath();
    ctx.ellipse(1, 0, 16, 6.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Tinted cockpit canopy
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.ellipse(8, 0, 6.5, 4.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Nose cannon muzzle flash
    if (h.flashTimer > 0) {
      ctx.fillStyle = 'rgba(254, 240, 138, 0.95)';
      ctx.beginPath();
      ctx.arc(18, 0, 5.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Spinning translucent rotor blur disc + 4 blades
    ctx.fillStyle = 'rgba(248, 250, 252, 0.08)';
    ctx.beginPath();
    ctx.arc(0, 0, 23, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(h.rotorAngle);
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-23, 0);
    ctx.lineTo(23, 0);
    ctx.moveTo(0, -23);
    ctx.lineTo(0, 23);
    ctx.stroke();
    ctx.restore();
  }

  private drawMedevacChopper(
    ctx: CanvasRenderingContext2D,
    m: OutbreakEngine['medevacs'][number],
    time: number,
  ): void {
    const scale = 1 - m.descent * 0.1;
    ctx.save();
    // Boarding progress ring around hovering Medevac
    if (m.state === 'BOARDING') {
      const prog = Math.min(1, m.boardTimer / m.boardDuration);
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(m.x, m.y, 26, -Math.PI * 0.5, -Math.PI * 0.5 + prog * Math.PI * 2);
      ctx.stroke();
    }

    ctx.translate(m.x, m.y);
    ctx.rotate(m.heading);
    ctx.scale(scale, scale * Math.max(0.8, 1 - Math.abs(m.bank) * 0.35));

    // Medical cyan tail boom
    ctx.fillStyle = '#0891b2';
    ctx.fillRect(-25, -2.5, 16, 5);
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(-27, -6.5, 3.5, 13);

    // Crisp white medical fuselage with cyan stripe
    ctx.fillStyle = '#f1f5f9';
    ctx.strokeStyle = '#06b6d4';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(1, 0, 15, 7.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Tinted medical cockpit windshield
    ctx.fillStyle = '#0e7490';
    ctx.beginPath();
    ctx.ellipse(9, 0, 5.2, 4.8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Red medical cross emblem on roof
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(-4, -1.6, 8, 3.2);
    ctx.fillRect(-1.6, -4, 3.2, 8);

    // Blinking white/cyan rescue strobe
    if (Math.sin(time * 12) > 0.2) {
      ctx.fillStyle = '#67e8f9';
      ctx.beginPath();
      ctx.arc(-25, 0, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Translucent spinning main rotor disc + blades
    ctx.fillStyle = 'rgba(207, 250, 254, 0.1)';
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(m.rotorAngle);
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.72)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-21, 0);
    ctx.lineTo(21, 0);
    ctx.moveTo(0, -21);
    ctx.lineTo(0, 21);
    ctx.stroke();
    ctx.restore();
  }

  private drawAc130(
    ctx: CanvasRenderingContext2D,
    p: OutbreakEngine['ac130s'][number],
    time: number,
  ): void {
    ctx.save();
    // Loiter timer ring subtly framing the gunship
    if (p.state !== 'OUTBOUND') {
      const rem = Math.max(0, 1 - p.life / p.maxLife);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 44, -Math.PI * 0.5, -Math.PI * 0.5 + rem * Math.PI * 2);
      ctx.stroke();
    }

    ctx.translate(p.x, p.y);
    ctx.rotate(p.heading);
    ctx.scale(1, Math.max(0.76, 1 - Math.abs(p.bank) * 0.35));

    // Faint twin wingtip contrails
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.14)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-2, -46);
    ctx.lineTo(-92, -46);
    ctx.moveTo(-2, 46);
    ctx.lineTo(-92, 46);
    ctx.stroke();

    // High-aspect straight main wings (iconic AC-130 silhouette)
    ctx.fillStyle = '#243244';
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(10, -47);
    ctx.lineTo(10, 47);
    ctx.lineTo(-4, 45);
    ctx.lineTo(-6, -45);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tail stabilizers
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(-24, -19);
    ctx.lineTo(-24, 19);
    ctx.lineTo(-33, 16);
    ctx.lineTo(-33, -16);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 4 turboprop engine nacelles + spinning blurred prop discs
    const engineYs = [-33, -18, 18, 33];
    for (const ey of engineYs) {
      ctx.fillStyle = '#334155';
      ctx.fillRect(4, ey - 2.6, 12, 5.2);
      const discPulse = 5.5 + Math.sin(p.propAngle + ey) * 1.1;
      ctx.fillStyle = 'rgba(226, 232, 240, 0.42)';
      ctx.fillRect(15.5, ey - discPulse, 2.2, discPulse * 2);
    }

    // Gunmetal fuselage body
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(2, 0, 34, 7.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Vertical tail fin stripe
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(-33, -1.6, 10, 3.2);

    // Cockpit glazing
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.ellipse(25, 0, 5.2, 4.1, 0, 0, Math.PI * 2);
    ctx.fill();

    // Navigation strobes (port red, starboard green)
    if (Math.sin(time * 10) > -0.2) {
      ctx.fillStyle = '#f43f5e';
      ctx.beginPath();
      ctx.arc(4, -46, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.arc(4, 46, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Port-side weapon muzzle flashes (25mm & 105mm)
    if (p.muzzleFlashTimer > 0) {
      ctx.fillStyle = 'rgba(125, 211, 252, 0.95)';
      ctx.beginPath();
      ctx.arc(2, 10, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (p.howitzerFlashTimer > 0) {
      ctx.fillStyle = 'rgba(251, 146, 60, 0.9)';
      ctx.beginPath();
      ctx.arc(-8, 12, 9.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(-8, 12, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawTransportHeli(
    ctx: CanvasRenderingContext2D,
    t: OutbreakEngine['transports'][number],
    time: number,
  ): void {
    ctx.save();
    // Subtle hover offset above the ground drop point so fast-ropes visually connect cleanly
    const liftY = t.state === 'DROPPING' ? -58 : -6;
    ctx.translate(t.x, t.y + liftY);
    ctx.rotate(t.heading);
    ctx.scale(1, Math.max(0.8, 1 - Math.abs(t.bank) * 0.4));

    // Olive-green tandem-rotor Chinook-style fuselage
    ctx.fillStyle = '#3f5232';
    ctx.strokeStyle = '#84a95e';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(-22, -7.2, 44, 14.4, 6);
    ctx.fill();
    ctx.stroke();

    // Side sponsons
    ctx.fillStyle = '#334229';
    ctx.fillRect(-13, -9.2, 24, 2.6);
    ctx.fillRect(-13, 6.6, 24, 2.6);

    // Tactical green dorsal stripe
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(-16, -1.5, 28, 3);

    // Cockpit glass
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.ellipse(16, 0, 5.2, 4.4, 0, 0, Math.PI * 2);
    ctx.fill();

    // Twin spinning rotors (forward & aft)
    const hubs = [12, -13];
    for (let k = 0; k < hubs.length; k++) {
      const hx = hubs[k];
      const spin = t.rotorAngle * (k === 0 ? 1 : -1);
      ctx.fillStyle = 'rgba(203, 213, 225, 0.14)';
      ctx.beginPath();
      ctx.arc(hx, 0, 15.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(hx, 0);
      ctx.rotate(spin);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.65)';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(-15.5, 0);
      ctx.lineTo(15.5, 0);
      ctx.moveTo(0, -15.5);
      ctx.lineTo(0, 15.5);
      ctx.stroke();
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.arc(0, 0, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Green fast-rope drop strobe
    if (t.state === 'DROPPING' && Math.sin(time * 14) > -0.2) {
      ctx.fillStyle = '#4ade80';
      ctx.beginPath();
      ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawCargoPlane(
    ctx: CanvasRenderingContext2D,
    t: OutbreakEngine['transports'][number],
    time: number,
  ): void {
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.rotate(t.heading);

    // Subtle wingtip contrails
    ctx.strokeStyle = 'rgba(167, 243, 208, 0.18)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-2, -48);
    ctx.lineTo(-96, -48);
    ctx.moveTo(-2, 48);
    ctx.lineTo(-96, 48);
    ctx.stroke();

    // High-aspect straight tactical wings
    ctx.fillStyle = '#1f2937';
    ctx.strokeStyle = '#6b7280';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(10, -49);
    ctx.lineTo(10, 49);
    ctx.lineTo(-5, 47);
    ctx.lineTo(-6, -47);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tail stabilizers
    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.moveTo(-25, -20);
    ctx.lineTo(-25, 20);
    ctx.lineTo(-34, 17);
    ctx.lineTo(-34, -17);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 4 turboprop engines + spinning blurred prop discs
    const engineYs = [-34, -18.5, 18.5, 34];
    for (const ey of engineYs) {
      ctx.fillStyle = '#374151';
      ctx.fillRect(4, ey - 2.6, 12.5, 5.2);
      const discPulse = 5.6 + Math.sin(t.rotorAngle + ey) * 1.1;
      ctx.fillStyle = 'rgba(226, 232, 240, 0.45)';
      ctx.fillRect(16, ey - discPulse, 2.2, discPulse * 2);
    }

    // Dark-tactical C-130 cargo fuselage
    ctx.fillStyle = '#18222f';
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(2, 0, 35, 8.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Gold/emerald dorsal insignia stripe
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(-20, -1.6, 14, 3.2);
    ctx.fillStyle = '#10b981';
    ctx.fillRect(-33, -1.6, 11, 3.2);

    // Cockpit glazing
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.ellipse(26, 0, 5.4, 4.3, 0, 0, Math.PI * 2);
    ctx.fill();

    // Open ramp green drop-light during paradrop release
    if (t.state === 'DROPPING') {
      ctx.fillStyle = 'rgba(52, 211, 153, 0.85)';
      ctx.beginPath();
      ctx.ellipse(-28, 0, 6.5, 4.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Navigation strobes
    if (Math.sin(time * 10) > -0.2) {
      ctx.fillStyle = '#f43f5e';
      ctx.beginPath();
      ctx.arc(4, -48, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.arc(4, 48, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawJetShadow(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number): void {
    ctx.save();
    ctx.translate(x + 18, y + 22);
    ctx.rotate(angle);
    ctx.fillStyle = 'rgba(2, 6, 12, 0.34)';
    ctx.beginPath();
    ctx.moveTo(24, 0);
    ctx.lineTo(-16, -24);
    ctx.lineTo(-8, 0);
    ctx.lineTo(-16, 24);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawJetBody(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    angle: number,
    bodyColor: string,
    strokeColor: string,
    afterburner: boolean,
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    ctx.strokeStyle = afterburner ? 'rgba(251, 146, 60, 0.5)' : 'rgba(241, 245, 249, 0.25)';
    ctx.lineWidth = afterburner ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(-10, -10);
    ctx.lineTo(-90, -10);
    ctx.moveTo(-10, 10);
    ctx.lineTo(-90, 10);
    ctx.stroke();

    ctx.fillStyle = bodyColor;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(24, 0);
    ctx.lineTo(-16, -24);
    ctx.lineTo(-8, 0);
    ctx.lineTo(-16, 24);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private renderCallouts(ctx: CanvasRenderingContext2D, engine: OutbreakEngine): void {
    ctx.save();
    ctx.textAlign = 'center';
    for (const c of engine.callouts) {
      const alpha = Math.max(0, 1 - Math.pow(c.life / c.maxLife, 1.4));
      ctx.globalAlpha = alpha;
      ctx.font = c.emphasis ? '700 14px "IBM Plex Mono", "DM Sans", sans-serif' : '600 12px "DM Sans", sans-serif';
      ctx.fillStyle = '#020617';
      ctx.fillText(c.text, c.x + 1, c.y + 1.5);
      if (c.emphasis) {
        ctx.fillText(c.text, c.x - 1, c.y + 0.5);
      }
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, c.x, c.y);
    }
    ctx.restore();
  }

  private renderToolPreview(
    ctx: CanvasRenderingContext2D,
    engine: OutbreakEngine,
    ui: RenderInteractionState,
  ): void {
    if (!ui.activeTool || !ui.hoverWorld) return;
    const def = TOOL_DEFS[ui.activeTool];
    const { x, y } = ui.hoverWorld;

    if ((ui.activeTool === 'airstrike' || ui.activeTool === 'napalm') && ui.dragStart) {
      const sx = ui.dragStart.x;
      const sy = ui.dragStart.y;
      const dx = x - sx;
      const dy = y - sy;
      const maxLen = ui.activeTool === 'napalm' ? 280 : 300;
      const len = Math.min(maxLen, Math.max(30, Math.hypot(dx, dy)));
      const ang = Math.atan2(dy, dx);
      const ex = sx + Math.cos(ang) * len;
      const ey = sy + Math.sin(ang) * len;
      const isNapalm = ui.activeTool === 'napalm';

      ctx.save();
      ctx.strokeStyle = isNapalm ? 'rgba(251, 146, 60, 0.34)' : 'rgba(244, 63, 94, 0.25)';
      ctx.lineWidth = def.radius * 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      ctx.strokeStyle = isNapalm ? '#fb923c' : '#fb7185';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = isNapalm ? '#fed7aa' : '#fda4af';
      ctx.font = '600 12px "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        isNapalm ? 'Release to ignite 12s fire line' : 'Release to deploy bomber run',
        (sx + ex) * 0.5,
        (sy + ey) * 0.5 - def.radius - 10,
      );
      ctx.restore();
      return;
    }

    const check = engine.canPlaceToolAt(ui.activeTool, x, y);
    const color = check.valid ? def.accent : '#f87171';

    ctx.save();
    if (ui.activeTool === 'gate') {
      ctx.translate(check.snapX, check.snapY);
      ctx.rotate(check.angle);
      ctx.fillStyle = check.valid ? 'rgba(56, 189, 248, 0.35)' : 'rgba(248, 113, 113, 0.35)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.fillRect(-check.length * 0.5, -6, check.length, 12);
      ctx.strokeRect(-check.length * 0.5, -6, check.length, 12);
      ctx.restore();
    } else if (ui.activeTool === 'demolish_bridge') {
      if (check.bridge) {
        const warn = Boolean(check.valid && check.isolatesSafeZone);
        tracePoly(ctx, check.bridge.polygon);
        ctx.fillStyle = warn
          ? 'rgba(245, 158, 11, 0.42)'
          : check.valid
            ? 'rgba(249, 115, 22, 0.4)'
            : 'rgba(248, 113, 113, 0.3)';
        ctx.fill();
        ctx.strokeStyle = warn ? '#f59e0b' : color;
        ctx.lineWidth = 2.8;
        ctx.stroke();
        if (warn) {
          ctx.font = '700 12px "DM Sans", sans-serif';
          ctx.textAlign = 'center';
          const wy = check.bridge.cy + check.bridge.width * 0.5 + 22;
          ctx.fillStyle = '#020617';
          ctx.fillText('Warning: Will isolate Safe Zone', check.bridge.cx + 1, wy + 1);
          ctx.fillStyle = '#fbbf24';
          ctx.fillText('Warning: Will isolate Safe Zone', check.bridge.cx, wy);
        }
      } else {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 16, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    } else {
      if (def.range > 0) {
        ctx.fillStyle = check.valid ? 'rgba(255, 255, 255, 0.06)' : 'rgba(239, 68, 68, 0.08)';
        ctx.beginPath();
        ctx.arc(x, y, def.range, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([6, 6]);
        ctx.stroke();

        // Inner red dashed minimum-range dead zone preview when placing Mortar
        if (ui.activeTool === 'mortar') {
          ctx.fillStyle = 'rgba(244, 63, 94, 0.12)';
          ctx.beginPath();
          ctx.arc(x, y, MORTAR_MIN_RANGE, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(244, 63, 94, 0.78)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([5, 5]);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.72;
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (!check.valid && check.reason) {
      ctx.save();
      ctx.font = '600 12px "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#020617';
      ctx.fillText(check.reason, x + 1, y - 20 + 1);
      ctx.fillStyle = '#fca5a5';
      ctx.fillText(check.reason, x, y - 20);
      ctx.restore();
    } else if (ui.activeTool === 'ac130') {
      ctx.save();
      ctx.font = '600 12px "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#020617';
      ctx.fillText('Click anywhere to call AC-130 (20s orbit)', x + 1, y - 20 + 1);
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText('Click anywhere to call AC-130 (20s orbit)', x, y - 20);
      ctx.restore();
    } else if (ui.activeTool === 'gunboat') {
      ctx.save();
      ctx.font = '600 12px "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#020617';
      const label = `Click reachable water to deploy Gunboat (${GUNBOAT_LOITER_SECONDS}s)`;
      ctx.fillText(label, x + 1, y - 20 + 1);
      ctx.fillStyle = '#67e8f9';
      ctx.fillText(label, x, y - 20);
      ctx.restore();
    } else if (ui.activeTool === 'paratroopers' || ui.activeTool === 'elite_paratroopers') {
      const isElite = ui.activeTool === 'elite_paratroopers';
      ctx.save();
      ctx.font = '600 12px "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#020617';
      const label = isElite
        ? 'C-130 paradrop: 8 Elite Paras (gold trim)'
        : 'Chopper fast-rope: 4 Standard Paras';
      ctx.fillText(label, x + 1, y - 20 + 1);
      ctx.fillStyle = isElite ? '#34d399' : '#4ade80';
      ctx.fillText(label, x, y - 20);
      ctx.restore();
    } else if (ui.activeTool === 'airstrike' || ui.activeTool === 'napalm') {
      ctx.save();
      ctx.font = '600 12px "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = ui.activeTool === 'napalm' ? '#fed7aa' : '#fecdd3';
      ctx.fillText(
        ui.activeTool === 'napalm' ? 'Click and drag fire line' : 'Click and drag strike line',
        x,
        y - 20,
      );
      ctx.restore();
    }
  }

  private renderHealthBar(
    ctx: CanvasRenderingContext2D,
    cx: number,
    y: number,
    w: number,
    ratio: number,
    color: string,
  ): void {
    const r = Math.max(0, Math.min(1, ratio));
    ctx.fillStyle = 'rgba(2, 6, 12, 0.85)';
    ctx.fillRect(cx - w * 0.5, y, w, 5);
    ctx.fillStyle = r < 0.35 ? '#ef4444' : color;
    ctx.fillRect(cx - w * 0.5 + 1, y + 1, (w - 2) * r, 3);
  }
}
