import { BPMDetector, TapTempo } from './bpm-core.js';

const VERSION_TAG = 'v26';   // igual que VERSION en sw.js

const $ = id => document.getElementById(id);
const ui = {
  bpm: $('bpm'), conf: $('conf'), state: $('state'), raw: $('raw'), level: $('level'), err: $('err'),
  listen: $('listen'), reset: $('reset'), auto: $('auto'), tap: $('tap'), unit: $('unit'),
  fixA: $('fixA'), dual: $('dual'), lanes: $('lanes'), lanesInfo: $('lanesInfo'), input: $('input'), eye: $('eye'),
  diagBar: $('diagBar'), diagBtn: $('diagBtn'), diagLinks: $('diagLinks'), inputSel: $('inputSel'),
  diagMarks: $('diagMarks'), diagSummary: $('diagSummary'), diagNote: $('diagNote'),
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
// Ajuste de fase aprendido de tus toques (segundos que se suman a la fase automática).
// Corrige la demora del micrófono del teléfono, que no se puede medir desde la web.
// Cada entrada tiene su propia demora (el micrófono suma el viaje del sonido por el aire; un cable
// USB como el iRig no), así que el ajuste se guarda por entrada: prefs.cals[nombre] = { cal, hist }.
prefs.cals = prefs.cals && typeof prefs.cals === 'object' ? prefs.cals : {};
let inputKey = '';
let cal = 0, calHist = [];
const BUILT_IN = /iphone|ipad|built-?in|intern/i;
function loadCalibration(label) {
  inputKey = label || 'Entrada desconocida';
  // Versiones anteriores guardaban un solo ajuste, siempre medido con el micrófono del iPhone.
  if (!prefs.cals[inputKey] && Number.isFinite(prefs.cal) && BUILT_IN.test(inputKey)) {
    prefs.cals[inputKey] = { cal: prefs.cal, hist: Array.isArray(prefs.calHist) ? prefs.calHist : [prefs.cal] };
    delete prefs.cal; delete prefs.calHist; savePrefs();
  }
  const c = prefs.cals[inputKey];
  cal = c && Number.isFinite(c.cal) ? c.cal : 0;
  calHist = c && Array.isArray(c.hist) ? c.hist.filter(Number.isFinite) : [];
}

const config = () => {
  const min = Number(ui.range.value);
  // Con A fijado, B se mide con una ventana corta para seguir el pitch mientras lo mueves.
  return { minBPM: min, maxBPM: min * 2, windowSeconds: deckA ? B_WINDOW : windowSeconds };
};

// ---- Estado ----
let ctx = null, stream = null, node = null, detector = null, wakeLock = null;
let listening = false;
let shown = null, autoState = 'Escuchando… (necesita unos 5 s de ritmo claro)';
const history = [];
const tap = new TapTempo();

// ---- Audio ----
// Sin cancelación de eco, supresión de ruido ni control de ganancia: esos filtros de "voz"
// aplastan el bombo y los ataques que el detector necesita.
const AUDIO_BASE = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
// Modo compatible: abrir la entrada como la v18 (sin pedir estéreo ni fijar la frecuencia), la última
// versión con la que el iRig dio señal en un diagnóstico real. Se activa solo si una entrada externa
// entrega silencio, y se recuerda.
let compat = !!prefs.compat;
const audioOpts = () => (compat ? { ...AUDIO_BASE } : { ...AUDIO_BASE, channelCount: { ideal: 2 } });
let startedAt = 0;
let devicesSig = '', lastSignal = 0, NO_SIGNAL = '', LOW_SIGNAL = '', levelDb = null;
// Por debajo de esto no hay música utilizable (en un diagnóstico real, a −74 dB solo llegaba zumbido
// de 50 Hz y el detector inventaba tempos): no mostramos lecturas y avisamos.
const WEAK_DB = -60;
async function audioInputs() {
  try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'); } catch { return []; }
}
const sigOf = list => list.map(d => d.deviceId + '|' + d.label).join(',');
/** Entrada externa conectada (iRig, interfaz, cable), si hay una; si no, null. */
const pickExternal = list => list.find(d => d.label && d.deviceId !== 'default' && !BUILT_IN.test(d.label)) || null;

/** Abre el audio prefiriendo una entrada externa: iOS no siempre la da por defecto. */
async function openStream() {
  let s = await navigator.mediaDevices.getUserMedia({ audio: audioOpts() });
  const list = await audioInputs();   // los nombres solo se ven después del permiso
  // Prioridad: la entrada que elegiste en el selector (si está conectada); si no, una externa.
  const chosen = list.find(d => d.deviceId && d.deviceId === prefs.inputId);
  const ext = chosen || pickExternal(list);
  const cur = s.getAudioTracks()[0];
  if (ext && cur && cur.getSettings().deviceId !== ext.deviceId && cur.label !== ext.label) {
    try {
      const s2 = await navigator.mediaDevices.getUserMedia({ audio: { ...audioOpts(), deviceId: { exact: ext.deviceId } } });
      s.getTracks().forEach(t => t.stop());
      s = s2;
    } catch { /* nos quedamos con la que dio el sistema */ }
  }
  devicesSig = sigOf(await audioInputs());
  return s;
}

async function start() {
  ui.err.textContent = '';
  exitTap();   // Escuchar siempre arranca en AUTO
  // Si el micrófono sigue abierto desde la última vez (Parar solo pausa), se retoma sin volver a pedir permiso.
  // Pero si mientras estaba parada se conectó o desconectó algo (el iRig), se abre de nuevo.
  if (stream && sigOf(await audioInputs()) !== devicesSig) release();
  // Si lo abierto es el micrófono del iPhone, se abre de nuevo: iOS no siempre avisa que se conectó
  // el iRig, y en un diagnóstico real la app siguió escuchando la sala con el iRig ya enchufado.
  else if (stream && BUILT_IN.test(stream.getAudioTracks()[0]?.label || '')) release();
  if (stream && ctx && node && stream.getAudioTracks()[0]?.readyState === 'live') {
    try {
      lastSignal = performance.now(); levelDb = null; startedAt = performance.now();
      detector.reset(); clockOffset = null; clockSamples = []; clearPhase();
      shown = null; ui.bpm.classList.remove('stable'); ui.raw.textContent = '';
      await ctx.resume();
      listening = true;
      autoState = 'Escuchando… (necesita unos 5 s de ritmo claro)';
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
    stream = await openStream();
    // Misma frecuencia de muestreo que la entrada: en Safari, si difieren, puede llegar silencio.
    const rate = stream.getAudioTracks()[0]?.getSettings?.().sampleRate;
    const AC = window.AudioContext || window.webkitAudioContext;
    try { ctx = new AC(rate && !compat ? { latencyHint: 'interactive', sampleRate: rate } : { latencyHint: 'interactive' }); }
    catch { ctx = new AC({ latencyHint: 'interactive' }); }
    lastSignal = performance.now(); levelDb = null; startedAt = performance.now();
    await ctx.audioWorklet.addModule('worklet.js');
    const src = ctx.createMediaStreamSource(stream);
    // Por defecto (channelCountMode 'max') el nodo recibe tantos canales como trae la entrada:
    // mono del micrófono, o los dos canales de una interfaz estéreo sin mezclar.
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
    node.port.onmessage = e => onAudio(e.data.samples, e.data.endTime, e.data);
    const track = stream.getAudioTracks()[0];
    // Qué entrada usa el iPhone: así se ve si escucha por el cable o por el micrófono interno.
    updateInputLabel();
    loadCalibration(track.label);
    // WebKit a veces no termina el micrófono al ir a segundo plano: lo silencia (llegan ceros).
    track.addEventListener('mute', () => {
      if (listening) ui.err.textContent = 'El sistema pausó el micrófono (pantalla bloqueada u otra app). Vuelve a la app; si no se recupera, toca Parar y Escuchar.';
    });
    track.addEventListener('unmute', () => { ui.err.textContent = ''; });
    track.addEventListener('ended', () => {
      release();
      ui.err.textContent = 'El sistema cortó el micrófono (¿cambiaste de app o bloqueaste la pantalla?). Toca Escuchar de nuevo.';
    });
    if (ctx.state !== 'running') await ctx.resume();
    listening = true;
    autoState = 'Escuchando… (necesita unos 5 s de ritmo claro)';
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
  chDb = [null, null]; activeCh = 'mezcla';
  ui.input.textContent = `Versión ${VERSION_TAG}`;
  clockOffset = null; clockSamples = [];
  clearPhase();
  wakeLock && wakeLock.release().catch(() => {}); wakeLock = null;
  ui.level.style.width = '0';
  render();
}

let inputChannels = 0, chDb = [null, null], activeCh = 'mezcla';
/** Qué canales traen audio: Safari entrega el micrófono del iPhone como estéreo con un canal mudo. */
function channelsInUse() {
  if (inputChannels < 2 || chDb[0] == null) return 'mezcla';
  const [l, r] = chDb;
  if (r < l - 40 || r < -100) return 'izquierdo';
  if (l < r - 40 || l < -100) return 'derecho';
  return 'mezcla';
}
function onAudio(samples, endTime, msg = {}) {
  if (msg.channels !== inputChannels) { inputChannels = msg.channels || 1; chDb = [null, null]; updateInputLabel(); }
  if (msg.left) {
    // Nivel de cada canal (para ver si llegan dos señales distintas, como con MONO SPLIT).
    for (const [k, ch] of [[0, msg.left], [1, msg.right]]) {
      let q = 0; for (let i = 0; i < ch.length; i++) q += ch[i] * ch[i];
      const d = 10 * Math.log10(q / ch.length + 1e-12);
      chDb[k] = chDb[k] == null ? d : 0.9 * chDb[k] + 0.1 * d;
    }
    const use = channelsInUse();
    if (use !== activeCh) { activeCh = use; updateInputLabel(); }
    else if (channelKind() !== lastKind) updateInputLabel();
    // Si un canal está mudo, usamos solo el que tiene señal: promediarlo con silencio baja 6 dB el nivel.
    if (use === 'izquierdo') samples = msg.left;
    else if (use === 'derecho') samples = msg.right;
  }
  if (!detector) return;
  syncClock(endTime);
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  if (sum / samples.length > 1e-10) {   // por encima de -100 dB: llega audio
    lastSignal = performance.now();
    if (NO_SIGNAL && ui.err.textContent === NO_SIGNAL) ui.err.textContent = '';
  }
  const db = 10 * Math.log10(sum / samples.length + 1e-12);
  const lv = Math.min(1, Math.max(0, (db + 60) / 60));
  ui.level.style.width = (lv * 100).toFixed(1) + '%';
  ui.level.style.background = lv > 0.95 ? '#ff7a7a' : 'var(--ok)';

  levelDb = levelDb == null ? db : 0.97 * levelDb + 0.03 * db;   // promedio de ~1,5 s
  const inLabel = stream?.getAudioTracks()[0]?.label || '';
  if (levelDb > -60 && ui.err.textContent.includes('probando el modo compatible')) ui.err.textContent = '';
  // Entrada externa en silencio digital durante 4 s: probar el modo compatible (una vez).
  if (!compat && listening && inLabel && !BUILT_IN.test(inLabel) && levelDb < -80 && performance.now() - startedAt > 4000) {
    compat = true; prefs.compat = true; savePrefs();
    diagLog('modoCompatible', { entrada: inLabel, nivelDb: +levelDb.toFixed(1) });
    switchInput().then(() => { ui.err.textContent = `Sin señal por ${inLabel}: probando el modo compatible…`; });
    return;
  }
  const weak = levelDb < WEAK_DB;
  if (weak) {
    const label = stream?.getAudioTracks()[0]?.label || 'la entrada';
    const msg = `Señal muy baja (${String(Math.round(levelDb)).replace('-', '−')}\u00a0dB) por ${label}. Sube el nivel de la interfaz o el volumen de auriculares del mixer.`;
    if (!ui.err.textContent || ui.err.textContent === LOW_SIGNAL) { ui.err.textContent = msg; LOW_SIGNAL = msg; }
  } else if (LOW_SIGNAL && ui.err.textContent === LOW_SIGNAL) { ui.err.textContent = ''; LOW_SIGNAL = ''; }
  if (diag?.rec) diagAudio(samples, msg);
  const r = detector.process(samples);
  if (!r) return;
  diagLog('lectura', { bpm: r.bpm, crudo: r.rawBPM, confianza: r.confidence, estable: r.isStable,
    desdeBeat: r.secondsSinceLastBeat, periodo: r.beatPeriod, bVivo: bLive, a: deckA?.bpm ?? null, modo: mode, ajuste: cal, nivelDb: +db.toFixed(1), debil: weak,
    nivelIzqDb: chDb[0] == null ? null : +chDb[0].toFixed(1), nivelDerDb: chDb[1] == null ? null : +chDb[1].toFixed(1) });
  if (weak) { autoState = 'Señal muy baja'; render(); return; }   // no inventamos un tempo a partir del ruido
  ui.conf.style.width = (r.confidence * 100).toFixed(0) + '%';
  ui.conf.style.background = r.confidence > 0.6 ? 'var(--ok)' : r.confidence > 0.35 ? 'var(--warn)' : '#ff7a7a';
  ui.raw.textContent = 'Instantáneo ' + r.rawBPM.toFixed(2);
  shown = r.bpm;
  if (mode === 'tap') refreshTapPeriod();
  if (deckA) updateLiveB(r, performance.now() / 1000);
  ui.bpm.classList.toggle('stable', r.isStable);
  autoState = r.bpm == null ? 'Escuchando… (necesita unos 5 s de ritmo claro)' : r.isStable ? 'Estable' : 'Ajustando';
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
const phase = { anchor: null, period: null, flips: 0, bpm: null };
const wrap = (x, p) => ((x % p) + p * 1.5) % p - p / 2;

function clearPhase() {
  Object.assign(phase, { anchor: null, period: null, flips: 0, bpm: null });
}

function updatePhase(candidate, period, bpm, now) {
  if (phase.bpm != null && Math.abs(bpm - phase.bpm) > 1.5) clearPhase();   // otro tema
  phase.bpm = bpm;
  // Antes de cambiar el período, llevamos el ancla al último beat para no correr la fase.
  if (phase.anchor != null && phase.period) phase.anchor += Math.floor((now - phase.anchor) / phase.period) * phase.period;
  phase.period = period;
  if (phase.anchor == null) { phase.anchor = candidate; phase.flips = 0; return; }
  const d = wrap(candidate - phase.anchor, period);
  if (Math.abs(d) < 0.2 * period) { phase.anchor += 0.3 * d; phase.flips = 0; }
  else if (++phase.flips >= 4) { phase.anchor = candidate; phase.flips = 0; }
}

// ---- Modo TAP (manual) ----
// Con 3 toques o más pasa a modo manual: el número grande muestra el tempo tocado y el destello
// sigue tus toques (corrige un bajo en contratiempo o la demora del micrófono). Con 1 o 2 toques
// no cambia nada, para que un toque accidental no saque de AUTO. AUTO vuelve a la detección.
let mode = 'auto', manualBpm = null, tapTimes = [], tapTimer = null, sessionOffset = null;
const tapPhase = { anchor: null, period: null };

/** Período del destello en modo TAP: si AUTO mide casi lo mismo, usamos su tempo (mucho más
 *  preciso que un humano) para que el destello no se desfase con los minutos. */
function tapPeriod() {
  if (manualBpm == null) return null;
  return 60 / (shown != null && Math.abs(shown - manualBpm) <= 1.5 ? shown : manualBpm);
}
function refreshTapPeriod() {
  const P = tapPeriod(), now = captureNow();
  if (P == null) return;
  if (tapPhase.anchor != null && tapPhase.period && now != null)
    tapPhase.anchor += Math.floor((now - tapPhase.anchor) / tapPhase.period) * tapPhase.period;
  tapPhase.period = P;
}
/** Menú para elegir la entrada a mano; solo aparece si el iPhone ofrece más de una. */
async function refreshInputSelect() {
  const list = (await audioInputs()).filter(d => d.label);
  const cur = stream?.getAudioTracks()[0]?.getSettings?.().deviceId;
  ui.inputSel.hidden = list.length < 2;
  ui.inputSel.innerHTML = '';
  for (const d of list) {
    const o = document.createElement('option');
    o.value = d.deviceId; o.textContent = d.label; o.selected = d.deviceId === cur;
    ui.inputSel.append(o);
  }
  return list;
}
/** " · Estéreo" solo con audio real en los dos lados (por encima de −70 dB); sin señal no se afirma nada. */
function channelKind() {
  const silent = chDb[0] != null && Math.max(...chDb) <= -70;
  return inputChannels >= 2 && silent ? '' : inputChannels >= 2 && activeCh === 'mezcla' && chDb[0] != null ? ' · Estéreo' : inputChannels ? ' · Mono' : '';
}
let lastKind = null;
function updateInputLabel() {
  lastKind = channelKind();
  refreshInputSelect();
  const label = stream?.getAudioTracks()[0]?.label;
  if (!label) return;
  // "Estéreo" solo si los dos lados traen audio; un canal mudo cuenta como mono.
  const kind = channelKind();
  ui.input.textContent = `Entrada: ${label}${kind} · Versión ${VERSION_TAG}`;
}
function onTap() {
  diagLog('tap', {});
  const b = tap.tap(performance.now() / 1000), n = tap.taps.length;
  if (n === 1) tapTimes = [];
  const c = captureNow();
  if (c != null) tapTimes.push(c);
  if (n >= 3 && b != null) {
    mode = 'tap'; manualBpm = b;
    refreshTapPeriod();
    if (tapTimes.length >= 2) {
      const P = tapPhase.period, last = tapTimes.at(-1), recent = tapTimes.slice(-8);
      tapPhase.anchor = last + recent.reduce((s, x) => s + wrap(x - last, P), 0) / recent.length;
      // ¿Cuánto difiere la fase automática de tus toques? Se aplica al volver a AUTO.
      // Solo si tocas el mismo tempo que mide AUTO: si no, la diferencia no significa nada.
      const sameTempo = shown != null && Math.abs(b - shown) <= 1.5;
      if (sameTempo && phase.anchor != null && phase.period) sessionOffset = cal + autoError();
      else sessionOffset = null;
    }
  }
  clearTimeout(tapTimer); tapTimer = setTimeout(render, tap.resetAfter * 1000 + 50);  // borra el "n/3"
  render();
}
/** Diferencia (s) entre tus toques y el destello automático ya ajustado. >0: el automático va adelantado. */
function autoError() {
  if (tapPhase.anchor == null || phase.anchor == null || !phase.period) return null;
  return wrap(tapPhase.anchor - (phase.anchor + cal), phase.period);
}
/** Guarda lo medido en esta sesión de TAP: el ajuste es la mediana de las últimas 3. */
function commitCalibration() {
  if (sessionOffset == null) return;
  const P = phase.period || 0.48, ref = sessionOffset;
  calHist = [...calHist, sessionOffset].slice(-3).map(v => ref + wrap(v - ref, P));
  const sorted = calHist.slice().sort((a, b) => a - b);
  cal = sorted[Math.floor(sorted.length / 2)];
  prefs.cals[inputKey] = { cal, hist: calHist }; savePrefs();
  sessionOffset = null;
}
function exitTap(commit = false) {
  if (commit) commitCalibration();
  sessionOffset = null;
  mode = 'auto'; manualBpm = null; tapTimes = [];
  tapPhase.anchor = null; tapPhase.period = null;
  tap.reset();
}
/** Toques de una secuencia que todavía no llega a 3 (para mostrar "1/3", "2/3"). */
function pendingTaps() {
  const n = tap.taps.length;
  return n > 0 && n < 3 && performance.now() / 1000 - tap.taps.at(-1) < tap.resetAfter ? n : 0;
}

// ---- Dos discos: A fijo, B en vivo ----
// "Fijar A" guarda el tempo del disco que se está midiendo. Después se pone CUE en el disco B
// y se mide en vivo. La escala de abajo compara los dos: rayas fijas de A arriba y las de B abajo,
// alineadas en la primera; si B es más rápido se juntan, si es más lento se separan.
let deckA = null;          // { bpm, at }
const MIC_WARN = 'Estás usando el micrófono del iPhone: escucha la sala (el disco A), no el CUE. Para medir B conecta el iRig.';
const GAIN = 10;           // la diferencia se dibuja ×10 para que 0,5 % de pitch se vea…
const LINES = 8;
let laneShown = null;      // separación dibujada: se acerca de a poco a la real para que se deslice
/** Separación de las rayas de B relativa a las de A. Diferencias chicas ×10; las grandes se saturan
 *  entre 0,5 y 1,5 para que las rayas nunca se superpongan ni salgan de la escala. */
const laneRatio = (a, b) => 1 + 0.5 * Math.tanh(2 * GAIN * (a / b - 1));

/** Tempo del disco que suena en vivo (lo que muestra el número grande). */
const liveBpm = () => (mode === 'tap' ? manualBpm : deckA && bLive != null ? bLive : shown);

// ---- B en vivo: seguir el pitch ----
// La lectura normal promedia la ventana y usa una mediana: es estable pero llega tarde cuando el
// tempo cambia. Para B usamos la lectura instantánea de una ventana de 5 s y, si el tempo viene
// cambiando, la proyectamos media ventana hacia adelante (que es lo que se atrasa).
const B_WINDOW = 5;
let bRaw = [], bLive = null, bPending = [];
function resetLiveB() { bRaw = []; bLive = null; bPending = []; }
function updateLiveB(r, t) {
  if (r.confidence < 0.35) return;
  // Un valor muy lejos de lo que venía puede ser otro disco o una lectura falsa (en un diagnóstico
  // real apareció un 80 suelto en medio de 120). Solo se acepta si la lectura siguiente lo confirma.
  if (bLive != null && Math.abs(r.rawBPM - bLive) > 4) {
    bPending.push(r.rawBPM);
    if (bPending.length < 2 || Math.abs(bPending.at(-1) - bPending.at(-2)) > 1.5) return;
    bRaw = []; bLive = null; bPending = [];
  } else bPending = [];
  bRaw.push([t, r.rawBPM]);
  while (bRaw.length && t - bRaw[0][0] > 1.5) bRaw.shift();
  let est = r.rawBPM;
  if (bRaw.length >= 4) {
    const n = bRaw.length, mt = bRaw.reduce((a, p) => a + p[0], 0) / n, mb = bRaw.reduce((a, p) => a + p[1], 0) / n;
    let num = 0, den = 0;
    for (const [x, y] of bRaw) { num += (x - mt) * (y - mb); den += (x - mt) ** 2; }
    const slope = den > 0 ? num / den : 0;           // BPM por segundo
    const now = mb + slope * (t - mt);
    // Proyección de 1 s: ajustada con audio real (movimientos suaves de pitch) y con bajadas rápidas sintéticas.
    est = Math.abs(slope) > 0.05 ? now + slope * 1.0 : now;
  }
  bLive = bLive == null ? est : bLive + 0.6 * (est - bLive);
}

function toggleDeckA() {
  diagLog(deckA ? 'soltarA' : 'fijarA', { bpm: liveBpm() });
  if (deckA) { deckA = null; resetLiveB(); detector && detector.setConfig(config()); render(); return; }
  const bpm = liveBpm();
  if (bpm == null) { ui.err.textContent = 'Espera a que haya una lectura para fijar A.'; return; }
  // En AUTO, solo una lectura estable: la primera del arranque puede ser errónea
  // (en un diagnóstico real fue 80,2 en un disco de 120).
  if (mode !== 'tap' && !ui.bpm.classList.contains('stable')) { ui.err.textContent = 'Espera a que diga "Estable" para fijar A.'; return; }
  ui.err.textContent = '';
  deckA = { bpm, at: performance.now() };
  resetLiveB(); laneShown = null;
  detector && detector.setConfig(config());
  // Empezamos a medir B desde cero.
  detector && detector.reset();
  exitTap(); shown = null; clearPhase(); history.length = 0; ui.bpm.classList.remove('stable');
  render();
}

function renderDecks() {
  const on = deckA != null;
  if (!on && ui.err.textContent === MIC_WARN) ui.err.textContent = '';
  ui.dual.hidden = !on;
  document.querySelector('main').classList.toggle('dual', on);
  ui.fixA.setAttribute('aria-pressed', String(on));
  ui.fixA.textContent = on ? `A ${deckA.bpm.toFixed(1)} ✕` : 'Fijar A';
  if (!on) return;
  const b = liveBpm();
  let text = '', ok = false;
  // Con A fijado y el micrófono del iPhone, "B" es la sala (el disco A por el MASTER), no el CUE:
  // en diagnósticos reales eso mostró "Mismo tempo" con B a 116 en los auriculares.
  const micOnly = listening && BUILT_IN.test(stream?.getAudioTracks()[0]?.label || '');
  if (micOnly && (!ui.err.textContent || ui.err.textContent === MIC_WARN)) ui.err.textContent = MIC_WARN;
  else if (!micOnly && ui.err.textContent === MIC_WARN) ui.err.textContent = '';
  if (b == null) text = listening ? 'Pon CUE en el disco B…' : 'Toca Escuchar para medir B';
  else {
    const d = b - deckA.bpm, pitch = (deckA.bpm / b - 1) * 100;
    ok = Math.abs(d) < 0.1;
    text = ok ? 'Mismo tempo · B = A'
      : `B ${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}\u00a0BPM · ${pitch > 0 ? 'Sube' : 'Baja'} el pitch ${Math.abs(pitch).toFixed(1)}\u00a0%`;
  }
  ui.lanesInfo.textContent = text;
  ui.lanesInfo.classList.toggle('ok', ok);
  // El ojo oculta solo el texto de ayuda; su lugar queda reservado para que nada se mueva.
  const help = prefs.help !== false;
  ui.lanesInfo.classList.toggle('off', !help);
  ui.eye.setAttribute('aria-pressed', String(help));
  drawLanes(b, ok);
}

function drawLanes(bBpm, ok) {
  const c = ui.lanes, dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth, h = c.clientHeight;
  if (!w || !h) return;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const pad = 34, x0 = pad, span = w - pad - 12, step = span / (LINES - 1), mid = h / 2;
  const colA = '#7cc4ff', colB = ok ? '#7bd88f' : '#ff5a36';
  g.font = '700 13px -apple-system,system-ui,sans-serif'; g.textBaseline = 'middle';
  g.fillStyle = colA; g.fillText('A', 10, mid / 2);
  g.fillStyle = bBpm == null ? '#b4b1a9' : colB; g.fillText('B', 10, mid + mid / 2);
  g.strokeStyle = '#4a4a54'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(x0 - 6, mid + 0.5); g.lineTo(w - 6, mid + 0.5); g.stroke();
  g.lineCap = 'round';
  // A: rayas fijas.
  g.strokeStyle = colA; g.lineWidth = 3;
  for (let k = 0; k < LINES; k++) { const x = x0 + k * step; g.beginPath(); g.moveTo(x, 8); g.lineTo(x, mid - 4); g.stroke(); }
  if (bBpm == null) {
    // Sin lectura de B todavía: lo decimos en la propia escala (el ojo no lo oculta).
    const waiting = performance.now() - deckA.at < 12000;
    g.fillStyle = '#b4b1a9'; g.font = '600 14px -apple-system,system-ui,sans-serif';
    g.fillText(!listening ? 'Toca Escuchar' : waiting ? 'Midiendo B…' : 'Sin ritmo claro en B', x0, mid + mid / 2);
    return;
  }
  // B: mismo origen; separación según la relación de tempos (amplificada).
  const target = laneRatio(deckA.bpm, bBpm);   // >1: B más lento → rayas más separadas
  if (laneShown == null) laneShown = target;
  const ratio = laneShown;
  g.strokeStyle = colB;
  for (let k = 0; k < LINES * 3; k++) {
    const x = x0 + k * step * ratio;
    if (x > w - 4) break;
    g.beginPath(); g.moveTo(x, mid + 4); g.lineTo(x, h - 8); g.stroke();
  }
}

// ---- Diagnóstico (abrir la app con ?diag) ----
// Graba 60 s del audio que entra y todo lo que la app calcula, para analizarlo fuera del teléfono.
// Nada sale del iPhone salvo que lo compartas tú.
const DIAG = new URLSearchParams(location.search).has('diag');
// Duración: 60 s, o la que indique ?diag=N (entre 10 y 120).
const DIAG_SECONDS = Math.min(120, Math.max(10, Number(new URLSearchParams(location.search).get('diag')) || 60));
let diag = null;   // { rec, t0, sr, chunks, n, log, files }
function diagLog(type, data) {
  if (diag?.rec) diag.log.push({ t: +(performance.now() / 1000 - diag.t0).toFixed(3), tipo: type, ...data });
}
function diagAudio(samples, msg) {
  // Con entrada estéreo se graban los dos canales por separado (WAV de 2 canales).
  diag.chunks.push(msg.left ? [msg.left, msg.right] : [samples]); diag.n += samples.length;   // buffers nuevos cada vez
  if (diag.n >= diag.sr * DIAG_SECONDS) diagFinish();
  else ui.diagBtn.textContent = `Grabando… ${Math.ceil(DIAG_SECONDS - diag.n / diag.sr)} s`;
}
function diagStart() {
  if (!listening || !ctx) { ui.err.textContent = 'Toca Escuchar antes de grabar el diagnóstico.'; return; }
  diag = { rec: true, t0: performance.now() / 1000, sr: ctx.sampleRate, chunks: [], n: 0, log: [], files: null };
  ui.diagMarks.hidden = false; ui.diagSummary.hidden = true; ui.diagNote.hidden = true;
  diagScreen();
  audioInputs().then(list => diagLog('entradas', { lista: list.map(d => ({ nombre: d.label, id: (d.deviceId || '').slice(0, 8), grupo: (d.groupId || '').slice(0, 8) })) }));
  diagLog('inicio', { entrada: stream?.getAudioTracks()[0]?.label, canales: inputChannels,
    ajustesPista: stream?.getAudioTracks()[0]?.getSettings?.(), ajuste: cal, a: deckA?.bpm ?? null, modo: mode });
}
function wav(chunks, n, sr) {
  const nc = chunks.some(c => c.length === 2) ? 2 : 1;
  const buf = new ArrayBuffer(44 + n * 2 * nc), v = new DataView(buf);
  const str = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2 * nc, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nc, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2 * nc, true); v.setUint16(32, 2 * nc, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2 * nc, true);
  let o = 44;
  const put = x => { v.setInt16(o, Math.max(-1, Math.min(1, x)) * 32767, true); o += 2; };
  for (const c of chunks) for (let i = 0; i < c[0].length; i++) for (let k = 0; k < nc; k++) put((c[k] || c[0])[i]);
  return buf;
}
/** Lo que muestra la pantalla, para registrarlo junto con la señal. */
const screenNow = () => ({ numero: ui.bpm.textContent, unidad: ui.unit.textContent, estado: ui.state.textContent,
  instantaneo: ui.raw.textContent || null, ayuda: deckA ? ui.lanesInfo.textContent : null,
  aviso: ui.err.textContent || null, entrada: ui.input.textContent, boton: ui.listen.textContent });
function diagScreen() {
  if (!diag?.rec) return;
  const s = screenNow(), k = JSON.stringify(s);
  if (k !== diag.lastScreen) { diag.lastScreen = k; diagLog('pantalla', s); }
}
const medianOf = v => { const a = v.slice().sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
/** Resumen en palabras de lo que pasó, para leerlo en el teléfono y dentro del diagnóstico. */
function diagSummary(log) {
  const out = [], L = log.filter(x => x.tipo === 'lectura'), ini = log.find(x => x.tipo === 'inicio');
  const ent = log.find(x => x.tipo === 'entradas');
  const usedMic = BUILT_IN.test(ini?.entrada || '');
  if (ent) {
    const ext = ent.lista.filter(d => d.nombre && !BUILT_IN.test(d.nombre));
    out.push(ext.length ? `Entradas que ofrecía el iPhone: ${ent.lista.map(d => d.nombre).join(', ')}.`
      : 'El iPhone solo ofreció el micrófono: no vio el iRig ni otra entrada externa.');
  }
  out.push(`Entrada usada: ${ini?.entrada || 'desconocida'}${usedMic ? ' (escucha la sala, no el mixer)' : ''}.`);
  if (L.length) {
    const lv = medianOf(L.map(x => x.nivelDb)), weak = L.filter(x => x.debil).length / L.length;
    out.push(`Nivel típico de entrada: ${Math.round(lv)} dB${lv < -50 ? ' (bajo; con señal de línea suele estar entre −30 y −10)' : ''}.` +
      (weak > 0.05 ? ` Señal muy baja en el ${Math.round(weak * 100)} % de las lecturas.` : ''));
    const bpms = L.map(x => x.crudo).filter(Number.isFinite);
    const lo = Math.min(...bpms), hi = Math.max(...bpms);
    if (hi / lo > 1.25) out.push(`Las lecturas saltaron entre ${lo.toFixed(1)} y ${hi.toFixed(1)} BPM: posible confusión de tempo (mitad, doble, 2/3 o 3/4).`);
  }
  const fix = log.filter(x => x.tipo === 'fijarA');
  if (fix.length) {
    out.push(`Fijaste A en ${fix.map(f => f.bpm?.toFixed(1)).join(', ')} BPM.`);
    const b = L.filter(x => x.t > fix.at(-1).t && x.bVivo != null).map(x => x.bVivo);
    if (b.length) out.push(`B se midió entre ${Math.min(...b).toFixed(1)} y ${Math.max(...b).toFixed(1)} BPM.`);
    if (usedMic) out.push('Ojo: B se midió con el micrófono, así que no es el disco del CUE.');
  }
  const marks = log.filter(x => x.tipo === 'marca');
  if (marks.length) out.push('Marcas: ' + marks.map(m => `${m.texto} (${m.t.toFixed(0)} s)`).join(', ') + '.');
  // Espacio que no se corta entre número y unidad, y signo menos tipográfico.
  return out.map(l => l.replace(/(\d) (BPM|dB|%|s\))/g, '$1\u00a0$2').replace(/(^|[\s(])-(\d)/g, '$1−$2'));
}
function diagFinish() {
  diag.rec = false;
  diag.stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  diag.wav = new File([wav(diag.chunks, diag.n, diag.sr)], `vinylbpm-${diag.stamp}.wav`, { type: 'audio/wav' });
  diag.chunks = [];
  diag.summary = diagSummary(diag.log);
  ui.diagMarks.hidden = true;
  ui.diagSummary.innerHTML = '';
  for (const line of diag.summary) { const li = document.createElement('li'); li.textContent = line; ui.diagSummary.append(li); }
  ui.diagSummary.hidden = false;
  ui.diagNote.hidden = false; ui.diagNote.value = '';
  ui.diagBtn.textContent = 'Compartir diagnóstico';
}
async function diagShare() {
  // El JSON se arma al compartir, para incluir la nota que escribiste.
  const info = { app: 'VinylBPM', version: VERSION_TAG, navegador: navigator.userAgent, frecuencia: diag.sr,
    entrada: stream?.getAudioTracks()[0]?.label, modoCompatible: compat, nota: ui.diagNote.value.trim() || null, resumen: diag.summary,
    ajustes: prefs, rango: config(), registro: diag.log };
  const files = diag.files = [diag.wav,
    new File([JSON.stringify(info, null, 1)], `vinylbpm-${diag.stamp}.json`, { type: 'application/json' })];
  try {
    if (navigator.canShare?.({ files })) { await navigator.share({ files, title: 'Diagnóstico VinylBPM' }); diagReset(); return; }
  } catch (e) { if (e?.name === 'AbortError') return; }
  // Sin hoja de compartir: enlaces para descargar cada archivo.
  ui.diagLinks.innerHTML = '';
  for (const f of files) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f); a.download = f.name; a.textContent = 'Descargar ' + f.name;
    ui.diagLinks.append(a);
  }
}
/** Después de compartir, se puede grabar otro. */
function diagReset() {
  diag = null;
  ui.diagSummary.hidden = true; ui.diagNote.hidden = true; ui.diagMarks.hidden = true;
  ui.diagBtn.textContent = `Grabar diagnóstico (${DIAG_SECONDS} s)`;
}
if (DIAG) {
  ui.diagBar.hidden = false;
  ui.diagBtn.textContent = `Grabar diagnóstico (${DIAG_SECONDS} s)`;
  ui.diagBtn.addEventListener('click', () => {
    if (diag?.wav) diagShare();
    else if (!diag?.rec) diagStart();
  });
  // Marcas de un toque mientras se graba: dicen qué hiciste en ese momento.
  ui.diagMarks.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !diag?.rec) return;
    diagLog('marca', { texto: b.textContent });
    b.classList.add('marked'); setTimeout(() => b.classList.remove('marked'), 400);
  });
  // Cada toque en un control queda registrado (antes de que cambie su texto).
  document.addEventListener('click', e => {
    const c = e.target.closest('button,select');
    if (c && diag?.rec && !c.closest('#diagBar')) diagLog('toque', { control: c.id, texto: c.textContent.trim().slice(0, 40) });
  }, true);
  document.addEventListener('change', e => {
    const c = e.target;
    if (diag?.rec && c.id) diagLog('cambio', { control: c.id, valor: c.value });
  }, true);
}

// ---- Interfaz ----
function render() {
  ui.listen.textContent = listening ? 'Parar' : 'Escuchar';
  ui.listen.classList.toggle('on', listening);
  const manual = mode === 'tap', pending = pendingTaps();
  ui.auto.setAttribute('aria-pressed', String(!manual));
  ui.tap.setAttribute('aria-pressed', String(manual));
  ui.bpm.classList.toggle('tap', manual);
  if (manual) {
    ui.bpm.textContent = manualBpm.toFixed(1);
    // AUTO sigue midiendo: si mueves el pitch, lo ves acá aunque el número grande sea tu tap.
    ui.unit.textContent = pending ? `TAP · ${pending}/3 para actualizar`
      : shown != null ? `TAP · Auto ${shown.toFixed(1)}` : 'TAP';
  } else {
    const v = deckA && bLive != null ? bLive : shown;
    ui.bpm.textContent = v == null ? '–––.–' : v.toFixed(1);
    ui.unit.textContent = pending ? `TAP ${pending}/3 · Sigue tocando para modo manual`
      : Math.abs(cal) >= 0.005 ? `BPM · Ajuste ${cal > 0 ? '+' : '−'}${Math.round(Math.abs(cal) * 1000)} ms` : 'BPM';
  }
  renderDecks();
  ui.fast.setAttribute('aria-pressed', String(windowSeconds === 6));
  ui.precise.setAttribute('aria-pressed', String(windowSeconds === 10));
  if (!listening) { ui.state.textContent = shown == null && !manual ? 'Toca Escuchar' : 'Detenido'; ui.conf.style.width = '0'; }
  else if (manual) {
    const e = sessionOffset == null ? null : autoError();
    ui.state.textContent = e == null ? 'Modo manual · AUTO para volver'
      : Math.abs(e) < 0.02 ? 'AUTO coincide con tus toques · AUTO para volver'
      : `AUTO iba ${Math.round(Math.abs(e) * 1000)} ms ${e > 0 ? 'adelantado' : 'atrasado'} (${Math.round(Math.abs(e) / phase.period * 100)}% de beat) · AUTO lo corrige`;
  } else ui.state.textContent = autoState;
  drawHistory();
  diagScreen();   // con ?diag, lo que se ve en pantalla queda en el registro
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
  g.strokeStyle = '#4a4a54'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, h - 0.5); g.lineTo(w, h - 0.5); g.stroke();
  g.strokeStyle = '#f4f1ea'; g.lineWidth = 2; g.lineJoin = 'round';
  g.beginPath();
  history.forEach(([t, b], i) => {
    const x = (t - t0) / 90 * w, y = 8 + (1 - (b - lo) / (hi - lo)) * (h - 22);
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  });
  g.stroke();
  g.fillStyle = '#b4b1a9'; g.font = '12px -apple-system,system-ui,sans-serif';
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
function animateLanes() {
  if (!deckA || ui.dual.hidden) return;
  const b = liveBpm();
  if (b == null || laneShown == null) return;
  const target = laneRatio(deckA.bpm, b);
  if (Math.abs(target - laneShown) < 0.0005) return;
  laneShown += (target - laneShown) * 0.18;
  drawLanes(b, Math.abs(b - deckA.bpm) < 0.1);
}
function frame() {
  animateLanes();
  // Sin audio durante 4 s: lo decimos en vez de quedarnos esperando en silencio.
  if (listening && performance.now() - lastSignal > 4000 && !ui.err.textContent) {
    const label = stream?.getAudioTracks()[0]?.label || 'la entrada';
    NO_SIGNAL = `No llega audio por ${label}. Revisa el cable y el volumen, o toca Parar y Escuchar.`;
    ui.err.textContent = NO_SIGNAL;
  }
  let a = 0;
  const now = captureNow();
  const ph = mode === 'tap' ? tapPhase : { anchor: phase.anchor == null ? null : phase.anchor + cal, period: phase.period };
  if (listening && ph.anchor != null && ph.period > 0 && now != null) {
    const p = (((now - ph.anchor) % ph.period) + ph.period) % ph.period / ph.period;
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
  // Botones y selector ya no hacen zoom por touch-action; bloquear ahí perdería toques rápidos legítimos.
  if (now - lastTouchEnd < 350 && !e.target.closest('button,select')) e.preventDefault();
  lastTouchEnd = now;
}, { passive: false });
ui.reset.addEventListener('click', () => {
  detector && detector.reset();
  exitTap();
  shown = null; clearPhase(); history.length = 0;
  ui.raw.textContent = ''; ui.bpm.classList.remove('stable');
  render();
});
ui.tap.addEventListener('pointerdown', e => { e.preventDefault(); onTap(); });
ui.auto.addEventListener('click', () => { diagLog('auto', { error: autoError() }); exitTap(true); render(); });
ui.fixA.addEventListener('click', toggleDeckA);
ui.inputSel.addEventListener('change', () => {
  prefs.inputId = ui.inputSel.value; savePrefs();
  diagLog('elegirEntrada', { nombre: ui.inputSel.selectedOptions[0]?.textContent });
  switchInput();
});
ui.eye.addEventListener('click', () => { prefs.help = prefs.help === false; savePrefs(); renderDecks(); });
const applyConfig = () => {
  detector && detector.setConfig(config());
  shown = null; clearPhase(); history.length = 0; ui.bpm.classList.remove('stable');
  render();
};
ui.range.addEventListener('change', () => { prefs.min = Number(ui.range.value); savePrefs(); applyConfig(); });
ui.fast.addEventListener('click', () => { windowSeconds = 6; prefs.window = 6; savePrefs(); applyConfig(); });
ui.precise.addEventListener('click', () => { windowSeconds = 10; prefs.window = 10; savePrefs(); applyConfig(); });

// Al enchufar o desenchufar el cable cambia la entrada: reabrimos el audio para tomar la nueva.
async function switchInput() {
  const was = listening;
  release();
  if (was) { await start(); ui.err.textContent = 'Cambió la entrada de audio.'; }
}
navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (stream) switchInput(); });
// Por si iOS no avisa: mientras se escucha con el micrófono del iPhone, cada 3 s se revisa si hay
// una entrada externa conectada y, si la hay, se pasa a ella.
setInterval(async () => {
  if (!listening || !stream || !BUILT_IN.test(stream.getAudioTracks()[0]?.label || '')) return;
  if (prefs.inputId && stream.getAudioTracks()[0]?.getSettings?.().deviceId === prefs.inputId) return;   // lo elegiste tú
  if (pickExternal(await audioInputs())) switchInput();
}, 3000);

document.addEventListener('visibilitychange', async () => {
  // Parada y en segundo plano: soltamos el micrófono (iOS lo cortaría igual).
  if (document.visibilityState === 'hidden' && !listening && stream) { release(); return; }
  if (document.visibilityState !== 'visible' || !listening) return;
  if (ctx && ctx.state !== 'running') { try { await ctx.resume(); } catch {} }
  if (!wakeLock || wakeLock.released) await keepAwake();
});
window.addEventListener('resize', () => { drawHistory(); renderDecks(); });

// Funciona sin conexión una vez cargada (útil en clubes sin señal).
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

ui.input.textContent = `Versión ${VERSION_TAG}${DIAG ? ' · Diagnóstico' : ''}`;
render();
window.__vinylbpm = { get shown() { return shown; }, get listening() { return listening; }, get mode() { return mode; }, get bLive() { return bLive; }, get diag() { return diag; }, get deckA() { return deckA; }, get liveB() { return liveBpm(); }, laneRatio, loadCalibration, pickExternal, get cal() { return cal; }, phase, tapPhase, captureNow, get ctxTime() { return ctx && ctx.currentTime; } }; // para tests
