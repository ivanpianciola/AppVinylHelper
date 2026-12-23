const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'] });
  for (const dev of ['iPhone 13', 'iPhone SE', 'iPhone 13 landscape', 'iPhone SE landscape']) {
    const page = await (await browser.newContext({ ...devices[dev], permissions: ['microphone'] })).newPage();
    page.on('pageerror', e => console.log('ERR', e.message));
    await page.goto('http://127.0.0.1:8765/?testaudio=_ab128.wav');
    await page.tap('#listen'); await page.waitForTimeout(8000); await page.tap('#fixA'); await page.waitForTimeout(14000);
    const bad = await page.evaluate(() => {
      const R = id => document.getElementById(id).getBoundingClientRect();
      const out = [];
      const ov = (a, b) => { const x = R(a), y = R(b); return x.bottom > y.top + 1 && x.top < y.bottom - 1 && x.right > y.left && x.left < y.right; };
      if (ov('readout', 'lanes')) out.push('número sobre escala');
      const ring = R('ring'), st = R('stage');
      if (getComputedStyle(document.getElementById('ring')).display !== 'none' && (ring.top < st.top - 1 || ring.bottom > st.bottom + 1)) out.push('círculo fuera');
      for (const e of document.querySelectorAll('button,select,#lanes')) { const r = e.getBoundingClientRect(); if (r.bottom > innerHeight + 1 || r.right > innerWidth + 1) out.push(e.id + ' fuera de pantalla'); }
      return out;
    });
    console.log(dev.padEnd(22), await page.textContent('#lanesInfo'), '| problemas:', JSON.stringify(bad));
    await page.screenshot({ path: `${process.argv[2]}/d-${dev.replace(/ /g, '_')}.png` });
  }
  await browser.close();
})();
