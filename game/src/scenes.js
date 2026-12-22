// scenes.js — the two full-screen scenes outside of racing: the title screen (live demo race
// drifting around a darkened track overview behind the logo) and the results screen (confetti,
// a three-step podium with karts parked on it, and the full eight-row classification table).

import { TAU, clamp, lerp, makeRng, withAlpha, roundRect, formatTime } from './util.js';
import { drawKart, RACER_PROFILES, KartRacer } from './kart.js';
import { WORLD_W, WORLD_H } from './track.js';

const FONT = "'Segoe UI', 'Trebuchet MS', system-ui, sans-serif";

// ---- shared backdrop ------------------------------------------------------------------------

function drawCoverTrack(ctx, track, w, h, time, zoom = 1.12) {
  const s = Math.max(w / WORLD_W, h / WORLD_H) * zoom;
  const dw = WORLD_W * s;
  const dh = WORLD_H * s;
  const ox = (w - dw) / 2 + Math.sin(time * 0.21) * 24;
  const oy = (h - dh) / 2 + Math.cos(time * 0.16) * 16;
  ctx.fillStyle = '#07101a';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(track.layer, 0, 0, WORLD_W, WORLD_H, ox, oy, dw, dh);
  return { s, ox, oy };
}

const CONFETTI_COLORS = ['#ff4d3d', '#ffd166', '#2ee6a8', '#4ec3ff', '#ff5fa2', '#b48cff', '#ffffff', '#ff9d2e'];
const CONFETTI = (() => {
  const rng = makeRng(20261222);
  const pieces = [];
  for (let i = 0; i < 150; i++) {
    pieces.push({
      x: rng(),
      y: rng() * 1.1,
      speed: 55 + rng() * 115,
      sway: 14 + rng() * 34,
      phase: rng() * TAU,
      rot: rng() * TAU,
      vr: (rng() - 0.5) * 7,
      size: 5 + rng() * 7,
      color: CONFETTI_COLORS[Math.floor(rng() * CONFETTI_COLORS.length)],
      ribbon: rng() < 0.35,
    });
  }
  return pieces;
})();

function drawConfetti(ctx, w, h, time, amount = 1) {
  const count = Math.floor(CONFETTI.length * amount);
  ctx.save();
  for (let i = 0; i < count; i++) {
    const p = CONFETTI[i];
    const y = ((p.y + (time * p.speed) / h) % 1.12) * (h + 60) - 30;
    const x = p.x * w + Math.sin(time * 2.2 + p.phase) * p.sway;
    const rot = p.rot + time * p.vr;
    const flip = Math.abs(Math.cos(time * 3 + p.phase));
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = p.color;
    ctx.globalAlpha = 0.92;
    if (p.ribbon) {
      ctx.fillRect(-p.size * 0.32, -p.size * 1.1, p.size * 0.64, p.size * 2.2);
    } else {
      ctx.scale(0.35 + flip * 0.65, 1);
      ctx.fillRect(-p.size * 0.62, -p.size * 0.36, p.size * 1.24, p.size * 0.72);
    }
    ctx.restore();
  }
  ctx.restore();
}

// ---- title screen ---------------------------------------------------------------------------

/** Moves the title-screen demo karts along the spline (pure function of time, deterministic). */
export function positionDemoKarts(demos, track, time) {
  const L = track.length;
  demos.forEach((kart, i) => {
    const arc = (time * 286 + i * (L / 8) + 140) % L;
    const p = track.pointAt(arc);
    const lateral = Math.sin(time * 1.1 + i * 1.9) * 44 + Math.sin(time * 0.5 + i) * 16;
    kart.x = p.x + p.nx * lateral;
    kart.y = p.y + p.ny * lateral;
    kart.angle = Math.atan2(p.ty, p.tx) + Math.cos(time * 1.4 + i * 1.3) * 0.16;
    kart.speed = 310;
    kart.wheelAngle = Math.sin(time * 2.4 + i) * 0.22;
    kart.steer = Math.sin(time * 1.3 + i) * 0.4;
    kart.drifting = i % 3 === 1;
    kart.driftCharge = kart.drifting ? 0.55 : 0;
    kart.boostTime = i % 4 === 0 ? 0.4 : 0;
    kart.shieldTime = i === 5 ? 0.8 : 0;
    kart.spinTime = 0;
    kart.particles.length = 0;
  });
}

export function drawTitleScreen(ctx, { track, demos, w, h, time }) {
  const u = clamp(Math.min(w / 1280, h / 720), 0.62, 1.8);
  ctx.save();
  const fit = drawCoverTrack(ctx, track, w, h, time, 1.16);

  // Demo race in the backdrop's own transform, dimmed slightly so the logo stays readable.
  ctx.save();
  ctx.translate(fit.ox, fit.oy);
  ctx.scale(fit.s, fit.s);
  const sorted = demos.slice().sort((a, b) => a.y - b.y);
  for (const kart of sorted) drawKart(ctx, kart, time);
  ctx.restore();
  ctx.fillStyle = 'rgba(6, 12, 24, 0.34)';
  ctx.fillRect(0, 0, w, h);

  // Vignette.
  const vignette = ctx.createRadialGradient(w * 0.5, h * 0.44, 80 * u, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
  vignette.addColorStop(0, 'rgba(5, 10, 20, 0.12)');
  vignette.addColorStop(0.6, 'rgba(5, 10, 20, 0.6)');
  vignette.addColorStop(1, 'rgba(3, 6, 13, 0.94)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  // Moving light beams.
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 3; i++) {
    const bx = ((time * 26 + i * 480) % (w + 600)) - 300;
    const beam = ctx.createLinearGradient(bx, 0, bx + 190, h);
    beam.addColorStop(0, 'rgba(78, 195, 255, 0)');
    beam.addColorStop(0.5, i === 1 ? 'rgba(255, 160, 80, 0.05)' : 'rgba(78, 195, 255, 0.055)');
    beam.addColorStop(1, 'rgba(78, 195, 255, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(bx, 0);
    ctx.lineTo(bx + 190, 0);
    ctx.lineTo(bx + 420, h);
    ctx.lineTo(bx + 150, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // ---- logo ---------------------------------------------------------------------------------
  const cx = w * 0.5;
  const ly = h * 0.27;
  ctx.save();
  ctx.translate(cx, ly);

  // Swoosh ribbon behind the title.
  const ribbon = ctx.createLinearGradient(-420 * u, 0, 420 * u, 0);
  ribbon.addColorStop(0, 'rgba(255, 77, 61, 0)');
  ribbon.addColorStop(0.2, 'rgba(255, 77, 61, 0.88)');
  ribbon.addColorStop(0.8, 'rgba(255, 157, 46, 0.88)');
  ribbon.addColorStop(1, 'rgba(255, 209, 102, 0)');
  ctx.fillStyle = ribbon;
  ctx.beginPath();
  ctx.moveTo(-470 * u, 12 * u);
  ctx.lineTo(430 * u, -14 * u);
  ctx.lineTo(470 * u, 26 * u);
  ctx.lineTo(-430 * u, 54 * u);
  ctx.closePath();
  ctx.fill();

  ctx.transform(1, 0, -0.17, 1, 0, 0);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `italic 900 ${118 * u}px ${FONT}`;
  const title = 'TURBO TUMBLE';
  // Drop shadow.
  ctx.fillStyle = 'rgba(4, 8, 16, 0.85)';
  ctx.fillText(title, 8 * u, -8 * u + 8 * u);
  // Extruded dark body.
  ctx.lineJoin = 'round';
  ctx.lineWidth = 16 * u;
  ctx.strokeStyle = '#101a2c';
  ctx.strokeText(title, 6 * u, 10 * u);
  ctx.strokeText(title, 0, 0);
  // Face gradient.
  const face = ctx.createLinearGradient(0, -62 * u, 0, 62 * u);
  face.addColorStop(0, '#ffffff');
  face.addColorStop(0.4, '#fff3c4');
  face.addColorStop(0.72, '#ffc247');
  face.addColorStop(1, '#ff7a1a');
  ctx.fillStyle = face;
  ctx.fillText(title, 0, 0);
  ctx.lineWidth = 3 * u;
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.strokeText(title, 0, -2 * u);

  // Second line.
  ctx.font = `italic 900 ${52 * u}px ${FONT}`;
  ctx.lineWidth = 10 * u;
  ctx.strokeStyle = '#0c1424';
  ctx.strokeText('GRAND PRIX', 0, 92 * u);
  const sub = ctx.createLinearGradient(0, 66 * u, 0, 118 * u);
  sub.addColorStop(0, '#d9f7ff');
  sub.addColorStop(1, '#4ec3ff');
  ctx.fillStyle = sub;
  ctx.fillText('GRAND PRIX', 0, 92 * u);
  ctx.restore();

  // GP roundel badge.
  ctx.save();
  ctx.translate(cx + 436 * u, ly + 98 * u);
  ctx.rotate(0.18 + Math.sin(time * 1.4) * 0.04);
  ctx.fillStyle = '#101a2c';
  ctx.beginPath();
  ctx.arc(0, 0, 64 * u, 0, TAU);
  ctx.fill();
  const gold = ctx.createLinearGradient(-50 * u, -50 * u, 50 * u, 50 * u);
  gold.addColorStop(0, '#fff0b0');
  gold.addColorStop(0.5, '#ffb703');
  gold.addColorStop(1, '#ff6d1f');
  ctx.strokeStyle = gold;
  ctx.lineWidth = 7 * u;
  ctx.beginPath();
  ctx.arc(0, 0, 50 * u, 0, TAU);
  ctx.stroke();
  ctx.fillStyle = gold;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `italic 900 ${46 * u}px ${FONT}`;
  ctx.fillText('GP', 0, 3 * u);
  ctx.restore();

  // ---- tagline & prompt ---------------------------------------------------------------------
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${17 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(214, 236, 255, 0.92)';
  const tag = '8  RACERS   ·   3  LAPS   ·   6  ITEMS   ·   ONE  TROPHY';
  ctx.fillText(tag, cx, h * 0.47);

  const pulse = 0.5 + 0.5 * Math.sin(time * 4.2);
  const py = h * 0.6;
  ctx.shadowColor = 'rgba(255, 120, 40, 0.75)';
  ctx.shadowBlur = 22 * u;
  ctx.fillStyle = `rgba(255, 255, 255, ${0.72 + pulse * 0.28})`;
  roundRect(ctx, cx - 286 * u, py - 30 * u, 572 * u, 60 * u, 30 * u);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = `rgba(255, 157, 46, ${0.55 + pulse * 0.45})`;
  ctx.lineWidth = 3 * u;
  ctx.stroke();
  ctx.font = `italic 900 ${27 * u}px ${FONT}`;
  ctx.fillStyle = '#1a1206';
  ctx.fillText('PRESS  ENTER  OR  CLICK  TO  RACE', cx, py + 1 * u);
  ctx.restore();

  // ---- controls card (bottom-left) ------------------------------------------------------------
  const cw = 352 * u;
  const ch = 170 * u;
  const cardX = 34 * u;
  const cardY = h - ch - 30 * u;
  ctx.save();
  ctx.fillStyle = 'rgba(6, 12, 22, 0.72)';
  roundRect(ctx, cardX, cardY, cw, ch, 18 * u);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${12 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(158, 243, 255, 0.9)';
  ctx.fillText('CONTROLS', cardX + 18 * u, cardY + 22 * u);
  const rows = [
    ['W / ↑', 'Accelerate'],
    ['S / ↓', 'Brake · reverse'],
    ['A D / ← →', 'Steer'],
    ['Shift / Space', 'Drift — hold, then release to boost'],
    ['E / Ctrl / Click', 'Use your item'],
    ['P · R · M', 'Pause · Restart · Mute'],
  ];
  rows.forEach(([key, action], i) => {
    const ry = cardY + 46 * u + i * 20.5 * u;
    ctx.font = `800 ${12.5 * u}px ${FONT}`;
    ctx.fillStyle = '#ffd166';
    ctx.fillText(key, cardX + 18 * u, ry);
    ctx.font = `600 ${12.5 * u}px ${FONT}`;
    ctx.fillStyle = 'rgba(232, 240, 252, 0.92)';
    ctx.fillText(action, cardX + 136 * u, ry);
  });
  ctx.restore();

  // ---- track map preview (bottom-right) ------------------------------------------------------
  drawTrackPreview(ctx, track, w - 308 * u, h - 210 * u, 274 * u, 180 * u, u, time);

  // Centre-top badge.
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${12 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(180, 215, 250, 0.72)';
  ctx.fillText('A  TOP-DOWN  KART  RACER  ·  BUILT  FOR  THE  MAKE.FUN  BOUNTY', cx, 28 * u);
  ctx.restore();
  ctx.restore();
}

function drawTrackPreview(ctx, track, x, y, pw, ph, u, time) {
  ctx.save();
  ctx.fillStyle = 'rgba(6, 12, 22, 0.76)';
  roundRect(ctx, x, y, pw, ph, 18 * u);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${11 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(158, 243, 255, 0.9)';
  ctx.fillText('TRACK MAP', x + 16 * u, y + 20 * u);

  const b = track.bounds;
  const bw = b.x1 - b.x0;
  const bh = b.y1 - b.y0;
  const padX = 20 * u;
  const padTop = 36 * u;
  const innerW = pw - padX * 2;
  const innerH = ph - padTop - 16 * u;
  const s = Math.min(innerW / bw, innerH / bh);
  const ox = x + padX + (innerW - bw * s) / 2;
  const oy = y + padTop + (innerH - bh * s) / 2;
  const mx = (wx) => ox + (wx - b.x0) * s;
  const my = (wy) => oy + (wy - b.y0) * s;

  const samples = track.samples;
  const stride = Math.max(1, Math.floor(samples.length / 220));
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < samples.length; i += stride) {
    const px = mx(samples[i].x);
    const py = my(samples[i].y);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 15 * u;
  ctx.stroke();
  ctx.strokeStyle = '#2f3b4c';
  ctx.lineWidth = 10 * u;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.6 * u;
  ctx.setLineDash([4 * u, 5 * u]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Start marker and the boost-pad dots.
  const s0 = samples[0];
  ctx.fillStyle = '#ff4d3d';
  ctx.beginPath();
  ctx.arc(mx(s0.x), my(s0.y), 5 * u, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2 * u;
  ctx.stroke();
  const pulse = 0.5 + 0.5 * Math.sin(time * 5);
  for (const pad of track.boostPads) {
    ctx.fillStyle = `rgba(78, 195, 255, ${0.55 + pulse * 0.4})`;
    ctx.beginPath();
    ctx.arc(mx(pad.x), my(pad.y), 3.2 * u, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

// ---- results screen -------------------------------------------------------------------------

function drawTrophy(ctx, x, y, s, u) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  const gold = ctx.createLinearGradient(-40 * u, -60 * u, 40 * u, 60 * u);
  gold.addColorStop(0, '#fff3c0');
  gold.addColorStop(0.45, '#ffc247');
  gold.addColorStop(1, '#e07b12');
  ctx.strokeStyle = '#1a1206';
  ctx.lineWidth = 6 * u;
  ctx.lineJoin = 'round';
  // Handles.
  ctx.beginPath();
  ctx.arc(-40 * u, -28 * u, 20 * u, Math.PI * 0.55, Math.PI * 1.55);
  ctx.strokeStyle = '#ffb703';
  ctx.lineWidth = 8 * u;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(40 * u, -28 * u, 20 * u, -Math.PI * 0.55, Math.PI * 0.45);
  ctx.stroke();
  // Cup.
  ctx.beginPath();
  ctx.moveTo(-42 * u, -58 * u);
  ctx.lineTo(42 * u, -58 * u);
  ctx.quadraticCurveTo(40 * u, 6 * u, 0, 18 * u);
  ctx.quadraticCurveTo(-40 * u, 6 * u, -42 * u, -58 * u);
  ctx.closePath();
  ctx.fillStyle = gold;
  ctx.fill();
  ctx.strokeStyle = '#1a1206';
  ctx.lineWidth = 5 * u;
  ctx.stroke();
  // Stem and base.
  ctx.fillStyle = gold;
  roundRect(ctx, -8 * u, 16 * u, 16 * u, 22 * u, 4 * u);
  ctx.fill();
  ctx.stroke();
  roundRect(ctx, -32 * u, 36 * u, 64 * u, 14 * u, 5 * u);
  ctx.fill();
  ctx.stroke();
  roundRect(ctx, -42 * u, 48 * u, 84 * u, 14 * u, 5 * u);
  ctx.fill();
  ctx.stroke();
  // Shine and star.
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.beginPath();
  ctx.ellipse(-20 * u, -34 * u, 6 * u, 18 * u, 0.2, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#fffbe6';
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU - Math.PI / 2;
    const r = i % 2 === 0 ? 15 * u : 6.5 * u;
    const px = Math.cos(a) * r;
    const py = -24 * u + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawResults(ctx, { race, w, h, time }) {
  const u = clamp(Math.min(w / 1280, h / 720), 0.62, 1.8);
  const results = race.results;
  if (!results || results.length < 8) return;

  ctx.save();
  drawCoverTrack(ctx, race.track, w, h, time * 0.25, 1.2);
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(6, 11, 22, 0.8)');
  shade.addColorStop(0.45, 'rgba(8, 14, 26, 0.86)');
  shade.addColorStop(1, 'rgba(4, 8, 16, 0.95)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
  // Warm spotlights.
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 3; i++) {
    const sx = w * (0.16 + i * 0.14);
    const beam = ctx.createLinearGradient(sx, 0, sx + 60, h);
    beam.addColorStop(0, 'rgba(255, 200, 90, 0.16)');
    beam.addColorStop(1, 'rgba(255, 200, 90, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(sx - 60 * u, 0);
    ctx.lineTo(sx + 60 * u, 0);
    ctx.lineTo(sx + 240 * u, h);
    ctx.lineTo(sx + 60 * u, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // ---- heading ------------------------------------------------------------------------------
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `italic 900 ${54 * u}px ${FONT}`;
  ctx.lineWidth = 10 * u;
  ctx.strokeStyle = 'rgba(5, 9, 18, 0.9)';
  ctx.strokeText('RACE RESULTS', w / 2, 52 * u);
  const head = ctx.createLinearGradient(0, 24 * u, 0, 80 * u);
  head.addColorStop(0, '#ffffff');
  head.addColorStop(1, '#ffc247');
  ctx.fillStyle = head;
  ctx.fillText('RACE RESULTS', w / 2, 52 * u);
  ctx.font = `800 ${13 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(200, 226, 255, 0.85)';
  ctx.fillText('TURBO TUMBLE CIRCUIT   ·   3 LAPS   ·   8 KARTS', w / 2, 92 * u);

  // ---- podium (left) ------------------------------------------------------------------------
  const podiumCx = w * 0.255;
  const baseY = h - 96 * u;
  const steps = [
    { row: results[1], cx: podiumCx - 168 * u, blockH: 92 * u, blockW: 150 * u, color: '#cfd8e3', deep: '#7d8a9c' },
    { row: results[0], cx: podiumCx, blockH: 148 * u, blockW: 170 * u, color: '#ffd166', deep: '#c97a12' },
    { row: results[2], cx: podiumCx + 168 * u, blockH: 66 * u, blockW: 150 * u, color: '#e29a5c', deep: '#9c5a2a' },
  ];

  // Champion banner above the podium.
  const champ = results[0];
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${13 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(255, 209, 102, 0.9)';
  ctx.fillText('C H A M P I O N', podiumCx, 134 * u);
  ctx.font = `italic 900 ${40 * u}px ${FONT}`;
  ctx.lineWidth = 8 * u;
  ctx.strokeStyle = 'rgba(5, 9, 18, 0.9)';
  ctx.strokeText(champ.name.toUpperCase(), podiumCx, 172 * u);
  ctx.fillStyle = champ.isPlayer ? '#ffd166' : '#ffffff';
  ctx.fillText(champ.name.toUpperCase(), podiumCx, 172 * u);
  drawTrophy(ctx, podiumCx, 266 * u, 1.05 * u, u * 1.05);
  ctx.restore();

  for (const step of steps) {
    const top = baseY - step.blockH;
    // Block.
    const grad = ctx.createLinearGradient(0, top, 0, baseY);
    grad.addColorStop(0, step.color);
    grad.addColorStop(1, step.deep);
    ctx.fillStyle = grad;
    roundRect(ctx, step.cx - step.blockW / 2, top, step.blockW, step.blockH, 10 * u);
    ctx.fill();
    ctx.strokeStyle = 'rgba(8, 12, 20, 0.6)';
    ctx.lineWidth = 2.5 * u;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    roundRect(ctx, step.cx - step.blockW / 2 + 6 * u, top + 5 * u, step.blockW - 12 * u, 6 * u, 3 * u);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `italic 900 ${64 * u}px ${FONT}`;
    ctx.fillStyle = 'rgba(12, 18, 28, 0.72)';
    ctx.fillText(`${step.row.rank}`, step.cx, top + step.blockH * 0.58);

    // Parked kart on the step.
    const kart = step.row.kart;
    const big = step.row.rank === 1;
    const scale = (big ? 2.0 : 1.65) * u;
    kart.x = 0;
    kart.y = 0;
    kart.angle = -Math.PI / 2 + (step.row.rank === 2 ? 0.14 : step.row.rank === 3 ? -0.14 : 0);
    kart.steer = 0;
    kart.wheelAngle = step.row.rank === 1 ? 0.25 : -0.2;
    kart.speed = 0;
    kart.boostTime = 0;
    kart.drifting = false;
    kart.driftCharge = 0;
    kart.spinTime = 0;
    kart.shieldTime = 0;
    kart.particles.length = 0;
    ctx.save();
    ctx.translate(step.cx, top - 30 * u + Math.sin(time * 2 + step.row.rank) * 3 * u);
    ctx.scale(scale, scale);
    drawKart(ctx, kart, time);
    ctx.restore();

    // Name plate.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${15 * u}px ${FONT}`;
    ctx.fillStyle = step.row.isPlayer ? '#ffd166' : '#ffffff';
    ctx.fillText(step.row.isPlayer ? `${step.row.name} (YOU)` : step.row.name, step.cx, baseY + 20 * u);
    ctx.font = `700 ${13 * u}px ${FONT}`;
    ctx.fillStyle = 'rgba(190, 216, 248, 0.9)';
    ctx.fillText(formatTime(step.row.time), step.cx, baseY + 40 * u);
  }
  // Podium floor shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(podiumCx, baseY + 2 * u, 258 * u, 12 * u, 0, 0, TAU);
  ctx.fill();

  // ---- classification table (right) ---------------------------------------------------------
  const tx = w * 0.51;
  const tw = w - tx - 36 * u;
  const ty = 118 * u;
  const headerH = 34 * u;
  const rowH = 40 * u;
  const th = headerH + rowH * results.length + 16 * u;

  ctx.fillStyle = 'rgba(7, 13, 24, 0.8)';
  roundRect(ctx, tx, ty, tw, th, 18 * u);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1.5;
  roundRect(ctx, tx, ty, tw, th, 18 * u);
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.font = `800 ${11.5 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(158, 220, 255, 0.82)';
  const hy = ty + 22 * u;
  ctx.textAlign = 'left';
  ctx.fillText('POS', tx + 18 * u, hy);
  ctx.fillText('DRIVER', tx + 74 * u, hy);
  ctx.textAlign = 'right';
  ctx.fillText('TOTAL TIME', tx + tw - 156 * u, hy);
  ctx.fillText('BEST LAP', tx + tw - 24 * u, hy);
  ctx.fillStyle = 'rgba(255,255,255,0.1)';
  ctx.fillRect(tx + 12 * u, ty + headerH, tw - 24 * u, 1.5 * u);

  results.forEach((row, i) => {
    const ry = ty + headerH + i * rowH + rowH / 2;
    const left = tx + 8 * u;
    if (row.isPlayer) {
      ctx.fillStyle = 'rgba(255, 209, 102, 0.16)';
      roundRect(ctx, left, ry - rowH / 2 + 2 * u, tw - 16 * u, rowH - 4 * u, 10 * u);
      ctx.fill();
      ctx.fillStyle = '#ffd166';
      roundRect(ctx, left, ry - rowH / 2 + 2 * u, 4 * u, rowH - 4 * u, 2 * u);
      ctx.fill();
    } else if (i % 2 === 1) {
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      roundRect(ctx, left, ry - rowH / 2 + 2 * u, tw - 16 * u, rowH - 4 * u, 10 * u);
      ctx.fill();
    }

    // Rank medal colour.
    const medal = i === 0 ? '#ffd166' : i === 1 ? '#cfd8e3' : i === 2 ? '#e29a5c' : 'rgba(255,255,255,0.45)';
    ctx.textAlign = 'left';
    ctx.font = `italic 900 ${22 * u}px ${FONT}`;
    ctx.fillStyle = medal;
    ctx.fillText(`${row.rank}`, tx + 18 * u, ry + 1 * u);

    // Colour chip.
    ctx.fillStyle = row.color;
    roundRect(ctx, tx + 56 * u, ry - 8 * u, 8 * u, 16 * u, 4 * u);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Name + car number.
    ctx.font = `${row.isPlayer ? 800 : 700} ${16 * u}px ${FONT}`;
    const nameW = ctx.measureText(row.name).width;
    ctx.fillStyle = row.isPlayer ? '#ffe9a8' : '#f2f7ff';
    ctx.fillText(row.name, tx + 74 * u, ry);
    ctx.font = `700 ${11 * u}px ${FONT}`;
    ctx.fillStyle = 'rgba(190, 216, 248, 0.55)';
    ctx.fillText(`#${row.number}`, tx + 74 * u + nameW + 10 * u, ry);

    // Times.
    ctx.textAlign = 'right';
    ctx.font = `800 ${16 * u}px ${FONT}`;
    ctx.fillStyle = row.rank === 1 ? '#ffd166' : '#ffffff';
    ctx.fillText(formatTime(row.time), tx + tw - 156 * u, ry);
    ctx.font = `700 ${13 * u}px ${FONT}`;
    ctx.fillStyle = 'rgba(158, 243, 255, 0.9)';
    ctx.fillText(row.best ? formatTime(row.best) : '--:--.--', tx + tw - 24 * u, ry);
  });

  // One-line winner note under the table.
  ctx.textAlign = 'left';
  ctx.font = `700 ${13 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(200, 226, 255, 0.82)';
  const margin = Math.max(0, results[1].time - results[0].time).toFixed(2);
  ctx.fillText(`${champ.name} takes the chequered flag by ${margin}s.`, tx + 6 * u, ty + th + 26 * u);

  // Confetti rains over the whole celebration.
  drawConfetti(ctx, w, h, time, 1);

  // Footer prompt.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${16 * u}px ${FONT}`;
  const pulse = 0.6 + 0.4 * Math.sin(time * 4);
  ctx.fillStyle = `rgba(255,255,255,${pulse})`;
  ctx.fillText('PRESS  R  OR  CLICK  TO  RACE  AGAIN     ·     ESC  FOR  TITLE', w / 2, h - 28 * u);
  ctx.restore();
}
