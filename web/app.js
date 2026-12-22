import { BPMDetector, TapTempo } from './bpm-core.js';

const $ = id => document.getElementById(id);
const ui = {
  bpm: $('bpm'), conf: $('conf'), state: $('state'), raw: $('raw'), level: $('level'), err: $('err'),
  listen: $('listen'), hold: $('hold'), reset: $('reset'), tap: $('tap'), tapBpm: $('tapBpm'),
  range: $('range'), fast: $('fast'), precise: $('precise'), pulse: $('pulse'), ring: $('ring'), history: $('history'),
};

// ---- Preferencias (se recuerdan entre usos) ----
const prefs = (() => { try { return JSON.parse(localStorage.getItem('vinylbpm') || '{}'); } catch { return {}; } })();
const savePrefs = () => { try { localStorage.setItem('vinylbpm', JSON.stringify(prefs)); } catch {} };
if (prefs.min) ui.range.value = String(prefs.min);
const applyFlip = () => {
  document.documentElement.classList.toggle('flipped', !!prefs.flip);
  $('flip').setAttribute('aria-pressed', String(!!prefs.flip));
};
applyFlip();
let windowSeconds = prefs.window === 6 ? 6 : 10;

const config = () => {
  const min = Number(ui.range.value);
  return { minBPM: min, maxBPM: min * 2, windowSeconds };
};

// ---- Estado ----
let ctx = null, stream = null, node = null, detector = null, wakeLock = null;
let listening = false, held = false;
let shown = null;
const history = [];
const tap = new TapTempo();
let tapUntil = 0, tapTimer = null;   // mientras se toca TAP, el número grande muestra el tap

// ---- Audio ----
async function start() {
  ui.err.textContent = '';
  // Si el micrófono sigue abierto desde la última vez (Parar solo pausa), se retoma sin volver a pedir permiso.
  if (stream && ctx && node && stream.getAudioTracks()[0]?.readyState === 'live') {
    try {
      detector.reset(); clockOffset = null; clockSamples = []; clearPhase();
      shown = null; ui.bpm.classList.remove('stable'); ui.raw.textContent = '';
      await ctx.resume();
      listening = true;
      ui.state.textContent = 'Escuchando… (necesita unos 5 s de ritmo claro)';
      await keepAwake();
      render();
      return;
    } catch { release(); }
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    ui.err.textContent = 'Este navegador no da acceso al micrófono. Abre la página en Safari con https.';
    return;
  }
  try {
    // Sin cancelación de eco, supresión de ruido ni control de ganancia: esos filtros de "voz"
    // aplastan el bombo y los ataques que el detector necesita.
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule('worklet.js');
    const src = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, 'capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    const mute = ctx.createGain(); mute.gain.value = 0;   // el worklet sólo corre si está conectado a la salida
    src.connect(node).connect(mute).connect(ctx.destination);
    // Solo para tests: ?testaudio=archivo.wav reproduce un archivo por el detector en vez del micrófono.
    const testAudio = new URLSearchParams(location.search).get('testaudio');
    if (testAudio) {
      src.disconnect();
      const buf = await ctx.decodeAudioData(await (await fetch(testAudio)).arrayBuffer());
      const player = ctx.createBufferSource(); player.buffer = buf; player.loop = true;
      player.connect(node);
      window.__testStart = ctx.currentTime + 0.1; player.start(window.__testStart);
    }
    detector = new BPMDetector(ctx.sampleRate, config());
    node.port.onmessage = e => onAudio(e.data.samples, e.data.endTime);
    const track = stream.getAudioTracks()[0];
    // WebKit a veces no termina el micrófono al ir a segundo plano: lo silencia (llegan ceros).
    track.addEventListener('mute', () => {
      if (listening) ui.err.textContent = 'El sistema pausó el micrófono (pantalla bloqueada u otra app). Vuelve a la app; si no se recupera, toca Parar y Escuchar.';
    });
    track.addEventListener('unmute', () => { ui.err.textContent = ''; });
    track.addEventListener('ended', () => {
      release();
      ui.err.textContent = 'iOS cortó el micrófono (¿cambiaste de app o bloqueaste la pantalla?). Toca Escuchar de nuevo.';
    });
    if (ctx.state !== 'running') await ctx.resume();
    listening = true;
    ui.state.textContent = 'Escuchando… (necesita unos 5 s de ritmo claro)';
    await keepAwake();
    render();
  } catch (e) {
    release();
    ui.err.textContent = e && e.name === 'NotAllowedError'
      ? 'Sin permiso de micrófono. En el iPhone: Ajustes › Safari › Micrófono › Permitir (o toca "aA" en la barra de Safari › Ajustes del sitio web).'
      : 'No se pudo abrir el micrófono: ' + (e && e.message || e);
  }
}

/** Parar: deja de analizar pero mantiene el micrófono abierto, para no pedir permiso otra vez. */
function pause() {
  listening = false;
  ctx && ctx.suspend().catch(() => {});
  clockOffset = null; clockSamples = [];
  clearPhase();
  wakeLock && wakeLock.release().catch(() => {}); wakeLock = null;
  ui.level.style.width = '0';
  render();
}

/** Cierra el micrófono del todo (errores, o la app pasa a segundo plano estando parada). */
function release() {
  listening = false;
  node && (node.port.onmessage = null);
  stream && stream.getTracks().forEach(t => t.stop());
  ctx && ctx.close().catch(() => {});
  ctx = stream = node = detector = null;
  clockOffset = null; clockSamples = [];
  clearPhase();
  wakeLock && wakeLock.release().catch(() => {}); wakeLock = null;
  ui.level.style.width = '0';
  render();
}

function onAudio(samples, endTime) {
  if (!detector) return;
  syncClock(endTime);
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const db = 10 * Math.log10(sum / samples.length + 1e-12);
  const lv = Math.min(1, Math.max(0, (db + 60) / 60));
  ui.level.style.width = (lv * 100).toFixed(1) + '%';
  ui.level.style.background = lv > 0.95 ? '#ff7a7a' : 'var(--ok)';

  const r = detector.process(samples);
  if (!r) return;
  ui.conf.style.width = (r.confidence * 100).toFixed(0) + '%';
  ui.conf.style.background = r.confidence > 0.6 ? 'var(--ok)' : r.confidence > 0.35 ? 'var(--warn)' : '#ff7a7a';
  ui.raw.textContent = 'instantáneo ' + r.rawBPM.toFixed(2);
  if (held) return;
  shown = r.bpm;
  ui.bpm.classList.toggle('stable', r.isStable);
  ui.state.textContent = r.bpm == null ? 'Escuchando… (necesita unos 5 s de ritmo claro)' : r.isStable ? 'Estable' : 'Ajustando';
  // 0,025 s: el detector registra el ataque un poco después del golpe real (medido en tests).
  if (r.bpm != null && r.secondsSinceLastBeat != null) updatePhase(endTime - r.secondsSinceLastBeat - 0.025, r.beatPeriod, r.bpm, endTime);
  else if (r.bpm == null) clearPhase();
  if (r.bpm != null) {
    const now = performance.now() / 1000;
    history.push([now, r.bpm]);
    while (history.length && now - history[0][0] > 90) history.shift();
  }
  render();
}

async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { wakeLock = null; }
}

// ---- Fase del beat (para el destello) ----
// anchor: el momento de un beat (reloj de captura); period: duración del beat en s.
// La detección propone una fase cada 0,5 s: la seguimos de forma suave y solo saltamos a otra
// fase si se confirma 4 veces seguidas (así no salta entre bombo y contratiempo).
// Si tocas TAP sobre el bombo mientras escucha, la fase queda fijada a tus toques: eso corrige
// tanto un bajo en contratiempo que engaña al detector como la demora del micrófono.
const phase = { anchor: null, period: null, flips: 0, locked: false, bpm: null };
let syncTaps = [], syncBase = null;
const wrap = (x, p) => ((x % p) + p * 1.5) % p - p / 2;

function clearPhase() {
  Object.assign(phase, { anchor: null, period: null, flips: 0, locked: false, bpm: null });
  syncTaps = []; syncBase = null;
}

function updatePhase(candidate, period, bpm, now) {
  if (phase.bpm != null && Math.abs(bpm - phase.bpm) > 1.5) clearPhase();   // otro tema
  phase.bpm = bpm;
  // Antes de cambiar el período, llevamos el ancla al último beat para no correr la fase.
  if (phase.anchor != null && phase.period) phase.anchor += Math.floor((now - phase.anchor) / phase.period) * phase.period;
  phase.period = period;
  if (phase.anchor == null) { phase.anchor = candidate; phase.flips = 0; return; }
  if (phase.locked) return;
  const d = wrap(candidate - phase.anchor, period);
  if (Math.abs(d) < 0.2 * period) { phase.anchor += 0.3 * d; phase.flips = 0; }
  else if (++phase.flips >= 4) { phase.anchor = candidate; phase.flips = 0; }
}

const syncingPhase = () => listening && shown != null && phase.anchor != null && phase.period > 0;

/** Un toque de TAP (reloj de captura). Con 2 toques o más, la fase pasa a ser el promedio de los toques. */
function syncTap(t, newSequence) {
  if (t == null || !phase.period) return;
  if (newSequence) { syncTaps = []; syncBase = phase.anchor; }
  syncTaps.push(t);
  if (syncTaps.length < 2 || syncBase == null) return;
  const mean = syncTaps.reduce((s, x) => s + wrap(x - syncBase, phase.period), 0) / syncTaps.length;
  phase.anchor = syncBase + mean;
  phase.locked = true;
}

// ---- Interfaz ----
function render() {
  ui.listen.textContent = listening ? 'Parar' : 'Escuchar';
  ui.listen.classList.toggle('on', listening);
  ui.hold.setAttribute('aria-pressed', String(held));
  const tapping = performance.now() < tapUntil;
  ui.bpm.classList.toggle('held', held && !tapping);
  ui.bpm.classList.toggle('tap', tapping);
  if (tapping && syncingPhase()) {
    ui.bpm.textContent = shown.toFixed(1);
    const n = syncTaps.length;
    $('unit').textContent = n < 2 ? 'TAP sobre el bombo para sincronizar…' : `Fase sincronizada · ${n} toques`;
  } else if (tapping) {
    const b = tap.bpm, n = tap.taps.length;
    ui.bpm.textContent = b == null ? '–––.–' : b.toFixed(1);
    $('unit').textContent = b == null ? `TAP · sigue tocando (${n}/3)` : `TAP · ${n} toques`;
  } else {
    ui.bpm.textContent = shown == null ? '–––.–' : shown.toFixed(1);
    $('unit').textContent = held ? 'CONGELADO' : phase.locked ? 'BPM · fase por TAP' : 'BPM';
  }
  ui.fast.setAttribute('aria-pressed', String(windowSeconds === 6));
  ui.precise.setAttribute('aria-pressed', String(windowSeconds === 10));
  if (!listening) { ui.state.textContent = shown == null ? 'Toca Escuchar' : 'Detenido'; ui.conf.style.width = '0'; }
  drawHistory();
}

function drawHistory() {
  const c = ui.history, dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr; }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  if (history.length < 2) return;
  const vals = history.map(p => p[1]);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < 2) { const m = (hi + lo) / 2; lo = m - 1; hi = m + 1; }
  const t1 = history.at(-1)[0], t0 = t1 - 90;
  g.strokeStyle = '#2a2a30'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, h - 0.5); g.lineTo(w, h - 0.5); g.stroke();
  g.strokeStyle = '#f4f1ea'; g.lineWidth = 2; g.lineJoin = 'round';
  g.beginPath();
  history.forEach(([t, b], i) => {
    const x = (t - t0) / 90 * w, y = 8 + (1 - (b - lo) / (hi - lo)) * (h - 22);
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  });
  g.stroke();
  g.fillStyle = '#8a877f'; g.font = '12px -apple-system,system-ui,sans-serif';
  g.fillText(hi.toFixed(1), 4, 12); g.fillText(lo.toFixed(1), 4, h - 4);
}

// Destello en cada beat predicho: si no cae con el bombo, no confíes en la lectura.
// Reloj de captura → reloj de la página: endTime - performance.now() al llegar cada bloque.
// El mensaje llega con algo de demora, así que nos quedamos con el máximo reciente.
let clockOffset = null, clockSamples = [];
function syncClock(endTime) {
  const now = performance.now() / 1000;
  clockSamples.push([now, endTime - now]);
  while (clockSamples.length && now - clockSamples[0][0] > 5) clockSamples.shift();
  clockOffset = Math.max(...clockSamples.map(c => c[1]));
}
function captureNow() { return clockOffset == null ? null : performance.now() / 1000 + clockOffset; }
function frame() {
  let a = 0;
  const now = captureNow();
  if (listening && !held && phase.anchor != null && phase.period > 0 && now != null) {
    const p = (((now - phase.anchor) % phase.period) + phase.period) % phase.period / phase.period;
    a = Math.exp(-p * 7);
  }
  ui.pulse.style.opacity = (a * 0.55).toFixed(3);
  ui.ring.classList.toggle('beat', a > 0.5);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---- Controles ----
ui.listen.addEventListener('click', () => (listening ? pause() : start()));
$('flip').addEventListener('click', () => { prefs.flip = !prefs.flip; savePrefs(); applyFlip(); drawHistory(); });

// Sin zoom: Safari ignora user-scalable=no, así que bloqueamos el pellizco y el doble toque.
// (TAP usa pointerdown, así que los toques rápidos ahí siguen contando.)
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });
let lastTouchEnd = 0;
document.addEventListener('touchend', e => {
  const now = Date.now();
  if (now - lastTouchEnd < 350 && !e.target.closest('select')) e.preventDefault();
  lastTouchEnd = now;
}, { passive: false });
ui.hold.addEventListener('click', () => { held = !held; render(); });
ui.reset.addEventListener('click', () => {
  detector && detector.reset();
  shown = null; clearPhase(); history.length = 0;
  ui.raw.textContent = ''; ui.bpm.classList.remove('stable');
  render();
});
ui.tap.addEventListener('pointerdown', e => {
  e.preventDefault();
  const b = tap.tap(performance.now() / 1000);
  ui.tapBpm.textContent = b == null ? '…' : b.toFixed(1);
  if (syncingPhase()) syncTap(captureNow(), tap.taps.length === 1);
  tapUntil = performance.now() + 3000;
  clearTimeout(tapTimer); tapTimer = setTimeout(render, 3050);
  render();
});
const applyConfig = () => {
  detector && detector.setConfig(config());
  shown = null; clearPhase(); history.length = 0; ui.bpm.classList.remove('stable');
  render();
};
ui.range.addEventListener('change', () => { prefs.min = Number(ui.range.value); savePrefs(); applyConfig(); });
ui.fast.addEventListener('click', () => { windowSeconds = 6; prefs.window = 6; savePrefs(); applyConfig(); });
ui.precise.addEventListener('click', () => { windowSeconds = 10; prefs.window = 10; savePrefs(); applyConfig(); });

document.addEventListener('visibilitychange', async () => {
  // Parada y en segundo plano: soltamos el micrófono (iOS lo cortaría igual).
  if (document.visibilityState === 'hidden' && !listening && stream) { release(); return; }
  if (document.visibilityState !== 'visible' || !listening) return;
  if (ctx && ctx.state !== 'running') { try { await ctx.resume(); } catch {} }
  if (!wakeLock || wakeLock.released) await keepAwake();
});
window.addEventListener('resize', drawHistory);

// Funciona sin conexión una vez cargada (útil en clubes sin señal).
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

render();
window.__vinylbpm = { get shown() { return shown; }, get listening() { return listening; }, phase, syncTap, captureNow, get ctxTime() { return ctx && ctx.currentTime; } }; // para tests
