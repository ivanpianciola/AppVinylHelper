// Motor de detección de BPM — port 1:1 de Sources/BPMCore (Swift).
// Sin dependencias: corre en el navegador y en Node (para los tests).

class Biquad {
  constructor(b0, b1, b2, a0, a1, a2) {
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
    this.a1 = a1 / a0; this.a2 = a2 / a0;
    this.z1 = 0; this.z2 = 0;
  }
  static lowPass(cutoff, sr, q = 0.7071) {
    const w0 = 2 * Math.PI * cutoff / sr, al = Math.sin(w0) / (2 * q), c = Math.cos(w0);
    return new Biquad((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al);
  }
  static highPass(cutoff, sr, q = 0.7071) {
    const w0 = 2 * Math.PI * cutoff / sr, al = Math.sin(w0) / (2 * q), c = Math.cos(w0);
    return new Biquad((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al);
  }
  reset() { this.z1 = 0; this.z2 = 0; }
}

/** Audio → envolvente de ataques (~200 cuadros/s) en graves, banda completa y agudos. */
export class OnsetDetector {
  constructor(sampleRate, targetFrameRate = 200) {
    this.sampleRate = sampleRate;
    this.hopSize = Math.max(1, Math.round(sampleRate / targetFrameRate));
    this.frameRate = sampleRate / this.hopSize;
    this.lowA = Biquad.lowPass(150, sampleRate);
    this.lowB = Biquad.lowPass(150, sampleRate);
    this.high = Biquad.highPass(3000, sampleRate);
    this.floor = 1e-7;
    this.reset();
  }
  reset() {
    this.lowA.reset(); this.lowB.reset(); this.high.reset();
    this.accLow = 0; this.accFull = 0; this.accHigh = 0; this.count = 0;
    this.prevLow = 0; this.prevFull = 0; this.prevHigh = 0; this.primed = false;
  }
  /** emit(combined, low) por cada cuadro completado. */
  process(samples, emit) {
    const la = this.lowA, lb = this.lowB, hp = this.high, hop = this.hopSize;
    let accLow = this.accLow, accFull = this.accFull, accHigh = this.accHigh, count = this.count;
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      // Biquads en línea (forma directa II transpuesta), en cascada para graves.
      let y = la.b0 * x + la.z1; la.z1 = la.b1 * x - la.a1 * y + la.z2; la.z2 = la.b2 * x - la.a2 * y;
      const l = lb.b0 * y + lb.z1; lb.z1 = lb.b1 * y - lb.a1 * l + lb.z2; lb.z2 = lb.b2 * y - lb.a2 * l;
      const h = hp.b0 * x + hp.z1; hp.z1 = hp.b1 * x - hp.a1 * h + hp.z2; hp.z2 = hp.b2 * x - hp.a2 * h;
      accLow += l * l; accFull += x * x; accHigh += h * h;
      if (++count === hop) {
        const eLow = Math.log(accLow / hop + this.floor);
        const eFull = Math.log(accFull / hop + this.floor);
        const eHigh = Math.log(accHigh / hop + this.floor);
        if (this.primed) {
          const fLow = Math.max(0, eLow - this.prevLow);
          const fFull = Math.max(0, eFull - this.prevFull);
          const fHigh = Math.max(0, eHigh - this.prevHigh);
          emit(fLow + 0.6 * fFull + 0.4 * fHigh, fLow);
        }
        this.prevLow = eLow; this.prevFull = eFull; this.prevHigh = eHigh; this.primed = true;
        accLow = 0; accFull = 0; accHigh = 0; count = 0;
      }
    }
    this.accLow = accLow; this.accFull = accFull; this.accHigh = accHigh; this.count = count;
  }
}

function smooth(v) {
  const k = [1, 2, 3, 2, 1], n = v.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < 5; j++) { const idx = i + j - 2; if (idx >= 0 && idx < n) s += k[j] * v[idx]; }
    out[i] = s / 9;
  }
  return out;
}

/** Autocorrelación + peine de múltiplos + refinamiento subcuadro. Devuelve {bpm, confidence, periodFrames} o null. */
export function estimateTempo(onsets, frameRate, minBPM, maxBPM) {
  const n = onsets.length, maxLag = 60 * frameRate / minBPM, lagLimit = Math.floor(n / 2);
  if (!(minBPM > 0 && maxBPM > minBPM && lagLimit > maxLag * 2 + 2)) return null;
  const sm = smooth(onsets);
  let mean = 0; for (let i = 0; i < n; i++) mean += sm[i]; mean /= n;
  const x = new Float64Array(n); for (let i = 0; i < n; i++) x[i] = sm[i] - mean;

  const acf = new Float64Array(lagLimit + 1);
  for (let lag = 0; lag <= lagLimit; lag++) {
    let s = 0; const m = n - lag;
    for (let i = 0; i < m; i++) s += x[i] * x[i + lag];
    acf[lag] = s / m;
  }
  if (!(acf[0] > 1e-12)) return null;
  const a0 = acf[0]; for (let i = 0; i <= lagLimit; i++) acf[i] /= a0;

  const acfAt = lag => {
    const i = Math.floor(lag);
    if (i < 0 || i + 1 > lagLimit) return 0;
    const f = lag - i; return acf[i] * (1 - f) + acf[i + 1] * f;
  };
  const comb = lag => {
    let s = 0, w = 0;
    for (let k = 1; k <= 4 && k * lag < lagLimit - 1; k++) { const wk = 1 / Math.sqrt(k); s += wk * acfAt(k * lag); w += wk; }
    return w > 0 ? s / w : 0;
  };

  const scores = [];
  let best = null;
  for (let bpm = minBPM; bpm <= maxBPM; bpm += 0.25) {
    const sc = comb(60 * frameRate / bpm); scores.push(sc);
    if (!best || sc > best.score) best = { bpm, score: sc };
  }
  if (!best) return null;
  const sorted = scores.slice().sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)];
  const confidence = Math.max(0, Math.min(1, (best.score - median) / Math.max(1e-6, 1 - median) * 2));

  let lag = 60 * frameRate / best.bpm;
  for (let iter = 0; iter < 2; iter++) {
    let num = 0, den = 0;
    for (let k = 1; k * lag + 3 < lagLimit; k++) {
      const center = Math.round(k * lag), radius = Math.max(2, Math.floor(lag * 0.04));
      let peak = center, peakVal = -Infinity;
      for (let j = Math.max(1, center - radius); j <= Math.min(lagLimit - 1, center + radius); j++)
        if (acf[j] > peakVal) { peak = j; peakVal = acf[j]; }
      if (peak > 0 && peak < lagLimit && peakVal > 0) {
        const y0 = acf[peak - 1], y1 = acf[peak], y2 = acf[peak + 1], d = y0 - 2 * y1 + y2;
        const off = d < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / d)) : 0;
        const p = peak + off;
        num += peakVal * k * p; den += peakVal * k * k;
      }
    }
    if (den > 0) { const r = num / den; if (Math.abs(r - lag) < lag * 0.02) lag = r; }
  }
  const bpm = Math.max(minBPM, Math.min(maxBPM, 60 * frameRate / lag));
  return { bpm, confidence, periodFrames: lag };
}

/** Cuadros transcurridos desde el último beat (alinea un tren de pulsos con la envolvente). */
export function framesSinceLastBeat(onsets, period) {
  const n = onsets.length;
  if (!(period >= 2 && n > period * 2)) return null;
  const sm = smooth(onsets), steps = Math.floor(period);
  let bestOffset = 0, bestScore = -Infinity;
  for (let offset = 0; offset < steps; offset++) {
    let s = 0, w = 1;
    for (let pos = n - 1 - offset; pos >= 0; pos -= period) {
      const idx = Math.min(n - 1, Math.round(pos));
      s += w * sm[idx]; w *= 0.97;
    }
    if (s > bestScore) { bestScore = s; bestOffset = offset; }
  }
  return bestOffset;
}

export const defaultConfig = Object.freeze({
  minBPM: 80, maxBPM: 160, windowSeconds: 10, updateInterval: 0.5,
  minimumSeconds: 4, minimumConfidence: 0.35,
});

/** Detector en streaming: ventana deslizante, mediana y detección de cambio de tema. */
export class BPMDetector {
  constructor(sampleRate, config = {}) {
    this.sampleRate = sampleRate;
    this.onset = new OnsetDetector(sampleRate);
    this.frameRate = this.onset.frameRate;
    this.combined = []; this.low = [];
    this.framesSinceUpdate = 0;
    this.recent = []; this.pending = [];
    this.config = { ...defaultConfig };
    this.setConfig(config);
  }
  setConfig(patch) {
    const old = this.config;
    this.config = { ...old, ...patch };
    if (old.minBPM !== this.config.minBPM || old.maxBPM !== this.config.maxBPM) this.resetTracking();
    this.capacity = Math.max(1, Math.floor(this.config.windowSeconds * this.frameRate));
  }
  reset() {
    this.onset.reset(); this.combined = []; this.low = []; this.framesSinceUpdate = 0; this.resetTracking();
  }
  resetTracking() { this.recent = []; this.pending = []; }

  /** Alimenta audio mono (Float32Array). Devuelve una lectura cada updateInterval s, o null. */
  process(samples) {
    const updateFrames = Math.max(1, Math.floor(this.config.updateInterval * this.frameRate));
    let reading = null;
    this.onset.process(samples, (c, l) => {
      // Fase: graves (bombo) + algo de banda completa, para que también funcione con clics sin graves.
      this.combined.push(c); this.low.push(l + 0.25 * c);
      this.framesSinceUpdate++;
      if (this.combined.length > this.capacity * 2) {
        this.combined.splice(0, this.combined.length - this.capacity);
        this.low.splice(0, this.low.length - this.capacity);
      }
      if (this.framesSinceUpdate >= updateFrames) {
        this.framesSinceUpdate = 0;
        const r = this.analyze(); if (r) reading = r;
      }
    });
    return reading;
  }

  analyze() {
    const cfg = this.config;
    if (this.combined.length < Math.floor(cfg.minimumSeconds * this.frameRate)) return null;
    const window = this.combined.slice(-this.capacity);
    const est = estimateTempo(window, this.frameRate, cfg.minBPM, cfg.maxBPM);
    if (!est) return null;
    if (est.confidence >= cfg.minimumConfidence) this.track(est.bpm);
    const smoothed = this.recent.length ? median(this.recent) : null;
    const stable = this.recent.length >= 3 && Math.max(...this.recent) - Math.min(...this.recent) < 0.3;
    const period = smoothed != null ? 60 * this.frameRate / smoothed : est.periodFrames;
    const since = framesSinceLastBeat(this.low.slice(-this.capacity), period);
    return {
      bpm: smoothed, rawBPM: est.bpm, confidence: est.confidence, isStable: stable,
      secondsSinceLastBeat: since == null ? null : since / this.frameRate,
      beatPeriod: period / this.frameRate,
    };
  }

  track(bpm) {
    if (!this.recent.length) { this.recent = [bpm]; return; }
    const current = median(this.recent);
    if (Math.abs(bpm - current) <= 1.5) {
      this.pending = [];
      this.recent.push(bpm); if (this.recent.length > 5) this.recent.shift();
    } else {
      this.pending.push(bpm);
      if (this.pending.length >= 2) {
        const [a, b] = this.pending.slice(-2);
        if (Math.abs(a - b) <= 1.0) { this.recent = [a, b]; this.pending = []; }
        else this.pending = this.pending.slice(-1);
      }
    }
  }
}

function median(v) {
  const s = v.slice().sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m];
}

/** Tap tempo por regresión lineal. */
export class TapTempo {
  constructor() { this.taps = []; this.maxTaps = 12; this.resetAfter = 2.0; }
  tap(t) {
    const last = this.taps[this.taps.length - 1];
    if (last != null && (t - last > this.resetAfter || t <= last)) this.taps = [];
    this.taps.push(t);
    if (this.taps.length > this.maxTaps) this.taps.splice(0, this.taps.length - this.maxTaps);
    return this.bpm;
  }
  reset() { this.taps = []; }
  get bpm() {
    const n = this.taps.length; if (n < 3) return null;
    const mi = (n - 1) / 2, mt = this.taps.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0;
    this.taps.forEach((t, i) => { const d = i - mi; num += d * (t - mt); den += d * d; });
    return den > 0 && num > 0 ? 60 / (num / den) : null;
  }
}
