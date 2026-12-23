const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-audio-capture=${process.argv[2]}`] });
  const page = await (await browser.newContext({ ...devices['iPhone 13'], permissions: ['microphone'] })).newPage();
  page.on('pageerror', e => console.log('ERR', e.message));
  await page.goto('http://127.0.0.1:8765/');
  const st = async l => console.log(l.padEnd(26), JSON.stringify(await page.evaluate(() => [window.__vinylbpm.mode, document.getElementById('bpm').textContent, document.getElementById('unit').textContent, document.getElementById('state').textContent, +(window.__vinylbpm.tapPhase.period||0).toFixed(4)])));
  // toques con tiempo preciso dentro de la página
  const taps = (n, ms) => page.evaluate(([n, ms]) => new Promise(res => { let i = 0; const go = () => { document.getElementById('tap').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); if (++i < n) setTimeout(go, ms); else res(); }; go(); }), [n, ms]);
  await page.tap('#listen'); await page.waitForTimeout(8000); await st('auto escuchando:');
  await taps(2, 475); await st('2 toques:');
  await page.waitForTimeout(2600); await st('2,6 s después:');
  await taps(5, 470); await st('5 toques (~127.7):');
  await page.waitForTimeout(2000); await st('2 s después:');
  await page.screenshot({ path: process.argv[3] + '/modes-tap.png' });
  await taps(5, 600); await st('5 toques más (100):');
  await page.tap('#auto'); await st('AUTO:');
  await taps(4, 470); await page.tap('#listen'); await st('TAP y luego Parar:');
  await page.tap('#listen'); await page.waitForTimeout(500); await st('Escuchar de nuevo:');
  await browser.close();
})();
