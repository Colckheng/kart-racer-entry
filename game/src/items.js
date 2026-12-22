// items.js — the six pickups and everything they put into the world. Spinning item boxes sit in
// rows over the track, vanish when a kart rolls through them and pop back a few seconds later.
// Each item has a real effect for the player and for the AI: Nitro Boost, Oil Slick, Homing
// Bubble, Bubble Shield, Shockwave and Magnet. The HUD's item-slot icons are drawn here too.

import { TAU, clamp, damp, lerp, makeRng, roundRect, withAlpha, angleDelta } from './util.js';

export const ITEM_IDS = ['nitro', 'oil', 'bubble', 'shield', 'shock', 'magnet'];

export const ITEM_DEFS = {
  nitro: { name: 'Nitro Boost', color: '#ff8a3d', accent: '#fff1d9' },
  oil: { name: 'Oil Slick', color: '#8a6bd8', accent: '#e9deff' },
  bubble: { name: 'Homing Bubble', color: '#4ec3ff', accent: '#e6f8ff' },
  shield: { name: 'Bubble Shield', color: '#2ee6a8', accent: '#dcfff2' },
  shock: { name: 'Shockwave', color: '#ffe066', accent: '#fffbe0' },
  magnet: { name: 'Magnet', color: '#ff5fa2', accent: '#ffe4f0' },
};

/**
 * Weighted item roll: drivers at the front of the pack are more likely to draw defensive gear
 * (shield, oil) while the back-markers get the catch-up tools (nitro, bubble, shockwave).
 */
export function rollItem(rng, rank, total) {
  const t = (clamp(rank, 1, total) - 1) / Math.max(1, total - 1);
  const weights = {
    nitro: 0.7 + t * 1.4,
    oil: 1.6 - t * 1.1,
    bubble: 0.6 + t * 1.3,
    shield: 1.7 - t * 1.2,
    shock: 0.4 + t * 1.1,
    magnet: 0.5 + t * 0.9,
  };
  let sum = 0;
  for (const id of ITEM_IDS) sum += weights[id];
  let roll = rng() * sum;
  for (const id of ITEM_IDS) {
    roll -= weights[id];
    if (roll <= 0) return id;
  }
  return 'nitro';
}

/** One floating pickup box. `home` is the painted slot; the live position bends toward a magnet. */
export class ItemBox {
  constructor(slot, index) {
    this.homeX = slot.x;
    this.homeY = slot.y;
    this.x = slot.x;
    this.y = slot.y;
    this.active = true;
    this.respawn = 0;
    this.spin = index * 0.72;
    this.pop = 0;
  }

  update(dt, time, karts) {
    this.spin += dt * 1.75;
    if (this.pop > 0) this.pop = Math.max(0, this.pop - dt * 2.4);
    if (!this.active) {
      this.respawn -= dt;
      if (this.respawn <= 0) {
        this.active = true;
        this.pop = 1;
        this.x = this.homeX;
        this.y = this.homeY;
      }
      return;
    }
    let targetX = this.homeX;
    let targetY = this.homeY;
    let pulled = false;
    for (const kart of karts) {
      if (kart.magnetTime <= 0) continue;
      const d = Math.hypot(kart.x - this.homeX, kart.y - this.homeY);
      if (d < 360) {
        targetX = kart.x;
        targetY = kart.y;
        pulled = true;
        break;
      }
    }
    this.x = damp(this.x, targetX, pulled ? 3.6 : 2.4, dt);
    this.y = damp(this.y, targetY, pulled ? 3.6 : 2.4, dt);
  }

  collect() {
    this.active = false;
    this.respawn = 4.5;
    this.pop = 0;
  }
}

/** Owns boxes, hazards (oil slicks), projectiles (homing bubbles), shockwave rings and sparkles. */
export class ItemSystem {
  constructor(track, seed) {
    this.track = track;
    this.rng = makeRng(seed * 7919 + 31);
    this.boxes = track.itemBoxSlots.map((slot, i) => new ItemBox(slot, i));
    this.oils = [];
    this.bubbles = [];
    this.rings = [];
    this.pops = [];
  }

  reset() {
    for (const box of this.boxes) {
      box.active = true;
      box.x = box.homeX;
      box.y = box.homeY;
      box.respawn = 0;
      box.pop = 0;
    }
    this.oils.length = 0;
    this.bubbles.length = 0;
    this.rings.length = 0;
    this.pops.length = 0;
  }

  // ---- simulation -------------------------------------------------------------------------

  update(dt, time, race) {
    const karts = race.karts;
    const player = race.player;

    for (const box of this.boxes) box.update(dt, time, karts);

    // Pickups.
    for (const box of this.boxes) {
      if (!box.active) continue;
      for (const kart of karts) {
        if (Math.hypot(kart.x - box.x, kart.y - box.y) < 34) {
          box.collect();
          const id = rollItem(this.rng, kart.rank, karts.length);
          kart.giveItem(id, true);
          this.pops.push({ x: box.x, y: box.y, life: 0.45, max: 0.45, color: ITEM_DEFS[id].color, big: false });
          if (kart.isPlayer) race.audio?.pickup();
          break;
        }
      }
    }

    // Oil slicks: lingering puddles that spin out whoever runs over them.
    for (let i = this.oils.length - 1; i >= 0; i--) {
      const oil = this.oils[i];
      oil.life -= dt;
      oil.age += dt;
      if (oil.life <= 0) {
        this.oils.splice(i, 1);
        continue;
      }
      for (const kart of karts) {
        if (kart === oil.owner && oil.age < 0.45) continue;
        if (Math.hypot(kart.x - (oil.x + 16), kart.y - (oil.y + 10)) > 30) continue;
        if (this.hitKart(kart, race, ITEM_DEFS.oil.color)) {
          oil.life = Math.min(oil.life, 0.25);
          break;
        }
      }
    }

    // Homing bubbles: slow-turning seekers that chase the kart one place ahead.
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const bubble = this.bubbles[i];
      bubble.life -= dt;
      bubble.wobble += dt * 11;
      if (bubble.life <= 0) {
        this.bubbles.splice(i, 1);
        continue;
      }
      const target = bubble.target;
      if (target && !target.finished) {
        const want = Math.atan2(target.y - bubble.y, target.x - bubble.x);
        const turn = clamp(angleDelta(bubble.angle, want), -3.2 * dt, 3.2 * dt);
        bubble.angle = bubble.angle + turn;
      }
      bubble.x += Math.cos(bubble.angle) * bubble.speed * dt;
      bubble.y += Math.sin(bubble.angle) * bubble.speed * dt;

      let popped = false;
      for (const kart of karts) {
        if (kart === bubble.owner && bubble.life > 5.1) continue;
        if (Math.hypot(kart.x - bubble.x, kart.y - bubble.y) < 32) {
          this.hitKart(kart, race, ITEM_DEFS.bubble.color);
          popped = true;
          break;
        }
      }
      if (popped) this.bubbles.splice(i, 1);
    }

    // Shockwave rings: expand outward from the user and spin every kart they sweep over.
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const ring = this.rings[i];
      ring.r += dt * 820;
      for (const kart of karts) {
        if (ring.hit.has(kart.index)) continue;
        const d = Math.hypot(kart.x - ring.x, kart.y - ring.y);
        if (d < ring.r && d > ring.r - 110) {
          ring.hit.add(kart.index);
          this.hitKart(kart, race, ITEM_DEFS.shock.color);
        }
      }
      if (ring.r >= ring.max) this.rings.splice(i, 1);
    }

    for (let i = this.pops.length - 1; i >= 0; i--) {
      this.pops[i].life -= dt;
      if (this.pops[i].life <= 0) this.pops.splice(i, 1);
    }
    void player;
  }

  /**
   * Spins a kart out after a hazard hit. A Bubble Shield absorbs the hit and pops instead.
   * Returns true when the hazard should be consumed.
   */
  hitKart(kart, race, color) {
    if (kart.finished || kart.invulnTime > 0) return false;
    if (kart.shieldTime > 0) {
      kart.shieldTime = 0;
      this.pops.push({ x: kart.x, y: kart.y, life: 0.6, max: 0.6, color: ITEM_DEFS.shield.color, big: true });
      if (kart.isPlayer) race.audio?.itemUsed();
      return true;
    }
    kart.spinTime = Math.max(kart.spinTime, 1.05);
    kart.speed *= 0.42;
    kart.drifting = false;
    kart.driftCharge = 0;
    kart.invulnTime = 1.5;
    this.pops.push({ x: kart.x, y: kart.y, life: 0.6, max: 0.6, color, big: true });
    if (kart.isPlayer) {
      race.audio?.thud();
      race.screenShake = Math.max(race.screenShake, 0.35);
    }
    return true;
  }

  // ---- using an item ----------------------------------------------------------------------

  use(kart, id, race) {
    const audio = race.audio;
    const fx = Math.cos(kart.angle);
    const fy = Math.sin(kart.angle);
    switch (id) {
      case 'nitro': {
        kart.boostTime = Math.max(kart.boostTime, 1.55);
        for (let i = 0; i < 9; i++) kart.spawnExhaust(1.7);
        if (kart.isPlayer) audio?.boost();
        break;
      }
      case 'oil': {
        const blobs = [];
        for (let i = 0; i < 9; i++) {
          const a = this.rng() * TAU;
          const d = this.rng() * 26;
          blobs.push({ dx: Math.cos(a) * d, dy: Math.sin(a) * d * 0.72, r: 7 + this.rng() * 8 });
        }
        this.oils.push({
          x: kart.x - fx * 46,
          y: kart.y - fy * 46,
          angle: kart.angle,
          life: 24,
          age: 0,
          owner: kart,
          blobs,
        });
        if (kart.isPlayer) audio?.itemUsed();
        break;
      }
      case 'bubble': {
        const target = race.kartAhead(kart);
        this.bubbles.push({
          x: kart.x + fx * 34,
          y: kart.y + fy * 34,
          angle: kart.angle,
          speed: 545,
          life: 6.2,
          target,
          owner: kart,
          wobble: 0,
        });
        if (kart.isPlayer) audio?.itemUsed();
        break;
      }
      case 'shield':
        kart.shieldTime = 7.5;
        this.pops.push({ x: kart.x, y: kart.y, life: 0.45, max: 0.45, color: ITEM_DEFS.shield.color, big: true });
        if (kart.isPlayer) audio?.itemUsed();
        break;
      case 'shock':
        this.rings.push({ x: kart.x, y: kart.y, r: 34, max: 340, hit: new Set([kart.index]) });
        if (kart.isPlayer) audio?.boost();
        break;
      case 'magnet':
        kart.magnetTime = 6.5;
        this.pops.push({ x: kart.x, y: kart.y, life: 0.5, max: 0.5, color: ITEM_DEFS.magnet.color, big: true });
        if (kart.isPlayer) audio?.itemUsed();
        break;
      default:
        break;
    }
  }

  // ---- drawing ----------------------------------------------------------------------------

  /** Ground layer: oil slicks and floating item boxes (karts are painted over these). */
  drawGround(ctx, time) {
    for (const oil of this.oils) drawOilSlick(ctx, oil);
    for (const box of this.boxes) if (box.active) drawItemBox(ctx, box, time);
  }

  /** Air layer: bubbles, shockwaves and pickup sparkles (painted over the karts). */
  drawAir(ctx, time) {
    for (const bubble of this.bubbles) drawHomingBubble(ctx, bubble, time);
    for (const ring of this.rings) drawShockRing(ctx, ring);
    for (const pop of this.pops) drawPop(ctx, pop, time);
  }
}

// ---- item artwork ---------------------------------------------------------------------------

function drawOilSlick(ctx, oil) {
  const fade = clamp(oil.life / 1.6, 0, 1);
  ctx.save();
  ctx.translate(oil.x + 16, oil.y + 10);
  ctx.globalAlpha = 0.92 * fade;
  for (const blob of oil.blobs) {
    ctx.fillStyle = '#150f22';
    ctx.beginPath();
    ctx.ellipse(blob.dx, blob.dy, blob.r, blob.r * 0.72, 0.4, 0, TAU);
    ctx.fill();
  }
  for (const blob of oil.blobs) {
    ctx.fillStyle = 'rgba(126, 92, 214, 0.55)';
    ctx.beginPath();
    ctx.ellipse(blob.dx - blob.r * 0.22, blob.dy - blob.r * 0.28, blob.r * 0.5, blob.r * 0.3, -0.5, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(160, 240, 255, 0.3)';
    ctx.beginPath();
    ctx.ellipse(blob.dx + blob.r * 0.3, blob.dy + blob.r * 0.22, blob.r * 0.28, blob.r * 0.16, 0.6, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawItemBox(ctx, box, time) {
  const bob = Math.sin(time * 2.6 + box.spin) * 3.2;
  const grow = box.pop > 0 ? 1 + Math.sin(box.pop * Math.PI) * 0.35 : 1;
  ctx.save();
  ctx.translate(box.x, box.y);

  // Ground shadow and glow.
  ctx.fillStyle = 'rgba(8, 14, 22, 0.3)';
  ctx.beginPath();
  ctx.ellipse(3, 15 - bob * 0.4, 19 * grow, 9 * grow, 0, 0, TAU);
  ctx.fill();
  const pulse = 0.5 + 0.5 * Math.sin(time * 3.4 + box.spin);
  const glow = ctx.createRadialGradient(0, bob, 5, 0, bob, 40);
  glow.addColorStop(0, withAlpha('#9ef3ff', 0.42 + pulse * 0.22));
  glow.addColorStop(0.55, withAlpha('#4ec3ff', 0.16));
  glow.addColorStop(1, 'rgba(78, 195, 255, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, bob, 40, 0, TAU);
  ctx.fill();

  ctx.translate(0, bob - 2);
  ctx.scale(grow, grow);
  // Fake spin: squash horizontally while a highlight slides across.
  const sx = 0.32 + 0.68 * Math.abs(Math.cos(box.spin));
  ctx.save();
  ctx.scale(sx, 1);
  const face = ctx.createLinearGradient(-19, -19, 19, 19);
  face.addColorStop(0, '#ffffff');
  face.addColorStop(0.45, '#a8f0ff');
  face.addColorStop(1, '#3fa9ff');
  ctx.fillStyle = face;
  roundRect(ctx, -19, -19, 38, 38, 10);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#1b5f97';
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  roundRect(ctx, -15, -15, 30, 30, 7);
  ctx.stroke();
  ctx.fillStyle = '#12365c';
  ctx.font = "900 25px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', 0, 1);
  ctx.restore();

  // Sparkle glints.
  const glint = (time * 1.6 + box.spin) % 1;
  ctx.fillStyle = `rgba(255,255,255,${(1 - glint) * 0.9})`;
  const gx = Math.cos(box.spin * 1.3) * 26;
  const gy = -22 - glint * 10;
  ctx.beginPath();
  ctx.moveTo(gx, gy - 6);
  ctx.lineTo(gx + 1.8, gy - 1.8);
  ctx.lineTo(gx + 6, gy);
  ctx.lineTo(gx + 1.8, gy + 1.8);
  ctx.lineTo(gx, gy + 6);
  ctx.lineTo(gx - 1.8, gy + 1.8);
  ctx.lineTo(gx - 6, gy);
  ctx.lineTo(gx - 1.8, gy - 1.8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawHomingBubble(ctx, bubble, time) {
  ctx.save();
  ctx.translate(bubble.x, bubble.y);
  // Trail bubbles.
  for (let i = 1; i <= 5; i++) {
    const tx = -Math.cos(bubble.angle) * i * 11;
    const ty = -Math.sin(bubble.angle) * i * 11;
    ctx.fillStyle = `rgba(158, 236, 255, ${0.34 - i * 0.055})`;
    ctx.beginPath();
    ctx.arc(tx, ty, 9 - i * 1.2, 0, TAU);
    ctx.fill();
  }
  const wob = Math.sin(bubble.wobble) * 1.6;
  const halo = ctx.createRadialGradient(0, 0, 4, 0, 0, 24);
  halo.addColorStop(0, 'rgba(230, 250, 255, 0.95)');
  halo.addColorStop(0.55, 'rgba(94, 204, 255, 0.72)');
  halo.addColorStop(1, 'rgba(94, 204, 255, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, 24 + wob, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(150, 232, 255, 0.55)';
  ctx.beginPath();
  ctx.arc(0, 0, 14 + wob * 0.5, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.beginPath();
  ctx.ellipse(-4.5, -5, 4.2, 2.6, -0.7, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(20, 60, 100, 0.75)';
  ctx.beginPath();
  ctx.arc(-4 + Math.sin(time * 8) * 1.5, -1, 1.6, 0, TAU);
  ctx.arc(4 + Math.sin(time * 8) * 1.5, -1, 1.6, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawShockRing(ctx, ring) {
  const t = clamp(ring.r / ring.max, 0, 1);
  const alpha = 1 - t;
  ctx.save();
  ctx.translate(ring.x, ring.y);
  ctx.strokeStyle = `rgba(255, 224, 102, ${alpha * 0.35})`;
  ctx.lineWidth = 26 * (1 - t * 0.6);
  ctx.beginPath();
  ctx.arc(0, 0, ring.r, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = `rgba(255, 246, 200, ${alpha})`;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(0, 0, ring.r, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = `rgba(255, 255, 255, ${alpha * 0.8})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, ring.r - 14 * (1 - t), 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function drawPop(ctx, pop) {
  const t = 1 - pop.life / pop.max;
  const radius = (pop.big ? 22 : 14) + t * (pop.big ? 60 : 34);
  ctx.save();
  ctx.translate(pop.x, pop.y);
  ctx.globalAlpha = 1 - t;
  ctx.strokeStyle = pop.color;
  ctx.lineWidth = pop.big ? 5 : 3;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.stroke();
  if (pop.big) {
    ctx.lineWidth = 2;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + t * 0.6;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * (radius + 4), Math.sin(a) * (radius + 4));
      ctx.lineTo(Math.cos(a) * (radius + 16), Math.sin(a) * (radius + 16));
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Small item glyph used by the HUD slot. `size` is roughly the icon radius. */
export function drawItemIcon(ctx, id, x, y, size, time = 0) {
  const def = ITEM_DEFS[id];
  if (!def) return;
  const s = size / 20;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#0c1622';
  ctx.lineWidth = 4.5;
  ctx.fillStyle = def.accent;

  if (id === 'nitro') {
    const bolt = () => {
      ctx.beginPath();
      ctx.moveTo(3, -19);
      ctx.lineTo(-11, 1);
      ctx.lineTo(-1, 1);
      ctx.lineTo(-4, 19);
      ctx.lineTo(12, -4);
      ctx.lineTo(2, -4);
      ctx.closePath();
    };
    bolt();
    ctx.stroke();
    const g = ctx.createLinearGradient(-10, -18, 10, 18);
    g.addColorStop(0, '#fff6d8');
    g.addColorStop(0.5, '#ffb347');
    g.addColorStop(1, '#ff5f1f');
    ctx.fillStyle = g;
    bolt();
    ctx.fill();
  } else if (id === 'oil') {
    const drop = () => {
      ctx.beginPath();
      ctx.moveTo(0, -19);
      ctx.bezierCurveTo(12, -4, 15, 2, 15, 8);
      ctx.arc(0, 8, 15, 0, Math.PI, false);
      ctx.bezierCurveTo(-15, 2, -12, -4, 0, -19);
      ctx.closePath();
    };
    drop();
    ctx.stroke();
    const g = ctx.createLinearGradient(0, -18, 0, 20);
    g.addColorStop(0, '#c9b6ff');
    g.addColorStop(1, '#5c3fb0');
    ctx.fillStyle = g;
    drop();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath();
    ctx.ellipse(-5, 6, 3.2, 5.5, 0.35, 0, TAU);
    ctx.fill();
  } else if (id === 'bubble') {
    ctx.fillStyle = 'rgba(120, 214, 255, 0.85)';
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath();
    ctx.ellipse(-6, -7, 5.5, 3.2, -0.7, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(15, 60, 100, 0.85)';
    ctx.beginPath();
    ctx.arc(-5, 2, 2.2, 0, TAU);
    ctx.arc(6, 2, 2.2, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(15, 60, 100, 0.85)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0.5, 4, 4.5, 0.2, Math.PI - 0.2);
    ctx.stroke();
  } else if (id === 'shield') {
    const shield = () => {
      ctx.beginPath();
      ctx.moveTo(0, -19);
      ctx.lineTo(15, -12);
      ctx.lineTo(14, 3);
      ctx.quadraticCurveTo(11, 14, 0, 20);
      ctx.quadraticCurveTo(-11, 14, -14, 3);
      ctx.lineTo(-15, -12);
      ctx.closePath();
    };
    shield();
    ctx.stroke();
    const g = ctx.createLinearGradient(0, -18, 0, 19);
    g.addColorStop(0, '#c9fff0');
    g.addColorStop(1, '#18b888');
    ctx.fillStyle = g;
    shield();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(0, 11);
    ctx.moveTo(-7, -2);
    ctx.lineTo(7, -2);
    ctx.stroke();
  } else if (id === 'shock') {
    const star = () => {
      ctx.beginPath();
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU - Math.PI / 2;
        const r = i % 2 === 0 ? 20 : 8.5;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };
    star();
    ctx.stroke();
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 18);
    g.addColorStop(0, '#fffbe0');
    g.addColorStop(1, '#ffb703');
    ctx.fillStyle = g;
    star();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath();
    ctx.arc(0, 0, 4, 0, TAU);
    ctx.fill();
  } else if (id === 'magnet') {
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#0c1622';
    ctx.beginPath();
    ctx.arc(0, 1, 12, Math.PI, 0, false);
    ctx.lineTo(12, 19);
    ctx.moveTo(-12, 1);
    ctx.lineTo(-12, 19);
    ctx.stroke();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#ff5fa2';
    ctx.beginPath();
    ctx.arc(0, 1, 12, Math.PI, 0, false);
    ctx.stroke();
    ctx.strokeStyle = '#ffe4f0';
    ctx.beginPath();
    ctx.moveTo(-12, 2);
    ctx.lineTo(-12, 16);
    ctx.moveTo(12, 2);
    ctx.lineTo(12, 16);
    ctx.stroke();
    const wob = Math.sin(time * 6) * 1.4;
    ctx.strokeStyle = '#ffe066';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 1, 18 + wob, -2.2, -0.95);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 1, 18 + wob, -0.2, 1.05);
    ctx.stroke();
  }
  ctx.restore();
}
