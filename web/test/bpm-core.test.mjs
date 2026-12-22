import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BPMDetector, TapTempo } from '../bpm-core.js';
import { renderTrack, splitmix } from './synth.mjs';

function run(samples, sr, config = {}) {
  const d = new BPMDetector(sr, config), out = [];
  for (let i = 0; i < samples.length; i += 2048) {
    const r = d.process(samples.subarray(i, Math.min(i + 2048, samples.length)));
    if (r) out.push(r);
  }
  return out;
}
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} esperado ${b}±${tol}, obtenido ${a}`);

test('128 BPM', () => {
  const r = run(renderTrack(), 44100).at(-1);
  near(r.bpm, 128, 0.05); assert.ok(r.isStable); assert.ok(r.confidence > 0.3);
});

test('tempos fraccionales a 48 kHz', () => {
  for (const bpm of [118.3, 123.75, 126.4, 133.1, 140.0])
    near(run(renderTrack({ sampleRate: 48000, bpmAt: () => bpm }), 48000).at(-1).bpm, bpm, 0.1, `${bpm}:`);
});

test('drum & bass respeta el rango', () => {
  const s = renderTrack({ bpmAt: () => 174 });
  near(run(s, 44100, { minBPM: 90, maxBPM: 180 }).at(-1).bpm, 174, 0.15);
  near(run(s, 44100).at(-1).bpm, 87, 0.1);
});

test('sigue un cambio de tema', () => {
  const a = renderTrack({ seconds: 15, bpmAt: () => 124 }), b = renderTrack({ seconds: 15, bpmAt: () => 132, seed: 7 });
  const s = new Float32Array(a.length + b.length); s.set(a); s.set(b, a.length);
  near(run(s, 44100).at(-1).bpm, 132, 0.1);
});

test('sigue el pitch fader', () => {
  const s = renderTrack({ seconds: 30, bpmAt: t => 124 * (1 + Math.min(Math.max((t - 5) / 10, 0), 1) * 0.025) });
  near(run(s, 44100).at(-1).bpm, 127.1, 0.1);
});

test('grabación ruidosa', () => {
  near(run(renderTrack({ bpmAt: () => 122, noiseLevel: 0.15 }), 44100).at(-1).bpm, 122, 0.15);
});

test('el ruido puro no inventa BPM', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const rng = splitmix(seed), n = 44100 * 12, s = new Float32Array(n);
    for (let i = 0; i < n; i++) s[i] = rng.noise() * 0.2 + (rng.unit() < 0.0005 ? rng.noise() * 0.6 : 0);
    const rs = run(s, 44100);
    assert.ok(Math.max(...rs.map(r => r.confidence)) < 0.35, `seed ${seed}`);
    assert.equal(rs.at(-1).bpm, null, `seed ${seed}`);
  }
});

test('fase del beat', () => {
  const s = renderTrack({ seconds: 12.25, bpmAt: () => 120 });
  const r = run(s, 44100, { updateInterval: 0.01 }).at(-1);
  const expected = (s.length / 44100) % 0.5;
  let err = Math.abs(r.secondsSinceLastBeat - expected); err = Math.min(err, 0.5 - err);
  assert.ok(err < 0.03, `since=${r.secondsSinceLastBeat} expected=${expected}`);
});

test('tap tempo', () => {
  const t = new TapTempo(); let bpm;
  for (let i = 0; i < 8; i++) bpm = t.tap(10 + i * 0.5 + (i % 2 ? -0.01 : 0.01));
  near(bpm, 120, 1);
  t.tap(20); assert.equal(t.taps.length, 1); assert.equal(t.bpm, null);
});

test('fase con metrónomo (clics agudos, sin graves)', () => {
  const sr = 44100, P = 0.5, n = Math.floor(12.2 * sr), s = new Float32Array(n);
  const rng = splitmix(5);
  for (let b = 0; b * P * sr < n; b++) {
    const s0 = Math.floor(b * P * sr);
    for (let j = 0; j < 0.02 * sr && s0 + j < n; j++)  // clic de 2,5 kHz con caída rápida
      s[s0 + j] += Math.sin(2 * Math.PI * 2500 * j / sr) * Math.exp(-j / sr * 300) * 0.5;
  }
  // Ruido de sala: zumbido grave (ruido filtrado a ~100 Hz) más ruido blanco suave.
  let lp = 0;
  for (let i = 0; i < n; i++) { lp += (rng.noise() - lp) * 0.014; s[i] += lp * 0.5 + rng.noise() * 0.01; }
  const r = run(s, sr, { updateInterval: 0.01 }).at(-1);
  near(r.bpm, 120, 0.1);
  const expected = (n / sr) % P;
  let err = Math.abs(r.secondsSinceLastBeat - expected); err = Math.min(err, P - err);
  assert.ok(err < 0.03, `since=${r.secondsSinceLastBeat} expected=${expected}`);
});
