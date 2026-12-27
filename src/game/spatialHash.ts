/**
 * Zero-allocation 2D Spatial Hash Grid using flat Int32Array linked lists.
 *
 * Every rebuild takes O(N) time and zero heap allocations, enabling 600–2000+
 * active agents at 60 FPS for infection checks, crowd separation, pursuit,
 * and turret targeting.
 */
export class SpatialHashGrid {
  readonly cellSize: number;
  readonly invCellSize: number;
  readonly cols: number;
  readonly rows: number;
  private readonly head: Int32Array;
  private readonly next: Int32Array;

  constructor(worldWidth: number, worldHeight: number, cellSize: number, maxAgents: number) {
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
    this.cols = Math.ceil(worldWidth / cellSize);
    this.rows = Math.ceil(worldHeight / cellSize);
    this.head = new Int32Array(this.cols * this.rows);
    this.next = new Int32Array(maxAgents);
    this.clear();
  }

  clear(): void {
    this.head.fill(-1);
  }

  insert(agentIndex: number, x: number, y: number): void {
    let cx = Math.floor(x * this.invCellSize);
    let cy = Math.floor(y * this.invCellSize);
    if (cx < 0) cx = 0;
    else if (cx >= this.cols) cx = this.cols - 1;
    if (cy < 0) cy = 0;
    else if (cy >= this.rows) cy = this.rows - 1;

    const bucket = cy * this.cols + cx;
    this.next[agentIndex] = this.head[bucket];
    this.head[bucket] = agentIndex;
  }

  /**
   * Visits every agent whose grid cell overlaps the bounding box of (x, y, radius).
   * Return `false` from callback to stop early.
   */
  query(x: number, y: number, radius: number, visitor: (agentIndex: number) => boolean | void): void {
    let minCx = Math.floor((x - radius) * this.invCellSize);
    let maxCx = Math.floor((x + radius) * this.invCellSize);
    let minCy = Math.floor((y - radius) * this.invCellSize);
    let maxCy = Math.floor((y + radius) * this.invCellSize);

    if (minCx < 0) minCx = 0;
    if (minCy < 0) minCy = 0;
    if (maxCx >= this.cols) maxCx = this.cols - 1;
    if (maxCy >= this.rows) maxCy = this.rows - 1;

    for (let cy = minCy; cy <= maxCy; cy++) {
      const rowOffset = cy * this.cols;
      for (let cx = minCx; cx <= maxCx; cx++) {
        let idx = this.head[rowOffset + cx];
        while (idx !== -1) {
          if (visitor(idx) === false) return;
          idx = this.next[idx];
        }
      }
    }
  }
}
