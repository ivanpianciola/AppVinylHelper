const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${process.argv[2]}`] });
  const mk = async (plug) => {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], permissions: ['microphone'] });
    await ctx.addInitScript(p => {
      window.__plug = p;
      const md = navigator.mediaDevices, gum = md.getUserMedia.bind(md);
      md.enumerateDevices = async () => [{ kind: 'audioinput', deviceId: 'mic', label: 'Micrófono del iPhone' },
        ...(window.__plug ? [{ kind: 'audioinput', deviceId: 'irig', label: 'iRig Stream' }] : [])];
      md.getUserMedia = async c => {   // iOS "terco": por defecto siempre da el micrófono
        const s = await gum({ audio: true }), t = s.getAudioTracks()[0], irig = c?.audio?.deviceId?.exact === 'irig';
        Object.defineProperty(t, 'label', { get: () => irig ? 'iRig Stream' : 'Micrófono del iPhone' });
        const gs = t.getSettings.bind(t); t.getSettings = () => ({ ...gs(), deviceId: irig ? 'irig' : 'mic' });
        return s;
      };
    }, plug);
    const page = await ctx.newPage(); page.on('pageerror', e => console.log('ERR', e.message));
    await page.goto('http://127.0.0.1:8765/?diag'); return { ctx, page };
  };
  const show = async (p, l) => console.log(l.padEnd(34), '|', await p.textContent('#input'), '| menú visible:', await p.isVisible('#inputSel'), await p.evaluate(() => [...document.querySelectorAll('#inputSel option')].map(o => (o.selected ? '*' : '') + o.textContent).join(', ')));
  let { ctx, page } = await mk(false);
  await page.tap('#listen'); await page.waitForTimeout(1500); await show(page, 'sin iRig');
  await ctx.close();
  ({ ctx, page } = await mk(true));
  await page.tap('#listen'); await page.waitForTimeout(1500); await show(page, 'con iRig (al abrir)');
  await page.selectOption('#inputSel', 'mic'); await page.waitForTimeout(4500); await show(page, 'elijo el micrófono y espero 4,5 s');
  await page.selectOption('#inputSel', 'irig'); await page.waitForTimeout(1500); await show(page, 'elijo el iRig');
  await page.tap('#diagBtn'); await page.waitForTimeout(800);
  console.log('diagnóstico registra:', JSON.stringify(await page.evaluate(() => window.__vinylbpm.diag.log.find(x => x.tipo === 'entradas'))));
  await ctx.close(); await browser.close();
})();
