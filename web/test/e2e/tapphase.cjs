const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'] });
  const page = await (await browser.newContext({ ...devices['iPhone 13'], permissions: ['microphone'] })).newPage();
  page.on('pageerror', e => console.log('ERR', e.message));
  await page.goto('http://127.0.0.1:8765/?testaudio=_t125.wav');
  await page.tap('#listen'); await page.waitForTimeout(8000);
  const P = 60 / 125;
  for (const [label, offset] of [['toques sobre el bombo', 0], ['toques en el contratiempo', P / 2]]) {
    // 5 toques programados en los beats reales (+offset), según el reloj de captura.
    await page.evaluate(([P, offset]) => new Promise(res => {
      const a = window.__vinylbpm, s = window.__testStart, now = a.captureNow();
      const next = s + Math.ceil((now - s) / P + 1) * P + offset;
      let i = 0;
      const tapAt = () => {
        const wait = (next + i * P - a.captureNow()) * 1000;
        setTimeout(() => { document.getElementById('tap').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); if (++i < 5) tapAt(); else res(); }, Math.max(0, wait));
      };
      tapAt();
    }), [P, offset]);
    await page.waitForTimeout(3000);   // esperamos a que AUTO actualice el período
    const v = await page.evaluate(() => { const a = window.__vinylbpm; return { mode: a.mode, anchor: a.tapPhase.anchor, period: a.tapPhase.period, s: window.__testStart, bpm: document.getElementById('bpm').textContent, unit: document.getElementById('unit').textContent }; });
    const e = ((v.anchor - v.s - offset) % P + P * 1.5) % P - P / 2;
    console.log(`${label}: destello a ${(e * 1000).toFixed(1)} ms de los toques | período ${v.period.toFixed(4)} (real ${P}) | ${v.bpm} "${v.unit}"`);
    await page.waitForTimeout(2600);
  }
  await browser.close();
})();
