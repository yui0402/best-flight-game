// audio.js — procedural sound, no samples: a puttering engine, wind over
// the airframe, ring chimes, touchdown thumps and a stall warble.

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(ctx.destination);

    // Engine: two detuned oscillators through a lowpass, pitch follows RPM.
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 420;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0.0;
    this.oscA = ctx.createOscillator(); this.oscA.type = 'sawtooth';
    this.oscB = ctx.createOscillator(); this.oscB.type = 'square';
    this.oscA.connect(this.engineFilter);
    this.oscB.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.master);
    this.oscA.start(); this.oscB.start();

    // Shared noise buffer for prop wash, wind and thumps.
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 700;
    this.windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = buf; windSrc.loop = true;
    windSrc.connect(this.windFilter).connect(this.windGain).connect(this.master);
    windSrc.start();
  }
  update(rpm, airspeed, running) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const base = 34 + rpm * 78;
    this.oscA.frequency.setTargetAtTime(base, t, 0.08);
    this.oscB.frequency.setTargetAtTime(base * 1.5 + 2, t, 0.08);
    this.engineFilter.frequency.setTargetAtTime(300 + rpm * 900, t, 0.1);
    this.engineGain.gain.setTargetAtTime(running ? 0.05 + rpm * 0.11 : 0, t, 0.12);
    this.windGain.gain.setTargetAtTime(Math.min(0.16, airspeed * 0.0022), t, 0.2);
    this.windFilter.frequency.setTargetAtTime(420 + airspeed * 14, t, 0.2);
  }
  tone(freq, dur, type = 'sine', gain = 0.16, when = 0) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const t0 = ctx.currentTime + when;
    osc.type = type;
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }
  ringChime() {
    this.tone(880, 0.5, 'sine', 0.18);
    this.tone(1318, 0.65, 'sine', 0.15, 0.09);
    this.tone(1760, 0.8, 'sine', 0.1, 0.18);
  }
  thump(strength) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 160;
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.min(0.5, strength), ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    src.connect(f).connect(g).connect(this.master);
    src.start(); src.stop(ctx.currentTime + 0.4);
  }
  stallBeep() { this.tone(1240, 0.16, 'square', 0.045); }
  fanfare() {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.7, 'triangle', 0.16, i * 0.13));
  }
  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.55;
  }
}
