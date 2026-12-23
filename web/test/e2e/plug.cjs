const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${process.argv[2]}`] });
  for (const scenario of ['enchufar escuchando', 'enchufar parado y Escuchar']) {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], permissions: ['microphone'] });
    await ctx.addInitScript(() => {
      // Simulamos iOS: al principio solo el micrófono; con __plug aparece el iRig (sin evento devicechange).
      window.__plug = false;
      const md = navigator.mediaDevices, gum = md.getUserMedia.bind(md);
      md.enumerateDevices = async () => [{ kind: 'audioinput', deviceId: 'mic', label: 'Micrófono del iPhone' },
        ...(window.__plug ? [{ kind: 'audioinput', deviceId: 'irig', label: 'iRig Stream' }] : [])];
      md.getUserMedia = async c => {
        const s = await gum({ audio: true });
        const wantsIrig = c?.audio?.deviceId?.exact === 'irig' || (window.__plug && !c?.audio?.deviceId);
        const t = s.getAudioTracks()[0];
        Object.defineProperty(t, 'label', { get: () => wantsIrig ? 'iRig Stream' : 'Micrófono del iPhone' });
        const gs = t.getSettings.bind(t); t.getSettings = () => ({ ...gs(), deviceId: wantsIrig ? 'irig' : 'mic' });
        return s;
      };
    });
    const page = await ctx.newPage();
    page.on('pageerror', e => console.log('ERR', e.message));
    await page.goto('http://127.0.0.1:8765/');
    await page.tap('#listen'); await page.waitForTimeout(1500);
    const before = await page.textContent('#input');
    if (scenario === 'enchufar escuchando') {
      await page.evaluate(() => { window.__plug = true; });
      await page.waitForTimeout(4500);
    } else {
      await page.tap('#listen'); await page.waitForTimeout(500);
      await page.evaluate(() => { window.__plug = true; });
      await page.tap('#listen'); await page.waitForTimeout(1500);
    }
    console.log(`${scenario}: antes "${before}" → después "${await page.textContent('#input')}" | aviso: "${await page.textContent('#err')}" | botón: ${await page.textContent('#listen')}`);
    await ctx.close();
  }
  await browser.close();
})();
