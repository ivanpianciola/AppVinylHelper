import fs from 'node:fs';
import { BPMDetector, OnsetDetector, estimateTempo } from '../../bpm-core.js';
const buf = fs.readFileSync(process.argv[2]);
const sr = buf.readUInt32LE(24), n = (buf.length - 44) / 2, x = new Float32Array(n);
for (let i = 0; i < n; i++) x[i] = buf.readInt16LE(44 + 2 * i) / 32768;
// Referencia no causal: tempo con ventana centrada de 6 s (usa audio "del futuro").
const od = new OnsetDetector(sr), on = []; od.process(x, c => on.push(c)); const fr = od.frameRate;
const ref = t => { const a = Math.round((t - 3) * fr), b = Math.round((t + 3) * fr); if (a < 0 || b > on.length) return null;
  const e = estimateTempo(on.slice(a, b), fr, 80, 160); return e && e.confidence > 0.35 ? e.bpm : null; };
// Lecturas en vivo como en la app (ventana de 5 s).
const d = new BPMDetector(sr, { windowSeconds: 5 }); const reads = [];
for (let i = 0; i < n; i += 2048) { const r = d.process(x.subarray(i, i + 2048)); if (r) reads.push([(i + 2048) / sr, r]); }
const refs = reads.map(([t]) => ref(t));
function sim({ proj, regWin, alpha, confirm }) {
  let raw = [], live = null, pend = []; const out = [];
  for (const [t, r] of reads) {
    if (r.confidence >= 0.35) {
      let v = r.rawBPM;
      if (live != null && Math.abs(v - live) > 4) {          // ¿salto real o lectura falsa?
        pend.push(v);
        const ok = pend.length >= confirm && (confirm < 2 || Math.abs(pend.at(-1) - pend.at(-2)) <= 1.5);
        if (confirm > 1 && !ok) { out.push(live); continue; }
        raw = []; live = null; pend = [];
      } else pend = [];
      raw.push([t, v]); while (raw.length && t - raw[0][0] > regWin) raw.shift();
      let est = v;
      if (raw.length >= 4) {
        const k = raw.length, mt = raw.reduce((a, p) => a + p[0], 0) / k, mb = raw.reduce((a, p) => a + p[1], 0) / k;
        let num = 0, den = 0; for (const [a, b] of raw) { num += (a - mt) * (b - mb); den += (a - mt) ** 2; }
        const s = den > 0 ? num / den : 0, now = mb + s * (t - mt);
        est = Math.abs(s) > 0.05 ? now + s * proj : now;
      }
      live = live == null ? est : live + alpha * (est - live);
    }
    out.push(live);
  }
  let err = 0, k = 0, worst = 0, jit = 0;
  out.forEach((v, i) => { if (reads[i][0] < 8) return; if (v != null && refs[i] != null) { const e = Math.abs(v - refs[i]); err += e; k++; worst = Math.max(worst, e); }
    if (i && v != null && out[i - 1] != null) jit += Math.abs(v - out[i - 1]); });
  const cnt = out.filter((_, i) => reads[i][0] >= 8).length;
  return { err: err / k, worst, jit: jit / cnt };
}
for (const c of [[1.9,0.8,1],[0.5,0.6,2],[1.0,0.6,2],[1.4,0.6,2]]) { const r = sim({ proj: c[0], regWin: 1.5, alpha: c[1], confirm: c[2] }); console.log(`real  proj ${c[0]} alfa ${c[1]} confirma ${c[2]} | error ${r.err.toFixed(2)} | peor ${r.worst.toFixed(2)} | movimiento ${r.jit.toFixed(2)}`); }
