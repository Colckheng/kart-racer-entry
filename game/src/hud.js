// hud.js — every piece of interface painted over the world: the big position badge, the lap and
// timer panel, the speedometer, the item slot (with roulette animation), the minimap with a dot
// for every kart, the live standings strip, the start lights, the banners and the wrong-way alarm.

import { TAU, clamp, lerp, formatTime, ordinal, withAlpha, roundRect } from './util.js';
import { ITEM_DEFS, ITEM_IDS, drawItemIcon } from './items.js';
import { HALF_WIDTH } from './track.js';

const FONT = "'Segoe UI', 'Trebuchet MS', system-ui, sans-serif";

function glass(ctx, x, y, w, h, r, alpha = 0.58) {
  ctx.save();
  ctx.fillStyle = `rgba(7, 13, 24, ${alpha})`;
  roundRect(ctx, x, y, w, h, r);
  ctx.fill();
  const edge = ctx.createLinearGradient(x, y, x, y + h);
  edge.addColorStop(0, 'rgba(255,255,255,0.28)');
  edge.addColorStop(0.5, 'rgba(255,255,255,0.06)');
  edge.addColorStop(1, 'rgba(255,255,255,0.14)');
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

function timeText(seconds) {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '--:--.--';
  return formatTime(seconds);
}

// ---- position badge -------------------------------------------------------------------------

function drawPositionBadge(ctx, race, kart, u, w, h) {
  const x = 30 * u;
  const baseY = h - 30 * u;
  const label = ordinal(kart.rank);
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // Soft badge backdrop.
  const grad = ctx.createLinearGradient(0, baseY - 96 * u, 0, baseY + 6 * u);
  grad.addColorStop(0, 'rgba(6, 11, 20, 0)');
  grad.addColorStop(1, 'rgba(6, 11, 20, 0.6)');
  ctx.fillStyle = grad;
  roundRect(ctx, 16 * u, baseY - 116 * u, 214 * u, 132 * u, 20 * u);
  ctx.fill();

  ctx.font = `700 ${15 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(190, 220, 255, 0.8)';
  ctx.fillText('P O S I T I O N', x + 2 * u, baseY - 84 * u);

  ctx.font = `italic 900 ${86 * u}px ${FONT}`;
  const width = ctx.measureText(label).width;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.fillText(label, x + 4 * u, baseY + 4 * u);
  const fill = ctx.createLinearGradient(x, baseY - 70 * u, x + width, baseY + 4 * u);
  fill.addColorStop(0, '#ffffff');
  fill.addColorStop(0.55, '#ffe28a');
  fill.addColorStop(1, '#ff9d2e');
  ctx.fillStyle = fill;
  ctx.fillText(label, x, baseY);

  ctx.font = `800 ${24 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillText(`/ ${race.karts.length}`, x + width + 10 * u, baseY - 8 * u);
  ctx.restore();
}

// ---- lap / timer panel ----------------------------------------------------------------------

function drawLapPanel(ctx, race, kart, u) {
  const x = 24 * u;
  const y = 20 * u;
  const pw = 304 * u;
  const ph = 98 * u;
  glass(ctx, x, y, pw, ph, 16 * u);

  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = `700 ${13 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(170, 205, 240, 0.85)';
  ctx.fillText('L A P', x + 18 * u, y + 30 * u);

  const lapNow = Math.min(kart.lap, race.laps);
  ctx.font = `italic 900 ${34 * u}px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`${lapNow}`, x + 18 * u, y + 68 * u);
  const lapW = ctx.measureText(`${lapNow}`).width;
  ctx.font = `800 ${20 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.fillText(`/ ${race.laps}`, x + 24 * u + lapW, y + 68 * u);

  // Race clock.
  ctx.textAlign = 'right';
  ctx.font = `700 ${13 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(170, 205, 240, 0.85)';
  ctx.fillText('T I M E', x + pw - 18 * u, y + 30 * u);
  ctx.font = `800 ${30 * u}px ${FONT}`;
  ctx.fillStyle = '#ffd166';
  ctx.fillText(timeText(race.time), x + pw - 18 * u, y + 66 * u);

  // Last / best lap.
  ctx.textAlign = 'left';
  ctx.font = `700 ${14 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(170, 205, 240, 0.82)';
  ctx.fillText('LAST', x + 18 * u, y + 88 * u);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(timeText(kart.lastLap), x + 62 * u, y + 88 * u);
  ctx.fillStyle = 'rgba(170, 205, 240, 0.82)';
  ctx.fillText('BEST', x + 150 * u, y + 88 * u);
  ctx.fillStyle = '#9ef3ff';
  ctx.fillText(timeText(kart.bestLap), x + 194 * u, y + 88 * u);
  ctx.restore();
}

// ---- speedometer ----------------------------------------------------------------------------

function drawSpeedometer(ctx, race, kart, u, w, h) {
  const cx = w - 122 * u;
  const cy = h - 112 * u;
  const r = 78 * u;
  const start = Math.PI * 0.78;
  const end = Math.PI * 2.22;
  const ratio = clamp(Math.abs(kart.speed) / 625, 0, 1);
  const boosting = kart.boostTime > 0;

  ctx.save();
  ctx.translate(cx, cy);

  // Backing disc.
  const disc = ctx.createRadialGradient(0, -10 * u, 10 * u, 0, 0, r + 22 * u);
  disc.addColorStop(0, 'rgba(20, 34, 54, 0.86)');
  disc.addColorStop(1, 'rgba(6, 11, 20, 0.86)');
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(0, 0, r + 20 * u, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Gauge track.
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 11 * u;
  ctx.beginPath();
  ctx.arc(0, 0, r, start, end);
  ctx.stroke();

  // Filled arc.
  const fill = ctx.createLinearGradient(-r, 0, r, 0);
  if (boosting) {
    fill.addColorStop(0, '#ffe066');
    fill.addColorStop(1, '#ff5f1f');
  } else {
    fill.addColorStop(0, '#4ec3ff');
    fill.addColorStop(0.6, '#2ee6a8');
    fill.addColorStop(1, '#ffe066');
  }
  ctx.strokeStyle = fill;
  ctx.lineWidth = 11 * u;
  ctx.beginPath();
  ctx.arc(0, 0, r, start, lerp(start, end, ratio));
  ctx.stroke();

  if (boosting) {
    ctx.shadowColor = '#ff9d2e';
    ctx.shadowBlur = 18 * u;
    ctx.strokeStyle = 'rgba(255, 176, 60, 0.7)';
    ctx.lineWidth = 4 * u;
    ctx.beginPath();
    ctx.arc(0, 0, r, start, end);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // Ticks.
  for (let i = 0; i <= 10; i++) {
    const a = lerp(start, end, i / 10);
    const r1 = r - 14 * u;
    const r2 = r - (i % 5 === 0 ? 24 * u : 20 * u);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = (i % 5 === 0 ? 2.6 : 1.4) * u;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
    ctx.stroke();
  }

  // Needle.
  const needleA = lerp(start, end, ratio);
  ctx.strokeStyle = '#ff4d3d';
  ctx.lineWidth = 3.4 * u;
  ctx.shadowColor = 'rgba(255, 77, 61, 0.7)';
  ctx.shadowBlur = 8 * u;
  ctx.beginPath();
  ctx.moveTo(Math.cos(needleA) * (r - 34 * u), Math.sin(needleA) * (r - 34 * u));
  ctx.lineTo(Math.cos(needleA) * (r - 2 * u), Math.sin(needleA) * (r - 2 * u));
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Reading.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `italic 900 ${38 * u}px ${FONT}`;
  ctx.fillStyle = boosting ? '#ffd166' : '#ffffff';
  ctx.fillText(`${Math.round(Math.abs(kart.speedKmh))}`, 0, 4 * u);
  ctx.font = `700 ${12 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(170, 205, 240, 0.9)';
  ctx.fillText('K M / H', 0, 30 * u);

  // Drift charge pips.
  const charge = clamp(kart.driftCharge / 0.95, 0, 1);
  if (kart.drifting || charge > 0.02) {
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    roundRect(ctx, -44 * u, r - 4 * u, 88 * u, 8 * u, 4 * u);
    ctx.fill();
    const cg = ctx.createLinearGradient(-44 * u, 0, 44 * u, 0);
    cg.addColorStop(0, '#4ec3ff');
    cg.addColorStop(1, '#ffe066');
    ctx.fillStyle = cg;
    roundRect(ctx, -44 * u, r - 4 * u, Math.max(6 * u, 88 * u * charge), 8 * u, 4 * u);
    ctx.fill();
  }
  ctx.restore();
}

// ---- item slot ------------------------------------------------------------------------------

function drawItemSlot(ctx, race, kart, u, w, h, time) {
  const size = 92 * u;
  // Sits between the position badge and the speedometer so it never covers the road behind the kart.
  const cx = w - 272 * u;
  const x = cx - size / 2;
  const y = h - size - 44 * u;

  // Glow behind the slot when something is held.
  if (kart.item) {
    const def = ITEM_DEFS[kart.item];
    const pulse = 0.45 + 0.25 * Math.sin(time * 5);
    const glow = ctx.createRadialGradient(cx, y + size / 2, 8 * u, cx, y + size / 2, size * 1.05);
    glow.addColorStop(0, withAlpha(def.color, 0.5 + pulse * 0.25));
    glow.addColorStop(1, withAlpha(def.color, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, y + size / 2, size * 1.05, 0, TAU);
    ctx.fill();
  }

  glass(ctx, x, y, size, size, 22 * u, 0.66);
  ctx.save();
  ctx.strokeStyle = kart.item ? withAlpha(ITEM_DEFS[kart.item].color, 0.9) : 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 2.4 * u;
  if (!kart.item) ctx.setLineDash([7 * u, 6 * u]);
  roundRect(ctx, x + 2 * u, y + 2 * u, size - 4 * u, size - 4 * u, 20 * u);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (kart.itemRoll > 0) {
    // Roulette: flick through the six icons while the roll settles.
    const idx = Math.floor(time * 24 + kart.itemRoll * 17) % ITEM_IDS.length;
    const id = ITEM_IDS[idx];
    ctx.globalAlpha = 0.85;
    drawItemIcon(ctx, id, cx, y + size / 2, 30 * u, time * 4);
    ctx.globalAlpha = 1;
    ctx.font = `700 ${11 * u}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText('ROLLING...', cx, y - 12 * u);
  } else if (kart.item) {
    const def = ITEM_DEFS[kart.item];
    const bob = Math.sin(time * 4) * 2.5 * u;
    drawItemIcon(ctx, kart.item, cx, y + size / 2 + bob, 31 * u, time);
    ctx.font = `800 ${13 * u}px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(def.name.toUpperCase(), cx, y - 12 * u);
    ctx.font = `700 ${11 * u}px ${FONT}`;
    ctx.fillStyle = 'rgba(158, 243, 255, 0.95)';
    ctx.fillText('READY · E / CTRL / CLICK', cx, y + size + 13 * u);
  } else {
    ctx.font = `700 ${12 * u}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    ctx.fillText('ITEM', cx, y + size / 2);
  }
  ctx.restore();

  // Active power-up timers as little pills above the slot.
  const timers = [];
  if (kart.shieldTime > 0) timers.push(['SHIELD', kart.shieldTime / 7.5, ITEM_DEFS.shield.color]);
  if (kart.magnetTime > 0) timers.push(['MAGNET', kart.magnetTime / 6.5, ITEM_DEFS.magnet.color]);
  timers.forEach(([label, value, color], i) => {
    const pw = 100 * u;
    const px = cx - pw / 2 + (i - (timers.length - 1) / 2) * (pw + 10 * u);
    const py = y - 44 * u;
    ctx.fillStyle = 'rgba(6, 12, 22, 0.72)';
    roundRect(ctx, px, py, pw, 20 * u, 10 * u);
    ctx.fill();
    ctx.fillStyle = withAlpha(color, 0.9);
    roundRect(ctx, px + 2 * u, py + 2 * u, (pw - 4 * u) * clamp(value, 0, 1), 16 * u, 8 * u);
    ctx.fill();
    ctx.fillStyle = '#08101c';
    ctx.font = `800 ${10 * u}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, px + pw / 2, py + 10.5 * u);
  });
  void race;
}

// ---- minimap --------------------------------------------------------------------------------

function drawMinimap(ctx, race, u, w) {
  const track = race.track;
  const mw = 226 * u;
  const mh = 176 * u;
  const x = w - mw - 24 * u;
  const y = 20 * u;
  glass(ctx, x, y, mw, mh, 16 * u);

  const pad = 12 * u;
  const innerW = mw - pad * 2;
  const innerH = mh - pad * 2 - 18 * u;
  const b = track.bounds;
  const bw = b.x1 - b.x0;
  const bh = b.y1 - b.y0;
  const scale = Math.min(innerW / bw, innerH / bh);
  const ox = x + pad + (innerW - bw * scale) / 2;
  const oy = y + pad + 16 * u + (innerH - bh * scale) / 2;
  const mapX = (wx) => ox + (wx - b.x0) * scale;
  const mapY = (wy) => oy + (wy - b.y0) * scale;

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `800 ${11 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(170, 205, 240, 0.9)';
  ctx.fillText('TURBO TUMBLE CIRCUIT', x + 14 * u, y + 20 * u);

  const samples = track.samples;
  const stride = Math.max(1, Math.floor(samples.length / 240));
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  ctx.beginPath();
  for (let i = 0; i < samples.length; i += stride) {
    const px = mapX(samples[i].x);
    const py = mapY(samples[i].y);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.strokeStyle = 'rgba(255,255,255,0.13)';
  ctx.lineWidth = 13 * u;
  ctx.stroke();
  ctx.strokeStyle = '#2b3646';
  ctx.lineWidth = 8.5 * u;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(158, 243, 255, 0.35)';
  ctx.lineWidth = 1.4 * u;
  ctx.setLineDash([3 * u, 4 * u]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Start / finish tick.
  const s0 = samples[0];
  const s1 = samples[2];
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3 * u;
  ctx.beginPath();
  ctx.moveTo(mapX(s0.x), mapY(s0.y));
  ctx.lineTo(mapX(s0.x + (s0.nx || 0) * 90), mapY(s0.y + (s0.ny || 0) * 90));
  ctx.stroke();
  void s1;

  // Kart dots — rivals first, player on top with a halo.
  for (const kart of race.karts) {
    if (kart.isPlayer) continue;
    const px = mapX(kart.x);
    const py = mapY(kart.y);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath();
    ctx.arc(px, py + 1.2 * u, 5.4 * u, 0, TAU);
    ctx.fill();
    ctx.fillStyle = kart.color;
    ctx.beginPath();
    ctx.arc(px, py, 4.4 * u, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1 * u;
    ctx.stroke();
  }
  const me = race.player;
  const mx = mapX(me.x);
  const my = mapY(me.y);
  const halo = 8.5 * u + Math.sin(performance.now() / 220) * 1.6 * u;
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.beginPath();
  ctx.arc(mx, my, halo + 3 * u, 0, TAU);
  ctx.fill();
  ctx.fillStyle = me.color;
  ctx.beginPath();
  ctx.arc(mx, my, 6 * u, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.4 * u;
  ctx.stroke();
  ctx.restore();
}

// ---- standings strip ------------------------------------------------------------------------

function drawStandings(ctx, race, kart, u) {
  const standings = race.standings;
  const leaderDist = race.distanceOf(standings[0]);
  const rowH = 27 * u;
  const pw = 228 * u;
  const x = 24 * u;
  const y = 134 * u;
  const ph = rowH * standings.length + 34 * u;
  glass(ctx, x, y, pw, ph, 16 * u, 0.5);

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${11 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(170, 205, 240, 0.88)';
  ctx.textAlign = 'left';
  ctx.fillText('RUNNING ORDER', x + 16 * u, y + 18 * u);

  standings.forEach((entry, i) => {
    const ry = y + 30 * u + i * rowH;
    if (entry.isPlayer) {
      ctx.fillStyle = 'rgba(255, 209, 102, 0.2)';
      roundRect(ctx, x + 6 * u, ry, pw - 12 * u, rowH - 3 * u, 8 * u);
      ctx.fill();
      ctx.fillStyle = '#ffd166';
      roundRect(ctx, x + 6 * u, ry, 4 * u, rowH - 3 * u, 2 * u);
      ctx.fill();
    }
    ctx.font = `800 ${13 * u}px ${FONT}`;
    ctx.fillStyle = entry.isPlayer ? '#ffe9a8' : 'rgba(255,255,255,0.72)';
    ctx.textAlign = 'right';
    ctx.fillText(`${i + 1}`, x + 30 * u, ry + rowH / 2 - 1.5 * u);
    ctx.textAlign = 'left';

    ctx.fillStyle = entry.color;
    ctx.beginPath();
    ctx.arc(x + 43 * u, ry + rowH / 2 - 1.5 * u, 5.4 * u, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 1.2 * u;
    ctx.stroke();

    ctx.font = `${entry.isPlayer ? 800 : 700} ${13 * u}px ${FONT}`;
    ctx.fillStyle = entry.isPlayer ? '#ffffff' : 'rgba(232, 240, 252, 0.9)';
    ctx.fillText(entry.name, x + 55 * u, ry + rowH / 2 - 1.5 * u);

    ctx.textAlign = 'right';
    ctx.font = `700 ${12 * u}px ${FONT}`;
    let gapText;
    if (i === 0) gapText = 'LEADER';
    else if (entry.isPlayer && i > 0) gapText = `+${((leaderDist - race.distanceOf(entry)) / 250).toFixed(1)}s`;
    else gapText = `+${((leaderDist - race.distanceOf(entry)) / 250).toFixed(1)}s`;
    ctx.fillStyle = entry.isPlayer ? '#ffe9a8' : 'rgba(170, 205, 240, 0.78)';
    ctx.fillText(gapText, x + pw - 14 * u, ry + rowH / 2 - 1.5 * u);
  });
  ctx.restore();
  void kart;
}

// ---- banners, countdown, wrong-way ----------------------------------------------------------

function drawBanners(ctx, race, u, w, h, time) {
  const banner = race.banner;
  if (banner.timer > 0) {
    const t = 1 - banner.timer / banner.max;
    const fade = Math.min(1, t * 6) * Math.min(1, banner.timer * 4);
    const scale = 0.86 + Math.min(1, t * 5) * 0.14 + Math.max(0, banner.timer - banner.max + 0.2) * 0.5;
    ctx.save();
    ctx.translate(w / 2, 128 * u);
    ctx.scale(scale, scale);
    ctx.globalAlpha = fade;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `italic 900 ${58 * u}px ${FONT}`;
    ctx.lineWidth = 8 * u;
    ctx.strokeStyle = 'rgba(6, 10, 20, 0.8)';
    ctx.strokeText(banner.text, 0, 0);
    ctx.shadowColor = banner.color;
    ctx.shadowBlur = 22 * u;
    ctx.fillStyle = banner.color;
    ctx.fillText(banner.text, 0, 0);
    ctx.shadowBlur = 0;
    // Underline wings.
    const tw = ctx.measureText(banner.text).width;
    ctx.fillStyle = banner.color;
    ctx.globalAlpha = fade * 0.75;
    roundRect(ctx, -tw / 2 - 26 * u, 34 * u, tw + 52 * u, 4 * u, 2 * u);
    ctx.fill();
    ctx.restore();
  }
  void time;
}

function drawStartLights(ctx, race, u, w, h, time) {
  const count = race.state === 'grid' ? clamp(Math.ceil(race.countdown), 0, 3) : 0;
  const go = race.goFlash > 0;
  const lights = 3;
  const gap = 38 * u;
  const totalW = gap * (lights - 1);
  const cx = w / 2;
  const cy = 56 * u;

  // Gantry housing.
  const hw = totalW + 74 * u;
  const hh = 62 * u;
  ctx.save();
  ctx.fillStyle = 'rgba(6, 11, 20, 0.82)';
  roundRect(ctx, cx - hw / 2, cy - hh / 2, hw, hh, 18 * u);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  for (let i = 0; i < lights; i++) {
    const lx = cx - totalW / 2 + i * gap;
    let lit = false;
    let color = '#ff3b30';
    if (race.state === 'grid') {
      lit = i < count;
    } else if (go) {
      lit = true;
      color = '#3dffa2';
    }
    ctx.beginPath();
    ctx.arc(lx, cy, 13 * u, 0, TAU);
    ctx.fillStyle = lit ? color : 'rgba(255,255,255,0.1)';
    if (lit) {
      ctx.shadowColor = color;
      ctx.shadowBlur = 18 * u;
    }
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 2 * u;
    ctx.stroke();
    ctx.fillStyle = lit ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.ellipse(lx - 3.5 * u, cy - 4.5 * u, 4 * u, 2.6 * u, -0.6, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  // Giant countdown numeral while the lights are red.
  if (race.state === 'grid' && count >= 1) {
    const digit = Math.min(3, count);
    const frac = Math.min(3, race.countdown) - Math.floor(Math.min(3, race.countdown));
    const pop = 1.25 - 0.25 * Math.min(1, frac * 4);
    ctx.save();
    ctx.translate(w / 2, h * 0.405);
    ctx.scale(pop, pop);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `italic 900 ${168 * u}px ${FONT}`;
    ctx.lineWidth = 14 * u;
    ctx.strokeStyle = 'rgba(6, 10, 20, 0.72)';
    ctx.strokeText(`${digit}`, 0, 0);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.shadowColor = 'rgba(255, 80, 60, 0.8)';
    ctx.shadowBlur = 26 * u;
    ctx.fillText(`${digit}`, 0, 0);
    ctx.restore();
  }

  // "GET READY" caption under the gantry during the grid shot.
  if (race.state === 'grid') {
    const y = cy + 56 * u;
    const bw = 286 * u;
    const bh = 36 * u;
    ctx.save();
    ctx.fillStyle = 'rgba(6, 14, 22, 0.82)';
    roundRect(ctx, w / 2 - bw / 2, y - bh / 2, bw, bh, bh / 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 220, 140, 0.55)';
    ctx.lineWidth = 1.5 * u;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${15 * u}px ${FONT}`;
    ctx.fillStyle = '#ffe9b8';
    ctx.fillText('GET READY TO TUMBLE', w / 2, y + 1 * u);
    ctx.restore();
  }
}

function drawWrongWay(ctx, u, w, h, time) {
  const pulse = 0.55 + 0.45 * Math.abs(Math.sin(time * 7));
  ctx.save();
  ctx.translate(w / 2, h * 0.3);
  ctx.fillStyle = `rgba(200, 24, 24, ${0.72 + pulse * 0.2})`;
  roundRect(ctx, -220 * u, -40 * u, 440 * u, 80 * u, 18 * u);
  ctx.fill();
  ctx.strokeStyle = `rgba(255,255,255,${pulse})`;
  ctx.lineWidth = 3 * u;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `italic 900 ${44 * u}px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText('WRONG WAY!', 0, 2 * u);
  ctx.font = `700 ${15 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillText('TURN AROUND', 0, 30 * u);
  ctx.restore();
}

// ---- public entry point ---------------------------------------------------------------------

/** Paints the whole in-race HUD. Expects a CSS-pixel transform (ctx.setTransform(dpr, 0, 0, dpr, 0, 0)). */
export function drawHUD(ctx, race, w, h, time, opts = {}) {
  const u = clamp(Math.min(w / 1280, h / 720), 0.62, 1.8);
  const kart = race.player;
  void HALF_WIDTH;

  drawPositionBadge(ctx, race, kart, u, w, h);
  drawLapPanel(ctx, race, kart, u);
  drawSpeedometer(ctx, race, kart, u, w, h);
  drawItemSlot(ctx, race, kart, u, w, h, time);
  drawMinimap(ctx, race, u, w);
  drawStandings(ctx, race, kart, u);
  drawBanners(ctx, race, u, w, h, time);
  if (race.state === 'grid' || race.goFlash > 0) drawStartLights(ctx, race, u, w, h, time);
  if (kart.wrongWayTimer > 0.75 && race.state === 'racing') drawWrongWay(ctx, u, w, h, time);

  if (opts.hint) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${13 * u}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.86)';
    ctx.shadowColor = 'rgba(0,0,0,0.7)';
    ctx.shadowBlur = 6;
    ctx.fillText(opts.hint, w / 2, h - 14 * u);
    ctx.restore();
  }
}

/** Dim + caption shown while paused. */
export function drawPauseOverlay(ctx, w, h) {
  const u = clamp(Math.min(w / 1280, h / 720), 0.62, 1.8);
  ctx.save();
  ctx.fillStyle = 'rgba(4, 8, 16, 0.62)';
  ctx.fillRect(0, 0, w, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `italic 900 ${84 * u}px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText('PAUSED', w / 2, h * 0.44);
  ctx.font = `700 ${18 * u}px ${FONT}`;
  ctx.fillStyle = 'rgba(190, 220, 255, 0.9)';
  ctx.fillText('P / ESC  RESUME     R  RESTART     M  MUTE', w / 2, h * 0.44 + 74 * u);
  ctx.restore();
}
