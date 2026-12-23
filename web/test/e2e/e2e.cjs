const { chromium, devices } = require('playwright');
(async () => {
  const wav = process.argv[2], out = process.argv[3];
  const browser = await chromium.launch({ args: [
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ ...devices['iPhone 13'], permissions: ['microphone'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await page.goto('http://127.0.0.1:8765/');
  await page.screenshot({ path: out + '-idle.png' });
  await page.click('#listen');
  for (let t = 2; t <= 16; t += 2) {
    await page.waitForTimeout(2000);
    const s = await page.evaluate(() => [document.getElementById('bpm').textContent, document.getElementById('state').textContent, document.getElementById('raw').textContent, document.getElementById('err').textContent]);
    console.log(`t=${t}s`, JSON.stringify(s));
  }
  // capturamos en el pico del destello para ver el efecto
  await page.screenshot({ path: out + '-live.png' });
  console.log('errores:', JSON.stringify(errors));
  await browser.close();
})();
