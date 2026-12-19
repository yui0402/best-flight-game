// audio.js — procedural sound, no samples: a puttering flat-four engine,
// slipstream wind, delivery chimes and the odd ominous beep. Everything
// is synthesised with WebAudio and starts on the first user gesture, as
// browsers require. M toggles mute.

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.stallBeepAt = 0;
  }

  ensureStarted() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(ctx.destination);

    // Engine: two detuned saws through a lowpass, with a slow putter LFO
    // on the gain so it chugs like a small piston engine at idle.
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 420;
    this.engineFilter.Q.value = 2.2;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter.connect(this.engineGain).connect(this.master);

    this.oscA = ctx.createOscillator();
    this.oscA.type = 'sawtooth';
    this.oscB = ctx.createOscillator();
    this.oscB.type = 'square';
    const gainB = ctx.createGain();
    gainB.gain.value = 0.45;
    this.oscA.connect(this.engineFilter);
    this.oscB.connect(gainB).connect(this.engineFilter);
    this.oscA.start();
    this.oscB.start();

    this.putter = ctx.createOscillator();
    this.putter.type = 'sine';
    this.putterGain = ctx.createGain();
    this.putterGain.gain.value = 0;
    this.putter.connect(this.putterGain).connect(this.engineGain.gain);
    this.putter.start();

    // Wind: looped noise through a bandpass that opens with airspeed.
    const noiseLen = ctx.sampleRate * 2;
    const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < noiseLen; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.72 + white * 0.28;   // pinkish
      data[i] = last * 1.6;
    }
    this.noiseBuf = noiseBuf;
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 500;
    this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    windSrc.connect(this.windFilter).connect(this.windGain).connect(this.master);
    windSrc.start();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  // Called every frame with the plane state.
  update(plane, now) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rpm = plane.rpm;
    const baseFreq = 34 + rpm * 96;
    this.oscA.frequency.setTargetAtTime(baseFreq, t, 0.06);
    this.oscB.frequency.setTargetAtTime(baseFreq * 0.5 + 1.3, t, 0.06);
    this.engineFilter.frequency.setTargetAtTime(320 + rpm * 1500, t, 0.08);
    const engineLevel = plane.throttle > 0.02 || rpm > 0.03 ? 0.05 + rpm * 0.13 : 0;
    this.engineGain.gain.setTargetAtTime(engineLevel, t, 0.09);
    this.putter.frequency.setTargetAtTime(9 + rpm * 26, t, 0.08);
    this.putterGain.gain.setTargetAtTime(engineLevel * (0.55 - rpm * 0.3), t, 0.1);

    const windLevel = Math.min(0.20, Math.max(0, (plane.speed - 14)) * 0.0032);
    this.windGain.gain.setTargetAtTime(plane.onGround ? windLevel * 0.4 : windLevel, t, 0.12);
    this.windFilter.frequency.setTargetAtTime(380 + plane.speed * 13, t, 0.12);

    if (plane.stalled && !plane.onGround && now > this.stallBeepAt) {
      this.stallBeepAt = now + 0.85;
      this.beep(880, 0.16, 0.05);
    }
  }

  beep(freq, seconds, level) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = freq;
    const gain = ctx.createGain();
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(level, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + seconds + 0.02);
  }

  // Two-note delivery chime; brighter for a centre hit.
  chime(centre) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const notes = centre ? [880, 1318.5, 1760] : [784, 1174.7];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const gain = ctx.createGain();
      const t = ctx.currentTime + i * 0.09;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.14, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
      osc.connect(gain).connect(this.master);
      osc.start(t);
      osc.stop(t + 0.6);
    });
  }

  thud(hard) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = hard ? 220 : 340;
    const gain = ctx.createGain();
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(hard ? 0.5 : 0.28, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + (hard ? 0.7 : 0.35));
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 0.8);
  }

  fanfare() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    [523.25, 659.25, 784, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const gain = ctx.createGain();
      const t = ctx.currentTime + i * 0.13;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.16, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      osc.connect(gain).connect(this.master);
      osc.start(t);
      osc.stop(t + 1);
    });
  }
}
