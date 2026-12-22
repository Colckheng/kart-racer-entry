// kart.js — one racer: arcade physics, drift charge, boost, spin-out and the detailed top-down
// drawing (body, seat, helmet, steering front wheels, spoiler, number decal, shadow, exhaust,
// drift smoke and sparks). Physics works on a heading plus a scalar speed, which keeps the handling
// predictable while collisions in race.js nudge positions apart.

import { TAU, clamp, damp, lerp, makeRng, roundRect, shade, withAlpha, wrapAngle, angleDelta } from './util.js';
import { HALF_WIDTH, GRAVEL_EDGE } from './track.js';

export const KART_LENGTH = 46;
export const KART_WIDTH = 30;
export const CURB_WIDTH = 17;
export const MAX_SPEED = 430;
export const BOOST_SPEED = 625;

export const RACER_PROFILES = [
  { name: 'You', color: '#ff4d3d', accent: '#ffe066', number: 1, topSpeed: 1.0, accel: 1.0, grip: 1.0, aggression: 0.6, lineBias: 0, itemDelay: 0 },
  { name: 'Cobalt Kite', color: '#3fa9ff', accent: '#e8f4ff', number: 7, topSpeed: 1.015, accel: 0.96, grip: 0.95, aggression: 0.8, lineBias: -26, itemDelay: 1.1 },
  { name: 'Mango Moxie', color: '#ffb02e', accent: '#4a2a05', number: 12, topSpeed: 0.985, accel: 1.06, grip: 1.02, aggression: 0.45, lineBias: 22, itemDelay: 0.7 },
  { name: 'Vixen Volt', color: '#9b6bff', accent: '#f0e6ff', number: 3, topSpeed: 1.03, accel: 0.92, grip: 0.9, aggression: 0.9, lineBias: 40, itemDelay: 1.5 },
  { name: 'Mint Comet', color: '#2ee6a8', accent: '#083b2c', number: 21, topSpeed: 0.97, accel: 1.1, grip: 1.06, aggression: 0.35, lineBias: -44, itemDelay: 0.5 },
  { name: 'Rusty', color: '#c96a3a', accent: '#ffe9d6', number: 8, topSpeed: 1.02, accel: 0.94, grip: 0.93, aggression: 0.75, lineBias: 10, itemDelay: 1.3 },
  { name: 'Pip Powder', color: '#ff7fd0', accent: '#fff0fa', number: 5, topSpeed: 0.99, accel: 1.02, grip: 1.0, aggression: 0.5, lineBias: -14, itemDelay: 0.9 },
  { name: 'Rivet Rocket', color: '#5d6b7d', accent: '#ffd166', number: 66, topSpeed: 1.01, accel: 0.98, grip: 0.96, aggression: 0.85, lineBias: 32, itemDelay: 1.2 },
];

export class KartRacer {
  constructor(profile, index, isPlayer = false) {
    this.profile = profile;
    this.name = profile.name;
    this.color = profile.color;
    this.accent = profile.accent;
    this.number = profile.number;
    this.index = index;
    this.isPlayer = isPlayer;
    this.topSpeed = profile.topSpeed;
    this.accel = profile.accel;
    this.grip = profile.grip;
    this.lineBias = profile.lineBias;
    this.aggression = profile.aggression;
    this.itemDelay = profile.itemDelay;

    this.x = 0;
    this.y = 0;
    this.angle = 0;
    this.speed = 0;
    this.steer = 0;
    this.wheelAngle = 0;
    this.input = { throttle: 0, steer: 0, drift: false, useItem: false };

    this.lap = 1;
    this.lapStart = 0;
    this.lapTimes = [];
    this.bestLap = Infinity;
    this.lastLap = null;
    this.finished = false;
    this.finishTime = 0;
    this.rank = index + 1;
    this.progress = 0;

    this.near = { index: 0, arc: 0, lateral: 0, tx: 1, ty: 0, nx: 0, ny: 1 };
    this.hint = -1;
    this.lastArc = 0;
    this.checkpoints = [false, false, false, false];
    this.wrongWayTimer = 0;

    this.drifting = false;
    this.driftCharge = 0;
    this.driftDir = 0;
    this.driftSmoke = 0;
    this.boostTime = 0;
    this.spinTime = 0;
    this.spinAngle = 0;
    this.shieldTime = 0;
    this.invulnTime = 0;
    this.magnetTime = 0;
    this.surface = 'road';
    this.bumpCooldown = 0;

    this.item = null;
    this.itemRoll = 0;
    this.pendingItem = null;
    this.itemDelayTimer = 0;

    this.particles = [];
    this.wheelSpin = 0;
    this.bob = 0;
    this.throttleVis = 0;
    this.rng = makeRng(1234 + index * 977);
  }

  placeAt(x, y, angle) {
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.speed = 0;
    this.near = { index: 0, arc: 0, lateral: 0, tx: Math.cos(angle), ty: Math.sin(angle), nx: -Math.sin(angle), ny: Math.cos(angle) };
    this.hint = -1;
    this.lastArc = 0;
    this.checkpoints = [false, false, false, false];
  }

  get speedKmh() {
    return Math.max(0, Math.round(this.speed * 0.52));
  }

  get boosting() {
    return this.boostTime > 0;
  }

  get spun() {
    return this.spinTime > 0;
  }

  // ---- simulation -------------------------------------------------------

  update(dt, track, time, race) {
    this.bob += dt;
    this.bumpCooldown = Math.max(0, this.bumpCooldown - dt);
    this.invulnTime = Math.max(0, this.invulnTime - dt);
    this.shieldTime = Math.max(0, this.shieldTime - dt);
    this.magnetTime = Math.max(0, this.magnetTime - dt);

    if (this.spinTime > 0) {
      this.spinTime = Math.max(0, this.spinTime - dt);
      this.spinAngle += dt * 17;
      this.speed = damp(this.speed, 0, 4.2, dt);
      this.throttleVis = damp(this.throttleVis, 0, 6, dt);
    } else {
      this.spinAngle = 0;
      this.applyControls(dt);
      if (this.isPlayer && this.drifting && this.speed > 160) race?.audio?.driftTick?.();
    }

    // Nearest centre-line sample first, because grip and lap logic both need it.
    this.near = track.nearest(this.x, this.y, this.hint);
    this.hint = this.near.index;
    const lateral = Math.abs(this.near.lateral);
    if (lateral <= HALF_WIDTH) this.surface = 'road';
    else if (lateral <= HALF_WIDTH + CURB_WIDTH) this.surface = 'curb';
    else if (lateral <= GRAVEL_EDGE) this.surface = 'gravel';
    else this.surface = 'wall';

    if (this.surface === 'wall') this.hitWall(track);
    if (this.isPlayer && this.surface === 'curb' && Math.abs(this.speed) > 110) race?.audio?.curbTick?.();

    // Off-road drag.
    if (this.surface === 'gravel') {
      this.speed = damp(this.speed, this.speed * 0.55, 2.4, dt);
      if (this.speed > 60 && this.rng() < dt * 18) this.spawnDust(track);
    } else if (this.surface === 'curb') {
      this.speed *= 1 - dt * 0.16;
      if (this.speed > 120 && this.rng() < dt * 10) this.spawnCurbSpark();
    }

    // Boost timers.
    if (this.boostTime > 0) {
      this.boostTime = Math.max(0, this.boostTime - dt);
      if (this.rng() < dt * 40) this.spawnExhaust(1.4);
    }

    this.wheelSpin += this.speed * dt * 0.06;

    // Move.
    this.x += Math.cos(this.angle) * this.speed * dt;
    this.y += Math.sin(this.angle) * this.speed * dt;

    // Keep the kart inside the world's painted outskirts.
    this.x = clamp(this.x, 70, track.worldW - 70);
    this.y = clamp(this.y, 70, track.worldH - 70);

    this.updateParticles(dt);

    // Lap and checkpoint bookkeeping.
    if (!this.finished) this.updateProgress(track, race, time);
  }

  applyControls(dt) {
    const input = this.input;
    const maxSpeed = MAX_SPEED * this.topSpeed * (this.rubber ?? 1) * (this.drifting ? 1.04 : 1);
    const speedRatio = clamp(this.speed / maxSpeed, 0, 1.5);

    // Throttle / brake / reverse.
    if (input.throttle > 0.05) {
      const accel = 330 * this.accel * (1 - speedRatio * 0.55);
      this.speed += accel * input.throttle * dt;
      this.throttleVis = damp(this.throttleVis, 1, 7, dt);
    } else if (input.throttle < -0.05) {
      if (this.speed > 12) this.speed -= 620 * dt * -input.throttle;
      else this.speed += 230 * input.throttle * dt;
      this.throttleVis = damp(this.throttleVis, 0.2, 7, dt);
    } else {
      this.speed = damp(this.speed, 0, 1.1, dt);
      this.throttleVis = damp(this.throttleVis, 0.1, 6, dt);
    }

    // Hard speed caps, with the boost overriding everything.
    const cap = this.boostTime > 0 ? BOOST_SPEED : maxSpeed;
    if (this.speed > cap) this.speed = damp(this.speed, cap, 3.4, dt);
    if (this.speed < -150) this.speed = -150;

    // Steering scales with speed: no turning while parked, tighter at low speed.
    const steerAuthority = clamp(Math.abs(this.speed) / 120, 0, 1) * (1.05 - speedRatio * 0.42);
    const rate = (this.drifting ? 2.5 : 2.05) * steerAuthority * this.grip;
    this.steer = damp(this.steer, input.steer, 12, dt);
    const dir = this.speed < -5 ? -1 : 1;
    this.angle += this.steer * rate * dir * dt;
    this.angle = wrapAngle(this.angle);
    this.wheelAngle = damp(this.wheelAngle, this.steer * 0.5, 14, dt);

    // Drift: hold while turning, charges a mini boost.
    if (input.drift && Math.abs(this.steer) > 0.18 && this.speed > 130) {
      if (!this.drifting) {
        this.drifting = true;
        this.driftCharge = 0;
        this.driftDir = Math.sign(this.steer);
      }
      this.driftCharge = Math.min(1, this.driftCharge + dt * 0.62);
      this.driftSmoke += dt;
      if (this.driftSmoke > 0.035) {
        this.driftSmoke = 0;
        this.spawnDriftSmoke();
      }
      // A drift scrubs a little speed but points the nose more sharply.
      this.speed *= 1 - dt * 0.1;
    } else if (this.drifting) {
      this.drifting = false;
      if (this.driftCharge > 0.42) {
        this.boostTime = Math.max(this.boostTime, 0.35 + this.driftCharge * 0.75);
        this.sparkBurst();
      }
      this.driftCharge = 0;
    }
  }

  hitWall(track) {
    const n = this.near;
    const side = Math.sign(n.lateral) || 1;
    const limit = GRAVEL_EDGE + 4;
    const over = Math.abs(n.lateral) - limit;
    if (over > 0) {
      this.x -= n.nx * side * over;
      this.y -= n.ny * side * over;
    }
    // Bounce the nose away from the wall and dump the speed.
    const wallAngle = Math.atan2(n.ty, n.tx) + (side > 0 ? Math.PI / 2 : -Math.PI / 2);
    const away = angleDelta(this.angle, wallAngle) > 0 ? 0.06 : -0.06;
    this.angle = wrapAngle(this.angle + away);
    if (this.speed > 90) {
      this.speed *= 0.52;
      if (this.bumpCooldown <= 0) {
        this.bumpCooldown = 0.35;
        this.spawnWallSparks();
        this.onImpact?.(0.6, 'wall');
      }
    } else {
      this.speed = damp(this.speed, 0, 8, 0.016);
    }
  }

  // ---- progress, laps and checkpoints ------------------------------------

  updateProgress(track, race, time) {
    const n = this.near;
    const arc = n.arc;
    const L = track.length;
    const prev = this.lastArc;
    const checkpointsAt = [0.2, 0.45, 0.7, 0.92];

    // Checkpoints must be met in order, so cutting the infield cannot buy a lap.
    for (let i = 0; i < 4; i++) {
      const c = checkpointsAt[i] * L;
      const crossed = prev < c && arc >= c && arc - prev < L * 0.35;
      if (crossed) this.checkpoints[i] = true;
    }

    // A forward crossing of the start line only counts with all four checkpoints.
    const wrapped = prev > L * 0.82 && arc < L * 0.18;
    if (wrapped && this.checkpoints.every(Boolean)) {
      this.checkpoints = [false, false, false, false];
      this.lap += 1;
      const lapTime = time - this.lapStart;
      this.lapTimes.push(lapTime);
      this.lastLap = lapTime;
      if (lapTime < this.bestLap) this.bestLap = lapTime;
      this.lapStart = time;
      race?.onLap?.(this);
    }
    if (wrapped) this.checkpoints = [false, false, false, false];

    this.lastArc = arc;
    this.progress = (this.lap - 1) * L + arc;

    // Wrong-way: the nose points back along the track while still rolling.
    const dot = Math.cos(this.angle) * n.tx + Math.sin(this.angle) * n.ty;
    if (dot < -0.45 && this.speed > 40) this.wrongWayTimer += 1 / 60;
    else this.wrongWayTimer = Math.max(0, this.wrongWayTimer - 2 / 60);
  }

  finish(race, time) {
    if (this.finished) return;
    this.finished = true;
    this.finishTime = time;
    this.progress = race.laps * race.track.length + 1e6 - race.finishOrder.length;
    race.finishOrder.push(this);
  }

  // ---- items ------------------------------------------------------------

  giveItem(id, roulette = true) {
    this.item = id;
    this.itemRoll = roulette ? 1 : 0;
    this.itemDelayTimer = 0.35;
  }

  useItem(race) {
    if (!this.item || this.spinTime > 0.15 || this.itemRoll > 0.02) return false;
    const id = this.item;
    this.item = null;
    this.itemRoll = 0;
    race.useItem(this, id);
    return true;
  }

  // ---- particles --------------------------------------------------------

  addParticle(p) {
    if (this.particles.length > 54) this.particles.shift();
    this.particles.push(p);
  }

  spawnExhaust(strength = 1) {
    const back = -KART_LENGTH * 0.48;
    const side = (this.rng() - 0.5) * 12;
    const a = this.angle;
    this.addParticle({
      x: this.x + Math.cos(a) * back - Math.sin(a) * side,
      y: this.y + Math.sin(a) * back + Math.cos(a) * side,
      vx: -Math.cos(a) * 30 * strength + (this.rng() - 0.5) * 20,
      vy: -Math.sin(a) * 30 * strength + (this.rng() - 0.5) * 20,
      life: 0.5, max: 0.5, r: 3 + this.rng() * 3, kind: 'exhaust',
    });
  }

  spawnDriftSmoke() {
    const back = -KART_LENGTH * 0.4;
    const side = (this.rng() > 0.5 ? 1 : -1) * 12;
    const a = this.angle;
    this.addParticle({
      x: this.x + Math.cos(a) * back - Math.sin(a) * side,
      y: this.y + Math.sin(a) * back + Math.cos(a) * side,
      vx: (this.rng() - 0.5) * 40,
      vy: (this.rng() - 0.5) * 40,
      life: 0.62, max: 0.62, r: 5 + this.rng() * 4, kind: 'smoke',
    });
  }

  sparkBurst() {
    for (let i = 0; i < 8; i++) {
      const a = this.angle + Math.PI + (this.rng() - 0.5) * 1.6;
      this.addParticle({
        x: this.x, y: this.y, vx: Math.cos(a) * (60 + this.rng() * 120), vy: Math.sin(a) * (60 + this.rng() * 120),
        life: 0.32, max: 0.32, r: 2, kind: 'spark',
      });
    }
  }

  spawnCurbSpark() {
    const a = this.angle + Math.PI + (this.rng() - 0.5) * 1.2;
    this.addParticle({
      x: this.x + (this.rng() - 0.5) * 20, y: this.y + (this.rng() - 0.5) * 20,
      vx: Math.cos(a) * 70, vy: Math.sin(a) * 70, life: 0.26, max: 0.26, r: 1.6, kind: 'spark',
    });
  }

  /** Sparks for a bump: defaults to a burst around this kart, or a pinpoint spray at (x, y). */
  spawnWallSparks(x = this.x, y = this.y, baseAngle = null, count = 10) {
    for (let i = 0; i < count; i++) {
      const a = baseAngle === null ? this.rng() * TAU : baseAngle + (this.rng() - 0.5) * 2.2;
      const sp = 80 + this.rng() * 140;
      this.addParticle({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0.4, max: 0.4, r: 2.2, kind: 'spark',
      });
    }
  }

  spawnDust(track) {
    const n = this.near;
    const side = Math.sign(n.lateral) || 1;
    this.addParticle({
      x: this.x + n.nx * side * 10 + (this.rng() - 0.5) * 14,
      y: this.y + n.ny * side * 10 + (this.rng() - 0.5) * 14,
      vx: (this.rng() - 0.5) * 40, vy: (this.rng() - 0.5) * 40,
      life: 0.5, max: 0.5, r: 4 + this.rng() * 5, kind: 'dust',
    });
  }

  updateParticles(dt) {
    const list = this.particles;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - dt * 2.4;
      p.vy *= 1 - dt * 2.4;
      p.life -= dt;
      if (p.life <= 0) list.splice(i, 1);
    }
  }
}

// ---- drawing ------------------------------------------------------------

/**
 * Draws one kart in world space. Everything is painted in the kart's local frame: the shadow goes
 * down first, then the wheels, chassis, seat, driver, spoiler and decals, with drift smoke, boost
 * flames and item effects layered on top.
 */
export function drawKart(ctx, kart, time) {
  ctx.save();
  ctx.translate(kart.x, kart.y);

  // Ground shadow, offset to fake the low sun.
  ctx.save();
  ctx.translate(7, 9);
  ctx.rotate(kart.angle);
  ctx.fillStyle = 'rgba(10,16,22,0.30)';
  roundRect(ctx, -KART_LENGTH * 0.5, -KART_WIDTH * 0.5, KART_LENGTH, KART_WIDTH, 10);
  ctx.fill();
  ctx.restore();

  ctx.rotate(kart.angle + (kart.spinAngle || 0));

  // Boost flame cone behind the rear wheels.
  if (kart.boostTime > 0) {
    const pulse = 0.75 + 0.25 * Math.sin(time * 34);
    ctx.save();
    ctx.globalAlpha = 0.85;
    const grad = ctx.createLinearGradient(-KART_LENGTH * 0.5, 0, -KART_LENGTH * 1.15, 0);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.35, '#7fe9ff');
    grad.addColorStop(1, 'rgba(60,140,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-KART_LENGTH * 0.46, -9);
    ctx.quadraticCurveTo(-KART_LENGTH * 0.92, -6 * pulse, -KART_LENGTH * 1.12, 0);
    ctx.quadraticCurveTo(-KART_LENGTH * 0.92, 6 * pulse, -KART_LENGTH * 0.46, 9);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Drift charge glow around the rear tyres.
  if (kart.drifting && kart.driftCharge > 0.05) {
    const c = kart.driftCharge;
    ctx.save();
    ctx.globalAlpha = 0.35 + c * 0.4;
    ctx.fillStyle = c > 0.7 ? '#ffd166' : '#8fd8ff';
    ctx.beginPath();
    ctx.ellipse(-KART_LENGTH * 0.3, 0, 18 + c * 12, 22 + c * 8, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  drawWheels(ctx, kart);

  // Chassis.
  const bodyGrad = ctx.createLinearGradient(0, -KART_WIDTH * 0.5, 0, KART_WIDTH * 0.5);
  bodyGrad.addColorStop(0, shade(kart.color, 0.18));
  bodyGrad.addColorStop(0.45, kart.color);
  bodyGrad.addColorStop(1, shade(kart.color, -0.28));
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(KART_LENGTH * 0.52, 0);
  ctx.quadraticCurveTo(KART_LENGTH * 0.34, -KART_WIDTH * 0.42, KART_LENGTH * 0.04, -KART_WIDTH * 0.46);
  ctx.quadraticCurveTo(-KART_LENGTH * 0.3, -KART_WIDTH * 0.5, -KART_LENGTH * 0.5, -KART_WIDTH * 0.32);
  ctx.quadraticCurveTo(-KART_LENGTH * 0.56, 0, -KART_LENGTH * 0.5, KART_WIDTH * 0.32);
  ctx.quadraticCurveTo(-KART_LENGTH * 0.3, KART_WIDTH * 0.5, KART_LENGTH * 0.04, KART_WIDTH * 0.46);
  ctx.quadraticCurveTo(KART_LENGTH * 0.34, KART_WIDTH * 0.42, KART_LENGTH * 0.52, 0);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(12,16,22,0.55)';
  ctx.stroke();

  // Side pods in the accent colour.
  ctx.fillStyle = kart.accent;
  roundRect(ctx, -KART_LENGTH * 0.26, -KART_WIDTH * 0.47, KART_LENGTH * 0.3, 6, 3);
  ctx.fill();
  roundRect(ctx, -KART_LENGTH * 0.26, KART_WIDTH * 0.47 - 6, KART_LENGTH * 0.3, 6, 3);
  ctx.fill();

  // Nose highlight.
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  roundRect(ctx, KART_LENGTH * 0.1, -KART_WIDTH * 0.18, KART_LENGTH * 0.3, KART_WIDTH * 0.2, 4);
  ctx.fill();

  // Seat well and driver.
  ctx.fillStyle = 'rgba(20,24,30,0.85)';
  roundRect(ctx, -KART_LENGTH * 0.24, -KART_WIDTH * 0.25, KART_LENGTH * 0.34, KART_WIDTH * 0.5, 8);
  ctx.fill();

  const bob = Math.sin(time * 12) * 0.5 * clamp(Math.abs(kart.speed) / 300, 0, 1);
  ctx.save();
  ctx.translate(-KART_LENGTH * 0.06, bob);
  // Shoulders.
  ctx.fillStyle = shade(kart.accent, -0.15);
  roundRect(ctx, -7, -10, 14, 20, 6);
  ctx.fill();
  // Helmet.
  const helmetGrad = ctx.createRadialGradient(-2, -3, 1, 0, 0, 11);
  helmetGrad.addColorStop(0, shade(kart.accent, 0.45));
  helmetGrad.addColorStop(1, shade(kart.accent, -0.1));
  ctx.fillStyle = helmetGrad;
  ctx.beginPath();
  ctx.arc(0, 0, 9.2, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(10,14,20,0.6)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // Visor, facing forward.
  ctx.fillStyle = '#182430';
  ctx.beginPath();
  ctx.ellipse(4.4, 0, 4.6, 6.2, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(160,220,255,0.7)';
  ctx.beginPath();
  ctx.ellipse(5.4, -1.6, 1.8, 3, 0, 0, TAU);
  ctx.fill();
  // Steering wheel nub.
  ctx.fillStyle = '#1a1d22';
  ctx.beginPath();
  ctx.arc(7.4, 0, 3.1, 0, TAU);
  ctx.fill();
  ctx.restore();

  // Rear spoiler.
  ctx.fillStyle = shade(kart.color, -0.4);
  roundRect(ctx, -KART_LENGTH * 0.52, -KART_WIDTH * 0.56, 8, 4, 1.5);
  ctx.fill();
  roundRect(ctx, -KART_LENGTH * 0.52, KART_WIDTH * 0.56 - 4, 8, 4, 1.5);
  ctx.fill();
  const spoilerGrad = ctx.createLinearGradient(0, -KART_WIDTH * 0.6, 0, KART_WIDTH * 0.6);
  spoilerGrad.addColorStop(0, shade(kart.accent, 0.2));
  spoilerGrad.addColorStop(1, shade(kart.accent, -0.25));
  ctx.fillStyle = spoilerGrad;
  roundRect(ctx, -KART_LENGTH * 0.56, -KART_WIDTH * 0.58, 7, KART_WIDTH * 1.16, 2.5);
  ctx.fill();

  // Number decal on the rear deck.
  ctx.fillStyle = '#f7f4ea';
  ctx.beginPath();
  ctx.arc(-KART_LENGTH * 0.33, 0, 7.4, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#1c222b';
  ctx.font = 'bold 9px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(kart.number), -KART_LENGTH * 0.33, 0.5);

  // Shield bubble.
  if (kart.shieldTime > 0) {
    const a = 0.25 + 0.2 * Math.sin(time * 10);
    ctx.strokeStyle = withAlpha('#7fe9ff', 0.85);
    ctx.fillStyle = withAlpha('#7fe9ff', a * 0.5);
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(0, 0, KART_LENGTH * 0.72, KART_WIDTH * 0.86, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
  }

  // Dizzy stars after a spin-out.
  if (kart.spinTime > 0) {
    for (let i = 0; i < 3; i++) {
      const a = time * 8 + (i * TAU) / 3;
      ctx.fillStyle = '#ffe066';
      ctx.beginPath();
      ctx.arc(Math.cos(a) * 16, Math.sin(a) * 11 - 6, 2.6, 0, TAU);
      ctx.fill();
    }
  }

  ctx.restore();
  drawKartParticles(ctx, kart);
}

function drawWheels(ctx, kart) {
  const wheelPositions = [
    { x: KART_LENGTH * 0.28, y: -KART_WIDTH * 0.56, front: true },
    { x: KART_LENGTH * 0.28, y: KART_WIDTH * 0.56, front: true },
    { x: -KART_LENGTH * 0.3, y: -KART_WIDTH * 0.56, front: false },
    { x: -KART_LENGTH * 0.3, y: KART_WIDTH * 0.56, front: false },
  ];
  for (const w of wheelPositions) {
    ctx.save();
    ctx.translate(w.x, w.y);
    if (w.front) ctx.rotate(kart.wheelAngle);
    ctx.fillStyle = '#141820';
    roundRect(ctx, -8.5, -4.6, 17, 9.2, 3.4);
    ctx.fill();
    ctx.fillStyle = '#2b323c';
    roundRect(ctx, -6, -3, 12, 6, 2);
    ctx.fill();
    // Tread glint.
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(-4.5, -3.4, 9, 1.4);
    ctx.restore();
  }
}

function drawKartParticles(ctx, kart) {
  for (const p of kart.particles) {
    const t = clamp(p.life / p.max, 0, 1);
    if (p.kind === 'smoke') {
      ctx.fillStyle = `rgba(226,232,240,${0.32 * t})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1.8 - t), 0, TAU);
      ctx.fill();
    } else if (p.kind === 'dust') {
      ctx.fillStyle = `rgba(206,187,146,${0.4 * t})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1.6 - t), 0, TAU);
      ctx.fill();
    } else if (p.kind === 'spark') {
      ctx.fillStyle = `rgba(255,${180 + Math.round(60 * t)},90,${t})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, TAU);
      ctx.fill();
    } else {
      ctx.fillStyle = `rgba(200,206,214,${0.24 * t})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1.5 - t * 0.8), 0, TAU);
      ctx.fill();
    }
  }
}
