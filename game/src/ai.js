// ai.js — the computer drivers. Each rival is built from its profile personality (top speed,
// acceleration, how hard it leans on the racing line, how eagerly it spends items). The driver
// steers with a damped pure-pursuit controller: it aims at a point on the centre line ahead,
// slid toward the inside of the coming bend, and mixes a proportional heading term with a
// derivative term on the kart's own yaw rate so it does not weave at speed. It only ever asks
// for throttle, brake, drift and steering through the kart's input object, so the AI obeys
// exactly the same physics as the player. A mild rubber band keeps the pack close, and a short
// reverse-out manoeuvre frees a kart that has been wedged against the barrier.

import { clamp, damp, angleDelta, makeRng } from './util.js';
import { HALF_WIDTH } from './track.js';

const TAU = Math.PI * 2;

export class AIDriver {
  constructor(kart, index, seed) {
    this.kart = kart;
    this.index = index;
    this.rng = makeRng(seed * 131 + index * 977 + 5);
    this.baseTopSpeed = kart.topSpeed;
    this.baseAccel = kart.accel;
    this.lineOffset = kart.lineBias;
    this.itemTimer = 1.2 + this.rng() * 2.2;
    this.driftCooldown = 0;
    this.stuckTime = 0;
    this.recover = 0;
    this.curve = 0;
    this.lastAngle = kart.angle;
    this.entrySide = index % 2 === 0 ? -1 : 1;
    this.laneDrift = this.rng() * TAU;
  }

  update(dt, race, time) {
    void time;
    const kart = this.kart;
    const input = kart.input;
    const track = race.track;
    const near = kart.near;
    const speed = Math.abs(kart.speed);
    const hereHeading = Math.atan2(near.ty, near.tx);

    // ---- how much the road bends ahead -------------------------------------
    const bendNear = track.pointAt(near.arc + 170);
    const bendFar = track.pointAt(near.arc + 360);
    const curveNear = angleDelta(hereHeading, Math.atan2(bendNear.ty, bendNear.tx));
    const curveFar = angleDelta(hereHeading, Math.atan2(bendFar.ty, bendFar.tx));
    this.curve = damp(this.curve, curveNear * 0.45 + curveFar * 0.55, 4.5, dt);

    // ---- pure-pursuit aim point --------------------------------------------
    const offRoad = Math.abs(near.lateral) > HALF_WIDTH + 6;
    const look = (offRoad ? 100 : 155) + speed * (offRoad ? 0.22 : 0.5);
    const inside = clamp(kart.lineBias + this.curve * 92, -HALF_WIDTH * 0.56, HALF_WIDTH * 0.56);
    const targetOffset = offRoad ? 0 : inside;
    const shiftRate = offRoad ? 7 : 2.6 * clamp(0.3 + speed / 520, 0.3, 1);
    this.lineOffset = damp(this.lineOffset, targetOffset, shiftRate, dt);
    const aim = track.pointAt(near.arc + look);
    const aimX = aim.x + aim.nx * this.lineOffset;
    const aimY = aim.y + aim.ny * this.lineOffset;
    const steerError = angleDelta(kart.angle, Math.atan2(aimY - kart.y, aimX - kart.x));

    // The yaw rate over the last physics step lets the controller damp its own steering. It is
    // clamped so a bump from another kart cannot whip the steering to full lock.
    const yawRate = clamp(angleDelta(this.lastAngle, kart.angle) / Math.max(dt, 1e-4), -2.4, 2.4);
    this.lastAngle = kart.angle;

    // The kart should be turning at the rate the road curves at the aim point. Subtracting that
    // feed-forward rate from the yaw-rate damping means the controller holds the bend without
    // a standing heading error (and without understeering wide on long corners).
    const aimAhead = track.pointAt(near.arc + look + 150);
    const aimCurve = angleDelta(Math.atan2(aim.ty, aim.tx), Math.atan2(aimAhead.ty, aimAhead.tx)) / 150;
    const desiredYaw = clamp(aimCurve * kart.speed, -2.4, 2.4);
    const errorRate = clamp(desiredYaw - yawRate, -3, 3);

    // ---- keep out of the way of the nearest kart directly ahead --------------
    let avoid = 0;
    let nearestAhead = 90;
    for (const other of race.karts) {
      if (other === kart || other.finished) continue;
      const dx = other.x - kart.x;
      const dy = other.y - kart.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 90 || dist >= nearestAhead) continue;
      const forward = Math.cos(kart.angle) * dx + Math.sin(kart.angle) * dy;
      if (forward < 8) continue;
      const side = -Math.sin(kart.angle) * dx + Math.cos(kart.angle) * dy;
      if (Math.abs(side) > 44) continue;
      nearestAhead = dist;
      // Only steer around a rival who is genuinely in the lane: nudge away from one slightly to
      // the side, and leave someone dead ahead to the bumpers and the speed difference.
      const prefer = side > 0 ? -1 : 1;
      avoid = prefer * (1 - dist / 90) * (0.06 + kart.aggression * 0.14) * clamp((Math.abs(side) - 8) / 20, 0, 1);
    }

    // ---- PD steering: proportional heading term minus the heading-error rate ----
    const steerCmd = steerError * 1.7 - errorRate * 0.42 + avoid;
    input.steer = clamp(steerCmd, -1, 1);

    // ---- throttle, braking and the optional drift ---------------------------
    let throttle = 1;
    const absErr = Math.abs(steerError);
    if (Math.abs(this.curve) > 0.42 && speed > 360) throttle = 0.4;
    // Aim the nose before flooring it: ease off, then brake, when badly misaligned. Braking stops
    // around 190 so the kart keeps enough speed to steer back.
    if (absErr > 0.5 && speed > 260) throttle = Math.min(throttle, 0.32);
    if (absErr > 0.9 && speed > 230) throttle = Math.min(throttle, -0.25);
    if (absErr > 1.25 && speed > 190) throttle = -0.65;
    if (kart.drifting && absErr > 0.8) throttle = Math.min(throttle, 0.35);
    input.throttle = throttle;

    this.driftCooldown = Math.max(0, this.driftCooldown - dt);
    const wantsDrift =
      Math.abs(this.curve) > 0.5 &&
      speed > 250 &&
      speed < 390 &&
      kart.aggression > 0.45 &&
      this.driftCooldown <= 0 &&
      !offRoad;
    input.drift = wantsDrift && Math.abs(steerError) > 0.22 && Math.sign(input.steer) === Math.sign(this.curve);
    if (!input.drift && kart.drifting) this.driftCooldown = 0.7;

    // ---- wedged: spin guard, then a short reverse-out ------------------------
    if (kart.spinTime > 0.05) {
      this.stuckTime = 0;
      this.recover = 0;
      return;
    }
    if (speed < 36) this.stuckTime += dt;
    else this.stuckTime = Math.max(0, this.stuckTime - dt * 3);

    if (this.recover > 0) {
      this.recover -= dt;
      const closeAim = track.pointAt(near.arc + 80);
      const backError = angleDelta(kart.angle, Math.atan2(closeAim.y - kart.y, closeAim.x - kart.x));
      // Once a little distance from the wall with the nose lined up, pull away gently.
      if (this.recover < 0.95 && Math.abs(backError) < 0.3) {
        this.recover = 0;
        input.throttle = 0.45;
        input.steer = clamp(backError * 1.6 - yawRate * 0.5, -1, 1);
        input.drift = false;
        return;
      }
      // Reversing inverts the steering, so negate the command to swing the nose back to the road.
      input.throttle = -1;
      input.steer = clamp(-backError * 2.0 - yawRate * 0.5, -1, 1);
      input.drift = false;
      return;
    }
    if (this.stuckTime > 0.8) {
      this.stuckTime = 0;
      this.recover = 1.45;
      input.throttle = -1;
      input.steer = clamp(-steerError * 2.0, -1, 1);
      input.drift = false;
      return;
    }

    // ---- gentle rubber-banding toward the player -----------------------------
    const player = race.player;
    if (player && player !== kart && !kart.finished) {
      const gap = race.distanceOf(player) - race.distanceOf(kart);
      // Leave a dead zone so the pack launches evenly off the grid and close racing stays honest.
      const raw = gap > 0 ? gap - 260 : gap < 0 ? gap + 260 : 0;
      const band = clamp(raw / 9000, -1, 1);
      kart.topSpeed = this.baseTopSpeed * (1 + band * 0.05);
      kart.accel = this.baseAccel * (1 + clamp(band, 0, 1) * 0.08);
    }

    // ---- items ---------------------------------------------------------------
    this.itemTimer -= dt;
    if (kart.item && this.itemTimer <= 0 && kart.itemRoll <= 0 && this.wantsToUseItem(kart, race)) {
      kart.useItem(race);
      this.itemTimer = 1.1 + this.rng() * 2.4;
    }
  }

  /** Decides whether the held item is worth spending right now. */
  wantsToUseItem(kart, race) {
    const rivals = race.karts.filter((other) => other !== kart);
    const ahead = rivals.filter((other) => {
      const gap = race.distanceOf(other) - race.distanceOf(kart);
      return gap > 0 && gap < 700;
    });
    const behind = rivals.filter((other) => {
      const gap = race.distanceOf(kart) - race.distanceOf(other);
      return gap > 0 && gap < 460;
    });
    switch (kart.item) {
      case 'nitro':
        return Math.abs(this.curve) < 0.3 && kart.speed > 190;
      case 'oil':
        return behind.length > 0 || this.rng() < 0.25;
      case 'bubble':
        return ahead.length > 0;
      case 'shield':
        return ahead.length > 0 && this.rng() < 0.5;
      case 'shock':
        return rivals.some((other) => Math.hypot(other.x - kart.x, other.y - kart.y) < 300);
      case 'magnet':
        return true;
      default:
        return false;
    }
  }
}
