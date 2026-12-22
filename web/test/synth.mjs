// Pista sintética tipo house (equivalente a Tests/BPMCoreTests/SyntheticAudio.swift).
export function splitmix(seed) {
  let s = BigInt.asUintN(64, BigInt(seed));
  const next = () => {
    s = BigInt.asUintN(64, s + 0x9E3779B97F4A7C15n);
    let z = s;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94D049BB133111EBn);
    return z ^ (z >> 31n);
  };
  const unit = () => Number(next() >> 11n) / 2 ** 53;
  return { unit, noise: () => unit() * 2 - 1 };
}

export function renderTrack({ sampleRate = 44100, seconds = 20, bpmAt = () => 128, noiseLevel = 0.02,
                              crackle = true, includeKick = true, seed = 42 } = {}) {
  const rng = splitmix(seed), n = Math.floor(seconds * sampleRate), out = new Float32Array(n);
  let beatPos = 0, last = -1; const times = [];
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate; beatPos += bpmAt(t) / 60 / sampleRate;
    const b = Math.floor(beatPos * 2); if (b !== last) { times.push(t); last = b; }
  }
  times.forEach((start, idx) => {
    const s0 = Math.floor(start * sampleRate), onBeat = idx % 2 === 0, bi = Math.floor(idx / 2);
    if (onBeat && includeKick) {
      let ph = 0;
      for (let j = 0; j < 0.25 * sampleRate && s0 + j < n; j++) {
        const tt = j / sampleRate; ph += 2 * Math.PI * (50 + 70 * Math.exp(-tt * 30)) / sampleRate;
        out[s0 + j] += Math.sin(ph) * Math.exp(-tt * 12) * 0.8;
      }
      if (bi % 2 === 1) for (let j = 0; j < 0.12 * sampleRate && s0 + j < n; j++)
        out[s0 + j] += rng.noise() * Math.exp(-j / sampleRate * 30) * 0.25;
    } else if (!onBeat) {
      let prev = 0;
      for (let j = 0; j < 0.08 * sampleRate && s0 + j < n; j++) {
        const w = rng.noise(); out[s0 + j] += (w - prev) * Math.exp(-j / sampleRate * 40) * 0.15; prev = w;
      }
      const f = [55.0, 65.4, 73.4, 49.0][bi % 4];
      for (let j = 0; j < 0.18 * sampleRate && s0 + j < n; j++) {
        const tt = j / sampleRate;
        out[s0 + j] += Math.sin(2 * Math.PI * f * tt) * Math.min(1, tt * 200) * Math.exp(-tt * 8) * 0.35;
      }
    }
  });
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    out[i] += (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t)) * 0.03;
    out[i] += rng.noise() * noiseLevel;
    if (crackle && rng.unit() < 0.0004) out[i] += rng.noise() * 0.4;
  }
  return out;
}

export function writeWav(samples, sampleRate) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i] * 0.8)) * 32767), 44 + i * 2);
  return buf;
}
