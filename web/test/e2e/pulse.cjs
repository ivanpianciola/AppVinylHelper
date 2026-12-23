const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-audio-capture=${process.argv[2]}`] });
  const page = await (await browser.newContext({ ...devices['iPhone 13'], permissions: ['microphone'] })).newPage();
  await page.goto('http://127.0.0.1:8765/');
  await page.click('#listen');
  await page.waitForTimeout(9000);
  // Registramos los momentos en que el pulso pasa de apagado a encendido durante 5 s.
  const onsets = await page.evaluate(() => new Promise(res => {
    const p = document.getElementById('pulse'), t = []; let prev = 0; const t0 = performance.now();
    (function f() { const o = +p.style.opacity; if (o > 0.2 && prev <= 0.2) t.push(performance.now()); prev = o;
      performance.now() - t0 < 5000 ? requestAnimationFrame(f) : res(t); })();
  }));
  const d = onsets.slice(1).map((x, i) => x - onsets[i]);
  const mean = d.reduce((a, b) => a + b, 0) / d.length;
  console.log('intervalos', d.map(x=>x.toFixed(0)).join(' '));console.log('destellos:', onsets.length, 'intervalo medio ms:', mean.toFixed(1), '→ BPM', (60000 / mean).toFixed(2));
  await browser.close();
})();
