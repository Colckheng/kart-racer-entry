// race.js — one complete race: eight karts, the countdown, lap counting, live ranking, kart-to-kart
// bumps, boost pads, skid marks, the item system, the finish line and the results table. The race
// owns the simulation; the camera, input and painting live in main.js and the HUD modules.

import { KartRacer, RACER_PROFILES, MAX_SPEED } from './kart.js';
import { AIDriver } from './ai.js';
import { ItemSystem } from './items.js';
import { TOTAL_LAPS, HALF_WIDTH } from './track.js';
import { clamp, makeRng, wrapAngle } from './util.js';

const CHECKPOINT_COUNT = 4;

export class Race {
  constructor(track, seed = 1, audio = null) {
    this.track = track;
    this.seed = seed;
    this.audio = audio;
    this.laps = TOTAL_LAPS;
    this.rng = makeRng(seed * 7919 + 23);

    this.karts = RACER_PROFILES.map((profile, i) => new KartRacer(profile, i, i === 0));
    this.player = this.karts[0];
    this.drivers = this.karts.map((kart, i) => (i === 0 ? null : new AIDriver(kart, i, seed)));
    this.items = new ItemSystem(track, seed);

    this.state = 'grid';
    this.time = 0;
    this.countdown = 3.3;
    this.goFlash = 0;
    this.finishOrder = [];
    this.results = [];
    this.playerTime = 0;
    this.playerFinished = false;
    this.banner = { text: '', timer: 0, max: 1, color: '#ffffff' };
    this.skids = [];
    this.screenShake = 0;
    this.thudCooldown = 0;
    this.standings = this.karts.slice();

    this.player.onImpact = (strength, kind) => {
      if (this.thudCooldown > 0) return;
      this.thudCooldown = 0.18;
      this.screenShake = Math.max(this.screenShake, 0.22 * strength);
      if (kind === 'wall') this.audio?.thud();
    };

    this.placeOnGrid();
    this.rankKarts();
  }

  /** Lays the seven rivals out on the front seven grid slots and puts the player at the back. */
  placeOnGrid() {
    const slots = this.track.gridSlots;
    // Rivals whose preferred line is on the left start from the left column and vice versa, so
    // nobody has to cut across the whole grid on the launch.
    const rivals = this.karts.slice(1);
    const left = rivals.filter((kart) => kart.lineBias <= 0);
    const right = rivals.filter((kart) => kart.lineBias > 0);
    const order = [];
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      if (left[i]) order.push(left[i]);
      if (right[i]) order.push(right[i]);
    }
    order.push(this.player);
    order.forEach((kart, i) => {
      const slot = slots[i % slots.length];
      kart.placeAt(slot.x, slot.y, slot.angle);
      const near = this.track.nearest(slot.x, slot.y);
      kart.near = near;
      kart.hint = near.index;
      kart.lastArc = near.arc;
      kart.lap = 1;
      kart.checkpoints = new Array(CHECKPOINT_COUNT).fill(false);
      kart.lapTimes = [];
      kart.lapStart = 0;
      kart.rank = i + 1;
    });
  }

  /**
   * How far a kart has travelled around the circuit, in world units. Karts sitting on the grid
   * before the start line are still on "lap 1" but behind the line, so their distance is negative
   * until they first cross it — that keeps the grid ordering honest before the lights go green.
   */
  distanceOf(kart) {
    const L = this.track.length;
    if (kart.finished) return this.laps * L + 100000 - this.finishOrder.indexOf(kart) * 10;
    const arc = kart.near ? kart.near.arc : 0;
    const preStart = kart.lap === 1 && arc > L * 0.5 && !kart.checkpoints.some(Boolean);
    return (kart.lap - 1) * L + (preStart ? arc - L : arc);
  }

  /** The kart directly ahead of `kart` in the running order (null for the leader). */
  kartAhead(kart) {
    const i = this.standings.indexOf(kart);
    if (i <= 0) return null;
    return this.standings[i - 1];
  }

  rankKarts() {
    this.standings = this.karts
      .slice()
      .sort((a, b) => this.distanceOf(b) - this.distanceOf(a));
    this.standings.forEach((kart, i) => {
      kart.rank = i + 1;
    });
  }

  // ---- simulation -------------------------------------------------------------------------

  update(dt) {
    if (this.state === 'grid') {
      this.updateCountdown(dt);
      return;
    }
    if (this.state !== 'racing') return;

    this.time += dt;
    this.goFlash = Math.max(0, this.goFlash - dt);
    this.thudCooldown = Math.max(0, this.thudCooldown - dt);
    this.screenShake = Math.max(0, this.screenShake - dt * 2.2);
    this.banner.timer = Math.max(0, this.banner.timer - dt);

    for (const driver of this.drivers) if (driver) driver.update(dt, this, this.time);
    for (const kart of this.karts) {
      kart.update(dt, this.track, this.time, this);
      if (kart.itemRoll > 0) kart.itemRoll = Math.max(0, kart.itemRoll - dt * 1.7);
      if (kart.itemDelayTimer > 0) kart.itemDelayTimer = Math.max(0, kart.itemDelayTimer - dt);
    }

    this.items.update(dt, this.time, this);
    this.applyBoostPads();
    this.collideKarts();
    this.recordSkidMarks(dt);
    this.rankKarts();
    this.checkFinishes();
    this.updateSkids(dt);
  }

  updateCountdown(dt) {
    const before = Math.ceil(this.countdown);
    this.countdown = Math.max(0, this.countdown - dt);
    const after = Math.ceil(this.countdown);
    if (after !== before && after >= 1 && after <= 3) {
      this.audio?.countdownBeep(after === 1);
      this.rankKarts();
    }
    if (this.countdown <= 0) {
      this.state = 'racing';
      this.time = 0;
      this.goFlash = 1.1;
      for (const kart of this.karts) kart.lapStart = 0;
      this.audio?.go();
      this.setBanner('GO!', 1.0, '#7cffb2');
    }
  }

  setBanner(text, seconds, color) {
    this.banner = { text, timer: seconds, max: seconds, color };
  }

  checkFinishes() {
    for (const kart of this.karts) {
      if (kart.finished) continue;
      if (kart.lap > this.laps) {
        kart.finish(this, this.time);
        if (kart.isPlayer) this.onPlayerFinish();
      }
    }
  }

  onPlayerFinish() {
    this.state = 'finished';
    this.playerFinished = true;
    this.playerTime = this.player.finishTime;
    this.buildResults();
    this.audio?.finish();
  }

  /** Builds the final classification. Rivals still on track get a projected finish time. */
  buildResults() {
    const L = this.track.length;
    const rows = this.karts.map((kart) => {
      let total = kart.finished ? kart.finishTime : 0;
      if (!kart.finished) {
        const done = Math.max(80, this.distanceOf(kart));
        const avg = done / Math.max(1, this.time);
        const remaining = this.laps * L - done;
        total = this.time + Math.max(0.5, remaining / Math.max(140, avg));
      }
      return {
        kart,
        name: kart.name,
        color: kart.color,
        accent: kart.accent,
        number: kart.number,
        isPlayer: kart.isPlayer,
        time: total,
        best: kart.bestLap,
        rank: 0,
      };
    });
    rows.sort((a, b) => a.time - b.time || (a.isPlayer ? -1 : 1));
    rows.forEach((row, i) => {
      row.rank = i + 1;
      row.kart.rank = i + 1;
    });
    this.results = rows;
  }

  onLap(kart) {
    if (kart.lap > this.laps) return;
    if (kart.isPlayer) {
      const final = kart.lap === this.laps;
      const text = final ? 'FINAL LAP!' : `LAP ${Math.min(kart.lap, this.laps)} / ${this.laps}`;
      this.setBanner(text, final ? 1.9 : 1.6, final ? '#ffd166' : '#9ef3ff');
      if (final) this.audio?.finalLap();
      else this.audio?.lap();
    }
  }

  useItem(kart, id) {
    this.items.use(kart, id, this);
  }

  // ---- collisions & boosts ----------------------------------------------------------------

  collideKarts() {
    const list = this.karts;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d > 42) continue;
        if (d < 0.001) {
          dx = 1;
          dy = 0;
          d = 1;
        }
        const nx = dx / d;
        const ny = dy / d;
        const push = (42 - d) * 0.5;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;

        const bumpY = ny;
        const bumpX = nx;
        // One moderate speed loss per fresh contact: bleeding speed every physics step would
        // turn a tight pack into a pile-up within seconds.
        if (a.bumpCooldown <= 0) {
          a.speed *= 0.9;
          a.bumpCooldown = 0.32;
        }
        if (b.bumpCooldown <= 0) {
          b.speed *= 0.9;
          b.bumpCooldown = 0.32;
        }
        a.angle = wrapAngle(a.angle + (bumpX * Math.sin(a.angle) - bumpY * Math.cos(a.angle)) * 0.014);
        b.angle = wrapAngle(b.angle + (bumpX * Math.sin(b.angle) - bumpY * Math.cos(b.angle)) * 0.014);
        if (a.isPlayer || b.isPlayer) {
          this.screenShake = Math.max(this.screenShake, 0.16);
          if (this.thudCooldown <= 0) {
            this.thudCooldown = 0.24;
            this.audio?.thud();
          }
        }
        a.spawnWallSparks?.(a.x + nx * 18, a.y + ny * 18, Math.atan2(-ny, -nx), 3);
      }
    }
  }

  applyBoostPads() {
    for (const kart of this.karts) {
      if (kart.boostTime > 0.7) continue;
      for (const pad of this.track.boostPads) {
        const dx = kart.x - pad.x;
        const dy = kart.y - pad.y;
        const cos = Math.cos(pad.angle);
        const sin = Math.sin(pad.angle);
        const along = dx * cos + dy * sin;
        const across = -dx * sin + dy * cos;
        if (Math.abs(along) < pad.halfL && Math.abs(across) < pad.halfW) {
          kart.boostTime = Math.max(kart.boostTime, 1.0);
          kart.spawnExhaust(1.5);
          if (kart.isPlayer) this.audio?.boost();
          break;
        }
      }
    }
  }

  recordSkidMarks(dt) {
    void dt;
    for (const kart of this.karts) {
      const sliding = (kart.drifting && kart.speed > 170) || (kart.boostTime > 0 && kart.speed > 380);
      if (!sliding) {
        kart.skidFrom = null;
        continue;
      }
      const backX = kart.x - Math.cos(kart.angle) * 16;
      const backY = kart.y - Math.sin(kart.angle) * 16;
      if (kart.skidFrom) {
        this.skids.push({ x1: kart.skidFrom.x, y1: kart.skidFrom.y, x2: backX, y2: backY, life: 7, max: 7 });
        if (this.skids.length > 620) this.skids.shift();
      }
      kart.skidFrom = { x: backX, y: backY };
    }
  }

  updateSkids(dt) {
    for (let i = this.skids.length - 1; i >= 0; i--) {
      const skid = this.skids[i];
      skid.life -= dt;
      if (skid.life <= 0) this.skids.splice(i, 1);
    }
  }

  /** Speed borrowed from the kart helper so HUD code can normalise it without importing kart.js. */
  static get maxSpeed() {
    return MAX_SPEED;
  }
}

export { HALF_WIDTH };
