const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${process.argv[2]}`] });
  for (const label of ['Micrófono del iPhone', 'iRig Stream']) {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], permissions: ['microphone'] });
    await ctx.addInitScript(l => {
      const md = navigator.mediaDevices, gum = md.getUserMedia.bind(md);
      md.enumerateDevices = async () => [{ kind: 'audioinput', deviceId: 'x', label: l }];
      md.getUserMedia = async () => { const s = await gum({ audio: true }); Object.defineProperty(s.getAudioTracks()[0], 'label', { get: () => l }); return s; };
    }, label);
    const page = await ctx.newPage(); page.on('pageerror', e => console.log('ERR', e.message));
    await page.goto('http://127.0.0.1:8765/'); await page.tap('#listen'); await page.waitForTimeout(8000);
    await page.tap('#fixA'); await page.waitForTimeout(1500);
    console.log(label.padEnd(22), '| aviso:', JSON.stringify(await page.textContent('#err')));
    await page.tap('#fixA'); await page.waitForTimeout(300);
    console.log(''.padEnd(22), '| al soltar A:', JSON.stringify(await page.textContent('#err')));
    await ctx.close();
  }
  await browser.close();
})();
