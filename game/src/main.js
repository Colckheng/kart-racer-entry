// main.js — Turbo Tumble GP entry point.
// Owns the canvas, the frame loop and the state machine (title -> grid -> race -> results), reads
// keyboard and mouse input for the player kart, runs the fixed-step race simulation, drives the
// chase camera with lookahead + boost zoom, paints the world, skid marks, speed lines and HUD, and
// stages the four deterministic ?shot= scenes (start, grid, play, finish) used for screenshots.

import { TAU, clamp, damp, makeRng } from './util.js';
import { RaceTrack, WORLD_W, WORLD_H, TOTAL_LAPS } from './track.js';
import { Race } from './race.js';
import { AIDriver } from './ai.js';
import { RACER_PROFILES, KartRacer, drawKart, BOOST_SPEED, MAX_SPEED } from './kart.js';
import { AudioEngine } from './audio.js';
import { drawHUD, drawPauseOverlay } from './hud.js';
import { drawTitleScreen, drawResults, positionDemoKarts } from './scenes.js';

const FIXED_STEP = 1 / 120;
const SHOT_TIMES = { start: 2.45, grid: 1.35, play: 3.7, finish: 2.55 };
const UI_FONT = '"Trebuchet MS", "Segoe UI", Arial, sans-serif';

export class TurboTumbleGame {
  constructor() {
    this.canvas = document.getElementById('game');
    this.ctx = this.canvas.getContext('2d');
    const params = new URLSearchParams(window.location.search);
    this.shot = params.get('shot');
    this.seed = Math.max(1, parseInt(params.get('seed') || '1', 10) || 1);

    this.track = new RaceTrack(11);
    this.track.buildBackground();
    this.audio = new AudioEngine();
    this.demos = RACER_PROFILES.map((profile, i) => new KartRacer(profile, i, i === 0));
    positionDemoKarts(this.demos, this.track, 0);

    this.mode = 'title';
    this.race = null;
    this.paused = false;
    this.clock = 0;
    this.shotDirty = false;
    this.shotReady = false;
    this.titleTime = 0;
    this.resultsTime = 0;
    this.finishDelay = 0;
    this.accumulator = 0;
    this.muteToast = 0;
    this.useItemPressed = false;
    this.keys = new Set();
    this.shotClock = 0;
    this.camX = WORLD_W / 2;
    this.camY = WORLD_H / 2;
    this.zoom = 1;
    this.vignette = null;
    this.vignetteW = 0;
    this.vignetteH = 0;

    this.w = 1280;
    this.h = 720;
    this.dpr = 1;
    this.resize();
    this.bindInput();
  }

  // ---- window & input ---------------------------------------------------------------------

  resize() {
    this.w = Math.max(320, window.innerWidth || 1280);
    this.h = Math.max(240, window.innerHeight || 720);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.vignette = null;
    if (this.mode === 'race' && this.race) this.updateCamera(0, true);
    // A staged screenshot frame is painted once; a resize clears the canvas, so repaint it then.
    if (this.shot && this.shotReady) this.shotDirty = true;
  }

  bindInput() {
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.autoPause();
    });
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.keys.clear();
        this.autoPause();
      }
    });
    this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  onKeyDown(e) {
    const code = e.code;
    if (code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight' || code === 'Space') {
      e.preventDefault();
    }
    this.audio.unlock();
    if (e.repeat) return;
    this.keys.add(code);
    if (code === 'KeyM') {
      this.toggleMute();
      return;
    }
    if (code === 'Enter' || code === 'NumpadEnter') {
      this.confirm();
      return;
    }
    if (code === 'KeyR') {
      if (this.mode !== 'title') this.startRace();
      return;
    }
    if (code === 'KeyP' || code === 'Escape') {
      this.onPauseKey();
      return;
    }
    if (code === 'KeyE' || code === 'ControlLeft' || code === 'ControlRight') {
      this.useItemPressed = true;
    }
  }

  onPointerDown() {
    this.audio.unlock();
    if (this.mode === 'title' || this.mode === 'results') {
      this.startRace();
      return;
    }
    if (this.paused) {
      this.paused = false;
      return;
    }
    if (this.race && this.race.state === 'racing') this.useItemPressed = true;
  }

  toggleMute() {
    this.audio.toggleMute();
    this.muteToast = 1.7;
  }

  /** Enter: start a race from the title screen or results table. */
  confirm() {
    if (this.mode === 'title' || this.mode === 'results') this.startRace();
  }

  /** P / Esc: pause or resume mid-race, or leave the results table for the title screen. */
  onPauseKey() {
    if (this.mode === 'results') {
      this.goTitle();
      return;
    }
    if (this.mode !== 'race' || !this.race) return;
    if (this.paused) {
      this.paused = false;
      return;
    }
    if (this.race.state === 'grid' || this.race.state === 'racing') this.paused = true;
  }

  autoPause() {
    if (this.mode === 'race' && this.race && !this.paused && (this.race.state === 'grid' || this.race.state === 'racing')) {
      this.paused = true;
    }
  }

  // ---- state machine ----------------------------------------------------------------------

  startRace() {
    this.race = new Race(this.track, this.seed, this.audio);
    this.mode = 'race';
    this.paused = false;
    this.finishDelay = 0;
    this.accumulator = 0;
    this.useItemPressed = false;
    this.shotCamAhead = null;
    this.shotZoom = 0;
    this.keys.clear();
    this.updateCamera(0, true);
  }

  goTitle() {
    this.mode = 'title';
    this.race = null;
    this.paused = false;
    this.resultsTime = 0;
    this.titleTime = 0;
    this.keys.clear();
    positionDemoKarts(this.demos, this.track, 0);
  }

  showResults() {
    this.mode = 'results';
    this.resultsTime = 0;
    this.paused = false;
    this.keys.clear();
  }

  // ---- simulation -------------------------------------------------------------------------

  update(dt) {
    this.clock += dt;
    if (this.muteToast > 0) this.muteToast = Math.max(0, this.muteToast - dt);

    if (this.mode === 'title') {
      this.titleTime += dt;
      positionDemoKarts(this.demos, this.track, this.titleTime);
      this.audio.updateEngine(0, false, false, false);
      return;
    }
    if (this.mode === 'results') {
      this.resultsTime += dt;
      this.audio.updateEngine(0, false, false, false);
      return;
    }
    const race = this.race;
    if (!race) return;
    if (this.paused) {
      this.audio.updateEngine(0, false, false, false);
      return;
    }

    this.readPlayerInput();
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= FIXED_STEP && steps < 14) {
      this.stepRace(FIXED_STEP);
      this.accumulator -= FIXED_STEP;
      steps++;
    }
    if (steps >= 14) this.accumulator = 0;
    this.updateCamera(dt, false);

    const p = race.player;
    const racing = race.state === 'racing';
    this.audio.updateEngine(
      clamp(Math.abs(p.speed) / BOOST_SPEED, 0, 1),
      p.boostTime > 0,
      p.surface === 'gravel' || p.surface === 'grass',
      racing,
    );

    if (race.state === 'finished') {
      this.finishDelay += dt;
      if (this.finishDelay > 1.3) this.showResults();
    }
  }

  /** Translates held keys into throttle / steer / drift for the player kart. */
  readPlayerInput() {
    const k = this.keys;
    const p = this.race.player;
    let throttle = 0;
    let steer = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) throttle += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) throttle -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) steer += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) steer -= 1;
    p.input.throttle = throttle;
    p.input.steer = steer;
    p.input.drift = k.has('ShiftLeft') || k.has('ShiftRight') || k.has('Space');
  }

  stepRace(dt) {
    const race = this.race;
    if (this.useItemPressed) {
      this.useItemPressed = false;
      if (race.state === 'racing' && !this.paused) race.player.useItem(race);
    }
    race.update(dt);
  }

  // ---- chase camera -----------------------------------------------------------------------

  baseZoom() {
    return Math.max(this.w / 1060, this.h / 620);
  }

  updateCamera(dt, snap = false) {
    const race = this.race;
    if (!race) return;
    const p = race.player;
    const near = p.near || this.track.nearest(p.x, p.y);
    const zBase = this.baseZoom();
    let zoom = zBase;
    let tx = p.x;
    let ty = p.y;

    if (race.state === 'grid') {
      // Frame the whole eight-kart grid in the lower half, under the start gantry.
      let cx = 0;
      let cy = 0;
      for (const kart of race.karts) {
        cx += kart.x;
        cy += kart.y;
      }
      cx /= race.karts.length;
      cy /= race.karts.length;
      tx = cx - near.tx * 100;
      ty = cy - near.ty * 100;
      zoom = zBase * 0.9;
    } else {
      const boost = clamp(p.boostTime / 1.2, 0, 1);
      const speedRatio = clamp(Math.abs(p.speed) / BOOST_SPEED, 0, 1);
      zoom = zBase * (1 - boost * 0.1) * (1 - speedRatio * 0.04);
      const dirX = Math.cos(p.angle) * 0.58 + near.tx * 0.42;
      const dirY = Math.sin(p.angle) * 0.58 + near.ty * 0.42;
      const ahead = this.shotCamAhead != null ? this.shotCamAhead : 76 + Math.abs(p.speed) * 0.055;
      tx = p.x + dirX * ahead;
      ty = p.y + dirY * ahead;
      if (this.shotZoom) zoom = zBase * this.shotZoom;
    }

    const halfW = this.w / (2 * zoom);
    const halfH = this.h / (2 * zoom);
    const slackX = 150;
    const slackY = 130;
    tx = clamp(tx, halfW - slackX, Math.max(halfW - slackX, WORLD_W - halfW + slackX));
    ty = clamp(ty, halfH - slackY, Math.max(halfH - slackY, WORLD_H - halfH + slackY));

    if (snap) {
      this.camX = tx;
      this.camY = ty;
      this.zoom = zoom;
    } else {
      this.camX = damp(this.camX, tx, 5.0, dt);
      this.camY = damp(this.camY, ty, 5.0, dt);
      this.zoom = damp(this.zoom, zoom, 3.6, dt);
    }
  }

  // ---- rendering --------------------------------------------------------------------------

  render(time) {
    const { ctx, w, h, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    if (this.mode === 'title') {
      drawTitleScreen(ctx, { track: this.track, demos: this.demos, w, h, time: this.titleTime });
    } else if (this.mode === 'results') {
      drawResults(ctx, { race: this.race, w, h, time: this.resultsTime });
    } else {
      this.renderRace(time);
    }

    if (this.muteToast > 0) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      drawMuteToast(ctx, w, this.audio.muted ? 'SOUND MUTED  ·  M' : 'SOUND ON  ·  M', this.muteToast);
    }
  }

  renderRace(time) {
    const { ctx, w, h, dpr } = this;
    const race = this.race;
    if (!race) return;

    // Backdrop in case anything is ever uncovered.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#358943';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    // ---- world space ----
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const shake = clamp(race.screenShake * 2.4, 0, 1) * 9;
    const shakeX = Math.sin(time * 93.1) * shake;
    const shakeY = Math.cos(time * 71.7) * shake;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    ctx.translate(w / 2 + shakeX, h / 2 + shakeY);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.camX, -this.camY);

    const halfW = w / (2 * this.zoom) + 24;
    const halfH = h / (2 * this.zoom) + 24;
    drawTrackSlice(ctx, this.track.layer, this.camX - halfW, this.camY - halfH, this.camX + halfW, this.camY + halfH);
    drawSkidMarks(ctx, race.skids);
    race.items.drawGround(ctx, time);
    for (const kart of depthSortedKarts(race.karts)) drawKart(ctx, kart, time);
    race.items.drawAir(ctx, time);
    ctx.restore();

    // ---- screen space feedback ----
    const p = race.player;
    const boost = race.state === 'grid' ? 0 : clamp(p.boostTime / 0.9, 0, 1);
    const speedRatio = clamp(Math.abs(p.speed) / MAX_SPEED, 0, 1);
    const driftCharge = p.drifting ? clamp(p.driftCharge / 1.1, 0, 1) : 0;
    drawSpeedLines(ctx, w, h, time, boost * 0.95 + Math.max(0, speedRatio - 0.86) * 1.6);
    drawBoostGlow(ctx, w, h, boost, driftCharge);
    this.drawVignette();

    // ---- HUD ----
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    drawHUD(ctx, race, w, h, time, {});
    if (this.paused) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawPauseOverlay(ctx, w, h);
    }
  }

  drawVignette() {
    const { ctx, w, h } = this;
    if (!this.vignette || this.vignetteW !== w || this.vignetteH !== h) {
      const g = ctx.createRadialGradient(w / 2, h * 0.5, Math.min(w, h) * 0.38, w / 2, h * 0.5, Math.max(w, h) * 0.74);
      g.addColorStop(0, 'rgba(4, 10, 18, 0)');
      g.addColorStop(0.72, 'rgba(4, 10, 18, 0.16)');
      g.addColorStop(1, 'rgba(3, 7, 14, 0.5)');
      this.vignette = g;
      this.vignetteW = w;
      this.vignetteH = h;
    }
    ctx.save();
    ctx.fillStyle = this.vignette;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // ---- deterministic screenshot scenes ----------------------------------------------------

  renderShot(shot) {
    const time = SHOT_TIMES[shot] || 2.2;
    this.shotClock = time;
    this.clock = time;
    if (shot === 'grid') {
      this.startRace();
      this.race.countdown = 1.62;
      this.race.banner.timer = 0;
      this.updateCamera(0, true);
    } else if (shot === 'play') {
      this.stageMidRaceScene();
      this.updateCamera(0, true);
    } else if (shot === 'finish') {
      this.stageFinishScene();
    } else {
      this.mode = 'title';
      this.titleTime = time;
      positionDemoKarts(this.demos, this.track, time);
    }
    this.render(time);
  }

  /**
   * Mid-race hero frame: a tight eight-kart pack sweeping out of the long left-hand bend into the
   * back straight on lap 2, with a fresh Nitro Boost and drift sparks on the player, a Bubble Shield
   * and an Oil Slick in the pack, a homing bubble in flight and an item box spinning ahead.
   */
  stageMidRaceScene() {
    this.startRace();
    const race = this.race;
    const track = this.track;
    const L = track.length;
    const playerS = L * 0.405;

    // Frame the pack in the center with clean road below, item boxes ahead and the HUD clear.
    this.shotCamAhead = -4;
    this.shotZoom = 0.93;
    const layout = [
      { kart: 1, rel: 108, lat: -42, yaw: -0.03, speed: 462, lap: 36.72 },
      { kart: 2, rel: 64, lat: 46, yaw: 0.03, speed: 458, lap: 36.98 },
      { kart: 3, rel: -7, lat: 58, yaw: 0.05, speed: 448, lap: 37.15 },
      { kart: 0, rel: 0, lat: 0, yaw: 0.07, speed: 440, lap: 37.42 },
      { kart: 4, rel: -18, lat: -58, yaw: -0.04, speed: 442, lap: 37.57 },
      { kart: 5, rel: -76, lat: 52, yaw: 0.04, speed: 438, lap: 37.72 },
      { kart: 6, rel: -116, lat: -48, yaw: -0.05, speed: 434, lap: 37.88 },
      { kart: 7, rel: -146, lat: 38, yaw: 0.03, speed: 432, lap: 38.04 },
    ];

    race.state = 'racing';
    race.time = 47.15;
    race.countdown = 0;
    race.goFlash = 0;
    race.banner = { text: 'LAP 2 / 3', timer: 1.15, max: 1.6, color: '#9ef3ff' };
    race.screenShake = 0;
    race.thudCooldown = 0;
    race.finishOrder = [];
    race.skids.length = 0;

    // Park the item boxes while the pack rolls so nobody collects one mid-warmup.
    for (const box of race.items.boxes) {
      box.active = false;
      box.respawn = 999;
    }

    // Let the pack drive for a beat with the player on a temporary autopilot so every kart is
    // sitting on a natural racing line with real steering, exhaust and skid marks.
    race.drivers[0] = new AIDriver(race.player, 0, this.seed * 53 + 11);
    const warmup = Math.round(0.75 * 120);
    for (let i = 0; i < warmup; i++) race.update(1 / 120);
    race.drivers[0] = null;

    // Re-stage the pack cleanly around where the player ended up after the warmup: center
    // the frame with the player and surrounding pack in the middle, clear space below, and item
    // boxes visible ahead.
    const baseS = track.nearest(race.player.x, race.player.y).s;

    for (const row of layout) {
      const kart = race.karts[row.kart];
      const pos = track.pointAt(baseS + row.rel, row.lat);
      kart.placeAt(pos.x, pos.y, pos.angle + row.yaw);
      const near = track.nearest(pos.x, pos.y);
      kart.near = near;
      kart.hint = near.index;
      kart.lastArc = near.arc;
      kart.lap = 2;
      kart.checkpoints = [true, true, true, true];
      kart.lapTimes = [row.lap];
      kart.lastLap = row.lap;
      kart.bestLap = row.lap;
      kart.lapStart = 37.42;
      kart.speed = row.speed;
      kart.item = null;
      kart.itemRoll = 0;
      kart.finished = false;
      kart.spinTime = 0;
      kart.boostTime = 0;
      kart.shieldTime = 0;
      kart.magnetTime = 0;
      kart.drifting = false;
      kart.driftCharge = 0;
      kart.driftDir = 0;
      kart.invulnTime = 0;
      kart.stunTime = 0;
      kart.steer = 0;
      kart.wheelAngle = 0;
      kart.particles.length = 0;
    }

    race.time = 47.15;
    race.state = 'racing';
    race.items.oils.length = 0;
    race.items.bubbles.length = 0;
    race.items.rings.length = 0;
    race.items.pops.length = 0;

    // Stage the hazards: rivals holding items, a Bubble Shield on the green kart beside the
    // player, and two active item boxes spinning ahead of the pack.
    race.karts[1].item = 'nitro';
    race.karts[3].item = 'magnet';
    race.karts[5].item = 'oil';
    race.items.use(race.karts[4], 'shield', race);
    race.items.pops.length = 0;

    const boxA = race.items.boxes[3];
    const boxB = race.items.boxes[4];
    const boxAPos = track.pointAt(baseS + 162, -74);
    const boxBPos = track.pointAt(baseS + 120, 74);
    for (const [box, pos] of [[boxA, boxAPos], [boxB, boxBPos]]) {
      box.active = true;
      box.respawn = 0;
      box.pop = 0.7;
      box.x = pos.x;
      box.y = pos.y;
      box.homeX = pos.x;
      box.homeY = pos.y;
    }

    // The hero frame: player mid-drift on a fresh Nitro Boost, threading the pack in 3rd place.
    const p = race.player;
    p.drifting = true;
    p.driftDir = 1;
    p.driftCharge = 0.04;
    p.boostTime = 1.35;
    p.speed = Math.max(p.speed, 566);
    p.surface = 'road';
    p.steer = 0.24;
    p.wheelAngle = 0.22;
    p.item = 'nitro';
    p.itemRoll = 0;
    p.itemDelayTimer = 0;
    for (let i = 0; i < 7; i++) p.spawnExhaust(1.6);
    for (let i = 0; i < 9; i++) p.spawnDriftSmoke();
    race.rankKarts();
  }

  /** Results / podium frame: the player wins a tight three-lap race ahead of seven rivals. */
  stageFinishScene() {
    const race = new Race(this.track, this.seed, null);
    this.race = race;
    const order = [0, 2, 1, 4, 3, 6, 5, 7];
    const times = [112.48, 113.1, 114.43, 115.89, 117.28, 118.75, 120.43, 122.12];
    const bests = [36.42, 36.58, 36.91, 37.05, 37.3, 37.12, 37.66, 37.84];

    race.state = 'finished';
    race.time = times[0];
    race.laps = TOTAL_LAPS;
    race.results = order.map((idx, i) => {
      const kart = race.karts[idx];
      kart.rank = i + 1;
      kart.finished = true;
      kart.finishTime = times[i];
      kart.bestLap = bests[i];
      kart.lastLap = bests[i];
      kart.lap = race.laps + 1;
      kart.finished = true;
      return {
        kart,
        name: kart.name,
        color: kart.color,
        accent: kart.accent,
        number: kart.number,
        isPlayer: kart.isPlayer,
        time: times[i],
        best: bests[i],
        rank: i + 1,
      };
    });
    race.finishOrder = order.map((i) => race.karts[i]);
    race.playerFinished = true;
    race.playerTime = times[0];
    race.banner = { text: 'FINISH!', timer: 1.4, max: 1.6, color: '#ffd166' };

    this.mode = 'results';
    this.paused = false;
    this.resultsTime = SHOT_TIMES.finish;
  }
}

// ---- painting helpers -----------------------------------------------------------------------

/** Draws the painted track layer, stretching its edge pixels into any margin past the world. */
function drawTrackSlice(ctx, layer, vx0, vy0, vx1, vy1) {
  const x0 = Math.max(0, vx0);
  const y0 = Math.max(0, vy0);
  const x1 = Math.min(WORLD_W, vx1);
  const y1 = Math.min(WORLD_H, vy1);
  if (x1 <= x0 || y1 <= y0) return;
  const sw = x1 - x0;
  const sh = y1 - y0;
  ctx.drawImage(layer, x0, y0, sw, sh, x0, y0, sw, sh);
  if (vx0 < 0) ctx.drawImage(layer, 0, y0, 1, sh, vx0, y0, -vx0, sh);
  if (vx1 > WORLD_W) ctx.drawImage(layer, WORLD_W - 1, y0, 1, sh, WORLD_W, y0, vx1 - WORLD_W, sh);
  if (vy0 < 0) ctx.drawImage(layer, x0, 0, sw, 1, x0, vy0, sw, -vy0);
  if (vy1 > WORLD_H) ctx.drawImage(layer, x0, WORLD_H - 1, sw, 1, x0, WORLD_H, sw, vy1 - WORLD_H);
}

function drawSkidMarks(ctx, skids) {
  if (!skids || skids.length === 0) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = 6.4;
  for (const sk of skids) {
    const fade = clamp(sk.life / (sk.max || 7), 0, 1);
    ctx.strokeStyle = `rgba(20, 17, 22, ${(0.42 * fade).toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(sk.x1, sk.y1);
    ctx.lineTo(sk.x2, sk.y2);
    ctx.stroke();
  }
  ctx.restore();
}

function depthSortedKarts(karts) {
  return karts.slice().sort((a, b) => a.y - b.y);
}

/** Radial speed streaks that rush outward from the vanishing point while boosting or flat out. */
function drawSpeedLines(ctx, w, h, time, intensity) {
  const power = clamp(intensity, 0, 1.4);
  if (power <= 0.03) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  const rng = makeRng(90210);
  const cx = w / 2;
  const cy = h * 0.56;
  const count = Math.floor(14 + power * 28);
  for (let i = 0; i < count; i++) {
    const a = rng() * TAU;
    const r0 = 0.42 + rng() * 0.36;
    const len = 50 + rng() * 170;
    const speed = 1.6 + rng() * 2.6;
    const phase = rng();
    const warm = rng();
    const width = 1.2 + rng() * 2.4;
    const cycle = (phase + time * speed) % 1;
    const grow = 0.55 + cycle * 0.75;
    const r = r0 * Math.max(w, h) * 0.78 * grow;
    const alpha = (0.1 + 0.24 * power) * (1 - Math.abs(cycle - 0.55) * 1.6) * Math.min(1, power);
    if (alpha <= 0.005) continue;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    ctx.strokeStyle = warm > 0.45
      ? `rgba(255, 244, 214, ${alpha.toFixed(3)})`
      : `rgba(255, 168, 72, ${alpha.toFixed(3)})`;
    ctx.lineWidth = width;
    const reach = r + len * (0.7 + power * 0.5);
    ctx.beginPath();
    ctx.moveTo(cx + cos * r, cy + sin * r * 0.62);
    ctx.lineTo(cx + cos * reach, cy + sin * reach * 0.62);
    ctx.stroke();
  }
  ctx.restore();
}

/** Warm edge glow while boosting, cool rim while a drift is charged. */
function drawBoostGlow(ctx, w, h, boost, driftCharge) {
  if (boost <= 0.02 && driftCharge <= 0.25) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const cx = w / 2;
  const cy = h * 0.56;
  if (boost > 0.02) {
    const g = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.28, cx, cy, Math.max(w, h) * 0.72);
    g.addColorStop(0, 'rgba(255, 140, 30, 0)');
    g.addColorStop(0.72, `rgba(255, 132, 34, ${(0.07 * boost).toFixed(3)})`);
    g.addColorStop(1, `rgba(255, 196, 80, ${(0.28 * boost).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  if (driftCharge > 0.25) {
    const a = (driftCharge - 0.25) * 0.26;
    const g = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.4, cx, cy, Math.max(w, h) * 0.7);
    g.addColorStop(0, 'rgba(120, 220, 255, 0)');
    g.addColorStop(1, `rgba(120, 220, 255, ${a.toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

function drawMuteToast(ctx, w, text, life) {
  const alpha = clamp(life / 0.4, 0, 1);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `800 14px ${UI_FONT}`;
  const tw = ctx.measureText(text).width + 36;
  const x = w - tw - 18;
  const y = 18;
  ctx.fillStyle = 'rgba(6, 11, 20, 0.84)';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, tw, 34, 17);
  else ctx.rect(x, y, tw, 34);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#fff3d6';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + tw / 2, y + 18);
  ctx.restore();
}

// ---- boot -----------------------------------------------------------------------------------

const game = new TurboTumbleGame();
window.turboTumbleGame = game;

if (game.shot) {
  // Screenshot mode: paint one deterministic, fully staged frame immediately and hold it. The
  // staging is seeded and time-fixed, so repainting after a canvas-clearing resize reproduces
  // the very same frame.
  game.renderShot(game.shot);
  game.shotReady = true;
  const holdShotFrame = () => {
    if (game.shot && game.shotDirty) {
      game.shotDirty = false;
      game.renderShot(game.shot);
    }
    requestAnimationFrame(holdShotFrame);
  };
  requestAnimationFrame(holdShotFrame);
} else {
  let last = performance.now();
  const frame = (now) => {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    game.update(dt);
    game.render(game.clock);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  window.addEventListener('load', () => game.resize());
}
