import { BPMDetector } from '../../bpm-core.js';
import { renderTrack } from '../synth.mjs';
const sr = 44100;
for (const [label, gA, gB] of [['solo B (perilla en CUE)', 0, 1], ['A y B iguales (perilla al medio)', 1, 1], ['A fuerte, B suave', 1, 0.5], ['A suave, B fuerte', 0.5, 1]]) {
  const a = renderTrack({ sampleRate: sr, seconds: 20, bpmAt: () => 125 });
  const b = renderTrack({ sampleRate: sr, seconds: 20, bpmAt: () => 128, seed: 7 });
  const s = a.map((x, i) => gA * x + gB * b[i]);
  const d = new BPMDetector(sr); const rs = [];
  for (let i = 0; i < s.length; i += 2048) { const r = d.process(s.subarray(i, i + 2048)); if (r) rs.push(r); }
  const last = rs.at(-1), conf = rs.slice(-10).map(r => r.confidence.toFixed(2)).join(' ');
  console.log(label.padEnd(34), 'B mostrado:', last.bpm == null ? 'nada' : last.bpm.toFixed(2), '| crudo', last.rawBPM.toFixed(2), '| confianza', conf);
}
