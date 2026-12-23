const { chromium, devices } = require('playwright');
const iphone = devices['iPhone 13'];
const sizes = process.argv[3] === 'land' ? [['iPhone 13 horizontal', devices['iPhone 13 landscape']], ['SE horizontal', devices['iPhone SE landscape']]] : [
  ['iPhone 13', devices['iPhone 13']],
  ['iPhone 13 con Safari 390x664', { ...iphone, viewport: { width: 390, height: 664 } }],
  ['iPhone SE', devices['iPhone SE']],
  ['SE con Safari 320x460', { ...devices['iPhone SE'], viewport: { width: 320, height: 460 } }],
  ['iPhone 13 horizontal', devices['iPhone 13 landscape']],
  ['SE horizontal', devices['iPhone SE landscape']],
];
process.on('unhandledRejection', e => { console.log('FALLÓ', e.message); process.exit(1); });
(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'] });
  const check = page => page.evaluate(() => {
    const R = id => document.getElementById(id).getBoundingClientRect();
    const out = [];
    for (const e of document.querySelectorAll('button,select')) { const r = e.getBoundingClientRect(); if (r.height === 0) continue; if (r.bottom > innerHeight + 1 || r.right > innerWidth + 1 || r.top < -1) out.push(e.id || e.className + ' fuera'); }
    const ro = R('readout'), st = R('stage');
    if (ro.top < st.top - 1 || ro.bottom > st.bottom + 1 || ro.left < st.left - 1 || ro.right > st.right + 1) out.push('número cortado');
    const lanes = document.getElementById('lanes'); if (!document.getElementById('dual').hidden && lanes.getBoundingClientRect().height < 40) out.push('escala aplastada');
    return { fuente: getComputedStyle(document.getElementById('bpm')).fontSize, problemas: out };
  });
  for (const [name, dev] of sizes) {
    const page = await (await browser.newContext({ ...dev, permissions: ['microphone'] })).newPage();
    page.on('pageerror', e => console.log('ERR', e.message));
    await page.goto('http://127.0.0.1:8765/?testaudio=_ab128.wav');
    await page.tap('#listen'); await page.waitForTimeout(8000);
    const a = await check(page);
    await page.tap('#fixA'); await page.waitForTimeout(1000);
    const eyePos = () => page.evaluate(() => { const r = document.getElementById('eye').getBoundingClientRect(); return Math.round(r.left) + ',' + Math.round(r.top); });
    const eye1 = await eyePos();
    await page.waitForTimeout(15000);
    const eye2 = await eyePos();
    const b = await check(page);
    const info = await page.textContent('#lanesInfo');
    await page.tap('#eye'); await page.waitForTimeout(300);
    const eye3 = await eyePos();
    const hidden = await page.evaluate(() => getComputedStyle(document.getElementById('lanesInfo')).visibility);
    await page.tap('#eye');
    console.log(`${name.padEnd(30)} normal: ${a.fuente} ${JSON.stringify(a.problemas)} | A/B: ${b.fuente} ${JSON.stringify(b.problemas)} | ojo quieto: ${eye1 === eye2 && eye2 === eye3} | ayuda oculta: ${hidden} | "${info}"`);
    await page.screenshot({ path: `${process.argv[2]}/fit-${name.split(' ').slice(0, 3).join('_')}.png` });
  }
  await browser.close();
})();
