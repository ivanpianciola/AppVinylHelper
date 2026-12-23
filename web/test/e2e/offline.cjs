const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/');
  await page.evaluate(async () => { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; });
  await page.reload(); await page.waitForTimeout(500);
  // 1) sin conexión
  await ctx.setOffline(true);
  let t = Date.now(); await page.reload();
  console.log('offline:', await page.title(), (Date.now() - t) + ' ms', await page.evaluate(() => typeof window.__vinylbpm));
  await ctx.setOffline(false);
  // 2) red que no responde (señal mala)
  await ctx.route('**/*', () => {});  // nunca responde
  t = Date.now(); await page.reload();
  console.log('señal mala:', await page.title(), (Date.now() - t) + ' ms', await page.evaluate(() => typeof window.__vinylbpm));
  await browser.close();
})();
