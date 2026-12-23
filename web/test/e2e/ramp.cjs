const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'] });
  const page = await (await browser.newContext({ ...devices['iPhone 13'], permissions: ['microphone'] })).newPage();
  page.on('pageerror', e => console.log('ERR', e.message));
  await page.goto('http://127.0.0.1:8765/?testaudio=_ramp.wav');
  await page.tap('#listen'); await page.waitForTimeout(9000);
  await page.tap('#fixA');
  const truth = t => { const tb = t - 15; return tb < 0 ? 112 : tb < 6 ? 122 : tb < 22 ? 122 - 10 * (tb - 6) / 16 : 112; };
  const rows = [];
  for (let i = 0; i < 105; i++) {
    await page.waitForTimeout(400);
    const v = await page.evaluate(() => ({ b: window.__vinylbpm.liveB, t: window.__vinylbpm.ctxTime - window.__testStart }));
    if (v.b != null && v.t > 21 && v.t < 49) rows.push([v.t, v.b, truth(v.t)]);
  }
  for (const r of rows.filter(r => r[0] > 36 && r[0] < 44)) console.log("t=" + (r[0]-15).toFixed(1) + " B=" + r[1].toFixed(2) + " real=" + r[2].toFixed(2));
  const errs = rows.filter(r => r[0] > 22 && r[0] < 37).map(r => r[1] - r[2]);   // durante la bajada del pitch
  const mean = errs.reduce((a, b) => a + Math.abs(b), 0) / errs.length;
  const settle = rows.find(r => r[0] > 37 && Math.abs(r[1] - 112) < 0.1);
  console.log(`error medio durante la bajada: ${mean.toFixed(2)} BPM | máx ${Math.max(...errs.map(Math.abs)).toFixed(2)} | llega a 112±0.1 a los ${settle ? (settle[0] - 37).toFixed(1) : '>10'} s de soltar el pitch`);
  const steps = rows.slice(1).map((r, i) => Math.abs(r[1] - rows[i][1])).filter(d => d > 0);
  console.log(`saltos entre lecturas: mediana ${steps.sort((a,b)=>a-b)[Math.floor(steps.length/2)]?.toFixed(2)} BPM, máx ${Math.max(...steps).toFixed(2)}`);
  await browser.close();
})();
