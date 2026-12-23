const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${process.argv[2]}`] });
  const ctx = await browser.newContext({ ...devices['iPhone 13'], permissions: ['microphone'] });
  await ctx.addInitScript(() => {
    const md = navigator.mediaDevices, gum = md.getUserMedia.bind(md);
    md.enumerateDevices = async () => [{ kind: 'audioinput', deviceId: 'mic', label: 'Micrófono del iPhone' }, { kind: 'audioinput', deviceId: 'irig', label: 'iRig Stream' }];
    md.getUserMedia = async c => {
      let s;
      if (c?.audio?.channelCount) {   // pedir estéreo → silencio (la hipótesis)
        const ac = new AudioContext(), dst = ac.createMediaStreamDestination(); s = dst.stream;
      } else s = await gum({ audio: true });
      const t = s.getAudioTracks()[0];
      Object.defineProperty(t, 'label', { get: () => 'iRig Stream' });
      const gs = t.getSettings.bind(t); t.getSettings = () => ({ ...gs(), deviceId: 'irig' });
      return s;
    };
  });
  const page = await ctx.newPage(); page.on('pageerror', e => console.log('ERR', e.message));
  await page.goto('http://127.0.0.1:8765/');
  await page.tap('#listen');
  for (const t of [3, 6, 9, 14]) {
    await page.waitForTimeout(t === 3 ? 3000 : t === 14 ? 5000 : 3000);
    console.log(`${t} s | BPM ${await page.textContent('#bpm')} | ${await page.textContent('#input')} | aviso: "${await page.textContent('#err')}"`);
  }
  console.log('modo compatible recordado:', await page.evaluate(() => JSON.parse(localStorage.getItem('vinylbpm')).compat));
  await browser.close();
})();
