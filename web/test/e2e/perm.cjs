const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-audio-capture=${process.argv[2]}`] });
  const ctx = await browser.newContext({ ...devices['iPhone 13'], permissions: ['microphone'] });
  await ctx.addInitScript(() => {
    window.__gum = 0; const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = c => { window.__gum++; return orig(c); };
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('ERR', e.message));
  await page.goto('http://127.0.0.1:8765/');
  const st = async label => console.log(label, JSON.stringify(await page.evaluate(() => [window.__gum, document.getElementById('bpm').textContent, document.getElementById('state').textContent, document.getElementById('listen').textContent])));
  await page.tap('#listen'); await page.waitForTimeout(8000); await st('escuchar 1:');
  await page.tap('#listen'); await page.waitForTimeout(1500); await st('parar:    ');
  await page.tap('#listen'); await page.waitForTimeout(1000); await st('escuchar 2 (1 s):');
  await page.waitForTimeout(7000); await st('escuchar 2 (8 s):');
  await browser.close();
})();
