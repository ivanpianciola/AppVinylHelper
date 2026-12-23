const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'] });
  const context = await browser.newContext({ ...devices['iPhone 13'], permissions: ['microphone'] });
  const page = await context.newPage();
  page.on('pageerror', e => console.log('ERR', e.message));
  const P = 60 / 125, LAT = 0.12;
  const txt = () => page.evaluate(() => ({ unit: document.getElementById('unit').textContent, state: document.getElementById('state').textContent, cal: +window.__vinylbpm.cal.toFixed(4) }));
  const autoErr = () => page.evaluate(([P, LAT]) => { const a = window.__vinylbpm; const eff = a.phase.anchor + a.cal; return +(((((eff - window.__testStart - LAT) % P) + P * 1.5) % P - P / 2) * 1000).toFixed(1); }, [P, LAT]);
  const tapsAt = offset => page.evaluate(([P, offset]) => new Promise(res => {
    const a = window.__vinylbpm, s = window.__testStart, now = a.captureNow();
    const next = s + Math.ceil((now - s) / P + 1) * P + offset; let i = 0;
    const go = () => setTimeout(() => { document.getElementById('tap').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); if (++i < 6) go(); else res(); }, Math.max(0, (next + i * P - a.captureNow()) * 1000));
    go();
  }), [P, offset]);

  await page.goto('http://127.0.0.1:8765/?testaudio=_t125.wav');
  await page.tap('#listen'); await page.waitForTimeout(8000);
  console.log('antes: error del destello auto vs "lo que oyes":', await autoErr(), 'ms', JSON.stringify(await txt()));
  await tapsAt(LAT); await page.waitForTimeout(600);
  console.log('tocando:', JSON.stringify(await txt()));
  await page.tap('#auto'); await page.waitForTimeout(300);
  console.log('tras AUTO: error', await autoErr(), 'ms', JSON.stringify(await txt()));
  await page.reload(); await page.waitForTimeout(500);
  console.log('tras recargar:', JSON.stringify(await txt()));
  await browser.close();
})();
