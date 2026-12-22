// Every sound is synthesised at run time with the Web Audio API: an engine hum that follows the
// throttle, one-shot effects for countdown, pickups, boosts, hits and laps, plus a small looping
// music bed. Nothing is loaded from disk, so the game stays a single offline folder.

const MIDI = (n) => 440 * Math.pow(2, (n - 69) / 12);

// A minor - F - C - G, one bar each, arpeggiated in eighths.
const CHORDS = [
  { bass: 45, notes: [69, 72, 76, 72] },
  { bass: 41, notes: [65, 69, 72, 69] },
  { bass: 48, notes: [72, 76, 79, 76] },
  { bass: 43, notes: [67, 71, 74, 71] },
];

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.engine = null;
    this.ready = false;
    this.muted = false;
    this.step = 0;
    this.nextNote = 0;
    this.musicTimer = null;
    this.noiseBuffer = null;
    this.lastSpark = 0;
  }

  // Called from the first real gesture (key press or click) because browsers gate audio behind one.
  unlock() {
    if (this.ready) {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    let ctx;
    try {
      ctx = new AC();
    } catch {
      return;
    }
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.85;
    master.connect(ctx.destination);
    this.master = master;
    this.noiseBuffer = this.makeNoise(ctx);
    this.buildEngine();
    this.ready = true;
    this.step = 0;
    this.nextNote = ctx.currentTime + 0.1;
    this.musicTimer = setInterval(() => this.scheduleMusic(), 90);
  }

  makeNoise(ctx) {
    const len = Math.floor(ctx.sampleRate * 0.6);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  buildEngine() {
    const ctx = this.ctx;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 760;
    filter.Q.value = 2.2;
    const o1 = ctx.createOscillator();
    o1.type = 'sawtooth';
    o1.frequency.value = 52;
    const o2 = ctx.createOscillator();
    o2.type = 'square';
    o2.frequency.value = 52.7;
    const g2 = ctx.createGain();
    g2.gain.value = 0.32;
    o1.connect(filter);
    o2.connect(g2);
    g2.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    o1.start();
    o2.start();
    this.engine = { o1, o2, filter, gain };
  }

  // speedRatio 0..1, whether the player is boosting or on grass, and whether the race is running.
  updateEngine(speedRatio, boosting, offRoad, active) {
    if (!this.ready) return;
    const e = this.engine;
    const t = this.ctx.currentTime;
    const f = 46 + speedRatio * 118 + (boosting ? 26 : 0);
    e.o1.frequency.setTargetAtTime(f, t, 0.09);
    e.o2.frequency.setTargetAtTime(f * 1.012 + 1.4, t, 0.09);
    e.filter.frequency.setTargetAtTime(420 + speedRatio * 1500 + (offRoad ? 220 : 0), t, 0.12);
    const vol = active ? 0.03 + speedRatio * 0.07 : 0;
    e.gain.gain.setTargetAtTime(vol, t, 0.14);
  }

  tone(freq, dur, type = 'square', gain = 0.12, slideTo = null, delay = 0) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(20, freq), t);
    if (slideTo !== null) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  noise(dur, gain, cutoff, delay = 0) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(120, cutoff * 0.35), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  countdownBeep(final) {
    this.tone(final ? 880 : 620, final ? 0.34 : 0.16, 'square', 0.16);
  }

  go() {
    this.tone(1180, 0.5, 'square', 0.16, 1400);
    this.tone(590, 0.5, 'triangle', 0.1);
    this.noise(0.3, 0.05, 2200);
  }

  pickup() {
    this.tone(540, 0.09, 'triangle', 0.12);
    this.tone(720, 0.09, 'triangle', 0.12, null, 0.07);
    this.tone(960, 0.14, 'triangle', 0.11, null, 0.14);
  }

  itemUsed() {
    this.tone(300, 0.18, 'sawtooth', 0.09, 700);
    this.noise(0.12, 0.05, 1800);
  }

  boost() {
    this.tone(190, 0.42, 'sawtooth', 0.11, 820);
    this.noise(0.42, 0.07, 2600);
  }

  thud() {
    this.tone(120, 0.2, 'sine', 0.18, 55);
    this.noise(0.16, 0.1, 700);
  }

  curbTick() {
    const now = this.ready ? this.ctx.currentTime : 0;
    if (now - this.lastSpark < 0.06) return;
    this.lastSpark = now;
    this.noise(0.05, 0.035, 1500);
  }

  driftTick() {
    const now = this.ready ? this.ctx.currentTime : 0;
    if (now - this.lastSpark < 0.045) return;
    this.lastSpark = now;
    this.noise(0.04, 0.03, 3200);
  }

  lap() {
    this.tone(660, 0.14, 'triangle', 0.12);
    this.tone(880, 0.2, 'triangle', 0.12, null, 0.12);
  }

  finalLap() {
    this.tone(880, 0.16, 'square', 0.11);
    this.tone(1100, 0.16, 'square', 0.11, null, 0.15);
    this.tone(1320, 0.3, 'square', 0.11, null, 0.3);
  }

  finish() {
    const seq = [523, 659, 784, 1047, 784, 1047, 1319];
    seq.forEach((f, i) => this.tone(f, i === seq.length - 1 ? 0.7 : 0.16, 'square', 0.12, null, i * 0.13));
    this.noise(0.5, 0.06, 3000, 0.2);
  }

  // ---------------------------------------------------------------- music

  scheduleMusic() {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const stepDur = 60 / 132 / 2;
    if (this.nextNote < ctx.currentTime) this.nextNote = ctx.currentTime + 0.05;
    while (this.nextNote < ctx.currentTime + 0.3) {
      this.playStep(this.step, this.nextNote - ctx.currentTime);
      this.step = (this.step + 1) % 32;
      this.nextNote += stepDur;
    }
  }

  playStep(step, delay) {
    const chord = CHORDS[Math.floor(step / 8) % 4];
    const noteDur = 60 / 132 / 2;
    if (step % 4 === 0) {
      this.tone(MIDI(chord.bass), noteDur * 3.2, 'triangle', 0.075, null, delay);
    }
    if (step % 2 === 0) {
      const n = chord.notes[(step / 2) % chord.notes.length];
      this.tone(MIDI(n), noteDur * 1.4, 'square', 0.028, null, delay);
      this.tone(MIDI(n + 12), noteDur * 0.7, 'sine', 0.016, null, delay);
    }
    if (step % 4 === 2) this.noise(0.05, 0.012, 6000, delay);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.05);
    return this.muted;
  }
}
