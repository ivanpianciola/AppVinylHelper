// Genera los audios de prueba que usan los scripts de test/e2e.
// Uso (desde web/): node test/tools/make-wavs.mjs /carpeta/temporal
//  - /carpeta/temporal/track126.wav: "micrófono" simulado de Chromium (126,4 BPM).
//  - web/_*.wav: archivos para ?testaudio= (ignorados por git; no subirlos).
import fs from 'node:fs';
import path from 'node:path';
import { renderTrack, writeWav, splitmix } from '../synth.mjs';

const out = process.argv[2] || '.';
const web = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const cat = (a, b) => { const s = new Float32Array(a.length + b.length); s.set(a); s.set(b, a.length); return s; };
const stereo = (L, R, sr) => {   // WAV de 2 canales (cada canal un disco, como con MONO SPLIT)
  const n = L.length, b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 4, 28); b.writeUInt16LE(4, 32);
  b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  const q = x => Math.round(Math.max(-1, Math.min(1, x * 0.8)) * 32767);
  for (let i = 0; i < n; i++) { b.writeInt16LE(q(L[i]), 44 + 4 * i); b.writeInt16LE(q(R[i]), 46 + 4 * i); }
  return b;
};
const w = (file, buf) => { fs.writeFileSync(file, buf); console.log('escrito', file); };

w(path.join(out, 'track126.wav'), writeWav(renderTrack({ sampleRate: 48000, seconds: 30, bpmAt: () => 126.4 }), 48000));
w(path.join(web, '_t125.wav'), writeWav(renderTrack({ sampleRate: 48000, seconds: 20, bpmAt: () => 125 }), 48000));
// Disco A 15 s y luego B (como cambiar el CUE): 128, 125.05 y 150 BPM.
for (const [name, bpm] of [['_ab128.wav', 128], ['_ab125.wav', 125.05], ['_ab150.wav', 150]]) {
  const a = renderTrack({ sampleRate: 48000, seconds: 15, bpmAt: () => (name === '_ab150.wav' ? 120 : 125) });
  w(path.join(web, name), writeWav(cat(a, renderTrack({ sampleRate: 48000, seconds: 25, bpmAt: () => bpm, seed: 7 })), 48000));
}
// A a 112 y B bajando el pitch de 122 a 112 en 16 s (para test/e2e/ramp.js).
const bf = t => (t < 6 ? 122 : t < 22 ? 122 - 10 * (t - 6) / 16 : 112);
w(path.join(web, '_ramp.wav'), writeWav(cat(renderTrack({ sampleRate: 44100, seconds: 15, bpmAt: () => 112 }),
  renderTrack({ sampleRate: 44100, seconds: 34, bpmAt: bf, seed: 7 })), 44100));
// Metrónomo de clics con zumbido de sala.
{
  const sr = 48000, n = 20 * sr, s = new Float32Array(n), rng = splitmix(9); let lp = 0;
  for (let b = 0; b * 0.5 * sr < n; b++) { const s0 = Math.floor(b * 0.5 * sr); for (let j = 0; j < 0.02 * sr && s0 + j < n; j++) s[s0 + j] += Math.sin(2 * Math.PI * 2500 * j / sr) * Math.exp(-j / sr * 300) * 0.5; }
  for (let i = 0; i < n; i++) { lp += (rng.noise() - lp) * 0.014; s[i] += lp * 0.5 + rng.noise() * 0.01; }
  w(path.join(web, '_click120.wav'), writeWav(s, sr));
}
w(path.join(web, '_stereo.wav'), stereo(renderTrack({ sampleRate: 44100, seconds: 20, bpmAt: () => 128, seed: 7 }),
  renderTrack({ sampleRate: 44100, seconds: 20, bpmAt: () => 120 }), 44100));
