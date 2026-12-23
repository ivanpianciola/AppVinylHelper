import { BPMDetector } from '../../bpm-core.js';
import { renderTrack } from '../synth.mjs';
const sr = 44100;
// Varias bajadas/subidas de pitch, como un DJ ajustando.
const cases = [
  { f: t => t < 6 ? 122 : t < 22 ? 122 - 10 * (t - 6) / 16 : 112, rampEnd: 22, final: 112 },
  { f: t => t < 6 ? 118 : t < 10 ? 118 + 2 * (t - 6) / 4 : 120, rampEnd: 10, final: 120 },        // ajuste corto
  { f: t => t < 6 ? 126 : t < 9 ? 126 - 1.5 * (t - 6) / 3 : 124.5, rampEnd: 9, final: 124.5 },
];
const sims = cases.map(c => {
  const s = renderTrack({ sampleRate: sr, seconds: c.rampEnd + 16, bpmAt: c.f, seed: 7 });
  const d = new BPMDetector(sr, { windowSeconds: 5 }); const out = [];
  for (let i = 0; i < s.length; i += 2048) { const r = d.process(s.subarray(i, i + 2048)); if (r) out.push([(i + 2048) / sr, r]); }
  return { c, out };
});
function run(proj, regWin, alpha) {
  let tot = 0, over = 0, settle = 0;
  for (const { c, out } of sims) {
    let raw = [], live = null; const errs = [], post = [];
    for (const [t, r] of out) {
      if (r.confidence < 0.35) continue;
      if (live != null && Math.abs(r.rawBPM - live) > 4) raw = [];
      raw.push([t, r.rawBPM]); while (raw.length && t - raw[0][0] > regWin) raw.shift();
      let est = r.rawBPM;
      if (raw.length >= 4) {
        const n = raw.length, mt = raw.reduce((a, p) => a + p[0], 0) / n, mb = raw.reduce((a, p) => a + p[1], 0) / n;
        let num = 0, den = 0; for (const [x, y] of raw) { num += (x - mt) * (y - mb); den += (x - mt) ** 2; }
        const slope = den > 0 ? num / den : 0, now = mb + slope * (t - mt);
        est = Math.abs(slope) > 0.05 ? now + slope * proj : now;
      }
      live = live == null || Math.abs(est - live) > 4 ? est : live + alpha * (est - live);
      if (t > 8 && t < c.rampEnd) errs.push(Math.abs(live - c.f(t)));
      if (t >= c.rampEnd) post.push([t, live - c.final]);
    }
    tot += errs.reduce((a, b) => a + b, 0) / errs.length;
    over = Math.max(over, ...post.map(p => Math.abs(p[1])));
    const lastBad = post.filter(p => Math.abs(p[1]) > 0.1).at(-1);
    settle = Math.max(settle, lastBad ? lastBad[0] - c.rampEnd : 0);
  }
  return { ramp: tot / sims.length, over, settle };
}
for (const c of [[1.9,0.8],[0.5,0.6],[1.0,0.6],[1.4,0.6]]) { const r = run(c[0], 1.5, c[1]); console.log(`sint. proj ${c[0]} alfa ${c[1]} | error moviendo ${r.ramp.toFixed(2)} | se pasa ${r.over.toFixed(2)} | asentarse ${r.settle.toFixed(1)} s`); }
