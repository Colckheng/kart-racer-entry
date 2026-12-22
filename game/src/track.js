// The circuit: a closed Catmull-Rom spline through fifteen control points, painted once into an
// offscreen canvas (grass, sand runoff, asphalt, curbs, start line, grid slots, lake, trees, tyre
// stacks, grandstand and boost pads) and queried at run time for laps, AI racing lines and walls.

import { TAU, clamp, lerp, makeRng, withAlpha, roundRect, shade } from './util.js';

export const WORLD_W = 3120;
export const WORLD_H = 2600;
export const TRACK_WIDTH = 208;
export const HALF_WIDTH = TRACK_WIDTH / 2;
// Asphalt + painted curb + sand runoff before the hedge wall stops a kart.
export const GRAVEL_EDGE = HALF_WIDTH + 86;
export const TOTAL_LAPS = 3;

// Fifteen points on a wobbly ring: a long right-hand sweep, a hairpin at the bottom, an S-curve on
// the left and a fast top section. Closed, so the last point flows back into the first.
const CONTROL_POINTS = [
  [2600, 1320],
  [2532, 1757],
  [2206, 2048],
  [1823, 2162],
  [1455, 2220],
  [1045, 2195],
  [660, 1967],
  [547, 1533],
  [616, 1121],
  [737, 729],
  [1008, 380],
  [1446, 326],
  [1825, 474],
  [2182, 618],
  [2468, 911],
];

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  const f = (a, b, c, d) =>
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  return [f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])];
}

// Projection of a point onto a segment: the parameter t (clamped) and the squared distance.
function projectSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = clamp(t, 0, 1);
  const x = ax + dx * t;
  const y = ay + dy * t;
  return { t, x, y, d2: (px - x) * (px - x) + (py - y) * (py - y) };
}

export class RaceTrack {
  constructor(seed = 11) {
    this.worldW = WORLD_W;
    this.worldH = WORLD_H;
    this.width = TRACK_WIDTH;
    this.halfWidth = TRACK_WIDTH / 2;
    // The hedge just past the sand runoff is the wall karts bounce off.
    this.barrier = this.halfWidth + 96;
    this.rng = makeRng(seed * 7919 + 13);
    this.controlPoints = CONTROL_POINTS;
    this.samples = [];
    this.length = 0;
    this.buildSpline();

    this.boostPads = [
      { s: this.length * 0.165, lateral: -34, w: 132, h: 64 },
      { s: this.length * 0.52, lateral: 44, w: 132, h: 64 },
      { s: this.length * 0.775, lateral: -20, w: 132, h: 64 },
    ];
    this.itemBoxSpots = [0.075, 0.21, 0.34, 0.455, 0.585, 0.71, 0.84, 0.945].map((f, i) => ({
      s: this.length * f,
      lateral: i % 2 === 0 ? -58 : 58,
    }));
    this.gridSlots = [];
    this.buildGridSlots();
    this.centroid = this.computeCentroid();
    this.lake = { x: this.centroid.x, y: this.centroid.y, rx: 322, ry: 248 };
    this.minimapPoints = this.buildMinimap();
    this.bounds = this.computeBounds();
    this.finalizeSlots();
    this.background = null;
    this.layer = null;
  }

  /** Turns every spline-space marker (grid, boost pads, item boxes) into world coordinates once. */
  finalizeSlots() {
    for (const pad of this.boostPads) {
      const f = this.pointAt(pad.s, pad.lateral);
      pad.x = f.x;
      pad.y = f.y;
      pad.angle = f.angle;
      pad.halfL = pad.w / 2;
      pad.halfW = pad.h / 2;
    }
    for (const spot of this.itemBoxSpots) {
      const f = this.pointAt(spot.s, spot.lateral);
      spot.x = f.x;
      spot.y = f.y;
      spot.angle = f.angle;
    }
    this.itemBoxSlots = this.itemBoxSpots;
    for (const slot of this.gridSlots) {
      const f = this.pointAt(slot.s, slot.lateral);
      slot.x = f.x;
      slot.y = f.y;
      slot.angle = f.angle;
    }
  }

  computeBounds() {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of this.samples) {
      if (p.x < x0) x0 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.x > x1) x1 = p.x;
      if (p.y > y1) y1 = p.y;
    }
    const m = this.halfWidth + 34;
    return { x0: x0 - m, y0: y0 - m, x1: x1 + m, y1: y1 + m };
  }

  // ---------------------------------------------------------------- geometry

  buildSpline() {
    const cp = this.controlPoints;
    const n = cp.length;
    const steps = 22;
    const pts = [];
    for (let i = 0; i < n; i++) {
      const p0 = cp[(i + n - 1) % n];
      const p1 = cp[i];
      const p2 = cp[(i + 1) % n];
      const p3 = cp[(i + 2) % n];
      for (let j = 0; j < steps; j++) pts.push(catmull(p0, p1, p2, p3, j / steps));
    }
    let dist = 0;
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) dist += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      this.samples.push({ x: pts[i][0], y: pts[i][1], s: dist, nx: 0, ny: 0, angle: 0 });
    }
    const close = Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
    this.length = dist + close;
    const count = this.samples.length;
    for (let i = 0; i < count; i++) {
      const a = this.samples[(i - 1 + count) % count];
      const b = this.samples[(i + 1) % count];
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      this.samples[i].angle = angle;
      this.samples[i].nx = -Math.sin(angle);
      this.samples[i].ny = Math.cos(angle);
    }
  }

  computeCentroid() {
    let x = 0;
    let y = 0;
    for (const p of this.samples) {
      x += p.x;
      y += p.y;
    }
    return { x: x / this.samples.length, y: y / this.samples.length };
  }

  buildMinimap() {
    const out = [];
    const step = Math.max(1, Math.floor(this.samples.length / 56));
    for (let i = 0; i < this.samples.length; i += step) out.push(this.samples[i]);
    return out;
  }

  /** Position, heading and right-hand normal at a distance along the lap. */
  frameAtS(s) {
    const total = this.length;
    let u = ((s % total) + total) % total;
    const samples = this.samples;
    let lo = 0;
    let hi = samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (samples[mid].s <= u) lo = mid;
      else hi = mid - 1;
    }
    const a = samples[lo];
    const b = samples[(lo + 1) % samples.length];
    const segLen = lo + 1 < samples.length ? b.s - a.s : total - a.s;
    const t = segLen > 0 ? clamp((u - a.s) / segLen, 0, 1) : 0;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const tx = Math.cos(angle);
    const ty = Math.sin(angle);
    return {
      x: lerp(a.x, b.x, t),
      y: lerp(a.y, b.y, t),
      angle,
      tx,
      ty,
      nx: -ty,
      ny: tx,
    };
  }

  /** A point offset sideways from the racing line: positive lateral is to the driver's right. */
  pointAt(s, lateral = 0) {
    const f = this.frameAtS(s);
    return {
      x: f.x + f.nx * lateral,
      y: f.y + f.ny * lateral,
      angle: f.angle,
      tx: f.tx,
      ty: f.ty,
      nx: f.nx,
      ny: f.ny,
    };
  }

  /**
   * Closest point on the centre line. Returns the sample `index` (feed it back as `hint` for a
   * cheap local search), the arc distance `arc` along the lap, the signed `lateral` offset and
   * the tangent (tx, ty) / right-hand normal (nx, ny) there. Falls back to a full scan whenever
   * the hint is missing or the kart has strayed far from where it was last frame.
   */
  nearest(x, y, hint = -1) {
    const samples = this.samples;
    const count = samples.length;
    let best = 0;
    let bestD2 = Infinity;
    const hasHint = Number.isInteger(hint) && hint >= 0 && hint < count;
    if (hasHint) {
      const windowR = 26;
      for (let k = -windowR; k <= windowR; k++) {
        const i = (hint + k + count) % count;
        const dx = x - samples[i].x;
        const dy = y - samples[i].y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = i;
        }
      }
    }
    if (!hasHint || bestD2 > 210 * 210) {
      bestD2 = Infinity;
      for (let i = 0; i < count; i++) {
        const dx = x - samples[i].x;
        const dy = y - samples[i].y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = i;
        }
      }
    }
    let bestS = samples[best].s;
    let bestX = samples[best].x;
    let bestY = samples[best].y;
    let bestDist2 = bestD2;
    for (const dir of [-1, 1]) {
      const ia = best;
      const ib = (best + dir + count) % count;
      const a = samples[ia];
      const b = samples[ib];
      const proj = projectSegment(x, y, a.x, a.y, b.x, b.y);
      if (proj.d2 < bestDist2) {
        bestDist2 = proj.d2;
        bestX = proj.x;
        bestY = proj.y;
        if (dir === -1) {
          // Wrap-safe: the segment that ends on sample 0 starts near s = length, so add it back.
          const segLen = (a.s - b.s + this.length) % this.length;
          bestS = a.s - segLen * proj.t;
        } else {
          const segLen = (b.s - a.s + this.length) % this.length;
          bestS = a.s + segLen * proj.t;
        }
      }
    }
    const total = this.length;
    bestS = ((bestS % total) + total) % total;
    const f = this.frameAtS(bestS);
    const lateral = (x - bestX) * f.nx + (y - bestY) * f.ny;
    return {
      index: best,
      arc: bestS,
      s: bestS,
      dist: Math.sqrt(bestDist2),
      lateral,
      angle: f.angle,
      tx: f.tx,
      ty: f.ty,
      nx: f.nx,
      ny: f.ny,
    };
  }

  /** What the kart is driving on: road, the painted curb, the sand runoff or the grass. */
  surfaceAt(x, y) {
    const near = this.nearest(x, y);
    const d = Math.abs(near.lateral);
    if (d < this.halfWidth - 4) return 'road';
    if (d < this.halfWidth + 12) return 'curb';
    if (d < this.barrier - 8) return 'sand';
    return 'grass';
  }

  // ---------------------------------------------------------------- grid

  buildGridSlots() {
    const order = [0, 1, 2, 3, 4, 5, 6, 7];
    for (let i = 0; i < 8; i++) {
      const row = Math.floor(i / 2);
      const side = i % 2 === 0 ? -1 : 1;
      const s = this.length - 96 - row * 56;
      this.gridSlots.push({ s, lateral: side * 46, index: order[i] });
    }
  }

  gridFrame(index) {
    const slot = this.gridSlots[index] ?? this.gridSlots[7];
    return this.pointAt(slot.s, slot.lateral);
  }

  // ---------------------------------------------------------------- painting

  /** Builds the static world once: the returned canvas is blitted behind every frame. */
  buildBackground() {
    const canvas = document.createElement('canvas');
    canvas.width = this.worldW;
    canvas.height = this.worldH;
    const g = canvas.getContext('2d');
    g.lineJoin = 'round';
    g.lineCap = 'round';
    this.paintGrass(g);
    this.paintSand(g);
    this.paintAsphalt(g);
    this.paintStartLine(g);
    this.paintGridSlots(g);
    this.paintCurbs(g);
    this.paintLake(g);
    this.paintHedges(g);
    this.paintScenery(g);
    this.paintGrandstand(g);
    this.paintBanners(g);
    this.paintBoostPads(g);
    this.paintStaticSkids(g);
    this.background = canvas;
    this.layer = canvas;
    return canvas;
  }

  paintGrass(g) {
    const rng = this.rng;
    const grad = g.createLinearGradient(0, 0, 0, this.worldH);
    grad.addColorStop(0, '#2f7d3f');
    grad.addColorStop(0.5, '#358943');
    grad.addColorStop(1, '#2a7138');
    g.fillStyle = grad;
    g.fillRect(0, 0, this.worldW, this.worldH);
    // Soft mottling so the field is not one flat green.
    for (let i = 0; i < 900; i++) {
      const x = rng() * this.worldW;
      const y = rng() * this.worldH;
      const r = 20 + rng() * 90;
      g.fillStyle = rng() > 0.5 ? 'rgba(255,255,190,0.028)' : 'rgba(0,40,10,0.035)';
      g.beginPath();
      g.ellipse(x, y, r, r * (0.5 + rng() * 0.5), rng() * TAU, 0, TAU);
      g.fill();
    }
    // Mowing stripes on the broad outer field.
    g.save();
    g.globalAlpha = 0.05;
    g.fillStyle = '#d8ffcf';
    for (let x = -this.worldH; x < this.worldW; x += 180) {
      g.save();
      g.translate(x, 0);
      g.rotate(-0.32);
      g.fillRect(0, -400, 90, this.worldH + 800);
      g.restore();
    }
    g.restore();
  }

  strokeOffsetPath(g, offset) {
    const samples = this.samples;
    g.beginPath();
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i];
      const x = p.x + p.nx * offset;
      const y = p.y + p.ny * offset;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
  }

  paintSand(g) {
    g.save();
    g.strokeStyle = '#d9c287';
    g.lineWidth = this.width + 168;
    this.strokeOffsetPath(g, 0);
    g.stroke();
    g.strokeStyle = 'rgba(120,96,48,0.18)';
    g.lineWidth = this.width + 168;
    g.setLineDash([6, 26]);
    this.strokeOffsetPath(g, 0);
    g.stroke();
    g.setLineDash([]);
    g.restore();
  }

  paintAsphalt(g) {
    const rng = makeRng(4242);
    g.save();
    g.strokeStyle = '#3c4149';
    g.lineWidth = this.width;
    this.strokeOffsetPath(g, 0);
    g.stroke();
    // Wide soft sheen down the middle of the road.
    g.strokeStyle = 'rgba(255,255,255,0.045)';
    g.lineWidth = this.width * 0.5;
    this.strokeOffsetPath(g, 0);
    g.stroke();
    // Grain: many tiny translucent flecks clipped to the road surface.
    g.save();
    this.strokeOffsetPath(g, 0);
    g.lineWidth = this.width;
    g.strokeStyle = '#000';
    g.clip();
    for (let i = 0; i < 5200; i++) {
      const p = this.samples[Math.floor(rng() * this.samples.length)];
      const lat = (rng() * 2 - 1) * this.halfWidth;
      const x = p.x + p.nx * lat + (rng() - 0.5) * 6;
      const y = p.y + p.ny * lat + (rng() - 0.5) * 6;
      g.fillStyle = rng() > 0.45 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.13)';
      g.fillRect(x, y, 1 + rng() * 2, 1 + rng() * 2);
    }
    g.restore();
    // Inner and outer white edge lines.
    g.strokeStyle = 'rgba(236,240,244,0.82)';
    g.lineWidth = 4;
    for (const off of [-this.halfWidth + 6, this.halfWidth - 6]) {
      this.strokeOffsetPath(g, off);
      g.stroke();
    }
    g.restore();
  }

  paintCurbs(g) {
    const samples = this.samples;
    const step = 2;
    for (const off of [-this.halfWidth - 8, this.halfWidth + 8]) {
      for (let i = 0; i < samples.length; i += step) {
        const p = samples[i];
        const q = samples[(i + step) % samples.length];
        const block = Math.floor(i / step);
        g.strokeStyle = block % 2 === 0 ? '#e2493f' : '#f3f1ea';
        g.lineWidth = 15;
        g.beginPath();
        g.moveTo(p.x + p.nx * off, p.y + p.ny * off);
        g.lineTo(q.x + q.nx * off, q.y + q.ny * off);
        g.stroke();
      }
    }
  }

  /** The checkered band and the painted slots behind it. */
  paintStartLine(g) {
    const f = this.frameAtS(0);
    g.save();
    g.translate(f.x, f.y);
    g.rotate(f.angle);
    const cols = 16;
    const cell = this.width / cols;
    for (let row = 0; row < 2; row++) {
      for (let c = 0; c < cols; c++) {
        g.fillStyle = (row + c) % 2 === 0 ? '#f6f5f0' : '#22252a';
        g.fillRect(-22 + row * 22, -this.halfWidth + c * cell, 22, cell);
      }
    }
    g.restore();
  }

  paintGridSlots(g) {
    for (let i = 0; i < this.gridSlots.length; i++) {
      const slot = this.gridSlots[i];
      const f = this.pointAt(slot.s, slot.lateral);
      g.save();
      g.translate(f.x, f.y);
      g.rotate(f.angle);
      g.strokeStyle = 'rgba(248,248,242,0.62)';
      g.lineWidth = 3;
      g.setLineDash([9, 7]);
      roundRect(g, -24, -23, 48, 46, 7);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = 'rgba(248,248,242,0.5)';
      g.font = 'bold 17px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(i + 1), 0, 1);
      g.restore();
    }
  }

  paintLake(g) {
    const { x, y, rx, ry } = this.lake;
    g.save();
    g.fillStyle = '#d9c287';
    g.beginPath();
    g.ellipse(x, y, rx + 26, ry + 26, 0, 0, TAU);
    g.fill();
    const water = g.createRadialGradient(x - rx * 0.3, y - ry * 0.4, 20, x, y, rx);
    water.addColorStop(0, '#3f9fd6');
    water.addColorStop(0.55, '#2b7fb8');
    water.addColorStop(1, '#1c5f96');
    g.fillStyle = water;
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, TAU);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.28)';
    g.lineWidth = 3;
    for (let i = 0; i < 5; i++) {
      g.beginPath();
      g.ellipse(x - 40 + i * 26, y - 60 + i * 30, rx * (0.62 - i * 0.1), ry * (0.5 - i * 0.08), 0.2, 0.6, 2.7);
      g.stroke();
    }
    // Lily pads.
    for (let i = 0; i < 9; i++) {
      const a = this.rng() * TAU;
      const rr = 0.35 + this.rng() * 0.5;
      const px = x + Math.cos(a) * rx * rr;
      const py = y + Math.sin(a) * ry * rr;
      g.fillStyle = i % 3 === 0 ? '#4f9e3f' : '#3f8a34';
      g.beginPath();
      g.ellipse(px, py, 13 + this.rng() * 8, 10 + this.rng() * 5, a, 0, TAU);
      g.fill();
    }
    g.restore();
  }

  paintHedges(g) {
    g.save();
    for (const off of [-this.barrier, this.barrier]) {
      g.strokeStyle = '#1d5c31';
      g.lineWidth = 20;
      this.strokeOffsetPath(g, off);
      g.stroke();
      g.strokeStyle = '#2d7c41';
      g.lineWidth = 10;
      g.setLineDash([16, 10]);
      this.strokeOffsetPath(g, off);
      g.stroke();
      g.setLineDash([]);
    }
    g.restore();
  }

  paintScenery(g) {
    const rng = this.rng;
    const trees = [];
    let guard = 0;
    while (trees.length < 86 && guard < 4000) {
      guard++;
      const x = 70 + rng() * (this.worldW - 140);
      const y = 70 + rng() * (this.worldH - 140);
      const near = this.nearest(x, y);
      if (near.dist < this.barrier + 62) continue;
      if (Math.hypot(x - this.lake.x, y - this.lake.y) < this.lake.rx + 90) continue;
      if (trees.some((t) => Math.hypot(t.x - x, t.y - y) < 74)) continue;
      trees.push({ x, y, r: 30 + rng() * 22, tint: rng() });
    }
    for (const t of trees) this.drawTree(g, t.x, t.y, t.r, t.tint);

    // Tyre stacks at the outside of the sharper corners.
    const stacks = [0.1, 0.235, 0.39, 0.49, 0.615, 0.73, 0.865, 0.955];
    for (let i = 0; i < stacks.length; i++) {
      const f = this.pointAt(this.length * stacks[i], (i % 2 === 0 ? -1 : 1) * (this.barrier - 34));
      for (let k = 0; k < 3; k++) this.drawTyreStack(g, f.x + (k - 1) * 34, f.y + (k % 2) * 8);
    }
  }

  drawTree(g, x, y, r, tint) {
    g.save();
    g.fillStyle = 'rgba(0,0,0,0.24)';
    g.beginPath();
    g.ellipse(x + r * 0.3, y + r * 0.42, r * 0.95, r * 0.52, 0.3, 0, TAU);
    g.fill();
    g.fillStyle = '#6b4a2c';
    g.fillRect(x - 4, y + r * 0.1, 8, r * 0.6);
    const dark = tint > 0.5 ? '#1f6b32' : '#245f2d';
    const mid = tint > 0.5 ? '#2c8a3f' : '#2f8040';
    const light = tint > 0.5 ? '#49a955' : '#4a9e51';
    g.fillStyle = dark;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fill();
    g.fillStyle = mid;
    g.beginPath();
    g.arc(x - r * 0.18, y - r * 0.22, r * 0.72, 0, TAU);
    g.fill();
    g.fillStyle = light;
    g.beginPath();
    g.arc(x - r * 0.34, y - r * 0.36, r * 0.38, 0, TAU);
    g.fill();
    g.restore();
  }

  drawTyreStack(g, x, y) {
    g.save();
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.beginPath();
    g.ellipse(x + 5, y + 8, 22, 12, 0, 0, TAU);
    g.fill();
    for (let i = 0; i < 4; i++) {
      const cy = y - i * 9;
      g.fillStyle = i % 2 === 0 ? '#23262b' : '#2f333a';
      g.beginPath();
      g.ellipse(x, cy, 20, 10, 0, 0, TAU);
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.16)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.ellipse(x, cy - 1, 14, 6.5, 0, 0, TAU);
      g.stroke();
      if (i === 1) {
        g.fillStyle = '#e2493f';
        g.fillRect(x - 20, cy - 2, 40, 4);
      }
    }
    g.restore();
  }

  paintGrandstand(g) {
    const f = this.pointAt(this.length - 150, -(this.barrier + 96));
    g.save();
    g.translate(f.x, f.y);
    g.rotate(f.angle);
    g.fillStyle = 'rgba(0,0,0,0.3)';
    roundRect(g, -150, -46, 320, 128, 12);
    g.fill();
    g.fillStyle = '#cfd6de';
    roundRect(g, -150, -58, 300, 112, 10);
    g.fill();
    // Roof.
    g.fillStyle = '#e2493f';
    roundRect(g, -162, -96, 324, 46, 12);
    g.fill();
    g.fillStyle = '#f3f1ea';
    for (let i = 0; i < 6; i++) g.fillRect(-150 + i * 52, -96, 26, 46);
    // Tiers of little spectators.
    for (let row = 0; row < 4; row++) {
      g.fillStyle = row % 2 === 0 ? '#8b949f' : '#77808b';
      g.fillRect(-140, -30 + row * 18, 280, 14);
      for (let i = 0; i < 22; i++) {
        const rng = makeRng(row * 97 + i * 13 + 5);
        g.fillStyle = ['#f1c40f', '#3498db', '#e74c3c', '#ecf0f1', '#9b59b6'][i % 5];
        g.beginPath();
        g.arc(-132 + i * 12 + rng() * 3, -24 + row * 18, 3.2, 0, TAU);
        g.fill();
      }
    }
    g.restore();
  }

  paintBanners(g) {
    const spots = [0.055, 0.3, 0.44, 0.66, 0.9];
    const labels = ['TURBO TUMBLE', 'GRAND PRIX', 'BOOST!', 'TURN 4', 'FINISH'];
    for (let i = 0; i < spots.length; i++) {
      const f = this.pointAt(this.length * spots[i], (i % 2 === 0 ? 1 : -1) * (this.barrier + 62));
      g.save();
      g.translate(f.x, f.y);
      g.rotate(f.angle + (i % 2 === 0 ? 0.1 : -0.1));
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fillRect(-56, 2, 112, 34);
      g.fillStyle = i % 2 === 0 ? '#e2493f' : '#2b7fb8';
      g.fillRect(-56, -14, 112, 30);
      g.fillStyle = '#fff8e6';
      g.font = 'bold 15px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(labels[i], 0, 1);
      g.fillStyle = '#4b3018';
      g.fillRect(-40, 16, 6, 22);
      g.fillRect(34, 16, 6, 22);
      g.restore();
    }
  }

  paintBoostPads(g) {
    for (const pad of this.boostPads) {
      const f = this.pointAt(pad.s, pad.lateral);
      g.save();
      g.translate(f.x, f.y);
      g.rotate(f.angle);
      g.fillStyle = 'rgba(24,44,74,0.55)';
      roundRect(g, -pad.w / 2, -pad.h / 2, pad.w, pad.h, 10);
      g.fill();
      for (let i = 0; i < 3; i++) {
        g.fillStyle = i === 0 ? '#7fe9ff' : i === 1 ? '#37c6f0' : '#1f9cd6';
        g.beginPath();
        const x = -30 + i * 30;
        g.moveTo(x, -22);
        g.lineTo(x + 24, 0);
        g.lineTo(x, 22);
        g.lineTo(x + 8, 0);
        g.closePath();
        g.fill();
      }
      g.restore();
    }
  }

  paintStaticSkids(g) {
    const rng = makeRng(9081);
    const corners = [0.11, 0.27, 0.41, 0.56, 0.69, 0.83, 0.93];
    for (const c of corners) {
      const base = this.length * c;
      for (let i = 0; i < 10; i++) {
        const s = base + i * 12;
        for (const side of [-1, 1]) {
          const f = this.pointAt(s, side * (this.halfWidth * 0.55 + rng() * 12));
          g.save();
          g.translate(f.x, f.y);
          g.rotate(f.angle);
          g.fillStyle = 'rgba(22,22,26,0.24)';
          g.fillRect(-8, -2.6, 16, 5.2);
          g.restore();
        }
      }
    }
  }
}
